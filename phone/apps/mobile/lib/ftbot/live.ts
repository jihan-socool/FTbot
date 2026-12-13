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
const BUFFERED_EVENTS = 500;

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

export type FtbotBotState = { id: string; threadId: string; activity?: string; busy?: boolean };

let seq = Date.now();
let buffered: FtbotEvent[] = [];
const threadListeners = new Set<(event: FtbotEvent) => void>();
const rosterListeners = new Set<() => void>();
const threadSeqs = new Map<string, MessageSeqs>();
const openCards = new Map<string, { botId: string; threadId: string; card: FtbotCard }>();
const threadBots = new Map<string, string>();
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
  if (buffered.length > BUFFERED_EVENTS) buffered = buffered.slice(-BUFFERED_EVENTS);
  for (const listener of threadListeners) listener(next);
}

function signalRoster() {
  for (const listener of rosterListeners) listener();
}

/** Remembers each open card of a loaded page, so an answer can find it. */
export function noteMessages(threadId: string, botId: string, messages: readonly FtbotMessage[]) {
  for (const message of messages) {
    if (cardAnswerable(message.card)) openCards.set(message.id, { botId, threadId, card: message.card });
    else openCards.delete(message.id);
  }
}

export function noteMessage(threadId: string, botId: string, message: FtbotMessage, patch: boolean) {
  const wasOpen = openCards.has(message.id);
  noteMessages(threadId, botId, [message]);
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

export function noteBot(bot: FtbotBotState) {
  threadBots.set(bot.threadId, bot.id);
  const working = bot.activity === "working" || (bot.busy === true && bot.activity !== "waiting-on-you");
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
  | { kind: "message" | "message.patch"; threadId: string; message: FtbotMessage }
  | { kind: "bot"; bot: FtbotBotState }
  | { kind: "bot.deleted" | "hello" | "group" | "group.deleted" };

function apply(frame: Frame) {
  switch (frame.kind) {
    case "message":
    case "message.patch": {
      const botId = threadBots.get(frame.threadId);
      if (botId) noteMessage(frame.threadId, botId, frame.message, frame.kind === "message.patch");
      return;
    }
    case "bot":
      noteBot(frame.bot);
      signalRoster();
      return;
    case "bot.deleted":
    case "hello":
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
        apply(frame);
      }
    } catch {
      signalRoster();
    }
  })();
  return () => followed.close();
}

export function resetLive() {
  buffered = [];
  threadSeqs.clear();
  openCards.clear();
  threadBots.clear();
  workingThreads.clear();
}

function untilAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

/** A bot's events after `cursor`: the buffered ones first, then live ones until `signal` aborts. */
export async function subscribeBotEvents(
  botId: string,
  cursor: number,
  onEvent: (event: FtbotEvent) => void,
  signal: AbortSignal,
) {
  const listener = (event: FtbotEvent) => {
    if (event.botId === botId && event.seq > cursor) onEvent(event);
  };
  for (const event of buffered) listener(event);
  threadListeners.add(listener);
  try {
    await untilAborted(signal);
  } finally {
    threadListeners.delete(listener);
  }
}

export async function subscribeRoster(onSignal: () => void, signal: AbortSignal) {
  rosterListeners.add(onSignal);
  try {
    await untilAborted(signal);
  } finally {
    rosterListeners.delete(onSignal);
  }
}
