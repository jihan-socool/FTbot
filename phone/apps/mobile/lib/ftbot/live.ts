import type { FtbotClient } from "./client";
import {
  cardRunId,
  cardRunStatus,
  chatCardAnswerable,
  type FtbotCard,
  type FtbotChat,
  type FtbotMessage,
  MessageSeqs,
  OWNER_ID,
  speakerOf,
  threadMessage,
  turnRunId,
} from "./messages";
import { forgetSharedMedia, noteSharedMedia } from "./shared-media";

export const FTBOT_SPACE_ID = "ftbot";
export type { FtbotChat };
const chatKey = (chat: FtbotChat) => `${chat.kind}:${chat.id}`;
const BUFFERED_EVENTS = 2_000;

export type FtbotEvent = {
  id: string;
  spaceId: string;
  threadId: string;
  chat: string;
  botId?: string;
  seq: number;
  type: string;
  runId?: string;
  createdAt: string;
  payload: Record<string, unknown>;
};

type Activity = { activity?: string; busy?: boolean };

/** The fields of the computer's `WireBot` (packages/phone-protocol) that say what its open thread is doing. */
export type FtbotBotState = Activity & {
  id: string;
  threadId: string;
  tasks?: Array<Activity & { threadId: string }>;
};
export type FtbotGroupState = { id: string; threadId: string; working?: boolean };

/** What the bot's open thread is doing, as a Rakazo run status. A bot's own activity covers all of its threads. */
export function threadStatus(bot: FtbotBotState): "running" | "waiting_input" | "idle" {
  const state = bot.tasks?.find((task) => task.threadId === bot.threadId) ?? bot;
  if (state.activity === "waiting-on-you") return "waiting_input";
  if (state.activity === "working" || state.busy === true) return "running";
  return "idle";
}

/** The open chat must be read again: its thread, its branch, or the events since its cursor changed under it. Rakazo's
 * thread screen re-reads its snapshot at once after a retryable failure that carries a status, and waits up to 15 s
 * after one without. */
export class ChatReload extends Error {
  readonly status = 503;
  readonly retryAfterMs = 0;
  constructor() {
    super("The chat changed on the computer.");
    this.name = "ChatReload";
  }
}

/** One conversation's message tree as far as the phone has seen it, and the branch the computer shows. */
type Branch = {
  leaf: string | null;
  parents: Map<string, string | null>;
  /** Messages that arrived on another branch than the one shown, kept until a page or a leaf move shows them. */
  aside: Map<string, FtbotMessage>;
  path: Set<string> | null;
};

type ChatSubscriber = { chat: string; deliver(event: FtbotEvent): void; reload(): void };

let seq = Date.now();
let buffered: FtbotEvent[] = [];
let droppedThrough = -1;
const chatSubscribers = new Set<ChatSubscriber>();
const reloadFloors = new Map<string, number>();
const rosterListeners = new Set<() => void>();
const threadSeqs = new Map<string, MessageSeqs>();
const branches = new Map<string, Branch>();
const openCards = new Map<string, { chat: FtbotChat; botId: string; threadId: string; card: FtbotCard }>();
const threadChats = new Map<string, FtbotChat>();
const chatThreads = new Map<string, string>();
const workingThreads = new Set<string>();

export const liveCursor = () => seq;

export function seqsFor(threadId: string): MessageSeqs {
  let seqs = threadSeqs.get(threadId);
  if (!seqs) threadSeqs.set(threadId, (seqs = new MessageSeqs()));
  return seqs;
}

export const cardFor = (messageId: string) => openCards.get(messageId);
export const isWorking = (threadId: string) => workingThreads.has(threadId);

