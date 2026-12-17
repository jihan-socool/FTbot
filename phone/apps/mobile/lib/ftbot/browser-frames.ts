import { pageSize, type LiveFrame } from "./browser-live";

export function frameOf(data: string): LiveFrame | null {
  let value: { data?: unknown; seq?: unknown; metadata?: { deviceWidth?: unknown; deviceHeight?: unknown } };
  try {
    value = JSON.parse(data) as typeof value;
  } catch {
    return null;
  }
  const width = Number(value?.metadata?.deviceWidth);
  const height = Number(value?.metadata?.deviceHeight);
  if (typeof value?.data !== "string" || typeof value.seq !== "number" || !(width > 0) || !(height > 0)) return null;
  return {
    seq: value.seq,
    uri: `data:image/jpeg;base64,${value.data}`,
    bytes: Math.floor((value.data.length * 3) / 4),
    ...pageSize(value.data, width, height),
  };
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
  const sendAck = () => {
    if (acking || ackNext === null || ackNext <= acked) return;
    const seq = ackNext;
    ackNext = null;
    acking = true;
    void ack(seq)
      .then(() => {
        acked = Math.max(acked, seq);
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
      latencies.push(ms);
      if (latencies.length > LATENCIES) latencies.shift();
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
