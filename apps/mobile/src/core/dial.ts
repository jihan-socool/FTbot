// Dials one route and returns an open session. The socket is injected: the app passes its native WebSocket module
// (which never sends an Origin header; the computer refuses one), tests pass Node's built-in WebSocket.
// Direct routes (Wi-Fi, Tailscale) and the relay. Port of companion/src/e2e/phone.ts.
import { b64u } from "./bytes.ts";
import { HANDSHAKE_DEADLINE_MS, TRANSPORT_DIRECT, TRANSPORT_RELAY, type KeyPair, type TransportByte } from "./noise.ts";
import { PhoneSession, SEND_BUFFER_HIGH, SessionClosed, type RecordTransport } from "./session.ts";

export const DIRECT_PROTOCOL = "omb-e2e.v1";
export const RELAY_PROTOCOL = "omb-relay.v1";
/** The relay closes with this for a computer that is offline and for a phone it does not admit alike (wire spec). */
export const RELAY_NOT_FOUND = 4404;
/** The relay sent something other than its ready message before the session. */
export const RELAY_MALFORMED = 4400;
/** The relay meets the computer before the handshake starts, so its route gets this much more time. */
export const RELAY_EXTRA_MS = 10_000;
const DRAIN_POLL_MS = 5;

export interface SocketHandlers {
  open(): void;
  message(data: Uint8Array, binary: boolean): void;
  close(code: number): void;
}

export interface PhoneSocket extends RecordTransport {
  /** A text frame: only the relay hello, before the session. */
  sendText(text: string): void;
}

/** Opens a WebSocket with one subprotocol and reports its events. */
export type SocketFactory = (url: string, protocol: string, handlers: SocketHandlers) => PhoneSocket;

/** Codes a WebSocket client may send; any other closes without one. */
const sendable = (code: number) => code === 1000 || (code >= 3000 && code <= 4999);

interface WebSocketLike {
  binaryType: string;
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(data: Uint8Array | string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: (() => void) | null;
}

type WebSocketConstructor = new (url: string, protocols: string[]) => WebSocketLike;

/** A WHATWG WebSocket (Node's built-in one in tests) as a socket factory. */
export function webSocketFactory(Impl: WebSocketConstructor = globalThis.WebSocket as unknown as WebSocketConstructor): SocketFactory {
  return (url, protocol, handlers) => {
    const socket = new Impl(url, [protocol]);
    socket.binaryType = "arraybuffer";
    socket.onopen = () => handlers.open();
    socket.onmessage = (event) => {
      if (typeof event.data === "string") handlers.message(new TextEncoder().encode(event.data), false);
      else handlers.message(new Uint8Array(event.data as ArrayBuffer), true);
    };
    socket.onclose = (event) => handlers.close(event.code);
    socket.onerror = () => {};
    return {
      send: (message) => socket.send(message),
      sendText: (text) => socket.send(text),
      close: (code, reason) => (sendable(code) ? socket.close(code, reason) : socket.close()),
      get bufferedAmount() {
        return socket.bufferedAmount;
      },
      onceDrained(listener) {
        const check = () => {
          // A closing socket never drains. Answering in the same turn lets the queued writer re-enter here until the
          // stack overflows, and the close event needs a turn to arrive too.
          if (socket.readyState !== 1) setTimeout(listener, DRAIN_POLL_MS);
          else if (socket.bufferedAmount <= SEND_BUFFER_HIGH / 4) listener();
          else setTimeout(check, DRAIN_POLL_MS);
        };
        check();
      },
    };
  };
}

export interface DialOptions {
  /** `ws://host:port/v1/e2e`. */
  url: string;
  socket: SocketFactory;
  remoteStatic: Uint8Array;
  psk: Uint8Array;
  app: string;
  timeoutMs?: number;
  pingIntervalMs?: number;
  pingTimeoutMs?: number;
  /** Test-only. */
  ephemeral?: KeyPair;
  /** Test-only: the relay prologue byte, for the interop server's relay paths without a relay in between. */
  transportByte?: TransportByte;
  /** Through the relay (`wss://host/v1/phone`): the computer's host id and this phone's admission value, sent before
   * the handshake. */
  relay?: { hostId: Uint8Array; adm: Uint8Array };
}

const isRelayReady = (data: Uint8Array, binary: boolean): boolean => {
  if (binary) return false;
  try {
    return (JSON.parse(new TextDecoder().decode(data)) as { t?: unknown }).t === "ready";
  } catch {
    return false;
  }
};

/** Rejects with SessionClosed (the close code: 4001 means this phone is not paired, or was removed; 4404 from the relay
 * means the computer is offline or does not know this phone) or a NoiseError (a hard stop: the computer could not be
 * verified). */
export function dial(options: DialOptions): Promise<PhoneSession> {
  const relay = options.relay;
  return new Promise((resolve, reject) => {
    let session: PhoneSession | null = null;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    const start = () => {
      try {
        session = new PhoneSession({
          transport,
          transportByte: relay ? TRANSPORT_RELAY : options.transportByte ?? TRANSPORT_DIRECT,
          remoteStatic: options.remoteStatic,
          psk: options.psk,
          app: options.app,
          ...(options.pingIntervalMs !== undefined ? { pingIntervalMs: options.pingIntervalMs } : {}),
          ...(options.pingTimeoutMs !== undefined ? { pingTimeoutMs: options.pingTimeoutMs } : {}),
          ...(options.ephemeral ? { ephemeral: options.ephemeral } : {}),
        });
      } catch (error) {
        transport.close(4000);
        return fail(error as Error);
      }
      session.ready.then(
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(session!);
        },
        (error: Error) => fail(error),
      );
    };
    const transport = options.socket(options.url, relay ? RELAY_PROTOCOL : DIRECT_PROTOCOL, {
      open() {
        if (!relay) return start();
        transport.sendText(JSON.stringify({ t: "phone", v: 1, hid: b64u(relay.hostId), adm: b64u(relay.adm) }));
      },
      message(data, binary) {
        if (session) return session.receive(data, binary);
        if (!relay) return;
        if (isRelayReady(data, binary)) return start();
        transport.close(RELAY_MALFORMED);
        fail(new SessionClosed(RELAY_MALFORMED));
      },
      close(code) {
        if (session) session.transportClosed(code);
        fail(new SessionClosed(code));
      },
    });
    timer = setTimeout(() => {
      fail(new SessionClosed(4002));
      transport.close(1000);
    }, (options.timeoutMs ?? HANDSHAKE_DEADLINE_MS) + (relay ? RELAY_EXTRA_MS : 0));
  });
}
