// The connection banner's words, apart from React Native so tests can read them.
import type { ConnectionStatus } from "../core/connection.ts";
import { t } from "./i18n.ts";

/** What the connection is doing, in words; null while it is open. A countdown only while waiting; once the fast tries
 * are used up, that the computer can't be reached, which is not an error; and that the iPhone itself is offline when
 * iOS says so, since then no try can work. */
export function connectionLine(status: ConnectionStatus | null, now: number, online = true): { text: string; retry: boolean; tone: "info" | "warn" | "stop" } | null {
  if (!online && status?.kind !== "open" && status?.kind !== "stopped") {
    return { text: t("This iPhone is offline. FTbot reconnects when it's back online."), retry: false, tone: "warn" };
  }
  if (!status) return { text: t("Connecting…"), retry: false, tone: "info" };
  switch (status.kind) {
    case "open":
      return null;
    case "connecting":
      return { text: status.route.includes("/v1/phone") ? t("Connecting through the relay…") : t("Connecting on this network…"), retry: false, tone: "info" };
    case "waiting": {
      const seconds = Math.max(0, Math.ceil((status.retryAt - now) / 1000));
      if (status.offline) return { text: t("Can't reach the computer right now. It may be asleep or on another network. Trying again in {s}s.", { s: seconds }), retry: true, tone: "warn" };
      return { text: seconds > 0 ? t("Reconnecting in {s}s…", { s: seconds }) : t("Reconnecting…"), retry: true, tone: "info" };
    }
    case "stopped":
      if (status.reason === "removed") return { text: t("This iPhone was removed on the computer. Pair it again."), retry: false, tone: "stop" };
      if (status.reason === "refused") return { text: t("The computer no longer accepts this iPhone. Pair it again."), retry: false, tone: "stop" };
      if (status.reason === "untrusted") return { text: t("The computer's key does not match this pairing. Pair again from the computer."), retry: false, tone: "stop" };
      return { text: t("Disconnected."), retry: false, tone: "warn" };
  }
}

/** A drop shorter than this (a Wi-Fi to cellular handover, a relay hiccup) shows no banner, only the header dot. */
export const QUIET_DROP_MS = 4000;

export const quietDrop = (tone: "info" | "warn" | "stop", droppedAt: number | null, now: number): boolean =>
  tone === "info" && droppedAt !== null && now - droppedAt < QUIET_DROP_MS;

export type RouteKind = "relay" | "direct";

export const routeKind = (route: string): RouteKind => (route.endsWith("/v1/phone") ? "relay" : "direct");

export const routeHost = (route: string): string => route.replace(/^wss?:\/\//, "").replace(/\/v1\/(phone|e2e)$/, "");

/** How the open connection reaches the computer, in words, without the address. */
export function connectionSummary(status: ConnectionStatus | null): string {
  if (status?.kind === "open") return routeKind(status.route) === "relay" ? t("Connected through the relay") : t("Connected on this network");
  if (status?.kind === "connecting") return t("Connecting…");
  if (status?.kind === "waiting") return status.offline ? t("Can't reach the computer") : t("Reconnecting…");
  if (status?.kind === "stopped") return t("Not connected");
  return t("Connecting…");
}
