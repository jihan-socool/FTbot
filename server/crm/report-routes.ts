// /api/crm/reports and /api/crm/business for the people who run this server, and crm_submit, the only way a report is
// made: a bot sends it from the conversation where the customer asked, ordered or paid for something.
import { z } from "zod";

import { CRM_CURRENCY, CRM_LIMITS, crmMinorUnits } from "../../shared/crm.ts";
import { CRM_REPORT_KINDS, CRM_REPORT_LIMITS, CRM_REPORT_STAGES, type CrmReport, type CrmReportKind, type CrmReportStage } from "../../shared/crm-reports.ts";
import { pastIsoTime, problem } from "./input.ts";
import type { CrmReports, ReportFields } from "./reports.ts";
import type { CrmStore } from "./store.ts";

export interface CrmAnswer { status: number; body: unknown }

const REPORT = /^\/api\/crm\/reports\/([\w-]{1,64})$/;
const CURSOR = /^(\d{1,15})\.([\w-]{1,64})$/;
const excludedSchema = z.object({ excluded: z.boolean() }).strict();

/** Null when the path is not a report's. */
export async function crmReportRoute(request: { reports: () => CrmReports; path: string; method: string; params: URLSearchParams; body: () => Promise<unknown> }): Promise<CrmAnswer | null> {
  const { reports, path, method, params } = request;
  if (path === "/api/crm/business") {
    return method === "GET" ? { status: 200, body: reports().business() } : { status: 405, body: { error: "Use GET." } };
  }
  if (path === "/api/crm/reports") {
    if (method !== "GET") return { status: 405, body: { error: "Bots submit these from their own conversations. Use GET." } };
    const cursor = params.get("cursor");
    const after = cursor ? CURSOR.exec(cursor) : null;
    if (cursor && !after) return { status: 400, body: { error: "cursor: Use the nextCursor of an earlier page." } };
    const limit = Number(params.get("limit") ?? "");
    return { status: 200, body: reports().list({
      kind: CRM_REPORT_KINDS.find((kind) => kind === params.get("kind")),
      limit: Number.isInteger(limit) && limit > 0 ? limit : undefined,
      after: after ? { at: Number(after[1]), id: after[2]! } : undefined,
    }) };
  }
  const id = REPORT.exec(path)?.[1];
  if (!id) return null;
  if (method !== "PATCH") return { status: 405, body: { error: "Use PATCH." } };
  const parsed = excludedSchema.safeParse(await request.body());
  if (!parsed.success) return { status: 400, body: { error: problem(parsed.error) } };
  const report = reports().setExcluded(id, parsed.data.excluded);
  return report ? { status: 200, body: { report } } : { status: 404, body: { error: "No such submission." } };
}

const words = (max: number) => z.string().trim().max(max);
const submitSchema = z.object({
  kind: z.enum(CRM_REPORT_KINDS),
  id: z.string().max(64).optional(),
  customerId: z.string().max(64).optional(),
  customer: z.object({
    name: z.string().trim().min(1).max(CRM_LIMITS.name),
    email: words(CRM_LIMITS.field).default(""),
    phone: words(CRM_LIMITS.field).default(""),
    country: words(CRM_LIMITS.field).default(""),
  }).strict().optional(),
  what: words(CRM_REPORT_LIMITS.what).min(1).optional(),
  said: words(CRM_REPORT_LIMITS.said).min(1).optional(),
  quantity: words(CRM_REPORT_LIMITS.quantity).optional(),
  amount: z.string().trim().optional(),
  currency: z.string().trim().regex(CRM_CURRENCY, "Use a three-letter currency code, such as USD.").transform((code) => code.toUpperCase()).optional(),
  at: pastIsoTime.optional(),
  app: words(CRM_REPORT_LIMITS.app).optional(),
  ref: words(CRM_REPORT_LIMITS.ref).min(1).optional(),
  stage: z.string().optional(),
  inquiryId: z.string().max(64).optional(),
  separate: z.boolean().optional(),
}).strict();
type Submission = z.infer<typeof submitSchema>;

const refuse = (status: number, error: string): CrmAnswer => ({ status, body: { error } });
const FIRST_STAGE = { inquiry: "open", order: "confirmed", spend: "spent" } as const satisfies Record<CrmReportKind, CrmReportStage>;

function stageOf(input: Submission): CrmReportStage | null | undefined {
  if (input.stage === undefined) return undefined;
  return (CRM_REPORT_STAGES[input.kind] as readonly CrmReportStage[]).find((stage) => stage === input.stage) ?? null;
}

/** What the submission changes on `before`, or everything it says about a new one. Text says what is wrong. */
function changedFields(input: Submission, before: CrmReport | null): Partial<Omit<ReportFields, "customerId">> | string {
  const stage = stageOf(input);
  if (stage === null) return `stage: For an ${input.kind} use ${CRM_REPORT_STAGES[input.kind].join(", ")}.`;
  const currency = input.currency ?? before?.currency ?? null;
  if (input.currency && input.amount === undefined && input.currency !== before?.currency) return "amount: Send the amount with its currency.";
  let amount: number | undefined;
  if (input.amount !== undefined) {
    if (!currency) return "currency: Send the currency with the amount.";
    const minor = crmMinorUnits(input.amount, currency);
    if (minor === null) return "amount: Write it as a number with no more decimals than the currency has, such as 120 or 99.50.";
    amount = minor;
  }
  const { what, said, quantity, at, inquiryId } = input;
  return { stage, what, said, quantity, amount, ...(amount === undefined ? {} : { currency }), at, inquiryId };
}

