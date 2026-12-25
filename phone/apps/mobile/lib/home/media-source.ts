import type { MobileGroup } from "../api/mobile-types";
import type { PairedBot } from "../ftbot/roster";
import type { SharedMedia } from "../ftbot/shared-media";

export function mediaSource(
  item: SharedMedia,
  bots: readonly Pick<PairedBot, "id" | "name">[],
  groups: readonly Pick<MobileGroup, "id" | "name">[],
): string | null {
  const chats = item.chat.kind === "bot" ? bots : groups;
  return chats.find((chat) => chat.id === item.chat.id)?.name ?? null;
}

export const mainBotHas = (item: SharedMedia, main: Pick<PairedBot, "id" | "threadId"> | null): boolean =>
  main !== null && item.chat.kind === "bot" && item.chat.id === main.id && item.threadId === main.threadId;
