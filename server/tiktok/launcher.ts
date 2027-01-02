// The only writer. It runs a plan a person confirmed and the store has claimed: campaign, ad group and ad are made
// switched off, read back and compared with the plan, then switched on with the campaign last, so nothing can spend
// before every check has passed. Each step is saved before it is sent. After a lost answer nothing more is written:
// TikTok's own state is read until it settles what happened, and a create is never sent twice.
import { createHash } from "node:crypto";

import type { TikTokLaunchView, TikTokMoney, TikTokPhase } from "../../shared/tiktok.ts";
import { TikTokError, type TikTokReads, type TikTokWrite, type WriteTool } from "./gateway.ts";
import type { TikTokPlan } from "./plan.ts";
import { readPromotion, readRejection, type PromotionState } from "./provider.ts";
import type { Promotion, Recommendation, Step, StepName, TikTokStore } from "./store.ts";

/** How long after a lost answer TikTok's silence is taken as "it never happened". */
export const SETTLE_MS = 10 * 60_000;

export interface LauncherDeps {
  store: TikTokStore;
  reads: TikTokReads;
  write: TikTokWrite;
  /** The recommendation changed: its card is drawn again. */
  changed(one: Recommendation): void;
  now?: () => number;
}

const utc = (at: number): string => new Date(at).toISOString().slice(0, 19).replace("T", " ");
const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && new Set([...a, ...b]).size === a.length;

/** TikTok drops a repeat of the same request ID within ten seconds; it takes a 64-bit number as text. */
const requestId = (plan: TikTokPlan, step: StepName): string =>
  (createHash("sha256").update(`${plan.proposalId}:${plan.revision}:${step}`).digest().readBigUInt64BE() >> 1n).toString();

function matches(plan: TikTokPlan, state: PromotionState): boolean {
  const { campaign, adGroup, ad } = state;
  return Boolean(campaign && adGroup && ad)
    && campaign!.operation_status === "DISABLE" && campaign!.objective_type === plan.objective
    && adGroup!.budget_mode === plan.budgetMode && adGroup!.budget === Number(plan.total.amount)
    && adGroup!.optimization_goal === plan.optimization && adGroup!.schedule_type === "SCHEDULE_START_END"
    && adGroup!.schedule_start_time === utc(plan.startsAt) && adGroup!.schedule_end_time === utc(plan.endsAt)
    && sameSet(adGroup!.location_ids, plan.locationIds) && sameSet(adGroup!.age_groups ?? [], plan.ages)
    && ad!.tiktok_item_id === plan.post.id && ad!.identity_id === plan.identity.id;
}

/** Where a promotion stands, from the steps FTbot sent and what TikTok holds. `happened`: the last step took effect. */
export function standing(promotion: Promotion, state: PromotionState, now: number): { phase: TikTokPhase; live: TikTokLaunchView["live"]; happened: boolean } {
  const { plan, change, steps } = promotion;
  const { campaign, adGroup, ad } = state;
  const last = steps.at(-1);
  const lost = last?.status === "sending" || last?.status === "uncertain" ? last : undefined;
  const budget = change?.action === "budget" ? Number(change.total.amount) : undefined;
  // The first read after an accepted total may still show the one before it.
  const waiting = last !== undefined && (lost !== undefined || budget !== undefined) && now - last.at < SETTLE_MS;
  const on = campaign?.operation_status === "ENABLE";
  const switchedOn = steps.find((one) => one.name === "enable-campaign");
  const unresolved = { phase: "unresolved", live: "unknown", happened: false } as const;
  if (!switchedOn || (!on && switchedOn === lost)) {
    // FTbot never switched it on, or TikTok shows it is still off: once a late answer is ruled out, nothing can spend.
    if (on || (waiting && (!campaign || switchedOn))) return unresolved;
    return { phase: "stopped", live: "no", happened: false };
  }
  const status = ad?.secondary_status ?? "";
  const happened = !change || (budget !== undefined ? adGroup?.budget === budget : on === (change.action === "resume"));
  // Only an ad group that names its budget can show that a new total was not taken, and free the money held for it.
  if (budget !== undefined && now < plan.endsAt && !(campaign && adGroup && adGroup.budget > 0)) return unresolved;
  if (!campaign || now >= plan.endsAt || /_(?:DONE|DELETE)$/.test(status)) return { phase: "finished", live: "no", happened };
  if (!happened && waiting) return unresolved;
  if (!on) return { phase: "paused", live: "no", happened };
  if (status.includes("AUDIT_DENY")) return { phase: "rejected", live: "no", happened };
  const enabled = adGroup?.operation_status === "ENABLE" && ad?.operation_status === "ENABLE";
  if (enabled && status.includes("DELIVERY_OK")) return { phase: "running", live: "yes", happened };
  return { phase: "in-review", live: /AUDIT|NOT_START/.test(status) ? "no" : "unknown", happened };
}

