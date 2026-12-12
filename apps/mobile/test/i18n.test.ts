import { describe, expect, it } from "vitest";

import { isChinese, t } from "../src/ui/i18n.ts";
import { ZH } from "../src/ui/zh.ts";

describe("the app's words", () => {
  it("uses Chinese for any Chinese iPhone language", () => {
    for (const locale of ["zh", "zh-CN", "zh-Hans-CN", "zh-Hant-TW", "zh_CN"]) expect(isChinese(locale)).toBe(true);
    for (const locale of ["en-CN", "en-US", "ja-JP"]) expect(isChinese(locale)).toBe(false);
  });

  it("fills in the named values", () => {
    expect(t("Needs you · {n}", { n: 2 })).toBe("Needs you · 2");
  });

  it("keeps every named value in each translation", () => {
    for (const [english, chinese] of Object.entries(ZH)) {
      const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
      expect(names(chinese), english).toEqual(names(english));
    }
  });
});
