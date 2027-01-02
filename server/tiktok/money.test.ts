import { describe, expect, it } from "vitest";
import { amountText, costPer, minimumTotal, minorUnits, readAmount } from "./money.ts";

describe("TikTok budgets", () => {
  it("reads an exact total in the advertiser's currency", () => {
    expect(readAmount("50", "USD", 2)).toEqual({ ok: true, money: { currency: "USD", amount: "50" } });
    expect(readAmount(" $1,250.50 ", "USD", 2)).toEqual({ ok: true, money: { currency: "USD", amount: "1250.50" } });
    expect(readAmount("USD 50.00", "USD", 2)).toEqual({ ok: true, money: { currency: "USD", amount: "50" } });
    expect(readAmount("1500000 vnd", "VND", 2)).toEqual({ ok: true, money: { currency: "VND", amount: "1500000" } });
  });

  it("holds the whole run to TikTok's daily minimum, scaled by the currency", () => {
    expect(minimumTotal("USD", 2)).toBe("40");
    expect(minimumTotal("JPY", 1)).toBe("2000");
    expect(readAmount("39.99", "USD", 2)).toEqual({ ok: false, code: "below-minimum" });
    expect(readAmount("40", "USD", 2)).toMatchObject({ ok: true });
    expect(readAmount("20000000", "USD", 2)).toEqual({ ok: false, code: "above-maximum" });
  });

  it("refuses what it would have to round, guess or convert", () => {
    expect(readAmount("50.255", "USD", 1)).toEqual({ ok: false, code: "precision" });
    expect(readAmount("2000.5", "JPY", 1)).toEqual({ ok: false, code: "precision" });
    expect(readAmount("50 EUR", "USD", 1)).toEqual({ ok: false, code: "currency" });
    expect(readAmount("$5000", "JPY", 1)).toEqual({ ok: false, code: "currency" });
    expect(readAmount("50", "XXX", 1)).toEqual({ ok: false, code: "currency" });
    for (const text of ["50,5", "1e3", "-50", "fifty", "50 a day", ""]) expect(readAmount(text, "USD", 1)).toEqual({ ok: false, code: "invalid" });
  });

  it("knows a bare amount from a sentence", () => {
    expect(amountText("50")).toBe("50");
    expect(amountText("USD 50")).toBe("USD 50");
    expect(amountText("spend 50 on it")).toBeNull();
  });

  it("adds in whole units and has no cost without results", () => {
    expect(minorUnits({ currency: "USD", amount: "0.10" }) + minorUnits({ currency: "USD", amount: "0.20" })).toBe(30n);
    expect(minorUnits({ currency: "KWD", amount: "1.5" })).toBe(1500n);
    expect(costPer("12.50", 500, "USD")).toBe("0.03");
    expect(costPer("12.50", 0, "USD")).toBeNull();
    expect(costPer(null, 10, "USD")).toBeNull();
  });
});
