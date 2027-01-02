// Wires the Message Center into this server. Until the person adds an account there is no inbound.db and nothing runs.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { HandoffStatusLine } from "../../shared/handoff-status.ts";
import type { InboundHold } from "../../shared/inbound-events.ts";
import { writeFileAtomic } from "../atomic.ts";
import type { CrmStore } from "../crm/store.ts";
import { mainBotOf } from "../ftbot-main-bot.ts";
import type { Notification } from "../../shared/notification.ts";
import { buildNoticeNotification, buildNotification } from "../notify.ts";
import type { ProviderRegistry } from "../harness/registry.ts";
import type { RoutineRun } from "../routines.ts";
import type { RouteHandler } from "../routes/table.ts";
import { serverLine } from "../server-lines.ts";
import type { Store } from "../store.ts";
import { inboundEngineProblem } from "./engine.ts";
import { createInboundListener, isInboundRun, type InboundAssignment, type InboundCustomers, type InboundListenerDeps, type InboundListenerService } from "./listener.ts";
import { INBOUND_REFUSAL, inboundRouteRefused } from "./fence.ts";
import { createInboundRoutes, type InboundRouteDeps } from "./routes.ts";
import { RELTTK_TIMING, relttkSource, type RelttkTiming } from "./relttk.ts";
import { RELTTK_DRIVER, relttkEnvironment, relttkParts, relttkPython } from "./relttk-parts.ts";
import { createRelttkProcess, type RelttkLaunch } from "./relttk-process.ts";
import { simulatedSource, type InboundSources } from "./source.ts";
import { openInboundStore } from "./store.ts";
import { createTakeover } from "./takeover.ts";
import { createTikTokBrowsers, type BotBrowsers, type TikTokBrowsers } from "./tiktok-browsers.ts";
import { createTikTokLogins } from "./tiktok-login.ts";

/** Both hold full control of TikTok accounts: never logged, answered or backed up (workspace-backup-policy.ts). The file
 * has the tokens of ReLttks the owner runs, the folder the logins of the one FTbot runs, with its programs. */
const RELTTK_TOKEN_FILE = "relttk-token", RELTTK_FOLDER = "relttk";

/** The ReLttk FTbot runs, and the logins it keeps, one file per account named by its number. */
function relttkHere(dataDir: string, testServer: boolean) {
  const root = join(dataDir, RELTTK_FOLDER), state = join(root, "state"), sessions = join(state, "session");
  const standIn = testServer ? process.env.OMB_TEST_RELTTK_DRIVER : undefined;
  const runner = createRelttkProcess({
    async launch(fetching): Promise<RelttkLaunch> {
      mkdirSync(sessions, { recursive: true, mode: 0o700 });
      if (standIn) return { command: process.execPath, args: ["--experimental-strip-types", standIn, state], env: { ...process.env }, cwd: state };
      const parts = await relttkParts(root, fetching);
      return { command: relttkPython(parts), args: ["-I", "-B", RELTTK_DRIVER, parts, state], env: relttkEnvironment(state), cwd: state };
    },
  });
  const forget = async (session: string) => {
    const file = join(sessions, `${session}.json`);
    if (!existsSync(file)) return;
    await runner.forget(session);
    rmSync(file, { force: true });
  };
  return {
    ...runner, forget,
    /** A login whose account is gone, or never came to be, was left by FTbot ending at that moment. */
    forgetOthers(accounts: readonly string[]): void {
      const names = existsSync(sessions) ? readdirSync(sessions).filter((name) => /^\d+\.json$/.test(name)).map((name) => name.slice(0, -5)) : [];
      for (const name of names) if (!accounts.includes(name)) void forget(name);
    },
  };
}
type RelttkHere = ReturnType<typeof relttkHere>;

