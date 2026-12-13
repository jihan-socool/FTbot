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

const options = (): SecureStore.SecureStoreOptions => ({ keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });

export async function loadPairing(): Promise<Pairing | null> {
  const raw = await SecureStore.getItemAsync(KEY, options());
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Pairing;
    return typeof value.token === "string" && typeof value.transportKey === "string" && Array.isArray(value.routes) ? value : null;
  } catch {
    return null;
  }
}

export const savePairing = (pairing: Pairing) => SecureStore.setItemAsync(KEY, JSON.stringify(pairing), options());

export const clearPairing = () => SecureStore.deleteItemAsync(KEY, options());

export async function loadLockEnabled(): Promise<boolean> {
  return (await SecureStore.getItemAsync(LOCK_KEY, options())) === "1";
}

export const saveLockEnabled = (enabled: boolean) => SecureStore.setItemAsync(LOCK_KEY, enabled ? "1" : "0", options());
