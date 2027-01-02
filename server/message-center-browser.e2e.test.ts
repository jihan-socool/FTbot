// Reading a TikTok account with the login in a bot's own browser, over HTTP: a real server, the saved state of a browser that is
// not running, written as agent-browser writes it, and a stand-in for ReLttk. No test uses a real account.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { TikTokBrowser, TikTokLogin } from "../shared/inbound-events.ts";
import { browserEngineEncryptionKey, browserRestoreKey } from "./browser-engine.ts";
import { encryptBrowserState } from "./browser-sites.ts";
import type { StandInSeen, StandInStep } from "./testing/fake-relttk-driver.ts";
import { messageCenterPlan, PRAISE, startMessageCenter, WAIT, type MessageCenter } from "./testing/message-center.ts";

const SHOP = "7000000000000000100", OUTLET = "7000000000000000200";
let t: MessageCenter;
const answers: unknown[] = [];

async function standIn(what?: StandInStep): Promise<StandInSeen> {
  const { port } = JSON.parse(readFileSync(join(t.dataDir, "relttk", "state", "stand-in.json"), "utf8")) as { port: number };
  return await (await fetch(`http://127.0.0.1:${port}/control`, what ? { method: "POST", body: JSON.stringify(what) } : {})).json() as StandInSeen;
}
/** The sign-ins a bot's closed browser keeps: TikTok's, when there is one, beside another site's. */
function keeps(bot: string, login: string | null): void {
  const session = `bot-${bot}`, directory = join(t.dataDir, ".agent-browser", "sessions");
  const cookie = (name: string, value: string, domain: string) => ({ name, value, domain, path: "/", httpOnly: true, secure: true });
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${browserRestoreKey(session)}-${session}.json.enc`), encryptBrowserState(JSON.stringify({
    cookies: [cookie("SID", "bank-secret", ".bank.test"), cookie("sessionid", "not-tiktok", ".nottiktok.com"), cookie("ttwid", "visitor", ".tiktok.com"), ...(login ? [cookie("sessionid", login, ".tiktok.com")] : [])], origins: [],
  }), browserEngineEncryptionKey(t.dataDir)));
}
const api = async <T = TikTokLogin>(path: string, method = "GET", body?: unknown): Promise<T> => { const answer = await t.api<T>(`/api/inbound${path}`, method, body); answers.push(answer); return answer; };
const browsers = async () => (await api<{ browsers: TikTokBrowser[] }>("/tiktok-browsers")).browsers;
const connect = async (browser: string, account?: string) => {
  const { id } = await api("/tiktok-login", "POST", { browser, ...(account ? { account } : {}) });
  await expect.poll(async () => (await api(`/tiktok-login/${id}`)).state, WAIT).toMatch(/^(connected|failed)$/);
  return api(`/tiktok-login/${id}`);
};
const account = async () => (await t.overview()).accounts[0]!;
const reading = (state: string) => expect.poll(async () => (await account()).connection.state, WAIT).toBe(state);

beforeAll(async () => {
  process.env.OMB_TEST_RELTTK_DRIVER = fileURLToPath(new URL("./testing/fake-relttk-driver.ts", import.meta.url));
  // An engine is installed, but never asked: a browser that is not running is read from its saved state.
  t = await startMessageCenter((bots, dataDir) => messageCenterPlan(bots, join(dataDir, "gate")), { binaryPath: process.execPath, executablePath: process.execPath });
}, 120_000);
afterAll(async () => { delete process.env.OMB_TEST_RELTTK_DRIVER; await t?.close(); }, 60_000);

describe("reading TikTok with the login in a bot's browser", () => {
  it("offers only browsers signed in to TikTok", async () => {
    expect(await browsers()).toEqual([]);
    keeps(t.support.id, null);
    keeps(t.sales.id, `${SHOP}.first`);
    expect(await browsers()).toEqual([{ bot: t.sales.id, names: ["Sales"] }]);
    expect(await connect(t.support.id)).toMatchObject({ state: "failed", why: "signed-out" });
    expect(await connect("nobody")).toMatchObject({ state: "failed", why: "browser" });
    expect((await t.overview()).accounts).toEqual([]);
  }, 60_000);

  it("connects the account without a code, giving ReLttk TikTok's cookies and no other site's", async () => {
    expect(await connect(t.sales.id)).toMatchObject({ state: "connected", name: "Browser shop", known: false });
    expect(await account()).toMatchObject({ accountId: SHOP, state: "paused", browserBot: "Sales", relttk: { managed: true, browser: t.sales.id } });
    const seen = await standIn();
    expect(seen.codes).toBe(0);
    expect(seen.browsers.at(-1)).toEqual([".tiktok.com ttwid", ".tiktok.com sessionid"]);
  }, 60_000);

  it("wakes the main bot for a message, and for nothing else", async () => {
    await api(`/accounts/${(await account()).id}/start`, "POST");
    await reading("connected");
    await expect.poll(async () => (await account()).connection.lastSyncAt ?? 0, WAIT).toBeGreaterThan(0);
    const checks = async () => (await standIn()).requests.filter((line) => line === "GET /api/conversations").length, before = await checks();
    await expect.poll(checks, WAIT).toBeGreaterThan(before + 2);
    expect([await t.runs(), t.turns(t.main.id)], "checks with nothing new use no model").toEqual([[], []]);
    await standIn({ message: { session: SHOP, id: "first", text: PRAISE } });
    expect((await t.settled("first")).state).toBe("archived");
    expect([(await t.runs()).length, t.turns(t.main.id).length]).toEqual([1, 1]);
  }, 90_000);

  it("takes in comments on every video the account has, once asked to", async () => {
    const { id } = await account(), old = "7300000000000000001", posted = "7300000000000000002";
    await api(`/accounts/${id}`, "PATCH", { allVideos: true });
    await expect.poll(async () => (await account()).connection.videos, WAIT).toBe(1);
    await standIn({ comment: { video: old, id: "on-old", text: PRAISE } });
    await standIn({ comment: { video: posted, id: "on-new", text: PRAISE } });
    expect(await t.settled("on-old")).toMatchObject({ kind: "comment", video: { id: old, title: "Video 1" } });
    expect(await t.settled("on-new")).toMatchObject({ kind: "comment", video: { id: posted, title: "Video 2" } });
    expect((await account()).videos).toEqual([]);
    expect(await t.runs()).toHaveLength(3);
  }, 90_000);

  it("waits when TikTok ends the login, and goes on by itself once that browser is signed in again", async () => {
    await standIn({ end: SHOP });
    await reading("login_required");
    await expect.poll(async () => (await standIn()).browsers.length, WAIT).toBe(3);
    keeps(t.sales.id, `${OUTLET}.other`);
    await expect.poll(async () => (await standIn()).browsers.length, WAIT).toBe(4);
    await reading("login_required");
    keeps(t.sales.id, `${SHOP}.second`);
    await reading("connected");
    expect((await standIn()).browsers, "a login that was refused is not tried again").toHaveLength(5);
    await standIn({ message: { session: SHOP, id: "second", text: PRAISE } });
    await t.settled("second");
  }, 90_000);

  it("removes the account without signing the browser out of TikTok", async () => {
    await api(`/accounts/${(await account()).id}`, "DELETE");
    const logins = join(t.dataDir, "relttk", "state", "session");
    await expect.poll(() => readdirSync(logins), WAIT).toEqual([]);
    expect(await standIn()).toMatchObject({ forgotten: [SHOP], signedOut: [] });
    expect(await browsers()).toEqual([{ bot: t.sales.id, names: ["Sales"] }]);
  }, 30_000);

  it("keeps the browser's sign-ins out of its answers and its log", () => {
    for (const secret of [`${SHOP}.first`, `${SHOP}.second`, `${OUTLET}.other`, "bank-secret", "visitor"]) for (const place of [t.log(), JSON.stringify(answers)]) expect(place).not.toContain(secret);
  });
});
