import type { Pairing } from "./pairing-store";

export const FTBOT_SESSION_MARKER = "ftbot-paired";

export interface PairedSessionStore {
  loadPairing(): Promise<Pairing | null>;
  loadSessionToken(): Promise<string>;
  saveSessionToken(token: string): Promise<void>;
  clearSessionToken(): Promise<unknown>;
}

export async function reconcilePairedSession(store: PairedSessionStore): Promise<Pairing | null> {
  const [pairing, token] = await Promise.all([store.loadPairing(), store.loadSessionToken()]);
  if (pairing && token !== FTBOT_SESSION_MARKER) await store.saveSessionToken(FTBOT_SESSION_MARKER);
  if (!pairing && token === FTBOT_SESSION_MARKER) await store.clearSessionToken();
  return pairing;
}
