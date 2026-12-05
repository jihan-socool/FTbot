// The connection banner's words, apart from React Native so tests can read them.
import type { ConnectionStatus } from "../core/connection.ts";

/** What the connection is doing, in words; null while it is open. Follows the core's guidance: a countdown only while
 * waiting, "Computer is off" (not an error) once the fast tries are used up. */
export function connectionLine(status: ConnectionStatus | null, now: number): { text: string; retry: boolean; tone: "info" | "warn" | "stop" } | null {
  if (!status) return { text: "Connecting…", retry: false, tone: "info" };
  switch (status.kind) {
    case "open":
      return null;
    case "connecting":
      return { text: status.route.includes("/v1/phone") ? "Connecting through the relay…" : "Connecting on this network…", retry: false, tone: "info" };
    case "waiting": {
      const seconds = Math.max(0, Math.ceil((status.retryAt - now) / 1000));
      if (status.offline) return { text: `Computer is off or unreachable. Trying again in ${seconds}s.`, retry: true, tone: "warn" };
      return { text: seconds > 0 ? `Reconnecting in ${seconds}s…` : "Reconnecting…", retry: true, tone: "info" };
    }
    case "stopped":
      if (status.reason === "removed") return { text: "This iPhone was removed on the computer. Pair it again.", retry: false, tone: "stop" };
      if (status.reason === "refused") return { text: "The computer no longer accepts this iPhone. Pair it again.", retry: false, tone: "stop" };
      if (status.reason === "untrusted") return { text: "The computer's key does not match this pairing. Pair again from the computer.", retry: false, tone: "stop" };
      return { text: "Disconnected.", retry: false, tone: "warn" };
  }
}
