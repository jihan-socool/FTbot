// The customer list (CRM) of this server: the wire types of /api/crm and of the crm_* agent tools.

import type { CrmReport } from "./crm-reports.ts";

export const CRM_STATUSES = ["lead", "customer", "former"] as const;
export type CrmStatus = (typeof CRM_STATUSES)[number];

/** What the person owes a customer next; `followed-up` waits on the customer. */
export const CRM_STAGES = ["to-reply", "to-quote", "to-sample", "followed-up"] as const;
export type CrmStage = (typeof CRM_STAGES)[number];

export const CRM_LIMITS = {
  name: 200,
  field: 500,
  notes: 4000,
  tag: 40,
  tags: 20,
  note: 2000,
  message: 4000,
  messages: 50,
  messagePage: 50,
  paymentLabel: 200,
  page: 100,
  query: 200,
} as const;

/** Who made a record: a person (their name or address) or a bot (its name). */
export interface CrmAuthor {
  kind: "person" | "bot";
  name: string;
}

export interface CrmCustomer {
  id: string;
  /** Counts up from 1 and is never given again. */
  number: number;
  name: string;
  status: CrmStatus;
  /** Null when nobody set one. */
  stage: CrmStage | null;
  email: string;
  phone: string;
  country: string;
  /** Where the customer came from or is reached: a shop, a TikTok account, WhatsApp. */
  channel: string;
  notes: string;
  tags: string[];
  /** Payments not marked paid. */
  openPayments: number;
  /** When someone last spoke with the customer, as a person or bot recorded it; null when nobody did. Editing the record
   * never moves it. */
  lastContactAt: number | null;
  latestNote: Pick<CrmNote, "text" | "by" | "at"> | null;
  createdBy: CrmAuthor;
  createdAt: number;
  updatedAt: number;
}

export interface CrmPayment {
  id: string;
  customerId: string;
  label: string;
  /** Whole minor units of `currency` (cents). */
  amount: number;
  /** ISO 4217, upper case. */
  currency: string;
  /** YYYY-MM-DD, or null with no due date. */
  dueOn: string | null;
  paidAt: number | null;
  createdBy: CrmAuthor;
  createdAt: number;
}

export interface CrmNote {
  id: string;
  customerId: string;
  text: string;
  by: CrmAuthor;
  at: number;
}

/** One message between a customer and the shop, in their words, as a bot copied it from the app it was sent in. */
export interface CrmMessage {
  id: string;
  /** `us`: the person, or a bot writing for them. */
  from: "customer" | "us";
  text: string;
  /** When it was sent. */
  at: number;
  /** Where: WhatsApp, TikTok, email. */
  app: string;
  /** The bot that recorded it. */
  by: CrmAuthor;
}

/** GET /api/crm/customers/:id/messages: a stretch of the conversation, oldest first. */
export interface CrmMessagePage {
  messages: CrmMessage[];
  /** Messages in the whole conversation. */
  total: number;
  /** Reads the stretch before this one as `?before=`; null at the start of the conversation. */
  olderCursor: string | null;
}

export interface CrmCustomerDetail {
  customer: CrmCustomer;
  /** The latest of the conversation. */
  chat: CrmMessagePage;
  payments: CrmPayment[];
  notes: CrmNote[];
  /** What bots submitted about this customer, latest first. */
  reports: CrmReport[];
}

/** GET /api/crm/customers: the customers that match, newest change first, and every tag in use. */
export interface CrmList {
  customers: CrmCustomer[];
  tags: string[];
  /** More customers match than this page shows. */
  more: boolean;
  /** Reads the next page as `?cursor=`; null on the last one. */
  nextCursor: string | null;
}

export const CRM_AMOUNT = /^\d{1,12}(?:\.\d{1,3})?$/;
export const CRM_CURRENCY = /^[A-Za-z]{3}$/;
export const CRM_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The decimals of a currency's minor unit: 2 for USD, 0 for JPY, 3 for KWD. */
export function crmCurrencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** ("12.5", "USD") → 1250, ("120", "JPY") → 120. Null for text that is not an amount in that currency. */
export function crmMinorUnits(amount: string, currency: string): number | null {
  const text = amount.trim();
  if (!CRM_AMOUNT.test(text)) return null;
  const digits = crmCurrencyDigits(currency);
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > digits) return null;
  return Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0") || "0");
}

/** (1250, "USD") → "12.50", (120, "JPY") → "120". */
export function crmAmountText(minor: number, currency: string): string {
  const digits = crmCurrencyDigits(currency);
  if (digits === 0) return String(minor);
  const scale = 10 ** digits;
  return `${Math.floor(minor / scale)}.${String(minor % scale).padStart(digits, "0")}`;
}
