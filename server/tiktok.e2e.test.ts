// A real server with a stand-in TikTok (Social and Business, OAuth and MCP over loopback) and the fake Claude engine:
// both sign-ins, a scan through the routine, the question in the main bot's private chat, an amount typed there, a
// confirmation only FTbot's own window can give, and one promotion. No answer, prompt, log or data file but the sign-in
// store ever holds a token. Nothing here reaches TikTok.
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";

import { launchVerificationServer, type VerificationServer } from "../scripts/control-omb.ts";
import type { TikTokCard, TikTokStatus } from "../shared/tiktok.ts";
import { FAKE_ADVERTISER, fixturePosts, startFakeTikTok, STRONG_POST, type FakeTikTok } from "./testing/fake-tiktok.ts";

type Answer = { status: number; body: any };
type Row = { id: string; role: string; kind: string; text?: string; tiktok?: TikTokCard };

const owner = randomBytes(32).toString("base64url");
const realFetch = globalThis.fetch;
const answers: string[] = [];
let tiktok: FakeTikTok;
let fixture: VerificationServer;
let main: { id: string; threadId: string };

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const response = await realFetch(fixture.info.url + path, { method, headers: { "content-type": "application/json", ...headers }, signal: AbortSignal.timeout(40_000),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text();
  answers.push(text);
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
/** A request FTbot's own window sends. */
const app = (method: string, path: string, body?: unknown) => call(method, path, body, { "x-ftbot-desktop-owner": owner, origin: fixture.info.url });
const rows = async (threadId = main.threadId): Promise<Row[]> => (await app("GET", `/api/threads/${threadId}/messages?limit=100`)).body.messages;
const cards = async () => (await rows()).filter((row) => row.kind === "tiktok");
const latest = async () => (await cards()).at(-1)!.tiktok!;
const card = (id: string, action: string, body?: unknown) => app("POST", `/api/tiktok/cards/${id}/${action}`, body);

async function signIn(which: "social" | "business"): Promise<void> {
  const { auth } = (await app("POST", `/api/tiktok/${which}/sign-in`)).body;
  expect(auth).toMatchObject({ phase: "waiting", flowId: expect.any(String) });
  const back = (await realFetch(auth.authorizationUrl, { redirect: "manual" })).headers.get("location")!;
  expect(new URL(back).hostname).toBe("127.0.0.1");
  await realFetch(back);
  await expect.poll(async () => (await app("GET", `/api/tiktok/${which}/sign-in/${auth.flowId}`)).body.auth?.phase).toBe("succeeded");
}

function filesHolding(secret: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const stat = statSync(path);
      if (stat.isDirectory()) walk(path);
      else if (stat.isFile() && stat.size < 20_000_000 && readFileSync(path).includes(secret)) found.push(relative(fixture.info.dataDir, path));
    }
  };
  walk(fixture.info.dataDir);
  return found;
}

beforeAll(async () => {
  tiktok = await startFakeTikTok();
  tiktok.state.posts = fixturePosts(Date.now());
  // The launcher names its starter bot as the app would; every request in the tests below says who sends it.
  globalThis.fetch = (input, init = {}) => realFetch(input, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), "x-ftbot-desktop-owner": owner } });
  try {
    fixture = await launchVerificationServer({ ...process.env, OMB_TEST_DESKTOP_OWNER_TOKEN: owner, OMB_TIKTOK_MCP_URL: tiktok.url,
      FAKE_CLAUDE_TEXT_SCRIPT: fileURLToPath(new URL("./testing/fake-tiktok-analyst.ts", import.meta.url)) });
  } finally {
    globalThis.fetch = realFetch;
  }
  [main] = (await app("GET", "/api/bots")).body.bots;
}, 60_000);

afterAll(async () => {
  await fixture?.close();
  await tiktok?.close();
});

