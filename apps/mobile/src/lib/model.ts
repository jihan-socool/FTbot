// The app's view of one computer and how its event frames change it. Plain functions, so they are tested in Node.
import { splitAttachmentTags } from "./attachments.ts";
import type { BotQueuedMessages, OptionCardData, ServerFrame, WireBot, WireGroup, WireMessage } from "../../../../packages/phone-protocol/src/wire.ts";
import { signInCardWaits } from "../../../../packages/phone-protocol/src/sign-in-request.ts";

export type { BotQueuedMessages, OptionCardData, ServerFrame, WireBot, WireGroup, WireMessage };

export interface Model {
  bots: WireBot[];
  /** Channels: rooms where several bots and the person talk in one thread. */
  groups: WireGroup[];
  /** Loaded threads, oldest message first. */
  threads: Record<string, WireMessage[]>;
  /** Threads with older messages still on the computer. */
  more: Record<string, boolean>;
  /** Each loaded thread's active leaf: after an edit or a branch switch, the thread shows only the path to it. */
  leaves: Record<string, string | null>;
  /** Messages the person sent while a bot worked, waiting for its turn to end, by thread. */
  queued: BotQueuedMessages;
  /** The event stream asked for a full reload (a frame was missed). */
  stale: boolean;
  /** The bot list has loaded from the computer at least once since pairing. */
  synced: boolean;
}

export const emptyModel = (): Model => ({ bots: [], groups: [], threads: {}, more: {}, leaves: {}, queued: {}, stale: false, synced: false });

export type Action =
  | { type: "bots"; bots: WireBot[] }
  /** GET /api/bots?messages=N: every bot with the newest messages of its current thread. */
  | { type: "fleet"; bots: Array<WireBot & Page>; groups?: Array<WireGroup & Page>; queued?: BotQueuedMessages }
  | { type: "thread"; threadId: string; messages: WireMessage[]; more: boolean; older?: boolean; leaf?: string | null }
  | { type: "sent"; threadId: string; message: WireMessage }
  /** A changed message (a reaction) that leaves the thread's branch where it is. */
  | { type: "patched"; threadId: string; message: WireMessage }
  | { type: "cardAnswered"; threadId: string; messageId: string; answer: string }
  | { type: "frame"; frame: ServerFrame }
  | { type: "reloaded" }
  | { type: "reset" };

type Page = { messages?: WireMessage[]; hasMore?: boolean; activeLeafId?: string | null };

function absorbPage(model: Pick<Model, "threads" | "more" | "leaves">, threadId: string, { messages, hasMore, activeLeafId }: Page): void {
  if (activeLeafId !== undefined) model.leaves[threadId] = activeLeafId;
  if (!messages) return;
  const fresh = new Set(messages.map((message) => message.id));
  const loaded = model.threads[threadId];
  const leaf = model.leaves[threadId];
  const leafLoaded = leaf != null && !fresh.has(leaf) && loaded?.some((message) => message.id === leaf) === true;
  const joins = loaded !== undefined && (messages.length === 0 || leafLoaded || loaded.some((message) => fresh.has(message.id)));
  const older = joins ? loaded.filter((message) => !fresh.has(message.id)) : [];
  model.threads[threadId] = [...older, ...messages];
  if (!joins) model.more[threadId] = hasMore === true;
}

function mergeGroup(groups: WireGroup[], group: WireGroup): WireGroup[] {
  const index = groups.findIndex((item) => item.id === group.id);
  if (index < 0) return [...groups, group];
  const next = groups.slice();
  next[index] = { ...groups[index]!, ...group };
  return next;
}

function upsertMessage(list: WireMessage[] | undefined, message: WireMessage, patch: boolean): WireMessage[] | undefined {
  if (!list) return undefined;
  const index = list.findIndex((item) => item.id === message.id);
  if (index < 0) return patch ? list : [...list, message];
  const next = list.slice();
  next[index] = patch ? { ...list[index]!, ...message } : message;
  return next;
}

