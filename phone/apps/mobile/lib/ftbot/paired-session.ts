import type { Pairing } from "./pairing-store";

export const FTBOT_SESSION_MARKER = "ftbot-paired";

export interface PairedSessionStore {
  loadPairing(): Promise<Pairing | null>;
  loadLockEnabled(): Promise<boolean>;
  forgetLockedPairing(): Promise<unknown>;
  loadSessionToken(): Promise<string>;
  saveSessionToken(token: string): Promise<void>;
  clearSessionToken(): Promise<unknown>;
}

export async function reconcilePairedSession(store: PairedSessionStore): Promise<Pairing | null> {
  const [saved, token, locked] = await Promise.all([store.loadPairing(), store.loadSessionToken(), store.loadLockEnabled()]);
  // This app has no Face ID lock, so a pairing the earlier app kept behind one must not open without scanning again.
  const pairing = saved && locked ? null : saved;
  if (saved && locked) await store.forgetLockedPairing();
  if (pairing && token !== FTBOT_SESSION_MARKER) await store.saveSessionToken(FTBOT_SESSION_MARKER);
  if (!pairing && token === FTBOT_SESSION_MARKER) await store.clearSessionToken();
  return pairing;
}