export function createTikTokLauncher(deps: LauncherDeps) {
  const { store, reads } = deps;
  const now = deps.now ?? Date.now;
  /** One thing at a time for each recommendation, so a refresh never reads a launch half made. */
  const working = new Map<string, Promise<unknown>>();
  const alone = <T>(id: string, run: () => Promise<T>): Promise<T> => {
    const next = (working.get(id) ?? Promise.resolve()).catch(() => undefined).then(run);
    working.set(id, next);
    return next.finally(() => { if (working.get(id) === next) working.delete(id); });
  };

  const save = (id: string, change: (one: Recommendation, promotion: Promotion) => void): Recommendation => {
    const one = store.update(id, (found) => { if (found.promotion) change(found, found.promotion); })!;
    deps.changed(one);
    return one;
  };
  const view = (one: Recommendation, promotion: Promotion, live: TikTokLaunchView["live"], reason?: string): TikTokLaunchView => {
    const reserved = store.reservation(one.id);
    return {
      ...(promotion.campaignId ? { campaignId: promotion.campaignId } : {}), ...(promotion.adGroupId ? { adGroupId: promotion.adGroupId } : {}), ...(promotion.adId ? { adId: promotion.adId } : {}),
      total: promotion.total, endsAt: promotion.plan.endsAt, ...(reserved ? { reserved } : {}), live, ...(reason ? { reason } : {}),
    };
  };
  const settle = (id: string, phase: TikTokPhase, live: TikTokLaunchView["live"], reason?: string, after?: (one: Recommendation, promotion: Promotion) => void): Recommendation => save(id, (one, promotion) => {
    after?.(one, promotion);
    one.card.phase = phase;
    if (phase === "stopped" || phase === "finished") store.release(one, phase === "stopped");
    one.card.launch = view(one, promotion, live, reason);
    delete one.card.plan;
    store.audit(now(), id, "ftbot", phase, { live, campaignId: promotion.campaignId, adGroupId: promotion.adGroupId, adId: promotion.adId, ...(reason ? { reason } : {}) });
  });

  /** Saves the step, sends it once, and saves how it ended. A thrown error has already been saved. */
  async function step(id: string, name: StepName, tool: WriteTool, args: Record<string, unknown>, made?: { as: "campaignId" | "adGroupId" | "adId"; from(data: Record<string, unknown>): unknown }): Promise<string> {
    save(id, (_, promotion) => { promotion.steps.push({ name, status: "sending", at: now() }); });
    const end = (status: Step["status"], newId?: string) => save(id, (_, promotion) => {
      Object.assign(promotion.steps.at(-1)!, { status, at: now(), ...(newId ? { id: newId } : {}) });
      if (made && newId) promotion[made.as] = newId;
    });
    let found = "";
    try {
      const data = await deps.write(tool, args);
      const given = made?.from(data);
      found = typeof given === "string" || typeof given === "number" ? String(given) : "";
      if (made && !found) throw new TikTokError("unreachable", "TikTok's answer had no ID.", true);
    } catch (error) {
      end(error instanceof TikTokError && !error.uncertain ? "refused" : "uncertain");
      throw error;
    }
    end("done", found);
    return found;
  }

  async function launch(id: string, plan: TikTokPlan): Promise<void> {
    const advertiser_id = plan.advertiser.id;
    const name = plan.campaignName;
    const campaignId = await step(id, "campaign", "campaign_create", {
      advertiser_id, campaign_name: name, objective_type: plan.objective, budget_mode: "BUDGET_MODE_INFINITE", operation_status: "DISABLE", request_id: requestId(plan, "campaign"),
    }, { as: "campaignId", from: (data) => data.campaign_id });
    const adGroupId = await step(id, "ad-group", "adgroup_create", {
      advertiser_id, campaign_id: campaignId, adgroup_name: name,
      ...(plan.objective === "ENGAGEMENT" ? { promotion_type: "WEBSITE_OR_DISPLAY" } : {}),
      placement_type: "PLACEMENT_TYPE_NORMAL", placements: ["PLACEMENT_TIKTOK"], location_ids: plan.locationIds, age_groups: plan.ages,
      budget_mode: plan.budgetMode, budget: Number(plan.total.amount), schedule_type: "SCHEDULE_START_END", schedule_start_time: utc(plan.startsAt), schedule_end_time: utc(plan.endsAt),
      optimization_goal: plan.optimization, billing_event: plan.billing, bid_type: plan.bid, pacing: "PACING_MODE_SMOOTH", operation_status: "DISABLE", request_id: requestId(plan, "ad-group"),
    }, { as: "adGroupId", from: (data) => data.adgroup_id });
    const adId = await step(id, "ad", "ad_create", {
      advertiser_id, adgroup_id: adGroupId, creatives: [{
        ad_name: name, identity_type: plan.identity.type, identity_id: plan.identity.id, ...(plan.identity.bcId ? { identity_authorized_bc_id: plan.identity.bcId } : {}),
        ad_format: "SINGLE_VIDEO", tiktok_item_id: plan.post.id, operation_status: "DISABLE",
      }],
    }, { as: "adId", from: (data) => (Array.isArray(data.ad_ids) ? data.ad_ids[0] : undefined) });
    save(id, (_, promotion) => { promotion.steps.push({ name: "verify", status: "sending", at: now() }); });
    const made = await readPromotion(reads, advertiser_id, name);
    const good = matches(plan, made);
    save(id, (_, promotion) => { promotion.steps.at(-1)!.status = good ? "done" : "refused"; });
    if (!good) {
      settle(id, "stopped", "no", undefined, (one) => { one.card.problem = { code: "mismatch" }; });
      return;
    }
    if (now() >= plan.startsAt) {
      settle(id, "stopped", "no", undefined, (one) => { one.card.problem = { code: "plan-expired" }; });
      return;
    }
    await step(id, "enable-ad", "ad_status_update", { advertiser_id, ad_ids: [adId], operation_status: "ENABLE" });
    await step(id, "enable-ad-group", "adgroup_status_update", { advertiser_id, adgroup_ids: [adGroupId], operation_status: "ENABLE" });
    await step(id, "enable-campaign", "campaign_status_update", { advertiser_id, campaign_ids: [campaignId], operation_status: "ENABLE" });
    settle(id, "in-review", "unknown");
    await apply(id).catch(() => undefined);
  }

  async function change(id: string, plan: TikTokPlan, promotion: Promotion): Promise<void> {
    const advertiser_id = plan.advertiser.id;
    if (plan.action === "budget") await step(id, "budget", "adgroup_budget_update", { advertiser_id, budget: [{ adgroup_id: promotion.adGroupId, budget: Number(plan.total.amount) }] });
    else await step(id, plan.action === "pause" ? "pause" : "resume", "campaign_status_update", { advertiser_id, campaign_ids: [promotion.campaignId], operation_status: plan.action === "pause" ? "DISABLE" : "ENABLE" });
    await apply(id);
  }

  /** Runs a claimed plan to a settled state. It never throws: every ending is on the card. */
  const run = (id: string, plan: TikTokPlan): Promise<void> => alone(id, async () => {
    try {
      if (plan.action === "launch") await launch(id, plan);
      else await change(id, plan, store.get(id)!.promotion!);
    } catch (error) {
      const last = store.get(id)?.promotion?.steps.at(-1);
      const reason = error instanceof TikTokError && error.kind === "rejected" ? error.message : undefined;
      if (last?.status === "refused" && plan.action === "launch") {
        settle(id, "stopped", "no", reason, (one) => { one.card.problem = { code: "launch-refused" }; });
      } else if (last?.status === "refused") {
        save(id, (one, promotion) => { delete promotion.change; one.card.problem = { code: "launch-refused" }; store.hold(id, promotion.total); });
        await apply(id).catch(() => settle(id, "unresolved", "unknown", reason));
      } else {
        settle(id, "unresolved", "unknown");
      }
    }
  });

  /** Moves a promotion to what TikTok says it is. Reads only. */
  async function apply(id: string): Promise<void> {
    const before = store.get(id)?.promotion;
    if (!before) return;
    const { plan } = before;
    const state = await readPromotion(reads, plan.advertiser.id, plan.campaignName);
    const { phase, live, happened } = standing(before, state, now());
    const reason = phase === "rejected" ? await readRejection(reads, plan.advertiser.id, state.ad!.ad_id).catch(() => undefined) : undefined;
    settle(id, phase, live, reason, (one, promotion) => {
      if (state.campaign) promotion.campaignId = state.campaign.campaign_id;
      if (state.adGroup) promotion.adGroupId = state.adGroup.adgroup_id;
      if (state.ad) promotion.adId = state.ad.ad_id;
      if (phase === "unresolved") return;
      const last = promotion.steps.at(-1);
      if (last && (last.status === "sending" || last.status === "uncertain")) last.status = happened ? "done" : "refused";
      if (!promotion.change) return;
      if (happened && promotion.change.action === "budget") promotion.total = promotion.change.total;
      if (!happened) one.card.problem = { code: "launch-refused" };
      delete promotion.change;
      store.hold(id, promotion.total);
    });
  }

  return {
    run,
    /** Asks TikTok where one promotion stands. */
    refresh: (id: string): Promise<void> => alone(id, () => apply(id)),
    /** After a restart: a launch that was cut off is never carried on, only looked up. */
    async recover(): Promise<void> {
      for (const one of store.open()) {
        if (one.card.phase !== "launching") continue;
        settle(one.id, "unresolved", "unknown", undefined, (_, promotion) => {
          const last = promotion.steps.at(-1);
          if (last?.status === "sending") last.status = "uncertain";
        });
        await alone(one.id, () => apply(one.id)).catch(() => undefined);
      }
    },
    idle: async (): Promise<void> => { while (working.size) await Promise.allSettled(working.values()); },
  };
}

export type TikTokLauncher = ReturnType<typeof createTikTokLauncher>;

/** TikTok takes a new total only when it is at least 105% of what was already spent. */
export const coversSpend = (total: TikTokMoney, spend: string | null): boolean => spend === null || Number(total.amount) >= Number(spend) * 1.05;
