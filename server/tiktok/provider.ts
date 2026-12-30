// TikTok's fields as FTbot's own types. Everything here reads; server/tiktok/launcher.ts holds the writes. A field
// TikTok leaves out is null, never a guess.
import { z } from "zod";

import type { TikTokBlocker, TikTokOptimization } from "../../shared/tiktok.ts";
import { TikTokError, type TikTokReads, type ToolSchema, type WriteTool } from "./gateway.ts";
import type { TikTokPost } from "./metrics.ts";

const POST_PAGES = 25;
const AD_PAGES = 20;
const AD_PAGE_SIZE = 1_000;
const HISTORY_POSTS = 200;

const text = z.union([z.string(), z.number()]).transform(String);
const count = z.coerce.number().finite().nonnegative().nullish().catch(null).transform((value) => value ?? null);
const rows = <T extends z.ZodType>(row: T) => z.array(z.unknown()).catch([]).transform((list) => list.flatMap((one) => { const parsed = row.safeParse(one); return parsed.success ? [parsed.data as z.infer<T>] : []; }));

const POST_FIELDS = [
  "item_id", "create_time", "caption", "share_url", "video_duration", "video_views", "likes", "comments", "shares",
  "full_video_watched_rate", "average_time_watched", "new_followers",
];
const postSchema = z.object({
  item_id: text, create_time: z.coerce.number().positive(), caption: z.string().catch(""), share_url: z.string().catch(""),
  video_duration: count, video_views: count, likes: count, comments: count, shares: count,
  full_video_watched_rate: count, average_time_watched: count, new_followers: count,
});

/** Only the fields this connection's own schema offers, when it lists them. */
export function offered(schema: ToolSchema | undefined, property: string, wanted: readonly string[]): string[] {
  const listed = (schema?.properties[property]?.items as { enum?: unknown } | undefined)?.enum;
  return Array.isArray(listed) ? wanted.filter((one) => listed.includes(one)) : [...wanted];
}

export async function readCreator(api: TikTokReads): Promise<{ id: string; name: string } | null> {
  const schema = (await api.schemas("social")).get("account_user_get");
  const data = await api.social("account_user_get", { fields: offered(schema, "fields", ["open_id", "username", "display_name"]) });
  const user = z.object({ open_id: text.optional(), username: z.string().optional(), display_name: z.string().optional() }).safeParse(data).data;
  const id = user?.open_id ?? user?.username;
  return id ? { id, name: user?.username ? `@${user.username}` : user?.display_name ?? id } : null;
}

/** The account's newest posts, each once, however TikTok's pages overlap. */
export async function readPosts(api: TikTokReads): Promise<TikTokPost[]> {
  const schema = (await api.schemas("social")).get("account_user_post_list_get");
  const fields = offered(schema, "fields", POST_FIELDS);
  const posts = new Map<string, TikTokPost>();
  let cursor: number | string | undefined;
  for (let page = 0; page < POST_PAGES && posts.size < HISTORY_POSTS; page += 1) {
    const data = await api.social("account_user_post_list_get", { fields, max_count: 20, ...(cursor === undefined ? {} : { cursor }) });
    for (const row of rows(postSchema).parse(data.videos)) {
      if (posts.has(row.item_id)) continue;
      posts.set(row.item_id, {
        id: row.item_id, url: postUrl(row.share_url, row.item_id), caption: row.caption, createdAt: row.create_time * 1_000, durationSec: row.video_duration || null,
        views: row.video_views, likes: row.likes, comments: row.comments, shares: row.shares,
        completionRate: row.full_video_watched_rate !== null && row.full_video_watched_rate <= 1 ? row.full_video_watched_rate : null,
        averageWatchSec: row.average_time_watched, follows: row.new_followers,
      });
    }
    const next = data.cursor;
    if (data.has_more !== true || (typeof next !== "number" && typeof next !== "string") || next === cursor) break;
    cursor = next;
  }
  return [...posts.values()];
}

/** The card links only to TikTok, whatever address the record holds. */
function postUrl(raw: string, id: string): string {
  if (URL.canParse(raw)) {
    const url = new URL(raw);
    if (url.protocol === "https:" && (url.hostname === "tiktok.com" || url.hostname.endsWith(".tiktok.com"))) return `${url.origin}${url.pathname}`;
  }
  return `https://www.tiktok.com/video/${encodeURIComponent(id)}`;
}

export interface Advertiser { id: string; name: string; currency: string; active: boolean; /** Null when TikTok does not say. */ balance: string | null }

