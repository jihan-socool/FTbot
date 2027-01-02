import { afterEach, describe, expect, it, vi } from "vitest";

import type { InboundAccount, InboundConnection, InboundEvent } from "../../shared/inbound-events.ts";
import { FAKE_RELTTK_TOKEN, startFakeRelttk, type FakeRelttk } from "../testing/fake-relttk.ts";
import { relttkSource, RELTTK_TIMING, type RelttkSourceDeps, type RelttkTiming } from "./relttk.ts";
import type { InboundSourceContext } from "./source.ts";

const ACCOUNT = "7000000000000000100", VIDEO = "7300000000000000009";
const FAST: RelttkTiming = { ...RELTTK_TIMING, retryMs: 30, retryMaxMs: 120, checkMs: 40, reconcileMs: 60_000, againMs: 40, commentsMs: 40, commentsMaxMs: 160 };
const NOT_RUN: RelttkSourceDeps["process"] = { hold: () => { throw new Error("an account set up by hand starts nothing"); } };
const open: Array<() => unknown> = [];
afterEach(async () => { for (const close of open.splice(0).reverse()) await close(); });

async function watching(prepare: (fake: FakeRelttk) => void = () => {}, more: { videos?: string[]; collect?: Partial<InboundAccount["collect"]>; token?: string; timing?: Partial<RelttkTiming>; process?: RelttkSourceDeps["process"]; relttk?: InboundAccount["relttk"]; allVideos?: boolean } = {}) {
  const fake = await startFakeRelttk(ACCOUNT);
  prepare(fake);
  open.push(() => fake.close().catch(() => {}));
  const events: InboundEvent[] = [], kept = new Map<string, unknown>(), states: string[] = [];
  let connection: InboundConnection = { state: "off", gaps: [] };
  const account: InboundAccount = { id: "l", source: "relttk", accountId: ACCOUNT, name: "Shop", collect: { direct_message: true, comment: true, ...more.collect }, state: "running", createdAt: 0, updatedAt: 0,
    videos: (more.videos ?? [VIDEO]).map((id) => ({ id, title: "" })), relttk: more.allVideos ? { managed: true, username: "shop.test" } : more.relttk ?? { port: fake.port, session: "shop" }, ...(more.allVideos ? { allVideos: true } : {}) };
  // A managed account's ReLttk runs the login named by its number.
  if (more.allVideos) { fake.status({ session: ACCOUNT }); more.process = { hold: () => ({ endpoint: async () => ({ port: fake.port, token: FAKE_RELTTK_TOKEN }), release() {} }) }; }
  const context: InboundSourceContext = {
    account, accept: (event) => { events.push(event); return { outcome: "accepted", key: event.eventId }; },
    connection: ({ gap, ...change }) => { connection = { ...connection, ...change, gaps: gap ? [gap, ...connection.gaps] : connection.gaps }; if (states.at(-1) !== connection.state) states.push(connection.state); },
    recall: (name) => structuredClone(kept.get(name)) as never, remember: (name, value) => { kept.set(name, structuredClone(value)); },
  };
  const begin = () => { const stop = relttkSource({ token: () => more.token ?? FAKE_RELTTK_TOKEN, process: more.process ?? NOT_RUN, timing: { ...FAST, ...more.timing } }).start(context); open.push(stop); return stop; };
  const stop = begin();
  return { fake, events, states, stop, begin, get connection() { return connection; }, texts: () => events.map((event) => event.text) };
}
const until = (check: () => void) => vi.waitFor(check, { timeout: 5_000, interval: 10 });
const synced = (t: { connection: InboundConnection }) => until(() => expect(t.connection).toMatchObject({ state: "connected", lastSyncAt: expect.any(Number) }));

