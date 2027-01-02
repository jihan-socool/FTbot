// Signing in to TikTok inside FTbot, over HTTP, with a stand-in for ReLttk and for TikTok behind it
// (testing/fake-relttk-driver.ts). The real ReLttk is run by inbound/relttk-driver.test.ts; no test uses a real account.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { InboundAccountView, TikTokLogin, TikTokLoginStep } from "../shared/inbound-events.ts";
import type { StandInSeen, StandInStep } from "./testing/fake-relttk-driver.ts";
import { FAKE_RELTTK_TOKEN } from "./testing/fake-relttk.ts";
import { messageCenterPlan, PRAISE, startMessageCenter, WAIT, type MessageCenter } from "./testing/message-center.ts";

const SHOP = { userId: "7000000000000000100", username: "shop.test", name: "Test shop" }, OUTLET = { userId: "7000000000000000200", username: "outlet.test", name: "Outlet" };
let t: MessageCenter;
const answers: unknown[] = [];

async function standIn(what?: StandInStep): Promise<StandInSeen> {
  const { port } = JSON.parse(readFileSync(join(t.dataDir, "relttk", "state", "stand-in.json"), "utf8")) as { port: number };
  return await (await fetch(`http://127.0.0.1:${port}/control`, what ? { method: "POST", body: JSON.stringify(what) } : {})).json() as StandInSeen;
}
const api = async <T = TikTokLogin>(path: string, method = "GET", body?: unknown): Promise<T> => { const answer = await t.api<T>(`/api/inbound${path}`, method, body); answers.push(answer); return answer; };
const begin = async (account?: string) => {
  const { id } = await api("/tiktok-login", "POST", account ? { account } : {});
  const reaches = (step: Partial<TikTokLoginStep>) => expect.poll(() => api(`/tiktok-login/${id}`), WAIT).toMatchObject(step);
  await reaches({ state: "scan" });
  return { id, reaches };
};
const accounts = async () => (await t.overview()).accounts;
const account = async (of: typeof SHOP): Promise<InboundAccountView> => (await accounts()).find((one) => one.accountId === of.userId)!;
const reading = (of: typeof SHOP, state: string) => expect.poll(async () => (await account(of)).connection.state, WAIT).toBe(state);
const logins = () => readdirSync(join(t.dataDir, "relttk", "state", "session")).sort();

beforeAll(async () => {
  process.env.OMB_TEST_RELTTK_DRIVER = fileURLToPath(new URL("./testing/fake-relttk-driver.ts", import.meta.url));
  t = await startMessageCenter((bots, dataDir) => messageCenterPlan(bots, join(dataDir, "gate")));
}, 120_000);
afterAll(async () => { delete process.env.OMB_TEST_RELTTK_DRIVER; await t?.close(); }, 60_000);

