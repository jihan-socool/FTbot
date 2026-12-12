// The connection banner's words, apart from React Native so tests can read them.
import type { ConnectionStatus } from "../core/connection.ts";

/** What the connection is doing, in words; null while it is open. A countdown only while waiting; once the fast tries
 * are used up, that the computer can't be reached, which is not an error; and that the iPhone itself is offline when
 * iOS says so, since then no try can work. */
export function connectionLine(status: ConnectionStatus | null, now: number, online = true): { text: string; retry: boolean; tone: "info" | "warn" | "stop" } | null {
  if (!online && status?.kind !== "open" && status?.kind !== "stopped") {
    return { text: "This iPhone is offline. FTbot reconnects when it's back online.", retry: false, tone: "warn" };
  }
  if (!status) return { text: "Connecting…", retry: false, tone: "info" };
  switch (status.kind) {
    case "open":
      return null;
    case "connecting":
      return { text: status.route.includes("/v1/phone") ? "Connecting through the relay…" : "Connecting on this network…", retry: false, tone: "info" };
    case "waiting": {
      const seconds = Math.max(0, Math.ceil((status.retryAt - now) / 1000));
      if (status.offline) return { text: `Can't reach the computer right now. It may be asleep or on another network. Trying again in ${seconds}s.`, retry: true, tone: "warn" };
      return { text: seconds > 0 ? `Reconnecting in ${seconds}s…` : "Reconnecting…", retry: true, tone: "info" };
    }
    case "stopped":
      if (status.reason === "removed") return { text: "This iPhone was removed on the computer. Pair it again.", retry: false, tone: "stop" };
      if (status.reason === "refused") return { text: "The computer no longer accepts this iPhone. Pair it again.", retry: false, tone: "stop" };
      if (status.reason === "untrusted") return { text: "The computer's key does not match this pairing. Pair again from the computer.", retry: false, tone: "stop" };
      return { text: "Disconnected.", retry: false, tone: "warn" };
  }
}
