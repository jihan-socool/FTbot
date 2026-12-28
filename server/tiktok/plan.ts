// The one plan a confirmation authorizes. It is written once: any other terms are another revision, and only the stored
// text is ever dispatched.
import { createHash } from "node:crypto";

import type { TikTokAction, TikTokGoal, TikTokMoney, TikTokObjective, TikTokOptimization, TikTokPlanView } from "../../shared/tiktok.ts";
import type { SparkIdentity } from "./provider.ts";

const DAY = 86_400_000;
/** A confirmation lasts this long, and the ad starts just after it, so a confirmed start is never in the past. */
export const PLAN_LIFETIME_MS = 25 * 60_000;
const START_AFTER_MS = 30 * 60_000;

export interface TikTokPlan {
  proposalId: string;
  revision: number;
  recommendationId: string;
  action: TikTokAction;
  createdAt: number;
  expiresAt: number;
  workspace: string;
  operator: string;
  mainBotId: string;
  threadId: string;
  /** The sign-ins the plan was made on, by name and account: another account cannot use it. */
  connections: { social: string; business: string };
  advertiser: { id: string; name: string };
  post: { id: string; url: string };
  identity: SparkIdentity;
  objective: TikTokObjective;
  optimization: TikTokOptimization;
  billing: "CPV" | "OCPM";
  bid: "BID_TYPE_NO_BID";
  substitute: boolean;
  markets: string[];
  locationIds: string[];
  ages: string[];
  startsAt: number;
  endsAt: number;
  timeZone: string;
  /** The most TikTok may spend on this video over the whole run, as the ad group's lifetime budget. */
  total: TikTokMoney;
  budgetMode: "BUDGET_MODE_TOTAL";
  /** Unique to the proposal, so TikTok's copy can be found when an answer is lost. */
  campaignName: string;
  current?: { total: TikTokMoney; state: "running" | "paused" };
}

export interface Objective { objective: TikTokObjective; optimization: TikTokOptimization; billing: TikTokPlan["billing"]; substitute: boolean }

/** TikTok has no single objective for likes, comments and shares together, so that goal is offered video views, shown as
 * a substitute wherever the plan is. */
export function objectiveFor(goal: TikTokGoal): Objective {
  if (goal === "followers") return { objective: "ENGAGEMENT", optimization: "FOLLOWERS", billing: "OCPM", substitute: false };
  return { objective: "VIDEO_VIEWS", optimization: "ENGAGED_VIEW", billing: "CPV", substitute: goal === "interactions" };
}

export const planTimes = (now: number, runDays: number) => ({ createdAt: now, expiresAt: now + PLAN_LIFETIME_MS, startsAt: now + START_AFTER_MS, endsAt: now + START_AFTER_MS + runDays * DAY });

export const campaignName = (proposalId: string, revision: number): string => `FTbot ${proposalId} r${revision}`;

export const planDigest = (stored: string): string => createHash("sha256").update(stored).digest("hex");

export function planView(plan: TikTokPlan, digest: string): TikTokPlanView {
  return {
    proposalId: plan.proposalId, revision: plan.revision, digest, expiresAt: plan.expiresAt, action: plan.action,
    advertiser: plan.advertiser, identity: { name: plan.identity.name }, objective: plan.objective, optimization: plan.optimization,
    ...(plan.substitute ? { substitute: true as const } : {}), bid: "lowest-cost", markets: plan.markets, ages: plan.ages,
    startsAt: plan.startsAt, endsAt: plan.endsAt, timeZone: plan.timeZone, total: plan.total, ...(plan.current ? { current: plan.current } : {}),
  };
}
