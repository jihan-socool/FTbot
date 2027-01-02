// /api/inbound for the people who run this server (request-auth.ts gives these routes the admin scope), and
// /api/internal/inbound/decision, where the main bot's turn records what it decided.
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { z } from "zod";

import { INBOUND_KINDS, INBOUND_LIMITS, INBOUND_STATES, type InboundConversationList, type InboundOverview, type TikTokBrowser } from "../../shared/inbound-events.ts";
import type { RequestAuth } from "../request-auth.ts";
import { PASS, type RouteHandler } from "../routes/table.ts";
import { InboundError, inboundAccountInputSchema, type InboundListenerService } from "./listener.ts";
import type { createTakeover } from "./takeover.ts";
import type { TikTokLogins } from "./tiktok-login.ts";

const BASE = "/api/inbound";
const MAX_BODY = 64_000;
const NOTHING = { accounts: [], today: { direct_message: 0, comment: 0 }, states: { open: 0, following: 0, resolved: 0, archived: 0 }, unseen: { count: 0, latest: null }, waiting: 0, hold: null, owners: [] } satisfies InboundOverview;
const NO_CONVERSATIONS: InboundConversationList = { conversations: [], total: 0, nextCursor: null };

const ACCOUNT = /^\/accounts\/([\w-]{1,64})(?:\/(start|pause|take-over|events))?$/;
const LOGIN = /^\/tiktok-login\/([\w-]{1,64})(?:\/(answer))?$/;
const CONVERSATION = /^\/conversations\/([\w-]{1,64})(?:\/(seen|take|give-back|resolve|archive|reopen|retry|convert|unlink|link|notes))?$/;

const accountPatch = inboundAccountInputSchema.pick({ name: true, collect: true, videos: true, allVideos: true }).partial().strict();
const loginSchema = z.object({ account: z.string().min(1).max(64).optional(), browser: z.string().min(1).max(128).optional() }).strict();
const loginAnswerSchema = z.union([
  z.object({ method: z.number().int().min(0).max(9) }).strict(), z.object({ code: z.string().trim().regex(/^[0-9A-Za-z]{4,10}$/) }).strict(),
  z.object({ resend: z.literal(true) }).strict(), z.object({ password: z.string().min(1).max(200) }).strict(),
]);
const offerAnswerSchema = z.object({ threadId: z.string().min(1).max(512), messageId: z.string().min(1).max(512), yes: z.boolean() }).strict();
const linkSchema = z.object({ customerId: z.string().min(1).max(64) }).strict();
const noteSchema = z.object({ text: z.string().trim().min(1).max(INBOUND_LIMITS.note) }).strict();
const time = z.coerce.number().int().nonnegative();
const listQuery = z.object({
  account: z.string().max(64).optional(), owner: z.string().max(128).optional(), kind: z.enum(INBOUND_KINDS).optional(), state: z.enum(INBOUND_STATES).optional(),
  text: z.string().max(INBOUND_LIMITS.query).optional(), customer: z.string().max(64).optional(), before: time.optional(),
}).strict();
const analysisQuery = z.object({
  kind: z.enum(INBOUND_KINDS), since: time, account: z.string().max(64).optional(),
  by: z.enum(["topic", "sentiment", "state", "video"]).optional(), value: z.string().max(INBOUND_LIMITS.id).optional(),
}).strict();

export interface InboundRouteDeps {
  /** Why this server has no Message Center; null when it can have one. */
  unavailable: string | null;
  existing(): InboundListenerService | null;
  make(): InboundListenerService;
  logins: TikTokLogins;
  /** The bots' browsers that are signed in to TikTok. */
  browsers(): Promise<TikTokBrowser[]>;
  takeover: Pick<ReturnType<typeof createTakeover>, "answer">;
  /** The person a request is from, as a record shows them: empty for this computer's owner. */
  personName(auth: RequestAuth): string;
  /** Set only on a test server: what a request that hands in a simulated message must carry. */
  testKey: string;
}

function fromTest(req: IncomingMessage, key: string): boolean {
  const given = Buffer.from(String(req.headers["x-ftbot-test-capability"] ?? "")), expected = Buffer.from(key);
  return expected.length > 0 && given.length === expected.length && timingSafeEqual(given, expected);
}

