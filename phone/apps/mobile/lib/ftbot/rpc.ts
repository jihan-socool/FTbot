import { t } from "@lingui/core/macro";
import type {
  ListedBot,
  Me,
  RpcPath,
  SpaceNavigation,
  ThreadMessage,
  ThreadMessagePage,
  ThreadSnapshot,
} from "@rakazo/contracts";
import type { FtbotClient } from "./client";
import {
  cardFor,
  FTBOT_SPACE_ID,
  type FtbotBotState,
  isWorking,
  liveCursor,
  noteBot,
  noteMessage,
  notePage,
  seqsFor,
  threadStatus,
} from "./live";
import {
  cardAnswerRequests,
  cardAnswerable,
  cardOpen,
  cardRunId,
  type FtbotMessage,
  messageBlocks,
  OWNER_ID,
  syntheticRun,
  threadMessage,
  turnRunId,
} from "./messages";

export { FTBOT_SPACE_ID };
const PAGE = 50;
const PREVIEW_MESSAGES = 10;

/** The fields of the computer's `WireBot` (packages/phone-protocol) this app reads. */
type FtbotBot = FtbotBotState & {
  name: string;
  description: string;
  soul?: string;
  color: string;
  unread: boolean;
  notifications: boolean;
  pinned?: boolean;
  hidden?: boolean;
  messages?: FtbotMessage[];
};

const BOT_COLORS: Record<string, string> = {
  green: "#009957",
  blue: "#377FE6",
  red: "#D94B52",
  orange: "#E78531",
  purple: "#8057C8",
  cyan: "#0EA5C6",
  pink: "#D84F8B",
  yellow: "#D8A729",
  teal: "#01A492",
  coral: "#E5634E",
  silver: "#A8ADB4",
  chrome: "#B3BAC4",
};

export class FtbotUnavailable extends Error {
  constructor(readonly procedure: string) {
    super(t`This isn’t available with FTbot yet.`);
    this.name = "FtbotUnavailable";
  }
}

function iso(ms: number | undefined): string {
  return new Date(typeof ms === "number" && ms > 0 ? ms : 0).toISOString();
}

function previewText(message: FtbotMessage): string {
  const block = messageBlocks(message)[0];
  return block?.kind === "text" || block?.kind === "ask" ? block.text : "";
}

export function listedBot(bot: FtbotBot): ListedBot {
  const last = bot.messages?.findLast((message) =>
    messageBlocks(message).some((block) => block.kind === "text" || block.kind === "ask"),
  );
  const lastAt = iso((last ?? bot.messages?.at(-1))?.at);
  return {
    id: bot.id,
    spaceId: FTBOT_SPACE_ID,
    name: bot.name,
    title: "",
    description: bot.description,
    instructions: bot.soul ?? "",
    color: BOT_COLORS[bot.color] ?? "#71717A",
    notifyOnFinish: bot.notifications,
    pinned: bot.pinned ?? false,
    sectionId: null,
    archivedAt: null,
    unread: bot.unread,
    parentBotId: null,
    memoryScope: null,
    threadId: bot.threadId,
    preview: last ? previewText(last) : "",
    status: threadStatus(bot),
    runErrorId: null,
    computerMode: "dedicated",
    updatedAt: lastAt,
    createdAt: lastAt,
    voiceId: null,
    autoSpeak: false,
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
    teamChatAmbientEnabled: false,
    teamChatRules: "",
    fleetManagement: false,
    replyMode: "chat",
    conversationMode: "shared",
    canEdit: true,
    canManageAccess: true,
    disabledBuiltinTools: [],
    webhookConfigured: false,
    spawnKey: null,
  };
}

function me(client: FtbotClient): Me {
  return {
    labs: [],
    labsAvailable: [],
    ticketBoardEnabled: false,
    phoneCallsEnabled: false,
    navLinks: [],
    userId: OWNER_ID,
    email: "owner@ftbot.invalid",
    name: client.pairing.name,
    spaceId: FTBOT_SPACE_ID,
    isDeploymentOwner: true,
    isAdmin: true,
    needsModel: false,
    defaultProvider: null,
    defaultModel: null,
    hostCredentialProvider: null,
    hostCredentialSource: null,
    computerHost: "this-mac",
    canChooseHostComputer: false,
    sandboxProvider: "ftbot",
    mcpStdioEnabled: false,
    avatarStyle: "organic",
    billingEnabled: false,
  };
}