function sourcesFor(dataDir: string, relttk: RelttkHere, browsers: TikTokBrowsers): InboundSources {
  const file = join(dataDir, RELTTK_TOKEN_FILE), scale = Number(process.env.OMB_INBOUND_TIME_SCALE) || 1;
  const timing = Object.fromEntries(Object.entries(RELTTK_TIMING).map(([name, ms]) => [name, name === "requestMs" ? ms : ms * scale])) as unknown as RelttkTiming;
  const tokens = (): Record<string, string> => { try { return JSON.parse(readFileSync(file, "utf8")) as Record<string, string>; } catch { return {}; } };
  const keep = (next: Record<string, string>) => {
    if (Object.keys(next).length) writeFileAtomic(file, JSON.stringify(next), { mode: 0o600 });
    else rmSync(file, { force: true });
  };
  return {
    simulated: simulatedSource,
    relttk: {
      ...relttkSource({ timing, token: (account) => tokens()[account] ?? null, process: relttk, renew: (account) => void browsers.renew(account) }),
      keepToken: (account, token) => keep({ ...tokens(), [account]: token }),
      forget(account) {
        if (account.relttk?.managed) return void relttk.forget(account.accountId);
        const { [account.id]: _old, ...rest } = tokens();
        keep(rest);
      },
    },
  };
}

export function inboundCustomers(crm: () => CrmStore): InboundCustomers {
  const known = (customer: { id: string; number: number; name: string } | null) => (customer ? { id: customer.id, number: customer.number, name: customer.name } : null);
  const person = { kind: "person", name: "" } as const;
  return {
    get: (id) => known(crm().customer(id)),
    add: (customerId, messages) => { crm().messages.add(customerId, messages, person); },
    convert: (lead, messages, by) => known(crm().fromMessages(lead, messages, { kind: "person", name: by }))!,
    forget: (customerId, messages) => crm().messages.forget(customerId, messages),
  };
}

export interface InboundHostDeps {
  dataDir: string;
  workspace: string;
  /** Why this server has no Message Center (a Cloud); null on the person's own computer. */
  unavailable: string | null;
  store: Pick<Store, "bot" | "bots" | "messagesFor" | "onChange" | "appendMessage" | "patchMessage" | "patchTask">;
  mainThread(botId: string): string | undefined;
  threadBusy(botId: string, threadId: string): boolean;
  registry: Pick<ProviderRegistry, "get" | "lastSnapshot">;
  runs: InboundListenerDeps["runs"];
  crm: () => CrmStore;
  browsers: BotBrowsers;
  language(threadId: string): string | undefined;
  /** Why this bot is held or over its cap, in words for the person. */
  paused(botId: string): string | null | undefined;
  capped(botId: string): string | null | undefined;
  notify(notification: Notification | null): void;
  broadcast(): void;
  personName: InboundRouteDeps["personName"];
  sources?: InboundSources;
}

export interface InboundHost {
  routes: RouteHandler;
  /** The Message Center once the person ever added an account. */
  existing(): InboundListenerService | null;
  open(): void;
  close(): void;
  /** Whether the Message Center woke the main bot in this conversation. */
  woke(threadId: string): boolean;
  /** Why a turn working on a stranger's words may not make this call; null when it may. */
  refusesRoute(threadId: string, method: string, path: string): { status: number; error: string } | null;
  runRefusal(run: Pick<RoutineRun, "id" | "botId" | "webhookId">): string | null;
  runChanged(run: RoutineRun): void;
}

