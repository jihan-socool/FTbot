// Unsent text per conversation, kept in the iOS Keychain for the pairing that wrote it, so a half-typed message
// survives leaving the chat or the app closing. A draft is only ever put back in the box, never sent by itself.
import * as SecureStore from "expo-secure-store";
import { useEffect, useRef, useState } from "react";

const KEY = "ftbot.drafts.v1";
const MAX_DRAFTS = 40;
const MAX_CHARS = 8000;

const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

let cache: { owner: string; drafts: Promise<Record<string, string>> } | null = null;
let writing: Promise<void> = Promise.resolve();

async function read(owner: string): Promise<Record<string, string>> {
  const raw = await SecureStore.getItemAsync(KEY, options).catch(() => null);
  if (!raw) return {};
  try {
    const saved = JSON.parse(raw) as { owner?: unknown; drafts?: unknown };
    if (saved.owner !== owner || !saved.drafts || typeof saved.drafts !== "object") return {};
    return Object.fromEntries(Object.entries(saved.drafts).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1] !== ""));
  } catch {
    return {};
  }
}

export function loadDrafts(owner: string): Promise<Record<string, string>> {
  if (cache?.owner !== owner) cache = { owner, drafts: read(owner) };
  return cache.drafts;
}

/** The drafts with `key` set to `text` (dropped when empty), newest last, the oldest let go past the limit. */
export function withDraft(drafts: Record<string, string>, key: string, text: string): Record<string, string> {
  const { [key]: _old, ...rest } = drafts;
  const next = text ? { ...rest, [key]: text.slice(0, MAX_CHARS) } : rest;
  return Object.fromEntries(Object.entries(next).slice(-MAX_DRAFTS));
}

export function saveDraft(owner: string, key: string, text: string): void {
  const drafts = loadDrafts(owner).then((current) => withDraft(current, key, text));
  cache = { owner, drafts };
  writing = writing.then(async () => {
    const next = await drafts;
    if (cache?.owner !== owner) return;
    await (Object.keys(next).length
      ? SecureStore.setItemAsync(KEY, JSON.stringify({ owner, drafts: next }), options)
      : SecureStore.deleteItemAsync(KEY, options));
  }).catch(() => {});
}

export function clearDrafts(): Promise<void> {
  cache = null;
  writing = writing.then(() => SecureStore.deleteItemAsync(KEY, options)).catch(() => {});
  return writing;
}

/** One conversation's draft: read back when the screen opens, saved as it changes. */
export function useDraft(owner: string | null, key: string | null): [string, (text: string) => void] {
  const [text, setText] = useState("");
  const typed = useRef(false);
  useEffect(() => {
    typed.current = false;
    setText("");
    if (!owner || !key) return;
    let current = true;
    void loadDrafts(owner).then((drafts) => {
      if (current && !typed.current) setText(drafts[key] ?? "");
    });
    return () => {
      current = false;
    };
  }, [owner, key]);
  const set = (next: string) => {
    typed.current = true;
    setText(next);
    if (owner && key) saveDraft(owner, key, next);
  };
  return [text, set];
}
