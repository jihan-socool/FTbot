// TikTok promotion's host: its own sign-ins, the scan routine, the one card in the main bot's private chat, and the
// amounts typed there. No bot is given a TikTok tool: the only writer is the launcher, and only `service.confirm` starts it.
import { join } from "node:path";

import { amountText } from "../tiktok/money.ts";
import { createTikTokGateway, signInName, tiktokUrl, TikTokError, type BusinessEndpoint, type TikTokReads } from "../tiktok/gateway.ts";
import { createTikTokLauncher } from "../tiktok/launcher.ts";
import { launchGaps, listAdvertisers, readAdvertiser, readCreator } from "../tiktok/provider.ts";
import { createTikTokService, type Destination, type Refusal, type Trouble } from "../tiktok/service.ts";
import { openTikTokSettings, type TikTokSettingsPatch } from "../tiktok/settings.ts";
import { openTikTokStore, type Recommendation } from "../tiktok/store.ts";
import { mainBotOf } from "../ftbot-main-bot.ts";
import { McpOAuthManager, type McpSignInBrowser } from "../mcp-oauth.ts";
import { buildNotification } from "../notify.ts";
import { peerAllowed, hasTeamAuthority } from "../peer-roster.ts";
import { personKey } from "../person-key.ts";
import type { RequestAuth } from "../request-auth.ts";
import { routineLine, type RoutineLineKey } from "../routine-lines.ts";
import type { Routine, RoutineCheckResult, RoutineManager } from "../routines.ts";
import { serverLine, type ServerLineKey } from "../server-lines.ts";
import type { SideJobs } from "../side-jobs.ts";
import type { BotRecord, Message, Store } from "../store.ts";
import { appendTeamReport } from "../team-reports.ts";
import type { UserErrorKey } from "../user-errors.ts";
import type { Notification } from "../../shared/notification.ts";
import type { TikTokConnection, TikTokConnectionState, TikTokPhase, TikTokStatus } from "../../shared/tiktok.ts";

const MINUTE = 60_000;
const ASK_MS = 2 * MINUTE;
/** How long "which video?" waits for its answer. */
const WHICH_MS = 10 * MINUTE;
const SENDS_KEPT = 200;

const LINE: Record<TikTokPhase, ServerLineKey> = {
  finding: "server.tiktok.finding", asking: "server.tiktok.asking", review: "server.tiktok.review",
  snoozed: "server.tiktok.closed", skipped: "server.tiktok.closed", withdrawn: "server.tiktok.closed", expired: "server.tiktok.closed",
  launching: "server.tiktok.launching", "in-review": "server.tiktok.inReview", running: "server.tiktok.running", paused: "server.tiktok.paused",
  rejected: "server.tiktok.rejected", finished: "server.tiktok.finished", unresolved: "server.tiktok.unresolved", stopped: "server.tiktok.stopped",
};
/** Turns of a promotion worth a notification: the person may not be looking at the card. */
const NEWS: ReadonlySet<TikTokPhase> = new Set(["running", "rejected", "finished", "unresolved", "stopped"]);
const TROUBLE: Record<Trouble, RoutineLineKey> = {
  "social-sign-in": "routines.server.tiktokSignIn", "social-unreachable": "routines.server.tiktokUnreachable",
  "no-main-bot": "routines.server.tiktokNoMainBot", "analysis-failed": "routines.server.tiktokAnalysis",
};
export const TIKTOK_REFUSAL: Record<Refusal, UserErrorKey> = {
  "not-found": "serverError.tiktok.notFound", "not-yours": "serverError.tiktok.notYours", closed: "serverError.tiktok.closed",
  busy: "serverError.tiktok.closed", "plan-gone": "serverError.tiktok.planGone", unreachable: "serverError.tiktok.unreachable",
};

type Typed = { status: number; message?: Message; error?: string } | null;
type Line = { sendId?: string; sender?: Message["sender"] };
export type SetupResult = { ok: true } | { ok: false; code: UserErrorKey };

export interface TikTokHostDeps {
  dataDir: string;
  workspace: string;
  store: Pick<Store, "bot" | "bots" | "appendMessage" | "patchMessage" | "messagesFor" | "groupByThread">;
  sideJobs: Pick<SideJobs, "text">;
  mainThread(botId: string): string | undefined;
  language(threadId: string): string | undefined;
  hostTimeZone(): string | undefined;
  routines(): RoutineManager | null;
  notify(notification: Notification | null): void;
  /** The chat gained lines its bot's AI session has not seen. */
  touched(bot: BotRecord, threadId: string): void;
  ownerLive(owner: string): boolean;
}

