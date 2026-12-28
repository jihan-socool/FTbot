// TikTok promotion's setup and its card's buttons, for the owner or an admin on a personal server:
//   GET    /api/tiktok                                   the setup: connections, choices, the last scan; never a token
//   PATCH  /api/tiktok/settings                          goal, markets, ages, run length, schedule, on or off
//   POST   /api/tiktok/check | endpoint | reopen         the ad tools asked again; the other ad endpoint; a dismissed video
//   GET    /api/tiktok/creator | advertisers             what TikTok names; POST /creator, /advertiser confirm one
//   *      /api/tiktok/{social|business}/sign-in[/flow]  as /api/mcp/servers/…/sign-in; POST …/sign-out
//   POST   /api/tiktok/cards/:id/:action                 the card's buttons; `confirm` is the only one that can spend
import { z } from "zod";

import { TIKTOK_REFUSAL, tiktokOperator, type SetupResult, type TikTokHost } from "../host/tiktok.ts";
import { McpOAuthError, McpSignInError } from "../mcp-oauth.ts";
import { isLoopbackHost, isProxied, provesSameOrigin, type RequestAuth } from "../request-auth.ts";
import { settingsPatchSchema } from "../tiktok/settings.ts";
import type { Outcome } from "../tiktok/service.ts";
import { userError } from "../user-errors.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";
import type { TikTokConnection } from "../../shared/tiktok.ts";

const idBody = z.object({ id: z.string().trim().min(1).max(128) }).strict();
const amountBody = z.object({ amount: z.string().trim().min(1).max(40) }).strict();
const snoozeBody = z.object({ hours: z.union([z.literal(3), z.literal(24), z.literal(72)]) }).strict();
const confirmBody = z.object({ proposalId: z.uuid(), revision: z.number().int().positive(), digest: z.string().min(1).max(128) }).strict();
const BODY_MAX = 8_192;

export interface TikTokRouteDeps {
  /** Null on team servers and hosted homes: there is no single person whose ad money and approval this is. */
  host: TikTokHost | null;
  /** FTbot's own window proved itself for this request: the desktop app gave this server its token. */
  desktopWindow(): boolean;
  /** A bot's turn is driving this computer's screen, where it could press the button itself. */
  screenInUse(): boolean;
  sees(auth: RequestAuth, threadId: string): boolean;
  sessionLive(id: string): boolean;
}

/** A person at FTbot's own page: its desktop window, or a signed-in browser. A program holding a token is not one. */
function atOwnPage(ctx: Pick<RouteContext, "auth" | "req">, desktopWindow: boolean): boolean {
  const { auth, req } = ctx;
  if (auth.kind === "loopback") return desktopWindow && !auth.trust && !auth.companionDevice;
  return auth.via === "cookie" && provesSameOrigin(req);
}

