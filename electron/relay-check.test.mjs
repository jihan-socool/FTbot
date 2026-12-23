import { createPublicKey } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { spawnRelay } from "../companion/test/e2e/rig.ts";
import { freePortBlock } from "../server/testing/ports.ts";
import { mintOwnRelayGrant, ownRelayKey } from "./own-relay.mjs";
import { checkRelayCandidate, checkRelayHealth, checkRelayHosts, checkRelayKey, relayTestReport } from "./relay-check.mjs";

function fakeConnect(outcomes) {
  const calls = [];
  const connect = vi.fn((options, onSecure) => {
    calls.push(options);
    const socket = Object.assign(new EventEmitter(), { destroy: vi.fn() });
    const outcome = outcomes[options.host];
    queueMicrotask(() => {
      if (outcome === "ok") onSecure();
      else if (outcome) socket.emit("error", Object.assign(new Error(outcome), { code: outcome }));
    });
    return socket;
  });
  return { connect, calls };
}

describe("checkRelayHosts", () => {
  it("opens TLS on 443 with the hostname as server name and reports how long it took", async () => {
    const { connect, calls } = fakeConnect({ "relay.example.com": "ok" });
    let tick = 100;
    const result = await checkRelayHosts(["relay.example.com"], { connect, now: () => (tick += 42) });
    expect(calls[0]).toMatchObject({ host: "relay.example.com", port: 443, servername: "relay.example.com" });
    expect(result).toEqual([{ host: "relay.example.com", ok: true, ms: 42, problem: null }]);
  });

  it("names each failure with one fixed word", async () => {
    const { connect } = fakeConnect({
      "a.example.com": "ENOTFOUND",
      "b.example.com": "ECONNREFUSED",
      "c.example.com": "ERR_TLS_CERT_ALTNAME_INVALID",
      "d.example.com": "EPIPE",
    });
    const result = await checkRelayHosts(["a.example.com", "b.example.com", "c.example.com", "d.example.com"], { connect });
    expect(result.map((check) => check.problem)).toEqual(["dns", "refused", "tls", "failed"]);
    expect(result.every((check) => !check.ok && check.ms === null)).toBe(true);
  });

  it("gives up on a host that never answers", async () => {
    const { connect } = fakeConnect({});
    const result = await checkRelayHosts(["slow.example.com"], { connect, timeoutMs: 5 });
    expect(result).toEqual([{ host: "slow.example.com", ok: false, ms: null, problem: "timeout" }]);
  });

  it("checks each hostname once, at most 4, and nothing for an empty list", async () => {
    const { connect } = fakeConnect({ "a.example.com": "ok", "b.example.com": "ok", "c.example.com": "ok", "d.example.com": "ok", "e.example.com": "ok" });
    const result = await checkRelayHosts(["a.example.com", "a.example.com", "b.example.com", "c.example.com", "d.example.com", "e.example.com"], { connect });
    expect(result.map((check) => check.host)).toEqual(["a.example.com", "b.example.com", "c.example.com", "d.example.com"]);
    expect(await checkRelayHosts([], { connect })).toEqual([]);
    expect(await checkRelayHosts(null, { connect })).toEqual([]);
  });
});

describe("relayTestReport", () => {
  it("checks the own relay hosts when they are set, after the connection key exists", async () => {
    const order = [];
    const e2e = { prime: vi.fn(async () => order.push("prime")), relayNodes: ["node.example.com"] };
    const check = vi.fn(async (hosts) => { order.push("check"); return hosts.map((host) => ({ host, ok: true })); });
    const health = vi.fn(async () => ({ ok: true, node: "relay1", problem: null }));
    const report = await relayTestReport({ e2e, ownHosts: () => ["relay.example.com"], state: async () => ({ e2e: { node: "n2.example.com" } }), check, health });
    expect(order).toEqual(["prime", "check"]);
    expect(check).toHaveBeenCalledWith(["relay.example.com"]);
    expect(report.own).toBe(true);
    // Each host the TLS check reached is asked /healthz; whether the relay accepted this computer comes from its state.
    expect(health).toHaveBeenCalledWith("relay.example.com");
    expect(report.hosts).toEqual([{ host: "relay.example.com", ok: true, relay: { ok: true, node: "relay1", problem: null } }]);
  });

  it("checks the granted relay nodes and the current node when no own relay is set", async () => {
    const check = vi.fn(async (hosts) => hosts.map((host) => ({ host, ok: false, ms: null, problem: "timeout" })));
    const health = vi.fn();
    const report = await relayTestReport({ e2e: { prime: async () => {}, relayNodes: ["node.example.com"] }, ownHosts: () => [], state: async () => ({ e2e: { node: "n2.example.com" } }), check, health });
    expect(health).not.toHaveBeenCalled();
    expect(report.hosts.every((entry) => entry.relay === null)).toBe(true);
    expect(check).toHaveBeenCalledWith(["node.example.com", "n2.example.com"]);
    expect(report.own).toBe(false);
  });
});

