import { t } from "@lingui/core/macro";
import { BOT_COLOR_LIST, parseBotAvatarValue } from "@rakazo/contracts";
import { SHIPPED_BOT_AVATAR_SHAPE_KEYS } from "@rakazo/core";
import type {
  Artifact,
  Group,
  ListedBot,
  Me,
  RpcPath,
  SearchHit,
  SpaceNavigation,
  ThreadMessage,
  ThreadMessagePage,
  ThreadSnapshot,
} from "@rakazo/contracts";
import { attachmentId, composeMessage, PICTURE_TYPES, storedAttachment, uploadId } from "./attachments";
import type { FtbotClient } from "./client";
import { fromBase64 } from "./core/bytes";
import { routinesRpc } from "./routines";
import {
  cardFor,
  FTBOT_SPACE_ID,
  type FtbotBotState,
  isWorking,
  liveCursor,
  noteBot,
  noteGroup,
  noteMessage,
  notePage,
  seqsFor,
  threadStatus,
} from "./live";
import {
  cardAnswerRequests,
  cardOpen,
  chatCardAnswerable,
  cardRunId,
  cardRunStatus,
  type FtbotChat,
  type FtbotMessage,
  formAnswer,
  messageBlocks,
  OWNER_ID,
  speakerOf,
  syntheticRun,
  threadMessage,
  turnRunId,
} from "./messages";
import { activeBranch, lastBotReply, type PairedBot } from "./roster";
import { noteSharedMedia } from "./shared-media";

export { FTBOT_SPACE_ID };
const PAGE = 50;
const PREVIEW_MESSAGES = 10;

/** The fields of the computer's `WireBot` (packages/phone-protocol) this app reads. */
type FtbotBot = FtbotBotState & {
  name: string;
  description: string;
  soul?: string;
  color: string;
  mascotBody?: string | null;
  unread: boolean;
  notifications: boolean;
  pinned?: boolean;
  hidden?: boolean;
  defaultBot?: { person?: string };
  messages?: FtbotMessage[];
  activeLeafId?: string | null;
};

/** The fields of the computer's `WireGroup` (packages/phone-protocol) this app reads. */
type FtbotGroup = {
  id: string;
  threadId: string;
  name: string;
  memberIds: string[];
  unread: boolean;
  createdAt: number;
  working?: boolean;
  dm?: boolean;
  messages?: FtbotMessage[];
  activeLeafId?: string | null;
};

type Fleet = { bots: FtbotBot[]; groups: FtbotGroup[] };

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

function latest(messages: FtbotMessage[] | undefined) {
  const last = messages?.findLast((message) =>
    messageBlocks(message).some((block) => block.kind === "text" || block.kind === "ask"),
  );
  return { preview: last ? previewText(last) : "", at: (last ?? messages?.at(-1))?.at };
}

const botColor = (color: string) => BOT_COLORS[color] ?? "#71717A";

type ShapeKey = (typeof SHIPPED_BOT_AVATAR_SHAPE_KEYS)[number];

const MASCOT_FOR_SHAPE: Record<ShapeKey, string> = {
  hex: "hexagon",
  wedge: "shield",
  squircle: "squircle",
  tablet: "capsule",
  pebble: "blob",
  blob: "circle",
  teardrop: "drop",
  cloud: "star",
};

const SHAPE_FOR_MASCOT: Record<string, ShapeKey> = {
  ...Object.fromEntries(Object.entries(MASCOT_FOR_SHAPE).map(([shape, body]) => [body, shape as ShapeKey])),
  diamond: "wedge",
};

/** The computer's mascot body for a phone shape; none for the default body. */
export function ftbotMascotBody(look: unknown): string | undefined {
  if (typeof look !== "string") return undefined;
  const parsed = parseBotAvatarValue(look);
  if (parsed.kind !== "shape") return undefined;
  const count = SHIPPED_BOT_AVATAR_SHAPE_KEYS.length;
  return MASCOT_FOR_SHAPE[SHIPPED_BOT_AVATAR_SHAPE_KEYS[((parsed.shapeIndex % count) + count) % count]!];
}

/** A computer bot's color and mascot body as the phone's avatar value. */
export function ftbotBotLook(bot: Pick<FtbotBot, "color" | "mascotBody">): string {
  const hex = botColor(bot.color);
  const shape = bot.mascotBody ? SHAPE_FOR_MASCOT[bot.mascotBody] : undefined;
  return shape ? `${hex}::shape_${SHIPPED_BOT_AVATAR_SHAPE_KEYS.indexOf(shape)}` : hex;
}

