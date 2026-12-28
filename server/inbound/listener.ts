// The inbound listener: messages to one outside account wake the main bot, which alone decides what each needs. An event
// is kept first and queued second, as a run on the routine queue every webhook and app event uses, so a crash, a paused
// bot or a full queue delays it and never loses it, and the same event never starts work twice.
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";

import { INBOUND_LIMITS, INBOUND_SOURCES, type InboundConnection, type InboundEvent, type InboundEventRow, type InboundHold, type InboundListener, type InboundReceipt, type InboundSnapshot } from "../../shared/inbound-events.ts";
import { eventBlock, eventPrompt, mergeEventBlock } from "../app-events.ts";
import type { RoutineManager, RoutineRun } from "../routines.ts";
import type { InboundSources } from "./source.ts";
import { inboundEventKey, type InboundStore, type StoredInboundEvent } from "./store.ts";

const RUN_PREFIX = "inbound:";
/** Runs of this listener at once: strangers decide how much arrives, so the rest wait their turn. */
export const MAX_UNFINISHED_RUNS = 3;
const RETRY_MS = 15_000;
const RECENT = 50;
const MAX_GAPS = 20;

const id = z.string().trim().min(1).max(INBOUND_LIMITS.id);
const eventBase = {
  source: z.enum(INBOUND_SOURCES),
  accountId: id,
  eventId: id,
  senderId: id,
  senderName: z.string().trim().max(INBOUND_LIMITS.name).optional(),
  text: z.string().transform((text) => text.slice(0, INBOUND_LIMITS.text)),
  at: z.number().int().nonnegative(),
};
export const inboundEventSchema = z.discriminatedUnion("type", [
  z.object({ ...eventBase, type: z.literal("direct_message"), conversationId: id }),
  z.object({ ...eventBase, type: z.literal("comment"), videoId: id }),
]);
export const inboundListenerInputSchema = z.object({
  source: z.enum(INBOUND_SOURCES),
  accountId: id,
  accountName: z.string().trim().max(INBOUND_LIMITS.name).optional(),
  instructions: z.string().trim().max(INBOUND_LIMITS.instructions).default(""),
  relttk: z.object({ port: z.number().int().min(1).max(65_535), session: id, videoId: z.string().regex(/^\d{1,30}$/, "is the number in the video's address").optional() }).strict().optional(),
  token: z.string().trim().min(1).max(500).optional(),
}).strict();
export type InboundListenerInput = z.output<typeof inboundListenerInputSchema>;

export class InboundError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface InboundListenerDeps {
  store: InboundStore;
  sources: InboundSources;
  now?: () => number;
  /** The workspace's main bot, if one is set up here. */
  mainBot(): { id: string; name: string } | undefined;
  /** Why this bot can take no such work now; null when it can. */
  hold(botId: string): InboundHold | null;
  runs: Pick<RoutineManager, "enqueueWebhook" | "mergeIntoQueuedRun" | "cancelQueuedWebhook" | "cancelRun" | "listRuns">;
  /** The chat the runs report into, made again when the person deleted it. */
  resultsThread(listener: InboundListener, name: string, earlier: string | undefined): string | undefined;
  changed(): void;
  /** Events began to wait for a reason the person can do something about. */
  held(listener: InboundListener, hold: InboundHold): void;
}

export const NO_LISTENER: InboundSnapshot = { listener: null, connection: { state: "off", gaps: [] }, waiting: 0, counts: { accepted: 0, duplicates: 0, self: 0 }, events: [] };

const NOTIFIED: ReadonlySet<InboundHold["code"]> = new Set(["no-main-bot", "main-bot-changed", "bot-paused", "engine", "usage-cap"]);

const PILOT_RULES = [
  "You are the first to see this. Decide what it needs: deal with it yourself, dismiss it with one line saying why, or hand it to the one teammate it suits with coordinate_bots (reply \"resume\") and finish with what they send back.",
  "End with a short summary for the person and, where an answer is due, a draft for them to review. Nothing here reaches the sender: do not send, post, accept, buy or change anything.",
].join("\n");

/** One customer's work: a direct conversation, or one person's comments on one video. */
const customerOf = (event: InboundEvent): string =>
  JSON.stringify(event.type === "direct_message" ? [event.type, event.conversationId] : [event.type, event.videoId, event.senderId]);
const short = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 24);