async function fleet(client: FtbotClient, messages: boolean, signal?: AbortSignal): Promise<FtbotBot[]> {
  const reply = await client.api<{ bots: FtbotBot[] }>(
    "GET",
    `/api/bots?messages=${messages ? PREVIEW_MESSAGES : 0}`,
    undefined,
    signal,
  );
  for (const bot of reply.bots) noteBot(bot);
  return reply.bots;
}

async function bots(client: FtbotClient, signal?: AbortSignal): Promise<ListedBot[]> {
  return (await fleet(client, true, signal)).filter((bot) => !bot.hidden).map(listedBot);
}

async function navigation(client: FtbotClient, signal?: AbortSignal): Promise<SpaceNavigation> {
  const listed = await bots(client, signal);
  return {
    current: {
      id: FTBOT_SPACE_ID,
      name: client.pairing.name,
      bots: listed,
      groups: [],
      externalConversations: [],
      botSections: [],
    },
    spaces: [
      {
        id: FTBOT_SPACE_ID,
        name: client.pairing.name,
        isDefault: true,
        hasContent: listed.length > 0,
        bots: [],
        groups: [],
        externalConversations: [],
        botSections: [],
      },
    ],
    firstBotDue: false,
  };
}

type Target = { botId?: string; groupId?: string };
type Page = { messages: FtbotMessage[]; hasMore?: boolean; activeLeafId?: string | null };
const enc = encodeURIComponent;

async function targetBot(
  client: FtbotClient,
  input: Target,
  procedure: string,
  signal?: AbortSignal,
): Promise<FtbotBot> {
  if (!input.botId) throw new FtbotUnavailable(procedure);
  const bot = (await fleet(client, false, signal)).find((candidate) => candidate.id === input.botId);
  if (!bot) throw new Error(t`This bot is no longer on the computer.`);
  return bot;
}

function shownMessages(bot: FtbotBot, shown: readonly FtbotMessage[]): ThreadMessage[] {
  const seqs = seqsFor(bot.threadId);
  return shown.flatMap((message) => threadMessage(bot.threadId, bot.id, message, seqs) ?? []);
}

const olderCursor = (bot: FtbotBot, page: Page) =>
  page.hasMore && page.messages[0] ? seqsFor(bot.threadId).seqOf(page.messages[0]) : null;

const messagesPath = (threadId: string, query: string) =>
  `/api/threads/${enc(threadId)}/messages?limit=${PAGE}${query}`;

async function snapshot(client: FtbotClient, input: Target, signal?: AbortSignal): Promise<ThreadSnapshot> {
  const bot = await targetBot(client, input, "threads/get", signal);
  const cursor = liveCursor();
  let page = await client.api<Page>("GET", messagesPath(bot.threadId, ""), undefined, signal);
  const leaf = page.activeLeafId;
  // The newest rows can all be on another branch than the one the computer shows.
  if (leaf && page.hasMore && !page.messages.some((message) => message.id === leaf))
    page = await client.api<Page>("GET", messagesPath(bot.threadId, `&around=${enc(leaf)}`), undefined, signal);
  const shown = notePage(bot.threadId, bot.id, page.messages, page.activeLeafId ?? null);
  const now = Date.now();
  const activeRuns = [
    ...(isWorking(bot.threadId)
      ? [syntheticRun(turnRunId(bot.threadId), bot.id, bot.threadId, "running", now)]
      : []),
    ...shown
      .filter((message) => cardAnswerable(message.card))
      .map((message) =>
        syntheticRun(cardRunId(message.id), bot.id, bot.threadId, "waiting_input", message.at),
      ),
  ];
  return {
    threadId: bot.threadId,
    spaceId: FTBOT_SPACE_ID,
    cursor,
    messages: shownMessages(bot, shown),
    olderCursor: olderCursor(bot, page),
    botId: bot.id,
    run: activeRuns[0] ?? null,
    activeRuns,
  };
}

async function olderPage(
  client: FtbotClient,
  input: Target & { before?: number },
  signal?: AbortSignal,
): Promise<ThreadMessagePage> {
  const bot = await targetBot(client, input, "threads/messages", signal);
  const before = input.before === undefined ? undefined : seqsFor(bot.threadId).idOf(input.before);
  if (input.before !== undefined && !before)
    return { threadId: bot.threadId, messages: [], olderCursor: null };
  const page = await client.api<Page>(
    "GET",
    messagesPath(bot.threadId, before ? `&before=${enc(before)}` : ""),
    undefined,
    signal,
  );
  const shown = notePage(bot.threadId, bot.id, page.messages);
  return { threadId: bot.threadId, messages: shownMessages(bot, shown), olderCursor: olderCursor(bot, page) };
}

