// FTbot's own relay: the person runs relay/ on a server of their own, and this computer signs its own relay tokens
// with a key only it holds. The relay is given the public half (RELAY_TOKEN_KEYS), so no account service is involved.
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export const OWN_RELAY_FILE = "own-relay.json";
export const OWN_RELAY_KEY_FILE = "own-relay-key.json";
export const OWN_RELAY_KID = "k1";
export const MAX_OWN_RELAY_HOSTS = 4;

/** Matches relay/src/token.ts TOKEN_LIFETIME_S; the relay refuses a token that claims to live longer. */
export const OWN_RELAY_TOKEN_TTL_S = 12 * 60 * 60;
export const OWN_RELAY_REFRESH_AFTER_S = 60 * 60;

/** A lowercase DNS name with a dot and a letter-only last label, so never an IP address, a port or a path. */
export const RELAY_HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** companion/src/e2e/descriptor.ts MAX_DESCRIPTOR_CHARS: phones refuse a pairing QR whose `e2e` value is longer. */
const MAX_DESCRIPTOR_CHARS = 1024;

const b64u = (bytes) => Buffer.from(bytes).toString("base64url");

const fitsPairingQr = (hosts) =>
  b64u(Buffer.from(JSON.stringify({ v: 1, k: "k".repeat(87), h: "h".repeat(22), r: hosts }), "utf8")).length <= MAX_DESCRIPTOR_CHARS;

function writePrivate(file, text) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(temp, text, { mode: 0o600 });
  renameSync(temp, file);
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** The relay hostnames to use, in order; an empty list when the person has not set up a relay of their own. A list
 * saved before the QR limit keeps its first hosts that fit, so paired phones keep a relay and new ones can pair. */
export function readOwnRelayHosts(dataDir) {
  const document = readJson(path.join(dataDir, OWN_RELAY_FILE));
  if (!document || document.v !== 1 || !Array.isArray(document.hosts)) return [];
  const hosts = document.hosts.filter((host) => typeof host === "string" && RELAY_HOST.test(host));
  if (hosts.length !== document.hosts.length || hosts.length > MAX_OWN_RELAY_HOSTS) return [];
  let fitting = hosts;
  while (fitting.length > 0 && !fitsPairingQr(fitting)) fitting = fitting.slice(0, -1);
  return fitting;
}

const hostsProblem = (message, problem) => Object.assign(new Error(message), { problem });

/** Lowercases and checks `hosts`; throws with a message for the person, and `problem` ("count", "hostname" or "qr")
 * for a screen to word, when they are not 1 to 4 plain hostnames that fit the pairing QR code. */
