// One FTbot computer, as the app talks to it: an encrypted session kept open by the core's Connection, JSON requests
// over it, the event stream that resumes after a drop, and pairing. The socket is passed in, so tests can use Node's.
import { fromB64u, b64u } from "./core/bytes";
import { Connection, type ConnectionStatus } from "./core/connection";
import { dialRoute, isRelayRoute, type PairedComputer } from "./core/dial-route";
import type { SocketFactory } from "./core/dial";
import { followEvents, type FollowedEvents } from "./core/follow";
import { openEvents, request, type EventStream, type HttpRequest } from "./core/http";
import { parsePairingLink, phoneRoutes } from "./core/pairing";
import type { Pairing } from "./pairing-store";
import { t } from "@lingui/core/macro";
import { computerText } from "./computer-text";

/** Names this app to the computer, at most 40 characters (noise.ts MAX_APP_CHARS). */
export const APP_ID = "ios/ftbot-0.1.0";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const needsNewerComputer = () => t`This needs a newer FTbot on the computer. Update FTbot there, then try again.`;
const browserControlOff = () => t`Browser control is off for this iPhone. On the computer, open Settings → Phone & devices and turn on "Allow browser control" for it.`;
const customerAccessOff = () => t`Customers and business are hidden from this iPhone. On the computer, open Settings → Phone & devices and turn on "Show customers and business" for it.`;
const computerAccessOff = () => t`Computer access is off for this iPhone. On the computer, open Settings → Phone & devices and turn it on for it.`;

export function errorText(status: number, body: string): string {
  let text: string | null = null;
  try {
    const parsed = JSON.parse(body) as { error?: unknown; message?: unknown };
    text = typeof parsed.error === "string" ? parsed.error : typeof parsed.message === "string" ? parsed.message : null;
  } catch {}
  if (status === 404 && text?.startsWith("no route:")) return needsNewerComputer();
  if (status === 403 && text?.startsWith("browser control is off")) return browserControlOff();
  if (status === 403 && text?.startsWith("computer access is off")) return computerAccessOff();
  if (status === 403 && text?.startsWith("customer access is off")) return customerAccessOff();
  return computerText(text || body.trim().slice(0, 200)) || t`The computer answered ${status}.`;
}

export class FtbotClient {
  readonly pairing: Pairing;
  readonly connection: Connection;

  constructor(pairing: Pairing, socket: SocketFactory, onStatus?: (status: ConnectionStatus) => void) {
    this.pairing = pairing;
    const computer: PairedComputer = {
      transportKey: fromB64u(pairing.transportKey)!,
      hostId: pairing.hostId ? fromB64u(pairing.hostId) : null,
      token: pairing.token,
    };
    this.connection = new Connection({
      routes: pairing.routes,
      dial: (route) => dialRoute(route, computer, socket, APP_ID),
      isRelay: isRelayRoute,
      ...(onStatus ? { onStatus } : {}),
    });
  }

  start(): void {
    this.connection.start();
  }

  stop(): void {
    this.connection.stop();
  }

  /** Once `signal` aborts, the request is not sent, or its stream is reset if it was. */
  async api<T>(method: HttpRequest["method"], path: string, json?: unknown, signal?: AbortSignal): Promise<T> {
    const session = await untilAborted(this.connection.session(), signal);
    const response = await request(session, { method, path, token: this.pairing.token, ...(json === undefined ? {} : { json }) }, signal);
    const text = response.text();
    if (response.status >= 400) throw new ApiError(response.status, errorText(response.status, text));
    return (text ? JSON.parse(text) : undefined) as T;
  }

