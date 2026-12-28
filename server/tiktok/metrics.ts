// Every number a recommendation rests on, computed here and never by the model. A missing value or a zero denominator is
// unavailable, not zero.
import type { TikTokCounts, TikTokEvidence, TikTokGoal, TikTokMetric } from "../../shared/tiktok.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Product defaults, not TikTok's: docs/tiktok-promotion.md explains each. */
export const WINDOW_DAYS = 7;
export const MIN_VIEWS = 200;
export const MIN_AGE_MS = 3 * HOUR;
export const MIN_COMPARABLE = 5;
export const FRESH_MS = 6 * HOUR;
export const BEATS = 1.2;
const CONFLICTS = 0.8;
/** After three days a post's rates have settled, so any two older posts are the same age for a comparison. */
const SETTLED_MS = 3 * DAY;
const GROWTH_MIN_MS = 30 * 60_000;
const GROWTH_MAX_MS = DAY;

/** A post as TikTok Social reports it. Its counts are totals and may include paid views, so nothing calls them organic. */
export interface TikTokPost extends TikTokCounts {
  id: string;
  url: string;
  caption: string;
  createdAt: number;
  durationSec: number | null;
  /** 0 to 1. */
  completionRate: number | null;
  averageWatchSec: number | null;
  /** Follows TikTok attributes to this post; never the account's own growth. */
  follows: number | null;
}

export interface Observation extends Pick<TikTokPost, "views" | "likes" | "comments" | "shares" | "completionRate" | "averageWatchSec" | "follows"> {
  postId: string;
  at: number;
}

/** A post with everything seen of it, oldest first. */
export interface PostHistory { post: Pick<TikTokPost, "id" | "createdAt" | "durationSec">; seen: Observation[]; /** An ad ran on it, so its totals mix paid views. */ promoted: boolean }

const over = (top: number | null, bottom: number | null): number | null => (top === null || bottom === null || bottom <= 0 ? null : top / bottom);

function growth(seen: Observation[], index: number): number | null {
  const now = seen[index]!;
  for (let i = index - 1; i >= 0; i -= 1) {
    const before = seen[i]!;
    const gap = now.at - before.at;
    if (gap < GROWTH_MIN_MS) continue;
    if (gap > GROWTH_MAX_MS || now.views === null || before.views === null || now.views < before.views) return null;
    return (now.views - before.views) / (gap / HOUR);
  }
  return null;
}

export function metricsAt(history: Pick<PostHistory, "post" | "seen">, index: number): Record<TikTokMetric, number | null> {
  const seen = history.seen[index]!;
  const { likes, comments, shares, views } = seen;
  return {
    completionRate: views === 0 ? null : seen.completionRate,
    watchedShare: views === 0 ? null : over(seen.averageWatchSec, history.post.durationSec),
    viewsPerHour: growth(history.seen, index),
    interactionRate: likes === null || comments === null || shares === null ? null : over(likes + comments + shares, views),
    followsPerView: over(seen.follows, views),
  };
}

const similarAge = (a: number, b: number): boolean => (a >= SETTLED_MS && b >= SETTLED_MS) || (a / b >= 0.5 && a / b <= 2);

