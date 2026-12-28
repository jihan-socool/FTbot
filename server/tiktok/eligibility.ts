// Whether money can be asked for, checked against the ad account as it is now: before the question, before the review
// and again before the first write.
import type { TikTokBlocker, TikTokGoal, TikTokMoney } from "../../shared/tiktok.ts";
import { TikTokError, type TikTokReads } from "./gateway.ts";
import { currencySupported, minorUnits } from "./money.ts";
import { objectiveFor, type Objective } from "./plan.ts";
import { blockerOf, launchGaps, readAdvertiser, readLocations, readPostPromoted, readSparkIdentity, type Advertiser, type SparkIdentity } from "./provider.ts";

export interface Eligible { ok: true; advertiser: Advertiser; identity: SparkIdentity; objective: Objective; locationIds: string[] }
export type Eligibility = Eligible | { ok: false; blocker: TikTokBlocker };

/** TikTok could not be asked, so nothing is known: the question stays as it is and nothing goes ahead. */
export const isTemporary = (blocker: TikTokBlocker): boolean => blocker === "business-unreachable" || blocker === "business-sign-in";

export async function checkEligibility(api: TikTokReads, input: { advertiserId: string | undefined; postId: string; goal: TikTokGoal; markets: readonly string[]; endsAt: number; signedIn: "not-connected" | "needs-sign-in" | "connected" }): Promise<Eligibility> {
  const no = (blocker: TikTokBlocker): Eligibility => ({ ok: false, blocker });
  if (input.signedIn === "not-connected") return no("business-not-connected");
  if (input.signedIn === "needs-sign-in") return no("business-sign-in");
  if (!input.advertiserId) return no("no-advertiser");
  try {
    const objective = objectiveFor(input.goal);
    if (launchGaps(await api.schemas("business"), objective.optimization).length) return no("tools-missing");
    const advertiser = await readAdvertiser(api, input.advertiserId);
    if (!advertiser?.active) return no("advertiser-inactive");
    if (!currencySupported(advertiser.currency)) return no("currency-unsupported");
    const promoted = await readPostPromoted(api, advertiser.id, input.postId);
    if (promoted === null) return no("ads-unverifiable");
    if (promoted) return no("active-promotion");
    const identity = await readSparkIdentity(api, advertiser.id, input.postId);
    if (!identity) return no("no-spark-rights");
    if (identity.endsAt !== null && identity.endsAt < input.endsAt) return no("spark-rights-end-early");
    const locationIds = await readLocations(api, advertiser.id, objective.objective, input.markets);
    if (!locationIds) return no("market-unsupported");
    return { ok: true, advertiser, identity, objective, locationIds };
  } catch (error) {
    if (error instanceof TikTokError && error.kind === "rejected") return no("advertiser-inactive");
    return no(blockerOf(error));
  }
}

/** Over what the account has left, with FTbot's other held money. An account on credit reports no balance, or zero, and
 * TikTok then enforces its own limit. */
export function overBalance(advertiser: Advertiser, total: TikTokMoney, heldElsewhere: bigint): boolean {
  if (advertiser.balance === null || Number(advertiser.balance) === 0) return false;
  return Number(minorUnits(total) + heldElsewhere) > Number(advertiser.balance) * Number(minorUnits({ currency: total.currency, amount: "1" }));
}
