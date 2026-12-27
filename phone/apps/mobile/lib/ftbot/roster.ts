import type { ListedBot } from "@rakazo/contracts";
import { plainTextFromMarkdown } from "@rakazo/core";
import { type FtbotMessage, messageBlocks } from "./messages";

export type BotReply = { text: string; at: number };

export type PairedBot = ListedBot & {
  /** Set on a built-in FTbot: the place's own, or on a Team Cloud the one of the member it names. */
  defaultBot?: { person?: string };
  lastReply: BotReply | null;
};

/** The computer's own FTbot among the bots it shows this phone. None when no bot, or more than one, carries the mark:
 * a name, position, pin or earlier chat never stands in for it. */
export function mainBot<T extends Pick<PairedBot, "defaultBot">>(bots: readonly T[]): T | null {
  const own = bots.filter((bot) => bot.defaultBot && !bot.defaultBot.person?.trim());
  return own.length === 1 ? own[0]! : null;
}

/** The messages of a page, oldest first, on the branch that ends at `leaf`. A page that ends before its leaf shows none
 * of that branch. */
export function activeBranch(messages: readonly FtbotMessage[], leaf: string | null | undefined): FtbotMessage[] {
  if (leaf === undefined) return [...messages];
  const parents = new Map<string, string | null>();
  let previous: string | null = null;
  for (const message of messages) {
    parents.set(message.id, message.parentId === undefined ? previous : message.parentId);
    previous = message.id;
  }
  const shown = new Set<string>();
  for (let id: string | null | undefined = leaf; id && parents.has(id) && !shown.has(id); id = parents.get(id)) shown.add(id);
  return messages.filter((message) => shown.has(message.id));
}

function saidText(message: FtbotMessage, botId: string): string {
  const block = messageBlocks(message, { kind: "bot", id: botId }).find((shown) => shown.kind !== "tool_question");
  if (block?.kind === "text" || block?.kind === "ask") return plainTextFromMarkdown(block.text).trim();
  if (block?.kind === "image" || block?.kind === "file") return block.name ?? "";
  return "";
}

/** The newest reply of `botId` itself among messages already on the shown branch: never the person's own message, another
 * bot's line, tool activity or an introduction the chat does not show. */
export function lastBotReply(messages: readonly FtbotMessage[], botId: string): BotReply | null {
  for (const message of [...messages].reverse()) {
    if (message.role !== "bot" || message.helperIntro) continue;
    if (message.from && message.from.botId !== botId) continue;
    const text = saidText(message, botId);
    if (text) return { text, at: message.at };
  }
  return null;
}
