// The pairing, kept in the iOS Keychain: the computer's pinned key, its relay host id, this phone's device token and
// the routes to try. Nothing here leaves the phone except the token, inside the encrypted session.
import * as SecureStore from "expo-secure-store";

const KEY = "ftbot.pairing.v1";
const LOCK_KEY = "ftbot.lock.v1";

export interface Pairing {
  /** The computer's name as it gave it while pairing. */
  name: string;
  /** b64u of the computer's transport key, pinned by the QR scan. */
  transportKey: string;
  /** b64u of the relay host id, or null when the computer named no relay. */
  hostId: string | null;
  /** This phone's device token. */
  token: string;
  routes: string[];
  pairedAt: number;
}

/** Names a paired computer in file names and keys: every FTbot computer answers with the same owner and space ids. */
export const computerKey = (pairing: Pick<Pairing, "transportKey">): string => encodeURIComponent(pairing.transportKey);

const options = (): SecureStore.SecureStoreOptions => ({ keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });

export function parsePairing(raw: string): Pairing | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const saved = value as Record<string, unknown>;
  if (typeof saved.token !== "string" || typeof saved.transportKey !== "string") return null;
  const routes = Array.isArray(saved.routes) ? saved.routes.filter((route): route is string => typeof route === "string") : [];
  const hostId = typeof saved.hostId === "string" && saved.hostId ? saved.hostId : null;
  if (routes.length === 0) return null;
  return {
    name: typeof saved.name === "string" && saved.name.trim() ? saved.name : "FTbot",
    transportKey: saved.transportKey,
    hostId,
    token: saved.token,
    routes,
    pairedAt: typeof saved.pairedAt === "number" ? saved.pairedAt : 0,
  };
}

export async function loadPairing(): Promise<Pairing | null> {
  const raw = await SecureStore.getItemAsync(KEY, options());
  return raw ? parsePairing(raw) : null;
}

/** The earlier app's Face ID setting only ever guarded its own pairing, so it goes with any pairing this app saves. */
export async function savePairing(pairing: Pairing): Promise<void> {
  await SecureStore.deleteItemAsync(LOCK_KEY, options());
  await SecureStore.setItemAsync(KEY, JSON.stringify(pairing), options());
}

export const clearPairing = () => SecureStore.deleteItemAsync(KEY, options());

export async function loadLockEnabled(): Promise<boolean> {
  return (await SecureStore.getItemAsync(LOCK_KEY, options())) === "1";
}

export const saveLockEnabled = (enabled: boolean) => SecureStore.setItemAsync(LOCK_KEY, enabled ? "1" : "0", options());

export const clearLockEnabled = () => SecureStore.deleteItemAsync(LOCK_KEY, options());
