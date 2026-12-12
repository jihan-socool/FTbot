// Messages not yet confirmed by the computer, kept in the iOS Keychain for the pairing that wrote them, so a message
// typed before the app closed can be sent again with its sendId and the computer keeps one.
import * as SecureStore from "expo-secure-store";

import { restoredOutbox, type Outgoing } from "./model.ts";
import type { Pairing } from "./pairing-store.ts";

const KEY = "ftbot.outbox.v1";

const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export const outboxOwner = (pairing: Pairing) => `${pairing.transportKey}:${pairing.pairedAt}`;

export async function loadOutbox(owner: string): Promise<Outgoing[]> {
  const raw = await SecureStore.getItemAsync(KEY, options);
  if (!raw) return [];
  try {
    const saved = JSON.parse(raw) as { owner?: unknown; items?: unknown };
    return saved.owner === owner ? restoredOutbox(saved.items) : [];
  } catch {
    return [];
  }
}

export function saveOutbox(owner: string, outbox: Outgoing[]): Promise<void> {
  if (!outbox.length) return SecureStore.deleteItemAsync(KEY, options);
  const items = outbox.map(({ sendId, botId, groupId, threadId, text, at }) => ({ sendId, botId, ...(groupId ? { groupId } : {}), threadId, text, at }));
  return SecureStore.setItemAsync(KEY, JSON.stringify({ owner, items }), options);
}

export const clearOutbox = () => SecureStore.deleteItemAsync(KEY, options);
