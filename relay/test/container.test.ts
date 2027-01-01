// The built image as a host runs it: behind the bundled Caddy, over HTTPS with a certificate the client trusts, with
// the settings relay.sh deployed. Runs only when test/container/rehearse.sh sets it up; `pnpm test` skips it.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { describe, test } from "node:test";
import { Client, fakeHost, mintToken, phoneHello, sleep, splicedPair, type TestKey } from "./helpers.ts";

const env = process.env;
const URL_WSS = env.RELAY_CONTAINER_URL ?? "";
const HTTPS = URL_WSS.replace(/^wss:/, "https:");
const LOCAL = "http://127.0.0.1:8080";
const V9 = JSON.parse(readFileSync(new URL("./vectors/e2e-v1.json", import.meta.url), "utf8")).V9;

function keyFromPem(kid: string, path: string): TestKey {
  const privateKey = createPrivateKey(readFileSync(path));
  return { kid, privateKey, publicB64u: createPublicKey(privateKey).export({ format: "jwk" }).x! };
}

const healthy = async () => {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const answer = await fetch(`${HTTPS}/healthz`).then(async (res) => (res.ok ? ((await res.json()) as { ok?: boolean }) : null), () => null);
    if (answer?.ok === true) return;
    await sleep(500);
  }
  throw new Error("the relay did not answer through Caddy within 60 s");
};

describe("the relay image behind Caddy", { skip: URL_WSS ? false : "set by test/container/rehearse.sh" }, () => {
  const key = URL_WSS ? keyFromPem(env.RELAY_CONTAINER_KID!, env.RELAY_CONTAINER_KEY!) : ({} as TestKey);

  test("answers /healthz over HTTPS on its domain, and /metrics only on 127.0.0.1 with the bearer", async () => {
    const health = await fetch(`${HTTPS}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, node: "relay1" });
    const bearer = { authorization: `Bearer ${env.RELAY_CONTAINER_METRICS_TOKEN}` };
    assert.equal((await fetch(`${HTTPS}/metrics`)).status, 404);
    assert.equal((await fetch(`${HTTPS}/metrics`, { headers: bearer })).status, 404);
    assert.equal((await fetch(`${HTTPS}/metrics/x`, { headers: bearer })).status, 404);
    assert.equal((await fetch(`${LOCAL}/metrics`)).status, 401);
    const metrics = await fetch(`${LOCAL}/metrics`, { headers: bearer });
    assert.equal(metrics.status, 200);
    const text = await metrics.text();
    for (const name of ["relay_hosts_connected", "relay_sessions_total", "relay_upgrades_total"]) assert.ok(text.includes(name), name);
  });

  test("registers a host on omb-relay.v1 as the shared vectors say, admits its phone, and passes binary both ways", async () => {
    const { host, phone, data } = await splicedPair(URL_WSS, key);
    assert.deepEqual(host.hello, V9.relay[0]);
    const up = randomBytes(64_000);
    phone.sendBinary(up);
    assert.deepEqual((await data.next()).data, up);
    const down = randomBytes(64_000);
    data.sendBinary(down);
    assert.deepEqual((await phone.next()).data, down);
    phone.ws.close(1000);
    assert.equal(await data.closeCode(), 1000);
    host.control.ws.close();
  });

  test("refuses a host whose token another key signed, or a key the relay does not hold", async () => {
    const other = generateKeyPairSync("ed25519").privateKey;
    for (const token of [mintToken({ ...key, privateKey: other }), mintToken({ ...key, kid: "k998", privateKey: other })]) {
      const control = await Client.open(URL_WSS, "/v1/host");
      control.send({ t: "auth", v: 1, token });
      assert.equal(await control.closeCode(), 4401);
    }
  });

  test("a revoked phone loses its session and is answered like an offline computer", async () => {
    const { host, phone, data, adm } = await splicedPair(URL_WSS, key);
    host.admit([]);
    assert.equal(await phone.closeCode(), 4404);
    assert.equal(await data.closeCode(), 4404);
    const again = await phoneHello(URL_WSS, host.hidText, adm);
    assert.equal(await again.closeCode(), 4404);
    host.control.ws.close();
  });

  test("on a restart, hosts hear restarting and phones 4503; it answers again and takes the host back", async () => {
    const { host, phone } = await splicedPair(URL_WSS, key);
    const started = performance.now();
    const restart = new Promise<void>((resolve, reject) =>
      execFile("bash", ["-c", env.RELAY_CONTAINER_RESTART!], (error) => (error ? reject(error) : resolve())));
    // A deployment tries the new image on the side before it stops this one.
    assert.deepEqual(await host.control.json(60_000), V9.relay[3]);
    assert.equal(await phone.closeCode(60_000), 4503);
    await restart;
    await healthy();
    const back = await fakeHost(URL_WSS, key, [randomBytes(32)], Buffer.from(host.hid));
    assert.equal(back.hello.t, "hello");
    console.log(`# restart: the relay answered again ${Math.round(performance.now() - started)} ms after the restart began`);
    back.control.ws.close();
  });
});