export function createTikTokRoutes(deps: TikTokRouteDeps): RouteHandler {
  async function signIn(ctx: RouteContext, host: TikTokHost, connection: TikTokConnection, flowId: string | undefined): Promise<void> {
    const { req, res, method, auth, json, readBody } = ctx;
    const { setup } = host;
    const owner = auth.kind === "session" ? auth.session.id : "loopback";
    try {
      if (method === "GET" && flowId) {
        const status = setup.signInStatus(connection, flowId, owner);
        return status ? json(res, 200, { auth: status }) : json(res, 404, userError("serverError.tiktok.signInGone"));
      }
      if (method === "DELETE") {
        setup.cancelSignIn(connection, owner, flowId);
        return json(res, 200, { ok: true });
      }
      if (method !== "POST") return json(res, 405, { error: "method not allowed" });
      if (flowId) {
        const parsed = z.object({ callbackUrl: z.string().min(1) }).safeParse(await readBody(req, 20_480));
        if (!parsed.success) return json(res, 400, userError("serverError.tiktok.request"));
        return json(res, 200, { auth: await setup.completeSignIn(connection, flowId, parsed.data.callbackUrl, owner) });
      }
      const remote = auth.kind === "session" && (isProxied(req) || !isLoopbackHost(req.headers.host));
      const started = await setup.startSignIn(connection, owner, { remote, origin: null });
      if (auth.kind === "session" && !deps.sessionLive(auth.session.id)) {
        host.revokeOwner(owner);
        return json(res, 401, userError("serverError.tiktok.signInGone"));
      }
      return json(res, 200, { auth: started });
    } catch (error) {
      if (error instanceof McpSignInError) return json(res, error.status, { error: error.message });
      if (error instanceof McpOAuthError) return json(res, 400, { error: error.message, code: error.code });
      if (method === "POST" && !flowId) return json(res, 502, userError("serverError.tiktok.unreachable"));
      throw error;
    }
  }

  async function press(ctx: RouteContext, host: TikTokHost, id: string, action: string, operator: string): Promise<void> {
    const { req, res, auth, json, readBody } = ctx;
    const { service } = host;
    const one = host.owner(id);
    if (!one || (one.threadId && !deps.sees(auth, one.threadId))) return json(res, 404, userError("serverError.tiktok.notFound"));
    const body = async <T>(schema: z.ZodType<T>): Promise<T | null> => { const parsed = schema.safeParse(await readBody(req, BODY_MAX)); return parsed.success ? parsed.data : null; };
    const bad = () => json(res, 400, userError("serverError.tiktok.request"));
    let outcome: Outcome;
    if (action === "confirm") {
      if (!atOwnPage(ctx, deps.desktopWindow())) return json(res, 403, userError("serverError.tiktok.approveHere"));
      const asked = await body(confirmBody);
      if (!asked) return bad();
      if (deps.screenInUse()) return json(res, 409, userError("serverError.tiktok.screenInUse"));
      outcome = await service.confirm(id, asked, operator);
    } else if (action === "amount" || action === "budget") {
      const asked = await body(amountBody);
      if (!asked) return bad();
      outcome = action === "amount" ? await service.amount(id, asked.amount, operator) : await service.proposeChange(id, "budget", operator, asked.amount);
    } else if (action === "snooze") {
      const asked = await body(snoozeBody);
      if (!asked) return bad();
      outcome = service.snooze(id, asked.hours, operator);
    } else if (action === "pause" || action === "resume") outcome = await service.proposeChange(id, action, operator);
    else outcome = await service[action as "edit" | "cancel" | "skip" | "report" | "refresh"](id, operator);
    return outcome.ok ? json(res, 200, { card: outcome.one.card }) : json(res, outcome.code === "not-found" ? 404 : 409, userError(TIKTOK_REFUSAL[outcome.code]));
  }

  return async (ctx) => {
    const { req, res, path, method, auth, json, readBody } = ctx;
    if (path !== "/api/tiktok" && !path.startsWith("/api/tiktok/")) return PASS;
    const operator = tiktokOperator(auth);
    if (!operator || !auth.scopes.includes("admin")) return json(res, 403, userError("serverError.tiktok.adminOnly"));
    const { host } = deps;
    if (!host) return json(res, 404, userError("serverError.tiktok.unavailable"));
    const { service, setup } = host;
    res.setHeader("Cache-Control", "no-store");
    const done = (result: SetupResult) => (result.ok ? json(res, 200, host.status()) : json(res, 409, userError(result.code)));
    const asked = async <T>(schema: z.ZodType<T>): Promise<T | null> => {
      const parsed = schema.safeParse(await readBody(req, BODY_MAX));
      if (!parsed.success) json(res, 400, userError("serverError.tiktok.request"));
      return parsed.success ? parsed.data : null;
    };

    const card = /^\/api\/tiktok\/cards\/([\w-]{1,64})\/(amount|edit|cancel|skip|snooze|confirm|pause|resume|budget|report|refresh)$/.exec(path);
    if (card) return method === "POST" ? press(ctx, host, card[1]!, card[2]!, operator) : json(res, 405, { error: "method not allowed" });
    const flow = /^\/api\/tiktok\/(social|business)\/sign-in(?:\/([0-9a-f-]{36}))?$/.exec(path);
    if (flow) return signIn(ctx, host, flow[1] as TikTokConnection, flow[2]);

    switch (`${method} ${path.slice("/api/tiktok".length)}`) {
      case "GET ": return json(res, 200, host.status());
      case "PATCH /settings": {
        const patch = await asked(settingsPatchSchema);
        return patch ? done(setup.change(patch, operator)) : undefined;
      }
      case "POST /check": return done(await setup.check());
      case "POST /scan": {
        if (!host.status().settings.on) return json(res, 409, userError("serverError.tiktok.setupFirst"));
        await service.scan();
        return json(res, 200, host.status());
      }
      case "POST /endpoint": {
        const body = await asked(z.object({ endpoint: z.enum(["layer", "flat"]) }).strict());
        if (body) setup.useEndpoint(body.endpoint);
        return body ? json(res, 200, host.status()) : undefined;
      }
      case "POST /reopen": {
        const body = await asked(idBody);
        if (body) service.reopen(body.id);
        return body ? json(res, 200, host.status()) : undefined;
      }
      case "GET /creator": {
        const read = await setup.creator();
        return read.ok ? json(res, 200, { creator: read.value }) : json(res, 409, userError(read.code));
      }
      case "GET /advertisers": {
        const read = await setup.advertisers();
        return read.ok ? json(res, 200, { advertisers: read.value }) : json(res, 409, userError(read.code));
      }
      case "POST /creator": {
        const body = await asked(idBody);
        return body ? done(await setup.chooseCreator(body.id)) : undefined;
      }
      case "POST /advertiser": {
        const body = await asked(idBody);
        return body ? done(await setup.chooseAdvertiser(body.id)) : undefined;
      }
      case "POST /social/sign-out": case "POST /business/sign-out":
        await setup.signOut(path.includes("/social/") ? "social" : "business");
        return json(res, 200, host.status());
      default: return json(res, 404, { error: "not found" });
    }
  };
}