export function listedBot(bot: FtbotBot): PairedBot {
  const last = latest(bot.messages);
  const lastAt = iso(last.at);
  return {
    id: bot.id,
    spaceId: FTBOT_SPACE_ID,
    name: bot.name,
    title: "",
    description: bot.description,
    instructions: bot.soul ?? "",
    color: ftbotBotLook(bot),
    notifyOnFinish: bot.notifications,
    pinned: bot.pinned ?? false,
    sectionId: null,
    archivedAt: null,
    unread: bot.unread,
    parentBotId: null,
    memoryScope: null,
    threadId: bot.threadId,
    preview: last.preview,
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
    fleetManagement: true,
    replyMode: "chat",
    conversationMode: "shared",
    canEdit: true,
    canManageAccess: true,
    disabledBuiltinTools: [],
    webhookConfigured: false,
    spawnKey: null,
    ...(bot.defaultBot ? { defaultBot: bot.defaultBot } : {}),
    lastReply: lastBotReply(activeBranch(bot.messages ?? [], bot.activeLeafId), bot.id),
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

export function listedGroup(group: FtbotGroup, bots: readonly FtbotBot[]): Group {
  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  const last = latest(group.messages);
  return {
    id: group.id,
    spaceId: FTBOT_SPACE_ID,
    name: group.name,
    pinned: false,
    sectionId: null,
    archivedAt: null,
    members: group.memberIds.flatMap((id) => {
      const bot = byId.get(id);
      return bot ? [{ botId: id, name: bot.name, color: ftbotBotLook(bot) }] : [];
    }),
    threadId: group.threadId,
    preview: last.preview,
    unread: group.unread,
    updatedAt: iso(last.at ?? group.createdAt),
    createdAt: iso(group.createdAt),
  };
}

function notePreview(chat: FtbotChat, from: Pick<FtbotBot, "threadId" | "messages" | "activeLeafId">) {
  noteSharedMedia(from.threadId, chat, activeBranch(from.messages ?? [], from.activeLeafId));
}

async function fleet(client: FtbotClient, messages: boolean, signal?: AbortSignal): Promise<Fleet> {
  const reply = await client.api<{ bots: FtbotBot[]; groups?: FtbotGroup[] }>(
    "GET",
    `/api/bots?messages=${messages ? PREVIEW_MESSAGES : 0}`,
    undefined,
    signal,
  );
  const groups = (reply.groups ?? []).filter((group) => !group.dm);
  for (const bot of reply.bots) noteBot(bot);
  for (const group of groups) noteGroup(group);
  if (messages) {
    for (const bot of reply.bots) if (!bot.hidden) notePreview({ kind: "bot", id: bot.id }, bot);
    for (const group of groups) notePreview({ kind: "group", id: group.id }, group);
  }
  return { bots: reply.bots, groups };
}

const listedFleet = ({ bots, groups }: Fleet) => ({
  bots: bots.filter((bot) => !bot.hidden).map(listedBot),
  groups: groups.map((group) => listedGroup(group, bots)),
});

async function navigation(client: FtbotClient, signal?: AbortSignal): Promise<SpaceNavigation> {
  const listed = listedFleet(await fleet(client, true, signal));
  return {
    current: {
      id: FTBOT_SPACE_ID,
      name: client.pairing.name,
      bots: listed.bots,
      groups: listed.groups,
      externalConversations: [],
      botSections: [],
    },
    spaces: [
      {
        id: FTBOT_SPACE_ID,
        name: client.pairing.name,
        isDefault: true,
        hasContent: listed.bots.length + listed.groups.length > 0,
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

type ChatTarget = { chat: FtbotChat; threadId: string; base: string };

async function targetChat(
  client: FtbotClient,
  input: Target,
  procedure: string,
  signal?: AbortSignal,
): Promise<ChatTarget> {
  const { bots, groups } = await fleet(client, false, signal);
  if (input.botId) {
    const bot = bots.find((candidate) => candidate.id === input.botId);
    if (!bot) throw new Error(t`This bot is no longer on the computer.`);
    return { chat: { kind: "bot", id: bot.id }, threadId: bot.threadId, base: `/api/bots/${enc(bot.id)}` };
  }
  if (input.groupId) {
    const group = groups.find((candidate) => candidate.id === input.groupId);
    if (!group) throw new Error(t`This channel is no longer on the computer.`);
    return { chat: { kind: "group", id: group.id }, threadId: group.threadId, base: `/api/groups/${enc(group.id)}` };
  }
  throw new FtbotUnavailable(procedure);
}

const chatIds = (chat: FtbotChat) => (chat.kind === "bot" ? { botId: chat.id } : { groupId: chat.id });

function shownMessages(target: ChatTarget, shown: readonly FtbotMessage[]): ThreadMessage[] {
  const seqs = seqsFor(target.threadId);
  return shown.flatMap((message) => threadMessage(target.threadId, target.chat, message, seqs) ?? []);
}

const messagesPath = (threadId: string, query: string) =>
  `/api/threads/${enc(threadId)}/messages?limit=${PAGE}${query}`;

const olderCursor = (threadId: string, page: Page) =>
  page.hasMore && page.messages[0] ? seqsFor(threadId).seqOf(page.messages[0]) : null;

const shownChannelThreads = new Map<string, string>();

async function snapshot(client: FtbotClient, input: Target, signal?: AbortSignal): Promise<ThreadSnapshot> {
  const target = await targetChat(client, input, "threads/get", signal);
  const { chat, threadId } = target;
  if (chat.kind === "group") shownChannelThreads.set(chat.id, threadId);
  const cursor = liveCursor();
  let page = await client.api<Page>("GET", messagesPath(threadId, ""), undefined, signal);
  const leaf = page.activeLeafId;
  // The newest rows can all be on another branch than the one the computer shows.
  if (leaf && page.hasMore && !page.messages.some((message) => message.id === leaf))
    page = await client.api<Page>("GET", messagesPath(threadId, `&around=${enc(leaf)}`), undefined, signal);
  const shown = notePage(threadId, chat, page.messages, page.activeLeafId ?? null);
  const now = Date.now();
  const activeRuns = [
    ...(isWorking(threadId) ? [syntheticRun(turnRunId(threadId), chat.id, threadId, "running", now)] : []),
    ...shown
      .filter((message) => chatCardAnswerable(chat, message.card))
      .map((message) =>
        syntheticRun(cardRunId(message.id), speakerOf(chat, message) ?? chat.id, threadId, cardRunStatus(message.card!), message.at),
      ),
  ];
  return {
    threadId,
    spaceId: FTBOT_SPACE_ID,
    cursor,
    messages: shownMessages(target, shown),
    olderCursor: olderCursor(threadId, page),
    ...chatIds(chat),
    run: activeRuns[0] ?? null,
    activeRuns,
  };
}

async function olderPage(
  client: FtbotClient,
  input: Target & { before?: number; around?: { messageId?: string; seq?: number } },
  signal?: AbortSignal,
): Promise<ThreadMessagePage> {
  const target = await targetChat(client, input, "threads/messages", signal);
  const { threadId } = target;
  const seqs = seqsFor(threadId);
  const empty = { threadId, messages: [], olderCursor: null };
  let query = "";
  if (input.around) {
    const { messageId, seq } = input.around;
    const around = messageId ?? (seq === undefined ? undefined : seqs.idUpTo(seq));
    if (!around) return empty;
    query = `&around=${enc(around)}`;
  } else if (input.before !== undefined) {
    const before = seqs.idOf(input.before);
    if (!before) return empty;
    query = `&before=${enc(before)}`;
  }
  const page = await client.api<Page>("GET", messagesPath(threadId, query), undefined, signal);
  const shown = notePage(threadId, target.chat, page.messages);
  return { threadId, messages: shownMessages(target, shown), olderCursor: olderCursor(threadId, page) };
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

/** A picture or file from the phone, kept on the computer the way its own composer uploads one; sent as a tag. */
async function upload(
  client: FtbotClient,
  input: Target & { name: string; mimeType: string; contentBase64: string },
  signal?: AbortSignal,
): Promise<Artifact> {
  const kind = PICTURE_TYPES.has(input.mimeType) ? "image" : "file";
  const id = uploadId();
  const saved = await client.upload<{ path?: string; mime?: string; bytes?: number }>(
    kind === "image" ? `/api/attachments?uploadId=${id}` : `/api/files?uploadId=${id}&name=${enc(input.name)}`,
    fromBase64(input.contentBase64),
    input.mimeType,
    signal,
  );
  if (!saved.path) throw new Error(t`The computer did not keep the file.`);
  return {
    id: attachmentId({ kind, path: saved.path, name: input.name }),
    botId: input.botId ?? null,
    groupId: input.groupId ?? null,
    runId: null,
    name: input.name,
    description: null,
    mimeType: saved.mime ?? input.mimeType,
    size: saved.bytes ?? 0,
    version: 1,
    createdAt: new Date().toISOString(),
  };
}

/** The computer accepts a `sendId` once, so the same send asked again (a retry, a reconnect) posts nothing new. */
function send(
  client: FtbotClient,
  input: Target & { text?: string; artifactIds?: string[]; clientNonce?: string; expectedThreadId?: string },
  signal?: AbortSignal,
): Promise<Sent> {
  const attachments = (input.artifactIds ?? []).map((id) => {
    const attachment = storedAttachment(id);
    if (!attachment) throw new FtbotUnavailable("threads/send");
    return attachment;
  });
  const id = sendId(input.clientNonce);
  return once(sending, id, async () => {
    const target = await targetChat(client, input, "threads/send", signal);
    const expected =
      input.expectedThreadId ??
      (target.chat.kind === "group" ? shownChannelThreads.get(target.chat.id) : undefined) ??
      target.threadId;
    const reply = await client.api<{ message?: FtbotMessage; threadId?: string }>(
      "POST",
      `${target.base}/messages`,
      { text: composeMessage(input.text ?? "", attachments), threadId: expected, sendId: id },
      signal,
    );
    const threadId = reply.threadId ?? expected;
    const sent = reply.message ? noteMessage(threadId, target.chat, reply.message, false) : null;
    return { taskId: threadId, runId: turnRunId(threadId), seq: sent?.seq ?? Date.now() };
  });
}

function answer(
  client: FtbotClient,
  input: Target & { messageId: string; answer: string; dismiss?: true },
  signal?: AbortSignal,
) {
  const open = cardFor(input.messageId);
  const expected = input.botId ?? input.groupId;
  if (!open || (expected && open.chat.id !== expected))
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

function answerForm(
  client: FtbotClient,
  input: Target & { messageId: string; action: "accept" | "decline"; values?: Record<string, unknown> },
  signal?: AbortSignal,
) {
  if (input.action !== "accept") throw new FtbotUnavailable("threads/answerToolQuestion");
  const open = cardFor(input.messageId);
  if (!open) throw new Error(t`This request is no longer waiting for an answer.`);
  return answer(client, { ...input, answer: formAnswer(open.card, input.values ?? {}) }, signal);
}

async function markRead(client: FtbotClient, input: Target, signal?: AbortSignal) {
  const target = await targetChat(client, input, "threads/markRead", signal);
  await client.api("POST", `${target.base}/read`, { threadId: target.threadId }, signal);
  return { ok: true as const, unreadAfterSeq: null };
}

type FtbotSearchHit = {
  threadId: string;
  messageId: string;
  snippet: string;
  name: string;
  botId?: string;
  groupId?: string;
  onActivePath?: boolean;
};

const SEARCH_HITS = 25;

async function search(
  client: FtbotClient,
  input: { q?: string },
  signal?: AbortSignal,
): Promise<{ hits: SearchHit[] }> {
  const { bots, groups } = await fleet(client, false, signal);
  const shown = new Set([...bots.filter((bot) => !bot.hidden), ...groups].map((chat) => chat.threadId));
  const reply = await client.api<{ hits: FtbotSearchHit[] }>(
    "GET",
    `/api/search?q=${enc(input.q ?? "")}&limit=${SEARCH_HITS}`,
    undefined,
    signal,
  );
  return {
    hits: reply.hits
      .filter((hit) => shown.has(hit.threadId) && hit.onActivePath !== false)
      .flatMap((hit): SearchHit[] => {
        const shared = { kind: "message" as const, title: hit.name, snippet: hit.snippet, messageId: hit.messageId };
        if (hit.groupId) return [{ ...shared, groupId: hit.groupId, groupName: hit.name }];
        if (hit.botId) return [{ ...shared, botId: hit.botId, botName: hit.name }];
        return [];
      })
      .slice(0, SEARCH_HITS),
  };
}

async function group(client: FtbotClient, input: { groupId?: string }, signal?: AbortSignal): Promise<Group> {
  const { bots, groups } = await fleet(client, true, signal);
  const found = groups.find((candidate) => candidate.id === input.groupId);
  if (!found) throw new Error(t`This channel is no longer on the computer.`);
  return listedGroup(found, bots);
}

async function fleetBot(client: FtbotClient, botId: unknown, messages: boolean, signal?: AbortSignal) {
  const found = (await fleet(client, messages, signal)).bots.find((candidate) => candidate.id === botId);
  if (!found) throw new Error(t`This bot is no longer on the computer.`);
  return found;
}

/** Rakazo's bot fields that a paired device may change, as the computer's profile route names them. Every other
 * setting stays on the computer. */
const PROFILE_FIELDS: Record<string, string> = {
  name: "name",
  description: "description",
  instructions: "soul",
  notifyOnFinish: "notifications",
};
/** How a bot is shown, which PATCH /api/bots/:id takes from a paired device. */
const DISPLAY_FIELDS: Record<string, string> = { pinned: "pinned" };
const BOT_GUARDS = new Set(["botId", "expectedInstructions"]);

async function updateBot(
  client: FtbotClient,
  input: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<ListedBot> {
  const patch: Record<string, unknown> = {};
  const display: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (BOT_GUARDS.has(key) || value === undefined) continue;
    const field = PROFILE_FIELDS[key] ?? DISPLAY_FIELDS[key];
    if (!field) throw new FtbotUnavailable("bots/update");
    (PROFILE_FIELDS[key] ? patch : display)[field] = value;
  }
  if (typeof input.expectedInstructions === "string") {
    const current = await fleetBot(client, input.botId, false, signal);
    if ((current.soul ?? "") !== input.expectedInstructions)
      throw new Error(t`The instructions changed on the computer. Go back and open them again.`);
  }
  if (Object.keys(patch).length)
    await client.api("PATCH", `/api/bots/${enc(String(input.botId))}/profile`, patch, signal);
  if (Object.keys(display).length)
    await client.api("PATCH", `/api/bots/${enc(String(input.botId))}`, display, signal);
  return listedBot(await fleetBot(client, input.botId, true, signal));
}

async function markUnread(client: FtbotClient, input: Target, signal?: AbortSignal) {
  if (!input.botId) throw new FtbotUnavailable("threads/markUnread");
  await client.api("PATCH", `/api/bots/${enc(input.botId)}`, { unread: true }, signal);
  return { ok: true as const };
}

const FTBOT_COLOR_FOR: Record<string, string> = { violet: "purple", magenta: "pink", gray: "silver", white: "chrome" };

/** The computer's palette key for a Rakazo palette color; none for a color the computer lacks, so it picks one. */
export function ftbotColorKey(color: unknown): string | undefined {
  if (typeof color !== "string") return undefined;
  const parsed = parseBotAvatarValue(color);
  const hex = (parsed.kind === "shape" || parsed.kind === "color" ? parsed.color : color).toUpperCase();
  const picked = BOT_COLOR_LIST.find((entry) => entry.hex === hex || entry.previousHex === hex);
  const key = picked ? (FTBOT_COLOR_FOR[picked.id] ?? picked.id) : color;
  return key in BOT_COLORS ? key : undefined;
}

async function createBot(client: FtbotClient, input: Record<string, unknown>, signal?: AbortSignal): Promise<ListedBot> {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) throw new FtbotUnavailable("bots/create");
  const color = ftbotColorKey(input.color);
  const mascotBody = ftbotMascotBody(input.color);
  const reply = await client.api<{ bot: FtbotBot }>(
    "POST",
    "/api/bots",
    {
      name,
      settings: {
        ...(color ? { color } : {}),
        ...(mascotBody ? { mascotBody } : {}),
        notifications: input.notifyOnFinish !== false,
      },
    },
    signal,
  );
  noteBot(reply.bot);
  return listedBot(reply.bot);
}

const NO_VOICE = { configured: false, ready: false, transcribe: false, provider: null, voiceId: "" };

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
      return listedFleet(await fleet(client, true, signal)).bots;
    case "groups/list":
      return listedFleet(await fleet(client, true, signal)).groups;
    case "bots/get":
      return listedBot(await fleetBot(client, input.botId, true, signal));
    case "bots/update":
      return updateBot(client, input, signal);
    case "bots/create":
      return createBot(client, input, signal);
    case "groups/get":
      return group(client, input, signal);
    case "botSections/list":
      return [];
    case "search/query":
      return search(client, input as { q?: string }, signal);
    case "voice/status":
      return NO_VOICE;
    case "threads/get":
      return snapshot(client, input, signal);
    case "threads/head":
      return { threadId: (await targetChat(client, input, procedure, signal)).threadId, cursor: liveCursor() };
    case "threads/messages":
      return olderPage(client, input as Parameters<typeof olderPage>[1], signal);
    case "artifacts/create":
      return upload(client, input as Parameters<typeof upload>[1], signal);
    case "threads/send":
      return send(client, input, signal);
    case "threads/answer":
      return answer(client, input as Target & { messageId: string; answer: string; dismiss?: true }, signal);
    case "threads/answerToolQuestion":
      return answerForm(client, input as Parameters<typeof answerForm>[1], signal);
    case "threads/markRead":
      return markRead(client, input, signal);
    case "threads/markUnread":
      return markUnread(client, input, signal);
    default: {
      const routines = procedure.startsWith("routines/")
        ? await routinesRpc(client, procedure, input, signal)
        : undefined;
      if (routines === undefined) throw new FtbotUnavailable(procedure);
      return routines;
    }
  }
}
