import { intlLocale, t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import type { TikTokBlocker, TikTokCard, TikTokEvidence, TikTokGoal, TikTokMetric, TikTokMoney, TikTokPhase } from "../../shared/tiktok";

export const TIKTOK_API = "/api/tiktok";
/** What the Apps search box matches for the TikTok promotion card. */
export const TIKTOK_SEARCH = "tiktok promotion spark ads promote video advertising social business";

const PERCENT: ReadonlySet<TikTokMetric> = new Set(["completionRate", "watchedShare", "interactionRate", "followsPerView"]);

export const GOAL: Record<TikTokGoal, LocaleKey> = { views: "tiktok.goal.views", followers: "tiktok.goal.followers", interactions: "tiktok.goal.interactions" };
export const PHASE: Record<TikTokPhase, LocaleKey> = {
  finding: "tiktok.phase.finding", asking: "tiktok.phase.asking", review: "tiktok.phase.review", snoozed: "tiktok.phase.snoozed", skipped: "tiktok.phase.skipped",
  withdrawn: "tiktok.phase.withdrawn", expired: "tiktok.phase.expired", launching: "tiktok.phase.launching", "in-review": "tiktok.phase.inReview",
  running: "tiktok.phase.running", paused: "tiktok.phase.paused", rejected: "tiktok.phase.rejected", finished: "tiktok.phase.finished",
  unresolved: "tiktok.phase.unresolved", stopped: "tiktok.phase.stopped",
};
export const BLOCKER: Record<TikTokBlocker, LocaleKey> = {
  "business-not-connected": "tiktok.blocker.businessNotConnected", "business-sign-in": "tiktok.blocker.businessSignIn", "business-unreachable": "tiktok.blocker.businessUnreachable",
  "no-advertiser": "tiktok.blocker.noAdvertiser", "tools-missing": "tiktok.blocker.toolsMissing", "advertiser-inactive": "tiktok.blocker.advertiserInactive",
  "currency-unsupported": "tiktok.blocker.currencyUnsupported", "no-spark-rights": "tiktok.blocker.noSparkRights", "spark-rights-end-early": "tiktok.blocker.sparkRightsEndEarly",
  "active-promotion": "tiktok.blocker.activePromotion", "ads-unverifiable": "tiktok.blocker.adsUnverifiable", "market-unsupported": "tiktok.blocker.marketUnsupported",
};
export const PROBLEM: Record<NonNullable<TikTokCard["problem"]>["code"], LocaleKey> = {
  invalid: "tiktok.problem.invalid", precision: "tiktok.problem.precision", currency: "tiktok.problem.currency", "below-minimum": "tiktok.problem.belowMinimum",
  "above-maximum": "tiktok.problem.aboveMaximum", "over-balance": "tiktok.problem.overBalance", "plan-expired": "tiktok.problem.planExpired", "plan-changed": "tiktok.problem.planChanged",
  "launch-refused": "tiktok.problem.launchRefused", mismatch: "tiktok.problem.mismatch", "below-spend": "tiktok.problem.belowSpend",
};
const METRIC: Record<TikTokMetric, LocaleKey> = {
  completionRate: "tiktok.metric.completionRate", watchedShare: "tiktok.metric.watchedShare", viewsPerHour: "tiktok.metric.viewsPerHour",
  interactionRate: "tiktok.metric.interactionRate", followsPerView: "tiktok.metric.followsPerView",
};

/** The amount as the server holds it: never reformatted, so what is read is what is sent. */
export const moneyText = (money: TikTokMoney): string => `${money.currency} ${money.amount}`;
export const countText = (value: number | null): string => (value === null ? t("tiktok.notReported") : new Intl.NumberFormat(intlLocale()).format(value));
export const whenText = (at: number, timeZone?: string): string =>
  new Intl.DateTimeFormat(intlLocale(), { dateStyle: "medium", timeStyle: "short", ...(timeZone ? { timeZone } : {}) }).format(new Date(at));
export const countryText = (code: string): string => new Intl.DisplayNames(intlLocale(), { type: "region" }).of(code) ?? code;
export const listText = (items: readonly string[]): string => new Intl.ListFormat(intlLocale(), { type: "conjunction" }).format(items);
/** AGE_55_100 is TikTok's name for 55 and over. */
export const ageText = (age: string): string => age.replace(/^AGE_/, "").replace(/_100$/, "+").replace("_", "–");

export function evidenceText(one: TikTokEvidence): string {
  const format = new Intl.NumberFormat(intlLocale(), PERCENT.has(one.metric) ? { style: "percent", maximumFractionDigits: one.value < 0.1 ? 2 : 0 } : { maximumFractionDigits: 1 });
  return t("tiktok.evidence", {
    metric: t(METRIC[one.metric]), value: format.format(one.value), baseline: format.format(one.baseline), sample: one.sample,
    ratio: new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(one.ratio),
  });
}
