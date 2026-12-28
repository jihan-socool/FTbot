// What a scan may ask, whom, and what an amount does: the acceptance list of docs/tiktok-promotion.md up to approval.
import { describe, expect, it } from "vitest";

import { FAKE_ADVERTISER, STRONG_POST, YOUNG_POST } from "../testing/fake-tiktok.ts";
import { approve, askedOnce, card, fake, HOUR, later, MAIN, only, OWNER, questions, restart, reviewed, useTikTokWorld, world } from "../testing/tiktok-world.ts";
import { QUESTION_MS, type Destination } from "./service.ts";

const SECOND_POST = "7300000000000000009";
useTikTokWorld();

describe("analysis", () => {
  it("works on TikTok Social alone, and never asks for money", async () => {
    world.signed.business = "not-connected";
    const one = await askedOnce();
    expect(one.card).toMatchObject({ phase: "finding", blocker: "business-not-connected", post: { id: STRONG_POST } });
    expect(one.card.ask).toBeUndefined();
    expect((await world.service.amount(one.id, "50", OWNER)).ok).toBe(false);
    expect(fake.calls.every((call) => call.path === "tt-ads-mcp-organic-social")).toBe(true);
  });

  it("invents nothing for missing watch time, zero views or a page seen twice", async () => {
    fake.state.overlap = 5;
    fake.state.posts = [...Array.from({ length: 20 }, (_, index) => ({ ...fake.state.posts[4]!, item_id: `71000000000000000${index + 10}`, create_time: fake.state.posts[4]!.create_time - index * 3_600 })), ...fake.state.posts];
    const strong = fake.state.posts.find((post) => post.item_id === STRONG_POST)!;
    Object.assign(strong, { average_time_watched: null, full_video_watched_rate: null });
    fake.state.posts.push({ ...fake.state.posts[0]!, item_id: "7000000000000000099", video_views: 0 });
    await world.service.scan();
    expect(world.store.open()).toEqual([]);
    const seen = world.store.histories("creator-1");
    expect(new Set(seen.map((one) => one.post.id)).size).toBe(seen.length);
    expect(seen.every((one) => one.seen.length === 1)).toBe(true);
  });

  it("asks once, privately, about the strong post out of a strong, a weak and a young one", async () => {
    expect(await world.service.scan()).toEqual({ outcome: "asked" });
    const one = only();
    expect(one.card).toMatchObject({ phase: "asking", post: { id: STRONG_POST }, ask: { currency: "USD", minimum: "40" }, runDays: 2 });
    expect(world.drawn).toHaveLength(1);
    expect(world.drawn[0]!.to).toEqual(MAIN);
    expect(world.notified).toEqual([one.id]);

    later(HOUR);
    expect(await world.service.scan()).toEqual({ outcome: "quiet" });
    restart();
    later(HOUR);
    await world.service.scan();
    expect(world.store.open().map((found) => found.id)).toEqual([one.id]);
    expect(world.notified).toEqual([]);
    expect(fake.mutations()).toEqual([]);
  });

  it("asks about a young post once its evidence has grown", async () => {
    fake.state.posts = fake.state.posts.filter((post) => post.item_id !== STRONG_POST);
    expect(await world.service.scan()).toEqual({ outcome: "quiet" });
    later(80 * HOUR);
    Object.assign(fake.state.posts.find((post) => post.item_id === YOUNG_POST)!, { video_views: 9_000, likes: 720, comments: 90, shares: 90, full_video_watched_rate: 0.5, average_time_watched: 15 });
    expect(await world.service.scan()).toEqual({ outcome: "asked" });
    expect(only().card.post.id).toBe(YOUNG_POST);
  });

  it("tells a failed read from a quiet scan", async () => {
    fake.state.faults.set("account_user_post_list_get", "down");
    expect(await world.service.scan()).toEqual({ outcome: "failed", trouble: "social-unreachable" });
    expect(world.settings.get().scan).toMatchObject({ outcome: "failed", trouble: "social-unreachable" });
    fake.revokeAll();
    expect(await world.service.scan()).toEqual({ outcome: "failed", trouble: "social-sign-in" });
  });

  it("asks nobody when the AI answers nonsense or cannot answer", async () => {
    restart({ ask: () => "Launch everything with 500 dollars!" });
    expect(await world.service.scan()).toEqual({ outcome: "quiet" });
    restart({ ask: () => { throw new Error("no engine"); } });
    expect(await world.service.scan()).toEqual({ outcome: "failed", trouble: "analysis-failed" });
    expect(world.store.open()).toEqual([]);
  });
});

