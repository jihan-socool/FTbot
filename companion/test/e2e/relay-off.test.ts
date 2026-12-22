// Turn off relay in Settings, end to end: the desktop's own handlers, grants and messages (electron/), the real sidecar
// on its private parent port, the real relay holding this computer's public key, and the reference phone. Only
// electron/companion.mjs is replaced, since its ports are fixed and the installed app may hold them.
import { fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ownRelayKey, ownRelayTokenKeys, writeOwnRelayHosts } from "../../../electron/own-relay.mjs";
import { ownRelayHandlers } from "../../../electron/own-relay-ipc.mjs";
import { admission, credentialHash, fromB64u, keyId, psk } from "../../src/e2e/credentials.ts";
import { TRANSPORT_DIRECT, TRANSPORT_RELAY } from "../../src/e2e/noise.ts";
import { dial } from "../../src/e2e/phone.ts";
import type { E2ESession } from "../../src/e2e/session.ts";
import { startFakeHarness, type FakeHarness } from "./fake-harness.ts";
import { events, freePort, freePorts, http, json, spawnRelay, waitFor, type RelayProcess, type State } from "./rig.ts";

const HOSTS = ["relay.example.com", "backup.example.com"];
const link = vi.hoisted(() => ({
  state: async (): Promise<Record<string, unknown>> => ({ enabled: false }),
  post: (_message: unknown): boolean => false,
  hooks: { initialMessage: (): unknown => null, tokenRejected: () => {}, changed: () => {} },
}));
vi.mock("../../../electron/companion.mjs", () => ({
  companionState: () => link.state(),
  postCompanionMessage: (message: unknown) => link.post(message),
  setCompanionE2EHooks: (hooks: typeof link.hooks) => void (link.hooks = hooks),
}));
const { createDesktopCompanionE2E } = await import("../../../electron/companion-e2e-desktop.mjs");

let dir: string;
let harness: FakeHarness;
let relay: RelayProcess;
let relayPort: number;
let anywhere = true;
let credentials: Record<string, unknown> = {};
const posted: Array<{ type?: string; relay?: unknown; relayOff?: boolean }> = [];

interface Desktop {
  handle: ReturnType<typeof ownRelayHandlers>;
  e2e: ReturnType<typeof createDesktopCompanionE2E>;
  control(method: string, path: string): Promise<State>;
  direct(token: string): Promise<E2ESession<never>>;
  relayed(token: string): Promise<E2ESession<never>>;
  quit(): Promise<void>;
}
let desktop: Desktop;