export const isInboundRun = (run: Pick<RoutineRun, "webhookId">): boolean => run.webhookId?.startsWith(RUN_PREFIX) === true;
const neverStarted = (run: RoutineRun): boolean => run.startedAt === undefined && ["cancelled", "failed", "missed"].includes(run.status);

export function createInboundListener(deps: InboundListenerDeps) {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  let connection: InboundConnection = { state: "off", gaps: [] };
  let hold: InboundHold | null = null;
  let stopSource: (() => void) | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let open = false;
  let draining = false;

  const lane = (listener: InboundListener) => `${RUN_PREFIX}${listener.id}:`;
  const required = (): InboundListener => store.listener() ?? fail("No inbound listener is set up.", 404);
  const sourceOf = (listener: InboundListener) => deps.sources[listener.source];

  function fail(message: string, status: number): never {
    throw new InboundError(message, status);
  }

  /** Why the bound bot may not take this listener's work now. Never answered by choosing another bot. */
  function holdOf(listener: InboundListener): InboundHold | null {
    const main = deps.mainBot();
    if (!main) return { code: "no-main-bot", text: "There is no main bot here to take these messages. They wait until there is one." };
    if (main.id !== listener.botId) return { code: "main-bot-changed", text: `${main.name} is the main bot now. Save the listener again to give these messages to ${main.name}.` };
    return deps.hold(main.id);
  }

  function setHold(listener: InboundListener, next: InboundHold | null): void {
    if (next?.code === hold?.code && next?.text === hold?.text) return;
    const fresh = next && next.code !== hold?.code;
    hold = next;
    if (fresh && NOTIFIED.has(next.code)) deps.held(listener, next);
    deps.changed();
  }

  const unfinished = (listener: InboundListener): number =>
    deps.runs.listRuns().filter((run) => run.webhookId?.startsWith(lane(listener)) && ["queued", "running", "waiting"].includes(run.status)).length;

  function blockOf(listener: InboundListener, row: StoredInboundEvent): string {
    const { event } = row;
    const comment = event.type === "comment";
    return eventBlock(
      { appName: sourceOf(listener).label, eventName: comment ? "Comment" : "Direct message", accountLabel: listener.accountName ?? listener.accountId },
      { id: event.eventId, receivedAt: row.receivedAt, test: false, data: {
        sender_id: event.senderId, ...(event.senderName ? { sender_name: event.senderName } : {}),
        ...(comment ? { video_id: event.videoId } : { conversation_id: event.conversationId }),
        sent_at: new Date(event.at).toISOString(), text: event.text,
      } },
    );
  }

  const runOf = (runId: string): RoutineRun | undefined => deps.runs.listRuns().find((run) => run.id === runId);

  /** Starts or joins the run of one waiting event; false when it must keep waiting. */
  function startRun(listener: InboundListener, row: StoredInboundEvent): boolean {
    const webhookId = `${lane(listener)}${short(customerOf(row.event))}`;
    const deliveryId = `${short(row.key)}:${row.attempt}`;
    const block = blockOf(listener, row);
    let run = deps.runs.mergeIntoQueuedRun(webhookId, deliveryId, true, (prompt) => mergeEventBlock(prompt, block));
    if (!run) {
      if (unfinished(listener) >= MAX_UNFINISHED_RUNS) return false;
      const name = `${sourceOf(listener).label}: ${listener.accountName ?? listener.accountId}`;
      const earlier = store.sourceState<string>(listener.id, "results-thread");
      const resultsThreadId = deps.resultsThread(listener, name, earlier);
      if (resultsThreadId && resultsThreadId !== earlier) store.saveSourceState(listener.id, "results-thread", resultsThreadId);
      run = deps.runs.enqueueWebhook({
        webhookId, webhookName: name, botId: listener.botId, runOn: "maus", deliveryId, receivedAt: row.receivedAt, sameConversation: true,
        prompt: eventPrompt([listener.instructions, PILOT_RULES].filter(Boolean).join("\n\n"), block),
        ...(resultsThreadId ? { resultsThreadId } : {}),
      });
    }
    store.started(row.key, run.id);
    // The queue remembers this delivery from before a restart, as a run that was called off: it needs a new one.
    const known = runOf(run.id);
    if (known && neverStarted(known)) {
      store.giveBack(run.id);
      return startRun(listener, { ...row, attempt: row.attempt + 1 });
    }
    return true;
  }

  const queued = (listener: InboundListener): RoutineRun[] =>
    deps.runs.listRuns().filter((run) => run.status === "queued" && run.webhookId?.startsWith(lane(listener)));

  /** Calls off the runs that have not begun; their events wait again. */
  function takeBack(listener: InboundListener, why: string): void {
    const runs = queued(listener);
    for (const webhookId of new Set(runs.map((run) => run.webhookId!))) deps.runs.cancelQueuedWebhook(webhookId, why);
    for (const run of runs) store.giveBack(run.id);
  }

  function drain(): void {
    if (retry) { clearTimeout(retry); retry = null; }
    const listener = open && !draining ? store.listener() : null;
    if (!listener || listener.state !== "running") return;
    draining = true;
    try {
      const waiting = store.waiting(listener.id);
      const blocked = holdOf(listener);
      if (blocked) {
        takeBack(listener, blocked.text);
        return setHold(listener, store.waiting(listener.id).length ? blocked : null);
      }
      let next: InboundHold | null = null;
      for (const row of waiting) {
        try {
          if (!startRun(listener, row)) next = { code: "busy", text: `${MAX_UNFINISHED_RUNS} messages are being worked on. The rest start as those finish.` };
        } catch (error) {
          next = { code: "queue", text: error instanceof Error ? error.message : String(error) };
          break;
        }
      }
      setHold(listener, next);
      if (waiting.length) deps.changed();
    } finally {
      draining = false;
      if (open && store.waiting(listener.id).length) {
        retry = setTimeout(drain, RETRY_MS);
        retry.unref?.();
      }
    }
  }

  function connect(): void {
    disconnect();
    const listener = store.listener();
    if (!open || listener?.state !== "running") return;
    let live = true;
    connection = { state: "connecting", gaps: store.sourceState<InboundConnection["gaps"]>(listener.id, "gaps") ?? [],
      ...(store.sourceState<number>(listener.id, "last-sync") ? { lastSyncAt: store.sourceState<number>(listener.id, "last-sync") } : {}) };
    const stop = sourceOf(listener).start({
      listener,
      accept: (event) => {
        if (!live) fail("The listener is off.", 409);
        return accept(event);
      },
      connection: ({ gap, ...change }) => {
        if (!live) return;
        connection = { ...connection, ...change, gaps: gap ? [gap, ...connection.gaps].slice(0, MAX_GAPS) : connection.gaps };
        if (gap) store.saveSourceState(listener.id, "gaps", connection.gaps);
        if (change.lastSyncAt) store.saveSourceState(listener.id, "last-sync", change.lastSyncAt);
        deps.changed();
      },
      recall: (name) => store.sourceState(listener.id, `source:${name}`),
      remember: (name, value) => { if (live) store.saveSourceState(listener.id, `source:${name}`, value); },
    });
    stopSource = () => { live = false; stop(); };
  }

  function disconnect(): void {
    stopSource?.();
    stopSource = null;
    connection = { ...connection, state: "off", detail: undefined, retryAt: undefined };
  }

  /** Takes one event in: kept before this returns, started when the main bot can. */
  function accept(raw: unknown): InboundReceipt {
    const parsed = inboundEventSchema.safeParse(raw);
    if (!parsed.success) fail(`This is not an inbound event: ${parsed.error.issues[0]?.path.join(".") || "event"} ${parsed.error.issues[0]?.message ?? ""}`.trim(), 400);
    const event = parsed.data, listener = required();
    if (listener.state !== "running") fail("The listener is paused.", 409);
    if (event.source !== listener.source || event.accountId !== listener.accountId) fail("The listener watches another account.", 409);
    const key = inboundEventKey(event);
    if (event.senderId === listener.accountId) {
      store.count(listener.id, "self");
      return { outcome: "self", key };
    }
    if (!store.add(listener.id, event, now())) {
      store.count(listener.id, "duplicates");
      return { outcome: "duplicate", key };
    }
    drain();
    return { outcome: "accepted", key };
  }

  function rowOf(row: StoredInboundEvent, runs: Map<string, RoutineRun>): InboundEventRow {
    const run = row.runId ? runs.get(row.runId) : undefined;
    return {
      key: row.key, type: row.event.type, eventId: row.event.eventId, from: row.event.senderName ?? row.event.senderId, text: row.event.text,
      sentAt: row.event.at, receivedAt: row.receivedAt, state: row.state,
      ...(run ? { run: { id: run.id, status: run.status, threadId: run.threadId, startedAt: run.startedAt, finishedAt: run.finishedAt, output: run.output, error: run.error } } : {}),
    };
  }

  function snapshot(): InboundSnapshot {
    const listener = store.listener();
    if (!listener) return NO_LISTENER;
    const runs = new Map(deps.runs.listRuns().map((run) => [run.id, run]));
    const held = listener.state === "running" ? holdOf(listener) ?? hold : null;
    return { listener, connection, waiting: store.waiting(listener.id).length, ...(held ? { hold: held } : {}), counts: store.counts(listener.id),
      events: store.recent(listener.id, RECENT).map((row) => rowOf(row, runs)) };
  }

  /** Binds the listener to this account and the main bot of now. It stays paused until started; saving the account it
   * already watches keeps it as it was. */
  function save(input: InboundListenerInput): InboundListener {
    const main = deps.mainBot() ?? fail("There is no main bot here to take the messages.", 409);
    const held = store.listener(), at = now();
    const same = held && held.source === input.source && held.accountId === input.accountId ? held : null;
    const listener: InboundListener = {
      id: same?.id ?? randomUUID(), source: input.source, accountId: input.accountId, ...(input.accountName ? { accountName: input.accountName } : {}),
      botId: main.id, instructions: input.instructions, ...(input.relttk ? { relttk: input.relttk } : {}), state: same?.state ?? "paused", createdAt: same?.createdAt ?? at, updatedAt: at,
    };
    const source = deps.sources[input.source], refusal = source.refusal?.(listener, { given: Boolean(input.token), sameAccount: Boolean(same) });
    if (refusal) fail(refusal, 400);
    if (held && !same) remove();
    if (input.token) source.keepToken?.(input.token);
    store.saveListener(listener);
    hold = null;
    connect();
    drain();
    deps.changed();
    return listener;
  }

  function setState(state: InboundListener["state"]): InboundListener {
    const listener = required();
    if (listener.state === state) return listener;
    const next: InboundListener = { ...listener, state, updatedAt: now() };
    store.saveListener(next);
    if (state === "paused") {
      disconnect();
      hold = null;
      takeBack(next, "The inbound listener was paused before this run started");
    } else {
      connect();
      drain();
    }
    deps.changed();
    return next;
  }

  function remove(): boolean {
    const listener = store.listener();
    if (!listener) return false;
    disconnect();
    takeBack(listener, "The inbound listener was removed before this run started");
    store.removeListener(listener.id);
    sourceOf(listener).keepToken?.(null);
    hold = null;
    connection = { state: "off", gaps: [] };
    deps.changed();
    return true;
  }

  return {
    accept, save, remove, snapshot, drain,
    start: () => setState("running"),
    pause: () => setState("paused"),
    /** Why a queued run may not begin now, asked right before it does. */
    runRefusal(run: Pick<RoutineRun, "webhookId">): string | null {
      if (!isInboundRun(run)) return null;
      const listener = store.listener();
      if (!listener || !run.webhookId!.startsWith(lane(listener))) return "The inbound listener was removed before this run started";
      return listener.state === "running" ? holdOf(listener)?.text ?? null : "The inbound listener was paused before this run started";
    },
    runChanged(run: RoutineRun): void {
      const listener = isInboundRun(run) && !draining ? store.listener() : null;
      if (!listener || !run.webhookId!.startsWith(lane(listener))) return;
      // Refused because of us, not called off by the person: only then do its events wait for another run.
      if (neverStarted(run) && (listener.state !== "running" || holdOf(listener))) store.giveBack(run.id);
      if (!["queued", "running"].includes(run.status)) queueMicrotask(drain);
      deps.changed();
    },
    /** The server is up: connects a running listener and starts what waited through the restart. */
    open(): void {
      open = true;
      connect();
      drain();
      // A crash can bring back a queued run whose events already wait for another one.
      const listener = store.listener();
      for (const run of listener ? queued(listener) : []) if (!store.holds(run.id)) void deps.runs.cancelRun(run.id, "Its messages wait for another run");
    },
    close(): void {
      open = false;
      if (retry) { clearTimeout(retry); retry = null; }
      disconnect();
    },
  };
}

export type InboundListenerService = ReturnType<typeof createInboundListener>;
