import { describe, expect, it, vi } from "vitest";

const keychain = new Map<string, string>();
vi.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: async (key: string) => keychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void keychain.set(key, value),
  deleteItemAsync: async (key: string) => void keychain.delete(key),
}));

const { loadLockEnabled, parsePairing, saveLockEnabled, savePairing } = await import("./pairing-store");

describe("the earlier app's Face ID setting", () => {
  it("does not outlive a pairing this app saves", async () => {
    await saveLockEnabled(true);
    await savePairing({ name: "Mac", transportKey: "k", hostId: null, token: "t", routes: ["ws://a"], pairedAt: 1 });
    await expect(loadLockEnabled()).resolves.toBe(false);
  });
});

describe("a saved pairing", () => {
  it("reads one saved by the earlier FTbot app", () => {
    const raw = JSON.stringify({ name: "Mac mini", transportKey: "k", hostId: "h", token: "t", routes: ["ws://a"], pairedAt: 5 });
    expect(parsePairing(raw)).toEqual({ name: "Mac mini", transportKey: "k", hostId: "h", token: "t", routes: ["ws://a"], pairedAt: 5 });
  });

  it("fills in what an older record left out", () => {
    expect(parsePairing(JSON.stringify({ transportKey: "k", token: "t", routes: ["ws://a"] }))).toEqual({
      name: "FTbot",
      transportKey: "k",
      hostId: null,
      token: "t",
      routes: ["ws://a"],
      pairedAt: 0,
    });
  });

  it("drops a record it cannot dial or authenticate with", () => {
    expect(parsePairing("not json")).toBeNull();
    expect(parsePairing(JSON.stringify({ transportKey: "k", routes: ["ws://a"] }))).toBeNull();
    expect(parsePairing(JSON.stringify({ transportKey: "k", token: "t", routes: [] }))).toBeNull();
    expect(parsePairing(JSON.stringify({ transportKey: "k", token: "t", hostId: "h", routes: [] }))).toBeNull();
  });
});