function emit(event: Omit<FtbotEvent, "id" | "spaceId" | "seq" | "createdAt">) {
  seq = Math.max(seq + 1, Date.now());
  const next: FtbotEvent = {
    ...event,
    id: `ftbot-${seq}`,
    spaceId: FTBOT_SPACE_ID,
    seq,
    createdAt: new Date().toISOString(),
  };
  buffered.push(next);
  if (buffered.length > BUFFERED_EVENTS) {
    const dropped = buffered.length - BUFFERED_EVENTS;
    droppedThrough = buffered[dropped - 1]!.seq;
    buffered = buffered.slice(dropped);
  }
  for (const subscriber of chatSubscribers) subscriber.deliver(next);
}

function signalRoster() {
  for (const listener of rosterListeners) listener();
}

const customerListeners = new Set<() => void>();

function signalCustomers() {
  for (const listener of customerListeners) listener();
}

/** Calls `listener` when the computer's customer list may have changed, including on every (re)connect. */
export function subscribeCustomers(listener: () => void): () => void {
  customerListeners.add(listener);
  return () => customerListeners.delete(listener);
}

function reloadChat(key: string) {
  for (const subscriber of chatSubscribers) if (subscriber.chat === key) subscriber.reload();
}

function pathOf(branch: Branch): Set<string> | null {
  if (branch.leaf === null || !branch.parents.has(branch.leaf)) return null;
  if (!branch.path) {
    const path = new Set<string>();
    for (let id: string | null | undefined = branch.leaf; id && branch.parents.has(id) && !path.has(id); id = branch.parents.get(id))
      path.add(id);
    branch.path = path;
  }
  return branch.path;
}

function descends(branch: Branch, id: string, ancestor: string): boolean {
  const seen = new Set<string>();
  for (let at: string | null | undefined = id; at && !seen.has(at); at = branch.parents.get(at)) {
    if (at === ancestor) return true;
    seen.add(at);
  }
  return false;
}

/** Records a page of a thread, oldest first, and returns the messages of it on the branch the computer shows. `leaf`
 * is the page's `activeLeafId` when the page is the newest one. */
export function notePage(
  threadId: string,
  chat: FtbotChat,
  messages: readonly FtbotMessage[],
  leaf?: string | null,
): FtbotMessage[] {
  let branch = branches.get(threadId);
  if (!branch) branches.set(threadId, (branch = { leaf: null, parents: new Map(), aside: new Map(), path: null }));
  let previous: string | null = null;
  for (const message of messages) {
    // The computer chains a row stored without a parent onto the row before it.
    branch.parents.set(message.id, message.parentId === undefined ? previous : message.parentId);
    branch.aside.delete(message.id);
    previous = message.id;
  }
  // A message that arrived while the page was read may already extend the page's leaf.
  if (leaf !== undefined && !(leaf !== null && branch.leaf !== null && descends(branch, branch.leaf, leaf)))
    branch.leaf = leaf;
  branch.path = null;
  const path = pathOf(branch);
  const shown = path ? messages.filter((message) => path.has(message.id)) : [...messages];
  for (const message of shown) noteCard(threadId, chat, message);
  noteSharedMedia(threadId, chat, shown);
  if (leaf !== undefined) showAside(threadId, chat, branch);
  return shown;
}

function showAside(threadId: string, chat: FtbotChat, branch: Branch) {
  for (;;) {
    const next = [...branch.aside.values()].find((message) => branch.parents.get(message.id) === branch.leaf);
    if (!next) return;
    branch.aside.delete(next.id);
    branch.leaf = next.id;
    branch.path?.add(next.id);
    show(threadId, chat, next, false);
  }
}

function noteCard(threadId: string, chat: FtbotChat, message: FtbotMessage) {
  const botId = speakerOf(chat, message);
  if (botId && message.card && chatCardAnswerable(chat, message.card))
    openCards.set(message.id, { chat, botId, threadId, card: message.card });
  else openCards.delete(message.id);
}