  async bytes(path: string, json?: unknown): Promise<{ bytes: Uint8Array; mime: string }> {
    const session = await this.connection.session();
    const response = await request(session, { method: json === undefined ? "GET" : "POST", path, token: this.pairing.token, ...(json === undefined ? {} : { json }) });
    if (response.status >= 400) throw new ApiError(response.status, errorText(response.status, response.text()));
    return { bytes: response.body, mime: response.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream" };
  }

  async upload<T>(path: string, body: Uint8Array, contentType: string, signal?: AbortSignal): Promise<T> {
    const session = await untilAborted(this.connection.session(), signal);
    const response = await request(session, { method: "POST", path, token: this.pairing.token, body, contentType }, signal);
    const text = response.text();
    if (response.status >= 400) throw new ApiError(response.status, errorText(response.status, text));
    return JSON.parse(text) as T;
  }

  /** One event stream that ends when the computer or the phone closes it, without resuming. */
  async stream(path: string): Promise<EventStream> {
    const opened = await openEvents(await this.connection.session(), path, { token: this.pairing.token });
    if (opened.status >= 400) throw new ApiError(opened.status, errorText(opened.status, opened.refusal ?? ""));
    return opened;
  }

  /** The computer's events, `?screens=off` since the phone draws no live screens yet. */
  events(lastEventId: string | null = null): FollowedEvents {
    return followEvents({
      lastEventId,
      open: async (last) => openEvents(await this.connection.session(), "/api/events?screens=off", { token: this.pairing.token, lastEventId: last }),
    });
  }
}

export type PairOutcome =
  | { outcome: "ok"; pairing: Pairing }
  | { outcome: "update" | "no_e2e" | "reject" | "failed"; message: string };

interface PairReply {
  token: string;
  serverName?: string;
}

/** Pairs with the link from the computer's QR code: dials with its one-time pairing token, asks for a device token, and
 * keeps the key the QR pinned. */
export async function pairWithLink(link: string, deviceName: string, socket: SocketFactory): Promise<PairOutcome> {
  const parsed = parsePairingLink(link.trim());
  if (parsed.outcome === "update") return { outcome: "update", message: t`This computer runs a newer FTbot. Update the app on this iPhone.` };
  if (parsed.outcome === "no_e2e") return { outcome: "no_e2e", message: t`This computer has no encrypted connection yet. Update FTbot on the computer.` };
  if (parsed.outcome === "reject") return { outcome: "reject", message: t`That is not an FTbot pairing code.` };
  const invite = parsed.invite;
  const routes = phoneRoutes(invite);
  if (!routes.length) return { outcome: "reject", message: t`The pairing code names no way to reach the computer.` };
  const hostId = invite.descriptor.h ?? null;
  const pending: Pairing = {
    name: invite.name ?? "FTbot",
    transportKey: b64u(invite.transportKey),
    hostId,
    token: invite.token,
    routes,
    pairedAt: Date.now(),
  };
  const client = new FtbotClient(pending, socket);
  client.start();
  try {
    const reply = await withTimeout(
      client.api<PairReply>("POST", "/api/pair", { credential: invite.token, deviceName, pairRequestId: b64u(crypto.getRandomValues(new Uint8Array(12))) }),
      45_000,
    );
    if (!reply?.token) return { outcome: "failed", message: t`The computer did not give this iPhone a token.` };
    return { outcome: "ok", pairing: { ...pending, name: reply.serverName || pending.name, token: reply.token } };
  } catch (error) {
    if (error instanceof ApiError) return { outcome: "failed", message: error.message };
    const reason = error instanceof Error ? error.message : String(error);
    if (/refused|4001/.test(reason)) return { outcome: "failed", message: t`The computer refused this code. It may have expired: show a new one and scan again.` };
    if (/untrusted/.test(reason)) return { outcome: "failed", message: t`The computer's key does not match the QR code.` };
    return { outcome: "failed", message: t`Could not reach the computer (${reason}). Check that it is on and, for Wi-Fi, that this iPhone is on the same network.` };
  } finally {
    client.stop();
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    promise.then((value) => { clearTimeout(timer); resolve(value); }, (error: unknown) => { clearTimeout(timer); reject(error); });
  });
}

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error("Request canceled"));
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new Error("Request canceled"));
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
