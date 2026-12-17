import { createServer, type Server } from "node:http";
import { describe, expect, it } from "vitest";
import { createLiveRecordScrubber, LIVE_RECORDS_TYPE, MAX_LIVE_RECORD_BYTES } from "../src/live-records.ts";
import { createProxyHandler } from "../src/proxy.ts";

function record(kind: number, payload: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head.writeUInt8(kind, 0);
  head.writeUInt32BE(payload.length, 1);
  return Buffer.concat([head, payload]);
}
const event = (value: unknown) => record(1, Buffer.from(JSON.stringify(value)));
function frame(header: unknown, jpeg: Buffer): Buffer {
  const json = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(2);
  length.writeUInt16BE(json.length, 0);
  return record(2, Buffer.concat([length, json, jpeg]));
}
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

describe("the binary browser live view's records", () => {
  it("hands on whole records only, however the chunks split them, with frames' JPEG bytes untouched", () => {
    const scrubber = createLiveRecordScrubber();
    const stream = Buffer.concat([event({ type: "ready", viewerId: "v" }), frame({ type: "frame", seq: 1 }, JPEG)]);
    const out = [scrubber(stream.subarray(0, 3)), scrubber(stream.subarray(3, 20)), scrubber(stream.subarray(20))];
    expect(out[0]).toHaveLength(0);
    expect(Buffer.concat(out).equals(stream)).toBe(true);
  });

  it("scrubs events and frame headers as the event stream's data is scrubbed", () => {
    const scrubber = createLiveRecordScrubber();
    const out = scrubber(Buffer.concat([
      event({ type: "tabs", resumeCursors: { a: "session" } }),
      frame({ type: "frame", seq: 2, sshAlias: "vps" }, JPEG),
    ]));
    expect(out.equals(Buffer.concat([event({ type: "tabs" }), frame({ type: "frame", seq: 2 }, JPEG)]))).toBe(true);
  });

  it("refuses an unknown kind, an oversized record or JSON that does not parse", () => {
    expect(() => createLiveRecordScrubber()(record(9, Buffer.from("{}")))).toThrow();
    const huge = Buffer.alloc(5);
    huge.writeUInt8(2, 0);
    huge.writeUInt32BE(MAX_LIVE_RECORD_BYTES + 1, 1);
    expect(() => createLiveRecordScrubber()(huge)).toThrow();
    expect(() => createLiveRecordScrubber()(record(1, Buffer.from("not json")))).toThrow();
  });
});

const listen = (server: Server) => new Promise<number>((resolve) => {
  server.listen(0, "127.0.0.1", () => resolve((server.address() as { port: number }).port));
});
const close = (server: Server) => new Promise<void>((resolve) => {
  server.closeAllConnections();
  server.close(() => resolve());
});

describe("a phone's binary browser view through the companion", () => {
  it("streams records as they come and closes when browser control is revoked", async () => {
    let write: (chunk: Buffer) => void = () => {};
    const upstream = createServer((_request, response) => {
      response.writeHead(200, { "content-type": LIVE_RECORDS_TYPE });
      response.flushHeaders();
      write = (chunk) => response.write(chunk);
    });
    const upstreamPort = await listen(upstream);
    const handler = createProxyHandler({
      harnessPort: upstreamPort,
      authenticate: (token) => token === "fixture-token" ? { id: "fixture-phone", cloudDesktopAccess: false, browserControlAccess: true } : null,
      redeem: () => ({ error: "offline fixture", code: "pairing_code_wrong" }),
      serverName: () => "Synthetic computer",
    });
    const relay = createServer(handler);
    const relayPort = await listen(relay);
    try {
      const response = await fetch(`http://127.0.0.1:${relayPort}/api/bots/fixture/browser/live?frames=binary`, {
        headers: { authorization: "Bearer fixture-token" },
        signal: AbortSignal.timeout(3000),
      });
      expect(response.headers.get("content-type")).toBe(LIVE_RECORDS_TYPE);
      const reader = response.body!.getReader();
      const sent = frame({ type: "frame", seq: 1 }, JPEG);
      write(sent);
      const first = await reader.read();
      expect(Buffer.from(first.value!).equals(sent)).toBe(true);
      const revoked = Date.now();
      handler.disconnectDevice("fixture-phone");
      const ended = await (async () => {
        try { for (;;) if ((await reader.read()).done) return true; } catch { return true; }
      })();
      expect(ended).toBe(true);
      expect(Date.now() - revoked).toBeLessThan(1500);
    } finally {
      await close(relay);
      await close(upstream);
    }
  });
});
