// /api/crm: the customer list for the people who run this server (request-auth.ts gives these routes the admin scope),
// and /api/internal/crm: the crm_* tools of a bot's turn.
import { z } from "zod";

import { CRM_CURRENCY, CRM_DATE, CRM_LIMITS, CRM_STAGES, CRM_STATUSES, crmMinorUnits, type CrmAuthor, type CrmPayment } from "../../shared/crm.ts";
import { CRM_REPORT_LIMITS } from "../../shared/crm-reports.ts";
import { fromPairedDevice, type RequestAuth } from "../request-auth.ts";
import { PASS, type RouteHandler } from "../routes/table.ts";
import { pastIsoTime, pastTime, problem } from "./input.ts";
import { parseMessageCursor } from "./messages.ts";
import { crmReportRoute, submitCrmReport } from "./report-routes.ts";
import { parseCrmCursor, type CrmFields, type CrmStore, type NewPayment } from "./store.ts";

const text = (max: number) => z.string().trim().max(max);
const fieldSchema = {
  name: z.string().trim().min(1).max(CRM_LIMITS.name),
  status: z.enum(CRM_STATUSES),
  stage: z.enum(CRM_STAGES).nullable(),
  lastContactAt: pastTime.nullable(),
  email: text(CRM_LIMITS.field),
  phone: text(CRM_LIMITS.field),
  country: text(CRM_LIMITS.field),
  channel: text(CRM_LIMITS.field),
  notes: z.string().max(CRM_LIMITS.notes),
};
const tagsSchema = z.array(z.string().max(CRM_LIMITS.tag).refine((tag) => !tag.includes(","), "A tag can't contain a comma: the desktop separates tags with commas.")).max(CRM_LIMITS.tags);
const patchSchema = z.object({ ...Object.fromEntries(Object.entries(fieldSchema).map(([key, schema]) => [key, schema.optional()])), tags: tagsSchema.optional() }).strict();
const createSchema = z.object({ ...fieldSchema, status: fieldSchema.status.default("lead"), stage: fieldSchema.stage.optional(), lastContactAt: fieldSchema.lastContactAt.optional(), email: fieldSchema.email.default(""), phone: fieldSchema.phone.default(""),
  country: fieldSchema.country.default(""), channel: fieldSchema.channel.default(""), notes: fieldSchema.notes.default(""), tags: tagsSchema.default([]) }).strict();
const noteSchema = z.object({ text: z.string().trim().min(1).max(CRM_LIMITS.note) }).strict();
const paymentSchema = z.object({
  label: z.string().trim().min(1).max(CRM_LIMITS.paymentLabel),
  amount: z.string().trim(),
  currency: z.string().trim().regex(CRM_CURRENCY, "Use a three-letter currency code, such as USD."),
  dueOn: z.string().regex(CRM_DATE, "Use YYYY-MM-DD.").nullable().default(null),
  paid: z.boolean().default(false),
}).strict().refine((input) => crmMinorUnits(input.amount, input.currency) !== null, { path: ["amount"], message: "Write the amount as a number with no more decimals than the currency has, such as 120 or 99.50." });
const paidSchema = z.object({ paid: z.boolean() }).strict();
const listSchema = z.object({
  query: z.string().max(CRM_LIMITS.query).optional(),
  status: z.enum(CRM_STATUSES).optional(),
  tag: z.string().max(CRM_LIMITS.tag).optional(),
  limit: z.number().int().min(1).max(CRM_LIMITS.page).optional(),
}).strict();

function newPayment(input: z.infer<typeof paymentSchema>, now: number) {
  return { label: input.label, amount: crmMinorUnits(input.amount, input.currency)!, currency: input.currency.toUpperCase(), dueOn: input.dueOn, paidAt: input.paid ? now : null };
}

export interface CrmRouteDeps {
  crm: () => CrmStore;
  /** The person a request is from, as a record shows them: their address on a team, else empty (the owner). */
  personName(auth: RequestAuth): string;
  now?: () => number;
}

