import type { BusinessReport } from "../home/business-report";
import type { FtbotClient } from "./client";
import { currencyUnit } from "./customers";

/** The computer's `CrmBusiness` (shared/crm-reports.ts), in whole minor units of each currency. */
export interface FtbotBusiness {
  updatedAt: number | null;
  periods: Array<{
    period: BusinessReport["period"];
    inquiries: number | null;
    money: Array<{
      currency: string;
      ordered: number | null;
      previousOrdered: number | null;
      received: number | null;
      spend: number | null;
      series: Array<{ date: string; ordered: number }>;
    }>;
  }>;
}

export const readBusiness = (client: FtbotClient, signal?: AbortSignal) =>
  client.api<FtbotBusiness>("GET", "/api/crm/business", undefined, signal);

/** One report for each currency of each period; a period with inquiries and no money yet has one without a currency. */
export function businessReports({ periods }: FtbotBusiness): BusinessReport[] {
  return periods.flatMap(({ period, inquiries, money }): BusinessReport[] => {
    if (!money.length) return [{ period, currency: null, revenue: null, revenueChange: null, received: null, inquiries, spend: null, spendElsewhere: false, series: [] }];
    return money.map(({ currency, ordered, previousOrdered, received, spend, series }) => {
      const unit = currencyUnit(currency);
      const major = (minor: number | null) => (minor === null ? null : minor / unit);
      return {
        period,
        currency,
        revenue: major(ordered),
        revenueChange: ordered === null || !previousOrdered ? null : (ordered - previousOrdered) / previousOrdered,
        received: major(received),
        inquiries,
        spend: major(spend),
        spendElsewhere: money.some((other) => other.currency !== currency && Boolean(other.spend)),
        series: series.map((day) => ({ date: day.date, value: day.ordered / unit })),
      };
    });
  });
}
