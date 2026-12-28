import { describe, expect, it } from "vitest";
import { assess, FRESH_MS, inWindow, metricsAt, type Observation, type PostHistory } from "./metrics.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 20, 12);
const numbers = { views: 4_000, likes: 160, comments: 20, shares: 20, completionRate: 0.3, averageWatchSec: 9, follows: 8 };

function history(id: string, ageHours: number, over: Partial<Observation> = {}, rest: Partial<PostHistory> & { durationSec?: number } = {}): PostHistory {
  return { post: { id, createdAt: NOW - ageHours * HOUR, durationSec: rest.durationSec ?? 20 }, seen: [{ postId: id, at: NOW, ...numbers, ...over }], promoted: rest.promoted ?? false };
}
const usual = (count = 6): PostHistory[] => Array.from({ length: count }, (_, index) => history(`old-${index}`, 240 + index));
const strong = { views: 9_000, likes: 720, comments: 90, shares: 90, completionRate: 0.48, averageWatchSec: 14, follows: 40 };

describe("TikTok metrics", () => {
  it("treats a missing value and a zero denominator as unavailable", () => {
    expect(metricsAt(history("a", 80, { views: 0 }), 0)).toEqual({ completionRate: null, watchedShare: null, viewsPerHour: null, interactionRate: null, followsPerView: null });
    expect(metricsAt(history("a", 80, { averageWatchSec: null, likes: null }), 0)).toMatchObject({ watchedShare: null, interactionRate: null, completionRate: 0.3 });
  });

  it("measures growth only between two timed observations", () => {
    const one = history("a", 80);
    expect(metricsAt(one, 0).viewsPerHour).toBeNull();
    one.seen.unshift({ postId: "a", at: NOW - 2 * HOUR, ...numbers, views: 3_000 });
    expect(metricsAt(one, 1).viewsPerHour).toBe(500);
    one.seen[0]!.views = 5_000;
    expect(metricsAt(one, 1).viewsPerHour).toBeNull();
  });

  it("promotes only on the goal's signal with an independent one behind it", () => {
    const found = assess(history("new", 80, strong), usual(), "views", NOW)!;
    expect(found).toMatchObject({ promotable: true, primary: "completionRate", support: ["interactionRate"], thin: [] });
    expect(assess(history("new", 80, { ...strong, likes: 200, comments: 40, shares: 30 }), usual(), "views", NOW)).toMatchObject({ promotable: false });
    expect(assess(history("new", 80, { completionRate: 0.1, averageWatchSec: 3 }), usual(), "views", NOW)).toMatchObject({ promotable: false, weak: true });
  });

  it("waits when the evidence is young, small, stale, short of comparisons or at odds", () => {
    const thin = (post: PostHistory, others = usual(), now = NOW) => assess(post, others, "views", now)!.thin;
    expect(thin(history("new", 1, strong))).toContain("new");
    expect(thin(history("new", 80, { ...strong, views: 100 }))).toContain("few-views");
    expect(thin(history("new", 80, strong), usual(), NOW + FRESH_MS + 1)).toContain("stale");
    expect(thin(history("new", 80, strong), usual(4))).toContain("few-comparable");
    expect(thin(history("new", 80, { ...strong, averageWatchSec: 2 }))).toContain("conflict");
  });

  it("compares like with like: similar length, similar age, no paid traffic", () => {
    const longer = usual().map((one) => ({ ...one, post: { ...one.post, durationSec: 120 } }));
    expect(assess(history("new", 80, strong), longer, "views", NOW)!.thin).toContain("few-comparable");
    expect(assess(history("new", 10, strong), usual(), "views", NOW)!.thin).toContain("few-comparable");
    expect(assess(history("new", 80, strong), usual().map((one) => ({ ...one, promoted: true })), "views", NOW)!.thin).toContain("few-comparable");
  });

  it("ranks by the goal, and marks a stand-in for follows TikTok does not report", () => {
    const watched = history("watched", 80, { completionRate: 0.6, averageWatchSec: 15, likes: 240, comments: 30, shares: 30, follows: 8 });
    const loved = history("loved", 80, { completionRate: 0.37, averageWatchSec: 11, likes: 900, comments: 100, shares: 100, follows: 60 });
    const ratio = (post: PostHistory, goal: "views" | "followers" | "interactions") => assess(post, usual(), goal, NOW)!.evidence[0]!.ratio;
    expect(ratio(watched, "views")).toBeGreaterThan(ratio(loved, "views"));
    expect(ratio(loved, "interactions")).toBeGreaterThan(ratio(watched, "interactions"));
    expect(ratio(loved, "followers")).toBeGreaterThan(ratio(watched, "followers"));
    const silent = usual().map((one) => ({ ...one, seen: one.seen.map((seen) => ({ ...seen, follows: null })) }));
    expect(assess(history("new", 80, { ...strong, follows: null }), silent, "followers", NOW)!.evidence[0]).toMatchObject({ metric: "interactionRate", proxy: true });
  });

  it("counts seven days on the account's own calendar", () => {
    const now = Date.UTC(2026, 11, 20, 1);
    expect(inWindow(now - 6 * DAY, now, "UTC")).toBe(true);
    expect(inWindow(now - 7 * DAY, now, "UTC")).toBe(false);
    // 01:00 UTC on the 20th is still the 19th in New York, so its week starts a day earlier.
    expect(inWindow(Date.UTC(2026, 11, 13, 12), now, "America/New_York")).toBe(true);
    expect(inWindow(Date.UTC(2026, 11, 13, 12), now, "UTC")).toBe(false);
  });
});
