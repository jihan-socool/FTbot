// The driver with the real, pinned ReLttk and a stand-in for TikTok (server/testing/fake-relttk-network.py). It needs ReLttk's parts,
// which are fetched into the folder OMB_TEST_RELTTK_PARTS names; without one these tests are skipped.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SiteCookie } from "../browser-sites.ts";
import { RELTTK_DRIVER, relttkEnvironment, relttkParts, relttkPython } from "./relttk-parts.ts";
import { createRelttkProcess, type RelttkLoginEvent, type RelttkProcess } from "./relttk-process.ts";

const ROOT = process.env.OMB_TEST_RELTTK_PARTS, USER = "7000000000000000100", OTHER = "7000000000000000200";
const STAND_IN = fileURLToPath(new URL("../testing/fake-relttk-network.py", import.meta.url));
let parts: string, state: string, plan: string, relttk: RelttkProcess, open: Array<() => void>;
const tiktok = (now: object) => writeFileSync(plan, JSON.stringify(now));
const asked = () => (existsSync(`${plan}.log`) ? readFileSync(`${plan}.log`, "utf8").split("\n") : []);
const saved = () => readdirSync(join(state, "session")).sort();
const until = <T>(check: () => T) => vi.waitFor(check, { timeout: 20_000, interval: 50 });

const inBrowser = (user: string): SiteCookie[] => [
  { name: "sessionid", value: "stale-www", domain: "www.tiktok.com" }, { name: "sessionid", value: `secret-${user}`, domain: ".tiktok.com" },
  { name: "multi_sids", value: `${user}%3Ax`, domain: ".tiktok.com" }, { name: "sessionid", value: "another-site", domain: ".nottiktok.com" },
];
const file = (user: string) => JSON.parse(readFileSync(join(state, "session", `${user}.json`), "utf8")) as Record<string, unknown>;

function signIn(expect_ = "", browser?: SiteCookie[]) {
  const heard: RelttkLoginEvent[] = [];
  const login = relttk.login(expect_, (event) => heard.push(event), browser);
  open.push(login.cancel);
  return { ...login, heard, states: () => heard.map((event) => event.state), reaches: (step: string) => until(() => expect(heard.at(-1)?.state).toBe(step)) };
}
async function get(path: string, method = "GET") {
  const hold = relttk.hold("0");
  open.push(hold.release);
  const { port, token } = await hold.endpoint();
  return fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: `Bearer ${token}` } });
}

