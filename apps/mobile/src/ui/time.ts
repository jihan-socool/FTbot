import { t } from "./i18n.ts";

/** A row's time: the clock for today, the weekday this week, else the date. */
export function rowTime(at: number | undefined, now = Date.now()): string {
  if (!at) return "";
  const date = new Date(at);
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (now - at < 6 * 86_400_000) return date.toLocaleDateString([], { weekday: "short" });
  return date.toLocaleDateString([], { month: "numeric", day: "numeric" });
}

const minutesOf = (value: string | undefined) => {
  const [h, m] = (value ?? "").split(":").map(Number);
  return value && Number.isFinite(h) && Number.isFinite(m) ? h! * 60 + m! : undefined;
};
/** The nearest of the desktop picker's slots: every `step` minutes from `min` to `max`. */
export const snapTime = (value: string, min?: string, max?: string, step?: number): string => {
  const from = minutesOf(min) ?? 0;
  const to = minutesOf(max) ?? 24 * 60 - 1;
  const every = Math.min(60, Math.max(1, Math.round(step ?? 15)));
  const last = from + Math.floor((to - from) / every) * every;
  const at = Math.min(last, Math.max(from, from + Math.round(((minutesOf(value) ?? from) - from) / every) * every));
  return `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
};

/** A chat's time line: the clock alone within a day, the day and the clock where a new day starts. */
export function dividerTime(at: number, day: boolean, now = Date.now()): string {
  const date = new Date(at);
  const clock = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (!day) return clock;
  const today = new Date(now);
  const yesterday = new Date(now - 86_400_000);
  const name = date.toDateString() === today.toDateString()
    ? t("Today")
    : date.toDateString() === yesterday.toDateString()
      ? t("Yesterday")
      : now - at < 6 * 86_400_000
        ? date.toLocaleDateString([], { weekday: "long" })
        : date.toLocaleDateString([], { month: "short", day: "numeric", ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
  return `${name} ${clock}`;
}