describe("TikTok through ReLttk", () => {
  it("takes in private messages other people wrote to the bound account, whole ids and all", async () => {
    const t = await watching();
    await synced(t);
    t.fake.message("7643714214541166097", "Can I order 500 units?");
    t.fake.message("2", "in a group", { is_group: true, conv_id: "7000000000000000001" });
    t.fake.message("3", "mine", { own: true });
    t.fake.message("4", "", { kind: "system" });
    t.fake.message("5", "someone else's", { conv_id: "0:1:1:2" });
    t.fake.message("6", "", { kind: "image" });
    await until(() => expect(t.events).toHaveLength(2));
    expect(t.events[0]).toMatchObject({ source: "relttk", accountId: ACCOUNT, type: "direct_message", eventId: "7643714214541166097", conversationId: `0:1:200:${ACCOUNT}`, senderId: "200", text: "Can I order 500 units?" });
    expect(t.events[1]!.text).toBe("[image]");
  });

  it("only ever reads", async () => {
    const t = await watching((fake) => fake.waitingRequests(2));
    await synced(t);
    t.fake.message("1", "hello");
    t.fake.comment("c", "hi");
    await until(() => expect(t.events).toHaveLength(2));
    expect(new Set(t.fake.requests.map((line) => line.split(" ")[0]))).toEqual(new Set(["GET"]));
    expect(t.fake.requests.join("\n")).not.toContain(FAKE_RELTTK_TOKEN);
    expect(t.connection.detail).toContain("2 message requests wait");
  });

  it("treats the comments it finds first as old and reports each new one once", async () => {
    const t = await watching((fake) => { fake.comment("old", "from before"); });
    await synced(t);
    t.fake.comment("new", "Is this in stock?");
    // An old comment that only now enters the part that can be read.
    t.fake.comment("surfaced", "last year", { time: Math.floor(Date.now() / 1_000) - 86_400 });
    await until(() => expect(t.events).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(t.events).toMatchObject([{ type: "comment", eventId: "new", videoId: VIDEO, senderId: "300", senderName: "Lan" }]);
    t.fake.comments.find((comment) => comment.id === "new")!.replies = 3;
    await until(() => expect(t.connection.detail).toContain("3 replies"));
  });

  describe("with all of the account's videos", () => {
    const at = (fake: FakeRelttk, id: string) => fake.requests.filter((line) => line.includes(`/items/${id}/`)).length;
    const commented = (fake: FakeRelttk, video: string, id: string, more: object = {}) => { fake.comment(id, id, { video, ...more }); fake.videos.find((one) => one.id === video)!.comments += 1; };
    const own = (prepare: (fake: FakeRelttk) => void, timing: Partial<RelttkTiming> = {}) => watching(prepare, { allVideos: true, videos: [], timing });
    const many = (fake: FakeRelttk) => { for (let n = 1; n <= 40; n += 1) fake.videos.push({ id: String(n), title: `Video ${n}`, comments: 7 }); };

    it("reads only the videos whose number of comments changed, old ones and new ones too", async () => {
      const t = await own(many);
      await synced(t);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(t.fake.requests.join("\n"), "nothing changed, so no comments are asked for").not.toContain("/comments");
      expect(t.connection.videos).toBe(40);
      commented(t.fake, "2", "on a recent one");
      await until(() => expect(t.events).toMatchObject([{ type: "comment", videoId: "2", videoTitle: "Video 2", eventId: "on a recent one" }]));
      commented(t.fake, "39", "on an old one");
      await until(() => expect(t.texts()).toContain("on an old one"));
      t.fake.videos.unshift({ id: "41", title: "Just posted", comments: 0 });
      commented(t.fake, "41", "on a new one");
      await until(() => expect(t.events.at(-1)).toMatchObject({ videoId: "41", videoTitle: "Just posted" }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect([t.events.length, at(t.fake, "1"), at(t.fake, "2"), at(t.fake, "41")], "each is read twice at most").toEqual([3, 0, 2, 2]);
    });

    it("leaves comments from before alone, and finds one TikTok counted before it listed it", async () => {
      const t = await own((fake) => { fake.videos.push({ id: "1", title: "", comments: 1 }); fake.comment("old", "last week", { video: "1", time: Math.floor(Date.now() / 1_000) - 7 * 86_400 }); }, { commentsMs: 400 });
      await synced(t);
      t.fake.videos[0]!.comments += 1;
      await until(() => expect(at(t.fake, "1")).toBe(1));
      t.fake.comment("late", "late", { video: "1" });
      await until(() => expect(t.texts()).toEqual(["late"]));
    });

    it("reads back after a break what was said meanwhile, and tries a video again that could not be read", async () => {
      const t = await own(many);
      await synced(t);
      t.stop();
      commented(t.fake, "3", "while off");
      t.fake.failing(true);
      t.begin();
      await until(() => expect(t.connection.detail).toMatch(/could not be read.*502/));
      t.fake.failing(false);
      await until(() => expect(t.texts()).toEqual(["while off"]));
    });
  });

  it("reads back what the stream lost while ReLttk was away, once", async () => {
    const t = await watching();
    await synced(t);
    t.fake.message("1", "before");
    await until(() => expect(t.texts()).toEqual(["before"]));
    await t.fake.down();
    await until(() => expect(t.connection).toMatchObject({ state: "retrying", retryAt: expect.any(Number) }));
    t.fake.message("2", "during", { pushed: false });
    await t.fake.up();
    await until(() => expect(t.texts()).toEqual(["before", "during"]));
    expect(t.connection.gaps).toEqual([]);
  });

  it("reads back what came while the listener itself was off, but nothing from before it first started", async () => {
    const t = await watching((fake) => fake.message("0", "last week", { time: Date.now() - 7 * 86_400_000 }));
    await synced(t);
    t.stop();
    t.fake.message("1", "while off", { pushed: false });
    t.begin();
    await until(() => expect(t.texts()).toEqual(["while off"]));
  });

  it("reports what it could not read back as a gap", async () => {
    const t = await watching(undefined, { videos: [] });
    await synced(t);
    t.stop();
    for (let n = 0; n < 230; n += 1) t.fake.message(String(n), `m${n}`, { pushed: false });
    t.begin();
    await until(() => expect(t.events).toHaveLength(200));
    expect(t.connection.gaps).toMatchObject([{ why: expect.stringContaining("more than 200 messages") }]);
  });

  it("reports comments that came faster than they can be read", async () => {
    const t = await watching((fake) => fake.comment("first", "one"), { timing: { commentsMs: 300 } });
    await synced(t);
    for (let n = 0; n < 205; n += 1) t.fake.comment(`c${n}`, "wow");
    await until(() => expect(t.connection.gaps).toHaveLength(1));
    expect(t.connection.detail).toContain("Only 200");
  });

  it("says when a sign-in is needed, and reads nothing from another account", async () => {
    const t = await watching((fake) => fake.signedIn(false));
    await until(() => expect(t.connection).toMatchObject({ state: "login_required" }));
    t.fake.signedIn(true);
    t.fake.status({ user_id: "999" });
    await until(() => expect(t.connection.detail).toContain("another account"));
    t.fake.message("1", "not for us");
    t.fake.status({ needs_login: true });
    await until(() => expect(t.connection.detail).toContain("new sign-in"));
    expect(t.events).toEqual([]);
    t.fake.status({ user_id: ACCOUNT, needs_login: false });
    await synced(t);
  });

  it("keeps trying after errors, without repeating what ReLttk's errors quote", async () => {
    const t = await watching((fake) => fake.failing(true));
    await until(() => expect(t.connection.detail).toMatch(/could not be read.*502/));
    expect(JSON.stringify(t.connection)).not.toContain("secret chat text");
    t.fake.failing(false);
    await synced(t);
  });

  it("says when the token is refused", async () => {
    const t = await watching(undefined, { token: "wrong" });
    await until(() => expect(t.connection).toMatchObject({ state: "retrying", detail: expect.stringContaining("refused the API token") }));
    expect(JSON.stringify(t.connection)).not.toContain("wrong");
  });

  it("reads only what the account collects", async () => {
    const chats = await watching(undefined, { collect: { comment: false } }), comments = await watching(undefined, { collect: { direct_message: false } });
    await synced(chats); await synced(comments);
    for (const { fake } of [chats, comments]) { fake.message("1", "hello"); fake.comment("c", "hi"); }
    await until(() => { expect(chats.texts()).toEqual(["hello"]); expect(comments.texts()).toEqual(["hi"]); });
    expect(chats.fake.requests.join("\n")).not.toContain("/comments");
  });

  it("does nothing more once stopped", async () => {
    const t = await watching();
    await synced(t);
    t.stop();
    const before = t.fake.requests.length;
    t.fake.message("1", "late");
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect([t.events, t.fake.requests.length]).toEqual([[], before]);
  });
});
