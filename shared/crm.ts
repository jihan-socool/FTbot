// The customer list (CRM) of this server: the wire types of /api/crm and of the crm_* agent tools.

export const CRM_STATUSES = ["lead", "customer", "former"] as const;
export type CrmStatus = (typeof CRM_STATUSES)[number];

export const CRM_LIMITS = {
  name: 200,
  field: 500,
  notes: 4000,
  tag: 40,
  tags: 20,
  note: 2000,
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
  email: string;
  phone: string;
  country: string;
  /** Where the customer came from or is reached: a shop, a TikTok account, WhatsApp. */
  channel: string;
  notes: string;
  tags: string[];
  /** Payments not marked paid. */
  openPayments: number;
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

export interface CrmCustomerDetail {
  customer: CrmCustomer;
  payments: CrmPayment[];
  notes: CrmNote[];
}

/** GET /api/crm/customers: the customers that match, newest change first, and every tag in use. */
export interface CrmList {
  customers: CrmCustomer[];
  tags: string[];
  /** More customers match than this page shows. */
  more: boolean;
}

export const CRM_AMOUNT = /^\d{1,12}(?:\.\d{1,2})?$/;
export const CRM_CURRENCY = /^[A-Za-z]{3}$/;
export const CRM_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "12.5" → 1250. Null for text that is not an amount. */
export function crmMinorUnits(amount: string): number | null {
  const text = amount.trim();
  if (!CRM_AMOUNT.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** 1250 → "12.50". */
export const crmAmountText = (minor: number): string => `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