function similarLength(a: number | null, b: number | null): boolean {
  const ratio = over(a, b);
  return ratio !== null && ratio >= 0.5 && ratio <= 2;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** The other post's observation closest in age to the candidate's, when one is close enough to compare. */
function peerIndex(peer: PostHistory, age: number): number | null {
  let best: { index: number; gap: number } | null = null;
  peer.seen.forEach((seen, index) => {
    const peerAge = seen.at - peer.post.createdAt;
    if (peerAge <= 0 || !similarAge(age, peerAge)) return;
    const gap = Math.abs(Math.log(peerAge / age));
    if (!best || gap < best.gap) best = { index, gap };
  });
  return (best as { index: number } | null)?.index ?? null;
}

const SIGNALS: Record<TikTokGoal, { primary: TikTokMetric[]; support: TikTokMetric[] }> = {
  views: { primary: ["completionRate", "watchedShare"], support: ["viewsPerHour", "interactionRate"] },
  followers: { primary: ["followsPerView"], support: ["completionRate", "viewsPerHour"] },
  interactions: { primary: ["interactionRate"], support: ["completionRate", "viewsPerHour"] },
};

export type ThinReason = "new" | "few-views" | "stale" | "few-comparable" | "no-signal" | "conflict";

export interface Assessment {
  postId: string;
  goal: TikTokGoal;
  observedAt: number;
  counts: TikTokCounts;
  evidence: TikTokEvidence[];
  primary: TikTokMetric | null;
  support: TikTokMetric[];
  /** Why the evidence cannot settle it yet; empty when it can. */
  thin: ThinReason[];
  promotable: boolean;
  weak: boolean;
}

export function assess(candidate: PostHistory, others: readonly PostHistory[], goal: TikTokGoal, now: number): Assessment | null {
  const last = candidate.seen.length - 1;
  const latest = candidate.seen[last];
  if (!latest) return null;
  const age = latest.at - candidate.post.createdAt;
  const mine = metricsAt(candidate, last);
  const peers = others.flatMap((peer) => {
    if (peer.post.id === candidate.post.id || peer.promoted || !similarLength(candidate.post.durationSec, peer.post.durationSec)) return [];
    const index = peerIndex(peer, age);
    return index === null ? [] : [metricsAt(peer, index)];
  });
  const compare = (metric: TikTokMetric, proxy?: true): TikTokEvidence | null => {
    const value = mine[metric];
    const values = peers.flatMap((peer) => (peer[metric] === null ? [] : [peer[metric]]));
    if (value === null || values.length < MIN_COMPARABLE) return null;
    const baseline = median(values);
    const ratio = over(value, baseline);
    return ratio === null ? null : { metric, value, baseline, ratio, sample: values.length, ...(proxy ? { proxy } : {}) };
  };
  const { primary, support } = SIGNALS[goal];
  const primaries = primary.flatMap((metric) => compare(metric) ?? []);
  // TikTok does not always attribute follows to a post. Interactions then stand in, marked as a stand-in.
  if (goal === "followers" && !primaries.length) primaries.push(...[compare("interactionRate", true)].flatMap((one) => one ?? []));
  const supports = support.flatMap((metric) => compare(metric) ?? []);
  const lead = primaries[0];
  const all = [...primaries, ...supports];
  const thin: ThinReason[] = [
    ...(age < MIN_AGE_MS ? ["new" as const] : []),
    ...(latest.views === null || latest.views < MIN_VIEWS ? ["few-views" as const] : []),
    ...(now - latest.at > FRESH_MS ? ["stale" as const] : []),
    ...(peers.length < MIN_COMPARABLE ? ["few-comparable" as const] : []),
    ...(peers.length >= MIN_COMPARABLE && (!lead || !supports.length) ? ["no-signal" as const] : []),
  ];
  const beats = Boolean(lead && lead.ratio >= BEATS);
  if (beats && all.some((one) => one.ratio < CONFLICTS)) thin.push("conflict");
  const backing = supports.filter((one) => one.ratio >= BEATS).map((one) => one.metric);
  return {
    postId: candidate.post.id, goal, observedAt: latest.at,
    counts: { views: latest.views, likes: latest.likes, comments: latest.comments, shares: latest.shares },
    evidence: all, primary: lead?.metric ?? null, support: backing, thin,
    promotable: !thin.length && beats && backing.length > 0,
    weak: !thin.length && Boolean(lead && lead.ratio < 1),
  };
}

const localDay = (at: number, timeZone: string): string => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/** Published today or in the six days before it, by the account's own calendar. */
export const inWindow = (createdAt: number, now: number, timeZone: string): boolean =>
  createdAt <= now && localDay(createdAt, timeZone) > localDay(now - WINDOW_DAYS * DAY, timeZone);
