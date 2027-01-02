import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { InboundAccount } from "../../shared/inbound-events.ts";
import type { TikTokTakeoverOffer } from "../../shared/tiktok-takeover.ts";
import { createTakeover, type TakeoverDeps } from "./takeover.ts";

const USER = "7000000000000000100";
type Row = { id: string; setupSuggestion?: TikTokTakeoverOffer };
type Ended = Awaited<ReturnType<TakeoverDeps["browsers"]["connect"]>>;
let dataDir: string, rows: Row[], accounts: InboundAccount[], said: string[], busy: boolean, signedIn: string | null, looks: number, connecting: (ended: Ended) => void, visit: (bot: string) => void;
let takeover: ReturnType<typeof createTakeover>;

const account = (more: Partial<InboundAccount> = {}): InboundAccount => ({ id: "a1", source: "relttk", accountId: USER, name: "Shop", collect: { direct_message: true, comment: true }, videos: [], relttk: { managed: true, username: "shop" }, state: "paused", createdAt: 1, updatedAt: 1, ...more });
const card = (at = -1) => rows.at(at)?.setupSuggestion;
const start = () => createTakeover({
  dataDir, mainBot: () => ({ id: "main", name: "Mango" }) as never, mainThread: () => "t", threadBusy: () => busy, line: (_thread, name) => `${name}?`, posted: (_bot, _thread, text) => said.push(text),
  store: {
    appendMessage: (_thread: string, message: object) => { const row = { id: `m${rows.length}`, ...message }; rows.push(row); return row; },
    patchMessage: (_thread: string, id: string, patch: object) => Object.assign(rows.find((row) => row.id === id)!, patch),
    messagesFor: () => rows, patchTask: () => null, bot: () => ({ name: "Juno" }),
  } as never,
  browsers: { visited: (listener) => { visit = listener; }, accountIn: async () => { looks += 1; return signedIn; }, connect: () => new Promise((resolve) => { connecting = resolve; }) },
  accounts: () => accounts,
  signedIn: ({ accountId, username, browser }) => { accounts.push(account({ accountId, relttk: { managed: true, username, browser } })); return accounts.at(-1)!; },
  takeOver: (id) => { const found = accounts.find((one) => one.id === id)!; Object.assign(found, { state: "running", allVideos: true }); return found; },
  lookMs: 1_000, lookForMs: 10_000,
});
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  dataDir = mkdtempSync(join(tmpdir(), "takeover-"));
  rows = []; accounts = []; said = []; busy = false; signedIn = null; looks = 0;
  takeover = start();
});
afterEach(() => { takeover.close(); vi.useRealTimers(); rmSync(dataDir, { recursive: true, force: true }); });

it("offers an account once, starts nothing by itself, and takes it over when asked", () => {
  accounts = [account()];
  takeover.offer(USER, { account: "a1", name: "Shop" });
  takeover.offer(USER, { account: "a1", name: "Shop" });
  expect([rows.length, said, card()]).toEqual([1, ["Shop?"], { kind: "tiktokTakeover", signedIn: "account", name: "Shop" }]);
  expect(accounts[0]!.state).toBe("paused");
  takeover.answer("t", "m0", true);
  expect([accounts[0]!.state, accounts[0]!.allVideos, card()!.answer]).toEqual(["running", true, "done"]);
  expect(() => takeover.answer("t", "m0", true)).toThrow(/already/);
  expect(() => takeover.answer("t", "made-up", true)).toThrow(/gone/);
});

it("remembers a refusal after a restart", () => {
  accounts = [account()];
  takeover.offer(USER, { account: "a1", name: "Shop" });
  takeover.answer("t", "m0", false);
  takeover.close();
  takeover = start();
  takeover.offer(USER, { account: "a1", name: "Shop" });
  expect([rows.length, card()!.answer, accounts[0]!.state]).toEqual([1, "notNow", "paused"]);
});

it("waits until the main bot's chat is free, and needs no answer once the account is taken over elsewhere", async () => {
  accounts = [account()];
  busy = true;
  takeover.offer(USER, { account: "a1", name: "Shop" });
  await pass(3_000);
  expect(rows).toEqual([]);
  busy = false;
  await pass(1_000);
  expect(card()).toMatchObject({ signedIn: "account" });
  Object.assign(accounts[0]!, { state: "running" });
  takeover.settle();
  expect(card()!.answer, "its comments are not watched yet").toBeUndefined();
  accounts[0]!.allVideos = true;
  takeover.settle();
  expect(card()!.answer).toBe("done");
});

it("looks at a browser only while it is on TikTok, and offers the account once someone signed in there", async () => {
  await pass(60_000);
  expect(looks, "a browser that never went there is not looked at").toBe(0);
  visit("juno");
  await pass(3_000);
  expect([looks, rows.length]).toEqual([3, 0]);
  await pass(60_000);
  const before = looks;
  await pass(60_000);
  expect(looks, "nor one that left").toBe(before);
  signedIn = USER;
  visit("juno");
  await pass(1_000);
  expect(card()).toEqual({ kind: "tiktokTakeover", signedIn: "browser", name: "Juno" });
  takeover.answer("t", "m0", true);
  expect([card()!.answer, accounts]).toEqual(["working", []]);
  connecting({ state: "failed", why: "signed-out" });
  await pass(0);
  expect(card()).toMatchObject({ problem: "signed-out" });
  takeover.answer("t", "m0", true);
  expect(card()).not.toHaveProperty("problem");
  connecting({ state: "done", userId: USER, username: "shop", name: "Shop" });
  await pass(0);
  expect([card()!.answer, accounts[0]!.state, accounts[0]!.relttk]).toEqual(["done", "running", { managed: true, username: "shop", browser: "juno" }]);
  visit("juno");
  await pass(5_000);
  expect(rows).toHaveLength(1);
});

it("does not offer an account that is already here, and lets a cut-off connection be asked for again", async () => {
  accounts = [account()];
  signedIn = USER;
  visit("juno");
  await pass(5_000);
  expect(rows).toEqual([]);
  accounts = [];
  visit("juno");
  await pass(1_000);
  takeover.answer("t", "m0", true);
  takeover.close();
  takeover = start();
  takeover.open();
  expect(card()!.answer).toBeUndefined();
});
