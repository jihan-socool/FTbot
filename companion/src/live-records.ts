// The harness's binary browser live view: records of a kind byte, a big-endian u32 payload length and the payload. An
// event's payload is UTF-8 JSON; a frame's is a big-endian u16 header length, a UTF-8 JSON header, then the JPEG.
import { scrub } from "./wire.ts";

export const LIVE_RECORDS_TYPE = "application/vnd.ftbot.browser-live";
/** The harness's 4 MiB frame cap, with room for the header. */
export const MAX_LIVE_RECORD_BYTES = 4 * 1024 * 1024 + 64 * 1024;
const EVENT = 1;
const FRAME = 2;

export const isLiveRecords = (contentType: string | undefined): boolean =>
  (contentType ?? "").split(";")[0].trim().toLowerCase() === LIVE_RECORDS_TYPE;

const json = (bytes: Buffer): Buffer => Buffer.from(JSON.stringify(scrub(JSON.parse(bytes.toString("utf8")))), "utf8");

function record(kind: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head.writeUInt8(kind, 0);
  head.writeUInt32BE(payload.length, 1);
  return Buffer.concat([head, payload]);
}

function scrubbed(kind: number, payload: Buffer): Buffer {
  if (kind === EVENT) return record(EVENT, json(payload));
  if (payload.length < 2) throw new Error("live frame without a header");
  const headerEnd = 2 + payload.readUInt16BE(0);
  if (headerEnd > payload.length) throw new Error("live frame header past its record");
  const header = json(payload.subarray(2, headerEnd));
  const length = Buffer.alloc(2);
  length.writeUInt16BE(header.length, 0);
  return record(FRAME, Buffer.concat([length, header, payload.subarray(headerEnd)]));
}

/**
 * Scrubs each record's JSON as the SSE scrubber scrubs `data:` and hands on whole records only. Holds at most one record;
 * an unknown kind, an oversized record or JSON that does not parse throws, and the caller drops the stream.
 */
export function createLiveRecordScrubber(): (chunk: Buffer) => Buffer {
  let pending: Buffer = Buffer.alloc(0);
  return (chunk: Buffer): Buffer => {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    const out: Buffer[] = [];
    while (pending.length >= 5) {
      const kind = pending.readUInt8(0);
      const length = pending.readUInt32BE(1);
      if ((kind !== EVENT && kind !== FRAME) || length > MAX_LIVE_RECORD_BYTES) throw new Error("not a live record");
      if (pending.length < 5 + length) break;
      out.push(scrubbed(kind, pending.subarray(5, 5 + length)));
      pending = pending.subarray(5 + length);
    }
    return out.length === 1 ? out[0]! : Buffer.concat(out);
  };
}