const CUSTOMER = /^\/api\/crm\/customers\/([\w-]{1,64})$/;
const CUSTOMER_NOTES = /^\/api\/crm\/customers\/([\w-]{1,64})\/notes$/;
const CUSTOMER_PAYMENTS = /^\/api\/crm\/customers\/([\w-]{1,64})\/payments$/;
const CUSTOMER_MESSAGES = /^\/api\/crm\/customers\/([\w-]{1,64})\/messages$/;
const PAYMENT = /^\/api\/crm\/payments\/([\w-]{1,64})$/;

export function createCrmRoutes(deps: CrmRouteDeps): RouteHandler {
  const now = deps.now ?? Date.now;
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (!path.startsWith("/api/crm/")) return PASS;
    const by = (): CrmAuthor => ({ kind: "person", name: deps.personName(auth) });
    const body = async <T extends z.ZodTypeAny>(schema: T): Promise<z.infer<T> | null> => {
      const parsed = schema.safeParse(await readBody(req, 64_000).catch(() => undefined));
      if (parsed.success) return parsed.data;
      json(res, 400, { error: problem(parsed.error) });
      return null;
    };
    const answered = await crmReportRoute({ reports: () => deps.crm().reports, path, method, params: url.searchParams, body: () => readBody(req, 4_000).catch(() => undefined) });
    if (answered) return json(res, answered.status, answered.body);
    if (path === "/api/crm/customers") {
      if (method === "GET") {
        const status = url.searchParams.get("status");
        const limit = Number(url.searchParams.get("limit") ?? "");
        const cursor = url.searchParams.get("cursor");
        const after = cursor ? parseCrmCursor(cursor) : undefined;
        if (after === null) return json(res, 400, { error: "cursor: Use the nextCursor of an earlier page." });
        return json(res, 200, deps.crm().list({
          query: url.searchParams.get("q")?.slice(0, CRM_LIMITS.query) ?? undefined,
          status: CRM_STATUSES.find((one) => one === status),
          tag: url.searchParams.get("tag")?.slice(0, CRM_LIMITS.tag) || undefined,
          limit: Number.isInteger(limit) && limit > 0 ? limit : undefined,
          after,
        }));
      }
      if (method !== "POST") return json(res, 405, { error: "Use GET or POST." });
      const input = await body(createSchema);
      if (!input) return;
      const { tags, ...fields } = input;
      return json(res, 201, { customer: deps.crm().create(fields as CrmFields, tags, by()) });
    }
    let match = CUSTOMER.exec(path);
    if (match) {
      const id = match[1]!;
      if (method === "GET") {
        const detail = deps.crm().detail(id);
        if (!detail) return json(res, 404, { error: "No such customer." });
        const { chat, ...record } = detail;
        return json(res, 200, fromPairedDevice(req, auth) ? record : { ...record, chat });
      }
      if (method === "DELETE") return deps.crm().remove(id) ? json(res, 200, { ok: true }) : json(res, 404, { error: "No such customer." });
      if (method !== "PATCH") return json(res, 405, { error: "Use GET, PATCH or DELETE." });
      const input = await body(patchSchema);
      if (!input) return;
      const { tags, ...patch } = input as Partial<CrmFields> & { tags?: string[] };
      const customer = deps.crm().update(id, patch, tags);
      return customer ? json(res, 200, { customer }) : json(res, 404, { error: "No such customer." });
    }
    match = CUSTOMER_NOTES.exec(path);
    if (match) {
      if (method !== "POST") return json(res, 405, { error: "Use POST." });
      const input = await body(noteSchema);
      if (!input) return;
      const note = deps.crm().addNote(match[1]!, input.text, by());
      return note ? json(res, 201, { note }) : json(res, 404, { error: "No such customer." });
    }
    match = CUSTOMER_MESSAGES.exec(path);
    if (match) {
      if (method !== "GET") return json(res, 405, { error: "Bots record these from the apps they were sent in. Use GET." });
      const cursor = url.searchParams.get("before");
      const before = cursor ? parseMessageCursor(cursor) : undefined;
      if (before === null) return json(res, 400, { error: "before: Use the olderCursor of a later page." });
      return deps.crm().customer(match[1]!) ? json(res, 200, deps.crm().messages.page(match[1]!, before)) : json(res, 404, { error: "No such customer." });
    }
    match = CUSTOMER_PAYMENTS.exec(path);
    if (match) {
      if (method !== "POST") return json(res, 405, { error: "Use POST." });
      const input = await body(paymentSchema);
      if (!input) return;
      const payment = deps.crm().addPayment(match[1]!, newPayment(input, now()), by());
      return payment ? json(res, 201, { payment }) : json(res, 404, { error: "No such customer." });
    }
    match = PAYMENT.exec(path);
    if (match) {
      if (method === "DELETE") return deps.crm().removePayment(match[1]!) ? json(res, 200, { ok: true }) : json(res, 404, { error: "No such payment." });
      if (method !== "PATCH") return json(res, 405, { error: "Use PATCH or DELETE." });
      const input = await body(paidSchema);
      if (!input) return;
      const payment = deps.crm().setPaid(match[1]!, input.paid);
      return payment ? json(res, 200, { payment }) : json(res, 404, { error: "No such payment." });
    }
    return json(res, 404, { error: "No such CRM route." });
  };
}