function mergeBot(bots: WireBot[], bot: WireBot, tasksPartial: boolean): WireBot[] {
  const index = bots.findIndex((item) => item.id === bot.id);
  if (index < 0) return [...bots, bot];
  const before = bots[index]!;
  let tasks = bot.tasks;
  if (tasksPartial && bot.tasks && before.tasks) {
    const changed = new Map(bot.tasks.map((task) => [task.threadId, task]));
    tasks = [...bot.tasks.filter((task) => !before.tasks!.some((old) => old.threadId === task.threadId)), ...before.tasks.map((task) => changed.get(task.threadId) ?? task)];
  }
  const next = bots.slice();
  next[index] = { ...before, ...bot, ...(tasks ? { tasks } : {}) };
  return next;
}

/** A new message on the active leaf moves the leaf to it; one parented elsewhere is a late insert on another branch. */
function adoptLeaf(leaves: Model["leaves"], threadId: string, message: WireMessage): Model["leaves"] {
  if (!(threadId in leaves) || message.parentId === undefined) return leaves;
  return (message.parentId ?? null) === leaves[threadId] ? { ...leaves, [threadId]: message.id } : leaves;
}

export function reduce(model: Model, action: Action): Model {
  switch (action.type) {
    case "bots":
      return { ...model, bots: action.bots };
    case "thread": {
      const existing = model.threads[action.threadId] ?? [];
      const messages = action.older
        ? [...action.messages.filter((message) => !existing.some((item) => item.id === message.id)), ...existing]
        : action.messages;
      const leaves = action.leaf !== undefined && !action.older ? { ...model.leaves, [action.threadId]: action.leaf } : model.leaves;
      return { ...model, threads: { ...model.threads, [action.threadId]: messages }, more: { ...model.more, [action.threadId]: action.more }, leaves };
    }
    case "fleet": {
      const pages = { threads: { ...model.threads }, more: { ...model.more }, leaves: { ...model.leaves } };
      const bots = action.bots.map(({ messages, hasMore, activeLeafId, ...bot }) => {
        absorbPage(pages, bot.threadId, { messages, hasMore, activeLeafId });
        return bot as WireBot;
      });
      const groups = action.groups?.map(({ messages, hasMore, activeLeafId, ...group }) => {
        absorbPage(pages, group.threadId, { messages, hasMore, activeLeafId });
        return group as WireGroup;
      }) ?? model.groups;
      return { ...model, bots, groups, queued: action.queued ?? model.queued, ...pages, synced: true };
    }
    case "sent": {
      const list = upsertMessage(model.threads[action.threadId], action.message, false);
      return list ? { ...model, threads: { ...model.threads, [action.threadId]: list }, leaves: adoptLeaf(model.leaves, action.threadId, action.message) } : model;
    }
    case "patched": {
      const list = upsertMessage(model.threads[action.threadId], action.message, true);
      return list ? { ...model, threads: { ...model.threads, [action.threadId]: list } } : model;
    }
    case "cardAnswered": {
      const list = model.threads[action.threadId];
      if (!list) return model;
      return {
        ...model,
        threads: {
          ...model.threads,
          [action.threadId]: list.map((message) => message.id === action.messageId && message.card
            ? { ...message, card: { ...message.card, answered: action.answer } }
            : message),
        },
      };
    }
    case "reloaded":
      return { ...model, stale: false };
    case "reset":
      return emptyModel();
    case "frame":
      return applyFrame(model, action.frame);
  }
}

