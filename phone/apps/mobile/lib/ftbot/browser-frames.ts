import { toBase64 } from "./core/bytes";
import { pageSize, type LiveFrame } from "./browser-live";

/** React Native's Image takes a data URI, not bytes; Hermes' native `btoa` is far faster than encoding in JS. */
export function jpegBase64(bytes: Uint8Array): string {
  if (typeof globalThis.btoa !== "function") return toBase64(bytes);
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return globalThis.btoa(binary);
}

/** `data` is an event stream frame, or a binary frame's header with its JPEG in `jpeg`. */
export function frameOf(data: string, jpeg?: Uint8Array): LiveFrame | null {
  let value: { data?: unknown; seq?: unknown; metadata?: { deviceWidth?: unknown; deviceHeight?: unknown } };
  try {
    value = JSON.parse(data) as typeof value;
  } catch {
    return null;
  }
  const width = Number(value?.metadata?.deviceWidth);
  const height = Number(value?.metadata?.deviceHeight);
  const base64 = jpeg ? jpegBase64(jpeg) : value?.data;
  if (typeof base64 !== "string" || !base64 || typeof value.seq !== "number" || !(width > 0) || !(height > 0)) return null;
  return {
    seq: value.seq,
    uri: `data:image/jpeg;base64,${base64}`,
    bytes: jpeg ? jpeg.length : Math.floor((base64.length * 3) / 4),
    ...pageSize(base64, width, height),
  };
}

/** Frames a second to ask of the computer for a round trip of `latencyMs`: the most on a quick link, fewer as it slows
 * so pictures do not queue up behind each other. */
export function frameRateFor(latencyMs: number | null): number {
  if (latencyMs === null || latencyMs < 150) return 30;
  if (latencyMs < 300) return 20;
  if (latencyMs < 600) return 12;
  return 6;
}

export interface FramesShown {
  shown: LiveFrame | null;
  painting: LiveFrame | null;
}

export interface BrowserStats {
  latencyMs: number | null;
  fps: number;
  downKBps: number;
  upKBps: number;
  skipped: number;
}

const WINDOW_MS = 2_000;
const LATENCIES = 20;

/**
 * Latest frame first: while one frame decodes, newer ones wait in a single slot, each replacing the last, so a slow
 * screen shows the newest page instead of working through old ones. A painted frame is acknowledged, and an
 * acknowledgement covers every older frame, so a skipped one needs none.
 */
export function createFrameFeed(ack: (seq: number) => Promise<unknown>, now: () => number = Date.now) {
  let view: FramesShown = { shown: null, painting: null };
  let waiting: LiveFrame | null = null;
  let acking = false;
  let ackNext: number | null = null;
  let acked = -1;
  let skipped = 0;
  const painted: number[] = [];
  const down: Array<[number, number]> = [];
  const up: Array<[number, number]> = [];
  const latencies: number[] = [];
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const trim = (list: Array<number | [number, number]>, at: number) => {
    while (list.length && (typeof list[0] === "number" ? list[0] : list[0]![0]) < at - WINDOW_MS) list.shift();
  };
  const timed = (ms: number) => {
    latencies.push(ms);
    if (latencies.length > LATENCIES) latencies.shift();
  };
  const sendAck = () => {
    if (acking || ackNext === null || ackNext <= acked) return;
    const seq = ackNext;
    ackNext = null;
    acking = true;
    const started = now();
    void ack(seq)
      .then(() => {
        acked = Math.max(acked, seq);
        timed(now() - started);
      })
      .catch(() => undefined)
      .finally(() => {
        acking = false;
        sendAck();
      });
  };

  /** An image whose source did not change never loads again, so a picture identical to the one shown counts as painted. */
  const settle = (frame: LiveFrame) => {
    painted.push(now());
    ackNext = Math.max(ackNext ?? -1, frame.seq);
    sendAck();
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    current: () => view,
    push(frame: LiveFrame) {
      down.push([now(), frame.bytes]);
      if (view.painting) {
        if (waiting) skipped += 1;
        waiting = frame;
        return;
      }
      if (frame.uri === view.shown?.uri) {
        settle(frame);
        return;
      }
      view = { shown: view.shown, painting: frame };
      notify();
    },
    painted(seq: number) {
      const frame = view.painting;
      if (!frame || frame.seq !== seq) return;
      settle(frame);
      let next = waiting;
      waiting = null;
      if (next?.uri === frame.uri) {
        settle(next);
        next = null;
      }
      view = { shown: frame, painting: next };
      notify();
    },
    sent(ms: number, bytes: number) {
      up.push([now(), bytes]);
      timed(ms);
    },
    stats(): BrowserStats {
      const at = now();
      trim(painted, at);
      trim(down, at);
      trim(up, at);
      const sorted = [...latencies].sort((a, b) => a - b);
      const sum = (list: Array<[number, number]>) => list.reduce((total, [, bytes]) => total + bytes, 0);
      return {
        latencyMs: sorted.length ? Math.round(sorted[Math.floor(sorted.length / 2)]!) : null,
        fps: Math.round((painted.length * 1000) / WINDOW_MS),
        downKBps: Math.round((sum(down) * 1000) / WINDOW_MS / 1024),
        upKBps: Math.round(((sum(up) * 1000) / WINDOW_MS / 1024) * 10) / 10,
        skipped,
      };
    },
    reset() {
      view = { shown: null, painting: null };
      waiting = null;
      ackNext = null;
      acked = -1;
      skipped = 0;
      painted.length = down.length = up.length = latencies.length = 0;
      notify();
    },
  };
}

export type FrameFeed = ReturnType<typeof createFrameFeed>;
