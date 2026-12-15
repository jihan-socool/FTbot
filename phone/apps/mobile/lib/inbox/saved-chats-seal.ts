import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import * as SecureStore from "expo-secure-store";
import { fromBase64, toBase64 } from "../ftbot/core/bytes";

const KEY_NAME = "ftbot.saved-chats-key";
const PREFIX = "sealed-v1:";
const NONCE_BYTES = 24;
const TAG_BYTES = 16;
const KEYCHAIN = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
let key: Uint8Array | undefined;

function newKey(): Uint8Array {
  const fresh = crypto.getRandomValues(new Uint8Array(32));
  SecureStore.setItem(KEY_NAME, toBase64(fresh), KEYCHAIN);
  key = fresh;
  return fresh;
}

function savedKey(): Uint8Array | null {
  if (key) return key;
  const stored = SecureStore.getItem(KEY_NAME, KEYCHAIN);
  if (!stored) return null;
  key = fromBase64(stored);
  return key;
}

/** Saved chats are encrypted with a key that never leaves this iPhone's keychain. */
export function sealSavedText(text: string): string {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const sealed = xchacha20poly1305(savedKey() ?? newKey(), nonce).encrypt(new TextEncoder().encode(text));
  const out = new Uint8Array(NONCE_BYTES + sealed.length);
  out.set(nonce);
  out.set(sealed, NONCE_BYTES);
  return PREFIX + toBase64(out);
}

export function sealedLength(plainBytes: number): number {
  return PREFIX.length + 4 * Math.ceil((NONCE_BYTES + plainBytes + TAG_BYTES) / 3);
}

/** Null for text sealed under another key, or not sealed. */
export function openSavedText(text: string): string | null {
  if (!text.startsWith(PREFIX)) return null;
  try {
    const current = savedKey();
    if (!current) return null;
    const bytes = fromBase64(text.slice(PREFIX.length));
    const plain = xchacha20poly1305(current, bytes.subarray(0, NONCE_BYTES)).decrypt(bytes.subarray(NONCE_BYTES));
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

/** A new key, so copies left behind by a failed delete can no longer be read. */
export function forgetSavedKey(): void {
  key = undefined;
  try {
    newKey();
  } catch {
    void SecureStore.deleteItemAsync(KEY_NAME).catch(() => undefined);
  }
}
