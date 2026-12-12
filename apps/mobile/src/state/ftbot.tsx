// The paired computer for the whole app: the client, its connection status, the model its events keep current, and the
// actions screens use. Reconnects on a network change and when the app returns to the foreground.
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";

import type { ConnectionStatus } from "../core/connection.ts";
import type { EventStream } from "../core/http.ts";
import { ApiError, FtbotClient } from "../lib/client.ts";
import { busyThread, cardAnswerRequests, emptyModel, unconfirmedSends, liveTurnId, reduce, unreadThreads, type BotQueuedMessages, type Model, type OptionCardData, type SearchHit, type Outgoing, type ServerFrame, type WireBot, type WireGroup, type WireMessage } from "../lib/model.ts";
import * as Crypto from "expo-crypto";
import { toBase64 } from "../core/bytes.ts";
import type { AppTrigger, Routine, RoutineRun, WebhookTrigger } from "../lib/routines.ts";
import type { Api } from "../lib/bot-settings.ts";
import { modelChangeRequest, type InstancesResponse, type ModelSelection, type WireInstance } from "../lib/models.ts";
import { clearDrafts } from "../lib/draft-store.ts";
import { clearOutbox, loadOutbox, outboxOwner, saveOutbox } from "../lib/outbox-store.ts";
import { clearPairing, loadPairing, savePairing, type Pairing } from "../lib/pairing-store.ts";
import { nativeSocketFactory, watchNetwork } from "../../modules/ftbot-socket/index.ts";
import type { WidgetOther, WidgetValues } from "../../../../packages/phone-protocol/src/widget.ts";

const PAGE = 50;
/** Newest messages of each bot's current thread, read with the bot list: enough to find what waits on the person. */
const FLEET_MESSAGES = 30;

