// The real relay (relay/src/main.ts) holding only this computer's public key, the real server with OMB_PHONE_RELAY=1 set
// up by `ftbot relay use`, no control plane at all, and the reference phone pairing and connecting through the relay.
// With OMB_OWN_RELAY_E2E_URL, the relay is one already running (the built image behind Caddy, relay/test/container/
// rehearse.sh) that holds the key `cli-own-relay.ts use` made in OMB_OWN_RELAY_E2E_DATA_DIR.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { closeSync, cpSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";

import { verificationServerArgs, verificationServerEnvironment } from "../scripts/control-omb.ts";
import { admission, b64u, credentialHash, fromB64u, keyId, psk } from "../companion/src/e2e/credentials.ts";
import { TRANSPORT_RELAY } from "../companion/src/e2e/noise.ts";
import { dial } from "../companion/src/e2e/phone.ts";
import { http, json, spawnRelay, waitFor, type RelayProcess } from "../companion/test/e2e/rig.ts";
import { engineChoices, modelChangeRequest, threadModel, type WireInstance } from "../apps/mobile/src/lib/models.ts";
import type { WireBot } from "../packages/phone-protocol/src/wire.ts";
import { ownRelayKey, ownRelayTokenKeys } from "../electron/own-relay.mjs";
import { runRelay } from "./cli-own-relay.ts";
import { removeTempDir, waitForExit } from "./testing/cleanup.ts";
import { freePortBlock } from "./testing/ports.ts";

const EXTERNAL = process.env.OMB_OWN_RELAY_E2E_URL;
/** The relay hostname this computer was set up with: what `cli-own-relay.ts use` saved there, for a relay elsewhere. */
const HOST = EXTERNAL
  ? (JSON.parse(readFileSync(join(process.env.OMB_OWN_RELAY_E2E_DATA_DIR!, "own-relay.json"), "utf8")) as { hosts: string[] }).hosts[0]!
  : "relay.example.com";
