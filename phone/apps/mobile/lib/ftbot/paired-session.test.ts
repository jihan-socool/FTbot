import { describe, expect, it, vi } from "vitest";
import { FTBOT_SESSION_MARKER, reconcilePairedSession } from "./paired-session";
import type { Pairing } from "./pairing-store";

const pairing: Pairing = { name: "Mac", transportKey: "key", hostId: null, token: "device", routes: ["ws://mac"], pairedAt: 1 };

function store(saved: Pairing | null, token: string, locked = false) {
  return {
    loadPairing: vi.fn(async () => saved),
    loadLockEnabled: vi.fn(async () => locked),
    forgetLockedPairing: vi.fn(async () => undefined),
    loadSessionToken: vi.fn(async () => token),
    saveSessionToken: vi.fn(async () => undefined),
    clearSessionToken: vi.fn(async () => true),
  };
}

describe("the session follows the saved pairing", () => {
  it("lets a pairing from the earlier FTbot app in without signing in", async () => {
    const saved = store(pairing, "");
    await expect(reconcilePairedSession(saved)).resolves.toEqual(pairing);
    expect(saved.saveSessionToken).toHaveBeenCalledWith(FTBOT_SESSION_MARKER);
  });

  it("makes a pairing the earlier app kept behind Face ID pair again", async () => {
    const saved = store(pairing, "", true);
    await expect(reconcilePairedSession(saved)).resolves.toBeNull();
    expect(saved.forgetLockedPairing).toHaveBeenCalled();
    expect(saved.saveSessionToken).not.toHaveBeenCalled();
  });

  it("ends the session of a locked pairing", async () => {
    const saved = store(pairing, FTBOT_SESSION_MARKER, true);
    await expect(reconcilePairedSession(saved)).resolves.toBeNull();
    expect(saved.clearSessionToken).toHaveBeenCalled();
  });

  it("keeps a pairing whose lock was off", async () => {
    const saved = store(pairing, FTBOT_SESSION_MARKER, false);
    await expect(reconcilePairedSession(saved)).resolves.toEqual(pairing);
    expect(saved.forgetLockedPairing).not.toHaveBeenCalled();
  });

  it("leaves a matching session alone", async () => {
    const saved = store(pairing, FTBOT_SESSION_MARKER);
    await reconcilePairedSession(saved);
    expect(saved.saveSessionToken).not.toHaveBeenCalled();
    expect(saved.clearSessionToken).not.toHaveBeenCalled();
  });

  it("ends a paired session whose pairing is gone", async () => {
    const saved = store(null, FTBOT_SESSION_MARKER);
    await expect(reconcilePairedSession(saved)).resolves.toBeNull();
    expect(saved.clearSessionToken).toHaveBeenCalled();
  });

  it("keeps a server session when nothing is paired", async () => {
    const saved = store(null, "server-token");
    await reconcilePairedSession(saved);
    expect(saved.clearSessionToken).not.toHaveBeenCalled();
    expect(saved.saveSessionToken).not.toHaveBeenCalled();
  });

  it("fails when the Keychain cannot be read, so startup can offer a way out", async () => {
    const saved = store(null, "");
    saved.loadPairing.mockRejectedValue(new Error("User interaction is not allowed."));
    await expect(reconcilePairedSession(saved)).rejects.toThrow("User interaction is not allowed.");
  });
});
