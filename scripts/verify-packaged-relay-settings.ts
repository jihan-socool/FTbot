// The relay settings of a packaged FTbot.app, in a throwaway profile: the relay code the app ships (read out of its
// app.asar by the app's own binary), against real relays on 127.0.0.1, with the app opened between steps to show what it
// keeps across a restart and an upgrade. It never opens the installed FTbot, its profile or any relay on the internet:
// every relay hostname ends in .invalid, and the checks reach the local relays through injected connections.
//
//   node --experimental-strip-types scripts/verify-packaged-relay-settings.ts --app release/mac-arm64/FTbot.app
import { execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect as tlsConnect, createServer as tlsServer } from "node:tls";
import { pathToFileURL } from "node:url";

import { spawnRelay } from "../companion/test/e2e/rig.ts";
import { freePortBlock } from "../server/testing/ports.ts";

const appIndex = process.argv.indexOf("--app");
const app = appIndex > 0 ? process.argv[appIndex + 1] : undefined;
if (!app || !existsSync(join(app, "Contents/MacOS/FTbot"))) throw new Error("usage: verify-packaged-relay-settings.ts --app path/to/FTbot.app");
const binary = join(app, "Contents/MacOS/FTbot");

const work = mkdtempSync(join(tmpdir(), "ftbot-relay-settings-"));
const home = join(work, "home");
const dataDir = join(home, ".ftbot");
mkdirSync(home);
const pass = (line: string) => console.log(`PASS ${line}`);
const check = (ok: unknown, line: string) => {
  if (!ok) throw new Error(`FAIL ${line}`);
  pass(line);
};

// The app's own Node reads its asar; plain Node cannot.
const shipped = join(work, "shipped");
execFileSync(binary, ["-e", `
const fs = require("fs"), path = require("path");
const copy = (from, to) => { fs.mkdirSync(to, { recursive: true }); for (const name of fs.readdirSync(from)) {
  const source = path.join(from, name), target = path.join(to, name);
  if (fs.statSync(source).isDirectory()) copy(source, target); else if (/\\.(mjs|cjs|js|json)$/.test(name)) fs.writeFileSync(target, fs.readFileSync(source)); } };
copy(path.join(process.argv[1], "electron"), path.join(process.argv[2], "electron"));
fs.writeFileSync(path.join(process.argv[2], "package.json"), fs.readFileSync(path.join(process.argv[1], "package.json")));`,
join(app, "Contents/Resources/app.asar"), shipped], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
const { ownRelayHandlers } = await import(pathToFileURL(join(shipped, "electron/own-relay-ipc.mjs")).href);
const { checkRelayCandidate, checkRelayHealth, checkRelayHosts, checkRelayKey } = await import(pathToFileURL(join(shipped, "electron/relay-check.mjs")).href);
check(!existsSync(join(shipped, "electron/own-relay-ipc.test.mjs")), "read the relay settings code out of the packaged app.asar, without its tests");

/** Opens the packaged app in the throwaway profile, waits for its server to answer, and quits it. */
async function openApp(label: string) {
  const busy = new Set<number>();
  for (const port of [8799, 18799, 28799]) if (await answers(port)) busy.add(port);
  const child = spawn(binary, [`--user-data-dir=${join(home, "user-data")}`, "--use-mock-keychain"], {
    env: { PATH: process.env.PATH ?? "", HOME: home, OMB_DATA_DIR: dataDir, TMPDIR: process.env.TMPDIR ?? tmpdir() }, stdio: "ignore",
  });
  const deadline = Date.now() + 120_000;
  let answered = 0;
  while (!answered && Date.now() < deadline && child.exitCode === null) {
    for (const port of [8799, 18799, 28799]) if (!busy.has(port) && (await answers(port))) answered = port;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  child.kill("SIGTERM");
  await new Promise((resolve) => setTimeout(resolve, 5000));
  try { execFileSync("pkill", ["-9", "-f", `${app}/Contents`]); } catch { /* already gone */ }
  check(answered, `${label}: the packaged app opened in the throwaway profile and answered on ${answered}`);
}
async function answers(port: number) {
  const body = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.text(), () => "");
  return body.includes('"app":"ftbot"');
}

// Two real relays: one holds this computer's public key, one another key. A TLS listener stands in for port 443.
const goodPort = await freePortBlock([0, 1, 2]);
const [wrongPort, tlsPort] = [goodPort + 1, goodPort + 2];
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=relay.invalid", "-addext", "subjectAltName=DNS:relay.invalid",
  "-keyout", join(work, "tls.key"), "-out", join(work, "tls.crt")], { stdio: "ignore" });
const cert = readFileSync(join(work, "tls.crt"));
const listener = tlsServer({ key: readFileSync(join(work, "tls.key")), cert }, (socket) => socket.end());
await new Promise<void>((resolve) => listener.listen(tlsPort, "127.0.0.1", resolve));

const settings = () => handle["companion:relay-settings"]();
let handle = ownRelayHandlers({ dataDir: () => dataDir, e2e: () => null, state: async () => ({}) });
await openApp("first open");
check(!existsSync(join(dataDir, "own-relay.json")), "a generic build sets up no relay: no own-relay.json after the first open");

const first = await settings();
check(first.mode === "unset" && first.hosts.length === 0, "Settings reads the relay as not set up");
check(/^RELAY_TOKEN_KEYS='\{"k1":"[A-Za-z0-9_-]{43}"\}'$/.test(first.serverSetting), "the relay.env line to copy is there before any address is saved");
const privateKey = JSON.parse(readFileSync(join(dataDir, "own-relay-key.json"), "utf8")).privateKey as string;
check(!JSON.stringify(first).includes(privateKey) && (statSync(join(dataDir, "own-relay-key.json")).mode & 0o777) === 0o600,
  "the renderer's view holds no private key, and the key file is 0600");
