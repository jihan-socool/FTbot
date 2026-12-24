import type { BusinessReport, CustomerSummary, ReportSection } from "./business-report";

/** Invented figures for looking at the dashboard's data states in a development build. */
export function businessFixture(kind: string): {
  customers: ReportSection<CustomerSummary[]>;
  reports: ReportSection<BusinessReport[]>;
} {
  const stale = kind === "stale";
  const partial = kind === "partial";
  const about = { source: "Development fixture", updatedAt: stale ? "2026-12-01T01:48:00.000Z" : new Date().toISOString(), stale, partial };
  const series = [31, 38, 36, 52, 61, 74, 73, 92, 104, 110, 126].map((value, index) => ({
    date: `2026-12-${String(1 + index * 2).padStart(2, "0")}`,
    value: value * 1000,
  }));
  return {
    customers: {
      state: "ready",
      ...about,
      data: [
        { id: "c1", name: "Sample customer A", source: "WhatsApp", lastContactAt: "2026-12-23T02:32:00.000Z", status: "Quote due", note: "500 embroidered caps: unit price and lead time?" },
        { id: "c2", name: "Sample customer B", source: "Email", lastContactAt: "2026-12-23T01:51:00.000Z", status: "Sample due", note: "Compare the wine and black samples first." },
      ],
    },
    reports: {
      state: "ready",
      ...about,
      data: [
        { period: "month", currency: "CNY", revenue: 126000, revenueChange: partial ? null : 0.186, received: 78000, inquiries: partial ? null : 42, spend: 9000, spendElsewhere: false, series },
        ...(partial
          ? []
          : [{ period: "week" as const, currency: "CNY", revenue: 38000, revenueChange: 0.083, received: 12000, inquiries: 0, spend: 2100, spendElsewhere: false, series: series.slice(-4) }]),
      ],
    },
  };
}