interface FtbotContext {
  /** undefined while the Keychain is read. */
  pairing: Pairing | null | undefined;
  status: ConnectionStatus | null;
  /** False while iOS reports no network path at all. */
  online: boolean;
  /** When the connection last dropped after being open: what the screens show is as of then. Null while open or never. */
  droppedAt: number | null;
  model: Model;
  /** The computer's AI engines and their models; null until read, or when this phone may not read them (paired for
   * chat only). */
  engines: WireInstance[] | null;
  error: string | null;
  paired(pairing: Pairing): Promise<void>;
  unpair(): Promise<void>;
  retry(): void;
  refresh(): Promise<void>;
  loadThread(threadId: string, older?: boolean): Promise<void>;
  /** Messages the phone is sending or could not send, until the computer has them. */
  outbox: Outgoing[];
  /** Never throws: a message that does not go out stays in `outbox` with its error, to retry or discard. */
  send(bot: WireBot, text: string, threadId?: string): Promise<void>;
  /** As `send`, to a channel: the room decides which bots answer. */
  sendToGroup(group: WireGroup, text: string): Promise<void>;
  /** Makes a channel of these bots on the computer and returns its id. */
  createGroup(name: string, memberIds: string[]): Promise<string>;
  markGroupRead(group: WireGroup): void;
  /** Stops the bot answering in the channel. */
  stopGroup(group: WireGroup): Promise<void>;
  retrySend(sendId: string): Promise<void>;
  discardSend(sendId: string): void;
  /** Sends `text` in place of the person's message `messageId`, as the desktop's Edit does: a new branch from there. */
  edit(bot: WireBot, threadId: string, messageId: string, text: string): Promise<void>;
  react(threadId: string, messageId: string, emoji: string, on: boolean): Promise<void>;
  setPinned(bot: WireBot, pinned: boolean): Promise<void>;
  /** Saves a picture or file on the computer for a message; the path goes in the message's attachment tag. */
  upload(bytes: Uint8Array, kind: "image" | "file", name: string, mime: string): Promise<string>;
  /** A request to the paired computer, for screens that read and change its settings. */
  api: Api;
  routines(): Promise<{ routines: Routine[]; runs: RoutineRun[] }>;
  setRoutineEnabled(routineId: string, enabled: boolean): Promise<void>;
  runRoutine(routineId: string): Promise<void>;
  saveRoutine(routineId: string | undefined, input: Record<string, unknown>): Promise<Routine>;
  deleteRoutine(routineId: string): Promise<void>;
  cancelRoutineRun(runId: string): Promise<void>;
  triggers(): Promise<{ webhooks: WebhookTrigger[]; apps: AppTrigger[] }>;
  /** A picture as a data URI for <Image>, kept in memory only: one the computer serves at `path`, or, with `from`, a file that message shares. */
  image(path: string, from?: { threadId: string; messageId: string }): Promise<string>;
  /** Stops the turn in `threadId`, by default the bot's busy conversation. */
  stop(bot: WireBot, threadId?: string): Promise<void>;
  answer(botId: string, threadId: string, messageId: string, card: OptionCardData, answer: string): Promise<void>;
  markRead(bot: WireBot): void;
  markAllRead(bot: WireBot): void;
  markUnread(bot: WireBot): void;
  /** Makes a bot from the computer's New bot defaults; a paired phone may set only its name. */
  createBot(name?: string): Promise<string>;
  /** Opens a new conversation with the bot and selects it; the chat calls it on the first send, as the desktop does. */
  newChat(bot: WireBot): Promise<string>;
  /** Selects one of the bot's conversations (on the computer too, as on the desktop). */
  switchChat(bot: WireBot, threadId: string): Promise<void>;
  patchChat(bot: WireBot, threadId: string, patch: { title?: string; archivedAt?: number | null; pinnedMessageId?: string | null }): Promise<void>;
  deleteChat(bot: WireBot, threadId: string): Promise<WireBot | undefined>;
  sendQueuedNow(bot: WireBot, threadId: string, queueId: string): Promise<void>;
  removeQueued(bot: WireBot, threadId: string, queueId: string): Promise<void>;
  search(query: string, threadId?: string): Promise<SearchHit[]>;
  /** Watches a bot's browser: frames, tabs, address and who holds it, until `close`. */
  browserLive(botId: string, threadId: string): Promise<EventStream>;
  browserAction(botId: string, threadId: string, viewerId: string, body: Record<string, unknown>): Promise<void>;
  /** Presses a button of a bot's widget, as the desktop sends it: the server turns it into the person's answer. */
  press(bot: WireBot, threadId: string, message: WireMessage, ref: string, values?: WidgetValues, other?: WidgetOther): Promise<void>;
  /** Reads the computer's engines again. */
  loadEngines(): Promise<WireInstance[] | null>;
  /** Runs the conversation on another of the computer's models; `forBot` also makes it the bot's model. */
  chooseModel(bot: WireBot, threadId: string, selection: ModelSelection, forBot: boolean): Promise<void>;
}

const IMAGE_CACHE = 48;

