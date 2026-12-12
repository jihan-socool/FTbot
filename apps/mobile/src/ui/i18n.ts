// The app's words in the iPhone's language: Chinese when the phone is set to Chinese, English otherwise. The English
// text is the key, so a missing translation shows the English.
import { ZH } from "./zh.ts";

export const isChinese = (locale: string): boolean => /^zh(-|_|$)/i.test(locale);

function phoneLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return "en";
  }
}

const words: Record<string, string> | null = isChinese(phoneLocale()) ? ZH : null;

export function t(english: string, params?: Record<string, string | number>): string {
  const text = words?.[english] ?? english;
  return params ? text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole)) : text;
}
