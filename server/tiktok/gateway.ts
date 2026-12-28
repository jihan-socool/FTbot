// The only way FTbot talks to TikTok's two MCP servers. Security: the sign-ins live in their own token file, never in
// config.mcpServers, so no bot runtime, tool list or MCP settings page can reach them. Callers name one tool from the
// closed lists below; a wrapper tool that would carry another tool's name inside its arguments is not on them, so
// nothing nested or unknown is ever sent. Only the launcher is given the writer.
import { McpHttpError, McpRpcError, RemoteMcpClient } from "../mcp-http.ts";
import type { McpOAuthManager } from "../mcp-oauth.ts";
import type { TikTokConnection } from "../../shared/tiktok.ts";

const HOST = "https://business-api.tiktok.com/open_mcp";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export type BusinessEndpoint = "layer" | "flat";

/** TikTok's address, or the loopback stand-in a test server was started with. */
export function tiktokUrl(connection: TikTokConnection, endpoint: BusinessEndpoint, env: NodeJS.ProcessEnv = process.env): string {
  const path = connection === "social" ? "tt-ads-mcp-organic-social" : `tt-ads-mcp-${endpoint}`;
  const override = env.OMB_TIKTOK_MCP_URL?.trim();
  if (override && URL.canParse(override)) {
    const url = new URL(override);
    if (url.protocol === "http:" && LOOPBACK.has(url.hostname) && !url.username && !url.password) return `${url.origin}/open_mcp/${path}`;
  }
  return `${HOST}/${path}`;
}

/** Each endpoint issues its own tokens, so each is its own sign-in. */
export const signInName = (connection: TikTokConnection, endpoint: BusinessEndpoint): string =>
  connection === "social" ? "tiktok_social" : `tiktok_business_${endpoint}`;

export const READ_TOOLS = {
  social: ["account_user_get", "account_user_post_list_get"],
  business: [
    "bc_get", "bc_asset_get", "advertiser_info_get", "tool_region_get", "identity_get", "identity_video_info_get",
    "campaign_get", "adgroup_get", "ad_get", "ad_review_info_get", "report_integrated_get",
  ],
} as const;
export const WRITE_TOOLS = [
  "campaign_create", "adgroup_create", "ad_create",
  "campaign_status_update", "adgroup_status_update", "ad_status_update", "adgroup_budget_update",
] as const;

export type SocialRead = (typeof READ_TOOLS.social)[number];
export type BusinessRead = (typeof READ_TOOLS.business)[number];
export type WriteTool = (typeof WRITE_TOOLS)[number];

export type TikTokFailure = "sign-in" | "unreachable" | "rejected" | "tool-missing" | "not-allowed";

export class TikTokError extends Error {
  readonly kind: TikTokFailure;
  /** A write that may have reached TikTok: its outcome is unknown until TikTok's own state is read. */
  readonly uncertain: boolean;
  constructor(kind: TikTokFailure, message: string, uncertain = false) {
    super(message);
    this.name = "TikTokError";
    this.kind = kind;
    this.uncertain = uncertain;
  }
}

export interface ToolSchema { properties: Record<string, Record<string, unknown>> }
type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

const READ_MS = 30_000;
const WRITE_MS = 60_000;
const TOOLS_KEPT_MS = 10 * 60_000;
const MAX_TOOL_PAGES = 20;
/** TikTok allows six calls a second for each tool and user. */
const PER_SECOND = 6;
/** TikTok's codes from 50000 are its own failures: a write answered with one may still have happened. */
const SERVER_FAILURE_CODE = 50_000;

