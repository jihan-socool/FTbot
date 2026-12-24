// The crm_* tools: the customer list of this server (server/crm), read and kept up to date by a bot.
import { CRM_LIMITS, CRM_STAGES, CRM_STATUSES, crmAmountText, type CrmCustomer, type CrmCustomerDetail, type CrmList, type CrmMessage } from "../../shared/crm.ts";
import { CRM_REPORT_KINDS, CRM_REPORT_STAGES, type CrmReport } from "../../shared/crm-reports.ts";
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const CRM_TOOL_NAMES: ReadonlySet<string> = new Set(["crm_find", "crm_customer", "crm_save", "crm_submit"]);

const ROUTE: Record<string, string> = { crm_find: "find", crm_customer: "customer", crm_save: "save", crm_submit: "submit" };

const line = (customer: CrmCustomer) => [
  `${customer.id} #${customer.number} ${customer.name} (${customer.status})`,
  customer.tags.length ? `tags: ${customer.tags.join(", ")}` : "",
  customer.country, customer.channel, customer.email, customer.phone,
  customer.stage ? `stage: ${customer.stage}` : "",
  customer.lastContactAt ? `last contact ${new Date(customer.lastContactAt).toISOString().slice(0, 16)}Z` : "",
  customer.openPayments ? `${customer.openPayments} unpaid` : "",
].filter(Boolean).join(" | ");

const reportLine = (report: CrmReport) => [
  `${report.kind} ${report.id} (${report.stage})`,
  report.customer?.name ?? "",
  report.what,
  report.amount !== null && report.currency ? `${crmAmountText(report.amount, report.currency)} ${report.currency}` : "",
  new Date(report.at).toISOString().slice(0, 10),
  report.excluded ? "left out of the figures by the person" : "",
].filter(Boolean).join(" | ");

const CHAT_LINES = 20, CHAT_LINE_CHARS = 300;
const chatLine = ({ at, from, app, text }: CrmMessage) =>
  `message ${new Date(at).toISOString().slice(0, 16)}Z ${app} ${from === "us" ? "from us" : "from the customer"}: ${JSON.stringify(text.length > CHAT_LINE_CHARS ? `${text.slice(0, CHAT_LINE_CHARS)}…` : text)}`;

function detailText(detail: CrmCustomerDetail, withChat: boolean): string {
  const { customer, chat, payments, notes, reports } = detail;
  return [
    line(customer),
    customer.notes ? `notes: ${customer.notes}` : "",
    ...payments.map((p) => `payment ${p.id}: ${p.label} ${crmAmountText(p.amount, p.currency)} ${p.currency}${p.dueOn ? ` due ${p.dueOn}` : ""} ${p.paidAt ? `paid ${new Date(p.paidAt).toISOString().slice(0, 10)}` : "unpaid"}`),
    ...reports.slice(0, 20).map(reportLine),
    ...notes.slice(0, 20).map((n) => `note ${new Date(n.at).toISOString().slice(0, 16)} by ${n.by.name || n.by.kind}: ${n.text}`),
    ...(withChat ? chat.messages.slice(-CHAT_LINES).map(chatLine) : []),
  ].filter(Boolean).join("\n");
}

export async function callCrmTool(name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const route = ROUTE[name];
  if (!route) return { text: `Unknown tool ${name}.`, isError: true };
  const { ok, body } = await context.client.apiResponse(`/api/internal/crm/${route}`, { method: "POST", body: JSON.stringify(args ?? {}) });
  if (!ok) return { text: String(body.error ?? "The customer list did not answer. Try again shortly."), isError: true };
  if (name === "crm_find") {
    const list = body as unknown as CrmList;
    if (!list.customers.length) return { text: "No customer matches." };
    return { text: [...list.customers.map(line), list.more ? "More match: narrow the search." : ""].filter(Boolean).join("\n") };
  }
  if (name === "crm_submit") {
    const { report, created } = body as unknown as { report: CrmReport; created: boolean };
    return { text: `${created ? "Submitted" : "Updated"}: ${reportLine(report)}` };
  }
  return { text: `${name === "crm_save" ? "Saved.\n" : ""}${detailText(body as unknown as CrmCustomerDetail, name === "crm_customer")}` };
}

const status = { type: "string", enum: [...CRM_STATUSES] };
const field = { type: "string", maxLength: CRM_LIMITS.field };
const text = { type: "string" };

export const CRM_TOOL_DEFINITIONS = [
  {
    name: "crm_find",
    description: "Find customers in the CRM by name, contact, country, channel, tag or #number; no query lists the latest.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: { type: "string", maxLength: CRM_LIMITS.query },
        status,
        tag: { type: "string", maxLength: CRM_LIMITS.tag },
        limit: { type: "integer", minimum: 1, maximum: CRM_LIMITS.page },
      },
    },
  },
  {
    name: "crm_customer",
    description: "A CRM customer with payments, notes and latest chat.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { customerId: { type: "string", maxLength: 64 } },
      required: ["customerId"],
    },
  },
  {
    name: "crm_save",
    description: "Add a CRM customer (no customerId) or change one: fields, tags (replace), a dated note, a payment, their chat. Find first to avoid duplicates.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        customerId: { type: "string", maxLength: 64 },
        name: { type: "string", maxLength: CRM_LIMITS.name },
        status,
        stage: { type: ["string", "null"], enum: [...CRM_STAGES, null] },
        contactedAt: { type: "string", description: "ISO 8601 with zone." },
        email: field,
        phone: field,
        country: field,
        channel: field,
        notes: { type: "string", maxLength: CRM_LIMITS.notes },
        tags: { type: "array", items: { type: "string", maxLength: CRM_LIMITS.tag }, maxItems: CRM_LIMITS.tags },
        note: { type: "string", maxLength: CRM_LIMITS.note },
        payment: {
          type: "object",
          additionalProperties: false,
          properties: {
            label: { type: "string", maxLength: CRM_LIMITS.paymentLabel },
            amount: { type: "string", pattern: "^\\d{1,12}(\\.\\d{1,3})?$" },
            currency: { type: "string", pattern: "^[A-Za-z]{3}$" },
            dueOn: { type: ["string", "null"], pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
            paid: { type: "boolean" },
            id: text,
            separate: { type: "boolean" },
            remove: { type: "boolean" },
          },
          required: ["label", "amount", "currency"],
        },
        chat: {
          type: "array",
          maxItems: CRM_LIMITS.messages,
          description: "Verbatim, at as contactedAt; saved ones are skipped.",
          items: {
            type: "object",
            properties: { from: { type: "string", enum: ["customer", "us"] }, text, at: text, app: text, ref: text },
            required: ["from", "text", "at", "app"],
          },
        },
      },
    },
  },
  {
    name: "crm_submit",
    description: "Submit an inquiry, confirmed order or real spend to the Business board; the same ref or id changes it.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [...CRM_REPORT_KINDS] },
        id: text,
        customerId: text,
        customer: { type: "object", properties: { name: text, email: text, phone: text, country: text }, required: ["name"] },
        what: text,
        said: { type: "string", description: "Their words." },
        quantity: text,
        amount: text,
        currency: text,
        at: { type: "string", description: "ISO 8601 with zone." },
        app: text,
        ref: { type: "string", description: "Its id there." },
        stage: { type: "string", enum: Object.values(CRM_REPORT_STAGES).flat() },
        inquiryId: text,
        separate: { type: "boolean" },
      },
      required: ["kind"],
    },
  },
];
