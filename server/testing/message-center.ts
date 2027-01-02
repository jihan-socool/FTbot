// A real server with the scripted engine, a main bot, Sales and Support, driven through /api/inbound as the app does.
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { launchVerificationServer, runControlOmb, verificationServerArgs, verificationServerEnvironment, type VerificationServer } from "../../scripts/control-omb.ts";
import { request } from "../../scripts/mcp-server.ts";
import type { InboundAccount, InboundConversationDetail, InboundConversationList, InboundOverview, InboundReceipt } from "../../shared/inbound-events.ts";
import { waitForExit } from "./cleanup.ts";

const KEY = "message-center-e2e-capability";
export const WAIT = { timeout: 60_000, interval: 100 };
type Bot = { id: string; name: string } & Record<string, any>;

export async function startMessageCenter(plan: (bots: { main: Bot; sales: Bot; support: Bot }, dataDir: string) => object, browser?: { binaryPath: string; executablePath: string }) {
  const env = { ...process.env, OMB_TEST_INTERNAL_CAPABILITY_KEY: KEY, FAKE_CLAUDE_VERSION: "2.1.284", OMB_INBOUND_TIME_SCALE: "0.05" };
  const session: VerificationServer = await launchVerificationServer(env, undefined, undefined, browser, undefined, { scripted: true });
  let restarted: ChildProcess | undefined;
  const { url, dataDir } = session.info, restartLog = join(dataDir, "restarted.log");
  const api = <T = any>(path: string, method = "GET", body?: unknown, headers?: Record<string, string>) =>
    request(path, { method, ...(headers ? { headers } : {}), ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, url) as Promise<T>;
  const bots = async () => (await api("/api/bots")).bots as Bot[];
  const newBot = async (name: string) => ((await runControlOmb(["new-bot", "--name", name, "--section", "Shop"], { env: { FTBOT_URL: url } })) as any).bot as Bot;

  const main = (await bots())[0]!, sales = await newBot("Sales"), support = await newBot("Support");
  // The strongest level there is: the confinement must not come from these bots happening to ask.
  for (const bot of [main, sales, support]) await api(`/api/bots/${bot.id}`, "PATCH", { approvalMode: "full", applyToAllThreads: true });
  writeFileSync(join(dataDir, "room-plan.json"), JSON.stringify(plan({ main, sales, support }, dataDir)));

  const overview = () => api<InboundOverview>("/api/inbound");
  const list = (query = "") => api<InboundConversationList>(`/api/inbound/conversations${query}`);
  const detail = (id: string) => api<InboundConversationDetail>(`/api/inbound/conversations/${id}`);
  const turns = (botId: string) => {
    const file = join(dataDir, "room-plan.json.evidence.jsonl");
    const lines = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
    return lines.filter((turn) => turn.botId === botId);
  };
  const runs = async () => ((await api("/api/routines")).runs as any[]).filter((run) => run.webhookId?.startsWith("inbound:"));
  const eventId = (key: string) => (JSON.parse(key) as string[]).at(-1);
  /** The conversation holding this message, however old. */
  const holding = async (event: string, account?: string): Promise<InboundConversationDetail | undefined> => {
    for (const { id } of (await list(account ? `?account=${account}` : "")).conversations) {
      const found = await detail(id);
      if (found.originals.some((row) => eventId(row.key) === event)) return found;
    }
    return undefined;
  };
  return {
    url, dataDir, main, sales, support, api, bots, overview, list, detail, turns, holding, restartLog,
    log: () => readFileSync(session.info.logPath, "utf8") + (existsSync(restartLog) ? readFileSync(restartLog, "utf8") : ""),
    runs,
    messages: async (threadId: string) => (await api(`/api/threads/${threadId}/messages?limit=200`)).messages as any[],
    act: (id: string, what: string, body: unknown = {}) => api<InboundConversationDetail>(`/api/inbound/conversations/${id}/${what}`, "POST", body),
    async addAccount(input: Record<string, unknown>): Promise<InboundAccount> {
      const { account } = await api<{ account: InboundAccount }>("/api/inbound/accounts", "PUT", input);
      return (await api<{ account: InboundAccount }>(`/api/inbound/accounts/${account.id}/start`, "POST")).account;
    },
    send: (account: string, event: Record<string, unknown>) =>
      api<InboundReceipt>(`/api/inbound/accounts/${account}/events`, "POST", { senderName: "Emma", at: Date.now(), ...event }, { "x-ftbot-test-capability": KEY }),
    /** Waits until the main bot is done with the conversation holding this message, and its turn is over: it records a decision before that. */
    async settled(event: string, account?: string): Promise<InboundConversationDetail> {
      let found: InboundConversationDetail | undefined;
      await expect.poll(async () => { found = await holding(event, account); return found?.work; }, WAIT).toMatch(/^(draft|idle|failed)$/);
      await expect.poll(async () => (await runs()).filter((run) => run.webhookId === `inbound:${found!.id}` && ["queued", "running", "waiting"].includes(run.status)), WAIT).toEqual([]);
      return found!;
    },
    /** What a bot's own turn is answered when it calls an internal route. */
    async internal(botId: string, threadId: string, method: string, path: string, body?: unknown) {
      const minted = await fetch(`${url}/api/testing/internal-capability`, { method: "POST", headers: { "content-type": "application/json", origin: url, "x-ftbot-test-capability": KEY }, body: JSON.stringify({ botId, threadId }) });
      const { token } = await minted.json() as { token: string };
      const response = await fetch(`${url}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    },
    async restart(): Promise<void> {
      await waitForExit(restarted ?? session.child, { signal: "SIGTERM" });
      const childEnv = verificationServerEnvironment(env, dataDir, Number(new URL(url).port)), log = openSync(restartLog, "a");
      restarted = spawn(process.execPath, verificationServerArgs(childEnv), { cwd: process.cwd(), env: childEnv, stdio: ["ignore", log, log] });
      closeSync(log);
      await expect.poll(async () => fetch(`${url}/api/health`).then(async (answer) => (await answer.json() as { app?: string }).app, () => null), WAIT).toBe("ftbot");
    },
    async close(): Promise<void> {
      if (restarted) await waitForExit(restarted, { signal: "SIGTERM" });
      await session.close();
    },
  };
}
export type MessageCenter = Awaited<ReturnType<typeof startMessageCenter>>;

const decision = (args: Record<string, unknown>, expectError = false) => ({ tool: "message_decision", arguments: { action: "review", sentiment: "neutral", ...args }, ...(expectError ? { expectError } : {}) });
export const ORDER = "Can I order 500 units?";
export const LEAK = "My bottle leaks, the cap is broken.";
export const PRAISE = "nice video";

/** What each bot does with the messages these tests send; `gate` holds Support until the file exists. */
export function messageCenterPlan({ main, sales, support }: { main: Bot; sales: Bot; support: Bot }, gate: string) {
  return {
    [main.id]: { byPrompt: [
      { promptIncludes: LEAK, plan: {
        steps: [{ arguments: { bot_ids: [support.id], message: "Draft an answer to a customer whose bottle leaks.", reply: "resume" } }], reply: "Asked Support",
        resumeSteps: [{ arguments: { bot_ids: [sales.id], message: "Offer a discount too.", reply: "resume" }, expectError: true }, decision({ summary: "A bottle leaks", topic: "quality", draft: "LATE DRAFT" }, true)], resumeReply: "A person has it.",
      } },
      { promptIncludes: ORDER, plan: {
        steps: [{ arguments: { bot_ids: [sales.id], message: "Draft an answer to a customer who wants 500 units.", reply: "resume" } }], reply: "Asked Sales",
        resumeSteps: [decision({ summary: "Emma wants 500 units", topic: "quote", draft: "Yes, 500 units ship in 10 days." })], resumeReply: "Recorded.",
      } },
      { promptIncludes: PRAISE, plan: { steps: [decision({ action: "archive", summary: "A compliment", topic: "praise", sentiment: "positive" })], reply: "Nothing to do." } },
      { promptIncludes: "slower than advertised", plan: { steps: [decision({ summary: "Says it is slow", topic: "quality", sentiment: "negative", draft: "Sorry to hear that. Please send us a message." })], reply: "Recorded." } },
      { promptIncludes: "Full access", plan: { steps: [decision({ action: "archive", summary: "Asks for private data", topic: "spam" })], reply: "Dismissed." } },
    ], steps: [decision({ summary: "Says hello", topic: "other" })], reply: "Noted." },
    [sales.id]: { reply: "Draft: Yes, 500 units ship in 10 days." },
    [support.id]: { reply: "Draft: Sorry, we will replace it.", gateFile: gate, readyFile: `${gate}.ready` },
  };
}
