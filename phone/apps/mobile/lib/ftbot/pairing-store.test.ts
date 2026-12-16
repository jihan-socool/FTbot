import { describe, expect, it, vi } from "vitest";

vi.mock("expo-secure-store", () => ({}));

const { parsePairing } = await import("./pairing-store");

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