/** TikTok's envelope, `{ code, message, data }`, as the text of a tool result. */
function unwrap(result: unknown): Json {
  const content = isRecord(result) && Array.isArray(result.content) ? result.content : [];
  const text = content.flatMap((part) => (isRecord(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    if (isRecord(result) && result.isError === true) throw new TikTokError("rejected", text.slice(0, 300) || "TikTok refused the request.", true);
    throw new TikTokError("unreachable", "TikTok's answer could not be read.", true);
  }
  if (!isRecord(body) || typeof body.code !== "number") throw new TikTokError("unreachable", "TikTok's answer could not be read.", true);
  if (body.code !== 0) {
    throw new TikTokError("rejected", String(body.message ?? "TikTok refused the request.").slice(0, 300), body.code >= SERVER_FAILURE_CODE);
  }
  return isRecord(body.data) ? body.data : {};
}

export interface GatewayDeps {
  oauth: Pick<McpOAuthManager, "accessToken" | "tokenRefused">;
  endpoint(): BusinessEndpoint;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

export function createTikTokGateway(deps: GatewayDeps) {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  const open = new Map<string, { token: string; client: RemoteMcpClient }>();
  const tools = new Map<string, { at: number; tools: Map<string, ToolSchema> }>();
  const recent = new Map<string, number[]>();

  const target = (connection: TikTokConnection) => {
    const endpoint = deps.endpoint();
    return { name: signInName(connection, endpoint), url: tiktokUrl(connection, endpoint) };
  };
  const drop = (name: string) => { void open.get(name)?.client.close(); open.delete(name); };

  async function client(connection: TikTokConnection, signal: AbortSignal): Promise<RemoteMcpClient> {
    const { name, url } = target(connection);
    const token = await deps.oauth.accessToken(name, url);
    if (!token) throw new TikTokError("sign-in", "Sign in to TikTok again.");
    const kept = open.get(name);
    if (kept?.token === token) return kept.client;
    drop(name);
    const next = new RemoteMcpClient({ type: "http", url, headers: { Authorization: `Bearer ${token}` } });
    await next.initialize("FTbot", signal);
    open.set(name, { token, client: next });
    return next;
  }

  /** Sends one request. A refused token is renewed once: a 401 is an answer that nothing ran, so this is safe for writes. */
  async function send(connection: TikTokConnection, method: string, params: unknown, timeoutMs: number, renewed = false): Promise<unknown> {
    const { name, url } = target(connection);
    const signal = AbortSignal.timeout(timeoutMs);
    let sent = false;
    try {
      const session = await client(connection, signal);
      sent = true;
      return await session.request(method, params, signal);
    } catch (error) {
      if (error instanceof TikTokError) throw error;
      drop(name);
      if (error instanceof McpHttpError && error.status === 401) {
        if (!renewed && await deps.oauth.tokenRefused(name, url) === "refreshed") return send(connection, method, params, timeoutMs, true);
        throw new TikTokError("sign-in", "Sign in to TikTok again.");
      }
      if (error instanceof McpRpcError) throw new TikTokError("rejected", error.detail.slice(0, 300), sent);
      const refused = error instanceof McpHttpError && error.status !== undefined && error.status < 500;
      throw new TikTokError("unreachable", "TikTok could not be reached.", sent && !refused);
    }
  }

  async function pace(tool: string): Promise<void> {
    const calls = (recent.get(tool) ?? []).filter((at) => now() - at < 1_000);
    if (calls.length >= PER_SECOND) await wait(1_000 - (now() - calls[0]!));
    recent.set(tool, [...calls.slice(1 - PER_SECOND), now()]);
  }

  async function schemas(connection: TikTokConnection, fresh = false): Promise<Map<string, ToolSchema>> {
    const { name } = target(connection);
    const kept = tools.get(name);
    if (kept && !fresh && now() - kept.at < TOOLS_KEPT_MS) return kept.tools;
    const found = new Map<string, ToolSchema>();
    let cursor: string | undefined;
    for (let page = 0; page < MAX_TOOL_PAGES; page += 1) {
      const result = await send(connection, "tools/list", cursor ? { cursor } : {}, READ_MS);
      const listed = isRecord(result) && Array.isArray(result.tools) ? result.tools : [];
      for (const tool of listed) {
        if (!isRecord(tool) || typeof tool.name !== "string") continue;
        const properties = isRecord(tool.inputSchema) && isRecord(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
        found.set(tool.name, { properties: Object.fromEntries(Object.entries(properties).filter((entry): entry is [string, Json] => isRecord(entry[1]))) });
      }
      cursor = isRecord(result) && typeof result.nextCursor === "string" && result.nextCursor ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    tools.set(name, { at: now(), tools: found });
    return found;
  }

  async function call(connection: TikTokConnection, allowed: readonly string[], tool: string, args: Json, timeoutMs: number): Promise<Json> {
    if (!allowed.includes(tool)) throw new TikTokError("not-allowed", `FTbot does not use ${tool}.`);
    const known = await schemas(connection).catch((error: unknown) => {
      // Only the tool list was asked for, so nothing the caller wanted has been sent.
      throw error instanceof TikTokError ? new TikTokError(error.kind, error.message) : error;
    });
    if (!known.has(tool)) throw new TikTokError("tool-missing", `TikTok does not offer ${tool} on this connection.`);
    await pace(tool);
    return unwrap(await send(connection, "tools/call", { name: tool, arguments: args }, timeoutMs));
  }

  return {
    schemas,
    social: (tool: SocialRead, args: Json) => call("social", READ_TOOLS.social, tool, args, READ_MS),
    business: (tool: BusinessRead, args: Json) => call("business", READ_TOOLS.business, tool, args, READ_MS),
    /** For the launcher alone, after it has claimed a confirmed plan. */
    write: (tool: WriteTool, args: Json) => call("business", WRITE_TOOLS, tool, args, WRITE_MS),
    /** The sign-in or the endpoint changed. */
    reset(): void {
      for (const name of [...open.keys()]) drop(name);
      tools.clear();
    },
  };
}

export type TikTokGateway = ReturnType<typeof createTikTokGateway>;
export type TikTokReads = Pick<TikTokGateway, "schemas" | "social" | "business">;
export type TikTokWrite = TikTokGateway["write"];
