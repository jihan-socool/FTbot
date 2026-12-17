import { describe, expect, it } from "vitest";
import { LiveRecordParser, MAX_LIVE_RECORD_BYTES } from "./http";

const record = (kind: number, payload: Uint8Array) => {
  const out = new Uint8Array(5 + payload.length);
  new DataView(out.buffer).setUint8(0, kind);
  new DataView(out.buffer).setUint32(1, payload.length);
  out.set(payload, 5);
  return out;
};
const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const frame = (header: unknown, jpeg: Uint8Array) => {
  const head = json(header);
  const payload = new Uint8Array(2 + head.length + jpeg.length);
  new DataView(payload.buffer).setUint16(0, head.length);
  payload.set(head, 2);
  payload.set(jpeg, 2 + head.length);
  return record(2, payload);
};

describe("the binary browser view's records", () => {
  it("reads events and frames however the chunks split them", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 9, 9]);
    const stream = new Uint8Array([...record(1, json({ type: "ready", viewerId: "v" })), ...frame({ type: "frame", seq: 3 }, jpeg)]);
    const parser = new LiveRecordParser();
    const events = [stream.subarray(0, 4), stream.subarray(4, 30), stream.subarray(30)].flatMap((chunk) => parser.push(chunk));
    expect(events).toEqual([
      { id: null, event: "ready", data: JSON.stringify({ viewerId: "v" }) },
      { id: null, event: "frame", data: JSON.stringify({ seq: 3 }), bytes: jpeg },
    ]);
  });

  it("refuses an unknown kind, an oversized record or a header that is not JSON", () => {
    expect(() => new LiveRecordParser().push(record(7, json({ type: "x" })))).toThrow();
    const huge = new Uint8Array(5);
    new DataView(huge.buffer).setUint8(0, 2);
    new DataView(huge.buffer).setUint32(1, MAX_LIVE_RECORD_BYTES + 1);
    expect(() => new LiveRecordParser().push(huge)).toThrow();
    expect(() => new LiveRecordParser().push(record(1, new TextEncoder().encode("nope")))).toThrow();
  });
});