/** The app as it starts: a new sidecar, a new end-to-end service, and what the last one left on disk. */
async function openDesktop(): Promise<Desktop> {
  const [companionPort, controlPort, webhookPort] = await freePorts(3);
  const controlToken = randomBytes(32).toString("base64url");
  const sidecar: ChildProcess = fork(fileURLToPath(new URL("../../src/index.ts", import.meta.url)), [], {
    execArgv: ["--disable-warning=ExperimentalWarning", "--import", fileURLToPath(new URL("./parent-port.mjs", import.meta.url))],
    env: {
      PATH: process.env.PATH, HOME: dir, OMB_PORT: String(harness.port), OMB_WEBHOOK_PORT: String(webhookPort), OMB_COMPANION_PORT: String(companionPort),
      OMB_CONTROL_PORT: String(controlPort), OMB_COMPANION_DIR: dir, OMB_COMPANION_NAME: "Test Mac", OMB_COMPANION_BONJOUR: "0", OMB_COMPANION_ROUTES: "wifi",
      OMB_COMPANION_RELAY_URL: relay.url,
    },
    stdio: ["ignore", process.env.OMB_E2E_DEBUG ? "inherit" : "ignore", process.env.OMB_E2E_DEBUG ? "inherit" : "ignore", "ipc"],
  });
  const control = async (method: string, path: string): Promise<State> => {
    const res = await fetch(`http://127.0.0.1:${controlPort}${path}`, { method, headers: { "x-ftbot-control-token": controlToken } });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status}`);
    return (await res.json()) as State;
  };
  link.post = (message) => {
    posted.push(message as (typeof posted)[number]);
    return sidecar.send(message as object);
  };
  link.state = async () => ({ enabled: true, routes: { wifi: { on: true }, relay: { on: anywhere } }, ...(await control("GET", "/state")) });
  const e2e = createDesktopCompanionE2E({
    isPackaged: true, appVersion: "0.0.0", dataDir: () => dir, readCredentials: () => credentials, powerMonitor: null, log: () => {}, onState: () => {},
    updateCredentials: async (derive: (document: Record<string, unknown>) => Record<string, unknown>) => void (credentials = derive(credentials)),
  });
  sidecar.on("message", (message: { type?: string }) => message.type === "ftbot:companion-e2e-token-rejected" && link.hooks.tokenRejected());
  sidecar.send({ type: "ftbot:companion-mutation-token", token: randomBytes(32).toString("base64url"), controlToken });
  const first = link.hooks.initialMessage();
  if (first) sidecar.send(first as object);
  await waitFor(() => control("GET", "/state").catch(() => null), 15_000);
  await e2e.start();
  const phone = async (token: string, url: string, transportByte: typeof TRANSPORT_RELAY | typeof TRANSPORT_DIRECT, viaRelay: boolean) => {
    const k = fromB64u((await control("GET", "/state")).e2e.descriptor!.k)!;
    const hostId = ownRelayKey(dir).hostId;
    return dial({
      url, transportByte, remoteStatic: k, psk: psk(credentialHash(token), keyId(k)), app: "test/1",
      ...(viaRelay ? { relay: { hostId, adm: admission(credentialHash(token), hostId) } } : {}),
    });
  };
  return {
    handle: ownRelayHandlers({ dataDir: () => dir, e2e: () => e2e, state: () => link.state() }),
    e2e,
    control,
    direct: (token) => phone(token, `ws://127.0.0.1:${companionPort}/v1/e2e`, TRANSPORT_DIRECT, false),
    relayed: (token) => phone(token, `${relay.url}/v1/phone`, TRANSPORT_RELAY, true),
    async quit() {
      e2e.stop();
      link.post = () => false;
      const gone = new Promise((resolve) => sidecar.once("exit", resolve));
      sidecar.kill("SIGTERM");
      await gone;
    },
  };
}

const connected = () => waitFor(async () => (await desktop.control("GET", "/state")).e2e.relay === "connected", 15_000);
const relayPublicKey = () => Buffer.from((JSON.parse(ownRelayTokenKeys(ownRelayKey(dir))) as { k1: string }).k1, "base64url");
const health = async (session: E2ESession<never>, token: string) => (await http(session, "GET", "/api/health", { token })).status;
let token = "";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "relay-off-"));
  harness = await startFakeHarness();
  writeOwnRelayHosts(dir, HOSTS);
  relayPort = await freePort();
  relay = await spawnRelay(relayPublicKey(), relayPort);
  desktop = await openDesktop();
  const pairing = await desktop.control("POST", "/pairing");
  await desktop.e2e.prime();
  await connected();
  const session = await waitFor(() => desktop.relayed(pairing.token!).catch(() => null), 10_000);
  const paired = await http(session, "POST", "/api/pair", { body: JSON.stringify({ credential: pairing.token, deviceName: "Test Phone" }), headers: { "content-type": "application/json" } });
  expect(paired.status).toBe(201);
  token = (json(paired) as { token: string }).token;
  session.shutdown();
}, 60_000);

