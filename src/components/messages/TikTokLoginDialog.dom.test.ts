// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { InboundAccountView, TikTokBrowser, TikTokLoginStep } from "../../../shared/inbound-events";

const fixture = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/state/store-select", () => ({ useStoreSelector: (selector: (state: unknown) => unknown) => selector({ config: {} }), useStoreDispatch: () => () => {} }));
vi.mock("@/state/api", async (original) => ({ ...await original<typeof import("@/state/api")>(), api: fixture.api }));

import { publishLiveFrame } from "@/lib/live-events";
import { useInbound } from "@/lib/inbound";
import { ApiError } from "@/state/api";
import { ChannelSettings } from "./ChannelSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const shop: InboundAccountView = {
  id: "a1", source: "relttk", accountId: "7000000000000000001", name: "Shop US", app: "TikTok", collect: { direct_message: true, comment: false }, videos: [], relttk: { managed: true, username: "shop.test" },
  state: "running", createdAt: 1, updatedAt: 1, connection: { state: "connected", gaps: [] }, today: { direct_message: 0, comment: 0 }, lastAt: null,
};
const QR = "https://www.tiktok.com/login/qr?test=1";

let browsers: TikTokBrowser[], accounts: InboundAccountView[], login: ({ id: string } & TikTokLoginStep) | null, begun: number, asked: [string, string, unknown][], refuse: string;
let root: Root;
const dialog = () => document.querySelector<HTMLElement>("[data-tiktok-login]");
const at = () => dialog()?.dataset.tiktokLogin;
const button = (text: string) => [...document.querySelectorAll("button")].find((one) => one.textContent === text)!;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const click = async (text: string) => { await act(async () => { button(text).click(); }); await settle(); };
const changed = async () => { await act(async () => { publishLiveFrame({ kind: "inbound" }); }); await settle(); };
const reaches = (step: TikTokLoginStep) => { login = { id: login!.id, ...step }; return changed(); };
const type = (input: HTMLInputElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const changes = () => asked.filter(([method]) => method !== "GET");

beforeEach(async () => {
  browsers = []; accounts = []; login = null; begun = 0; asked = []; refuse = "";
  fixture.api.mockReset().mockImplementation(async (path: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method ?? "GET", body = init.body ? JSON.parse(init.body) : undefined, [, , , part, id, what] = path.split("?")[0]!.split("/");
    asked.push([method, path.replace("/api/inbound", ""), body]);
    if (part === undefined) return { accounts };
    if (part === "tiktok-browsers") return { browsers };
    if (part === "tiktok-login") {
      if (method === "POST" && !id) {
        if (refuse) throw new ApiError(refuse, 400, { error: refuse });
        return (login = { id: `login-${++begun}`, state: "preparing", fetching: false });
      }
      if (login?.id !== id) throw new ApiError("This sign-in is over.", 404, { error: "This sign-in is over." });
      if (method === "DELETE") login = null;
      if (what === "answer") login = { id: id!, state: "checking" };
      return login ?? {};
    }
    return {};
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const Page = () => createElement(ChannelSettings, { accounts: useInbound().overview?.accounts ?? [] });
  await act(async () => { root.render(createElement(Page)); });
  await changed();
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ""; });

it("signs in from a code to a connected account, which is started only when asked", async () => {
  await click("Sign in with TikTok");
  expect(at()).toBe("preparing");
  await reaches({ state: "preparing", fetching: true });
  expect(dialog()!.textContent).toContain("downloads about 60 MB");
  await reaches({ state: "scan", qr: QR });
  expect(dialog()!.querySelector('[role="img"][aria-label="TikTok sign-in code"] svg')).not.toBeNull();
  expect(dialog()!.textContent).toContain("TikTok may limit or suspend accounts that use unofficial programs");
  await reaches({ state: "confirm" });
  expect(dialog()!.textContent).toContain("Confirm on your phone");
  accounts = [{ ...shop, state: "paused", connection: { state: "off", gaps: [] } }];
  await reaches({ state: "connected", account: "a1", name: "Shop US", username: "shop.test", known: false });
  expect(dialog()!.textContent).toContain("Account connectedShop US@shop.testThe main bot watches for new private messages and for comments on every video, sorts them and drafts answers. Nothing is sent.");
  expect(changes()).toEqual([["POST", "/tiktok-login", {}]]);
  await act(async () => { [...dialog()!.querySelectorAll("button")].find((one) => one.textContent === "Take over")!.click(); });
  await settle();
  expect(changes()[1]).toEqual(["POST", "/accounts/a1/take-over", {}]);
  expect(dialog()).toBeNull();
  expect(document.querySelector('[data-channel-account="a1"]')!.textContent).toContain("@shop.test");
});

it("gets a new code when one expires, or when asked", async () => {
  await click("Sign in with TikTok");
  await reaches({ state: "expired" });
  expect(dialog()!.textContent).toContain("This code has expired");
  expect(dialog()!.querySelector('[role="img"]')).toBeNull();
  await click("New code");
  expect([at(), begun]).toEqual(["preparing", 2]);
  await reaches({ state: "scan", qr: QR });
  await click("New code");
  expect([at(), begun]).toEqual(["preparing", 3]);
});

it("ends the sign-in when closed, by its button or by Escape", async () => {
  await click("Sign in with TikTok");
  await reaches({ state: "scan", qr: QR });
  await click("Cancel");
  expect([dialog(), login]).toEqual([null, null]);
  expect(changes().at(-1)).toEqual(["DELETE", "/tiktok-login/login-1", undefined]);
  await click("Sign in with TikTok");
  await reaches({ state: "confirm" });
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  expect([dialog(), login]).toEqual([null, null]);
});

it("says why a sign-in failed, and tries again", async () => {
  await click("Sign in with TikTok");
  await reaches({ state: "failed", why: "refused" });
  expect(dialog()!.textContent).toContain("TikTok did not complete the sign-in.");
  refuse = "Only the owner can do this.";
  await click("Try again");
  expect(dialog()!.textContent).toContain("Only the owner can do this.");
  refuse = "";
  await click("Try again");
  expect(at()).toBe("preparing");
  await reaches({ state: "failed", why: "unsupported" });
  expect(button("Try again")).toBeUndefined();
});

it("passes on what TikTok asks to verify", async () => {
  await click("Sign in with TikTok");
  await reaches({ state: "verify", ask: "method", methods: [{ kind: "email", to: "s***@example.com", limited: true }, { kind: "sms", to: "+1 *** 12", limited: false }] });
  expect(button("Code by emailUsed too often. Try it later.").disabled).toBe(true);
  await click("Code by text message+1 *** 12");
  await reaches({ state: "verify", ask: "code", to: "+1 *** 12" });
  await click("Send another code");
  await reaches({ state: "verify", ask: "code", to: "+1 *** 12" });
  await type(dialog()!.querySelector("input")!, " 123456 ");
  await click("Continue");
  await reaches({ state: "verify", ask: "password" });
  const password = dialog()!.querySelector("input")!;
  expect([password.type, password.value]).toEqual(["password", ""]);
  await type(password, " not a real one ");
  await click("Continue");
  expect(changes().slice(1).map(([, , body]) => body)).toEqual([{ method: 1 }, { resend: true }, { code: "123456" }, { password: " not a real one " }]);
});

it("signs in again to an account TikTok signed out, and names another that scanned the code", async () => {
  accounts = [{ ...shop, connection: { state: "login_required", detail: "TikTok wants a new sign-in.", gaps: [] } }];
  await changed();
  await click("Sign in again");
  expect(changes()).toEqual([["POST", "/tiktok-login", { account: "a1" }]]);
  await reaches({ state: "failed", why: "other-account", username: "outlet.test" });
  expect(dialog()!.textContent).toContain("another account, @outlet.test. Scan it with Shop US.");
  await click("Try again");
  accounts = [shop];
  await reaches({ state: "connected", account: "a1", name: "Shop US", username: "shop.test", known: true });
  expect(dialog()!.textContent).toContain("Collecting goes on.");
  await click("Done");
  expect(button("Sign in again")).toBeUndefined();
});

it("connects with the sign-in of a bot's browser, chosen from those that have one", async () => {
  await click("Use a bot's browser");
  expect(at()).toBe("pick");
  expect(dialog()!.textContent).toContain("No bot's browser is signed in to TikTok");
  browsers = [{ bot: "b1", names: ["Mango"] }, { bot: "b2", names: ["Juno", "Plum"] }];
  await click("Try again");
  expect(dialog()!.textContent).toContain("or sign it out in the browser too");
  expect(changes(), "looking begins no sign-in").toEqual([]);
  await click("Juno, Plum");
  expect(changes()).toEqual([["POST", "/tiktok-login", { browser: "b2" }]]);
  expect(at()).toBe("preparing");
  expect(dialog()!.textContent).toContain("Reading the sign-in…");
  await reaches({ state: "failed", why: "signed-out" });
  expect(dialog()!.textContent).toContain("no longer signed in to TikTok");
  await click("Try again");
  expect(at()).toBe("pick");
  await click("Juno, Plum");
  expect(begun).toBe(2);
  accounts = [{ ...shop, browserBot: "Juno", state: "paused", connection: { state: "off", gaps: [] } }];
  await reaches({ state: "connected", account: "a1", name: "Shop US", username: "shop.test", known: false });
  await click("Done");
  expect(document.querySelector('[data-channel-account="a1"]')!.textContent).toContain("@shop.test · Juno's browser");
});

it("sends the person back to the bot's browser when TikTok ended its sign-in", async () => {
  accounts = [{ ...shop, browserBot: "Mango", connection: { state: "login_required", detail: "TikTok wants a new sign-in.", gaps: [] } }];
  browsers = [{ bot: "b1", names: ["Mango"] }];
  await changed();
  const row = () => document.querySelector('[data-channel-account="a1"]')!.textContent;
  expect(row()).toContain("Sign in to TikTok again in Mango's browser. Collecting then goes on by itself.");
  await click("Remove");
  expect(row()).toContain("the browser stays signed in");
  await click("Sign in again");
  await click("Mango");
  expect(changes()).toEqual([["POST", "/tiktok-login", { account: "a1", browser: "b1" }]]);
  await reaches({ state: "failed", why: "other-account", username: "outlet.test" });
  expect(dialog()!.textContent).toContain("This browser is signed in as @outlet.test, not Shop US.");
});

it("can watch every video of the account instead of chosen ones", async () => {
  accounts = [{ ...shop, collect: { direct_message: true, comment: true } }];
  await changed();
  const row = () => document.querySelector('[data-channel-account="a1"]')!, all = () => row().querySelector<HTMLElement>('[aria-label="All videos on this account"]')!;
  expect(row().textContent).toContain("Every new comment wakes the main bot.");
  expect(row().querySelector('[aria-label="Video link or number"]')).not.toBeNull();
  await act(async () => { all().click(); });
  await settle();
  expect(changes()).toEqual([["PATCH", "/accounts/a1", { allVideos: true }]]);
  accounts = [{ ...accounts[0]!, allVideos: true, connection: { state: "connected", gaps: [], videos: 37 } }];
  await changed();
  expect(row().textContent).toContain("37 found. The ones you post later are added by themselves.");
  expect(row().querySelector('[aria-label="Video link or number"]')).toBeNull();
  accounts = [{ ...shop, collect: { direct_message: true, comment: true }, relttk: { port: 3102, session: "shop" } }];
  await changed();
  expect(all(), "only an account FTbot signed in to can list its videos").toBeNull();
});

it("still adds an account by hand under the advanced settings", async () => {
  expect(document.querySelector("form")).toBeNull();
  await click("Advanced settings");
  const form = document.querySelector("form")!;
  expect(form.textContent).toContain("TikTok may limit or suspend accounts");
  for (const [name, value] of Object.entries({ name: "By hand", accountId: "7000000000000000002", session: "outlet", port: "3102", token: "not-a-real-key" })) await type(form.querySelector(`[name="${name}"]`)!, value);
  await click("Add, paused");
  expect(changes()).toEqual([["PUT", "/accounts", { source: "relttk", name: "By hand", accountId: "7000000000000000002", token: "not-a-real-key", relttk: { port: 3102, session: "outlet" } }]]);
  expect(document.querySelector("form")).toBeNull();
});