let dataDir: string;
let relay: Pick<RelayProcess, "url" | "stop">;
let server: ChildProcess;
let base: string;
let logPath: string;

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "own-relay-e2e-"));
  if (EXTERNAL) cpSync(process.env.OMB_OWN_RELAY_E2E_DATA_DIR!, dataDir, { recursive: true });
  mkdirSync(join(dataDir, "tmp"), { recursive: true });
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({
    features: { smartSetupChoices: false },
    instances: { claude: { driver: "claudeAgent", displayName: "Verification fixture", config: { cli: fileURLToPath(new URL("./testing/fake-claude-cli.ts", import.meta.url)) } } },
  }));
  if (EXTERNAL) {
    relay = { url: EXTERNAL, stop: async () => {} };
  } else {
    expect(runRelay(["use", HOST], dataDir, { log: () => {}, error: () => {} })).toBe(0);
    const keys = JSON.parse(ownRelayTokenKeys(ownRelayKey(dataDir))) as { k1: string };
    relay = await spawnRelay(Buffer.from(keys.k1, "base64url"), await freePortBlock([0]));
  }

  const port = await freePortBlock([0, 1]);
  const env = {
    ...verificationServerEnvironment(process.env, dataDir, port),
    OMB_PHONE_RELAY: "1",
    OMB_PHONE_RELAY_URL: relay.url,
    // No account service: an empty override turns the control plane off.
    OMB_CONTROL_PLANE_URL: "",
    // A relay elsewhere may hold a certificate from a test CA; the server's own environment leaves the CA out.
    ...(EXTERNAL && process.env.NODE_EXTRA_CA_CERTS ? { NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS } : {}),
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

/** Waits for the server's relay connection; on a timeout, says what the server logged about the relay. */
const relayConnected = () => waitFor(async () => (await owner("/api/auth/pairing")).body.relay?.relay === "connected", 15_000).catch((error: unknown) => {
  const lines = readFileSync(logPath, "utf8").split("\n").filter((line) => line.includes("phone relay")).slice(-10);
  throw new Error(`${String(error)}; the server logged:\n${lines.join("\n") || "(nothing about the relay)"}`);
});

const owner = async (path: string, init: RequestInit = {}) => {
  const res = await fetch(`${base}${path}`, { ...init, headers: { "content-type": "application/json", ...init.headers } });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};

it("pairs and reconnects a phone through a relay of the person's own, with no account", async () => {
  await relayConnected();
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

it("lets a phone run a chat on another of the computer's models through the relay; the engines' sign-ins never leave it", async () => {
  await relayConnected();
  const hostId = ownRelayKey(dataDir).hostId;
  const phoneWith = async (scopes: string[]) => {
    const minted = await owner("/api/auth/pairing", { method: "POST", body: JSON.stringify({ scopes, label: "iPhone" }) });
    const descriptor = JSON.parse(fromB64u(new URL(minted.body.inviteUrl).searchParams.get("e2e")!)!.toString("utf8")) as { k: string };
    const k = fromB64u(descriptor.k)!;
    const dialWith = (token: string) => dial({
      url: `${relay.url}/v1/phone`, transportByte: TRANSPORT_RELAY, remoteStatic: k, psk: psk(credentialHash(token), keyId(k)), app: "ios/test",
      relay: { hostId, adm: admission(credentialHash(token), hostId) },
    });
    const pairing = await waitFor(() => dialWith(minted.body.credential).catch(() => null), 8_000);
    const paired = json(await http(pairing, "POST", "/api/pair", { body: JSON.stringify({ credential: minted.body.credential, deviceName: "iPhone" }), headers: { "content-type": "application/json" } })) as { token: string };
    pairing.shutdown();
    const session = await waitFor(() => dialWith(paired.token).catch(() => null), 8_000);
    const call = async (method: string, path: string, body?: unknown) => {
      const reply = await http(session, method, path, { token: paired.token, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
      return { status: reply.status, body: reply.body.length ? json(reply) : {} };
    };
    return { session, call };
  };

  // Paired as the owner's phone, as Settings → Devices → Add a device → Phone does.
  const phone = await phoneWith(["admin", "client"]);
  const listed = await phone.call("GET", "/api/instances");
  expect(listed.status).toBe(200);
  const instances = (listed.body as { instances: WireInstance[] }).instances;
  const engines = engineChoices(instances);
  const models = engines.flatMap((engine) => engine.models.map((option) => ({ instanceId: engine.instanceId, model: option.id })));
  expect(models.length).toBeGreaterThan(1);

  const { bots } = (await phone.call("GET", "/api/bots")).body as { bots: WireBot[] };
  const bot = bots[0]!;
  const before = threadModel(bot, bot.threadId);
  const target = models.find((option) => option.instanceId !== before.instanceId || option.model !== before.model)!;
  const change = modelChangeRequest(bot.id, bot.threadId, target, false);
  const changed = await phone.call(change.method, change.path, change.json);
  expect(changed.status).toBe(200);
  const after = ((await phone.call("GET", `/api/bots/${bot.id}`)).body as { bot: WireBot }).bot;
  expect(threadModel(after, bot.threadId)).toMatchObject(target);
  // Only this chat changed: the bot keeps its own model.
  expect(after.modelSelection).toMatchObject({ instanceId: bot.modelSelection.instanceId, model: bot.modelSelection.model });
  phone.session.shutdown();

  // A phone paired for chat only may change a chat's model too, but not read the engines' details.
  const chatOnly = await phoneWith(["client"]);
  expect((await chatOnly.call("GET", "/api/instances")).status).toBe(403);
  const forBot = modelChangeRequest(bot.id, bot.threadId, before, true);
  expect((await chatOnly.call(forBot.method, forBot.path, forBot.json)).status).toBe(403);
  const back = modelChangeRequest(bot.id, bot.threadId, before, false);
  expect((await chatOnly.call(back.method, back.path, back.json)).status).toBe(200);
  expect(threadModel(((await chatOnly.call("GET", `/api/bots/${bot.id}`)).body as { bot: WireBot }).bot, bot.threadId)).toMatchObject(before);
  chatOnly.session.shutdown();
}, 90_000);


it.runIf(Boolean(EXTERNAL && process.env.OMB_OWN_RELAY_E2E_RESTART))("connects to the relay again by itself after the relay restarts, and a paired phone reaches it", async () => {
  await relayConnected();
  const minted = await owner("/api/auth/pairing", { method: "POST", body: JSON.stringify({ scopes: ["client"], label: "iPhone" }) });
  const k = fromB64u(JSON.parse(fromB64u(new URL(minted.body.inviteUrl).searchParams.get("e2e")!)!.toString("utf8")).k)!;
  const hostId = ownRelayKey(dataDir).hostId;
  const phone = (token: string) => dial({
    url: `${relay.url}/v1/phone`, transportByte: TRANSPORT_RELAY, remoteStatic: k, psk: psk(credentialHash(token), keyId(k)), app: "ios/test",
    relay: { hostId, adm: admission(credentialHash(token), hostId) },
  });
  const pairing = await waitFor(() => phone(minted.body.credential).catch(() => null), 8_000);
  const reply = json(await http(pairing, "POST", "/api/pair", { body: JSON.stringify({ credential: minted.body.credential, deviceName: "iPhone" }), headers: { "content-type": "application/json" } })) as { token: string };
  pairing.shutdown();

  const restarted = Date.now();
  execFileSync("bash", ["-c", process.env.OMB_OWN_RELAY_E2E_RESTART!], { stdio: "ignore" });
  // Once a second: the server and this phone share an address, and the relay takes 60 new sockets a minute from one. A
  // phone that redials without a pause would use them all, and the server's own redial would be told to wait 30 s.
  const redial = async () => (await phone(reply.token).catch(() => null)) ?? (await new Promise<null>((resolve) => setTimeout(resolve, 1_000, null)));
  const session = await waitFor(redial, 45_000);
  expect((await http(session, "GET", "/api/auth/session", { token: reply.token })).status).toBe(200);
  console.log(`# relay restart: the paired phone reached the computer again ${Date.now() - restarted} ms after the restart began`);
  session.shutdown();
  expect((await owner("/api/auth/pairing")).body.relay?.relay).toBe("connected");
}, 90_000);