const toolPaymentSchema = z.object({ id: z.string().max(64).optional(), separate: z.boolean().optional(), remove: z.boolean().optional() }).passthrough();

/** Why a bot's payment can't be saved as sent. One that may already be listed is the bot's to tell apart: two invoices can
 * share an amount, so no payment is ever marked paid or left out on a guess. */
function paymentRefusal(payments: readonly CrmPayment[], payment: NewPayment, choice: { id?: string; separate?: boolean; remove?: boolean; paid?: unknown }): string | null {
  if (choice.remove && !choice.id) return "Send the id of the payment to remove.";
  if (choice.id) {
    const listed = payments.find((one) => one.id === choice.id);
    if (!listed) return "This customer has no payment with that id.";
    if (choice.paid === undefined && !choice.remove) return "Send paid: with an id, only whether that payment is paid can change.";
    const differs = listed.amount !== payment.amount || listed.currency !== payment.currency || (payment.dueOn !== null && payment.dueOn !== listed.dueOn);
    return differs ? "That payment has another amount, currency or due date, and only whether it is paid can change. If this is another one, leave out the id." : null;
  }
  if (choice.separate) return null;
  const alike = payments.filter((one) => one.amount === payment.amount && one.currency === payment.currency && !(one.dueOn && payment.dueOn && one.dueOn !== payment.dueOn));
  if (!alike.length) return null;
  return `This customer already has a payment of that amount: ${alike.map((one) => `${one.id} "${one.label}" ${one.paidAt ? "paid" : "unpaid"}${one.dueOn ? ` due ${one.dueOn}` : ""}`).join("; ")}. ` +
    "If it is the same, send its id with paid. If it is another one, send separate: true.";
}

const messageSchema = z.object({
  from: z.enum(["customer", "us"]),
  text: z.string().trim().min(1).max(CRM_LIMITS.message),
  at: pastIsoTime,
  app: z.string().trim().min(1).max(CRM_REPORT_LIMITS.app),
  ref: z.string().trim().min(1).max(CRM_REPORT_LIMITS.ref).optional(),
}).strict();

const toolSaveSchema = z.object({
  customerId: z.string().max(64).optional(),
  name: fieldSchema.name.optional(),
  status: fieldSchema.status.optional(),
  stage: fieldSchema.stage.optional(),
  contactedAt: pastIsoTime.optional(),
  email: fieldSchema.email.optional(),
  phone: fieldSchema.phone.optional(),
  country: fieldSchema.country.optional(),
  channel: fieldSchema.channel.optional(),
  notes: fieldSchema.notes.optional(),
  tags: tagsSchema.optional(),
  note: z.string().trim().min(1).max(CRM_LIMITS.note).optional(),
  payment: toolPaymentSchema.optional(),
  chat: z.array(messageSchema).max(CRM_LIMITS.messages).optional(),
}).strict();

