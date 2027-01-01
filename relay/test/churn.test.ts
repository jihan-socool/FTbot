import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import { describe, test } from "node:test";
import { fakeHost, freshIp, phoneHello, sleep, splicedPair, startTestRelay, until, type Client } from "./helpers.ts";

describe("messages", () => {
  test("numbered messages of mixed sizes, both ways at once, stay whole and in order", async () => {
    const t = await startTestRelay();
    try {
      const { phone, data } = await splicedPair(t.url, t.key);
      const count = 3_000;
      const sizeOf = (n: number) => 4 + ((n * 7_919) % 60_000);
      const inOrder = (client: Client) =>
        new Promise<void>((resolve, reject) => {
          let next = 0;
          client.ws.on("message", (message: Buffer) => {
            if (message.readUInt32LE(0) !== next || message.length !== sizeOf(next)) reject(new Error(`expected message ${next}`));
            if (++next === count) resolve();
          });
        });
      const received = Promise.all([inOrder(phone), inOrder(data)]);
      for (let n = 0; n < count; n++) {
        const message = Buffer.alloc(sizeOf(n));
        message.writeUInt32LE(n, 0);
        phone.sendBinary(message);
        data.sendBinary(message);
        if (n % 100 === 0) await sleep(1);
      }
      await received;
    } finally {
      await t.stop();
    }
  });

  test("a message whose connection dies before its last byte is never passed on", async () => {
    const t = await startTestRelay();
    try {
      const frame = (opcode: number, body: Buffer) => {
        const head = Buffer.alloc(8);
        head[0] = 0x80 | opcode;
        head[1] = 0x80 | 126;
        head.writeUInt16BE(body.length, 2);
        return Buffer.concat([head, body]);
      };
      for (const arrived of [0, 1, 500, 999]) {
        const adm = randomBytes(32);
        const host = await fakeHost(t.url, t.key, [adm]);
        const phone = await phoneHello(t.url, host.hidText, adm);
        const { sid } = await host.control.json();
        const raw = connect(Number(new URL(t.httpUrl).port), "127.0.0.1");
        raw.write(
          `GET /v1/host/data HTTP/1.1\r\nHost: relay\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n` +
            `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\nSec-WebSocket-Protocol: omb-relay.v1\r\nX-Forwarded-For: ${freshIp()}\r\n\r\n`,
        );
        await new Promise((resolve) => raw.once("data", resolve));
        raw.write(frame(1, Buffer.from(JSON.stringify({ t: "data", v: 1, sid, token: host.token }))));
        assert.equal((await phone.json()).t, "ready");
        raw.end(frame(2, randomBytes(1_000)).subarray(0, 8 + arrived));
        const outcome = await Promise.race([
          phone.next(8_000).then((message) => `a message of ${message.data.length} bytes`),
          phone.closed.then(({ code }) => `closed ${code}`),
        ]);
        assert.equal(outcome, "closed 1001", `after ${arrived} of 1,000 bytes`);
        host.control.ws.close();
      }
    } finally {
      await t.stop();
    }
  });
});

describe("sessions cut mid-traffic", () => {
  test("300 sessions ended from either end, both, or by the host's set leave nothing behind", async () => {
    // A cut the kernel does not report is found by the heartbeat, so it runs faster than a test waits.
    const t = await startTestRelay({ pingIntervalMs: 1_000, pongTimeoutMs: 1_000 });
    try {
      for (let round = 0; round < 6; round++) {
        await Promise.all(
          Array.from({ length: 50 }, async (_, i) => {
            const { phone, data, host } = await splicedPair(t.url, t.key);
            for (let n = 0; n < 20; n++) {
              phone.sendBinary(randomBytes(20_000));
              data.sendBinary(randomBytes(20_000));
            }
            const cuts = [
              () => phone.ws.terminate(),
              () => data.ws.terminate(),
              () => phone.ws.close(1000),
              () => data.ws.close(4001),
              () => host.admit([]),
              () => (phone.ws.terminate(), data.ws.terminate()),
            ];
            cuts[i % cuts.length]!();
            await Promise.all([phone.closedWithin(8_000), data.closedWithin(8_000)]);
            if (i % 2) host.control.ws.terminate();
            else host.control.ws.close();
          }),
        );
      }
      await until(async () => (await t.metric("relay_sockets_open")) === 0, 8_000, "every socket to go");
      for (const gauge of ["relay_hosts_connected", "relay_sessions_pending", "relay_sessions_spliced"]) assert.equal(await t.metric(gauge), 0, gauge);
    } finally {
      await t.stop();
    }
  });
});
