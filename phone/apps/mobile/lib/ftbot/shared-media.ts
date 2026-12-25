import { sha256 } from "@noble/hashes/sha2.js";
import { useSyncExternalStore } from "react";
import { attachmentId, attachmentType, type FtbotAttachment, splitAttachments } from "./attachments";
import type { FtbotChat, FtbotMessage } from "./messages";

export type SharedMedia = {
  /** Names the attachment by its conversation, message and file without giving any of them away. */
  key: string;
  artifactId: string;
  kind: "image" | "video";
  name: string;
  mimeType: string;
  chat: FtbotChat;
  threadId: string;
  messageId: string;
  at: number;
};

const byMessage = new Map<string, SharedMedia[]>();
const listeners = new Set<() => void>();
let listed: readonly SharedMedia[] | null = null;

const messageKey = (threadId: string, messageId: string) => JSON.stringify([threadId, messageId]);

function mediaKey(threadId: string, messageId: string, attachment: FtbotAttachment): string {
  const hash = sha256(new TextEncoder().encode(JSON.stringify([threadId, messageId, attachment.kind, attachment.path])));
  return Array.from(hash.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function mediaKind(mimeType: string): SharedMedia["kind"] | null {
  if (mimeType.startsWith("image/")) return "image";
  return mimeType.startsWith("video/") ? "video" : null;
}

function messageAttachments(message: FtbotMessage): FtbotAttachment[] {
  if (message.helperIntro || message.card || message.secret || message.signIn) return [];
  if (message.kind === "digest" || message.kind === "compaction" || message.kind === "activity") return [];
  const shared = (message.attachments ?? []).flatMap((item): FtbotAttachment[] =>
    (item.kind === "image" || item.kind === "file") && item.path && !item.fromTool
      ? [
          {
            kind: item.kind,
            path: item.path,
            name: item.name || item.path.split(/[\\/]/).at(-1) || item.path,
            ...(item.mime ? { mime: item.mime } : {}),
          },
        ]
      : [],
  );
  return [...splitAttachments(message.text ?? "").attachments, ...shared];
}

function mediaOf(chat: FtbotChat, threadId: string, message: FtbotMessage): SharedMedia[] {
  const found = new Map<string, SharedMedia>();
  for (const attachment of messageAttachments(message)) {
    const mimeType = attachmentType(attachment);
    const kind = mediaKind(mimeType);
    if (!kind) continue;
    const key = mediaKey(threadId, message.id, attachment);
    found.set(key, {
      key,
      artifactId: attachmentId({ ...attachment, threadId, messageId: message.id }),
      kind,
      name: attachment.name,
      mimeType,
      chat,
      threadId,
      messageId: message.id,
      at: message.at,
    });
  }
  return [...found.values()];
}

function changed() {
  listed = null;
  for (const listener of listeners) listener();
}

export function noteSharedMedia(threadId: string, chat: FtbotChat, messages: readonly FtbotMessage[]): void {
  let different = false;
  for (const message of messages) {
    const key = messageKey(threadId, message.id);
    const next = mediaOf(chat, threadId, message);
    const before = byMessage.get(key) ?? [];
    if (JSON.stringify(before) === JSON.stringify(next)) continue;
    if (next.length) byMessage.set(key, next);
    else byMessage.delete(key);
    different = true;
  }
  if (different) changed();
}

export function forgetSharedMedia(): void {
  if (!byMessage.size) return;
  byMessage.clear();
  changed();
}

export function sharedMedia(): readonly SharedMedia[] {
  listed ??= [...byMessage.values()].flat().sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
  return listed;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useSharedMedia = () => useSyncExternalStore(subscribe, sharedMedia, sharedMedia);

export type MediaFilter = "all" | "video" | "image" | "favorite";

export function filterMedia(
  media: readonly SharedMedia[],
  { filter, query, favorites }: { filter: MediaFilter; query: string; favorites: ReadonlySet<string> },
): SharedMedia[] {
  const wanted = query.trim().toLocaleLowerCase();
  return media.filter(
    (item) =>
      (filter === "all" || (filter === "favorite" ? favorites.has(item.key) : item.kind === filter)) &&
      (!wanted || item.name.toLocaleLowerCase().includes(wanted)),
  );
}
