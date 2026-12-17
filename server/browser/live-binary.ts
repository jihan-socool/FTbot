// The v1 live view's binary framing, which a phone asks for with `frames=binary` on GET …/browser/live. A viewer that
// does not ask keeps the event stream.
import type { ObjectValue } from "./live-action.ts";

/** The binary live view's media type. Each record is a kind byte, a big-endian u32 payload length and the payload. */
export const LIVE_BINARY_TYPE = "application/vnd.ftbot.browser-live";
/** An event is UTF-8 JSON `{ type, ...fields }`, the fields an event-stream view gets as `data`. A frame is a big-endian
 * u16 header length, its UTF-8 JSON header (the frame event's fields without `data`), then the JPEG. */
export const LIVE_RECORD = { event: 1, frame: 2 } as const;
export const LIVE_RECORD_MAX = 4 * 1024 * 1024;

/** Frames on their way to a view before upstream waits; the event stream's view keeps its own. */
export const LIVE_WINDOW = { min: 1, max: 6, binary: 4 } as const;
export const LIVE_FPS = { min: 1, max: 30, binary: 30 } as const;

export interface LiveStreamOptions {
  window: number;
  fps: number;
}

const bounded = (raw: string | null, range: { min: number; max: number }, fallback: number) => {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= range.min && value <= range.max ? value : fallback;
};

/** Null for a viewer that did not ask for binary frames. */
export function liveStreamOptions(params: URLSearchParams): LiveStreamOptions | null {
  if (params.get("frames") !== "binary") return null;
  return { window: bounded(params.get("window"), LIVE_WINDOW, LIVE_WINDOW.binary), fps: bounded(params.get("fps"), LIVE_FPS, LIVE_FPS.binary) };
}

function record(kind: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head.writeUInt8(kind, 0);
  head.writeUInt32BE(payload.length, 1);
  return Buffer.concat([head, payload]);
}

export function eventRecord(message: ObjectValue): Buffer {
  return record(LIVE_RECORD.event, Buffer.from(JSON.stringify(message), "utf8"));
}

export function frameRecord(header: ObjectValue, jpeg: Buffer): Buffer {
  const json = Buffer.from(JSON.stringify(header), "utf8");
  const length = Buffer.alloc(2);
  length.writeUInt16BE(json.length, 0);
  return record(LIVE_RECORD.frame, Buffer.concat([length, json, jpeg]));
}

/** What a view writes for `message`: an event-stream event, or a binary record. */
export function liveChunk(binary: boolean, message: ObjectValue): string | Buffer {
  const { type, ...data } = message;
  if (!binary) return `event: ${String(type)}\ndata: ${JSON.stringify(data)}\n\n`;
  if (type === "frame" && typeof data.data === "string") {
    const { data: base64, ...header } = data;
    return frameRecord({ type, ...header }, Buffer.from(base64, "base64"));
  }
  return eventRecord(message);
}

/** Paces a view's frames to the rate it asked for, never above the one it opened with. */
export function frameInterval(stream: LiveStreamOptions | null | undefined, fps: number | undefined): number {
  if (!stream) return 0;
  return Math.ceil(1000 / Math.min(stream.fps, fps ?? stream.fps));
}
