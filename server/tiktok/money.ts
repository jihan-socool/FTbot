// Budgets as exact decimals in the advertiser's own currency. TikTok's published rules: a lifetime budget is at least the
// base daily minimum (20) x the currency's verification ratio x the scheduled days, and a daily budget stays under
// 10,000,000 x the ratio.
import type { TikTokAmountProblem, TikTokMoney } from "../../shared/tiktok.ts";

const BASE_DAILY_MINIMUM = 20;
const BASE_DAILY_LIMIT = 10_000_000;

/** TikTok's "Budget verification ratio and precision of each currency": code -> [ratio, decimal places]. */
const CURRENCIES: Readonly<Record<string, readonly [ratio: number, places: number]>> = {
  AED: [1, 2], ARS: [100, 2], AUD: [1, 2], BDT: [20, 2], BHD: [1, 3], BOB: [1, 2], BRL: [1, 2], BYN: [1, 2],
  CAD: [1, 2], CHF: [1, 2], CLP: [1000, 0], CNY: [10, 2], COP: [1000, 2], CRC: [50, 2], CZK: [10, 2], DKK: [10, 2],
  DZD: [25, 2], EGP: [10, 2], EUR: [1, 2], GBP: [1, 2], GTQ: [1, 2], HKD: [10, 2], HNL: [10, 2], HUF: [340, 0],
  IDR: [10000, 0], ILS: [1, 2], INR: [100, 2], IQD: [200, 3], ISK: [100, 0], JOD: [1, 3], JPY: [100, 0], KES: [25, 2],
  KHR: [1000, 0], KRW: [1000, 0], KWD: [1, 3], KZT: [50, 2], LBP: [20000, 2], LKR: [50, 2], MAD: [10, 2], MOP: [10, 2],
  MXN: [10, 2], MYR: [1, 2], NGN: [50, 2], NIO: [10, 2], NOK: [10, 2], NZD: [1, 2], OMR: [1, 3], PEN: [1, 2],
  PHP: [50, 2], PKR: [50, 2], PLN: [4, 2], PYG: [1000, 0], QAR: [1, 2], RON: [1, 2], RSD: [20, 2], RUB: [100, 2],
  SAR: [1, 2], SEK: [10, 2], SGD: [1, 2], THB: [10, 2], TRY: [10, 2], TWD: [15, 2], UAH: [10, 2], USD: [1, 2],
  UYU: [5, 2], VEF: [100000, 2], VND: [10000, 0], ZAR: [10, 2],
};

export const currencySupported = (currency: string): boolean => Object.hasOwn(CURRENCIES, currency);
export const currencyPlaces = (currency: string): number => CURRENCIES[currency]?.[1] ?? 0;

/** Whole smallest units, so sums and comparisons never round. */
export function minorUnits(money: TikTokMoney): bigint {
  const places = currencyPlaces(money.currency);
  const [whole = "0", fraction = ""] = money.amount.split(".");
  return BigInt(whole) * 10n ** BigInt(places) + BigInt(fraction.padEnd(places, "0") || "0");
}

/** Whether a total and the money held for other videos exceed what the ad account has left. A balance of null or zero is
 * what an account on credit reports: nothing is compared then, and TikTok enforces its own limit. */
export function overBalance(balance: string | null, total: TikTokMoney, heldElsewhere: bigint): boolean {
  if (balance === null || Number(balance) === 0) return false;
  const [whole = "0", fraction = ""] = balance.split(".");
  const left = minorUnits({ currency: total.currency, amount: `${whole}.${fraction.slice(0, currencyPlaces(total.currency))}` });
  return minorUnits(total) + heldElsewhere > left;
}

export const minimumTotal = (currency: string, runDays: number): string => String(BASE_DAILY_MINIMUM * (CURRENCIES[currency]?.[0] ?? 0) * runDays);

export type AmountCheck = { ok: true; money: TikTokMoney } | { ok: false; code: TikTokAmountProblem };

const AMOUNT = /^(?:([A-Z]{3})\s*|\$\s*)?(\d{1,3}(?:,\d{3})+|\d{1,15})(?:\.(\d+))?(?:\s*([A-Z]{3}))?$/i;

/** A typed line that is only an amount, whatever it is for; null for anything else. */
export function amountText(text: string): string | null {
  const trimmed = text.trim();
  return AMOUNT.test(trimmed) ? trimmed : null;
}

/** Reads what the person typed, and never rounds it: an amount TikTok cannot take exactly is refused. */
export function readAmount(text: string, currency: string, runDays: number): AmountCheck {
  if (!currencySupported(currency)) return { ok: false, code: "currency" };
  const match = AMOUNT.exec(text.trim());
  if (!match) return { ok: false, code: "invalid" };
  const named = (match[1] ?? match[4])?.toUpperCase();
  if ((named && named !== currency) || (text.includes("$") && currency !== "USD")) return { ok: false, code: "currency" };
  const whole = match[2]!.replaceAll(",", "").replace(/^0+(?=\d)/, "");
  const fraction = (match[3] ?? "").replace(/0+$/, "");
  if (fraction.length > currencyPlaces(currency)) return { ok: false, code: "precision" };
  const money = { currency, amount: fraction ? `${whole}.${fraction.padEnd(Math.min(2, currencyPlaces(currency)), "0")}` : whole };
  const minor = minorUnits(money);
  if (minor < minorUnits({ currency, amount: minimumTotal(currency, runDays) })) return { ok: false, code: "below-minimum" };
  if (minor >= minorUnits({ currency, amount: String(BASE_DAILY_LIMIT * CURRENCIES[currency]![0]) }) * BigInt(runDays)) return { ok: false, code: "above-maximum" };
  return { ok: true, money };
}

/** `spend / results` to the currency's precision, or null when either side is missing or there are no results. */
export function costPer(spend: string | null, results: number | null, currency: string): string | null {
  if (spend === null || !results) return null;
  const value = Number(spend) / results;
  return Number.isFinite(value) ? value.toFixed(Math.max(2, currencyPlaces(currency))) : null;
}