export async function readAdvertiser(api: TikTokReads, id: string): Promise<Advertiser | null> {
  const data = await api.business("advertiser_info_get", { advertiser_ids: [id], fields: ["advertiser_id", "name", "currency", "status", "balance"] });
  const row = rows(z.object({ advertiser_id: text.optional(), name: z.string().catch(""), currency: z.string(), status: z.string(), balance: z.union([z.number(), z.string()]).nullish().catch(null) }))
    .parse(data.list).find((one) => one.advertiser_id === undefined || one.advertiser_id === id);
  if (!row) return null;
  const balance = row.balance === null || row.balance === undefined ? "" : String(row.balance);
  return { id, name: row.name || id, currency: row.currency, active: row.status === "STATUS_ENABLE", balance: /^\d+(\.\d+)?$/.test(balance) ? balance : null };
}

/** The ad accounts this sign-in reaches through its Business Centers. An account outside one is entered by its ID. */
export async function listAdvertisers(api: TikTokReads): Promise<Array<{ id: string; name: string }>> {
  const centers = rows(z.object({ bc_info: z.object({ bc_id: text }) })).parse((await api.business("bc_get", { page_size: 50 })).list);
  const found = new Map<string, string>();
  for (const { bc_info } of centers) {
    const data = await api.business("bc_asset_get", { bc_id: bc_info.bc_id, asset_type: "ADVERTISER", page_size: 50 });
    for (const row of rows(z.object({ asset_id: text, asset_name: z.string().catch("") })).parse(data.list)) found.set(row.asset_id, row.asset_name || row.asset_id);
  }
  return [...found].map(([id, name]) => ({ id, name }));
}

export interface SparkIdentity { id: string; type: "TT_USER" | "BC_AUTH_TT" | "AUTH_CODE"; bcId?: string; name: string; /** When the post's authorization runs out; null when it has no end. */ endsAt: number | null }

/** The identity that may run this post as a Spark Ad now, or null. Nothing here asks for or grants a right. */
export async function readSparkIdentity(api: TikTokReads, advertiserId: string, postId: string): Promise<SparkIdentity | null> {
  const identities = rows(z.object({
    identity_id: text, identity_type: z.enum(["TT_USER", "BC_AUTH_TT", "AUTH_CODE"]), identity_authorized_bc_id: text.nullish(), display_name: z.string().catch(""),
    available_status: z.string().optional(), can_pull_video: z.boolean().optional(),
  })).parse((await api.business("identity_get", { advertiser_id: advertiserId, page_size: 100 })).identity_list);
  for (const one of identities) {
    if (one.can_pull_video === false || (one.available_status !== undefined && one.available_status !== "AVAILABLE")) continue;
    let data: Record<string, unknown>;
    try {
      data = await api.business("identity_video_info_get", {
        advertiser_id: advertiserId, identity_type: one.identity_type, identity_id: one.identity_id,
        ...(one.identity_authorized_bc_id ? { identity_authorized_bc_id: one.identity_authorized_bc_id } : {}), item_id: postId,
      });
    } catch (error) {
      if (error instanceof TikTokError && error.kind === "rejected") continue;
      throw error;
    }
    const detail = z.object({ item_id: text, auth_info: z.object({ ad_auth_status: z.string().optional(), auth_end_time: z.string().optional() }).nullish() }).safeParse(data.video_detail).data;
    if (detail?.item_id !== postId) continue;
    if (one.identity_type === "AUTH_CODE" && detail.auth_info?.ad_auth_status !== "AUTHORIZED") continue;
    const ends = detail.auth_info?.auth_end_time ? Date.parse(`${detail.auth_info.auth_end_time.replace(" ", "T")}Z`) : Number.NaN;
    return { id: one.identity_id, type: one.identity_type, ...(one.identity_authorized_bc_id ? { bcId: one.identity_authorized_bc_id } : {}), name: one.display_name || one.identity_id, endsAt: Number.isFinite(ends) ? ends : null };
  }
  return null;
}

const whole = z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)]).pipe(z.number().int().nonnegative());
const pageInfoSchema = z.object({ page: whole, total_page: whole, total_number: whole.nullish() });
/** An ad that runs no post has a null or empty ID. An ID past 2^53 that came as a JSON number has lost its last digits. */
const adPostSchema = z.object({ tiktok_item_id: z.union([z.string(), z.number().int().safe().transform(String)]).nullable() });

/** What one row of the ad list says about the post: null when it leaves the question open. */
function runsPost(row: unknown, postId: string): boolean | null {
  const ad = adPostSchema.safeParse(row).data;
  if (!ad) return null;
  if (ad.tiktok_item_id !== postId) return false;
  const status = (row as { operation_status?: unknown }).operation_status;
  return status === "ENABLE" ? true : status === "DISABLE" ? false : null;
}