check(!existsSync(join(dataDir, "own-relay.json")), "making the key set nothing up");

const publicKey = Buffer.from(JSON.parse(first.serverSetting.slice("RELAY_TOKEN_KEYS='".length, -1)).k1, "base64url");
const other = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x!;
const relays = { "good.relay.invalid": await spawnRelay(publicKey, goodPort), "wrongkey.relay.invalid": await spawnRelay(Buffer.from(other, "base64url"), wrongPort) };
const local = (host: string) => relays[host as keyof typeof relays];
const unresolved = (host: string) => {
  const socket = Object.assign(new EventEmitter(), { destroy: () => {} });
  setImmediate(() => socket.emit("error", Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" })));
  return socket;
};
const candidate = (host: string, key: unknown) => checkRelayCandidate(host, key, {
  check: (hosts: string[]) => checkRelayHosts(hosts, {
    // A name with no local relay fails as an unknown name does, with no lookup: a build Mac's DNS may answer anything.
    connect: (options: { host: string }, done: () => void) => local(options.host)
      ? tlsConnect({ host: "127.0.0.1", port: tlsPort, servername: "relay.invalid", ca: cert }, done)
      : unresolved(options.host),
  }),
  health: (name: string) => checkRelayHealth(name, { fetch: (_url: string, init: RequestInit) => fetch(`http://127.0.0.1:${local(name)?.port ?? 9}/healthz`, init) }),
  keyCheck: (name: string, signing: unknown) => checkRelayKey(name, signing, { origin: `ws://127.0.0.1:${local(name)?.port ?? 9}` }),
});
handle = ownRelayHandlers({ dataDir: () => dataDir, e2e: () => null, state: async () => ({}), check: candidate });
const stages = (result: { reach: { ok: boolean; problem: string | null }; relay: { ok: boolean } | null; key: { ok: boolean; problem: string | null } | null }) =>
  [result.reach.ok ? "reached" : result.reach.problem, result.relay ? (result.relay.ok ? "healthy" : "unhealthy") : "-", result.key ? (result.key.ok ? "accepted" : result.key.problem) : "-"].join(" ");

try {
  check((await handle["companion:relay-check"]({}, ["relay.invalid:443"])).invalid === "hostname", "an address with a port is refused before anything is sent");
  const wrong = (await handle["companion:relay-check"]({}, ["wrongkey.relay.invalid"])).hosts[0];
  check(stages(wrong) === "reached healthy refused", `a relay without this computer's key: ${stages(wrong)}`);
  const missing = (await handle["companion:relay-check"]({}, ["missing.relay.invalid"])).hosts[0];
  check(stages(missing) === "dns - -", `a name that does not resolve: ${stages(missing)}`);
  const good = (await handle["companion:relay-check"]({}, ["good.relay.invalid"])).hosts[0];
  check(stages(good) === "reached healthy accepted", `the relay that holds the key: ${stages(good)}, TLS handshake ${good.reach.ms} ms (local)`);
  check((await settings()).mode === "unset", "checking saved nothing");
  check((await handle["companion:relay-save"]({}, ["good.relay.invalid/v1"])).invalid === "hostname" && (await settings()).mode === "unset",
    "a refused save leaves the settings as they were");

  check((await handle["companion:relay-save"]({}, ["good.relay.invalid"])).mode === "custom", "saved good.relay.invalid");
  await openApp("restart");
  check(JSON.stringify((await settings()).hosts) === '["good.relay.invalid"]', "the app kept the saved address across a restart");

  const replaced = await handle["companion:relay-save"]({}, ["second.relay.invalid"]);
  check(replaced.previous.join() === "good.relay.invalid", "replacing it remembers the address before");
  const off = await handle["companion:relay-off"]();
  check(off.mode === "off" && off.hosts.length === 0 && off.previous.join() === "second.relay.invalid", "turned off, with the address kept to put back");
  await openApp("restart while off");
  const stillOff = await settings();
  check(stillOff.mode === "off" && stillOff.hosts.length === 0, "the app kept the relay off across a restart, and filled in no other relay");
  const restored = await handle["companion:relay-save"]({}, stillOff.previous);
  check(restored.mode === "custom" && restored.hosts.join() === "second.relay.invalid", "put the previous address back");

  // Two addresses, then one replaced, then the other order: each time the whole list comes back, the app reopened between.
  const pair = ["good.relay.invalid", "second.relay.invalid"];
  await handle["companion:relay-save"]({}, pair);
  await handle["companion:relay-save"]({}, ["good.relay.invalid", "third.relay.invalid"]);
  await openApp("restart after one of two addresses was replaced");
  await handle["companion:relay-save"]({}, (await settings()).previous);
  check(JSON.stringify((await settings()).hosts) === JSON.stringify(pair), `restored exactly ${pair.join(", ")} after one address was replaced`);
  await handle["companion:relay-save"]({}, [...pair].reverse());
  await handle["companion:relay-save"]({}, (await settings()).previous);
  check(JSON.stringify((await settings()).hosts) === JSON.stringify(pair), `restored exactly ${pair.join(", ")} after their order was changed`);

  // A profile an earlier build wrote: a saved address is kept as it is.
  writeFileSync(join(dataDir, "own-relay.json"), JSON.stringify({ v: 1, hosts: ["earlier.relay.invalid"] }));
  await openApp("open over an earlier build's settings");
  check((await settings()).hosts.join() === "earlier.relay.invalid", "an address an earlier build saved is kept, never replaced by a default");
} finally {
  for (const relay of Object.values(relays)) await relay.stop();
  listener.close();
  rmSync(work, { recursive: true, force: true });
}
