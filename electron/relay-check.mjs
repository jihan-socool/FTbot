import { connect as tlsConnect } from "node:tls";

import { mintOwnRelayProbe } from "./own-relay.mjs";

const RELAY_PORT = 443;
const CHECK_TIMEOUT_MS = 6_000;
const MAX_HOSTS = 4;

export const RELAY_CHECK_PROBLEMS = ["dns", "refused", "timeout", "tls", "failed"];

function problemOf(error) {
  const code = typeof error?.code === "string" ? error.code : "";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "EAI_NONAME") return "dns";
  if (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "EHOSTUNREACH" || code === "ENETUNREACH") return "refused";
  if (code === "ETIMEDOUT") return "timeout";
  if (code.startsWith("ERR_TLS") || code.startsWith("ERR_SSL") || code.includes("CERT") || code === "DEPTH_ZERO_SELF_SIGNED_CERT") return "tls";
  return "failed";
}

function checkHost(host, { connect, timeoutMs, now }) {
  return new Promise((resolve) => {
    const started = now();
    let settled = false;
    let socket = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      resolve({ host, ...result });
    };
    const timer = setTimeout(() => finish({ ok: false, ms: null, problem: "timeout" }), timeoutMs);
    try {
      socket = connect({ host, port: RELAY_PORT, servername: host, ALPNProtocols: ["http/1.1"] }, () =>
        finish({ ok: true, ms: Math.max(0, Math.round(now() - started)), problem: null }),
      );
      socket.on("error", (error) => finish({ ok: false, ms: null, problem: problemOf(error) }));
    } catch (error) {
      finish({ ok: false, ms: null, problem: problemOf(error) });
    }
  });
}

/** Opens a TLS connection to each relay hostname on port 443 and closes it: whether this computer reaches the relay,
 * and how long the handshake took. It sends no token and reads nothing. */
export async function checkRelayHosts(hosts, { connect = tlsConnect, timeoutMs = CHECK_TIMEOUT_MS, now = () => performance.now() } = {}) {
  const unique = [...new Set((Array.isArray(hosts) ? hosts : []).filter((host) => typeof host === "string" && host.length > 0))].slice(0, MAX_HOSTS);
  return Promise.all(unique.map((host) => checkHost(host, { connect, timeoutMs, now })));
}

const RELAY_NODE = /^relay[1-9][0-9]?$/;
const SUBPROTOCOL = "omb-relay.v1";

/** Whether `host` answers GET /healthz as an FTbot relay does, `{"ok":true,"node":"relayN"}`. `problem`: "unhealthy"
 * (a relay that says it is not ok, such as one restarting), "not_relay" (HTTPS answers, but not as a relay), or
 * "unreachable". */
export async function checkRelayHealth(host, { fetch = globalThis.fetch, timeoutMs = CHECK_TIMEOUT_MS } = {}) {
  try {
    const response = await fetch(`https://${host}/healthz`, { signal: AbortSignal.timeout(timeoutMs), redirect: "error", cache: "no-store" });
    const body = await response.json().catch(() => null);
    const node = typeof body?.node === "string" && RELAY_NODE.test(body.node) ? body.node : null;
    if (!node || typeof body.ok !== "boolean") return { ok: false, node: null, problem: "not_relay" };
    return response.ok && body.ok ? { ok: true, node, problem: null } : { ok: false, node, problem: "unhealthy" };
  } catch {
    return { ok: false, node: null, problem: "unreachable" };
  }
}

/** Whether the relay at `host` holds this computer's public key: it answers a token signed with `key` with `hello`, or
 * closes 4401. The token names a throwaway host id, so the check never replaces this computer's own connection. */
export function checkRelayKey(host, key, { WebSocket = globalThis.WebSocket, timeoutMs = CHECK_TIMEOUT_MS, mint = mintOwnRelayProbe, origin = `wss://${host}` } = {}) {
  return new Promise((resolve) => {
    let socket = null;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket?.close(1000); } catch { /* already closed */ }
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, problem: "failed" }), timeoutMs);
    try {
      socket = new WebSocket(`${origin}/v1/host`, [SUBPROTOCOL]);
      socket.addEventListener("open", () => socket.send(JSON.stringify({ t: "auth", v: 1, token: mint(key) })));
      socket.addEventListener("message", (event) => {
        let message = null;
        try { message = JSON.parse(String(event.data)); } catch { /* not JSON */ }
        finish(message?.t === "hello" ? { ok: true, problem: null } : { ok: false, problem: "failed" });
      });
      socket.addEventListener("close", (event) => finish({ ok: false, problem: event.code === 4401 ? "refused" : "failed" }));
      socket.addEventListener("error", () => finish({ ok: false, problem: "failed" }));
    } catch {
      finish({ ok: false, problem: "failed" });
    }
  });
}

/** An address not saved yet, checked a stage at a time; a stage after one that failed is null, never a guess. */
export async function checkRelayCandidate(host, key, { check = checkRelayHosts, health = checkRelayHealth, keyCheck = checkRelayKey } = {}) {
  const [reach] = await check([host]);
  const relay = reach?.ok ? await health(host) : null;
  const accepted = relay?.ok ? await keyCheck(host, key) : null;
  return { host, reach, relay, key: accepted };
}

/** The saved relay as it stands: each host reached and asked /healthz. Whether the relay accepted this computer, and
 * whether a phone is connected through it, are read from `state`: this opens no host connection of its own. */
export async function relayTestReport({ e2e, ownHosts, state, check = checkRelayHosts, health = checkRelayHealth }) {
  await e2e?.prime();
  const own = ownHosts();
  const current = await state();
  const node = typeof current?.e2e?.node === "string" ? [current.e2e.node] : [];
  const hosts = own.length > 0 ? own : [...(e2e?.relayNodes ?? []), ...node];
  const reached = await check(hosts);
  const checked = await Promise.all(reached.map(async (result) => ({ ...result, relay: result.ok ? await health(result.host) : null })));
  return { own: own.length > 0, hosts: checked, state: current };
}