export function applyFrame(model: Model, frame: ServerFrame): Model {
  switch (frame.kind) {
    case "hello":
      return frame.resumed ? model : { ...model, stale: true };
    case "bot":
      return { ...model, bots: mergeBot(model.bots, frame.bot, frame.tasksPartial === true) };
    case "bot.deleted":
      return { ...model, bots: model.bots.filter((bot) => bot.id !== frame.botId) };
    case "group":
      return { ...model, groups: mergeGroup(model.groups, frame.group) };
    case "group.deleted":
      return { ...model, groups: model.groups.filter((group) => group.id !== frame.groupId) };
    case "bot.queued":
      return { ...model, queued: frame.queues };
    case "bots.order": {
      const rank = new Map(frame.botIds.map((id, index) => [id, index]));
      return { ...model, bots: model.bots.slice().sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9)) };
    }
    case "message":
    case "message.patch": {
      const list = upsertMessage(model.threads[frame.threadId], frame.message, frame.kind === "message.patch");
      if (!list) return model;
      const fresh = frame.kind === "message" && !model.threads[frame.threadId]!.some((message) => message.id === frame.message.id);
      return { ...model, threads: { ...model.threads, [frame.threadId]: list }, leaves: fresh ? adoptLeaf(model.leaves, frame.threadId, frame.message) : model.leaves };
    }
    case "thread":
      return { ...model, leaves: { ...model.leaves, [frame.threadId]: frame.activeLeafId } };
    default:
      return model;
  }
}

const branches = new WeakMap<WireMessage[], { leaf: string; path: WireMessage[] }>();

/** The messages a thread shows: the path to its active leaf, as the desktop draws it (src/state/snapshot-navigation.ts). */
export function visibleMessages(model: Model, threadId: string): WireMessage[] | undefined {
  const messages = model.threads[threadId];
  const leaf = model.leaves[threadId];
  if (!messages || !leaf) return messages;
  const cached = branches.get(messages);
  if (cached?.leaf === leaf) return cached.path;
  const byId = new Map(messages.map((message) => [message.id, message]));
  if (!byId.has(leaf)) return messages;
  const path: WireMessage[] = [];
  const seen = new Set<string>();
  for (let message = byId.get(leaf); message && !seen.has(message.id); message = message.parentId ? byId.get(message.parentId) : undefined) {
    seen.add(message.id);
    path.push(message);
  }
  path.reverse();
  branches.set(messages, { leaf, path });
  return path;
}

/** Whether a card still takes an answer from this phone. */
export function cardOpen(card: OptionCardData | undefined): card is OptionCardData {
  return !!card && !card.answered && !card.dismissed && !card.expired && !card.stopped && !card.autoApplied && card.options.length > 0;
}

/** Cards whose answer carries more than a choice (a reviewed skill, a routine, an MCP change, a structured question
 * set): the phone shows them and sends people to the computer. */
export function cardNeedsComputer(card: OptionCardData): boolean {
  return !!(card.skillRequest || card.routineRequest || card.mcpRequest || card.questionRequest || card.teamSetupRequest
    || card.webhookRequest || card.appTriggerRequest || card.profileRequest || card.modelRequest);
}

/** One sendId per card, so an answer sent again after a lost reply stays one message on the computer. */
export const answerSendId = (messageId: string): string => `answer-${messageId.replace(/[^A-Za-z0-9_-]/g, "_")}`.padEnd(16, "_").slice(0, 80);

export type CardRequest = { method: "POST" | "PATCH"; path: string; json: unknown };

/** The requests that answer a card as the desktop app does (src/state/store.tsx, src/lib/card-answer.ts): a live
 * provider ask goes to its thread's respond route; any other card is marked answered and the answer is sent as a
 * message. */
export function cardAnswerRequests(botId: string, threadId: string, messageId: string, card: OptionCardData, answer: string): CardRequest[] {
  const enc = encodeURIComponent;
  if (card.requestId) {
    const response = card.tool ? { behavior: answer === "Deny" ? "deny" : "allow" } : { behavior: "answer", message: answer };
    return [{ method: "POST", path: `/api/threads/${enc(threadId)}/respond`, json: { requestId: card.requestId, ...response } }];
  }
  return [
    { method: "PATCH", path: `/api/bots/${enc(botId)}/cards/${enc(messageId)}`, json: { answered: answer, dismissed: true, threadId } },
    { method: "POST", path: `/api/bots/${enc(botId)}/messages`, json: { text: answer, threadId, sendId: answerSendId(messageId) } },
  ];
}

