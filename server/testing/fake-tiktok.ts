// A stand-in for TikTok's Social and Business MCP servers, written from TikTok's published pages (checked 2026-12-27):
// path-based OAuth metadata, dynamic registration for https or loopback redirects, S256 PKCE, one token per server path,
// streamable HTTP MCP, and `{ code, message, data }` as the text of each result. The ad account it holds is only memory:
// a create or status update here spends nothing. It does not prove how TikTok's live servers behave.
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

type Json = Record<string, unknown>;
type Path = "tt-ads-mcp-organic-social" | "tt-ads-mcp-layer" | "tt-ads-mcp-flat";
const PATHS: readonly string[] = ["tt-ads-mcp-organic-social", "tt-ads-mcp-layer", "tt-ads-mcp-flat"];

export interface FakePost {
  item_id: string; create_time: number; caption: string; share_url: string; video_duration: number;
  video_views?: number | null; likes?: number | null; comments?: number | null; shares?: number | null;
  full_video_watched_rate?: number | null; average_time_watched?: number | null; new_followers?: number | null;
}
interface Entity extends Json { operation_status: string; secondary_status: string }

/** `lost`: TikTok does it and the answer never arrives. `down`: HTTP 503, nothing done. `refuse`: a definite no. */
export type FakeFault = "lost" | "down" | "refuse";

export const FAKE_ADVERTISER = "7000000000000000001";
export const FAKE_IDENTITY = "identity-1";
const WRITES = new Set([
  "campaign_create", "adgroup_create", "ad_create", "campaign_status_update", "adgroup_status_update", "ad_status_update", "adgroup_budget_update",
  "account_user_post_publish", "tt_video_authorize_apply",
]);

const props = (names: string, extra: Json = {}): Json => ({ type: "object", properties: { ...Object.fromEntries(names.split(" ").map((name) => [name, { type: "string" }])), ...extra } });
const status = { operation_status: { type: "string", enum: ["ENABLE", "DISABLE"] } };
const SOCIAL_TOOLS: Record<string, Json> = {
  account_user_get: props("fields"),
  account_user_post_list_get: props("fields cursor max_count"),
  account_user_post_publish: props("video_url"),
};
const BUSINESS_TOOLS: Record<string, Json> = {
  bc_get: props("page_size"), bc_asset_get: props("bc_id asset_type page_size"),
  advertiser_info_get: props("advertiser_ids fields"), tool_region_get: props("advertiser_id placements objective_type"),
  identity_get: props("advertiser_id page_size"), identity_video_info_get: props("advertiser_id identity_type identity_id identity_authorized_bc_id item_id"),
  campaign_get: props("advertiser_id filtering"), adgroup_get: props("advertiser_id filtering"), ad_get: props("advertiser_id filtering fields page page_size"),
  ad_review_info_get: props("advertiser_id ad_ids"), report_integrated_get: props("advertiser_id report_type data_level dimensions metrics filtering query_lifetime"),
  campaign_create: props("advertiser_id campaign_name objective_type budget_mode budget request_id", status),
  adgroup_create: props("advertiser_id campaign_id adgroup_name promotion_type placement_type placements location_ids age_groups budget schedule_start_time schedule_end_time billing_event bid_type pacing request_id", {
    ...status, budget_mode: { type: "string", enum: ["BUDGET_MODE_DAY", "BUDGET_MODE_TOTAL"] }, schedule_type: { type: "string", enum: ["SCHEDULE_START_END", "SCHEDULE_FROM_NOW"] },
    optimization_goal: { type: "string", enum: ["ENGAGED_VIEW", "ENGAGED_VIEW_FIFTEEN", "FOLLOWERS", "CLICK"] },
  }),
  ad_create: props("advertiser_id adgroup_id creatives"),
  campaign_status_update: props("advertiser_id campaign_ids", status), adgroup_status_update: props("advertiser_id adgroup_ids", status), ad_status_update: props("advertiser_id ad_ids", status),
  adgroup_budget_update: props("advertiser_id budget"), tt_video_authorize_apply: props("advertiser_id auth_code"),
};

