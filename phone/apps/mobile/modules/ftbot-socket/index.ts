// The core's SocketFactory on the native WebSocket (ios/FtbotSocketModule.swift), which sends no Origin header.
import { requireNativeModule } from "expo-modules-core";

import { fromBase64, toBase64 } from "../../lib/ftbot/core/bytes";
import type { PhoneSocket, SocketFactory, SocketHandlers } from "../../lib/ftbot/core/dial";
import { SEND_BUFFER_HIGH } from "../../lib/ftbot/core/session";

interface Subscription {
  remove(): void;
}

interface NativeSocket {
  connect(id: string, url: string, subprotocol: string): void;
  send(id: string, base64: string): void;
  sendText(id: string, text: string): void;
  close(id: string, code: number, reason: string): void;
  bufferedAmount(id: string): number;
  log(message: string): void;
  addListener(event: "onOpen", listener: (event: { id: string }) => void): Subscription;
  addListener(event: "onMessage", listener: (event: { id: string; data: string; binary: boolean }) => void): Subscription;
  addListener(event: "onClose", listener: (event: { id: string; code: number }) => void): Subscription;
  addListener(event: "onNetwork", listener: (event: NetworkPath) => void): Subscription;
  watchNetwork(): void;
}

export interface NetworkPath {
  online: boolean;
  wifi: boolean;
  cellular: boolean;
}

const native = requireNativeModule<NativeSocket>("FtbotSocket");
const open = new Map<string, SocketHandlers>();
let next = 0;

/** Writes to the iOS system log, where a Release build's console output does not go. */
export const nativeLog = (message: string) => native.log(message.slice(0, 2000));

/** Calls `listener` with the iPhone's network path (NWPathMonitor), now and on each change. */
export function watchNetwork(listener: (path: NetworkPath) => void): () => void {
  const subscription = native.addListener("onNetwork", listener);
  native.watchNetwork();
  return () => subscription.remove();
}

let verbose = false;
/** Logs each socket's frames, for debugging a connection. */
export const logSocketFrames = (on: boolean) => {
  verbose = on;
};

native.addListener("onOpen", ({ id }) => open.get(id)?.open());
native.addListener("onMessage", ({ id, data, binary }) => {
  const bytes = fromBase64(data);
  if (verbose) nativeLog(`${id} <- ${binary ? "binary" : "text"} ${bytes.length}`);
  open.get(id)?.message(bytes, binary);
});
native.addListener("onClose", ({ id, code }) => {
  const handlers = open.get(id);
  open.delete(id);
  handlers?.close(code);
});

/** Codes a WebSocket client may send; others close with 1000. */
const sendable = (code: number) => code === 1000 || (code >= 3000 && code <= 4999);

export const nativeSocketFactory: SocketFactory = (url: string, protocol: string, handlers: SocketHandlers): PhoneSocket => {
  next += 1;
  const id = `s${next}`;
  open.set(id, handlers);
  native.connect(id, url, protocol);
  return {
    send: (data: Uint8Array) => {
      if (verbose) nativeLog(`${id} -> ${data.length}`);
      native.send(id, toBase64(data));
    },
    sendText: (text: string) => native.sendText(id, text),
    close: (code: number, reason?: string) => {
      if (verbose) nativeLog(`${id} close(${code}${reason ? `, ${reason}` : ""}) from the app`);
      native.close(id, sendable(code) ? code : 1000, reason ?? "");
    },
    get bufferedAmount() {
      return native.bufferedAmount(id);
    },
    onceDrained(listener: () => void) {
      const check = () => {
        // A closed socket never drains. Answer it on a later turn: answering in this one lets the session's queued
        // writer re-enter here until the stack overflows (the same rule as the core's webSocketFactory).
        if (!open.has(id)) setTimeout(listener, 5);
        else if (native.bufferedAmount(id) <= SEND_BUFFER_HIGH / 4) listener();
        else setTimeout(check, 5);
      };
      check();
    },
  };
};