describe("checkRelayHealth", () => {
  const answer = (status, body) => vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));

  it("asks https://host/healthz and takes only an FTbot relay's answer", async () => {
    const fetch = answer(200, { ok: true, node: "relay1" });
    expect(await checkRelayHealth("relay.example.com", { fetch })).toEqual({ ok: true, node: "relay1", problem: null });
    expect(fetch.mock.calls[0][0]).toBe("https://relay.example.com/healthz");
  });

  it("tells a relay that says it is not ok from an HTTPS server that is not a relay, and from no answer", async () => {
    expect(await checkRelayHealth("r.example.com", { fetch: answer(503, { ok: false, node: "relay1" }) })).toEqual({ ok: false, node: "relay1", problem: "unhealthy" });
    for (const fetch of [answer(404, "<html>Not found</html>"), answer(200, { ok: true }), answer(200, { ok: true, node: "web-1" }), answer(200, "ok")]) {
      expect((await checkRelayHealth("r.example.com", { fetch })).problem).toBe("not_relay");
    }
    expect(await checkRelayHealth("r.example.com", { fetch: vi.fn(async () => { throw new TypeError("fetch failed"); }) })).toEqual({ ok: false, node: null, problem: "unreachable" });
  });
});

describe("checkRelayCandidate", () => {
  it("checks one stage after another, and leaves a stage after a failure unchecked", async () => {
    const reach = (ok) => vi.fn(async ([host]) => [{ host, ok, ms: ok ? 12 : null, problem: ok ? null : "dns" }]);
    const health = vi.fn(async () => ({ ok: true, node: "relay1", problem: null }));
    const keyCheck = vi.fn(async () => ({ ok: false, problem: "refused" }));
    expect(await checkRelayCandidate("r.example.com", {}, { check: reach(false), health, keyCheck })).toMatchObject({ reach: { ok: false, problem: "dns" }, relay: null, key: null });
    expect(health).not.toHaveBeenCalled();
    expect(await checkRelayCandidate("r.example.com", {}, { check: reach(true), health, keyCheck })).toMatchObject({ relay: { ok: true }, key: { ok: false, problem: "refused" } });
  });
});

describe("checkRelayKey against the real relay", () => {
  let dir;
  let relay;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "relay-key-check-"));
    const { x } = createPublicKey(ownRelayKey(dir).privateKey).export({ format: "jwk" });
    relay = await spawnRelay(Buffer.from(x, "base64url"), await freePortBlock([0]));
  }, 30_000);
  afterAll(async () => {
    await relay?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("is accepted with this computer's key, refused with another, and never takes this computer's own place", async () => {
    const key = ownRelayKey(dir);
    const own = new WebSocket(`${relay.url}/v1/host`, ["omb-relay.v1"]);
    const hello = new Promise((resolve) => own.addEventListener("message", (event) => resolve(JSON.parse(String(event.data)))));
    let ownClosed = null;
    own.addEventListener("close", (event) => { ownClosed = event.code; });
    await new Promise((resolve) => own.addEventListener("open", resolve));
    own.send(JSON.stringify({ t: "auth", v: 1, token: mintOwnRelayGrant(key, ["relay.example.com"]).token }));
    expect((await hello).t).toBe("hello");
    own.send(JSON.stringify({ t: "admit", set: [] }));

    expect(await checkRelayKey("127.0.0.1", key, { origin: relay.url })).toEqual({ ok: true, problem: null });
    const other = mkdtempSync(join(tmpdir(), "relay-key-other-"));
    try {
      expect(await checkRelayKey("127.0.0.1", ownRelayKey(other), { origin: relay.url })).toEqual({ ok: false, problem: "refused" });
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(ownClosed).toBeNull();
    own.close(1000);
  });
});