it("goes from two sign-ins to one promotion the person confirmed, and spends nothing before that", async () => {
  expect((await app("GET", "/api/tiktok")).body).toMatchObject({ social: { state: "not-connected" }, business: { state: "not-connected" }, settings: { on: false, markets: [] }, mainBot: { id: main.id } });
  expect((await app("PATCH", "/api/tiktok/settings", { on: true })).status).toBe(409);

  await signIn("social");
  expect((await app("GET", "/api/tiktok/creator")).body.creator).toMatchObject({ id: "creator-1" });
  expect((await app("GET", "/api/tiktok")).body.settings.creator).toBeUndefined();
  expect((await app("POST", "/api/tiktok/creator", { id: "someone-else" })).status).toBe(409);
  expect((await app("POST", "/api/tiktok/creator", { id: "creator-1" })).status).toBe(200);
  const on = (await app("PATCH", "/api/tiktok/settings", { on: true, goal: "views", markets: ["US"], runDays: 2, timeZone: "UTC" })).body as TikTokStatus;
  expect(on.settings).toMatchObject({ on: true, goal: "views", markets: ["US"] });

  // The scan is an ordinary routine: run from Automations it asks no AI for a turn, only one plain answer.
  const routine = (await app("GET", "/api/routines")).body.routines.find((one: any) => one.checks?.includes("tiktok"));
  expect(routine).toMatchObject({ botId: main.id, enabled: true });
  expect((await app("POST", `/api/routines/${routine.id}/run`)).status).toBeLessThan(300);
  await expect.poll(async () => (await cards()).length, { timeout: 20_000 }).toBe(1);
  // Analysis alone: the numbers and why money cannot be asked for, and no amount field.
  expect(await latest()).toMatchObject({ phase: "finding", blocker: "business-not-connected", post: { id: STRONG_POST } });
  expect((await latest()).ask).toBeUndefined();

  await signIn("business");
  expect((await app("POST", "/api/tiktok/check")).body.business).toEqual({ state: "connected", endpoint: "layer" });
  expect((await app("GET", "/api/tiktok/advertisers")).body.advertisers).toEqual([{ id: FAKE_ADVERTISER, name: "Fixture Ads" }]);
  expect((await app("GET", "/api/tiktok")).body.settings.advertiser).toBeUndefined();
  expect((await app("POST", "/api/tiktok/advertiser", { id: FAKE_ADVERTISER })).body.settings.advertiser).toEqual({ id: FAKE_ADVERTISER, name: "Fixture Ads", currency: "USD" });
  await app("POST", "/api/tiktok/scan");
  await app("POST", "/api/tiktok/scan");
  const asked = await latest();
  expect(asked).toMatchObject({ phase: "asking", post: { id: STRONG_POST }, ask: { currency: "USD", minimum: "40" } });
  expect((await cards()).filter((row) => row.tiktok!.phase === "asking")).toHaveLength(1);

  // An amount typed in the chat opens the review; the bot takes no turn for it.
  const sendId = randomUUID();
  const typed = await app("POST", `/api/bots/${main.id}/messages`, { text: "50", threadId: main.threadId, sendId });
  expect(typed).toMatchObject({ status: 202, body: { message: { role: "user", text: "50" } } });
  const again = await app("POST", `/api/bots/${main.id}/messages`, { text: "50", threadId: main.threadId, sendId });
  expect(again.body.message.id).toBe(typed.body.message.id);
  await expect.poll(async () => (await latest()).phase, { timeout: 20_000 }).toBe("review");
  const review = await latest();
  expect(review.plan).toMatchObject({ action: "launch", total: { currency: "USD", amount: "50" }, advertiser: { id: FAKE_ADVERTISER }, markets: ["US"] });
  expect(tiktok.mutations()).toEqual([]);

  // Only FTbot's own window, or a signed-in browser's own page, can confirm: not a program here, not a token.
  const { proposalId, revision, digest } = review.plan!;
  const confirm = `/api/tiktok/cards/${review.recommendationId}/confirm`;
  const terms = { proposalId, revision, digest };
  expect((await call("POST", confirm, terms)).status).toBe(403);
  const { code } = (await app("POST", "/api/auth/pairing", { scopes: ["admin", "client"] })).body;
  const { token } = (await call("POST", "/api/auth/pair", { code })).body;
  expect(await call("POST", confirm, terms, { authorization: `Bearer ${token}` })).toMatchObject({ status: 403, body: { errorKey: "serverError.tiktok.approveHere" } });
  expect((await card(review.recommendationId, "confirm", { ...terms, digest: "0".repeat(64) })).status).toBe(409);
  expect((await card(review.recommendationId, "confirm", { ...terms, total: "5000" })).status).toBe(400);
  expect(tiktok.mutations()).toEqual([]);

  const both = await Promise.all([card(review.recommendationId, "confirm", terms), card(review.recommendationId, "confirm", terms)]);
  expect(both.map((one) => one.status).sort()).toEqual([200, 409]);
  await expect.poll(async () => (await latest()).phase, { timeout: 20_000 }).toMatch(/^(in-review|running)$/);
  expect(tiktok.mutations().filter((name) => name.endsWith("_create"))).toEqual(["campaign_create", "adgroup_create", "ad_create"]);
  expect(await latest()).toMatchObject({ launch: { campaignId: expect.any(String), adGroupId: expect.any(String), adId: expect.any(String), total: { currency: "USD", amount: "50" } } });
  expect((await card(review.recommendationId, "confirm", terms)).status).toBe(409);

  const paused = (await card(review.recommendationId, "pause")).body.card as TikTokCard;
  expect(paused).toMatchObject({ phase: "review", plan: { action: "pause" } });
  const before = tiktok.mutations().length;
  await card(review.recommendationId, "cancel");
  expect(tiktok.mutations()).toHaveLength(before);
  expect((await card(review.recommendationId, "report")).body.card.report).toMatchObject({ spend: "12.50", currency: "USD" });

  // The bot itself: a turn is given no TikTok tool.
  expect((await app("POST", `/api/bots/${main.id}/messages`, { text: "How is my video doing?", threadId: main.threadId })).status).toBe(202);
  await expect.poll(() => { try { return JSON.parse(readFileSync(fixture.fixtureDumpPath, "utf8")); } catch { return null; } }, { timeout: 20_000 }).not.toBeNull();
  const dump = readFileSync(fixture.fixtureDumpPath, "utf8");
  expect(Object.keys(JSON.parse(dump).mcpConfig?.mcpServers ?? {}).filter((name) => /tiktok/i.test(name))).toEqual([]);

  expect(tiktok.issued.length).toBeGreaterThan(3);
  const log = readFileSync(fixture.info.logPath, "utf8");
  for (const secret of tiktok.issued) {
    expect(answers.some((answer) => answer.includes(secret))).toBe(false);
    expect(dump).not.toContain(secret);
    expect(log).not.toContain(secret);
    expect(filesHolding(secret).filter((file) => file !== "tiktok-oauth.json")).toEqual([]);
  }

  expect((await app("POST", "/api/tiktok/business/sign-out")).body).toMatchObject({ business: { state: "not-connected" } });
  expect((await app("POST", "/api/tiktok/social/sign-out")).body).toMatchObject({ social: { state: "not-connected" }, settings: { on: false } });
  for (const secret of tiktok.issued) expect(filesHolding(secret)).toEqual([]);
}, 120_000);

