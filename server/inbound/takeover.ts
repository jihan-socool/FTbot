// The main bot's offer to look after a TikTok account, in its own chat, when someone has just signed in to one: by its code,
// or in a bot's browser. Taking it up starts collecting private messages and the comments on every video. Each account is
// offered once, whatever became of the offer. It is a suggestion: nothing waits on it and nothing is read before it is taken up.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import type { InboundAccount } from "../../shared/inbound-events.ts";
import type { TikTokTakeoverOffer } from "../../shared/tiktok-takeover.ts";
import { writeFileAtomic } from "../atomic.ts";
import type { BotRecord, Store } from "../store.ts";
import { InboundError } from "./listener.ts";
import type { TikTokBrowsers } from "./tiktok-browsers.ts";

const TAKEOVER_FILE = "inbound-offers.json", KEPT = 200;
const fileSchema = z.object({ version: z.literal(1), offers: z.array(z.object({
  /** The account's number, or the bot whose browser is signed in to one TikTok's cookies don't name. */
  key: z.string().max(200), threadId: z.string().max(512), messageId: z.string().max(512),
  account: z.string().max(64).optional(), browser: z.string().max(128).optional(), open: z.boolean(),
})).max(KEPT) });
type Offer = z.infer<typeof fileSchema>["offers"][number];
type Signed = Pick<Offer, "account" | "browser"> & { name: string };

export interface TakeoverDeps {
  dataDir: string;
  store: Pick<Store, "appendMessage" | "patchMessage" | "messagesFor" | "patchTask" | "bot">;
  mainBot(): BotRecord | undefined;
  mainThread(botId: string): string | undefined;
  threadBusy(botId: string, threadId: string): boolean;
  line(threadId: string, name: string): string;
  /** Tells the person the offer is there. */
  posted(bot: BotRecord, threadId: string, text: string): void;
  browsers: Pick<TikTokBrowsers, "visited" | "accountIn" | "connect">;
  accounts(): readonly InboundAccount[];
  signedIn(found: { accountId: string; username: string; name: string; browser: string }): InboundAccount;
  takeOver(account: string): InboundAccount;
  /** How often a browser on TikTok is looked at for a finished sign-in, and how long after its last connection there. */
  lookMs?: number;
  lookForMs?: number;
}

export function createTakeover(deps: TakeoverDeps) {
  const { lookMs = 20_000, lookForMs = 10 * 60_000 } = deps, file = join(deps.dataDir, TAKEOVER_FILE);
  let offers: Offer[] = [];
  try { offers = fileSchema.parse(JSON.parse(readFileSync(file, "utf8"))).offers; } catch { /* nothing was offered yet */ }
  const waiting = new Map<string, Signed>(), watched = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | undefined, closed = false, looking = false;

  const save = () => { offers = offers.slice(-KEPT); writeFileAtomic(file, JSON.stringify({ version: 1, offers }), { mode: 0o600 }); };
  const cardOf = ({ threadId, messageId }: Offer): TikTokTakeoverOffer | null => {
    const held = deps.store.messagesFor(threadId).find((message) => message.id === messageId)?.setupSuggestion;
    return held?.kind === "tiktokTakeover" ? held : null;
  };
  function show(offer: Offer, change: Pick<TikTokTakeoverOffer, "answer" | "problem">): void {
    const card = cardOf(offer);
    if (!card) return;
    const { answer: _answer, problem: _problem, ...rest } = card;
    deps.store.patchMessage(offer.threadId, offer.messageId, { setupSuggestion: { ...rest, ...change } });
    offer.open = change.answer !== "done" && change.answer !== "notNow";
    save();
  }
  const accountOf = (offer: Offer) => deps.accounts().find((one) => one.id === offer.account || one.accountId === offer.key);

  function post(): void {
    const bot = deps.mainBot(), threadId = bot && deps.mainThread(bot.id);
    if (!bot || !threadId || deps.threadBusy(bot.id, threadId)) return;
    for (const [key, { name, account, browser }] of waiting) {
      const text = deps.line(threadId, name);
      const { id } = deps.store.appendMessage(threadId, { role: "bot", kind: "text", text, setupSuggestion: { kind: "tiktokTakeover", signedIn: account ? "account" : "browser", name } });
      offers.push({ key, threadId, messageId: id, ...(account ? { account } : {}), ...(browser ? { browser } : {}), open: true });
      waiting.delete(key);
      deps.store.patchTask(bot.id, threadId, { unread: true });
      deps.posted(bot, threadId, text);
    }
    save();
    settle();
  }
  function offer(key: string, signed: Signed): void {
    if (waiting.has(key) || offers.some((one) => one.key === key)) return;
    waiting.set(key, signed);
    post();
    later();
  }

  async function look(): Promise<void> {
    for (const [bot, until] of watched) {
      const account = await deps.browsers.accountIn(bot);
      if (account !== null && !closed) {
        watched.delete(bot);
        const here = deps.accounts().some((one) => one.accountId === account || (one.relttk?.managed && one.relttk.browser === bot));
        if (!here) offer(account || `bot:${bot}`, { browser: bot, name: deps.store.bot(bot)?.name ?? "" });
      } else if (until <= Date.now()) watched.delete(bot);
    }
  }
  function later(): void {
    if (timer || closed || (!watched.size && !waiting.size)) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (waiting.size) post();
      if (looking) return later();
      looking = true;
      void look().catch(() => {}).finally(() => { looking = false; later(); });
    }, lookMs);
    timer.unref?.();
  }
  deps.browsers.visited((bot) => {
    if (closed) return;
    watched.set(bot, Date.now() + lookForMs);
    later();
  });

  /** An account taken over some other way needs no answer any more. */
  function settle(): void {
    for (const one of offers) {
      const account = one.open ? accountOf(one) : undefined;
      if (account?.state === "running" && account.allVideos) show(one, { answer: "done" });
    }
  }

  return {
    offer, settle,
    /** What the person pressed on the card. Connecting goes on after this returns; the card follows it. */
    answer(threadId: string, messageId: string, yes: boolean): void {
      const one = offers.find((each) => each.threadId === threadId && each.messageId === messageId), card = one && cardOf(one);
      if (!one || !card) throw new InboundError("This offer is gone.", 404);
      if (!one.open || card.answer === "working") throw new InboundError("This was already answered.", 409);
      if (!yes) return show(one, { answer: "notNow" });
      const account = accountOf(one);
      if (account) { deps.takeOver(account.id); return show(one, { answer: "done" }); }
      const { browser } = one;
      if (!browser) throw new InboundError("This account was removed.", 404);
      show(one, { answer: "working" });
      void deps.browsers.connect(browser).then((ended) => {
        if (closed) return;
        if (ended.state === "failed") return show(one, { problem: ended.why });
        deps.takeOver(deps.signedIn({ accountId: ended.userId, username: ended.username, name: ended.name || ended.username || ended.userId, browser }).id);
        show(one, { answer: "done" });
      }).catch(() => { if (!closed) show(one, { problem: "unexpected" }); });
    },
    /** A connection cut off by FTbot ending can be asked for again. */
    open(): void { closed = false; later(); for (const one of offers) if (one.open && cardOf(one)?.answer === "working") show(one, {}); },
    close(): void { closed = true; clearTimeout(timer); },
  };
}
