export const REPORT_PERIODS = ["month", "week", "quarter"] as const;
export type ReportPeriod = (typeof REPORT_PERIODS)[number];

/** One period in one currency. A figure the source does not have is null, never zero. */
export type BusinessReport = {
  period: ReportPeriod;
  /** Null when there are inquiries and no money yet. */
  currency: string | null;
  /** Orders customers confirmed, paid or not. */
  revenue: number | null;
  /** Against the same days of the previous period, as a fraction. */
  revenueChange: number | null;
  received: number | null;
  inquiries: number | null;
  spend: number | null;
  /** Money was also spent in another currency, so this one alone gives no cost per inquiry. */
  spendElsewhere: boolean;
  series: ReadonlyArray<{ date: string; value: number }>;
};

export type CustomerSummary = {
  id: string;
  name: string;
  /** Where they came from or are reached; empty when nobody recorded it. */
  source: string;
  /** Null when nobody recorded a contact. */
  lastContactAt: string | null;
  status: string;
  note: string;
  contact?: readonly string[];
};

/** What a section can say about its data. `partial` names figures the source left out; `stale` a source not updated
 * lately. */
export type ReportSection<T> =
  | { state: "loading" }
  | { state: "unsupported" }
  | { state: "denied"; message: string; retry: () => void }
  | { state: "failed"; message: string; retry: () => void }
  | { state: "empty"; source: string; updatedAt: string }
  | { state: "ready"; data: T; source: string; updatedAt: string; stale: boolean; partial: boolean };

export function costPerInquiry({ spend, inquiries }: Pick<BusinessReport, "spend" | "inquiries">): number | null {
  return spend === null || !inquiries ? null : spend / inquiries;
}

export const availablePeriods = (reports: readonly BusinessReport[]): ReportPeriod[] =>
  REPORT_PERIODS.filter((period) => reports.some((report) => report.period === period));

export function seriesPath(values: readonly number[], width: number, height: number): string {
  if (values.length < 2) return "";
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const y = height - ((value - low) / span) * height;
      return `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}
