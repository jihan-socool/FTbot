// The paired computer for the whole app: the client, its connection status, the model its events keep current, and the
// actions screens use. Reconnects on a network change and when the app returns to the foreground.
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";

import type { ConnectionStatus } from "../core/connection.ts";
import { ApiError, FtbotClient } from "../lib/client.ts";
import { busyThread, cardAnswerRequests, emptyModel, liveTurnId, reduce, unreadThreads, type Model, type OptionCardData, type ServerFrame, type WireBot, type WireMessage } from "../lib/model.ts";
import { modelChangeRequest, type InstancesResponse, type ModelSelection, type WireInstance } from "../lib/models.ts";
import { clearPairing, loadPairing, savePairing, type Pairing } from "../lib/pairing-store.ts";
import { nativeSocketFactory } from "../../modules/ftbot-socket/index.ts";

const PAGE = 50;
/** Newest messages of each bot's current thread, read with the bot list: enough to find what waits on the person. */
const FLEET_MESSAGES = 30;

interface FtbotContext {
  /** undefined while the Keychain is read. */
  pairing: Pairing | null | undefined;
  status: ConnectionStatus | null;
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
  send(bot: WireBot, text: string, threadId?: string): Promise<void>;
  /** Stops the turn in `threadId`, by default the bot's busy conversation. */
  stop(bot: WireBot, threadId?: string): Promise<void>;
  answer(botId: string, threadId: string, messageId: string, card: OptionCardData, answer: string): Promise<void>;
  markRead(bot: WireBot): void;
  markAllRead(bot: WireBot): void;
  /** Makes a bot from the computer's New bot defaults; a paired phone may set only its name. */
  createBot(name?: string): Promise<string>;
  /** Opens a new conversation with the bot and selects it; the chat calls it on the first send, as the desktop does. */
  newChat(bot: WireBot): Promise<string>;
  /** Selects one of the bot's conversations (on the computer too, as on the desktop). */
  switchChat(bot: WireBot, threadId: string): Promise<void>;
  /** Presses a button of a bot's widget, as the desktop sends it: the server turns it into the person's answer. */
  press(bot: WireBot, threadId: string, message: WireMessage, ref: string): Promise<void>;
  /** Reads the computer's engines again. */
  loadEngines(): Promise<WireInstance[] | null>;
  /** Runs the conversation on another of the computer's models; `forBot` also makes it the bot's model. */
  chooseModel(bot: WireBot, threadId: string, selection: ModelSelection, forBot: boolean): Promise<void>;
}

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
    const fleet = await client.api<{ bots: Array<WireBot & { messages?: WireMessage[]; hasMore?: boolean; activeLeafId?: string | null }> }>("GET", `/api/bots?messages=${FLEET_MESSAGES}`);
    dispatch({ type: "fleet", bots: fleet.bots });
    dispatch({ type: "reloaded" });
  }, []);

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
    void clearPairing().then(() => {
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
    for (const bot of model.bots) {
      const threadId = bot.threadId;
      if (!threadId || model.threads[threadId] || loading.current.has(threadId)) continue;
      loading.current.add(threadId);
      fetchPage(client, threadId, "")
        .then((page) => dispatch({ type: "thread", threadId, messages: page.messages, more: page.hasMore === true, leaf: page.activeLeafId }))
        .catch(() => {})
        .finally(() => loading.current.delete(threadId));
    }
  }, [model.bots, model.threads]);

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
        .then((page) => dispatch({ type: "thread", threadId, messages: page.messages, more: page.hasMore === true, leaf: page.activeLeafId }))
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

  const value = useMemo<FtbotContext>(() => ({
    pairing,
    status,
    model,
    engines,
    error,
    async paired(next) {
      await savePairing(next);
      setPairing(next);
    },
    async unpair() {
      // A phone cannot remove itself on the computer; it forgets the pairing, and the computer lists it until removed there.
      await clearPairing();
      setStatus(null);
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
    async send(bot, text, threadId = bot.threadId) {
      const sendId = `ios-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const reply = await client().api<{ message?: WireMessage; threadId?: string }>(
        "POST", `/api/bots/${encodeURIComponent(bot.id)}/messages`, { text, threadId, sendId });
      if (reply?.message) dispatch({ type: "sent", threadId: reply.threadId ?? threadId, message: reply.message });
    },
    async stop(bot, threadId = busyThread(bot)) {
      const turnId = liveTurnId(model, bot, threadId);
      await client().api("POST", `/api/bots/${encodeURIComponent(bot.id)}/interrupt`, { threadId, ...(turnId ? { turnId } : {}) });
    },
    async answer(botId, threadId, messageId, card, answer) {
      for (const step of cardAnswerRequests(botId, threadId, messageId, card, answer)) {
        await client().api(step.method, step.path, step.json);
      }
      dispatch({ type: "cardAnswered", threadId, messageId, answer });
    },
    markRead(bot) {
      if (!bot.unread) return;
      clientRef.current?.api("POST", `/api/bots/${encodeURIComponent(bot.id)}/read`, { threadId: bot.threadId }).catch(() => {});
    },
    async press(bot, threadId, message, ref) {
      const sendId = `ios-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const reply = await client().api<{ message?: WireMessage; threadId?: string }>(
        "POST", `/api/bots/${encodeURIComponent(bot.id)}/messages`,
        { threadId, sendId, widgetAction: { messageId: message.id, ref, ...(message.widget?.rev !== undefined ? { rev: message.widget.rev } : {}) } });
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
  }), [pairing, status, model, engines, error, loadAll, readEngines]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const isRefused = (error: unknown) => error instanceof ApiError && (error.status === 401 || error.status === 403);