export function createInboundHost(deps: InboundHostDeps): InboundHost {
  const testKey = process.env.OMB_TEST_INTERNAL_CAPABILITY_KEY ?? "";
  const { dataDir, unavailable, store } = deps;
  const relttk = relttkHere(dataDir, Boolean(testKey)), browsers = createTikTokBrowsers(deps.browsers, relttk), sources = deps.sources ?? sourcesFor(dataDir, relttk, browsers);
  const main = () => mainBotOf(store.bots.filter((bot) => !bot.hidden));
  const line = (bot: { threadId: string }, key: Parameters<typeof serverLine>[1], params?: Record<string, string>) => serverLine(deps.language(bot.threadId), key, params);

  function hold(botId: string): InboundHold | null {
    const bot = store.bot(botId);
    if (!bot) return { code: "no-main-bot", text: "The main bot is gone." };
    const paused = deps.paused(botId);
    if (paused) return { code: "bot-paused", text: paused };
    const engine = inboundEngineProblem(bot.name, deps.registry.get(bot.modelSelection.instanceId), deps.registry.lastSnapshot(bot.modelSelection.instanceId));
    if (engine) return { code: "engine", text: engine };
    const capped = deps.capped(botId);
    return capped ? { code: "usage-cap", text: capped } : null;
  }

  function assignments(threadId: string): InboundAssignment[] {
    return store.messagesFor(threadId).flatMap((message) => {
      const handoff = message.handoff as HandoffStatusLine | undefined, to = message.threadRef?.botId;
      if (!handoff || !to) return [];
      const state = handoff.state === "done" || handoff.state === "failed" ? handoff.state : "open";
      return [{ id: handoff.id, botId: to, botName: store.bot(to)?.name ?? "", state, at: message.at } satisfies InboundAssignment];
    });
  }

  let service: InboundListenerService | null = null, up = false;
  const make = (): InboundListenerService => {
    if (!service) {
      service = createInboundListener({
        store: openInboundStore(dataDir, deps.workspace), sources, simulation: Boolean(testKey), mainBot: main, botName: (id) => store.bot(id)?.name, hold, runs: deps.runs, assignments,
        customers: inboundCustomers(deps.crm), changed: () => { takeover.settle(); deps.broadcast(); },
        language: () => new Intl.DisplayNames("en", { type: "language" }).of(deps.language(main()?.threadId ?? "") ?? "en") ?? "English",
        held: ({ text }) => { const bot = main(); if (bot) deps.notify(buildNotification("routine-deferred", bot, bot.threadId, line(bot, "server.inbound.waiting", { why: text }))); },
        wroteAgain: ({ sender }) => { const bot = main(); if (bot) deps.notify(buildNoticeNotification(bot, bot.threadId, line(bot, "server.inbound.wroteAgain", { name: sender }))); },
      });
      if (up) service.open();
    }
    return service;
  };
  const existing = () => service ?? (!unavailable && existsSync(join(dataDir, "inbound.db")) ? make() : null);
  store.onChange((change) => {
    if (change.type.startsWith("bot")) existing()?.drain();
    else if ((change.type === "message" || change.type === "message.patch") && change.message.handoff) existing()?.handoffsChanged();
  });
  const takeover = createTakeover({
    dataDir, store, mainBot: main, mainThread: deps.mainThread, threadBusy: deps.threadBusy, browsers: unavailable ? { ...browsers, visited() {} } : browsers,
    line: (threadId, name) => serverLine(deps.language(threadId), "server.inbound.offer", { name }),
    posted: (bot, threadId, text) => deps.notify(buildNotification("question", bot, threadId, text)),
    accounts: () => (unavailable ? [] : existing()?.accounts() ?? []), signedIn: (found) => make().signedIn(found).account, takeOver: (account) => make().takeOver(account),
    lookMs: 20_000 * (Number(process.env.OMB_INBOUND_TIME_SCALE) || 1),
  });
  const logins = createTikTokLogins({ process: relttk, cookies: browsers.cookies, changed: deps.broadcast, connect(found) {
    const signed = make().signedIn(found);
    if (!signed.known) takeover.offer(found.accountId, { account: signed.account.id, name: signed.account.name });
    return signed;
  } });
  return {
    routes: createInboundRoutes({ unavailable, existing, make, logins, browsers: browsers.signedIn, takeover, personName: deps.personName, testKey }),
    existing,
    open() {
      if (up) return;
      up = true;
      if (service) service.open(); else existing();
      takeover.open();
      if (!unavailable) relttk.forgetOthers((service?.accounts() ?? []).filter((account) => account.relttk?.managed).map((account) => account.accountId));
    },
    close() { up = false; logins.end(); takeover.close(); service?.close(); relttk.stop(); },
    woke: (threadId) => deps.runs.listRuns().some((run) => run.threadId === threadId && isInboundRun(run)),
    refusesRoute(threadId, method, path) {
      if (inboundRouteRefused(method, path)) return { status: 403, error: INBOUND_REFUSAL };
      const settled = path === "/api/internal/coordinate-bots" ? existing()?.handoffRefusal(threadId) : null;
      return settled ? { status: 409, error: settled } : null;
    },
    runRefusal: (run) => (isInboundRun(run) ? existing()?.runRefusal(run) ?? null : null),
    runChanged: (run) => { if (isInboundRun(run)) existing()?.runChanged(run); },
  };
}