function show(threadId: string, chat: FtbotChat, message: FtbotMessage, patch: boolean) {
  const wasOpen = openCards.has(message.id);
  noteCard(threadId, chat, message);
  noteSharedMedia(threadId, chat, [message]);
  const mapped = threadMessage(threadId, chat, message, seqsFor(threadId));
  if (!mapped) return mapped;
  const open = openCards.has(message.id);
  const from = { chat: chatKey(chat), ...(mapped.botId ? { botId: mapped.botId } : {}) };
  if (open && !wasOpen)
    emit(
      cardRunStatus(message.card!) === "running"
        ? { type: "run.started", threadId, ...from, runId: cardRunId(message.id), payload: { trigger: "user", userId: OWNER_ID } }
        : { type: "run.waiting_input", threadId, ...from, runId: cardRunId(message.id), payload: { userId: OWNER_ID } },
    );
  emit({
    type: patch ? "thread.message.updated" : "thread.message.created",
    threadId,
    ...from,
    ...(mapped.runId ? { runId: mapped.runId } : {}),
    payload: {
      messageId: mapped.id,
      role: mapped.role,
      blocks: mapped.blocks,
      seq: mapped.seq,
      ...(mapped.author ? { author: mapped.author } : {}),
    },
  });
  if (wasOpen && !open)
    emit({ type: "run.completed", threadId, ...from, runId: cardRunId(message.id), payload: {} });
  return mapped;
}

/** A message the computer sent or changed. Only the branch the computer shows reaches the chat: a new message joins it
 * when it follows its leaf, and one on another branch waits until the computer moves its leaf there. */
export function noteMessage(threadId: string, chat: FtbotChat, message: FtbotMessage, patch: boolean) {
  const branch = branches.get(threadId);
  if (branch) {
    if (branch.aside.has(message.id)) {
      branch.aside.set(message.id, message);
      return null;
    }
    if (!branch.parents.has(message.id)) {
      if (patch) return null;
      const parent = message.parentId === undefined ? branch.leaf : message.parentId;
      branch.parents.set(message.id, parent);
      if (branch.leaf !== null && parent !== branch.leaf) {
        branch.aside.set(message.id, message);
        return null;
      }
      branch.leaf = message.id;
      branch.path?.add(message.id);
    } else if (!pathOf(branch)?.has(message.id)) return null;
  }
  return show(threadId, chat, message, patch);
}

/** The computer moved a thread's leaf: an edit started a branch, or someone switched branches. */
export function noteLeaf(threadId: string, leaf: string) {
  const branch = branches.get(threadId);
  if (!branch || branch.leaf === leaf) return;
  branch.leaf = leaf;
  branch.path = null;
  const chat = threadChats.get(threadId);
  if (chat && chatThreads.get(chatKey(chat)) === threadId) reloadChat(chatKey(chat));
}

function noteChat(chat: FtbotChat, threadId: string, working: boolean) {
  const key = chatKey(chat);
  const previous = chatThreads.get(key);
  threadChats.set(threadId, chat);
  chatThreads.set(key, threadId);
  const from = { chat: key, ...(chat.kind === "bot" ? { botId: chat.id } : {}) };
  if (previous !== undefined && previous !== threadId) {
    reloadChat(key);
    if (chat.kind === "bot") emit({ type: "bot.updated", threadId, ...from, payload: {} });
  }
  if (working === workingThreads.has(threadId)) return;
  if (working) workingThreads.add(threadId);
  else workingThreads.delete(threadId);
  emit({
    type: working ? "run.started" : "run.completed",
    threadId,
    ...from,
    runId: turnRunId(threadId),
    payload: working ? { trigger: "user", userId: OWNER_ID } : {},
  });
}

export function noteBot(bot: FtbotBotState) {
  noteChat({ kind: "bot", id: bot.id }, bot.threadId, threadStatus(bot) === "running");
}

export function noteGroup(group: FtbotGroupState) {
  noteChat({ kind: "group", id: group.id }, group.threadId, group.working === true);
}

type Frame =
  | { kind: "hello"; resumed: boolean }
  | { kind: "message" | "message.patch"; threadId: string; message: FtbotMessage }
  | { kind: "thread"; threadId: string; activeLeafId: string }
  | { kind: "bot"; bot: FtbotBotState }
  | { kind: "group"; group: FtbotGroupState & { dm?: boolean } }
  | { kind: "bot.deleted" | "group.deleted" }
  | { kind: "crm" };