describe("the question", () => {
  it("is handed over by a specialist and still asked by the main bot", async () => {
    restart({ analyst: "specialist" });
    const one = await askedOnce();
    expect(world.handedOff).toEqual([one.id]);
    expect(world.drawn[0]!.to).toEqual(MAIN);
  });

  it("hands nothing over when the main bot did the analysis", async () => {
    await askedOnce();
    expect(world.handedOff).toEqual([]);
  });

  it("is held, with a setup error, while there is no main bot chat, and delivered once there is", async () => {
    let to: Destination | null = null;
    restart({ destination: () => to });
    expect(await world.service.scan()).toEqual({ outcome: "failed", trouble: "no-main-bot" });
    expect(world.drawn).toEqual([]);
    const held = only();
    expect((await world.service.amount(held.id, "50", OWNER)).ok).toBe(false);
    to = MAIN;
    later(HOUR);
    await world.service.scan();
    expect(world.drawn[0]!.to).toEqual(MAIN);
    expect(only().messageId).toBeDefined();
  });

  it("is only its operator's to answer", async () => {
    const one = await askedOnce();
    for (const result of [await world.service.amount(one.id, "50", "someone-else"), world.service.skip(one.id, "someone-else"), world.service.snooze(one.id, 24, "someone-else")]) {
      expect(result).toEqual({ ok: false, code: "not-yours" });
    }
    expect(world.service.pending(MAIN.threadId, "someone-else")).toEqual([]);
    expect(card(one.id).phase).toBe("asking");
  });

  it("stays closed after a dismissal until it is reopened", async () => {
    const one = await askedOnce();
    world.service.skip(one.id, OWNER);
    later(HOUR);
    await world.service.scan();
    expect(world.store.open()).toEqual([]);
    expect(world.service.dismissed()).toEqual([{ postId: STRONG_POST, title: "Behind the scenes" }]);
    world.service.reopen(STRONG_POST);
    await world.service.scan();
    expect(only().id).not.toBe(one.id);
  });

  it("comes back after a snooze only once its time has passed", async () => {
    const one = await askedOnce();
    world.service.snooze(one.id, 24, OWNER);
    later(23 * HOUR);
    await world.service.scan();
    expect(world.store.open()).toEqual([]);
    later(2 * HOUR);
    await world.service.scan();
    expect(only().card.phase).toBe("asking");
  });

  it("closes unanswered without spending and is not repeated", async () => {
    const one = await askedOnce();
    later(QUESTION_MS + 1);
    await world.service.scan();
    expect(card(one.id).phase).toBe("expired");
    await world.service.scan();
    expect(world.store.open()).toEqual([]);
    expect(fake.mutations()).toEqual([]);
  });

  it("is withdrawn when the post stops doing well", async () => {
    const one = await askedOnce();
    Object.assign(fake.state.posts.find((post) => post.item_id === STRONG_POST)!, { full_video_watched_rate: 0.1, average_time_watched: 3 });
    later(HOUR);
    await world.service.scan();
    expect(card(one.id).phase).toBe("withdrawn");
  });
});

describe("the amount and the review", () => {
  it("lists every pending post, so a bare 50 can be told apart", async () => {
    fake.state.posts.push({ ...fake.state.posts.find((post) => post.item_id === STRONG_POST)!, item_id: SECOND_POST, caption: "Second hit" });
    await world.service.scan();
    expect(world.service.pending(MAIN.threadId, OWNER)).toHaveLength(2);
    expect(world.service.pending("another-room", OWNER)).toEqual([]);
  });

  it("turns USD 50 over two days into a USD 50 plan and writes nothing", async () => {
    const one = await reviewed("50");
    expect(one.card.plan).toMatchObject({ action: "launch", total: { currency: "USD", amount: "50" }, objective: "VIDEO_VIEWS", optimization: "ENGAGED_VIEW", advertiser: { id: FAKE_ADVERTISER }, markets: ["US"], timeZone: "UTC" });
    expect(one.card.plan!.endsAt - one.card.plan!.startsAt).toBe(48 * HOUR);
    expect(fake.mutations()).toEqual([]);
  });

  it("refuses less than TikTok's minimum for the run", async () => {
    const one = await askedOnce();
    await world.service.amount(one.id, "39", OWNER);
    expect(card(one.id)).toMatchObject({ phase: "asking", problem: { code: "below-minimum", params: { amount: "USD 40", days: 2 } } });
    expect(card(one.id).plan).toBeUndefined();
  });

  it("shows the stand-in objective when the goal has none of its own", async () => {
    world.settings.update((config) => { config.settings.goal = "interactions"; });
    const one = await askedOnce();
    expect(one.card.objective).toEqual({ objective: "VIDEO_VIEWS", optimization: "ENGAGED_VIEW", substitute: true });
    await world.service.amount(one.id, "50", OWNER);
    expect(card(one.id).plan).toMatchObject({ substitute: true });
  });

  it("counts money already held for other videos against the balance", async () => {
    fake.state.advertiser.balance = 90;
    fake.state.posts.push({ ...fake.state.posts.find((post) => post.item_id === STRONG_POST)!, item_id: SECOND_POST, caption: "Second hit" });
    await world.service.scan();
    const [first, second] = questions();
    await world.service.amount(first!.id, "50", OWNER);
    await approve(world.store.get(first!.id)!);
    await world.launcher.idle();
    await world.service.amount(second!.id, "50", OWNER);
    expect(card(second!.id)).toMatchObject({ phase: "asking", problem: { code: "over-balance" } });
  });

  it.each([
    ["rights were revoked", () => fake.state.noRights.add(STRONG_POST), "no-spark-rights"],
    ["the ad account was stopped", () => { fake.state.advertiser.status = "STATUS_LIMIT"; }, "advertiser-inactive"],
    ["another ad already runs the post", () => fake.state.ads.push({ ad_id: "1", adgroup_id: "1", tiktok_item_id: STRONG_POST, operation_status: "ENABLE", secondary_status: "AD_STATUS_DELIVERY_OK" }), "active-promotion"],
  ])("withdraws at confirmation when %s", async (_, happen, blocker) => {
    const one = await reviewed();
    happen();
    await approve(one);
    expect(card(one.id)).toMatchObject({ phase: "withdrawn", blocker });
    expect(fake.mutations()).toEqual([]);
  });

  it("explains a connection without the tools a capped launch needs, and keeps the analysis", async () => {
    fake.state.hidden.add("adgroup_create");
    const one = await askedOnce();
    expect(one.card).toMatchObject({ phase: "finding", blocker: "tools-missing" });
  });
});
