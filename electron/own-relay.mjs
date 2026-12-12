// FTbot's own relay: the person runs relay/ on a server of their own, and this computer signs its own relay tokens
// with a key only it holds. The relay is given the public half (RELAY_TOKEN_KEYS), so no account service is involved.
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export const OWN_RELAY_FILE = "own-relay.json";
export const OWN_RELAY_KEY_FILE = "own-relay-key.json";
export const OWN_RELAY_KID = "k1";
export const MAX_OWN_RELAY_HOSTS = 4;
/** The relay an installed app starts with, until the person sets another with `ftbot relay use` or turns it off. */
export const BUILT_IN_RELAY_HOSTS = ["ccodex.pro"];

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

/** Lowercases and checks `hosts`; throws with a message for the person when one is not a plain hostname. */
export function normalizeOwnRelayHosts(hosts) {
  const normalized = [...new Set(hosts.map((host) => String(host).trim().toLowerCase().replace(/^wss:\/\//, "").replace(/\/$/, "")))];
  if (normalized.length < 1 || normalized.length > MAX_OWN_RELAY_HOSTS) throw new Error(`give 1 to ${MAX_OWN_RELAY_HOSTS} relay hostnames`);
  const bad = normalized.find((host) => !RELAY_HOST.test(host));
  if (bad !== undefined) throw new Error(`"${bad}" is not a hostname such as relay.example.com (no port, path or IP address)`);
  if (!fitsPairingQr(normalized)) throw new Error("these relay hostnames are too long to fit in the pairing QR code; give fewer or shorter ones");
  return normalized;
}

export function writeOwnRelayHosts(dataDir, hosts) {
  const normalized = normalizeOwnRelayHosts(hosts);
  writePrivate(path.join(dataDir, OWN_RELAY_FILE), `${JSON.stringify({ v: 1, hosts: normalized }, null, 2)}\n`);
  return normalized;
}

/** Kept as an empty list rather than deleted, so a built-in relay is not set up again at the next launch. */
export function removeOwnRelayHosts(dataDir) {
  writePrivate(path.join(dataDir, OWN_RELAY_FILE), `${JSON.stringify({ v: 1, hosts: [] }, null, 2)}\n`);
}

/** Saves `hosts` only while this data folder has never had a relay of its own: an older `off` deleted the settings
 * file but kept the key. */
export function seedOwnRelayHosts(dataDir, hosts) {
  if (existsSync(path.join(dataDir, OWN_RELAY_FILE)) || existsSync(path.join(dataDir, OWN_RELAY_KEY_FILE))) return readOwnRelayHosts(dataDir);
  return writeOwnRelayHosts(dataDir, hosts);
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

/** A relay grant shaped like the control plane's, signed here. */
export function mintOwnRelayGrant(key, hosts, nowMs = Date.now()) {
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + OWN_RELAY_TOKEN_TTL_S;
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
