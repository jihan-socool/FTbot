import type { BusinessFigures, BusinessMoney, BusinessRecord, Customer, CustomerStage } from "../ftbot/crm";

export function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export function moneyText(minor: number, currency: string, locale: string): string {
  const digits = currencyDigits(currency);
  const fraction = minor % 10 ** digits ? digits : 0;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: fraction,
    maximumFractionDigits: fraction,
  }).format(minor / 10 ** digits);
}

export const change = (now: number | null, before: number | null): number | null =>
  now === null || !before ? null : (now - before) / before;

export function changeText(value: number, locale: string): string {
  const text = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(Math.abs(value));
  return `${value < 0 ? "↘" : "↗"} ${text}`;
}

/** Null without inquiries, or when spend is in more than one currency and no single figure would be true. */
export function costPerInquiry({ inquiries, money }: Pick<BusinessFigures, "inquiries" | "money">): { amount: number; currency: string } | null {
  const spent = money.filter((one) => one.spend);
  return inquiries && spent.length === 1
    ? { amount: Math.round(spent[0]!.spend! / inquiries), currency: spent[0]!.currency }
    : null;
}

export function runningTotal(series: BusinessMoney["series"]): number[] {
  let total = 0;
  return series.map((day) => (total += day.ordered));
}

export function axisDates(series: BusinessMoney["series"], count = 4): string[] {
  if (series.length <= count) return series.map((day) => day.date);
  return Array.from({ length: count }, (_, index) => series[Math.round((index / (count - 1)) * (series.length - 1))]!.date);
}

export function linePath(values: readonly number[], width: number, height: number): string {
  if (values.length < 2) return "";
  const top = Math.max(...values) || 1;
  return values
    .map((value, index) => `${index ? "L" : "M"}${((index / (values.length - 1)) * width).toFixed(1)} ${(height - (value / top) * height).toFixed(1)}`)
    .join(" ");
}

export type InquirySource = { app: string; count: number };

/** Inquiries by the app they came in through, most first; those that name none are last, under an empty name. */
export function inquirySources(inquiries: readonly Pick<BusinessRecord, "app">[]): InquirySource[] {
  const counts = new Map<string, number>();
  for (const { app } of inquiries) counts.set(app.trim(), (counts.get(app.trim()) ?? 0) + 1);
  return [...counts]
    .map(([app, count]) => ({ app, count }))
    .sort((a, b) => Number(!a.app) - Number(!b.app) || b.count - a.count || a.app.localeCompare(b.app));
}

export const OPEN_STAGES = ["to-reply", "to-quote", "to-sample"] as const satisfies readonly CustomerStage[];
export type OpenStage = (typeof OPEN_STAGES)[number];

export const waitingCustomers = (customers: readonly Customer[], stage: OpenStage) =>
  customers.filter((customer) => customer.stage === stage);

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = Array.from(words[0] ?? "")[0] ?? "";
  const second = words.length > 1 && /^[\p{Script=Latin}\d]/u.test(first) ? (Array.from(words.at(-1)!)[0] ?? "") : "";
  return `${first}${second}`.toLocaleUpperCase();
}