class Refused extends Error {}

export async function startFakeTikTok() {
  let base = "";
  let nextId = 1;
  const clients = new Map<string, string[]>();
  const codes = new Map<string, { path: Path; clientId: string; redirectUri: string; challenge: string }>();
  const tokens = new Map<string, Path>();
  const refreshes = new Map<string, Path>();
  const state = {
    creator: { open_id: "creator-1", username: "fixture_studio", display_name: "Fixture Studio" },
    posts: [] as FakePost[],
    /** Pages overlap by this many posts, as a feed that moves between two reads does. */
    overlap: 0,
    advertiser: { advertiser_id: FAKE_ADVERTISER, name: "Fixture Ads", currency: "USD", status: "STATUS_ENABLE", balance: 0 as number },
    identities: [{ identity_id: FAKE_IDENTITY, identity_type: "TT_USER", identity_authorized_bc_id: null, display_name: "Fixture Studio", available_status: "AVAILABLE", can_pull_video: true }] as Json[],
    /** Posts the ad account may not use as a Spark Ad. */
    noRights: new Set<string>(),
    regions: [{ location_id: "6252001", region_code: "US", level: "COUNTRY" }, { location_id: "1562822", region_code: "VN", level: "COUNTRY" }],
    campaigns: [] as Entity[], adGroups: [] as Entity[], ads: [] as Entity[],
    paid: { spend: "12.50", video_play_actions: "2400", engaged_view: "500", follows: "25", likes: "120", comments: "8", shares: "12" } as Json,
    rejection: "Fixture rejection: the caption is misleading.",
    /** Tools this connection leaves out of its list. */
    hidden: new Set<string>(),
    faults: new Map<string, FakeFault>(),
    /** What a read answers instead of the account's own data, for an answer that is incomplete or late. */
    answers: new Map<string, (args: Json) => Json | Promise<Json>>(),
  };
  const calls: Array<{ path: Path; name: string; args: Json }> = [];
  const issued: string[] = [];
  const mutations = () => calls.filter((call) => WRITES.has(call.name)).map((call) => call.name);

  const pick = (list: Entity[], key: string, ids: unknown) => list.filter((one) => Array.isArray(ids) && ids.includes(one[key]));
  const set = (list: Entity[], key: string, ids: unknown, value: unknown) => { for (const one of pick(list, key, ids)) one.operation_status = String(value); };
  /** As TikTok shows it: an ad that is on goes to review; the campaign's own switch hides it. */
  const secondary = (ad: Entity): string => {
    if (ad.secondary_status !== "") return String(ad.secondary_status);
    const group = state.adGroups.find((one) => one.adgroup_id === ad.adgroup_id)!;
    const campaign = state.campaigns.find((one) => one.campaign_id === group.campaign_id)!;
    if (campaign.operation_status !== "ENABLE") return "AD_STATUS_CAMPAIGN_DISABLE";
    return group.operation_status === "ENABLE" && ad.operation_status === "ENABLE" ? "AD_STATUS_AUDIT" : "AD_STATUS_DISABLE";
  };

  function run(name: string, args: Json): Json {
    const id = () => String(9_000_000_000_000_000 + nextId++);
    const filtering = (args.filtering ?? {}) as Json;
    switch (name) {
      case "account_user_get": return state.creator;
      case "account_user_post_list_get": {
        const at = Number(args.cursor ?? 0), size = Number(args.max_count ?? 20), end = at + size;
        const more = end < state.posts.length;
        return { videos: state.posts.slice(Math.max(0, at - state.overlap), end), has_more: more, cursor: end };
      }
      case "bc_get": return { list: [{ bc_info: { bc_id: "bc-1", name: "Fixture Center" } }] };
      case "bc_asset_get": return { list: [{ asset_id: state.advertiser.advertiser_id, asset_name: state.advertiser.name, asset_type: "ADVERTISER" }] };
      case "advertiser_info_get": return { list: (args.advertiser_ids as string[]).includes(state.advertiser.advertiser_id) ? [state.advertiser] : [] };
      case "tool_region_get": return { region_info: state.regions };
      case "identity_get": return { identity_list: state.identities };
      case "identity_video_info_get": {
        if (state.noRights.has(String(args.item_id)) || !state.posts.some((post) => post.item_id === args.item_id)) throw new Refused("The post is not authorized for this identity.");
        return { video_detail: { item_id: args.item_id, auth_info: null } };
      }
      case "campaign_get": return { list: state.campaigns.filter((one) => !filtering.campaign_name || one.campaign_name === filtering.campaign_name) };
      case "adgroup_get": return { list: pick(state.adGroups, "campaign_id", filtering.campaign_ids) };
      case "ad_get": {
        const groups = filtering.campaign_ids ? pick(state.adGroups, "campaign_id", filtering.campaign_ids).map((one) => one.adgroup_id) : null;
        return { list: state.ads.filter((ad) => !groups || groups.includes(ad.adgroup_id)).map((ad) => ({ ...ad, secondary_status: secondary(ad) })), page_info: { page: 1, total_page: 1 } };
      }
      case "ad_review_info_get": return { ad_review_map: Object.fromEntries((args.ad_ids as string[]).map((ad) => [ad, { reject_info: [{ reasons: [state.rejection] }] }])) };
      case "report_integrated_get": return { list: state.ads.map((ad) => ({ dimensions: { ad_id: ad.ad_id }, metrics: state.paid })) };
      case "campaign_create": {
        const made = { ...args, campaign_id: id(), secondary_status: "" } as unknown as Entity;
        state.campaigns.push(made);
        return { campaign_id: made.campaign_id };
      }
      case "adgroup_create": {
        const made = { ...args, adgroup_id: id(), secondary_status: "" } as unknown as Entity;
        state.adGroups.push(made);
        return { adgroup_id: made.adgroup_id };
      }
      case "ad_create": {
        const made = (args.creatives as Json[]).map((creative) => ({ ...creative, adgroup_id: args.adgroup_id, ad_id: id(), secondary_status: "" }) as unknown as Entity);
        state.ads.push(...made);
        return { ad_ids: made.map((ad) => ad.ad_id) };
      }
      case "campaign_status_update": set(state.campaigns, "campaign_id", args.campaign_ids, args.operation_status); return {};
      case "adgroup_status_update": set(state.adGroups, "adgroup_id", args.adgroup_ids, args.operation_status); return {};
      case "ad_status_update": set(state.ads, "ad_id", args.ad_ids, args.operation_status); return {};
      case "adgroup_budget_update":
        for (const one of args.budget as Json[]) for (const group of pick(state.adGroups, "adgroup_id", [one.adgroup_id])) group.budget = one.budget;
        return {};
      default: throw new Refused("Unknown tool.");
    }
  }

  const readBody = async (req: IncomingMessage): Promise<string> => { let body = ""; for await (const chunk of req) body += String(chunk); return body; };
  const json = (res: ServerResponse, code: number, body: unknown, headers: Record<string, string> = {}) => { res.writeHead(code, { "content-type": "application/json", ...headers }).end(JSON.stringify(body)); };

  async function mcp(req: IncomingMessage, res: ServerResponse, path: Path): Promise<void> {
    const token = (req.headers.authorization ?? "").replace(/^Bearer /u, "");
    if (tokens.get(token) !== path) {
      return json(res, 401, { error: "invalid_token" }, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/open_mcp/${path}"` });
    }
    if (req.method !== "POST") return json(res, 405, {});
    const frame = JSON.parse(await readBody(req) || "{}") as { id?: unknown; method?: string; params?: { name?: string; arguments?: Json } };
    if (frame.id === undefined) { res.writeHead(202).end(); return; }
    const answer = (result: unknown) => json(res, 200, { jsonrpc: "2.0", id: frame.id, result });
    const offered = Object.entries(path === "tt-ads-mcp-organic-social" ? SOCIAL_TOOLS : BUSINESS_TOOLS).filter(([name]) => path === "tt-ads-mcp-flat" || !state.hidden.has(name));
    if (frame.method === "initialize") return answer({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: path, version: "fixture" } });
    if (frame.method === "tools/list") return answer({ tools: offered.map(([name, inputSchema]) => ({ name, description: name, inputSchema })) });
    if (frame.method !== "tools/call") return json(res, 200, { jsonrpc: "2.0", id: frame.id, error: { code: -32601, message: "Method not found" } });
    const name = frame.params?.name ?? "", args = frame.params?.arguments ?? {};
    const envelope = (code: number, message: string, data: Json = {}) => answer({ content: [{ type: "text", text: JSON.stringify({ code, message, request_id: randomBytes(6).toString("hex"), data }) }] });
    calls.push({ path, name, args });
    if (!offered.some(([tool]) => tool === name)) return envelope(40_002, "Unknown tool.");
    const known = Object.keys(({ ...SOCIAL_TOOLS, ...BUSINESS_TOOLS }[name] as { properties: Json }).properties);
    const stray = Object.keys(args).find((key) => !known.includes(key));
    if (stray) return envelope(40_002, `${stray}: Unknown field.`);
    const fault = state.faults.get(name);
    state.faults.delete(name);
    if (fault === "down") return json(res, 503, {});
    if (fault === "refuse") return envelope(40_002, "Fixture refusal: not allowed for this ad account.");
    try {
      const data = await state.answers.get(name)?.(args) ?? run(name, args);
      if (fault === "lost") { req.socket.destroy(); return; }
      return envelope(0, "OK", data);
    } catch (error) {
      if (error instanceof Refused) return envelope(40_002, error.message);
      throw error;
    }
  }

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", base);
      const wellKnown = /^\/\.well-known\/(oauth-protected-resource|oauth-authorization-server)\/open_mcp\/([\w-]+)(\/oauth)?$/.exec(url.pathname);
      const route = /^\/open_mcp\/([\w-]+)(?:\/oauth\/(register|token|authorize|revoke))?$/.exec(url.pathname);
      const path = (wellKnown?.[2] ?? route?.[1]) as Path;
      if (!PATHS.includes(path)) return json(res, 404, {});
      const resource = `${base}/open_mcp/${path}`, issuer = `${resource}/oauth`;
      const scopes_supported = path === "tt-ads-mcp-organic-social" ? ["user.info.basic", "video.list", "video.insights"] : ["mcp:tt4b"];
      if (wellKnown?.[1] === "oauth-protected-resource") return json(res, 200, { resource, authorization_servers: [issuer], scopes_supported, bearer_methods_supported: ["header"] });
      if (wellKnown) {
        return json(res, 200, {
          issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, registration_endpoint: `${issuer}/register`, revocation_endpoint: `${issuer}/revoke`,
          response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], scopes_supported,
        });
      }
      if (!route?.[2]) return mcp(req, res, path);
      if (route[2] === "register") {
        const uris = (JSON.parse(await readBody(req)) as { redirect_uris?: string[] }).redirect_uris ?? [];
        if (!uris.length || !uris.every((uri) => { const { protocol, hostname } = new URL(uri); return protocol === "https:" || (protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(hostname)); })) return json(res, 400, { error: "invalid_redirect_uri" });
        const client_id = `client_${randomBytes(6).toString("hex")}`;
        clients.set(client_id, uris);
        return json(res, 201, { client_id, redirect_uris: uris, token_endpoint_auth_method: "none" });
      }
      if (route[2] === "authorize") {
        const clientId = url.searchParams.get("client_id") ?? "", redirectUri = url.searchParams.get("redirect_uri") ?? "", challenge = url.searchParams.get("code_challenge") ?? "";
        if (!clients.get(clientId)?.includes(redirectUri) || !challenge || url.searchParams.get("code_challenge_method") !== "S256") return json(res, 400, { error: "invalid_request" });
        const code = randomBytes(12).toString("hex");
        codes.set(code, { path, clientId, redirectUri, challenge });
        const back = new URL(redirectUri);
        back.searchParams.set("code", code);
        const given = url.searchParams.get("state");
        if (given) back.searchParams.set("state", given);
        res.writeHead(302, { location: back.toString() }).end();
        return;
      }
      if (route[2] === "revoke") return json(res, 200, { revoked: true });
      const form = new URLSearchParams(await readBody(req));
      const code = codes.get(form.get("code") ?? "");
      const refresh = refreshes.get(form.get("refresh_token") ?? "");
      const proved = form.get("grant_type") === "refresh_token" ? refresh === path
        : code?.path === path && code.redirectUri === form.get("redirect_uri") && createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") === code.challenge;
      if (!proved) return json(res, 400, { error: "invalid_grant" });
      codes.delete(form.get("code") ?? "");
      return json(res, 200, grant(path));
    })().catch(() => { if (!res.headersSent) json(res, 500, {}); });
  });
  // A test held up by a slow disk must not find its connection closed: a lost answer is only ever a fault it asked for.
  server.keepAliveTimeout = 120_000;
  function grant(path: Path) {
    const access_token = `ttfixture_${randomBytes(16).toString("hex")}`, refresh_token = `ttrefresh_${randomBytes(16).toString("hex")}`;
    tokens.set(access_token, path);
    refreshes.set(refresh_token, path);
    issued.push(access_token, refresh_token);
    return { access_token, refresh_token, expires_in: 86_399, token_type: "bearer" };
  }
  await new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: base, state, calls, issued, mutations,
    /** A token as the token endpoint hands one out, for a test that starts signed in. */
    token: (path: Path): string => grant(path).access_token,
    /** Ends every sign-in, as a person does in TikTok's own settings. */
    revokeAll(): void { tokens.clear(); refreshes.clear(); },
    close: (): Promise<void> => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }),
  };
}