/** What a bot is doing, for its row. */
export function botStatus(bot: WireBot): { label: string; tone: "working" | "needs" | "idle" | "off" } {
  switch (bot.activity) {
    case "waiting-on-you":
      return { label: "Needs you", tone: "needs" };
    case "working":
      return { label: "Working", tone: "working" };
    case "dead":
    case "no-signal":
      return { label: "Not running", tone: "off" };
    default:
      return bot.busy ? { label: "Working", tone: "working" } : { label: "Idle", tone: "idle" };
  }
}

/** The text a message shows in a list or a bubble; null for rows the phone does not draw yet. */
export function messageText(message: WireMessage): string | null {
  if (message.kind === "text" || message.kind === "options") return message.text ?? message.card?.title ?? "";
  if (message.kind === "digest" || message.kind === "compaction" || message.kind === "activity") return null;
  return message.text ?? null;
}

export interface Ask {
  bot: WireBot;
  threadId: string;
  message: WireMessage & { card: OptionCardData };
}

export type HandoffKind = "secret" | "signin";

/** A request only the computer can answer, since the phone never takes a password or a site's sign-in. */
export interface Handoff {
  bot: WireBot;
  threadId: string;
  message: WireMessage;
  kind: HandoffKind;
}

/** A conversation that waits on the person with no request loaded on this phone: the chat opens there. */
export interface Waiting {
  bot: WireBot;
  threadId: string;
}

export function handoffOpen(message: WireMessage): HandoffKind | null {
  const secret = message.secret;
  if (secret) return secret.provided || secret.savedAt || secret.dismissed || secret.superseded || secret.stopped ? null : "secret";
  const signIn = message.signIn;
  if (signIn) return signInCardWaits(signIn) && !signIn.savedLogin ? "signin" : null;
  return null;
}

export function handoffText(message: WireMessage): { title: string; reason?: string; settled: string | null } {
  const { secret, signIn } = message;
  const open = handoffOpen(message) !== null;
  if (secret) {
    const settled = open ? null : secret.provided || secret.savedAt ? "Saved on the computer" : secret.stopped ? "Stopped" : "No longer needed";
    return { title: `Wants a password or key: ${secret.label}`, reason: secret.reason, settled };
  }
  const settled = open ? null : signIn?.done || signIn?.savedLogin ? "Done" : signIn?.cancelled ? "Cancelled" : signIn?.expired ? "Expired" : signIn?.stopped ? "Stopped" : "No longer needed";
  const instruction = signIn?.instruction?.trim();
  if (instruction) return { title: instruction, reason: [`On ${signIn?.site}`, signIn?.reason].filter(Boolean).join(" · "), settled };
  return { title: `Wants you to sign in to ${signIn?.site ?? "a site"}`, reason: signIn?.reason, settled };
}

/** Everything waiting on the person that the phone has loaded: each bot's open cards and computer-only requests in any
 * of its loaded threads, newest first, then bots that say they need you without a loaded request (their chat shows why). */
export function openAsks(model: Model): { asks: Ask[]; handoffs: Handoff[]; waiting: Waiting[] } {
  const asks: Ask[] = [];
  const handoffs: Handoff[] = [];
  for (const bot of model.bots) {
    for (const threadId of new Set([bot.threadId, ...(bot.tasks ?? []).map((task) => task.threadId)])) {
      for (const message of visibleMessages(model, threadId) ?? []) {
        if (message.helperIntro) continue;
        if (cardOpen(message.card)) asks.push({ bot, threadId, message: message as Ask["message"] });
        const kind = handoffOpen(message);
        if (kind) handoffs.push({ bot, threadId, message, kind });
      }
    }
  }
  const newest = (a: { message: WireMessage }, b: { message: WireMessage }) => (b.message.at ?? 0) - (a.message.at ?? 0);
  asks.sort(newest);
  handoffs.sort(newest);
  const listedBots = new Set([...asks, ...handoffs].map((item) => item.bot.id));
  const listedThreads = new Set([...asks, ...handoffs].map((item) => item.threadId));
  const waiting = waitingThreads(model.bots).filter(({ bot, threadId, task }) => !listedThreads.has(threadId) && (task || !listedBots.has(bot.id)));
  return { asks, handoffs, waiting: waiting.map(({ bot, threadId }) => ({ bot, threadId })) };
}

