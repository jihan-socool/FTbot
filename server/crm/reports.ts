// The inquiries, orders and spend bots submit, in crm.db beside the customers, and the figures the Business board draws.
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import {
  CRM_PERIODS, CRM_REPORT_LIMITS, type CrmBusiness, type CrmMoney, type CrmPeriod, type CrmPeriodFigures, type CrmReport, type CrmReportKind,
  type CrmReportList, type CrmReportStage,
} from "../../shared/crm-reports.ts";

export const REPORTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS crm_reports (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('inquiry', 'order', 'spend')),
  stage TEXT NOT NULL,
  customer_id TEXT REFERENCES crm_customers(id) ON DELETE SET NULL,
  customer_name TEXT,
  what TEXT NOT NULL,
  said TEXT NOT NULL DEFAULT '',
  quantity TEXT NOT NULL DEFAULT '',
  amount INTEGER CHECK(amount >= 0),
  currency TEXT,
  at INTEGER NOT NULL,
  app TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  ref TEXT NOT NULL,
  inquiry_id TEXT REFERENCES crm_reports(id) ON DELETE SET NULL,
  stage_before_order TEXT,
  bot_id TEXT NOT NULL,
  bot_name TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  excluded_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (kind, source, ref)
);
CREATE INDEX IF NOT EXISTS crm_reports_at ON crm_reports(at DESC);
CREATE INDEX IF NOT EXISTS crm_reports_customer ON crm_reports(customer_id, at);
CREATE INDEX IF NOT EXISTS crm_reports_inquiry ON crm_reports(inquiry_id);
`;

const DAY_MS = 86_400_000;
/** Two submissions this close, about the same customer and the same money, are taken for one until the bot says otherwise. */
const SAME_ORDER_MS = 7 * DAY_MS;
const SAME_INQUIRY_MS = 30 * DAY_MS;

export interface ReportFields {
  stage: CrmReportStage;
  customerId: string | null;
  what: string;
  said: string;
  quantity: string;
  amount: number | null;
  currency: string | null;
  at: number;
  inquiryId: string | null;
}

export interface NewReport extends ReportFields {
  kind: CrmReportKind;
  app: string;
  ref: string;
  bot: { id: string; name: string };
  threadId: string;
}

type Row = Record<string, unknown>;
const COLUMNS = {
  stage: "stage", customerId: "customer_id", what: "what", said: "said", quantity: "quantity", amount: "amount", currency: "currency",
  at: "at", inquiryId: "inquiry_id",
} as const satisfies Record<keyof ReportFields, string>;
const FIELDS = Object.keys(COLUMNS) as (keyof ReportFields)[];

const reportFrom = (row: Row): CrmReport => ({
  id: String(row.id),
  kind: row.kind as CrmReportKind,
  stage: row.stage as CrmReportStage,
  customer: row.customer_name === null ? null : { id: row.customer_id === null ? null : String(row.customer_id), name: String(row.current_name ?? row.customer_name) },
  what: String(row.what),
  said: String(row.said),
  quantity: String(row.quantity),
  amount: row.amount === null ? null : Number(row.amount),
  currency: row.currency === null ? null : String(row.currency),
  at: Number(row.at),
  app: String(row.app),
  ref: String(row.ref),
  inquiryId: row.inquiry_id === null ? null : String(row.inquiry_id),
  bot: { id: String(row.bot_id), name: String(row.bot_name) },
  threadId: String(row.thread_id),
  excluded: row.excluded_at !== null,
  createdAt: Number(row.created_at),
  updatedAt: Number(row.updated_at),
});

export interface PeriodRange { from: number; previousFrom: number; previousTo: number }

/** Each period on this server's clock, with the same stretch of the period before it. */
export function periodRange(period: CrmPeriod, now: number): PeriodRange {
  const day = new Date(now);
  const [year, month, date] = [day.getFullYear(), day.getMonth(), day.getDate()];
  if (period === "week") {
    const from = new Date(year, month, date - 6).getTime();
    return { from, previousFrom: new Date(year, month, date - 13).getTime(), previousTo: Math.min(from, now - 7 * DAY_MS) };
  }
  const first = period === "month" ? month : month - (month % 3);
  const from = new Date(year, first, 1).getTime();
  const previousFrom = new Date(year, first - (period === "month" ? 1 : 3), 1).getTime();
  return { from, previousFrom, previousTo: Math.min(from, previousFrom + (now - from)) };
}

const pad = (value: number) => String(value).padStart(2, "0");
const dayKey = (at: number) => {
  const day = new Date(at);
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
};

function daysFrom(from: number, now: number): string[] {
  const start = new Date(from);
  const days: string[] = [];
  for (let step = 0; ; step += 1) {
    const at = new Date(start.getFullYear(), start.getMonth(), start.getDate() + step).getTime();
    if (at > now) return days;
    days.push(dayKey(at));
  }
}

/** An app's own ids are only unique inside it, so a reference is known by its app too, however the bot capitalised it. */
const sourceOf = (app: string) => app.trim().toLowerCase();

const sum = (rows: ReadonlyArray<{ amount: number }>) => rows.reduce((total, row) => total + row.amount, 0);

export type CrmReports = ReturnType<typeof openCrmReports>;

/** `change` runs a write in its own transaction and tells of it; `now` is the store's clock. */
export function openCrmReports(db: DatabaseSync, now: () => number, change: <T>(work: () => T) => T) {
  const SELECT = "SELECT r.*, c.name AS current_name FROM crm_reports r LEFT JOIN crm_customers c ON c.id = r.customer_id";
  const report = (id: string): CrmReport | null => {
    const row = db.prepare(`${SELECT} WHERE r.id = ?`).get(id) as Row | undefined;
    return row ? reportFrom(row) : null;
  };

  /** What a customer's order or question says about the customer: spoken with at `at`, and a buyer once they ordered. */
  const noteCustomer = (saved: CrmReport) => {
    const id = saved.customer?.id;
    if (!id) return;
    db.prepare("UPDATE crm_customers SET last_contact_at = MAX(COALESCE(last_contact_at, 0), ?), updated_at = ? WHERE id = ?").run(saved.at, now(), id);
    if (saved.kind !== "order" || saved.stage !== "confirmed") return;
    db.prepare("UPDATE crm_customers SET status = 'customer' WHERE id = ? AND status = 'lead'").run(id);
  };

  /** The inquiry a confirmed order answers. Leaving the order out of the figures doesn't change that. */
  const answeredBy = (order: CrmReport | null) => (order?.kind === "order" && order.stage === "confirmed" ? order.inquiryId : null);

  /** Marks an inquiry ordered while a confirmed order of the same customer answers it. `stage_before_order` holds the
   * stage this replaced, and is null whenever 'ordered' was someone's own word. */
  const followOrder = (before: CrmReport | null, saved: CrmReport) => {
    const [left, taken] = [answeredBy(before), answeredBy(saved)];
    if (left === taken) return;
    if (left) {
      db.prepare(`UPDATE crm_reports SET stage = stage_before_order, stage_before_order = NULL, updated_at = ?
        WHERE id = ? AND stage = 'ordered' AND stage_before_order IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM crm_reports o WHERE o.inquiry_id = crm_reports.id AND o.kind = 'order' AND o.stage = 'confirmed')`).run(now(), left);
    }
    if (taken) {
      db.prepare(`UPDATE crm_reports SET stage_before_order = stage, stage = 'ordered', updated_at = ?
        WHERE id = ? AND kind = 'inquiry' AND stage <> 'ordered' AND customer_id = ?`).run(now(), taken, saved.customer?.id ?? null);
    }
  };

  const openInquiries = (customerId: string) =>
    (db.prepare(`${SELECT} WHERE r.kind = 'inquiry' AND r.customer_id = ? AND r.stage IN ('open', 'quoted') ORDER BY r.at DESC`).all(customerId) as Row[]).map(reportFrom);

  return {
    report,
    openInquiries,

    /** The ones with this reference: in one app when it is named, else in any. */
    byRef(kind: CrmReportKind, ref: string, app: string | undefined): CrmReport[] {
      const rows = app === undefined
        ? db.prepare(`${SELECT} WHERE r.kind = ? AND r.ref = ?`).all(kind, ref)
        : db.prepare(`${SELECT} WHERE r.kind = ? AND r.source = ? AND r.ref = ?`).all(kind, sourceOf(app), ref);
      return (rows as Row[]).map(reportFrom);
    },

    /** One already submitted that looks like the same thing under another reference. */
    lookalike(next: Pick<NewReport, "kind" | "customerId" | "amount" | "currency" | "at" | "what">): CrmReport | null {
      if (next.kind === "inquiry") return openInquiries(next.customerId!).find((one) => Math.abs(one.at - next.at) <= SAME_INQUIRY_MS) ?? null;
      const rows = db.prepare(`${SELECT} WHERE r.kind = ? AND r.customer_id IS ? AND r.amount = ? AND r.currency = ? AND r.stage <> 'cancelled' AND r.at BETWEEN ? AND ?`)
        .all(next.kind, next.customerId, next.amount, next.currency, next.at - SAME_ORDER_MS, next.at + SAME_ORDER_MS) as Row[];
      const like = rows.map(reportFrom);
      return (next.kind === "order" ? like[0] : like.find((one) => one.what.toLowerCase() === next.what.toLowerCase())) ?? null;
    },

    /** `customerId` may make the customer: it runs in the same transaction as the row that names it. */
    add(next: Omit<NewReport, "customerId">, customerId: () => string | null): CrmReport {
      const id = randomUUID();
      return change(() => {
        const at = now();
        const fields: ReportFields = { ...next, customerId: customerId() };
        const name = fields.customerId === null ? null : (db.prepare("SELECT name FROM crm_customers WHERE id = ?").get(fields.customerId) as { name: string }).name;
        db.prepare(`INSERT INTO crm_reports (id, kind, app, source, ref, customer_name, bot_id, bot_name, thread_id, created_at, updated_at, ${FIELDS.map((field) => COLUMNS[field]).join(", ")})
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${FIELDS.map(() => "?").join(", ")})`)
          .run(id, next.kind, next.app, sourceOf(next.app), next.ref, name, next.bot.id, next.bot.name, next.threadId, at, at, ...FIELDS.map((field) => fields[field]));
        const saved = report(id)!;
        noteCustomer(saved);
        followOrder(null, saved);
        return saved;
      });
    },

    update(id: string, patch: Partial<Omit<ReportFields, "customerId">>): CrmReport | null {
      const before = report(id);
      if (!before) return null;
      return change(() => {
        const fields = FIELDS.filter((field) => field !== "customerId" && patch[field] !== undefined) as (keyof typeof patch)[];
        db.prepare(`UPDATE crm_reports SET ${[...fields.map((field) => `${COLUMNS[field]} = ?`), "updated_at = ?"].join(", ")} WHERE id = ?`)
          .run(...fields.map((field) => patch[field]!), now(), id);
        const saved = report(id)!;
        if (saved.stage !== before.stage) db.prepare("UPDATE crm_reports SET stage_before_order = NULL WHERE id = ?").run(id);
        noteCustomer(saved);
        followOrder(before, saved);
        return saved;
      });
    },

    setExcluded(id: string, excluded: boolean): CrmReport | null {
      if (!report(id)) return null;
      return change(() => {
        db.prepare("UPDATE crm_reports SET excluded_at = ?, updated_at = ? WHERE id = ?").run(excluded ? now() : null, now(), id);
        return report(id)!;
      });
    },

    ofCustomer(customerId: string): CrmReport[] {
      return (db.prepare(`${SELECT} WHERE r.customer_id = ? ORDER BY r.at DESC LIMIT 200`).all(customerId) as Row[]).map(reportFrom);
    },

    list(query: { kind?: CrmReportKind; limit?: number; after?: { at: number; id: string } } = {}): CrmReportList {
      const where: string[] = [];
      const values: (string | number)[] = [];
      if (query.kind) {
        where.push("r.kind = ?");
        values.push(query.kind);
      }
      if (query.after) {
        where.push("(r.at < ? OR (r.at = ? AND r.id < ?))");
        values.push(query.after.at, query.after.at, query.after.id);
      }
      const limit = Math.max(1, Math.min(query.limit ?? CRM_REPORT_LIMITS.page, CRM_REPORT_LIMITS.page));
      const rows = db.prepare(`${SELECT}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY r.at DESC, r.id DESC LIMIT ?`).all(...values, limit + 1) as Row[];
      const reports = rows.slice(0, limit).map(reportFrom);
      const last = reports.at(-1);
      return { reports, nextCursor: rows.length > limit && last ? `${last.at}.${last.id}` : null };
    },

    business(): CrmBusiness {
      const at = now();
      const ranges = CRM_PERIODS.map((period) => ({ period, ...periodRange(period, at) }));
      const since = Math.min(...ranges.map((range) => range.previousFrom));
      const counted = "excluded_at IS NULL AND stage <> 'cancelled'";
      const ever = new Set((db.prepare(`SELECT DISTINCT kind FROM crm_reports WHERE ${counted}`).all() as Array<{ kind: string }>).map((row) => row.kind));
      const rows = db.prepare(`SELECT kind, amount, currency, at, bot_id AS botId, bot_name AS botName FROM crm_reports WHERE ${counted} AND at >= ? AND at <= ?`)
        .all(since, at) as Array<{ kind: CrmReportKind; amount: number; currency: string; at: number; botId: string; botName: string }>;
      const payments = db.prepare("SELECT amount, currency, paid_at AS at FROM crm_payments WHERE paid_at >= ? AND paid_at <= ?").all(since, at) as Array<{ amount: number; currency: string; at: number }>;
      const everPaid = db.prepare("SELECT 1 FROM crm_payments WHERE paid_at IS NOT NULL LIMIT 1").get() !== undefined;
      const orders = rows.filter((row) => row.kind === "order");
      const spend = rows.filter((row) => row.kind === "spend");
      const inquiries = rows.filter((row) => row.kind === "inquiry");
      const orderCount = (currency: string) => orders.filter((row) => row.currency === currency).length;
      const currencies = [...new Set([...orders, ...payments, ...spend].map((row) => row.currency))].sort((a, b) => orderCount(b) - orderCount(a) || a.localeCompare(b));

      const figures = ({ period, from, previousFrom, previousTo }: (typeof ranges)[number]): CrmPeriodFigures => {
        const current = <T extends { at: number }>(all: readonly T[]) => all.filter((row) => row.at >= from);
        const previous = <T extends { at: number }>(all: readonly T[]) => all.filter((row) => row.at >= previousFrom && row.at < previousTo);
        const days = daysFrom(from, at);
        const money = currencies.map((currency): CrmMoney => {
          const own = <T extends { currency: string }>(all: readonly T[]) => all.filter((row) => row.currency === currency);
          const placed = own(current(orders));
          const byDay = new Map<string, number>();
          for (const row of placed) byDay.set(dayKey(row.at), (byDay.get(dayKey(row.at)) ?? 0) + row.amount);
          return {
            currency,
            ordered: ever.has("order") ? sum(placed) : null,
            orders: placed.length,
            previousOrdered: ever.has("order") ? sum(own(previous(orders))) : null,
            received: everPaid ? sum(own(current(payments))) : null,
            spend: ever.has("spend") ? sum(own(current(spend))) : null,
            series: ever.has("order") ? days.map((date) => ({ date, ordered: byDay.get(date) ?? 0 })) : [],
          };
        });
        const bots = new Map<string, CrmPeriodFigures["bots"][number]>();
        for (const row of current(rows)) {
          const bot = bots.get(row.botId) ?? { id: row.botId, name: row.botName, inquiries: 0, orders: 0, spends: 0, lastAt: 0 };
          if (row.kind === "inquiry") bot.inquiries += 1;
          if (row.kind === "order") bot.orders += 1;
          if (row.kind === "spend") bot.spends += 1;
          bot.lastAt = Math.max(bot.lastAt, row.at);
          bots.set(row.botId, bot);
        }
        return {
          period, from, money,
          inquiries: ever.has("inquiry") ? current(inquiries).length : null,
          previousInquiries: ever.has("inquiry") ? previous(inquiries).length : null,
          bots: [...bots.values()].sort((a, b) => b.orders - a.orders || b.inquiries - a.inquiries || b.lastAt - a.lastAt),
        };
      };
      const { updatedAt } = db.prepare("SELECT MAX(at) AS updatedAt FROM (SELECT MAX(updated_at) AS at FROM crm_reports UNION ALL SELECT MAX(paid_at) FROM crm_payments)").get() as { updatedAt: number | null };
      return { updatedAt, periods: ranges.map(figures) };
    },
  };
}
