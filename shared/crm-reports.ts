// What bots submit from their own work with customers (inquiries, orders, spend), and the Business board's figures: the
// wire types of /api/crm/reports and /api/crm/business. A person reads them and may leave one out; nobody types one in.

export const CRM_REPORT_KINDS = ["inquiry", "order", "spend"] as const;
export type CrmReportKind = (typeof CRM_REPORT_KINDS)[number];

export const CRM_REPORT_STAGES = {
  inquiry: ["open", "quoted", "ordered", "lost"],
  order: ["confirmed", "cancelled"],
  spend: ["spent"],
} as const satisfies Record<CrmReportKind, readonly string[]>;
export type CrmReportStage = (typeof CRM_REPORT_STAGES)[CrmReportKind][number];

export const CRM_REPORT_LIMITS = { what: 300, said: 1000, quantity: 100, app: 80, ref: 200, page: 50 } as const;

export interface CrmReport {
  id: string;
  kind: CrmReportKind;
  stage: CrmReportStage;
  /** Null for spend. `id` is null once the customer is deleted. */
  customer: { id: string | null; name: string } | null;
  what: string;
  /** The customer's own words; empty for spend. */
  said: string;
  quantity: string;
  /** Whole minor units of `currency`; both null on an inquiry with no amount. */
  amount: number | null;
  currency: string | null;
  /** When the customer asked or confirmed, or the money was spent. */
  at: number;
  /** Where it happened: WhatsApp, TikTok, email. */
  app: string;
  /** The message, conversation or order it comes from, as that app names it. One per kind in each app. */
  ref: string;
  /** The inquiry an order came from. */
  inquiryId: string | null;
  bot: { id: string; name: string };
  /** The conversation the bot submitted it from. */
  threadId: string;
  /** A person left it out: no figure counts it. */
  excluded: boolean;
  createdAt: number;
  updatedAt: number;
}

/** GET /api/crm/reports, latest first. */
export interface CrmReportList {
  reports: CrmReport[];
  nextCursor: string | null;
}

export const CRM_PERIODS = ["month", "week", "quarter"] as const;
export type CrmPeriod = (typeof CRM_PERIODS)[number];

/** One currency's figures in one period, in whole minor units. Null means no bot ever submitted that kind of figure. */
export interface CrmMoney {
  currency: string;
  /** Confirmed orders, whether paid or not. */
  ordered: number | null;
  orders: number;
  /** The same days of the period before. */
  previousOrdered: number | null;
  /** Payments marked paid. */
  received: number | null;
  spend: number | null;
  /** `ordered` by day, this server's days, every day of the period up to today. */
  series: Array<{ date: string; ordered: number }>;
}

export interface CrmPeriodFigures {
  /** This calendar month, the last 7 days, or this calendar quarter, on this server's clock. */
  period: CrmPeriod;
  from: number;
  inquiries: number | null;
  previousInquiries: number | null;
  /** The currency with the most orders first. */
  money: CrmMoney[];
  bots: Array<{ id: string; name: string; inquiries: number; orders: number; spends: number; lastAt: number }>;
}

/** GET /api/crm/business. */
export interface CrmBusiness {
  /** The newest submission or payment change; null while there is none. */
  updatedAt: number | null;
  periods: CrmPeriodFigures[];
}