const newSendId = () => `ios-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const Context = createContext<FtbotContext | null>(null);

export function useFtbot(): FtbotContext {
  const value = useContext(Context);
  if (!value) throw new Error("useFtbot outside FtbotProvider");
  return value;
}

const fetchPage = (client: FtbotClient, threadId: string, before: string) =>
  client.api<{ messages: WireMessage[]; hasMore?: boolean; activeLeafId?: string | null }>(
    "GET", `/api/threads/${encodeURIComponent(threadId)}/messages?limit=${PAGE}${before}`);

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function FtbotProvider({ children }: { children: ReactNode }) {
  const [pairing, setPairing] = useState<Pairing | null | undefined>(undefined);
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [model, dispatch] = useReducer(reduce, undefined, emptyModel);
  const [outbox, setOutbox] = useState<Outgoing[]>([]);
  const outboxNow = useRef(outbox);
  outboxNow.current = outbox;
  const [online, setOnline] = useState(true);
  const [droppedAt, setDroppedAt] = useState<number | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    const open = status?.kind === "open";
    if (open) setDroppedAt(null);
    else if (wasOpen.current) setDroppedAt(Date.now());
    wasOpen.current = open;
  }, [status]);
  const outboxRead = useRef<string | null>(null);
  const images = useRef(new Map<string, Promise<string>>());
  const answering = useRef(new Set<string>());
  const [engines, setEngines] = useState<WireInstance[] | null>(null);
  const clientRef = useRef<FtbotClient | null>(null);

  const readEngines = useCallback(async (client: FtbotClient) => {
    try {
      const reply = await client.api<InstancesResponse>("GET", "/api/instances");
      const next = Array.isArray(reply?.instances) ? reply.instances : [];
      setEngines(next);
      return next;
    } catch (cause) {
      if (isRefused(cause)) {
        setEngines(null);
        return null;
      }
      throw cause;
    }
  }, []);

  useEffect(() => {
    loadPairing().then(setPairing, () => setPairing(null));
  }, []);

  const loadAll = useCallback(async (client: FtbotClient) => {
    type Paged = { messages?: WireMessage[]; hasMore?: boolean; activeLeafId?: string | null };
    const fleet = await client.api<{ bots: Array<WireBot & Paged>; groups?: Array<WireGroup & Paged>; botQueuedMessages?: BotQueuedMessages }>("GET", `/api/bots?messages=${FLEET_MESSAGES}`);
    dispatch({ type: "fleet", bots: fleet.bots, groups: fleet.groups ?? [], queued: fleet.botQueuedMessages ?? {} });
    dispatch({ type: "reloaded" });
  }, []);

  const networkPath = useRef<string | null>(null);
  useEffect(() => watchNetwork((path) => {
    setOnline(path.online);
    const key = `${path.online}:${path.wifi}:${path.cellular}`;
    const changed = networkPath.current !== null && networkPath.current !== key;
    networkPath.current = key;
    if (changed && path.online) clientRef.current?.connection.networkChanged();
  }), []);

  useEffect(() => {
    if (!pairing) return;
    const owner = outboxOwner(pairing);
    let current = true;
    loadOutbox(owner).catch(() => []).then((saved) => {
      if (!current) return;
      outboxRead.current = owner;
      setOutbox((items) => [...saved.filter((item) => !items.some((live) => live.sendId === item.sendId)), ...items]);
    });
    return () => {
      current = false;
      outboxRead.current = null;
      setOutbox([]);
    };
  }, [pairing]);

  useEffect(() => {
    if (!pairing || outboxRead.current !== outboxOwner(pairing)) return;
    saveOutbox(outboxRead.current, outbox).catch(() => {});
  }, [pairing, outbox]);

  useEffect(() => {
    setOutbox((items) => unconfirmedSends(items, model));
  }, [model]);

  // One client per pairing: connect, load, then follow events until the pairing changes.
  useEffect(() => {
    if (!pairing) return;
    const client = new FtbotClient(pairing, nativeSocketFactory, setStatus);
    clientRef.current = client;
    client.start();
    let closed = false;
    const followed = client.events();
    void (async () => {
      try {
        await loadAll(client);
        setError(null);
      } catch (cause) {
        if (!closed) setError(describe(cause));
      }
      // The engine list only names models: a failure here leaves the chats working.
      readEngines(client).catch(() => {});
      try {
        for await (const event of followed.events) {
          if (closed) break;
          let frame: ServerFrame;
          try {
            frame = JSON.parse(event.data) as ServerFrame;
          } catch {
            continue;
          }
          dispatch({ type: "frame", frame });
        }
      } catch (cause) {
        if (!closed) setError(describe(cause));
      }
    })();
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") client.connection.resume();
    });
    return () => {
      closed = true;
      followed.close();
      appState.remove();
      client.stop();
      if (clientRef.current === client) clientRef.current = null;
      dispatch({ type: "reset" });
      setEngines(null);
    };
  }, [pairing, loadAll, readEngines]);

  // Removed on the computer: this pairing is dead, so forget it and go back to pairing. A plain refusal keeps the
  // pairing until a new one works, since anyone on the Wi-Fi could fake that close (see README).
  useEffect(() => {
    if (status?.kind !== "stopped" || status.reason !== "removed") return;
    outboxRead.current = null;
    setOutbox([]);
    void Promise.all([clearPairing(), clearOutbox().catch(() => {}), clearDrafts()]).then(() => {
      setStatus(null);
      setPairing(null);
    });
  }, [status]);

  // The computer moved a bot to a conversation this phone has not loaded (a new chat, a task opened on the desktop):
  // load it, so its preview, its cards and its live messages show.
  const loading = useRef(new Set<string>());
  useEffect(() => {
    const client = clientRef.current;
    if (!client) return;
    for (const { threadId } of [...model.bots, ...model.groups]) {
      if (!threadId || model.threads[threadId] || loading.current.has(threadId)) continue;
      loading.current.add(threadId);
      fetchPage(client, threadId, "")
        .then((page) => dispatch({ type: "thread", threadId, messages: page.messages, more: page.hasMore === true, leaf: page.activeLeafId }))
        .catch(() => {})
        .finally(() => loading.current.delete(threadId));
    }
  }, [model.bots, model.groups, model.threads]);

  // The computer switched a thread to a branch whose end this phone has not loaded (an older edit): load the page
  // around that end, so the chat shows the branch the computer shows.
  const fetchedLeaves = useRef(new Set<string>());
  useEffect(() => {
    const client = clientRef.current;
    if (!client) return;
    for (const [threadId, leaf] of Object.entries(model.leaves)) {
      const messages = model.threads[threadId];
      if (!leaf || !messages) continue;
      if (messages.some((message) => message.id === leaf)) {
        for (const key of fetchedLeaves.current) if (key.startsWith(`${threadId}:`)) fetchedLeaves.current.delete(key);
        continue;
      }
      const key = `${threadId}:${leaf}:${messages[0]?.id}:${messages.at(-1)?.id}`;
      if (fetchedLeaves.current.has(key)) continue;
      fetchedLeaves.current.add(key);
      client.api<{ messages: WireMessage[]; hasMore?: boolean; activeLeafId?: string | null }>(
        "GET", `/api/threads/${encodeURIComponent(threadId)}/messages?limit=${PAGE}&around=${encodeURIComponent(leaf)}`)
        .then((page) => {
          dispatch({ type: "thread", threadId, messages: page.messages, more: page.hasMore === true, leaf: page.activeLeafId });
          if (page.messages.some((message) => message.id === leaf)) fetchedLeaves.current.delete(key);
        })
        .catch(() => {});
    }
  }, [model.leaves, model.threads]);

  // A missed frame: read everything again.
  useEffect(() => {
    const client = clientRef.current;
    if (model.stale && client) loadAll(client).catch((cause) => setError(describe(cause)));
  }, [model.stale, loadAll]);

  const client = () => {
    const current = clientRef.current;
    if (!current) throw new Error("Not paired");
    return current;
  };

  // The same sendId on a retry: the computer keeps one message however many times it arrives.
  const deliver = useCallback(async (outgoing: Outgoing) => {
    try {
      const current = clientRef.current;
      if (!current) throw new Error("Not paired");
      const to = outgoing.groupId ? `/api/groups/${encodeURIComponent(outgoing.groupId)}` : `/api/bots/${encodeURIComponent(outgoing.botId)}`;
      const reply = await current.api<{ message?: WireMessage; threadId?: string }>(
        "POST", `${to}/messages`, { text: outgoing.text, threadId: outgoing.threadId, sendId: outgoing.sendId });
      if (reply?.message) dispatch({ type: "sent", threadId: reply.threadId ?? outgoing.threadId, message: reply.message });
      setOutbox((items) => items.filter((item) => item.sendId !== outgoing.sendId));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setOutbox((items) => items.map((item) => (item.sendId === outgoing.sendId ? { ...item, error: message } : item)));
    }
  }, []);

  const value = useMemo<FtbotContext>(() => ({
    pairing,
    status,
    online,
    droppedAt,
    model,
    engines,
    error,
    async paired(next) {
      await savePairing(next);
      setPairing(next);
    },
    async unpair() {
      // A phone cannot remove itself on the computer; it forgets the pairing, and the computer lists it until removed there.
      outboxRead.current = null;
      await Promise.all([clearPairing(), clearOutbox().catch(() => {}), clearDrafts()]);
      setStatus(null);
      setOutbox([]);
      images.current.clear();
      setPairing(null);
    },
    retry() {
      clientRef.current?.connection.retryNow();
    },
    async refresh() {
      try {
        await loadAll(client());
        setError(null);
      } catch (cause) {
        setError(describe(cause));
      }
    },
    async loadThread(threadId, older = false) {
      const list = model.threads[threadId];
      const before = older && list?.length ? `&before=${encodeURIComponent(list[0]!.id)}` : "";
      const page = await fetchPage(client(), threadId, before);
      dispatch({ type: "thread", threadId, messages: page.messages, more: page.hasMore === true, older, leaf: page.activeLeafId });
    },
    outbox,
    async send(bot, text, threadId = bot.threadId) {
      const outgoing: Outgoing = { sendId: newSendId(), botId: bot.id, threadId, text, at: Date.now() };
      setOutbox((items) => [...items, outgoing]);
      const owner = outboxRead.current;
      if (owner) await saveOutbox(owner, [...outboxNow.current, outgoing]).catch(() => {});
      await deliver(outgoing);
    },
    async sendToGroup(group, text) {
      const outgoing: Outgoing = { sendId: newSendId(), botId: "", groupId: group.id, threadId: group.threadId, text, at: Date.now() };
      setOutbox((items) => [...items, outgoing]);
      const owner = outboxRead.current;
      if (owner) await saveOutbox(owner, [...outboxNow.current, outgoing]).catch(() => {});
      await deliver(outgoing);
    },
    async createGroup(name, memberIds) {
      const reply = await client().api<{ group?: WireGroup & { messages?: WireMessage[] } }>("POST", "/api/groups", { name, memberIds });
      if (!reply?.group?.id) throw new Error("The computer did not make the channel.");
      const { messages: _messages, ...group } = reply.group;
      dispatch({ type: "frame", frame: { kind: "group", group } });
      dispatch({ type: "thread", threadId: group.threadId, messages: [], more: false, leaf: null });
      return group.id;
    },
    markGroupRead(group) {
      if (!group.unread) return;
      clientRef.current?.api("POST", `/api/groups/${encodeURIComponent(group.id)}/read`, { threadId: group.threadId }).catch(() => {});
    },
    async stopGroup(group) {
      await client().api("POST", `/api/groups/${encodeURIComponent(group.id)}/interrupt`, { threadId: group.threadId });
    },
    async retrySend(sendId) {
      const outgoing = outbox.find((item) => item.sendId === sendId);
      if (!outgoing) return;
      setOutbox((items) => items.map((item) => (item.sendId === sendId ? { ...item, error: undefined } : item)));
      await deliver(outgoing);
    },
    discardSend(sendId) {
      setOutbox((items) => items.filter((item) => item.sendId !== sendId));
    },
    async edit(bot, threadId, messageId, text) {
      const reply = await client().api<{ message?: WireMessage; threadId?: string }>(
        "POST", `/api/bots/${encodeURIComponent(bot.id)}/messages/${encodeURIComponent(messageId)}/edit`, { text, threadId, sendId: newSendId() });
      if (reply?.message) dispatch({ type: "sent", threadId: reply.threadId ?? threadId, message: reply.message });
    },
    async react(threadId, messageId, emoji, on) {
      const reply = await client().api<{ message?: WireMessage }>(
        "POST", `/api/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/reactions`, { emoji, on });
      if (reply?.message) dispatch({ type: "patched", threadId, message: reply.message });
    },
    async upload(bytes, kind, name, mime) {
      const id = Crypto.randomUUID();
      const path = kind === "image" ? `/api/attachments?uploadId=${id}` : `/api/files?uploadId=${id}&name=${encodeURIComponent(name)}`;
      const saved = await client().upload<{ path?: string }>(path, bytes, mime);
      if (!saved?.path) throw new Error("The computer did not keep the file.");
      return saved.path;
    },
    api: (method, path, json) => client().api(method, path, json),
    async routines() {
      const reply = await client().api<{ routines?: Routine[]; runs?: RoutineRun[] }>("GET", "/api/routines");
      return { routines: reply?.routines ?? [], runs: reply?.runs ?? [] };
    },
    async setRoutineEnabled(routineId, enabled) {
      await client().api("PATCH", `/api/routines/${encodeURIComponent(routineId)}`, { enabled });
    },
    async runRoutine(routineId) {
      await client().api("POST", `/api/routines/${encodeURIComponent(routineId)}/run`, {});
    },
    async saveRoutine(routineId, input) {
      const reply = routineId
        ? await client().api<{ routine?: Routine }>("PATCH", `/api/routines/${encodeURIComponent(routineId)}`, input)
        : await client().api<{ routine?: Routine }>("POST", "/api/routines", input);
      if (!reply?.routine) throw new Error("The computer did not save the routine.");
      return reply.routine;
    },
    async deleteRoutine(routineId) {
      await client().api("DELETE", `/api/routines/${encodeURIComponent(routineId)}`);
    },
    async cancelRoutineRun(runId) {
      await client().api("POST", `/api/routine-runs/${encodeURIComponent(runId)}/cancel`, {});
    },
    async triggers() {
      const [hooks, apps] = await Promise.all([
        client().api<{ webhooks?: WebhookTrigger[] }>("GET", "/api/webhooks").catch(() => null),
        client().api<{ triggers?: AppTrigger[] }>("GET", "/api/app-triggers").catch(() => null),
      ]);
      return { webhooks: hooks?.webhooks ?? [], apps: apps?.triggers ?? [] };
    },
    image(path, from) {
      const key = from ? `${from.threadId}/${from.messageId}/${path}` : path;
      const cached = images.current.get(key);
      if (cached) return cached;
      const fetched = from
        ? client().bytes(`/api/threads/${encodeURIComponent(from.threadId)}/messages/${encodeURIComponent(from.messageId)}/file`, { path })
        : client().bytes(path);
      const loading = fetched.then(({ bytes, mime }) => `data:${mime};base64,${toBase64(bytes)}`);
      loading.catch(() => images.current.delete(key));
      images.current.set(key, loading);
      if (images.current.size > IMAGE_CACHE) images.current.delete(images.current.keys().next().value!);
      return loading;
    },
    async setPinned(bot, pinned) {
      await client().api("PATCH", `/api/bots/${encodeURIComponent(bot.id)}`, { pinned });
      await loadAll(client());
    },
    async stop(bot, threadId = busyThread(bot)) {
      const turnId = liveTurnId(model, bot, threadId);
      await client().api("POST", `/api/bots/${encodeURIComponent(bot.id)}/interrupt`, { threadId, ...(turnId ? { turnId } : {}) });
    },
    async answer(botId, threadId, messageId, card, answer) {
      if (answering.current.has(messageId)) return;
      answering.current.add(messageId);
      try {
        for (const step of cardAnswerRequests(botId, threadId, messageId, card, answer)) {
          await client().api(step.method, step.path, step.json);
        }
        dispatch({ type: "cardAnswered", threadId, messageId, answer });
      } finally {
        answering.current.delete(messageId);
      }
    },
    markRead(bot) {
      if (!bot.unread) return;
      clientRef.current?.api("POST", `/api/bots/${encodeURIComponent(bot.id)}/read`, { threadId: bot.threadId }).catch(() => {});
    },
    async press(bot, threadId, message, ref, values, other) {
      const sendId = newSendId();
      const reply = await client().api<{ message?: WireMessage; threadId?: string }>(
        "POST", `/api/bots/${encodeURIComponent(bot.id)}/messages`,
        { threadId, sendId, widgetAction: { messageId: message.id, ref, ...(message.widget?.rev !== undefined ? { rev: message.widget.rev } : {}), ...(values ? { values } : {}), ...(other ? { other } : {}) } });
      if (reply?.message) dispatch({ type: "sent", threadId: reply.threadId ?? threadId, message: reply.message });
    },
    async createBot(name) {
      const reply = await client().api<{ bot?: { id?: string } }>("POST", "/api/bots", name ? { name } : {});
      const id = reply?.bot?.id;
      if (!id) throw new Error("The computer did not make the bot.");
      await loadAll(client());
      return id;
    },
    async newChat(bot) {
      const reply = await client().api<{ bot?: WireBot; task?: { threadId?: string } }>("POST", `/api/bots/${encodeURIComponent(bot.id)}/tasks`, {});
      if (reply?.bot) dispatch({ type: "frame", frame: { kind: "bot", bot: reply.bot } });
      const threadId = reply?.task?.threadId ?? reply?.bot?.threadId;
      if (!threadId) throw new Error("The computer did not open a new chat.");
      dispatch({ type: "thread", threadId, messages: [], more: false, leaf: null });
      return threadId;
    },
    async switchChat(bot, threadId) {
      const reply = await client().api<{ bot?: WireBot }>("POST", `/api/bots/${encodeURIComponent(bot.id)}/tasks/${encodeURIComponent(threadId)}?messages=0`, {});
      if (reply?.bot) dispatch({ type: "frame", frame: { kind: "bot", bot: reply.bot } });
    },
    async patchChat(bot, threadId, patch) {
      const reply = await client().api<{ bot?: WireBot }>("PATCH", `/api/bots/${encodeURIComponent(bot.id)}/tasks/${encodeURIComponent(threadId)}`, patch);
      if (reply?.bot) dispatch({ type: "frame", frame: { kind: "bot", bot: reply.bot } });
    },
    async deleteChat(bot, threadId) {
      const reply = await client().api<{ bot?: WireBot }>("DELETE", `/api/bots/${encodeURIComponent(bot.id)}/tasks/${encodeURIComponent(threadId)}`);
      if (reply?.bot) dispatch({ type: "frame", frame: { kind: "bot", bot: reply.bot } });
      return reply?.bot;
    },
    async sendQueuedNow(bot, threadId, queueId) {
      await client().api("POST", `/api/bots/${encodeURIComponent(bot.id)}/queue/${encodeURIComponent(queueId)}/steer`, { threadId });
    },
    async removeQueued(bot, threadId, queueId) {
      await client().api("DELETE", `/api/bots/${encodeURIComponent(bot.id)}/queue/${encodeURIComponent(queueId)}`, { threadId });
    },
    browserLive(botId, threadId) {
      return client().stream(`/api/bots/${encodeURIComponent(botId)}/browser/live?threadId=${encodeURIComponent(threadId)}`);
    },
    async browserAction(botId, threadId, viewerId, body) {
      await client().api("POST", `/api/bots/${encodeURIComponent(botId)}/browser/action?threadId=${encodeURIComponent(threadId)}`, { ...body, viewerId });
    },
    async search(query, threadId) {
      const params = new URLSearchParams({ q: query, ...(threadId ? { threadId } : {}) });
      const reply = await client().api<{ hits?: Array<SearchHit | null> }>("GET", `/api/search?${params.toString()}`);
      return (reply?.hits ?? []).filter((hit): hit is SearchHit => hit !== null);
    },
    loadEngines() {
      return readEngines(client());
    },
    async chooseModel(bot, threadId, selection, forBot) {
      const step = modelChangeRequest(bot.id, threadId, selection, forBot);
      const reply = await client().api<{ bot?: WireBot }>(step.method, step.path, step.json);
      if (reply?.bot) dispatch({ type: "frame", frame: { kind: "bot", bot: reply.bot } });
    },
    markAllRead(bot) {
      for (const threadId of unreadThreads(bot)) {
        clientRef.current?.api("POST", `/api/bots/${encodeURIComponent(bot.id)}/read`, { threadId }).catch(() => {});
      }
    },
    markUnread(bot) {
      clientRef.current?.api("PATCH", `/api/bots/${encodeURIComponent(bot.id)}`, { unread: true }).catch(() => {});
    },
  }), [pairing, status, online, droppedAt, model, engines, error, loadAll, readEngines, outbox, deliver]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const isRefused = (error: unknown) => error instanceof ApiError && (error.status === 401 || error.status === 403);
