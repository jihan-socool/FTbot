import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

import { checkRelayHosts, relayTestReport } from "./relay-check.mjs";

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
    const report = await relayTestReport({ e2e, ownHosts: () => ["relay.example.com"], state: async () => ({ e2e: { node: "n2.example.com" } }), check });
    expect(order).toEqual(["prime", "check"]);
    expect(check).toHaveBeenCalledWith(["relay.example.com"]);
    expect(report.own).toBe(true);
  });

  it("checks the granted relay nodes and the current node when no own relay is set", async () => {
    const check = vi.fn(async () => []);
    const report = await relayTestReport({ e2e: { prime: async () => {}, relayNodes: ["node.example.com"] }, ownHosts: () => [], state: async () => ({ e2e: { node: "n2.example.com" } }), check });
    expect(check).toHaveBeenCalledWith(["node.example.com", "n2.example.com"]);
    expect(report.own).toBe(false);
  });
});