/** Who a request speaks for; null when no single person can be told from it. */
export function tiktokOperator(auth: RequestAuth): string | null {
  if (auth.kind === "loopback") return auth.trust ? null : "owner";
  if (!auth.scopes.includes("admin")) return null;
  return auth.session.email ? personKey(auth.session) : "owner";
}

export function createTikTokHost(deps: TikTokHostDeps) {
  const settings = openTikTokSettings(deps.dataDir, deps.hostTimeZone);
  const store = openTikTokStore(deps.dataDir);
  let missingTools: string[] | undefined;
  const oauth = new McpOAuthManager({
    file: join(deps.dataDir, "tiktok-oauth.json"),
    isOwnerLive: (owner) => owner === "loopback" || deps.ownerLive(owner),
    onSettled: () => { gateway.reset(); missingTools = undefined; },
  });
  const endpoint = (): BusinessEndpoint => settings.get().endpoint;
  const gateway = createTikTokGateway({ oauth, endpoint });
  const reads: TikTokReads = gateway;
  const target = (connection: TikTokConnection) => ({ name: signInName(connection, endpoint()), url: tiktokUrl(connection, endpoint()) });
  const signedIn = (connection: TikTokConnection): TikTokConnectionState => {
    const { name, url } = target(connection);
    const state = oauth.authState(name, url);
    return state === "signed-in" ? "connected" : state === "needs-sign-in" ? "needs-sign-in" : "not-connected";
  };

  const mainBot = (): BotRecord | undefined => {
    const bot = mainBotOf(deps.store.bots);
    return bot && !bot.hidden ? bot : undefined;
  };
  const destination = (): Destination | null => {
    const bot = mainBot();
    const threadId = bot && deps.mainThread(bot.id);
    return bot && threadId && !deps.store.groupByThread(threadId) ? { botId: bot.id, threadId } : null;
  };
  /** A bot the main bot looks after, and may hear from. */
  const mayAnalyse = (botId: string): boolean => {
    const main = mainBot();
    const bot = deps.store.bot(botId);
    return Boolean(main && bot && !bot.hidden && !bot.movedTo && (bot.id === main.id || (peerAllowed(bot, main) && hasTeamAuthority(main, bot.section))));
  };
  const analyst = (): string | null => {
    const chosen = settings.get().settings.analystBotId;
    return chosen && mayAnalyse(chosen) ? chosen : mainBot()?.id ?? null;
  };

  const line = (one: Recommendation): string => {
    const { phase, post, plan, launch } = one.card;
    const total = plan?.total ?? launch?.total;
    return serverLine(deps.language(one.threadId ?? ""), LINE[phase], { title: post.title, amount: total ? `${total.currency} ${total.amount}` : "" });
  };
  const announce = (one: Recommendation, to: Destination, kind: "question" | "done"): void => {
    const bot = deps.store.bot(to.botId);
    if (bot) deps.notify(buildNotification(kind, bot, to.threadId, line(one), { avatarUrl: bot.avatarUrl }));
  };

  const said = new Set<string>();
  function say(to: Destination, key: ServerLineKey, params?: Record<string, string | number>): void {
    const bot = deps.store.bot(to.botId);
    if (!bot) return;
    said.add(deps.store.appendMessage(to.threadId, { role: "bot", kind: "text", text: serverLine(deps.language(to.threadId), key, params), serverCard: true,
      from: { botId: bot.id, name: bot.name, color: bot.color } }).id);
  }

  const launcher = createTikTokLauncher({ store, reads, write: gateway.write, changed: (one) => { service.redraw(one); } });
  const service = createTikTokService({
    workspace: deps.workspace, store, settings, reads, launcher, signedIn, destination, analyst,
    connectionName: (connection) => target(connection).name,
    language: () => deps.language(destination()?.threadId ?? ""),
    async ask(botId, prompt) {
      const job = deps.sideJobs.text("tiktok-analysis", botId);
      if (!job) throw new Error("This bot's AI cannot write a plain answer.");
      return job.generateText(prompt, { timeoutMs: ASK_MS });
    },
    draw(one, to) {
      const bot = deps.store.bot(to.botId);
      const text = line(one);
      if (!one.messageId) {
        const { id } = deps.store.appendMessage(to.threadId, { role: "bot", kind: "tiktok", text, tiktok: one.card, serverCard: true,
          ...(bot ? { from: { botId: bot.id, name: bot.name, color: bot.color } } : {}) });
        if (bot) deps.touched(bot, to.threadId);
        return id;
      }
      const before = deps.store.messagesFor(to.threadId).find((message) => message.id === one.messageId)?.tiktok?.phase;
      deps.store.patchMessage(to.threadId, one.messageId, { text, tiktok: one.card });
      if (before && before !== one.card.phase) {
        if (bot) deps.touched(bot, to.threadId);
        if (NEWS.has(one.card.phase)) announce(one, to, "done");
      }
      return one.messageId;
    },
    handOff(one) {
      const bot = deps.store.bot(one.analystBotId);
      if (bot) appendTeamReport(deps.dataDir, { at: Date.now(), botId: bot.id, threadId: bot.threadId, summary: `TikTok recommendation ${one.id}: ${one.card.post.title}`, urgent: true });
    },
    notify: (one) => announce(one, { botId: one.mainBotId!, threadId: one.threadId! }, "question"),
  });

  const routine = (): Routine | undefined => {
    const { routineId } = settings.get();
    return routineId ? deps.routines()?.listRoutines().find((one) => one.id === routineId) : undefined;
  };
  /** The scan is one ordinary routine of the main bot, so it can be paused in Automations like any other. */
  function placeRoutine(): void {
    const manager = deps.routines();
    if (!manager) return;
    const { on, everyHours } = settings.get().settings;
    const held = routine();
    const bot = mainBot();
    if (!on || !bot) {
      if (held?.enabled) manager.update(held.id, { enabled: false });
      return;
    }
    const schedule = { type: "interval" as const, everyMinutes: everyHours * 60, anchorAt: Date.now() + MINUTE };
    if (held) {
      const same = held.schedule.type === "interval" && held.schedule.everyMinutes === schedule.everyMinutes;
      manager.update(held.id, { enabled: true, botId: bot.id, ...(same && held.enabled ? {} : { schedule }) });
      return;
    }
    const language = deps.language(bot.threadId);
    const made = manager.create({
      name: serverLine(language, "server.tiktok.routineName"), prompt: serverLine(language, "server.tiktok.routinePrompt"),
      botId: bot.id, enabled: true, schedule, checks: ["tiktok"],
    });
    settings.update((config) => { config.routineId = made.id; });
  }

  function status(): TikTokStatus {
    const { settings: held, scan } = settings.get();
    const bot = mainBot();
    const scans = routine();
    const { trouble, ...last } = scan ?? {};
    // A missing main bot shows at once, and clears at once: the last scan may be hours old.
    const standing = !bot || !destination() ? "no-main-bot" as const : trouble === "no-main-bot" ? undefined : trouble;
    return {
      social: { state: signedIn("social") },
      business: { state: signedIn("business"), endpoint: endpoint(), ...(missingTools ? { missingTools } : {}) },
      settings: { ...held, on: held.on && Boolean(scans?.enabled) },
      mainBot: bot ? { id: bot.id, name: bot.name } : null,
      scan: { ...last, ...(standing ? { trouble: standing } : {}), ...(scans?.enabled && scans.nextRunAt ? { nextAt: scans.nextRunAt } : {}) },
      dismissed: service.dismissed(),
    };
  }

  const which = new Map<string, { operator: string; amount: string; ids: string[]; until: number }>();
  /** The last thing said in the chat is about a promotion, so a bare number answers it. */
  const speaksOfTikTok = (threadId: string): boolean => {
    const last = deps.store.messagesFor(threadId).findLast((message) => message.role === "bot" && message.kind !== "activity" && message.kind !== "digest");
    return Boolean(last && (last.kind === "tiktok" || said.has(last.id)));
  };
  const own = (threadId: string, text: string, sent: Line, replyToId?: string): Message =>
    deps.store.appendMessage(threadId, { role: "user", kind: "text", text, ...(replyToId ? { replyToId } : {}), ...(sent.sendId ? { sendId: sent.sendId } : {}), ...(sent.sender ? { sender: sent.sender } : {}) });

  function answer(one: Recommendation, amount: string, operator: string, text: string, sent: Line): Typed {
    const to = { botId: one.mainBotId!, threadId: one.threadId! };
    which.delete(to.threadId);
    const message = own(to.threadId, text, sent, one.messageId);
    const bot = deps.store.bot(to.botId);
    if (bot) deps.touched(bot, to.threadId);
    // TikTok is read again before the review, so the line is accepted first and the card follows.
    void service.amount(one.id, amount, operator).then((outcome) => {
      if (!outcome.ok) say(to, outcome.code === "unreachable" ? "server.tiktok.tryAgain" : "server.tiktok.questionClosed");
      else if (outcome.one.card.phase === "review") say(to, "server.tiktok.reviewReady");
    }).catch((error: unknown) => {
      console.error("tiktok: a typed amount was not taken", error);
      say(to, "server.tiktok.tryAgain");
    });
    return { status: 202, message };
  }

  function typedOnce(auth: RequestAuth, threadId: string, text: string, replied: Message | undefined, sent: Line): Typed {
    const operator = tiktokOperator(auth);
    if (!operator || deps.store.groupByThread(threadId)) return null;
    if (sent.sendId && deps.store.messagesFor(threadId).some((message) => message.sendId === sent.sendId)) return null;
    const waiting = service.pending(threadId, operator);
    const asked = which.get(threadId);
    if (asked && !replied && asked.operator === operator && asked.until > Date.now()) {
      const wanted = text.trim().toLowerCase();
      const listed = asked.ids.flatMap((id) => waiting.filter((one) => one.id === id));
      const named = wanted.length < 3 ? [] : listed.filter((one) => one.card.post.title.toLowerCase().includes(wanted));
      const picked = /^\d{1,2}$/.test(wanted) ? waiting.find((one) => one.id === asked.ids[Number(wanted) - 1]) : named.length === 1 ? named[0] : undefined;
      if (picked) return answer(picked, asked.amount, operator, text, sent);
    }
    const amount = amountText(text);
    if (!amount) return null;
    if (replied) {
      if (replied.kind !== "tiktok") return null;
      const one = waiting.find((each) => each.messageId === replied.id);
      return one ? answer(one, amount, operator, text, sent) : null;
    }
    if (!waiting.length || !(speaksOfTikTok(threadId) || /[a-z$]/i.test(amount))) return null;
    if (waiting.length === 1) return answer(waiting[0]!, amount, operator, text, sent);
    const message = own(threadId, text, sent);
    which.set(threadId, { operator, amount, ids: waiting.map((one) => one.id), until: Date.now() + WHICH_MS });
    say({ botId: waiting[0]!.mainBotId!, threadId }, "server.tiktok.which", { amount, videos: waiting.map((one, index) => `${index + 1}. ${one.card.post.title}`).join("\n") });
    return { status: 202, message };
  }

  const sends = new Map<string, Typed>();
  /** A line that is only an amount answers the card it replies to, or the one question that waits. It opens a review and
   * approves nothing. Null leaves the line to be sent to the bot. */
  function typed(auth: RequestAuth, threadId: string, text: string, replied: Message | undefined, sent: Line): Typed {
    const key = sent.sendId ? `${threadId}:${sent.sendId}` : "";
    const before = key ? sends.get(key) : undefined;
    if (before) return before.message?.text === text ? before : null;
    const taken = typedOnce(auth, threadId, text, replied, sent);
    if (key && taken) {
      sends.set(key, taken);
      if (sends.size > SENDS_KEPT) sends.delete(sends.keys().next().value!);
    }
    return taken;
  }

  const providerRefusal = (error: unknown): SetupResult => {
    if (!(error instanceof TikTokError)) throw error;
    return { ok: false, code: error.kind === "sign-in" ? "serverError.tiktok.signInFirst" : error.kind === "tool-missing" ? "serverError.tiktok.toolMissing" : "serverError.tiktok.unreachable" };
  };
  const reading = async <T>(read: () => Promise<T>): Promise<{ ok: true; value: T } | Extract<SetupResult, { ok: false }>> => {
    try {
      return { ok: true, value: await read() };
    } catch (error) {
      return providerRefusal(error) as Extract<SetupResult, { ok: false }>;
    }
  };

  const setup = {
    startSignIn: (connection: TikTokConnection, owner: string, browser: McpSignInBrowser) => {
      const { name, url } = target(connection);
      return oauth.start(name, url, undefined, owner, browser);
    },
    signInStatus: (connection: TikTokConnection, flowId: string, owner: string) => oauth.status(target(connection).name, flowId, owner),
    cancelSignIn: (connection: TikTokConnection, owner: string, flowId?: string) => oauth.cancelFlow(target(connection).name, owner, flowId),
    completeSignIn: (connection: TikTokConnection, flowId: string, callbackUrl: string, owner: string) => oauth.completeCallback(target(connection).name, flowId, callbackUrl, owner),
    async signOut(connection: TikTokConnection): Promise<void> {
      const { name, url } = target(connection);
      await oauth.signOut(name, url);
      gateway.reset();
      service.withdrawOpen(connection === "business" ? "business-not-connected" : undefined);
      settings.update(({ settings: held }) => {
        if (connection === "business") delete held.advertiser;
        else { delete held.creator; held.on = false; }
      });
      missingTools = undefined;
      placeRoutine();
    },
    /** The business tools this connection lacks, asked of TikTok now. */
    async check(): Promise<SetupResult> {
      if (signedIn("business") !== "connected") return { ok: false, code: "serverError.tiktok.signInFirst" };
      const read = await reading(() => reads.schemas("business", true));
      if (!read.ok) return read;
      const gaps = launchGaps(read.value);
      missingTools = gaps.length ? gaps : undefined;
      return { ok: true };
    },
    creator: () => reading(() => readCreator(reads)),
    /** The person confirms the account TikTok names; an ID it does not name is refused. */
    async chooseCreator(id: string): Promise<SetupResult> {
      const read = await reading(() => readCreator(reads));
      if (!read.ok) return read;
      if (read.value?.id !== id) return { ok: false, code: "serverError.tiktok.creatorChanged" };
      const chosen = read.value;
      if (settings.get().settings.creator?.id !== id) service.withdrawOpen();
      settings.update(({ settings: held }) => { held.creator = chosen; });
      return { ok: true };
    },
    advertisers: () => reading(() => listAdvertisers(reads)),
    async chooseAdvertiser(id: string): Promise<SetupResult> {
      const read = await reading(() => readAdvertiser(reads, id));
      if (!read.ok) return read;
      if (!read.value) return { ok: false, code: "serverError.tiktok.advertiserMissing" };
      const { name, currency } = read.value;
      if (settings.get().settings.advertiser?.id !== id) service.withdrawOpen();
      settings.update(({ settings: held }) => { held.advertiser = { id, name, currency }; });
      return { ok: true };
    },
    /** TikTok signs each of its ad endpoints in on its own, so the other one starts signed out. */
    useEndpoint(next: BusinessEndpoint): void {
      if (next === endpoint()) return;
      service.withdrawOpen("business-not-connected");
      settings.update((config) => { config.endpoint = next; });
      gateway.reset();
      missingTools = undefined;
    },
    change(patch: TikTokSettingsPatch, operator: string): SetupResult {
      const held = settings.get().settings;
      const { analystBotId, ...rest } = patch;
      if (analystBotId && !mayAnalyse(analystBotId)) return { ok: false, code: "serverError.tiktok.analyst" };
      const next = { ...held, ...rest };
      if (next.on && (signedIn("social") !== "connected" || !next.creator || !next.markets.length)) return { ok: false, code: "serverError.tiktok.setupFirst" };
      if (next.on && !destination()) return { ok: false, code: "serverError.tiktok.noMainBot" };
      const terms = (["goal", "markets", "ages", "runDays", "timeZone"] as const).some((key) => JSON.stringify(next[key]) !== JSON.stringify(held[key]));
      if (terms || (held.on && !next.on)) service.withdrawOpen();
      settings.update((config) => {
        config.settings = next;
        if (analystBotId) next.analystBotId = analystBotId;
        else if (analystBotId === null) delete next.analystBotId;
        if (patch.on) config.operator = operator;
      });
      placeRoutine();
      return { ok: true };
    },
  };

  let timer: ReturnType<typeof setInterval> | null = null;
  return {
    service, setup, status, typed,
    owner: (id: string): Recommendation | null => store.get(id) ?? null,
    /** The scan, for the routine setup made; null for any other routine. */
    async check(one: Pick<Routine, "id" | "checks">): Promise<RoutineCheckResult | null> {
      if (!one.checks?.includes("tiktok")) return null;
      if (settings.get().routineId !== one.id || !settings.get().settings.on) return {};
      const { trouble } = await service.scan();
      return trouble ? { trouble: routineLine(TROUBLE[trouble]), troubleCode: TROUBLE[trouble] } : {};
    },
    start(): void {
      if (timer) return;
      void launcher.recover().catch((error: unknown) => console.warn("tiktok: a promotion could not be looked up yet", error));
      timer = setInterval(() => { void service.settleLost(); }, MINUTE);
      timer.unref();
    },
    stop(): void {
      if (timer) clearInterval(timer);
      timer = null;
    },
    revokeOwner: (owner: string) => oauth.revokeOwner(owner),
    dispose(): void {
      this.stop();
      oauth.dispose();
      gateway.reset();
      store.close();
    },
  };
}

export type TikTokHost = ReturnType<typeof createTikTokHost>;
