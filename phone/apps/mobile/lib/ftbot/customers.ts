import { ApiError, type FtbotClient } from "./client";

/** What is owed a customer next, as the computer's `CrmStage` (shared/crm.ts) names it. */
export type CustomerStage = "to-reply" | "to-quote" | "to-sample" | "followed-up";

/** The fields of the computer's `CrmCustomer` (shared/crm.ts) this app reads. */
export interface FtbotCustomer {
  id: string;
  name: string;
  status: "lead" | "customer" | "former";
  stage: CustomerStage | null;
  email: string;
  phone: string;
  country: string;
  channel: string;
  notes: string;
  tags: string[];
  lastContactAt: number | null;
  latestNote: { text: string; at: number } | null;
}

export interface CustomerPage {
  customers: FtbotCustomer[];
  nextCursor: string | null;
}

/** The fields of the computer's `CrmCustomerDetail` (shared/crm.ts) this app reads. */
export interface CustomerRecord {
  payments: Array<{ id: string; label: string; amount: number; currency: string; dueOn: string | null; paidAt: number | null }>;
  notes: Array<{ id: string; text: string; at: number }>;
  /** What bots submitted about them; absent from a computer without the Business board. */
  reports?: Array<{ id: string; kind: "inquiry" | "order"; stage: string; what: string; amount: number | null; currency: string | null; at: number; excluded: boolean }>;
}

const PAGE = 20;

export function customerPage(client: FtbotClient, cursor: string | null, signal?: AbortSignal): Promise<CustomerPage> {
  const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
  return client.api<CustomerPage>("GET", `/api/crm/customers?limit=${PAGE}${after}`, undefined, signal);
}

export function customerRecord(client: FtbotClient, id: string, signal?: AbortSignal): Promise<CustomerRecord> {
  return client.api<CustomerRecord>("GET", `/api/crm/customers/${encodeURIComponent(id)}`, undefined, signal);
}

/** Why the computer gave no customers: it is too old to have the route, or its owner has not shown them to this phone. */
export function customerRefusal(error: unknown): "unsupported" | "denied" | null {
  if (!(error instanceof ApiError)) return null;
  return error.status === 404 ? "unsupported" : error.status === 403 ? "denied" : null;
}

/** How many of the currency's smallest unit make one: 100 cents for USD, 1 for JPY. */
export function currencyUnit(currency: string): number {
  try {
    return 10 ** (new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2);
  } catch {
    return 100;
  }
}

/** `amount` counts the currency's smallest unit. */
export function customerMoney(amount: number, currency: string, locale?: string): string {
  const value = amount / currencyUnit(currency);
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency }).format(value);
  } catch {
    return `${value} ${currency}`;
  }
}