type WaitingThread = Waiting & { task: boolean };

/** Loaded conversations, other than a bot's or channel's current one, that hold a request or that the computer marks
 * as waiting on the person: a full sync reloads them, so a request settled or asked on the computer meanwhile shows. */
export function otherAskThreads(model: Model): string[] {
  const current = new Set([...model.bots, ...model.groups].map((item) => item.threadId));
  const { asks, handoffs } = openAsks(model);
  const waiting = waitingThreads(model.bots).filter(({ threadId }) => model.threads[threadId]);
  return [...new Set([...asks, ...handoffs, ...waiting].map((item) => item.threadId))].filter((threadId) => !current.has(threadId));
}

/** The conversations the computer marks as waiting on the person, loaded on this phone or not: each conversation of a
 * bot that waits, or the bot's current one when only the bot as a whole does. */
export function waitingThreads(bots: readonly WireBot[]): WaitingThread[] {
  return bots.flatMap((bot): WaitingThread[] => {
    const tasks = (bot.tasks ?? []).filter((task) => task.activity === "waiting-on-you");
    if (tasks.length) return tasks.map((task) => ({ bot, threadId: task.threadId, task: true }));
    return bot.activity === "waiting-on-you" ? [{ bot, threadId: bot.threadId, task: false }] : [];
  });
}

const taskBusy = (task: NonNullable<WireBot["tasks"]>[number]) => task.busy === true || task.activity === "working";

/** Whether a turn runs in this conversation of the bot; without task details, whether the bot works at all. */
export function threadWorking(bot: WireBot, threadId: string): boolean {
  const task = bot.tasks?.find((item) => item.threadId === threadId);
  return task ? taskBusy(task) : botWorking(bot);
}

/** The conversation a bot's running turn is in: its current one when that is busy, else a busy task opened elsewhere. */
export function busyThread(bot: WireBot): string {
  const tasks = bot.tasks ?? [];
  if (tasks.some((task) => task.threadId === bot.threadId && taskBusy(task))) return bot.threadId;
  return tasks.find(taskBusy)?.threadId ?? bot.threadId;
}

/** The turn running in a thread, once it has written a message, so a Stop sent late cannot end the turn after it.
 * Before its first message (or with no start time) there is none to name, and the Stop reaches whatever runs. */
export function liveTurnId(model: Model, bot: WireBot, threadId: string): string | undefined {
  const startedAt = bot.tasks?.find((task) => task.threadId === threadId)?.turnStartedAt;
  if (!startedAt) return undefined;
  const messages = model.threads[threadId] ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if ((message.at ?? 0) < startedAt) return undefined;
    if (message.turnId) return message.turnId;
  }
  return undefined;
}

/** The conversations with unread messages; a bot's unread mark can come from any of them. */
export function unreadThreads(bot: WireBot): string[] {
  const unread = bot.tasks?.filter((task) => task.unread).map((task) => task.threadId) ?? [];
  return unread.length ? unread : bot.unread ? [bot.threadId] : [];
}

/** Whether the bot has a turn running. */
export const botWorking = (bot: WireBot): boolean => botStatus(bot).tone === "working";

/** The newest line of the bot's current thread that a person would read, for its home row. */
export function lastLine(model: Model, bot: WireBot): { text: string; at?: number; mine: boolean } | null {
  return threadLastLine(model, bot.threadId);
}

export function threadLastLine(model: Model, threadId: string): { text: string; at?: number; mine: boolean; from?: string } | null {
  const messages = visibleMessages(model, threadId) ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    const raw = messageText(message);
    const split = raw === null ? null : splitAttachmentTags(raw);
    const text = (split?.text || split?.tagged.map((item) => (item.kind === "image" ? "Photo" : item.name)).join(", "))?.replace(/\s+/g, " ").trim();
    if (text) return { text, at: message.at, mine: message.role === "user", ...(message.from ? { from: message.from.name } : {}) };
  }
  return null;
}