/** Whether a switched-on ad already runs this post. False only after every page of a complete list ruled it out; null
 * when the answers leave it open. */
export async function readPostPromoted(api: TikTokReads, advertiserId: string, postId: string): Promise<boolean | null> {
  let pages: number | undefined;
  let seen = 0;
  for (let page = 1; page <= AD_PAGES; page += 1) {
    const data = await api.business("ad_get", { advertiser_id: advertiserId, page, page_size: AD_PAGE_SIZE, fields: ["ad_id", "tiktok_item_id", "operation_status"] });
    if (!Array.isArray(data.list)) return null;
    const found = data.list.map((row) => runsPost(row, postId));
    if (found.includes(true)) return true;
    const info = pageInfoSchema.safeParse(data.page_info).data;
    if (found.includes(null) || !info || info.page !== page || info.total_page !== (pages ?? info.total_page)) return null;
    pages = info.total_page;
    seen += found.length;
    if (found.length ? page > pages : page < pages) return null;
    if (page >= pages) return typeof info.total_number === "number" && info.total_number !== seen ? null : false;
  }
  return null;
}

/** Country code → TikTok's location ID, or null when one of the countries cannot be targeted. */
export async function readLocations(api: TikTokReads, advertiserId: string, objective: string, countries: readonly string[]): Promise<string[] | null> {
  const data = await api.business("tool_region_get", { advertiser_id: advertiserId, placements: ["PLACEMENT_TIKTOK"], objective_type: objective });
  const found = new Map(rows(z.object({ location_id: text, region_code: z.string(), level: z.string() })).parse(data.region_info).filter((one) => one.level === "COUNTRY").map((one) => [one.region_code, one.location_id]));
  const ids = countries.map((country) => found.get(country));
  return ids.every((id): id is string => id !== undefined) ? ids : null;
}

const entity = { operation_status: z.string().catch(""), secondary_status: z.string().catch("") };
const campaignSchema = z.object({ campaign_id: text, campaign_name: z.string(), objective_type: z.string().catch(""), ...entity });
const adGroupSchema = z.object({
  adgroup_id: text, campaign_id: text, adgroup_name: z.string(), budget: z.coerce.number().catch(Number.NaN), budget_mode: z.string().catch(""), schedule_type: z.string().catch(""),
  schedule_start_time: z.string().catch(""), schedule_end_time: z.string().catch(""), optimization_goal: z.string().catch(""), location_ids: z.array(text).catch([]), age_groups: z.array(z.string()).nullish().catch(null), ...entity,
});
const adSchema = z.object({ ad_id: text, adgroup_id: text, ad_name: z.string(), tiktok_item_id: text.catch(""), identity_id: text.catch(""), ...entity });
export type CampaignState = z.infer<typeof campaignSchema>;
export type AdGroupState = z.infer<typeof adGroupSchema>;
export type AdState = z.infer<typeof adSchema>;

export interface PromotionState { campaign: CampaignState | null; adGroup: AdGroupState | null; ad: AdState | null }

/** What TikTok holds under a plan's own campaign name, which no other campaign shares. */
export async function readPromotion(api: TikTokReads, advertiserId: string, name: string): Promise<PromotionState> {
  const campaigns = rows(campaignSchema).parse((await api.business("campaign_get", { advertiser_id: advertiserId, filtering: { campaign_name: name } })).list);
  const campaign = campaigns.find((one) => one.campaign_name === name) ?? null;
  if (!campaign) return { campaign: null, adGroup: null, ad: null };
  const filtering = { campaign_ids: [campaign.campaign_id] };
  const adGroup = rows(adGroupSchema).parse((await api.business("adgroup_get", { advertiser_id: advertiserId, filtering })).list).find((one) => one.campaign_id === campaign.campaign_id) ?? null;
  const ad = adGroup ? rows(adSchema).parse((await api.business("ad_get", { advertiser_id: advertiserId, filtering })).list).find((one) => one.adgroup_id === adGroup.adgroup_id) ?? null : null;
  return { campaign, adGroup, ad };
}

/** TikTok's own reason for rejecting an ad, when it gives one. */
export async function readRejection(api: TikTokReads, advertiserId: string, adId: string): Promise<string | undefined> {
  const data = await api.business("ad_review_info_get", { advertiser_id: advertiserId, ad_ids: [adId] });
  const map = z.record(z.string(), z.object({ reject_info: rows(z.object({ reasons: z.array(z.string()) })) })).safeParse(data.ad_review_map).data;
  return map?.[adId]?.reject_info.flatMap((one) => one.reasons).join(" ").slice(0, 300) || undefined;
}

