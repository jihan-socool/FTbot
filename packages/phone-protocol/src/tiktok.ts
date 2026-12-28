// TikTok promotion as the app draws it: the setup, and the one card a recommendation keeps in the main bot's chat.
import type { ServerTextParams } from "./server-text.ts";

export type TikTokGoal = "views" | "followers" | "interactions";
export const TIKTOK_GOALS: readonly TikTokGoal[] = ["views", "followers", "interactions"];

export type TikTokMetric =
  | "completionRate" | "watchedShare" | "viewsPerHour" | "interactionRate" | "followsPerView";

/** Why a launch, or the question about money, is not possible now. Each has its own words in the app. */
export type TikTokBlocker =
  | "business-not-connected" | "business-sign-in" | "business-unreachable" | "no-advertiser" | "tools-missing"
  | "advertiser-inactive" | "currency-unsupported" | "no-spark-rights" | "spark-rights-end-early"
  | "active-promotion" | "ads-unverifiable" | "market-unsupported";

export type TikTokAmountProblem = "invalid" | "precision" | "currency" | "below-minimum" | "above-maximum" | "over-balance";

/** One measured comparison. `value` and `baseline` are in the metric's own unit; `ratio` is value ÷ baseline. */
export interface TikTokEvidence {
  metric: TikTokMetric;
  value: number;
  baseline: number;
  ratio: number;
  /** Comparable posts behind the baseline. */
  sample: number;
  /** The metric stands in for one TikTok did not report. */
  proxy?: true;
}

export interface TikTokCounts { views: number | null; likes: number | null; comments: number | null; shares: number | null }

export interface TikTokPostRef { id: string; url: string; title: string; publishedAt: number; durationSec: number | null }

export type TikTokObjective = "VIDEO_VIEWS" | "ENGAGEMENT";
export type TikTokOptimization = "ENGAGED_VIEW" | "FOLLOWERS";
export type TikTokAction = "launch" | "pause" | "resume" | "budget";

export interface TikTokMoney { currency: string; /** A plain decimal, exactly as it is sent. */ amount: string }

/** The stored plan a confirmation shows. The server confirms its own copy: this one is only for reading. */
export interface TikTokPlanView {
  proposalId: string;
  revision: number;
  /** Over every term of the stored plan: a button drawn from other terms cannot confirm it. */
  digest: string;
  expiresAt: number;
  action: TikTokAction;
  advertiser: { id: string; name: string };
  identity: { name: string };
  objective: TikTokObjective;
  optimization: TikTokOptimization;
  /** The goal has no direct objective, so this one stands in for it. */
  substitute?: true;
  bid: "lowest-cost";
  markets: string[];
  ages: string[];
  startsAt: number;
  endsAt: number;
  timeZone: string;
  total: TikTokMoney;
  /** What the promotion is now, for a change. */
  current?: { total: TikTokMoney; state: "running" | "paused" };
}

export interface TikTokLaunchView {
  campaignId?: string;
  adGroupId?: string;
  adId?: string;
  total: TikTokMoney;
  endsAt: number;
  /** Money held for this promotion until TikTok's own state settles it. */
  reserved?: TikTokMoney;
  /** Whether the ad can be showing: "unknown" until TikTok answers. */
  live: "no" | "yes" | "unknown";
  /** TikTok's own words for a rejection. */
  reason?: string;
}

export interface TikTokReportView {
  at: number;
  spend: string | null;
  currency: string;
  /** Paid results only. */
  paid: { views: number | null; focusedViews: number | null; follows: number | null; interactions: number | null };
  /** Spend ÷ the goal's own paid result; null when either is missing or the result is zero. */
  cost: { kind: "focused-view" | "follow"; amount: string | null };
  /** The post's own totals from TikTok Social, which may include paid views. */
  post: TikTokCounts & { at: number | null };
}

export type TikTokPhase =
  | "finding" | "asking" | "snoozed" | "skipped" | "withdrawn" | "expired" | "review"
  | "launching" | "in-review" | "running" | "paused" | "rejected" | "finished" | "unresolved" | "stopped";

export interface TikTokCard {
  recommendationId: string;
  phase: TikTokPhase;
  goal: TikTokGoal;
  account: string;
  post: TikTokPostRef;
  observedAt: number;
  counts: TikTokCounts;
  evidence: TikTokEvidence[];
  /** The AI's one short reason, plain text. */
  rationale: string;
  runDays: number;
  /** The advertiser's currency and the least TikTok takes for this run; absent while money cannot be asked for. */
  ask?: { currency: string; minimum: string; precision: number };
  /** Goal → objective, shown before the amount so a substitute is never a surprise. */
  objective?: { objective: TikTokObjective; optimization: TikTokOptimization; substitute?: true };
  blocker?: TikTokBlocker;
  problem?: { code: TikTokAmountProblem | "plan-expired" | "plan-changed" | "launch-refused" | "mismatch" | "below-spend"; params?: ServerTextParams };
  snoozedUntil?: number;
  plan?: TikTokPlanView;
  launch?: TikTokLaunchView;
  report?: TikTokReportView;
}

export type TikTokConnectionState = "not-connected" | "needs-sign-in" | "connected";
export type TikTokConnection = "social" | "business";

export interface TikTokSettings {
  on: boolean;
  goal: TikTokGoal;
  /** ISO country codes. */
  markets: string[];
  ages: string[];
  runDays: number;
  everyHours: number;
  timeZone: string;
  /** The bot whose AI reads the numbers; absent is the main bot. */
  analystBotId?: string;
  creator?: { id: string; name: string };
  advertiser?: { id: string; name: string; currency: string };
}

export interface TikTokStatus {
  social: { state: TikTokConnectionState };
  business: { state: TikTokConnectionState; endpoint: "layer" | "flat"; missingTools?: string[] };
  settings: TikTokSettings;
  mainBot: { id: string; name: string } | null;
  scan: {
    at?: number;
    outcome?: "quiet" | "asked" | "failed";
    /** What stops scans or questions, for the setup to show until it clears. */
    trouble?: "social-sign-in" | "social-unreachable" | "no-main-bot" | "analysis-failed";
    nextAt?: number;
  };
  /** Posts a person dismissed, which they can open again. */
  dismissed: Array<{ postId: string; title: string }>;
}

export const TIKTOK_AGES = ["AGE_18_24", "AGE_25_34", "AGE_35_44", "AGE_45_54", "AGE_55_100"] as const;
export const TIKTOK_EVERY_HOURS = [1, 3, 6, 12, 24] as const;
export const TIKTOK_MAX_RUN_DAYS = 14;
