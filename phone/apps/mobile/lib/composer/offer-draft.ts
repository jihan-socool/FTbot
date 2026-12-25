import { composerDraftScope, readComposerDraft, writeComposerDraft } from "./composer-draft";
import { offerComposerText } from "./composer-offer";

type DraftBot = { id: string; threadId?: string | null };

const scopeOf = (bot: DraftBot, userId: string) =>
  composerDraftScope(userId, bot.id, undefined, bot.threadId ?? undefined);

export function offerBotDraft(bot: DraftBot, userId: string, text: string): void {
  const scope = scopeOf(bot, userId);
  if (scope) {
    const existing = readComposerDraft(scope);
    writeComposerDraft(scope, existing.text.trim() ? `${existing.text} ${text}` : text, existing.bindings);
  }
  offerComposerText(bot.id, text);
}

export const botDraftIncludes = (bot: DraftBot, userId: string, text: string): boolean =>
  readComposerDraft(scopeOf(bot, userId)).text.includes(text);