export function homeChannels(model: Model): WireGroup[] {
  const at = (group: WireGroup) => threadLastLine(model, group.threadId)?.at ?? group.createdAt;
  return model.groups
    .filter((group) => !group.dm)
    .slice()
    .sort((a, b) => Number(b.unread) - Number(a.unread) || at(b) - at(a));
}

export const groupMembers = (model: Model, group: WireGroup): WireBot[] =>
  group.memberIds.map((id) => model.bots.find((bot) => bot.id === id)).filter((bot): bot is WireBot => Boolean(bot));

export function groupWorking(group: WireGroup): boolean {
  const task = group.tasks?.find((item) => item.threadId === group.threadId);
  return task ? task.working === true : group.working === true || Boolean(group.busyBotId);
}

/** Home's order: the person's main bot pinned on top, then the bots that need them, then working, unread, the rest. */
export function homeSections(model: Model): { main: WireBot | null; team: WireBot[] } {
  const main = model.bots.find((bot) => bot.defaultBot) ?? model.bots.find((bot) => bot.chiefOfStaff) ?? null;
  const rank = (bot: WireBot) => {
    const tone = botStatus(bot).tone;
    return tone === "needs" ? 0 : tone === "working" ? 1 : bot.unread ? 2 : 3;
  };
  const team = model.bots
    .filter((bot) => bot !== main && !bot.hidden)
    .map((bot, index) => ({ bot, index }))
    .sort((a, b) => Number(!a.bot.pinned) - Number(!b.bot.pinned) || rank(a.bot) - rank(b.bot) || a.index - b.index)
    .map(({ bot }) => bot);
  return { main, team };
}

const STATUS_PREFIX = /^(recovery|notice|stopped):\s*/;

/** Rows the desktop hides unless tool calls are shown (src/components/chat-bubble.ts quietRow): turn digests, and
 * plain tool steps that did not fail. Status rows (stopped, recovery, notice) and failed steps stay. */
export function quietRow(message: WireMessage): boolean {
  if (message.kind === "digest" || message.reaction) return true;
  if (message.kind !== "activity" || !message.tool) return false;
  const extra = message as WireMessage & Partial<Record<"comm" | "threadRef" | "relay" | "checkBack" | "dataResult", unknown>>;
  if (extra.comm || extra.threadRef || extra.relay || extra.checkBack || extra.dataResult) return false;
  return !STATUS_PREFIX.test(message.tool.name) && message.tool.ok !== false;
}

/** What the running turn is doing now: its newest tool step since the person last wrote. */
export function currentStep(model: Model, threadId: string): string | null {
  const messages = visibleMessages(model, threadId) ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.role === "user") return null;
    if (message.kind === "activity" && message.tool && !STATUS_PREFIX.test(message.tool.name)) return workLine(message);
  }
  return null;
}

/** Lines that show what the bot did rather than what it said: tool steps and turn digests. */
export function workLine(message: WireMessage): string | null {
  if (message.kind === "activity") {
    const line = message.tool?.spoken?.trim() || message.tool?.name?.trim() || message.text?.trim() || null;
    return line ? line.replace(STATUS_PREFIX, "") : null;
  }
  if (message.kind === "digest") {
    const text = message.text?.replace(/^\[digest\]\s*·?\s*/, "").trim();
    return text || null;
  }
  return null;
}

/** A message the phone is sending or could not send; `error` once it failed. */
export const NOT_CONFIRMED = "The computer did not confirm this message before FTbot closed.";

/** Saved messages read back after a restart: never sent again by themselves, since the person decides. */
export function restoredOutbox(raw: unknown): Outgoing[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Outgoing => !!item && typeof item.sendId === "string" && typeof item.botId === "string"
      && typeof item.threadId === "string" && typeof item.text === "string" && typeof item.at === "number")
    .map(({ sendId, botId, groupId, threadId, text, at }) => ({ sendId, botId, ...(typeof groupId === "string" ? { groupId } : {}), threadId, text, at, error: NOT_CONFIRMED }));
}

/** The outbox without messages the computer already shows, sent before the phone heard back. */
export function unconfirmedSends(outbox: Outgoing[], model: Model): Outgoing[] {
  const left = outbox.filter((item) => !model.threads[item.threadId]?.some((message) => message.sendId === item.sendId));
  return left.length === outbox.length ? outbox : left;
}