export interface CrmToolRouteDeps {
  crm: () => CrmStore;
  bot: { id: string; name: string };
  /** The conversation the turn runs in. */
  threadId: string;
  /** Null when this bot may use the customer list, else the reason it may not. */
  refusal: string | null;
  readBody: () => Promise<unknown>;
  now?: () => number;
}

/** POST /api/internal/crm/{find,customer,save,submit}: the bot's own turn, already authorized by its capability. */
export function createCrmToolRoutes(deps: CrmToolRouteDeps): RouteHandler {
  const now = deps.now ?? Date.now;
  return async ({ res, path, method, json }) => {
    if (!path.startsWith("/api/internal/crm/")) return PASS;
    if (method !== "POST") return json(res, 405, { error: "Use POST." });
    if (deps.refusal) return json(res, 403, { error: deps.refusal });
    const raw = await deps.readBody();
    const by: CrmAuthor = { kind: "bot", name: deps.bot.name };
    if (path === "/api/internal/crm/find") {
      const parsed = listSchema.safeParse(raw ?? {});
      if (!parsed.success) return json(res, 400, { error: problem(parsed.error) });
      return json(res, 200, deps.crm().list({ ...parsed.data, limit: parsed.data.limit ?? 20 }));
    }
    if (path === "/api/internal/crm/customer") {
      const parsed = z.object({ customerId: z.string().max(64) }).strict().safeParse(raw);
      if (!parsed.success) return json(res, 400, { error: problem(parsed.error) });
      const detail = deps.crm().detail(parsed.data.customerId);
      return detail ? json(res, 200, detail) : json(res, 404, { error: "No customer has that id. Find it with crm_find." });
    }
    if (path === "/api/internal/crm/submit") {
      const { status, body } = submitCrmReport(deps.crm(), { id: deps.bot.id, name: deps.bot.name }, deps.threadId, raw);
      return json(res, status, body);
    }
    if (path === "/api/internal/crm/save") {
      const parsed = toolSaveSchema.safeParse(raw);
      if (!parsed.success) return json(res, 400, { error: problem(parsed.error) });
      const { customerId, tags, note, payment, contactedAt, chat, ...rest } = parsed.data;
      const fields = { ...rest, ...(contactedAt === undefined ? {} : { lastContactAt: contactedAt }) };
      const crm = deps.crm();
      const { id: paymentId, separate, remove, ...details } = payment ?? {};
      const sent = payment ? paymentSchema.safeParse(details) : null;
      if (sent && !sent.success) return json(res, 400, { error: `payment.${problem(sent.error)}` });
      const money = sent ? newPayment(sent.data, now()) : null;
      const refusal = money ? paymentRefusal(customerId ? crm.detail(customerId)?.payments ?? [] : [], money, { id: paymentId, separate, remove, paid: details.paid }) : null;
      if (refusal) return json(res, 409, { error: refusal });
      let id = customerId;
      if (id) {
        if (!crm.update(id, fields, tags)) return json(res, 404, { error: "No customer has that id. Find it with crm_find." });
      } else {
        if (!fields.name) return json(res, 400, { error: "A new customer needs a name." });
        id = crm.create({ status: "lead", email: "", phone: "", country: "", channel: "", notes: "", ...fields, name: fields.name }, tags ?? [], by).id;
      }
      if (note) crm.addNote(id, note, by);
      if (remove && paymentId) crm.removePayment(paymentId);
      else if (money && paymentId) crm.setPaid(paymentId, money.paidAt !== null);
      else if (money) crm.addPayment(id, money, by);
      if (chat) crm.messages.add(id, chat, by);
      return json(res, 200, crm.detail(id));
    }
    return json(res, 404, { error: "No such CRM tool." });
  };
}
