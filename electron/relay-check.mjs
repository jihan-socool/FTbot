import { connect as tlsConnect } from "node:tls";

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

export async function relayTestReport({ e2e, ownHosts, state, check = checkRelayHosts }) {
  await e2e?.prime();
  const own = ownHosts();
  const current = await state();
  const node = typeof current?.e2e?.node === "string" ? [current.e2e.node] : [];
  const hosts = own.length > 0 ? own : [...(e2e?.relayNodes ?? []), ...node];
  return { own: own.length > 0, hosts: await check(hosts), state: current };
}