export function createInboundRoutes(deps: InboundRouteDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (path !== BASE && !path.startsWith(`${BASE}/`)) return PASS;
    if (deps.unavailable) return json(res, 404, { error: deps.unavailable });
    const take = <T extends z.ZodTypeAny>(schema: T, raw: unknown): z.output<T> => {
      const parsed = schema.safeParse(raw);
      if (parsed.success) return parsed.data;
      throw new InboundError(`${parsed.error.issues[0]?.path.join(".") || "request"}: ${parsed.error.issues[0]?.message ?? "not valid"}`, 400);
    };
    const body = async (): Promise<unknown> => {
      try { return await readBody(req, MAX_BODY); } catch { throw new InboundError("Send valid JSON.", 400); }
    };
    const query = () => Object.fromEntries([...url.searchParams].filter(([, value]) => value !== ""));
    const rest = path.slice(BASE.length), route = `${method} ${rest}`;
    try {
      const center = deps.existing();
      if (route === "GET ") {
        const since = take(z.object({ since: time.default(0) }).strict(), query()).since;
        return json(res, 200, center?.overview(since) ?? NOTHING);
      }
      if (route === "PUT /accounts") return json(res, 200, { account: deps.make().saveAccount(take(inboundAccountInputSchema, await body())) });
      if (route === "POST /tiktok-login") {
        const { account, browser } = take(loginSchema, await body());
        const again = account ? center?.account(account) ?? null : undefined;
        if (again === null || (again && again.source !== "relttk")) return json(res, 404, { error: "That TikTok account is not here." });
        return json(res, 200, deps.logins.begin(again, browser));
      }
      if (route === "GET /tiktok-browsers") return json(res, 200, { browsers: await deps.browsers() });
      if (route === "POST /offer") {
        const { threadId, messageId, yes } = take(offerAnswerSchema, await body());
        deps.takeover.answer(threadId, messageId, yes);
        return json(res, 200, { ok: true });
      }
      const [, login, answer] = LOGIN.exec(rest) ?? [];
      if (login) {
        if (method === "GET" && !answer) return json(res, 200, deps.logins.get(login));
        if (method === "POST" && answer) return json(res, 200, deps.logins.answer(login, take(loginAnswerSchema, await body())));
        if (method === "DELETE" && !answer) { deps.logins.cancel(login); return json(res, 200, { ok: true }); }
      }
      if (route === "GET /conversations") return json(res, 200, center?.list(take(listQuery, query())) ?? NO_CONVERSATIONS);
      if (!center) return json(res, 404, { error: "No account has been added yet." });
      if (route === "GET /analysis") {
        const { by, value, ...asked } = take(analysisQuery, query());
        return json(res, 200, center.analysis({ ...asked, ...(by && value !== undefined ? { pick: { by, value } } : {}) }));
      }
      const [, accountId, does] = ACCOUNT.exec(rest) ?? [];
      if (accountId) {
        if (method === "PATCH" && !does) return json(res, 200, { account: center.setAccount(accountId, take(accountPatch, await body())) });
        if (method === "DELETE" && !does) { center.removeAccount(accountId); return json(res, 200, { ok: true }); }
        if (method === "POST" && (does === "start" || does === "pause")) return json(res, 200, { account: center.setAccount(accountId, { state: does === "start" ? "running" : "paused" }) });
        if (method === "POST" && does === "take-over") return json(res, 200, { account: center.takeOver(accountId) });
        if (method === "POST" && does === "events" && fromTest(req, deps.testKey)) {
          const known = center.overview(0).accounts.find((one) => one.id === accountId && one.source === "simulated");
          if (!known) return json(res, 409, { error: "Only a simulated account takes messages here." });
          return json(res, 202, center.accept({ ...(await body() as object), source: known.source, accountId: known.accountId }));
        }
      }
      const [, id, act] = CONVERSATION.exec(rest) ?? [];
      if (id && method === "GET" && !act) return json(res, 200, center.detail(id));
      if (id && act && method === "POST") {
        const by = deps.personName(auth);
        if (act === "link") return json(res, 200, center.link(id, take(linkSchema, await body()).customerId, by));
        if (act === "notes") return json(res, 200, center.note(id, take(noteSchema, await body()).text, by));
        return json(res, 200, center.act(id, act as Parameters<InboundListenerService["act"]>[1], by));
      }
      return json(res, 404, { error: "Not found." });
    } catch (error) {
      if (!(error instanceof InboundError)) throw error;
      return json(res, error.status, { error: error.message });
    }
  };
}

/** POST /api/internal/inbound/decision: the bot's own turn, already authorized by its capability. */
export function createInboundToolRoute(deps: { existing(): InboundListenerService | null; botId: string; threadId: string; readBody: () => Promise<unknown> }): RouteHandler {
  return async ({ res, path, method, json }) => {
    if (path !== "/api/internal/inbound/decision") return PASS;
    if (method !== "POST") return json(res, 405, { error: "Use POST." });
    try {
      const center = deps.existing();
      if (!center) return json(res, 403, { error: "There are no messages to decide on here." });
      const { recorded, text } = center.decide(deps.threadId, deps.botId, await deps.readBody());
      return json(res, recorded ? 200 : 409, recorded ? { text } : { error: text });
    } catch (error) {
      if (!(error instanceof InboundError)) throw error;
      return json(res, error.status, { error: error.message });
    }
  };
}