describe("signing in to TikTok by its code", () => {
  it("adds the account that scanned it, paused, and takes in its messages once started", async () => {
    const login = await begin();
    expect(existsSync(join(t.dataDir, "inbound.db")), "nothing is set up before someone signed in").toBe(false);
    await standIn({ step: { state: "confirm" } });
    await login.reaches({ state: "confirm" });
    await standIn({ accept: SHOP });
    await login.reaches({ state: "connected", name: "Test shop", username: "shop.test", known: false });
    const added = await account(SHOP);
    expect(added).toMatchObject({ name: "Test shop", state: "paused", relttk: { managed: true, username: "shop.test" }, connection: { state: "off" } });
    expect((await standIn()).run, "a paused account is not connected").toEqual([]);
    const offered = async () => (await t.messages(t.main.mainThreadId ?? t.main.threadId)).find((message) => message.setupSuggestion?.kind === "tiktokTakeover");
    await expect.poll(offered, WAIT).toMatchObject({ role: "bot", text: expect.stringContaining("Want me to take over"), setupSuggestion: { signedIn: "account", name: "Test shop" } });
    expect((await account(SHOP)).state, "the main bot only asks").toBe("paused");
    await api("/offer", "POST", { threadId: t.main.mainThreadId ?? t.main.threadId, messageId: (await offered()).id, yes: true });
    expect(await account(SHOP)).toMatchObject({ state: "running", allVideos: true, collect: { direct_message: true, comment: true } });
    expect((await offered()).setupSuggestion.answer).toBe("done");
    await reading(SHOP, "connected");
    await standIn({ message: { session: SHOP.userId, id: "first", text: PRAISE } });
    expect((await t.settled("first")).state).toBe("archived");
  }, 90_000);

  it("lets a code expire, shows another, and forgets a sign-in that is cancelled", async () => {
    const first = await begin();
    await standIn({ step: { state: "failed", why: "expired" } });
    await first.reaches({ state: "expired" });
    const second = await begin();
    expect((await api(`/tiktok-login/${second.id}`) as { qr: string }).qr).not.toBe((answers.find((one) => (one as TikTokLogin).id === first.id && (one as TikTokLogin).state === "scan") as { qr: string }).qr);
    await expect(t.api(`/api/inbound/tiktok-login/${first.id}`)).rejects.toThrow(/over/);
    await api(`/tiktok-login/${second.id}`, "DELETE");
    await expect(t.api(`/api/inbound/tiktok-login/${second.id}`)).rejects.toThrow(/over/);
    await expect.poll(async () => (await standIn()).login, WAIT).toBeNull();
    expect(await accounts()).toHaveLength(1);
  }, 60_000);

  it("passes on what TikTok asks to verify, refuses what it did not ask for, and says why a sign-in failed", async () => {
    const login = await begin();
    await standIn({ step: { state: "verify", ask: "method", methods: [{ kind: "sms", to: "+1 *** 12", limited: false }, { kind: "password", to: "", limited: false }] } });
    await login.reaches({ state: "verify", ask: "method" });
    await expect(t.api(`/api/inbound/tiktok-login/${login.id}/answer`, "POST", { code: "123456" })).rejects.toThrow(/not asking/);
    await expect(t.api(`/api/inbound/tiktok-login/${login.id}/answer`, "POST", { method: 5 })).rejects.toThrow(/not asking/);
    await api(`/tiktok-login/${login.id}/answer`, "POST", { method: 1 });
    await standIn({ step: { state: "verify", ask: "password" } });
    await login.reaches({ state: "verify", ask: "password" });
    await api(`/tiktok-login/${login.id}/answer`, "POST", { password: "not-a-real-password" });
    await expect.poll(async () => (await standIn()).answers, WAIT).toEqual(["1", "not-a-real-password"]);
    await standIn({ step: { state: "failed", why: "verification" } });
    await login.reaches({ state: "failed", why: "verification" });
  }, 60_000);

  it("keeps one entry for an account that signs in again, as it was, and another for another account", async () => {
    const before = await account(SHOP);
    await api(`/accounts/${before.id}`, "PATCH", { name: "My shop" });
    const again = await begin();
    await standIn({ accept: SHOP });
    await again.reaches({ state: "connected", account: before.id, name: "My shop", known: true });
    expect(await accounts()).toHaveLength(1);
    expect(await account(SHOP)).toMatchObject({ id: before.id, name: "My shop", state: "running" });
    await reading(SHOP, "connected");
    const other = await begin();
    await standIn({ accept: OUTLET });
    await other.reaches({ state: "connected", known: false });
    await api(`/accounts/${(await account(OUTLET)).id}/start`, "POST");
    await reading(OUTLET, "connected");
    await reading(SHOP, "connected");
    expect(logins()).toEqual([`${SHOP.userId}.json`, `${OUTLET.userId}.json`]);
  }, 60_000);

  it("signs in again to an account TikTok signed out, and to no other in its place", async () => {
    const { id } = await account(SHOP);
    await standIn({ end: SHOP.userId });
    await reading(SHOP, "login_required");
    const wrong = await begin(id);
    await standIn({ accept: OUTLET });
    await wrong.reaches({ state: "failed", why: "other-account", username: "outlet.test" });
    await reading(SHOP, "login_required");
    const right = await begin(id);
    await standIn({ accept: SHOP });
    await right.reaches({ state: "connected", account: id, known: true });
    await reading(SHOP, "connected");
    await expect(t.api("/api/inbound/tiktok-login", "POST", { account: "nobody" })).rejects.toThrow();
  }, 60_000);

  it("goes on by itself after a restart", async () => {
    await t.restart();
    await reading(SHOP, "connected");
    await standIn({ message: { session: SHOP.userId, id: "after-restart", text: PRAISE } });
    await t.settled("after-restart");
    expect((await standIn()).codes, "without another code").toBe(0);
  }, 90_000);

  it("takes over an account that was set up by hand, and leaves its key nowhere", async () => {
    const { id } = await account(OUTLET);
    await api(`/accounts/${id}`, "DELETE");
    await expect.poll(logins, WAIT).toEqual([`${SHOP.userId}.json`]);
    expect((await standIn()).forgotten).toEqual([OUTLET.userId]);
    await api("/accounts", "PUT", { source: "relttk", accountId: OUTLET.userId, name: "By hand", token: FAKE_RELTTK_TOKEN, relttk: { port: 9, session: "outlet" } });
    expect(existsSync(join(t.dataDir, "relttk-token"))).toBe(true);
    const login = await begin();
    await standIn({ accept: OUTLET });
    await login.reaches({ state: "connected", account: id, name: "By hand", known: true });
    expect((await account(OUTLET)).relttk).toEqual({ managed: true, username: "outlet.test" });
    expect(existsSync(join(t.dataDir, "relttk-token"))).toBe(false);
  }, 60_000);

  it("keeps logins, codes and passwords out of its answers and its log", async () => {
    const log = t.log(), said = JSON.stringify(answers);
    for (const secret of ["stand-in-login-", "not-a-real-password", "login/qr?stand-in"]) expect(log).not.toContain(secret);
    for (const secret of ["stand-in-login-", "not-a-real-password", FAKE_RELTTK_TOKEN, '"port"', '"token"']) expect(said.replaceAll('"port":9', "")).not.toContain(secret);
    expect((await standIn()).requests.every((line) => line.startsWith("GET "))).toBe(true);
  }, 30_000);
});
