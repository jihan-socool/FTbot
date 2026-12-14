import type { FtbotClient } from "./client";
import {
  cardAnswerable,
  cardRunId,
  type FtbotCard,
  type FtbotMessage,
  MessageSeqs,
  OWNER_ID,
  threadMessage,
  turnRunId,
} from "./messages";

export const FTBOT_SPACE_ID = "ftbot";
const BUFFERED_EVENTS = 2_000;

export type FtbotEvent = {
  id: string;
  spaceId: string;
  threadId: string;
  botId: string;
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

type ChatSubscriber = { botId: string; deliver(event: FtbotEvent): void; reload(): void };

let seq = Date.now();
let buffered: FtbotEvent[] = [];
let droppedThrough = -1;
const chatSubscribers = new Set<ChatSubscriber>();
const reloadFloors = new Map<string, number>();
const rosterListeners = new Set<() => void>();
const threadSeqs = new Map<string, MessageSeqs>();
const branches = new Map<string, Branch>();
const openCards = new Map<string, { botId: string; threadId: string; card: FtbotCard }>();
const threadBots = new Map<string, string>();
const botThreads = new Map<string, string>();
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

function reloadChat(botId: string) {
  for (const subscriber of chatSubscribers) if (subscriber.botId === botId) subscriber.reload();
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
  botId: string,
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
  for (const message of shown) noteCard(threadId, botId, message);
  if (leaf !== undefined) showAside(threadId, botId, branch);
  return shown;
}

function showAside(threadId: string, botId: string, branch: Branch) {
  for (;;) {
    const next = [...branch.aside.values()].find((message) => branch.parents.get(message.id) === branch.leaf);
    if (!next) return;
    branch.aside.delete(next.id);
    branch.leaf = next.id;
    branch.path?.add(next.id);
    show(threadId, botId, next, false);
  }
}

function noteCard(threadId: string, botId: string, message: FtbotMessage) {
  if (message.card && cardAnswerable(message.card)) openCards.set(message.id, { botId, threadId, card: message.card });
  else openCards.delete(message.id);
}

function show(threadId: string, botId: string, message: FtbotMessage, patch: boolean) {
  const wasOpen = openCards.has(message.id);
  noteCard(threadId, botId, message);
  const mapped = threadMessage(threadId, botId, message, seqsFor(threadId));
  if (!mapped) return mapped;
  const open = openCards.has(message.id);
  if (open && !wasOpen)
    emit({
      type: "run.waiting_input",
      threadId,
      botId,
      runId: cardRunId(message.id),
      payload: { userId: OWNER_ID },
    });
  emit({
    type: patch ? "thread.message.updated" : "thread.message.created",
    threadId,
    botId,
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
    emit({ type: "run.completed", threadId, botId, runId: cardRunId(message.id), payload: {} });
  return mapped;
}

/** A message the computer sent or changed. Only the branch the computer shows reaches the chat: a new message joins it
 * when it follows its leaf, and one on another branch waits until the computer moves its leaf there. */
export function noteMessage(threadId: string, botId: string, message: FtbotMessage, patch: boolean) {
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
  return show(threadId, botId, message, patch);
}

/** The computer moved a thread's leaf: an edit started a branch, or someone switched branches. */
export function noteLeaf(threadId: string, leaf: string) {
  const branch = branches.get(threadId);
  if (!branch || branch.leaf === leaf) return;
  branch.leaf = leaf;
  branch.path = null;
  const botId = threadBots.get(threadId);
  if (botId && botThreads.get(botId) === threadId) reloadChat(botId);
}

export function noteBot(bot: FtbotBotState) {
  const previous = botThreads.get(bot.id);
  threadBots.set(bot.threadId, bot.id);
  botThreads.set(bot.id, bot.threadId);
  if (previous !== undefined && previous !== bot.threadId) {
    reloadChat(bot.id);
    emit({ type: "bot.updated", threadId: bot.threadId, botId: bot.id, payload: {} });
  }
  const working = threadStatus(bot) === "running";
  if (working === workingThreads.has(bot.threadId)) return;
  if (working) workingThreads.add(bot.threadId);
  else workingThreads.delete(bot.threadId);
  emit({
    type: working ? "run.started" : "run.completed",
    threadId: bot.threadId,
    botId: bot.id,
    runId: turnRunId(bot.threadId),
    payload: working ? { trigger: "user", userId: OWNER_ID } : {},
  });
}

type Frame =
  | { kind: "hello"; resumed: boolean }
  | { kind: "message" | "message.patch"; threadId: string; message: FtbotMessage }
  | { kind: "thread"; threadId: string; activeLeafId: string }
  | { kind: "bot"; bot: FtbotBotState }
  | { kind: "bot.deleted" | "group" | "group.deleted" };

/** Everything the phone holds may be out of date: the computer could not replay what the phone missed. */
async function resync(client: FtbotClient) {
  for (const subscriber of chatSubscribers) subscriber.reload();
  try {
    const { bots } = await client.api<{ bots: FtbotBotState[] }>("GET", "/api/bots?messages=0");
    for (const bot of bots) noteBot(bot);
  } finally {
    signalRoster();
  }
}

function apply(client: FtbotClient, frame: Frame) {
  switch (frame.kind) {
    case "hello":
      if (frame.resumed) signalRoster();
      else void resync(client).catch(() => {});
      return;
    case "message":
    case "message.patch": {
      const botId = threadBots.get(frame.threadId);
      if (botId) noteMessage(frame.threadId, botId, frame.message, frame.kind === "message.patch");
      return;
    }
    case "thread":
      noteLeaf(frame.threadId, frame.activeLeafId);
      return;
    case "bot":
      noteBot(frame.bot);
      signalRoster();
      return;
    case "bot.deleted":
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
  threadBots.clear();
  botThreads.clear();
  workingThreads.clear();
}

/** A bot's events after `cursor` in the thread it has open: the buffered ones first, then live ones until `signal`
 * aborts. Rejects with ChatReload when the chat has to be read again. */
export function subscribeBotEvents(
  botId: string,
  cursor: number,
  onEvent: (event: FtbotEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const floor = Math.max(cursor, reloadFloors.get(botId) ?? -1);
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve();
    // Events after the cursor fell out of the buffer: only a fresh snapshot has them. The next subscription starts
    // after this point, so it does not ask again.
    if (floor < droppedThrough) {
      reloadFloors.set(botId, seq);
      return reject(new ChatReload());
    }
    const subscriber: ChatSubscriber = {
      botId,
      deliver(event) {
        if (event.botId !== botId || event.seq <= floor) return;
        const open = botThreads.get(botId);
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
