// The crm_* tools: the customer list of this server (server/crm), read and kept up to date by a bot.
import { CRM_LIMITS, CRM_STATUSES, crmAmountText, type CrmCustomer, type CrmCustomerDetail, type CrmList } from "../../shared/crm.ts";
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const CRM_TOOL_NAMES: ReadonlySet<string> = new Set(["crm_find", "crm_customer", "crm_save"]);

const ROUTE: Record<string, string> = { crm_find: "find", crm_customer: "customer", crm_save: "save" };

const line = (customer: CrmCustomer) => [
  `${customer.id} #${customer.number} ${customer.name} (${customer.status})`,
  customer.tags.length ? `tags: ${customer.tags.join(", ")}` : "",
  customer.country, customer.channel, customer.email, customer.phone,
  customer.openPayments ? `${customer.openPayments} unpaid` : "",
].filter(Boolean).join(" | ");

function detailText(detail: CrmCustomerDetail): string {
  const { customer, payments, notes } = detail;
  return [
    line(customer),
    customer.notes ? `notes: ${customer.notes}` : "",
    ...payments.map((p) => `payment ${p.id}: ${p.label} ${crmAmountText(p.amount, p.currency)} ${p.currency}${p.dueOn ? ` due ${p.dueOn}` : ""} ${p.paidAt ? `paid ${new Date(p.paidAt).toISOString().slice(0, 10)}` : "unpaid"}`),
    ...notes.slice(0, 20).map((n) => `note ${new Date(n.at).toISOString().slice(0, 16)} by ${n.by.name || n.by.kind}: ${n.text}`),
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
  return { text: `${name === "crm_save" ? "Saved.\n" : ""}${detailText(body as unknown as CrmCustomerDetail)}` };
}

const status = { type: "string", enum: [...CRM_STATUSES] };
const field = { type: "string", maxLength: CRM_LIMITS.field };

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
    description: "A CRM customer with payments and notes.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { customerId: { type: "string", maxLength: 64 } },
      required: ["customerId"],
    },
  },
  {
    name: "crm_save",
    description: "Add a CRM customer (no customerId) or change one: fields, tags (replace), a dated note, a payment. Find first to avoid duplicates.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        customerId: { type: "string", maxLength: 64 },
        name: { type: "string", maxLength: CRM_LIMITS.name },
        status,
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
            amount: { type: "string", pattern: "^\\d{1,12}(\\.\\d{1,2})?$" },
            currency: { type: "string", pattern: "^[A-Za-z]{3}$" },
            dueOn: { type: ["string", "null"], pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
            paid: { type: "boolean" },
          },
          required: ["label", "amount", "currency"],
        },
      },
    },
  },
];
