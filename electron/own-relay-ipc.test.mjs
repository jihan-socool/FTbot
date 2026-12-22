import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OWN_RELAY_KEY_FILE, readOwnRelaySettings, writeOwnRelayHosts } from "./own-relay.mjs";
import { ownRelayHandlers } from "./own-relay-ipc.mjs";

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "own-relay-ipc-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function handlers(check = vi.fn(async (host) => ({ host, reach: { host, ok: true, ms: 1, problem: null }, relay: null, key: null }))) {
  const prime = vi.fn(async () => {});
  const relayOff = vi.fn(async () => {});
  const handle = ownRelayHandlers({ dataDir: () => dir, e2e: () => ({ prime, relayOff }), state: async () => ({}), check });
  return { handle, prime, relayOff, check };
}

describe("the relay settings the renderer can reach", () => {
  it("shows the relay.env line before any address, and never the private key", async () => {
    const { handle } = handlers();
    const view = await handle["companion:relay-settings"]();
    expect(view).toMatchObject({ mode: "unset", hosts: [], previous: [] });
    expect(view.serverSetting).toMatch(/^RELAY_TOKEN_KEYS='\{"k1":"[A-Za-z0-9_-]{43}"\}'$/);
    const { privateKey } = JSON.parse(readFileSync(join(dir, OWN_RELAY_KEY_FILE), "utf8"));
    expect(JSON.stringify(view)).not.toContain(privateKey);
  });

  it("checks addresses without saving them, with this computer's key, and names a bad one", async () => {
    writeOwnRelayHosts(dir, ["relay.example.com"]);
    const { handle, check, prime } = handlers();
    await expect(handle["companion:relay-check"]({}, ["https://relay.example.com:443/"])).resolves.toEqual({ invalid: "hostname" });
    await expect(handle["companion:relay-check"]({}, [])).resolves.toEqual({ invalid: "count" });
    const answer = await handle["companion:relay-check"]({}, ["New.Example.com", "backup.example.com"]);
    expect(answer.hosts.map((result) => result.host)).toEqual(["new.example.com", "backup.example.com"]);
    expect(check.mock.calls[0][1].hostId).toBeInstanceOf(Buffer);
    expect(readOwnRelaySettings(dir)).toEqual({ mode: "custom", hosts: ["relay.example.com"], previous: [] });
    expect(prime).not.toHaveBeenCalled();
  });

  it("keeps the working address when a save is refused, and applies a good one at once", async () => {
    writeOwnRelayHosts(dir, ["relay.example.com"]);
    const { handle, prime } = handlers();
    const refused = await handle["companion:relay-save"]({}, ["relay.example.com/v1"]);
    expect(refused).toMatchObject({ mode: "custom", hosts: ["relay.example.com"], invalid: "hostname" });
    expect(prime).not.toHaveBeenCalled();
    const saved = await handle["companion:relay-save"]({}, ["new.example.com"]);
    expect(saved).toMatchObject({ mode: "custom", hosts: ["new.example.com"], previous: ["relay.example.com"] });
    expect(prime).toHaveBeenCalledTimes(1);
  });

  it("restores exactly the list before the last change, after the app was opened again", async () => {
    const first = ["a.example.com", "b.example.com"];
    const reopened = () => handlers().handle;
    for (const next of [["a.example.com", "c.example.com"], ["b.example.com", "a.example.com"]]) {
      await reopened()["companion:relay-save"]({}, first);
      await reopened()["companion:relay-save"]({}, next);
      const { previous } = await reopened()["companion:relay-settings"]();
      expect(previous).toEqual(first);
      expect(await reopened()["companion:relay-save"]({}, previous)).toMatchObject({ mode: "custom", hosts: first });
    }
  });

  it("turns off without another relay, keeps the address to put back, and survives a restart", async () => {
    writeOwnRelayHosts(dir, ["relay.example.com"]);
    const { handle, relayOff } = handlers();
    expect(await handle["companion:relay-off"]()).toMatchObject({ mode: "off", hosts: [], previous: ["relay.example.com"] });
    expect(relayOff).toHaveBeenCalledTimes(1);
    // A new process (the app opened again, or a new version) reads the same choice.
    expect(await ownRelayHandlers({ dataDir: () => dir, e2e: () => null, state: async () => ({}) })["companion:relay-settings"]())
      .toMatchObject({ mode: "off", hosts: [], previous: ["relay.example.com"] });
  });
});