export interface Outgoing {
  sendId: string;
  botId: string;
  /** Set for a message to a channel; `botId` is then empty. */
  groupId?: string;
  threadId: string;
  text: string;
  at: number;
  error?: string;
}

export type ChatRow =
  | { kind: "message"; key: string; message: WireMessage }
  | { kind: "outgoing"; key: string; outgoing: Outgoing }
  | { kind: "time"; key: string; at: number; day: boolean }
  | { kind: "unread"; key: string };

const HOUR = 3_600_000;

/** The chat's rows oldest first: a time line where a new day starts or after an hour of quiet, and a "New messages"
 * line above `firstUnreadId`. */
export function chatRows(messages: WireMessage[], firstUnreadId?: string | null, outbox: Outgoing[] = []): ChatRow[] {
  const rows: ChatRow[] = [];
  let last: number | undefined;
  for (const message of messages) {
    const at = message.at;
    if (at) {
      const day = last === undefined || new Date(at).toDateString() !== new Date(last).toDateString();
      if (day || at - last! >= HOUR) rows.push({ kind: "time", key: `time:${message.id}`, at, day });
      last = at;
    }
    if (message.id === firstUnreadId) rows.push({ kind: "unread", key: `unread:${message.id}` });
    rows.push({ kind: "message", key: message.id, message });
  }
  const arrived = new Set(messages.map((message) => message.sendId).filter(Boolean));
  for (const outgoing of outbox) {
    if (!arrived.has(outgoing.sendId)) rows.push({ kind: "outgoing", key: `out:${outgoing.sendId}`, outgoing });
  }
  return rows;
}

/** Where "New messages" goes in a chat opened unread: the bot's first line after the person last wrote. */
export function firstUnread(messages: WireMessage[]): string | null {
  let first: string | null = null;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.role === "user") break;
    if (!quietRow(message)) first = message.id;
  }
  return first;
}

type Chat = NonNullable<WireBot["tasks"]>[number];

export const openChats = (bot: WireBot): Chat[] => (bot.tasks ?? []).filter((task) => task.archivedAt === undefined);

const tokens = (count: number) => (count >= 1000 ? `${Math.round(count / 1000)}k` : String(count));

export function contextUse(chat: Chat | undefined): string | null {
  const context = chat?.usage?.context;
  if (!context?.tokens) return null;
  if (!context.window) return `Context: ${tokens(context.tokens)} tokens`;
  return `Context: ${tokens(context.tokens)} of ${tokens(context.window)} tokens (${Math.round((context.tokens / context.window) * 100)}%)`;
}

export function pinnedMessage(model: Model, bot: WireBot): { id: string; message?: WireMessage } | undefined {
  const id = bot.tasks?.find((task) => task.threadId === bot.threadId)?.pinnedMessageId;
  if (!id) return undefined;
  const message = model.threads[bot.threadId]?.find((item) => item.id === id);
  return message ? { id, message } : { id };
}

export interface SearchHit {
  threadId: string;
  messageId: string;
  at: number;
  role: string;
  snippet: string;
  matchStart: number;
  matchLength: number;
  from?: string;
  botId?: string;
  groupId?: string;
  name: string;
  task?: string;
}

/** How many things wait on the person, and a line naming the newest, from the same list the inbox shows. */
export function needsYou(model: Model): { count: number; first: string | null } {
  const { asks, handoffs, waiting } = openAsks(model);
  const requests = [
    ...asks.map((ask) => ({ at: ask.message.at ?? 0, line: `${ask.bot.name}: ${ask.message.card.title}` })),
    ...handoffs.map((handoff) => ({ at: handoff.message.at ?? 0, line: `${handoff.bot.name}: ${handoffText(handoff.message).title} · on the computer` })),
  ].sort((a, b) => b.at - a.at);
  const first = requests[0]?.line ?? (waiting[0] ? `${waiting[0].bot.name} needs you` : null);
  return { count: requests.length + waiting.length, first };
}