/** Whether a submission that only shares `before`'s reference is about something else: another customer, or other spend. */
function aboutAnother(crm: CrmStore, input: Submission, before: CrmReport): boolean {
  if (before.kind === "spend") {
    const { what, currency } = input;
    return Boolean((what && what.toLowerCase() !== before.what.toLowerCase()) || (currency && currency !== before.currency));
  }
  const customerId = before.customer?.id;
  if (input.customerId) return input.customerId !== customerId;
  return input.customer !== undefined && !crm.matching({ ...input.customer, channel: before.app }).some((one) => one.id === customerId);
}

/** Why an order can't be linked to `inquiry`: only an inquiry known to be the order's own customer's is ever marked by it. */
function linkRefusal(inquiry: CrmReport | null, customerId: string | null | undefined): CrmAnswer | null {
  if (!inquiry || (customerId && inquiry.customer?.id === customerId)) return null;
  const asker = inquiry.customer?.id ? `${inquiry.customer.name}, customerId ${inquiry.customer.id}` : "a customer who was deleted";
  return refuse(409, `inquiryId: That inquiry is from ${asker}, and this order is not known to be theirs. Send the id of an inquiry from the order's own customer, or leave inquiryId out.`);
}

export function submitCrmReport(crm: CrmStore, bot: { id: string; name: string }, threadId: string, raw: unknown): CrmAnswer {
  const parsed = submitSchema.safeParse(raw);
  if (!parsed.success) return refuse(400, problem(parsed.error));
  const input = parsed.data;
  const { reports } = crm;
  const { kind } = input;
  const inquiry = input.inquiryId ? reports.report(input.inquiryId) : null;
  if (input.inquiryId && (kind !== "order" || inquiry?.kind !== "inquiry")) return refuse(400, "inquiryId: Only an order takes one, and it is the id crm_submit gave for an inquiry.");

  const sameRef = input.id || !input.ref ? [] : reports.byRef(kind, input.ref, input.app);
  if (sameRef.length > 1) return refuse(409, `More than one ${kind} has that ref: ${sameRef.map((one) => `${one.id} ${one.app} "${one.what}"`).join("; ")}. Send the right id.`);
  const before = input.id ? reports.report(input.id) : sameRef[0] ?? null;
  if (input.id && before?.kind !== kind) return refuse(404, `No ${kind} has that id.`);
  if (before && !input.id && aboutAnother(crm, input, before)) {
    return refuse(409, `That ref is already submitted for something else: ${before.id} "${before.what}"${before.customer ? `, ${before.customer.name}` : ""}. ` +
      "To change that one, send its id. If this is another one, send a ref that also names the shop or account it is from.");
  }
  const fields = changedFields(input, before);
  if (typeof fields === "string") return refuse(400, fields);
  if (before) return linkRefusal(inquiry, before.customer?.id) ?? { status: 200, body: { report: reports.update(before.id, fields), created: false } };

  const { what, at } = fields;
  const { ref } = input;
  if (!what || at === undefined || !ref) return refuse(400, "A new submission needs what, at and ref.");
  if (kind !== "inquiry" && fields.amount === undefined) return refuse(400, "An order and spend need their amount and currency.");
  if (kind !== "spend" && !fields.said) return refuse(400, "said: Quote the customer's own words.");
  if (kind === "spend" && (input.customer || input.customerId)) return refuse(400, "Spend has no customer.");

  let customerId: string | null = null;
  if (kind !== "spend") {
    if (input.customerId) {
      if (!crm.customer(input.customerId)) return refuse(404, "No customer has that id. Find it with crm_find.");
      customerId = input.customerId;
    } else {
      if (!input.customer) return refuse(400, "Say which customer: customerId from crm_find, or customer with their name.");
      const known = crm.matching({ ...input.customer, channel: input.app ?? "" });
      if (known.length > 1) return refuse(409, `More than one customer matches: ${known.slice(0, 5).map((one) => `${one.id} ${one.name} ${one.email || one.phone || one.channel}`).join("; ")}. Send the right customerId.`);
      customerId = known[0]?.id ?? null;
    }
  }
  const unlinked = linkRefusal(inquiry, customerId);
  if (unlinked) return unlinked;
  const next = {
    kind, ref, bot, threadId, what, at,
    stage: fields.stage ?? FIRST_STAGE[kind],
    said: fields.said ?? "", quantity: fields.quantity ?? "", app: input.app ?? "",
    amount: fields.amount ?? null, currency: fields.currency ?? null,
  };
  if (!input.separate && (customerId || kind === "spend")) {
    const like = reports.lookalike({ ...next, customerId });
    if (like) {
      return refuse(409, `This looks like one ${like.bot.name} already submitted: ${like.id} "${like.what}", ${new Date(like.at).toISOString().slice(0, 10)}${like.excluded ? ", which the person left out of the figures" : ""}. ` +
        "If it is the same, send its id to change it. If it really is another one, send separate: true.");
    }
  }
  const open = kind === "order" && !inquiry && customerId ? reports.openInquiries(customerId).filter((one) => one.at <= at) : [];
  const newCustomer = input.customer;
  const report = reports.add({ ...next, inquiryId: inquiry?.id ?? (open.length === 1 ? open[0]!.id : null) }, () =>
    customerId ?? (newCustomer && kind !== "spend" ? crm.insert({ ...newCustomer, status: "lead", channel: next.app, notes: "" }, [], { kind: "bot", name: bot.name }) : null));
  return { status: 201, body: { report, created: true } };
}