/** Everything the phone holds may be out of date: the computer could not replay what the phone missed. */
async function resync(client: FtbotClient) {
  for (const subscriber of chatSubscribers) subscriber.reload();
  try {
    const fleet = await client.api<{ bots: FtbotBotState[]; groups?: Array<FtbotGroupState & { dm?: boolean }> }>(
      "GET",
      "/api/bots?messages=0",
    );
    for (const bot of fleet.bots) noteBot(bot);
    for (const group of fleet.groups ?? []) if (!group.dm) noteGroup(group);
  } finally {
    signalRoster();
  }
}

function apply(client: FtbotClient, frame: Frame) {
  switch (frame.kind) {
    case "crm":
      signalCustomers();
      return;
    case "hello":
      signalCustomers();
      if (frame.resumed) signalRoster();
      else void resync(client).catch(() => {});
      return;
    case "message":
    case "message.patch": {
      const chat = threadChats.get(frame.threadId);
      if (chat) noteMessage(frame.threadId, chat, frame.message, frame.kind === "message.patch");
      return;
    }
    case "thread":
      noteLeaf(frame.threadId, frame.activeLeafId);
      return;
    case "bot":
      noteBot(frame.bot);
      signalRoster();
      return;
    case "group":
      if (!frame.group.dm) noteGroup(frame.group);
      signalRoster();
      return;
    case "bot.deleted":
    case "group.deleted":
      signalRoster();
      return;
  }
}

/** Follows the computer's event stream until the returned stop is called. */
export function followComputer(client: FtbotClient): () => void {
  const followed = client.events();
  void (async () => {
    try {
      for await (const event of followed.events) {
        let frame: Frame;
        try {
          frame = JSON.parse(event.data) as Frame;
        } catch {
          continue;
        }
        apply(client, frame);
      }
    } catch {
      signalRoster();
    }
  })();
  return () => followed.close();
}

export function resetLive() {
  buffered = [];
  droppedThrough = seq;
  reloadFloors.clear();
  threadSeqs.clear();
  branches.clear();
  openCards.clear();
  threadChats.clear();
  chatThreads.clear();
  workingThreads.clear();
  forgetSharedMedia();
}

/** A chat's events after `cursor` in the thread it has open: the buffered ones first, then live ones until `signal`
 * aborts. Rejects with ChatReload when the chat has to be read again. */
export function subscribeChatEvents(
  chat: FtbotChat,
  cursor: number,
  onEvent: (event: FtbotEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const key = chatKey(chat);
  const floor = Math.max(cursor, reloadFloors.get(key) ?? -1);
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve();
    // Events after the cursor fell out of the buffer: only a fresh snapshot has them. The next subscription starts
    // after this point, so it does not ask again.
    if (floor < droppedThrough) {
      reloadFloors.set(key, seq);
      return reject(new ChatReload());
    }
    const subscriber: ChatSubscriber = {
      chat: key,
      deliver(event) {
        if (event.chat !== key || event.seq <= floor) return;
        const open = chatThreads.get(key);
        if (open === undefined || event.threadId === open) onEvent(event);
      },
      reload() {
        finish();
        reject(new ChatReload());
      },
    };
    const finish = () => {
      chatSubscribers.delete(subscriber);
      signal.removeEventListener("abort", stop);
    };
    const stop = () => {
      finish();
      resolve();
    };
    signal.addEventListener("abort", stop, { once: true });
    for (const event of buffered) subscriber.deliver(event);
    chatSubscribers.add(subscriber);
  });
}

export async function subscribeRoster(onSignal: () => void, signal: AbortSignal) {
  rosterListeners.add(onSignal);
  try {
    await new Promise<void>((resolve) => {
      if (signal.aborted) resolve();
      else signal.addEventListener("abort", () => resolve(), { once: true });
    });
  } finally {
    rosterListeners.delete(onSignal);
  }
}
