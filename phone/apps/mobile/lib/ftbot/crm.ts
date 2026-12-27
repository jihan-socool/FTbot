import { ApiError, type FtbotClient } from "./client";

export const CUSTOMER_STAGES = ["to-reply", "to-quote", "to-sample", "followed-up"] as const;
export type CustomerStage = (typeof CUSTOMER_STAGES)[number];

/** The fields of the computer's `CrmCustomer` (shared/crm.ts) this app reads. */
export type Customer = {
  id: string;
  name: string;
  stage: CustomerStage | null;
  country: string;
  channel: string;
  notes: string;
  lastContactAt: number | null;
  latestNote: { text: string; at: number } | null;
  updatedAt: number;
};

export type RecordStage = "open" | "quoted" | "ordered" | "lost" | "confirmed" | "cancelled" | "spent";

/** The fields of the computer's `CrmReport` (shared/crm-reports.ts) this app reads. Amounts are whole minor units. */
export type BusinessRecord = {
  id: string;
  kind: "inquiry" | "order" | "spend";
  stage: RecordStage;
  customer: { id: string | null; name: string } | null;
  what: string;
  quantity: string;
  amount: number | null;
  currency: string | null;
  at: number;
  app: string;
  excluded: boolean;
};

export type CustomerDetail = {
  customer: Customer;
  payments: Array<{ id: string; label: string; amount: number; currency: string; dueOn: string | null; paidAt: number | null }>;
  notes: Array<{ id: string; text: string; by: { name: string }; at: number }>;
  reports: BusinessRecord[];
};

export const BUSINESS_PERIODS = ["month", "week", "quarter"] as const;
export type BusinessPeriod = (typeof BUSINESS_PERIODS)[number];

/** One currency's figures. Null means no bot ever submitted that kind of figure, which is not zero. */
export type BusinessMoney = {
  currency: string;
  ordered: number | null;
  orders: number;
  previousOrdered: number | null;
  spend: number | null;
  series: Array<{ date: string; ordered: number }>;
};

export type BusinessFigures = {
  period: BusinessPeriod;
  from: number;
  inquiries: number | null;
  previousInquiries: number | null;
  money: BusinessMoney[];
  bots: Array<{ id: string; name: string; inquiries: number; orders: number; spends: number; lastAt: number }>;
};

export type Business = { updatedAt: number | null; periods: BusinessFigures[] };

export type CustomerPage = { customers: Customer[]; nextCursor: string | null };

const PAGE = 100;
const RECORD_PAGE = 50;
const RECORD_PAGES = 10;
const enc = encodeURIComponent;

/** The computer is too old to have these figures, or its owner has not shown them to this phone: asking again changes
 * nothing. */
export class CrmClosed extends Error {
  constructor(readonly reason: "old-computer" | "hidden") {
    super("Customers and business figures are not open to this phone.");
    this.name = "CrmClosed";
  }
}

async function read<T>(client: FtbotClient, path: string, signal: AbortSignal | undefined, missingIsClosed = true): Promise<T> {
  try {
    return await client.api<T>("GET", path, undefined, signal);
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) throw new CrmClosed("hidden");
    if (error instanceof ApiError && error.status === 404 && missingIsClosed) throw new CrmClosed("old-computer");
    throw error;
  }
}

export const readBusiness = (client: FtbotClient, signal?: AbortSignal) => read<Business>(client, "/api/crm/business", signal);

export const readCustomers = (client: FtbotClient, cursor: string | null, signal?: AbortSignal) =>
  read<CustomerPage>(client, `/api/crm/customers?limit=${PAGE}${cursor ? `&cursor=${enc(cursor)}` : ""}`, signal);

export const readCustomer = (client: FtbotClient, id: string, signal?: AbortSignal) =>
  read<CustomerDetail>(client, `/api/crm/customers/${enc(id)}`, signal, false);

/** The inquiries counted since `from`, latest first; `complete` is false when there were more than this reads. */
export async function readInquiries(client: FtbotClient, from: number, signal?: AbortSignal) {
  const inquiries: BusinessRecord[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < RECORD_PAGES; page += 1) {
    const reply: { reports: BusinessRecord[]; nextCursor: string | null } = await read(
      client,
      `/api/crm/reports?kind=inquiry&limit=${RECORD_PAGE}${cursor ? `&cursor=${enc(cursor)}` : ""}`,
      signal,
    );
    inquiries.push(...reply.reports.filter((record) => record.at >= from && !record.excluded));
    const last = reply.reports.at(-1);
    cursor = reply.nextCursor;
    if (!cursor || !last || last.at < from) return { inquiries, complete: true };
  }
  return { inquiries, complete: false };
}
