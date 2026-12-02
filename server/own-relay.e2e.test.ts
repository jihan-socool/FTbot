// The real relay (relay/src/main.ts) holding only this computer's public key, the real server with OMB_PHONE_RELAY=1 set
// up by `ftbot relay use`, no control plane at all, and the reference phone pairing and connecting through the relay.
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

import { verificationServerArgs, verificationServerEnvironment } from "../scripts/control-omb.ts";
import { admission, b64u, credentialHash, fromB64u, keyId, psk } from "../companion/src/e2e/credentials.ts";
import { TRANSPORT_RELAY } from "../companion/src/e2e/noise.ts";
import { dial } from "../companion/src/e2e/phone.ts";
import { http, json, spawnRelay, waitFor, type RelayProcess } from "../companion/test/e2e/rig.ts";
import { ownRelayKey, ownRelayTokenKeys } from "../electron/own-relay.mjs";
import { runRelay } from "./cli-own-relay.ts";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { freePortBlock } from "./testing/ports.ts";

const HOST = "relay.example.com";
let dataDir: string;
let relay: RelayProcess;
let server: ChildProcess;
let base: string;
let logPath: string;

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "own-relay-e2e-"));
  mkdirSync(join(dataDir, "tmp"), { recursive: true });
  expect(runRelay(["use", HOST], dataDir, { log: () => {}, error: () => {} })).toBe(0);

  const keys = JSON.parse(ownRelayTokenKeys(ownRelayKey(dataDir))) as { k1: string };
  relay = await spawnRelay(Buffer.from(keys.k1, "base64url"), await freePortBlock([0]));

  const port = await freePortBlock([0, 1]);
  const env = {
    ...verificationServerEnvironment(process.env, dataDir, port),
    OMB_PHONE_RELAY: "1",
    OMB_PHONE_RELAY_URL: relay.url,
    // No account service: an empty override turns the control plane off.
    OMB_CONTROL_PLANE_URL: "",
  };
  logPath = join(dataDir, "server.log");
  const fd = openSync(logPath, "a", 0o600);
  server = spawn(process.execPath, verificationServerArgs(env), { env, stdio: ["ignore", fd, fd] });
  closeSync(fd);
  base = `http://127.0.0.1:${port}`;
  await waitFor(async () => (await fetch(`${base}/api/health`).then((r) => r.json(), () => null) as { app?: string } | null)?.app === "ftbot", 30_000);
}, 60_000);

afterAll(async () => {
  if (server) await waitForExit(server, { signal: "SIGTERM", graceMs: 15_000 });
  await relay?.stop();
  if (dataDir) await removeTempDir(dataDir);
});

const owner = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${base}${path}`, { ...init, headers: { "content-type": "application/json", ...init.headers } });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};

it("pairs and reconnects a phone through a relay of the person's own, with no account", async () => {
  await waitFor(async () => (await owner("/api/auth/pairing")).body.relay?.relay === "connected", 15_000);
  expect(readFileSync(logPath, "utf8")).toContain(`phone relay: connected via ${HOST}`);

  const minted = await owner("/api/auth/pairing", { method: "POST", body: JSON.stringify({ scopes: ["client"], label: "iPhone" }) });
  expect(minted.status).toBe(200);
  const invite = new URL(minted.body.inviteUrl);
  const descriptor = JSON.parse(fromB64u(invite.searchParams.get("e2e")!)!.toString("utf8")) as { k: string; h: string; r: string[] };
  const hostId = ownRelayKey(dataDir).hostId;
  expect(descriptor).toMatchObject({ h: b64u(hostId), r: [HOST] });

  const k = fromB64u(descriptor.k)!;
  const phone = (token: string) => dial({
    url: `${relay.url}/v1/phone`, transportByte: TRANSPORT_RELAY, remoteStatic: k, psk: psk(credentialHash(token), keyId(k)), app: "ios/test",
    relay: { hostId, adm: admission(credentialHash(token), hostId) },
  });

  const pairing = await waitFor(() => phone(minted.body.credential).catch(() => null), 8_000);
  const paired = await http(pairing, "POST", "/api/pair", { body: JSON.stringify({ credential: minted.body.credential, deviceName: "iPhone" }), headers: { "content-type": "application/json" } });
  expect(paired.status).toBe(200);
  const reply = json(paired) as { token: string; device: { id: string } };
  pairing.shutdown();

  const session = await waitFor(() => phone(reply.token).catch(() => null), 8_000);
  expect(json(await http(session, "GET", "/api/auth/session", { token: reply.token }))).toMatchObject({ kind: "session", id: reply.device.id, scopes: ["client"] });
  session.shutdown();

  // A phone that was never paired learns nothing: the relay answers it as it would for an offline computer.
  await expect(phone("never-paired-token")).rejects.toMatchObject({ code: 4404 });
}, 60_000);
