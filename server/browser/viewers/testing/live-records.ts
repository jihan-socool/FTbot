import { EventEmitter } from "node:events";
import type { ServerResponse } from "node:http";

import { LIVE_RECORD } from "../../live-binary.ts";

export type LiveRecord = Record<string, unknown> & { type: string; jpeg?: Buffer };

export function readLiveRecords(bytes: Buffer): LiveRecord[] {
  const out: LiveRecord[] = [];
  for (let at = 0; at < bytes.length; ) {
    const kind = bytes.readUInt8(at);
    const length = bytes.readUInt32BE(at + 1);
    const payload = bytes.subarray(at + 5, at + 5 + length);
    at += 5 + length;
    if (kind === LIVE_RECORD.event) { out.push(JSON.parse(payload.toString("utf8")) as LiveRecord); continue; }
    const headerEnd = 2 + payload.readUInt16BE(0);
    out.push({ ...(JSON.parse(payload.subarray(2, headerEnd).toString("utf8")) as LiveRecord), jpeg: payload.subarray(headerEnd) });
  }
  return out;
}

export class RecordRecorder extends EventEmitter {
  destroyed = false;
  writableEnded = false;
  headersSent = false;
  writableLength = 0;
  headers: Record<string, string> = {};
  readonly chunks: Buffer[] = [];
  writeHead(_status: number, headers: Record<string, string>) { this.headersSent = true; this.headers = headers; }
  flushHeaders() {}
  write(chunk: Buffer | string) { this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); return true; }
  end() { this.writableEnded = true; this.emit("close"); }
  destroy() { this.destroyed = true; this.emit("close"); }
  get records(): LiveRecord[] { return readLiveRecords(Buffer.concat(this.chunks)); }
  get response(): ServerResponse { return this as unknown as ServerResponse; }
}