describe.skipIf(!ROOT)("the real ReLttk with a stand-in for TikTok", () => {
  beforeAll(async () => { parts = await relttkParts(ROOT!); }, 300_000);
  beforeEach(() => {
    state = mkdtempSync(join(tmpdir(), "relttk-state-"));
    mkdirSync(join(state, "session"));
    plan = join(state, "plan.json");
    open = [];
    relttk = createRelttkProcess({ launch: async () => ({ command: relttkPython(parts), args: ["-I", "-B", STAND_IN, plan, RELTTK_DRIVER, parts, state], env: relttkEnvironment(state), cwd: state }) });
  });
  afterEach(async () => { for (const close of open) close(); relttk.stop(); await new Promise((resolve) => setTimeout(resolve, 300)); rmSync(state, { recursive: true, force: true }); });

  it("shows a code, sees it scanned and accepted, and keeps the login in a file only this user reads", async () => {
    tiktok({ status: "new" });
    const login = signIn();
    await login.reaches("scan");
    expect(login.heard.at(-1)).toMatchObject({ qr: "https://www.tiktok.com/login/qr?token=not-a-real-code" });
    tiktok({ status: "scanned" });
    await login.reaches("confirm");
    tiktok({ status: "confirmed" });
    await login.reaches("done");
    expect(login.heard.at(-1)).toEqual({ state: "done", userId: USER, username: "shop.test", name: "Test shop" });
    expect(JSON.stringify(login.heard)).not.toContain("secret-");
    expect(saved()).toEqual([`${USER}.json`]);
    if (process.platform !== "win32") expect(statSync(join(state, "session", `${USER}.json`)).mode & 0o077).toBe(0);
  }, 60_000);

  it("says when a code expired, when TikTok gives none, and nothing more once it is cancelled", async () => {
    tiktok({ status: "expired" });
    const first = signIn();
    await first.reaches("failed");
    expect(first.heard).toEqual([{ state: "scan", qr: expect.any(String) }, { state: "failed", why: "expired" }]);
    tiktok({ status: "down" });
    const second = signIn();
    await second.reaches("failed");
    expect(second.heard).toEqual([{ state: "failed", why: "no-code" }]);
    tiktok({ status: "new" });
    const third = signIn();
    await third.reaches("scan");
    third.cancel();
    tiktok({ status: "confirmed" });
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(third.states()).toEqual(["scan"]);
    expect(saved()).toEqual([]);
  }, 60_000);

  it("asks how to verify, sends a code again, and fails on a wrong one", async () => {
    tiktok({ status: "verify" });
    const login = signIn();
    await login.reaches("verify");
    expect(login.heard.at(-1)).toEqual({ state: "verify", ask: "method", to: "", methods: [{ kind: "sms", to: "+1 *** 12", limited: false }, { kind: "password", to: "", limited: true }] });
    login.answer("0");
    await until(() => expect(login.heard.at(-1)).toMatchObject({ ask: "code", to: "+1 *** 12" }));
    login.answer("resend");
    await until(() => expect(login.heard.filter((event) => event.state === "verify")).toHaveLength(3));
    login.answer("123456");
    await login.reaches("done");
    const wrong = signIn();
    await wrong.reaches("verify");
    wrong.answer("0");
    await until(() => expect(wrong.heard.at(-1)).toMatchObject({ ask: "code" }));
    wrong.answer("000000");
    await wrong.reaches("failed");
    expect(wrong.heard.at(-1)).toMatchObject({ why: "verification" });
  }, 60_000);

  it("keeps no login of another account than the one asked for, and signs it out", async () => {
    tiktok({ status: "confirmed", user: OTHER, username: "someone.else" });
    const login = signIn(USER);
    await login.reaches("failed");
    expect(login.heard.at(-1)).toEqual({ state: "failed", why: "other-account", username: "someone.else" });
    expect(saved()).toEqual([]);
    expect(asked()).toContain("GET /logout");
  }, 60_000);

  it("connects a held account, asks for a new sign-in when TikTok ended it, and goes on with the new one", async () => {
    tiktok({ status: "confirmed" });
    await signIn().reaches("done");
    const hold = relttk.hold(USER);
    open.push(hold.release);
    const session = async () => (await (await get("/api/sessions")).json() as { sessions: object[] }).sessions.find((one) => (one as { session: string }).session === USER);
    await vi.waitFor(async () => expect(await session()).toMatchObject({ user_id: USER, connected: true, needs_login: false }), { timeout: 20_000 });
    tiktok({ status: "confirmed", closed: true });
    hold.release();
    await vi.waitFor(async () => expect(await session()).toMatchObject({ running: false }), { timeout: 20_000 });
    open.push(relttk.hold(USER).release);
    await vi.waitFor(async () => expect(await session()).toMatchObject({ connected: false, needs_login: true }), { timeout: 20_000 });
    const before = asked().filter((line) => line.includes("qrcode")).length;
    tiktok({ status: "confirmed" });
    await signIn(USER).reaches("done");
    await vi.waitFor(async () => expect(await session()).toMatchObject({ connected: true, needs_login: false }), { timeout: 20_000 });
    expect(asked().filter((line) => line.includes("get_qrcode")), "an account that waits asks TikTok for no code by itself").toHaveLength(before / 2 + 1);
  }, 90_000);

  it("serves only reads, and only with the token", async () => {
    tiktok({ status: "new" });
    const hold = relttk.hold("0");
    open.push(hold.release);
    const { port } = await hold.endpoint();
    expect((await fetch(`http://127.0.0.1:${port}/api/sessions`)).status).toBe(401);
    expect((await get("/api/sessions")).status).toBe(200);
    for (const path of ["/api/messages/send", "/api/conversations/accept", "/api/conversations/read", "/api/users/1/block", "/api/sessions/1/stop"]) expect((await get(path, "POST")).status, path).toBe(404);
  }, 60_000);

  it("takes a browser's login without a code, connects with it, and forgets it without signing it out", async () => {
    tiktok({});
    const login = signIn("", inBrowser(USER));
    await login.reaches("done");
    expect(login.heard).toEqual([{ state: "checking" }, { state: "done", userId: USER, username: "shop.test", name: "Test shop" }]);
    expect(file(USER)).toEqual({ sessionid: `secret-${USER}`, multi_sids: `${USER}%3Ax`, _browser: true });
    if (process.platform !== "win32") expect(statSync(join(state, "session", `${USER}.json`)).mode & 0o077).toBe(0);
    open.push(relttk.hold(USER).release);
    await vi.waitFor(async () => expect((await (await get("/api/sessions")).json() as { sessions: object[] }).sessions).toContainEqual(expect.objectContaining({ session: USER, user_id: USER, connected: true })), { timeout: 20_000 });
    await relttk.forget(USER);
    expect(saved()).toEqual([]);
    expect(asked().filter((line) => /logout|qrcode/.test(line))).toEqual([]);
  }, 60_000);

  it("lists an account's videos across pages, with how many comments each has and nothing else", async () => {
    tiktok({});
    await signIn("", inBrowser(USER)).reaches("done");
    open.push(relttk.hold(USER).release);
    const list = async (count: number) => (await (await get(`/api/profiles/shop.test/videos?session=${USER}&count=${count}`)).json() as { videos: object[] }).videos;
    await vi.waitFor(async () => expect(await list(1_000)).toHaveLength(45), { timeout: 20_000 });
    expect(await list(30)).toHaveLength(30);
    expect((await list(1_000))[44]).toEqual({ id: "7300000000000000044", title: "Video 44", comments: 44 });
  }, 60_000);

  it("leaves a browser's login alone when it is another account's, over, or missing", async () => {
    tiktok({ user: OTHER, username: "someone.else" });
    const other = signIn(USER, inBrowser(OTHER));
    await other.reaches("failed");
    expect(other.heard.at(-1)).toEqual({ state: "failed", why: "other-account", username: "someone.else" });
    tiktok({ ended: true });
    for (const cookies of [inBrowser(USER), [{ name: "ttwid", value: "visitor", domain: ".tiktok.com" }]]) {
      const over = signIn("", cookies);
      await over.reaches("failed");
      expect(over.heard.at(-1)).toEqual({ state: "failed", why: "signed-out" });
    }
    expect(saved()).toEqual([]);
    expect(asked()).not.toContain("GET /logout");
  }, 60_000);

  it("keeps a code on screen while a browser's login is taken up again, and signs out at TikTok a login of its own that replaced one", async () => {
    tiktok({ status: "new" });
    const code = signIn();
    await code.reaches("scan");
    await signIn("", inBrowser(USER)).reaches("done");
    tiktok({ status: "confirmed" });
    await code.reaches("done");
    expect(file(USER)).not.toHaveProperty("_browser");
    await relttk.forget(USER);
    expect(asked()).toContain("GET /logout");
  }, 60_000);

  it("signs out at TikTok and removes the login when an account is forgotten", async () => {
    tiktok({ status: "confirmed" });
    await signIn().reaches("done");
    await relttk.forget(USER);
    expect(saved()).toEqual([]);
    expect(asked()).toContain("GET /logout");
  }, 60_000);
});