export interface PaidResults { spend: string | null; views: number | null; focusedViews: number | null; follows: number | null; interactions: number | null }

export async function readPaid(api: TikTokReads, advertiserId: string, adId: string): Promise<PaidResults> {
  const schema = (await api.schemas("business")).get("report_integrated_get");
  const data = await api.business("report_integrated_get", {
    advertiser_id: advertiserId, report_type: "BASIC", data_level: "AUCTION_AD", dimensions: ["ad_id"], query_lifetime: true,
    metrics: offered(schema, "metrics", ["spend", "video_play_actions", "engaged_view", "follows", "likes", "comments", "shares"]),
    filtering: [{ field_name: "ad_ids", filter_type: "IN", filter_value: JSON.stringify([adId]) }],
  });
  const row = rows(z.object({ dimensions: z.object({ ad_id: text }), metrics: z.object({ spend: text.nullish().catch(null), video_play_actions: count, engaged_view: count, follows: count, likes: count, comments: count, shares: count }) }))
    .parse(data.list).find((one) => one.dimensions.ad_id === adId)?.metrics;
  const spend = row?.spend && /^\d+(\.\d+)?$/.test(row.spend) ? row.spend : null;
  const interactions = row && row.likes !== null && row.comments !== null && row.shares !== null ? row.likes + row.comments + row.shares : null;
  return { spend, views: row?.video_play_actions ?? null, focusedViews: row?.engaged_view ?? null, follows: row?.follows ?? null, interactions };
}

/** What a launch sends in each tool: a connection that lacks one of these cannot launch. */
const LAUNCH_FIELDS: Record<WriteTool, readonly string[]> = {
  campaign_create: ["advertiser_id", "campaign_name", "objective_type", "budget_mode", "operation_status"],
  adgroup_create: [
    "advertiser_id", "campaign_id", "adgroup_name", "placement_type", "placements", "location_ids", "age_groups", "budget_mode", "budget",
    "schedule_type", "schedule_start_time", "schedule_end_time", "optimization_goal", "billing_event", "bid_type", "pacing", "operation_status",
  ],
  ad_create: ["advertiser_id", "adgroup_id", "creatives"],
  campaign_status_update: ["advertiser_id", "campaign_ids", "operation_status"],
  adgroup_status_update: ["advertiser_id", "adgroup_ids", "operation_status"],
  ad_status_update: ["advertiser_id", "ad_ids", "operation_status"],
  adgroup_budget_update: ["advertiser_id", "budget"],
};
const LAUNCH_VALUES: ReadonlyArray<[WriteTool, string, readonly string[]]> = [
  ["campaign_create", "operation_status", ["DISABLE"]],
  ["adgroup_create", "operation_status", ["DISABLE"]],
  ["adgroup_create", "budget_mode", ["BUDGET_MODE_TOTAL"]],
  ["adgroup_create", "schedule_type", ["SCHEDULE_START_END"]],
];
const LAUNCH_READS = ["advertiser_info_get", "tool_region_get", "identity_get", "identity_video_info_get", "campaign_get", "adgroup_get", "ad_get"] as const;

/** What this connection is missing for a launch with a total cap that starts switched off, from its own tool list. */
export function launchGaps(tools: ReadonlyMap<string, ToolSchema>, optimization?: TikTokOptimization): string[] {
  const missing: string[] = LAUNCH_READS.filter((tool) => !tools.has(tool));
  for (const [tool, fields] of Object.entries(LAUNCH_FIELDS)) {
    const schema = tools.get(tool);
    if (!schema) missing.push(tool);
    else missing.push(...fields.filter((field) => !Object.hasOwn(schema.properties, field)).map((field) => `${tool}.${field}`));
  }
  const values = [...LAUNCH_VALUES, ...(optimization ? [["adgroup_create", "optimization_goal", [optimization]] as [WriteTool, string, readonly string[]]] : [])];
  for (const [tool, field, wanted] of values) {
    const listed = tools.get(tool)?.properties[field]?.enum;
    if (Array.isArray(listed)) missing.push(...wanted.filter((value) => !listed.includes(value)).map((value) => `${tool}.${field}=${value}`));
  }
  return missing;
}

export const blockerOf = (error: unknown): TikTokBlocker => {
  if (!(error instanceof TikTokError)) throw error;
  if (error.kind === "sign-in") return "business-sign-in";
  return error.kind === "tool-missing" ? "tools-missing" : "business-unreachable";
};