export type FakeTikTok = Awaited<ReturnType<typeof startFakeTikTok>>;

const HOUR = 3_600;
/** An account with ten ordinary older posts, one strong new post, one weak one and one too young to tell. */
export function fixturePosts(now: number): FakePost[] {
  const at = Math.floor(now / 1_000);
  const post = (id: string, hoursOld: number, caption: string, numbers: Partial<FakePost>): FakePost => ({
    item_id: id, create_time: at - hoursOld * HOUR, caption, share_url: `https://www.tiktok.com/@fixture_studio/video/${id}`, video_duration: 20,
    video_views: 4_000, likes: 160, comments: 20, shares: 20, full_video_watched_rate: 0.31, average_time_watched: 9, new_followers: 8, ...numbers,
  });
  return [
    post("7300000000000000003", 1, "Just posted", { video_views: 40, likes: 9, comments: 1, shares: 1, full_video_watched_rate: 0.7 }),
    post("7300000000000000001", 80, "Behind the scenes", { video_views: 9_000, likes: 720, comments: 90, shares: 90, full_video_watched_rate: 0.48, average_time_watched: 14, new_followers: 40 }),
    post("7300000000000000002", 90, "Office tour", { video_views: 1_500, likes: 30, comments: 2, shares: 1, full_video_watched_rate: 0.15, average_time_watched: 4, new_followers: 1 }),
    ...Array.from({ length: 10 }, (_, index) => post(`72000000000000000${String(index).padStart(2, "0")}`, 24 * (10 + index), `Older post ${index + 1}`, {})),
  ];
}
export const STRONG_POST = "7300000000000000001";
export const WEAK_POST = "7300000000000000002";
export const YOUNG_POST = "7300000000000000003";
