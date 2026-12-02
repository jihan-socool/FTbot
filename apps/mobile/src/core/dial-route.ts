// Dials one route from phoneRoutes() with the pairing's keys: the relay with its hello, a direct route without.
import { admission, credentialHash, pskFor } from "./credentials.ts";
import { dial, type SocketFactory } from "./dial.ts";
import type { PhoneSession } from "./session.ts";

export interface PairedComputer {
  /** The computer's transport key, pinned when the QR code was scanned. */
  transportKey: Uint8Array;
  /** From the pairing descriptor's `h`; null when the computer named no relay. */
  hostId: Uint8Array | null;
  /** The device token (or the pairing token while pairing). */
  token: string;
}

/** relayRoutes() makes only `wss://` ones; tests use a loopback relay over `ws://`. Direct routes end in /v1/e2e. */
export const isRelayRoute = (route: string): boolean => /^wss?:\/\/[^/]+\/v1\/phone$/.test(route);

export function dialRoute(route: string, computer: PairedComputer, socket: SocketFactory, app: string): Promise<PhoneSession> {
  const relayed = isRelayRoute(route);
  if (relayed && !computer.hostId) return Promise.reject(new Error("this computer named no relay"));
  return dial({
    url: route,
    socket,
    remoteStatic: computer.transportKey,
    psk: pskFor(computer.token, computer.transportKey),
    app,
    ...(relayed ? { relay: { hostId: computer.hostId!, adm: admission(credentialHash(computer.token), computer.hostId!) } } : {}),
  });
}