export function normalizeOwnRelayHosts(hosts) {
  const normalized = [...new Set(hosts.map((host) => String(host).trim().toLowerCase().replace(/^wss:\/\//, "").replace(/\/$/, "")))];
  if (normalized.length < 1 || normalized.length > MAX_OWN_RELAY_HOSTS) throw hostsProblem(`give 1 to ${MAX_OWN_RELAY_HOSTS} relay hostnames`, "count");
  const bad = normalized.find((host) => !RELAY_HOST.test(host));
  if (bad !== undefined) throw hostsProblem(`"${bad}" is not a hostname such as relay.example.com (no port, path or IP address)`, "hostname");
  if (!fitsPairingQr(normalized)) throw hostsProblem("these relay hostnames are too long to fit in the pairing QR code; give fewer or shorter ones", "qr");
  return normalized;
}

const savedHosts = (value) => (Array.isArray(value) && value.every((host) => typeof host === "string" && RELAY_HOST.test(host)) ? value : []);

/** The same hosts in the same order: phones try them in order, so another order is another setting. */
const sameHosts = (a, b) => a.join(",") === b.join(",");

/** How the relay of this computer's own stands. `unset`: never set up (no default ever fills it in). `custom`: `hosts`
 * are in use. `off`: turned off on purpose, kept so, across restarts and upgrades. `previous`: the whole list in use
 * before the last change, in its order, so exactly that can be put back. */
export function readOwnRelaySettings(dataDir) {
  const document = readJson(path.join(dataDir, OWN_RELAY_FILE));
  const hosts = readOwnRelayHosts(dataDir);
  const saved = document?.v === 1 && Array.isArray(document.hosts);
  const mode = hosts.length > 0 ? "custom" : saved && document.hosts.length === 0 ? "off" : "unset";
  const before = savedHosts(document?.previous);
  return { mode, hosts, previous: sameHosts(before, hosts) ? [] : before };
}

function saveOwnRelay(dataDir, hosts) {
  const { hosts: current, previous } = readOwnRelaySettings(dataDir);
  const before = current.length > 0 && !sameHosts(current, hosts) ? current : previous;
  const document = { v: 1, hosts, ...(before.length > 0 ? { previous: before } : {}) };
  writePrivate(path.join(dataDir, OWN_RELAY_FILE), `${JSON.stringify(document, null, 2)}\n`);
}

export function writeOwnRelayHosts(dataDir, hosts) {
  const normalized = normalizeOwnRelayHosts(hosts);
  saveOwnRelay(dataDir, normalized);
  return normalized;
}

/** Turned off, as an empty list rather than no file: a relay turned off stays off, and the hosts before are kept. */
export function removeOwnRelayHosts(dataDir) {
  saveOwnRelay(dataDir, []);
}

function parseKey(document) {
  if (!document || document.v !== 1 || typeof document.privateKey !== "string" || typeof document.hostId !== "string") return null;
  const hostId = Buffer.from(document.hostId, "base64url");
  if (hostId.length !== 16 || b64u(hostId) !== document.hostId) return null;
  try {
    const privateKey = createPrivateKey({ key: Buffer.from(document.privateKey, "base64url"), format: "der", type: "pkcs8" });
    if (privateKey.asymmetricKeyType !== "ed25519") return null;
    return { privateKey, hostId };
  } catch {
    return null;
  }
}

/** This computer's relay signing key and host id, made the first time. Security invariant: the private key never
 * leaves this file; only its public half goes to the relay. */
export function ownRelayKey(dataDir) {
  const file = path.join(dataDir, OWN_RELAY_KEY_FILE);
  if (existsSync(file)) {
    const key = parseKey(readJson(file));
    if (!key) throw new Error(`${file} is not an FTbot relay key`);
    return key;
  }
  const { privateKey } = generateKeyPairSync("ed25519");
  const hostId = randomBytes(16);
  writePrivate(file, `${JSON.stringify({ v: 1, privateKey: b64u(privateKey.export({ format: "der", type: "pkcs8" })), hostId: b64u(hostId) })}\n`);
  return { privateKey, hostId };
}

/** The value for the relay server's RELAY_TOKEN_KEYS. */
export function ownRelayTokenKeys(key) {
  const { x } = createPublicKey(key.privateKey).export({ format: "jwk" });
  return JSON.stringify({ [OWN_RELAY_KID]: x });
}

/** The line for the relay server's relay.env, with the public half of this computer's key. */
export const ownRelayServerSetting = (dataDir) => `RELAY_TOKEN_KEYS='${ownRelayTokenKeys(ownRelayKey(dataDir))}'`;

/** A token under a throwaway host id: the relay answers it with `hello` only when it holds this computer's public key,
 * and the host it names is never this computer's, so asking never takes the place of this computer's own connection. */
export function mintOwnRelayProbe(key, nowMs = Date.now()) {
  return mintOwnRelayGrant({ ...key, hostId: randomBytes(16) }, [], nowMs, 5 * 60).token;
}

/** A relay grant shaped like the control plane's, signed here. */
export function mintOwnRelayGrant(key, hosts, nowMs = Date.now(), lifetimeS = OWN_RELAY_TOKEN_TTL_S) {
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + lifetimeS;
  const hid = b64u(key.hostId);
  const body = b64u(Buffer.from(JSON.stringify({ v: 1, kid: OWN_RELAY_KID, hid, iid: "ftbot-own-relay", iat, exp }), "utf8"));
  const token = `${body}.${b64u(sign(null, Buffer.from(body, "ascii"), key.privateKey))}`;
  return { token, hostId: hid, nodes: [...hosts], expiresAt: exp * 1000, refreshAfter: (iat + OWN_RELAY_REFRESH_AFTER_S) * 1000 };
}

/** A grant for the person's own relay, or null when none is set up. Read at every refresh, so a change applies then. */
export function ownRelayGrant(dataDir, nowMs = Date.now()) {
  const hosts = readOwnRelayHosts(dataDir);
  return hosts.length ? mintOwnRelayGrant(ownRelayKey(dataDir), hosts, nowMs) : null;
}