afterAll(async () => {
  await desktop?.quit();
  await relay?.stop();
  await harness?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const phoneOnRelay = () => waitFor(() => desktop.relayed(token).catch(() => null), 10_000);

describe("a relay session, and what may end it", () => {
  it("a token refresh, a redial after sleep and a token that ran out keep it", async () => {
    const session = await phoneOnRelay();
    const stream = events(session, token);
    const heard = async () => {
      const id = harness.emit({ n: "still here" });
      await waitFor(() => stream.seen.some((event) => event.id === id), 5_000);
      expect(session.state).toBe("open");
    };
    await heard();
    const before = posted.length;
    desktop.e2e.tokenRejected();
    await waitFor(() => posted.slice(before).some((message) => message.relay), 5_000);
    await connected();
    await heard();
    desktop.e2e.resumed();
    await connected();
    await heard();
    // What the desktop sends when a grant expires with no new one: no relay, and nothing that says it was turned off.
    const held = desktop.e2e.message() as { relay: unknown; relayOff?: boolean };
    expect(held.relayOff).toBeUndefined();
    link.post({ ...held, relay: null });
    await waitFor(async () => (await desktop.control("GET", "/state")).e2e.relay === "off", 5_000);
    await heard();
    link.post(held);
    await connected();
    await heard();
    stream.abort();
    session.shutdown();
  }, 60_000);

  it("turning the relay off ends it at once and refuses new ones, across a restart; Wi-Fi, the pairing and the keys stay", async () => {
    const files = () => ({ key: ownRelayTokenKeys(ownRelayKey(dir)), hostId: ownRelayKey(dir).hostId.toString("hex"), transport: JSON.stringify(credentials) });
    const kept = files();
    const devices = (await desktop.control("GET", "/state")).devices.map((device) => device.id);
    const [relayed, second, direct] = [await phoneOnRelay(), await phoneOnRelay(), await desktop.direct(token)];
    const stream = events(relayed, token);
    const directStream = events(direct, token);
    const marker = harness.emit({ n: "before" });
    await waitFor(() => [stream, directStream].every((one) => one.seen.some((event) => event.id === marker)), 5_000);

    const started = Date.now();
    const view = await desktop.handle["companion:relay-off"]();
    await Promise.all([relayed.closed, second.closed, stream.done]);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(view).toMatchObject({ mode: "off", hosts: [], previous: HOSTS });
    // Closed, not removed: the phone keeps its pairing.
    expect(relayed.removed).toBe(false);
    const after = harness.emit({ n: "after" });
    await waitFor(() => directStream.seen.some((event) => event.id === after), 5_000);
    expect(stream.seen.some((event) => event.id === after)).toBe(false);
    expect(await health(direct, token)).toBe(200);
    await expect(desktop.relayed(token)).rejects.toMatchObject({ code: 4404 });
    directStream.abort();
    direct.shutdown();

    await desktop.quit();
    desktop = await openDesktop();
    await desktop.e2e.prime();
    expect((await desktop.control("GET", "/state")).e2e.relay).toBe("off");
    await expect(desktop.relayed(token)).rejects.toMatchObject({ code: 4404 });
    const again = await desktop.direct(token);
    expect(await health(again, token)).toBe(200);
    again.shutdown();
    expect(files()).toEqual(kept);
    expect((await desktop.control("GET", "/state")).devices.map((device) => device.id)).toEqual(devices);

    // Put back, the same pairing works through the relay again.
    const { previous } = (await desktop.handle["companion:relay-settings"]()) as { previous: string[] };
    expect(await desktop.handle["companion:relay-save"]({}, previous)).toMatchObject({ mode: "custom", hosts: HOSTS });
    await connected();
    const back = await phoneOnRelay();
    expect(await health(back, token)).toBe(200);
    back.shutdown();
  }, 90_000);

  it("a phone still in its handshake when the relay is turned off gets no session", async () => {
    let cut = false;
    const outcomes = Array.from({ length: 6 }, () => desktop.relayed(token).then((session) => session.closed.then(() => (cut ? "closed" : "early")), () => "refused"));
    await desktop.handle["companion:relay-off"]();
    cut = true;
    for (const outcome of await Promise.all(outcomes)) expect(["closed", "refused"]).toContain(outcome);
    await desktop.handle["companion:relay-save"]({}, HOSTS);
    await connected();
  }, 30_000);

  it("turning Anywhere off ends it as well", async () => {
    const session = await phoneOnRelay();
    anywhere = false;
    await desktop.e2e.reconcile();
    await session.closed;
    await expect(desktop.relayed(token)).rejects.toMatchObject({ code: 4404 });
    anywhere = true;
    await desktop.e2e.reconcile();
    await connected();
    const back = await phoneOnRelay();
    back.shutdown();
  }, 30_000);

  it("survives the relay's own restart only as a new session, with the same pairing", async () => {
    const session = await phoneOnRelay();
    await relay.stop();
    await session.closed;
    relay = await spawnRelay(relayPublicKey(), relayPort);
    await connected();
    const back = await phoneOnRelay();
    expect(await health(back, token)).toBe(200);
    back.shutdown();
  }, 40_000);
});
