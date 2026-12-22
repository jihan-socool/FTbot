import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { verifyRelayToken } from "../companion/src/e2e/credentials.ts";
import { descriptorFor, encodeDescriptor, parseDescriptor } from "../companion/src/e2e/descriptor.ts";
import { generateKeyPair } from "../companion/src/e2e/noise.ts";
import {
  OWN_RELAY_FILE, OWN_RELAY_KEY_FILE, mintOwnRelayGrant, normalizeOwnRelayHosts, ownRelayGrant, ownRelayKey, ownRelayTokenKeys,
  mintOwnRelayProbe, ownRelayServerSetting, readOwnRelayHosts, readOwnRelaySettings, removeOwnRelayHosts, writeOwnRelayHosts,
} from "../electron/own-relay.mjs";
import { validRelayGrant } from "../electron/relay-token.mjs";
import { parseArgs } from "./cli.ts";
import { runRelay } from "./cli-own-relay.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "own-relay-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const publicKeys = (dataDir: string) => new Map(Object.entries(JSON.parse(ownRelayTokenKeys(ownRelayKey(dataDir))) as Record<string, string>)
  .map(([kid, x]) => [kid, Buffer.from(x, "base64url")]));

describe("a relay of the person's own", () => {
  it("takes plain hostnames only", () => {
    expect(normalizeOwnRelayHosts(["Relay.Example.com", "wss://r2.example.org/", "relay.example.com"])).toEqual(["relay.example.com", "r2.example.org"]);
    for (const bad of ["relay.example.com:443", "192.0.2.1", "localhost", "relay.example.com/v1", "-relay.example.com", "relay_1.example.com"]) {
      expect(() => normalizeOwnRelayHosts([bad]), bad).toThrow(/not a hostname/);
    }
    expect(() => normalizeOwnRelayHosts([])).toThrow(/1 to 4/);
    expect(() => normalizeOwnRelayHosts(["a.example.com", "b.example.com", "c.example.com", "d.example.com", "e.example.com"])).toThrow(/1 to 4/);
    const long = (first: string) => `${first}${"a".repeat(62)}.${"b".repeat(63)}.${"c".repeat(63)}.example.com`;
    expect(() => normalizeOwnRelayHosts(["w", "x", "y", "z"].map(long))).toThrow(/pairing QR code/);
    expect(normalizeOwnRelayHosts([long("w")])).toEqual([long("w")]);
  });

  it("is off until set up, and off again once removed", () => {
    expect(ownRelayGrant(dir)).toBeNull();
    writeOwnRelayHosts(dir, ["relay.example.com"]);
    expect(readOwnRelayHosts(dir)).toEqual(["relay.example.com"]);
    expect(ownRelayGrant(dir)?.nodes).toEqual(["relay.example.com"]);
    removeOwnRelayHosts(dir);
    expect(ownRelayGrant(dir)).toBeNull();
  });

  it("is not set up until the person sets one; no address is filled in for them", () => {
    expect(readOwnRelaySettings(dir)).toEqual({ mode: "unset", hosts: [], previous: [] });
    // Making the key, to give the relay its public half first, sets nothing up.
    ownRelayServerSetting(dir);
    expect(readOwnRelaySettings(dir).mode).toBe("unset");
    expect(ownRelayGrant(dir)).toBeNull();
  });

  it("keeps a relay turned off as off, and the address before it, until the person sets one again", () => {
    writeOwnRelayHosts(dir, ["relay.example.com", "relay2.example.com"]);
    expect(readOwnRelaySettings(dir)).toEqual({ mode: "custom", hosts: ["relay.example.com", "relay2.example.com"], previous: [] });
    removeOwnRelayHosts(dir);
    expect(readOwnRelaySettings(dir)).toEqual({ mode: "off", hosts: [], previous: ["relay.example.com", "relay2.example.com"] });
    expect(ownRelayGrant(dir)).toBeNull();
    expect(JSON.parse(readFileSync(join(dir, OWN_RELAY_FILE), "utf8")).hosts).toEqual([]);
    writeOwnRelayHosts(dir, readOwnRelaySettings(dir).previous);
    expect(readOwnRelaySettings(dir)).toEqual({ mode: "custom", hosts: ["relay.example.com", "relay2.example.com"], previous: [] });
  });

  it("remembers the address a new one replaced, so it can be put back", () => {
    writeOwnRelayHosts(dir, ["old.example.com"]);
    writeOwnRelayHosts(dir, ["new.example.com"]);
    expect(readOwnRelaySettings(dir)).toEqual({ mode: "custom", hosts: ["new.example.com"], previous: ["old.example.com"] });
    // Saving the same address again keeps what was before it.
    writeOwnRelayHosts(dir, ["new.example.com"]);
    expect(readOwnRelaySettings(dir).previous).toEqual(["old.example.com"]);
  });

  it.each([
    ["one address replaced", ["a.example.com", "c.example.com"]],
    ["the order changed", ["b.example.com", "a.example.com"]],
    ["one address removed", ["b.example.com"]],
    ["one address added", ["a.example.com", "b.example.com", "c.example.com"]],
  ])("puts back the whole list in its order: %s", (_name, next) => {
    const first = ["a.example.com", "b.example.com"];
    writeOwnRelayHosts(dir, first);
    writeOwnRelayHosts(dir, next);
    expect(readOwnRelaySettings(dir)).toEqual({ mode: "custom", hosts: next, previous: first });
    writeOwnRelayHosts(dir, readOwnRelaySettings(dir).previous);
    expect(readOwnRelaySettings(dir)).toEqual({ mode: "custom", hosts: first, previous: next });
  });

  it("names what is wrong with an address in one word a screen can say", () => {
    const problem = (hosts: string[]) => { try { normalizeOwnRelayHosts(hosts); return null; } catch (error) { return (error as { problem?: string }).problem; } };
    expect(problem(["relay.example.com:443"])).toBe("hostname");
    expect(problem([])).toBe("count");
    expect(problem(["relay.example.com"])).toBeNull();
  });

  it("signs a probe the relay verifies, under a host id that is never this computer's", () => {
    const key = ownRelayKey(dir);
    const probe = mintOwnRelayProbe(key);
    const verified = verifyRelayToken(probe, publicKeys(dir), Math.floor(Date.now() / 1000));
    if (!verified.ok) throw new Error(`the relay refuses the probe: ${verified.error}`);
    expect(verified.claims.hid).not.toBe(key.hostId.toString("base64url"));
    expect(verified.claims.exp - verified.claims.iat).toBe(300);
  });

  it("gives the relay.env line with only the public half of the key", () => {
    const line = ownRelayServerSetting(dir);
    expect(line).toMatch(/^RELAY_TOKEN_KEYS='\{"k1":"[A-Za-z0-9_-]{43}"\}'$/);
    expect(line).not.toContain(JSON.parse(readFileSync(join(dir, OWN_RELAY_KEY_FILE), "utf8")).privateKey);
  });

  it("ignores a hand-edited settings file with a host that is not a plain hostname", () => {
    writeFileSync(join(dir, OWN_RELAY_FILE), JSON.stringify({ v: 1, hosts: ["relay.example.com", "evil.example.com:8443"] }));
    expect(readOwnRelayHosts(dir)).toEqual([]);
  });

  it("keeps the first hosts that fit the pairing QR from a list saved before the limit", () => {
    const long = ["w", "x", "y", "z"].map((first) => `${first}${"a".repeat(62)}.${"b".repeat(63)}.${"c".repeat(63)}.example.com`);
    writeFileSync(join(dir, OWN_RELAY_FILE), JSON.stringify({ v: 1, hosts: long }));
    const kept = readOwnRelayHosts(dir);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(long.length);
    expect(kept).toEqual(long.slice(0, kept.length));
    expect(() => normalizeOwnRelayHosts(kept)).not.toThrow();
    expect(ownRelayGrant(dir)?.nodes).toEqual(kept);
  });

  it("keeps one private signing key and host id, readable by this user only", () => {
    const first = ownRelayKey(dir);
    const second = ownRelayKey(dir);
    expect(second.hostId.equals(first.hostId)).toBe(true);
    expect(ownRelayTokenKeys(second)).toBe(ownRelayTokenKeys(first));
    if (process.platform !== "win32") expect(statSync(join(dir, OWN_RELAY_KEY_FILE)).mode & 0o777).toBe(0o600);
    expect(ownRelayTokenKeys(first)).not.toContain(JSON.parse(readFileSync(join(dir, OWN_RELAY_KEY_FILE), "utf8")).privateKey);
  });

  it("refuses a damaged key file rather than making a new key that would strand paired phones", () => {
    writeFileSync(join(dir, OWN_RELAY_KEY_FILE), JSON.stringify({ v: 1, privateKey: "nope", hostId: "short" }));
    expect(() => ownRelayKey(dir)).toThrow(/not an FTbot relay key/);
  });

  it("signs grants the relay verifies and the token service and pairing descriptor accept", () => {
    const now = Date.parse("2026-12-02T10:00:00Z");
    const key = ownRelayKey(dir);
    const grant = mintOwnRelayGrant(key, ["relay.example.com"], now);
    expect(validRelayGrant(grant)).toEqual(grant);
    expect(grant).toMatchObject({ hostId: key.hostId.toString("base64url"), expiresAt: now + 12 * 3_600_000, refreshAfter: now + 3_600_000 });
    const verified = verifyRelayToken(grant.token, publicKeys(dir), now / 1000);
    expect(verified).toMatchObject({ ok: true });
    // Another computer's key does not open this relay.
    const other = mkdtempSync(join(tmpdir(), "own-relay-other-"));
    try {
      expect(verifyRelayToken(grant.token, publicKeys(other), now / 1000)).toMatchObject({ ok: false, error: "signature" });
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
    expect(verifyRelayToken(grant.token, publicKeys(dir), now / 1000 + 12 * 3600)).toMatchObject({ ok: false, error: "expired" });
  });

  it("is set up with ftbot relay use, shown with status, and turned off with off", () => {
    const lines: string[] = [];
    const io = { log: (line: string) => lines.push(line), error: (line: string) => lines.push(`error: ${line}`) };
    const run = (...args: string[]) => {
      const options = parseArgs(["relay", ...args, "--data-dir", dir]);
      if ("error" in options) throw new Error(options.error);
      expect(options.dataDir).toBe(dir);
      return runRelay(options.relayArgs ?? [], options.dataDir, io);
    };
    expect(run()).toBe(2);
    expect(lines.at(-1)).toMatch(/^error: relay needs one of/);
    expect(run("use")).toBe(2);
    expect(run("status")).toBe(1);
    expect(run("use", "relay.example.com:443")).toBe(2);
    expect(lines.at(-1)).toMatch(/^error: .*not a hostname/);
    expect(run("use", "relay.example.com")).toBe(0);
    expect(lines.join("\n")).toContain(`RELAY_TOKEN_KEYS='${ownRelayTokenKeys(ownRelayKey(dir))}'`);
    expect(run("status")).toBe(0);
    expect(run("off")).toBe(0);
    expect(readOwnRelayHosts(dir)).toEqual([]);
  });

  it("puts the person's relay in the pairing descriptor phones read", () => {
    const grant = mintOwnRelayGrant(ownRelayKey(dir), ["relay.example.com"]);
    const descriptor = descriptorFor(generateKeyPair().publicKey, { hostId: Buffer.from(grant.hostId, "base64url"), nodes: grant.nodes });
    expect(parseDescriptor(encodeDescriptor(descriptor))).toMatchObject({ outcome: "ok", descriptor: { h: grant.hostId, r: ["relay.example.com"] } });
  });

  it("runs straight from a checkout with plain node, in the desktop app's data folder", () => {
    const script = fileURLToPath(new URL("./cli-own-relay.ts", import.meta.url));
    const run = (...args: string[]) => spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", script, ...args], {
      env: { PATH: process.env.PATH ?? "", OMB_DATA_DIR: dir }, encoding: "utf8",
    });
    const used = run("use", "relay.example.com");
    expect(used.status).toBe(0);
    expect(used.stdout).toContain(`RELAY_TOKEN_KEYS='${ownRelayTokenKeys(ownRelayKey(dir))}'`);
    expect(readOwnRelayHosts(dir)).toEqual(["relay.example.com"]);
    expect(run("use", "relay.example.com:443").status).toBe(2);
    expect(run("off").status).toBe(0);
    expect(run("status").status).toBe(1);
  });
});