it("asks which video an amount is for when two are waiting, and never guesses", async () => {
  const [strong] = fixturePosts(Date.now()).filter((post) => post.item_id === STRONG_POST);
  tiktok.state.posts = [...fixturePosts(Date.now()).filter((post) => post.item_id !== STRONG_POST),
    { ...strong!, item_id: "7300000000000000011", caption: "Morning routine" }, { ...strong!, item_id: "7300000000000000012", caption: "Studio tour" }];
  await signIn("social");
  await signIn("business");
  await app("POST", "/api/tiktok/creator", { id: "creator-1" });
  await app("POST", "/api/tiktok/advertiser", { id: FAKE_ADVERTISER });
  expect((await app("PATCH", "/api/tiktok/settings", { on: true })).status).toBe(200);
  await app("POST", "/api/tiktok/scan");
  const waiting = async () => (await cards()).filter((row) => row.tiktok!.phase === "asking").map((row) => row.tiktok!.post.title);
  expect((await waiting()).sort()).toEqual(["Morning routine", "Studio tour"]);

  const say = (text: string) => app("POST", `/api/bots/${main.id}/messages`, { text, threadId: main.threadId, sendId: randomUUID() });
  expect((await say("60")).status).toBe(202);
  const which = (await rows()).at(-1)!;
  expect(which).toMatchObject({ role: "bot", kind: "text", text: expect.stringContaining("Which video is 60 for?") });
  expect(await waiting()).toHaveLength(2);
  const second = /^2\. (.+)$/m.exec(which.text!)![1];
  expect((await say("2")).status).toBe(202);
  await expect.poll(async () => (await cards()).filter((row) => row.tiktok!.phase === "review").map((row) => [row.tiktok!.post.title, row.tiktok!.plan!.total.amount]), { timeout: 20_000 }).toEqual([[second, "60"]]);
  expect(await waiting()).toHaveLength(1);
}, 60_000);