/** One request per key at a time: a second tap or a retry while the first is on its way waits for that one. */
function once<T>(running: Map<string, Promise<T>>, key: string, run: () => Promise<T>): Promise<T> {
  const current = running.get(key);
  if (current) return current;
  const next = run().finally(() => running.delete(key));
  running.set(key, next);
  return next;
}

const SEND_ID = /^[A-Za-z0-9_-]{16,80}$/;

function sendId(nonce: string | undefined): string {
  if (nonce && SEND_ID.test(nonce)) return nonce;
  const random = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `send-${(nonce ?? random).replace(/[^A-Za-z0-9_-]/g, "_")}`.padEnd(16, "_").slice(0, 80);
}

type Sent = { taskId: string; runId: string; seq: number };
const sending = new Map<string, Promise<Sent>>();
const answering = new Map<string, Promise<{ ok: true }>>();

/** The computer accepts a `sendId` once, so the same send asked again (a retry, a reconnect) posts nothing new. */
function send(
  client: FtbotClient,
  input: Target & { text?: string; artifactIds?: string[]; clientNonce?: string; expectedThreadId?: string },
  signal?: AbortSignal,
): Promise<Sent> {
  if (input.artifactIds?.length) throw new FtbotUnavailable("threads/send");
  const id = sendId(input.clientNonce);
  return once(sending, id, async () => {
    const bot = await targetBot(client, input, "threads/send", signal);
    const reply = await client.api<{ message?: FtbotMessage; threadId?: string }>(
      "POST",
      `/api/bots/${enc(bot.id)}/messages`,
      { text: input.text ?? "", threadId: input.expectedThreadId ?? bot.threadId, sendId: id },
      signal,
    );
    const threadId = reply.threadId ?? input.expectedThreadId ?? bot.threadId;
    const sent = reply.message ? noteMessage(threadId, bot.id, reply.message, false) : null;
    return { taskId: threadId, runId: turnRunId(threadId), seq: sent?.seq ?? Date.now() };
  });
}

function answer(
  client: FtbotClient,
  input: Target & { messageId: string; answer: string; dismiss?: true },
  signal?: AbortSignal,
) {
  const open = cardFor(input.messageId);
  if (!open || (input.botId && open.botId !== input.botId))
    throw new Error(t`This request is no longer waiting for an answer.`);
  return once(answering, input.messageId, async () => {
    // Someone may have answered it on the computer while this phone was away.
    const current = await client.api<Page>(
      "GET",
      `/api/threads/${enc(open.threadId)}/messages?limit=1&around=${enc(input.messageId)}`,
      undefined,
      signal,
    );
    const card = current.messages.find((message) => message.id === input.messageId)?.card;
    if (!cardOpen(card)) throw new Error(t`This request is no longer waiting for an answer.`);
    for (const step of cardAnswerRequests(
      open.botId,
      open.threadId,
      input.messageId,
      card,
      input.answer,
      input.dismiss === true,
    ))
      await client.api(step.method, step.path, step.json, signal);
    return { ok: true as const };
  });
}

async function markRead(client: FtbotClient, input: Target, signal?: AbortSignal) {
  const bot = await targetBot(client, input, "threads/markRead", signal);
  await client.api("POST", `/api/bots/${enc(bot.id)}/read`, { threadId: bot.threadId }, signal);
  return { ok: true as const, unreadAfterSeq: null };
}

/** Answers a Rakazo procedure from the paired FTbot computer. Once `signal` aborts, no further request goes out. */
export async function ftbotRpc(
  client: FtbotClient,
  procedure: RpcPath,
  body: unknown = {},
  signal?: AbortSignal,
): Promise<unknown> {
  const input = (body ?? {}) as Record<string, unknown> & Target;
  switch (procedure) {
    case "me":
      return me(client);
    case "spaces/list":
      return navigation(client, signal);
    case "computer/updates":
      return [];
    case "bots/list":
      return bots(client, signal);
    case "groups/list":
    case "botSections/list":
      return [];
    case "threads/get":
      return snapshot(client, input, signal);
    case "threads/head":
      return {
        threadId: (await targetBot(client, input, procedure, signal)).threadId,
        cursor: liveCursor(),
      };
    case "threads/messages":
      return olderPage(client, input as Target & { before?: number }, signal);
    case "threads/send":
      return send(client, input, signal);
    case "threads/answer":
      return answer(client, input as Target & { messageId: string; answer: string; dismiss?: true }, signal);
    case "threads/markRead":
      return markRead(client, input, signal);
    default:
      throw new FtbotUnavailable(procedure);
  }
}
