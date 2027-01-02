// The Message Center's engine: messages to outside accounts wake the main bot, which alone decides what each needs. A
// message is kept first and queued second, as a run on the routine queue every webhook and app event uses, so a crash, a
// paused bot or a full queue delays it and never loses it, and the same message never starts work twice.
import { randomUUID } from "node:crypto";
import { z } from "zod";

import {
  INBOUND_LIMITS, INBOUND_SENTIMENTS, INBOUND_SOURCES, INBOUND_TOPICS, type InboundAccount, type InboundConnection, type InboundConversationDetail, type InboundEvent,
  type InboundHold, type InboundOverview, type InboundReceipt, type InboundStep,
} from "../../shared/inbound-events.ts";
import { eventBlock, eventPrompt, mergeEventBlock } from "../app-events.ts";
import type { NewMessage } from "../crm/messages.ts";
import type { RoutineManager, RoutineRun } from "../routines.ts";
import type { InboundSources } from "./source.ts";
import type { InboundStore, StoredBatch, StoredConversation, StoredEvent } from "./store.ts";
import { inboundViews, type InboundViews } from "./views.ts";

const RUN_PREFIX = "inbound:";
/** Runs at once: strangers decide how much arrives, so the rest wait their turn. */
export const MAX_UNFINISHED_RUNS = 3;
const RETRY_MS = 15_000;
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
  z.object({ ...eventBase, type: z.literal("comment"), videoId: id, videoTitle: z.string().trim().transform((text) => text.slice(0, INBOUND_LIMITS.name)).optional() }),
]);
export const inboundAccountInputSchema = z.object({
  source: z.enum(INBOUND_SOURCES),
  accountId: id,
  name: z.string().trim().min(1).max(INBOUND_LIMITS.name),
  collect: z.object({ direct_message: z.boolean(), comment: z.boolean() }).strict().default({ direct_message: true, comment: true }),
  videos: z.array(z.object({ id: z.string().regex(/^[\w-]{1,30}$/, "is the number in the video's address"), title: z.string().trim().max(INBOUND_LIMITS.name).default("") }).strict()).max(INBOUND_LIMITS.videos).default([]),
  allVideos: z.boolean().optional(),
  relttk: z.object({ port: z.number().int().min(1).max(65_535), session: id }).strict().optional(),
  token: z.string().trim().min(1).max(500).optional(),
}).strict();
export type InboundAccountInput = z.output<typeof inboundAccountInputSchema>;
export const inboundDecisionSchema = z.object({
  action: z.enum(["review", "archive"]),
  summary: z.string().trim().min(1).transform((text) => text.slice(0, INBOUND_LIMITS.summary)),
  topic: z.enum(INBOUND_TOPICS),
  sentiment: z.enum(INBOUND_SENTIMENTS),
  draft: z.string().trim().transform((text) => text.slice(0, INBOUND_LIMITS.draft)).optional(),
}).strict();

export class InboundError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Work the main bot handed on from one of its conversations. */
export interface InboundAssignment { id: string; botId: string; botName: string; state: "open" | "done" | "failed"; at: number }

export interface InboundCustomers {
  get(id: string): { id: string; number: number; name: string } | null;
  add(customerId: string, messages: readonly NewMessage[]): void;
  /** The customer these messages already belong to, else a new lead holding them, in one step. */
  convert(lead: { name: string; channel: string }, messages: readonly NewMessage[], by: string): { id: string; number: number; name: string };
  forget(customerId: string, messages: readonly NewMessage[]): void;
}

export interface InboundListenerDeps {
  store: InboundStore;
  sources: InboundSources;
  /** Simulated accounts may be added: a test server. */
  simulation: boolean;
  now?: () => number;
  /** The workspace's main bot, if one is set up here. */
  mainBot(): { id: string; name: string } | undefined;
  botName(id: string): string | undefined;
  /** Why this bot can take no such work now; null when it can. */
  hold(botId: string): InboundHold | null;
  runs: Pick<RoutineManager, "enqueueWebhook" | "mergeIntoQueuedRun" | "cancelQueuedWebhook" | "cancelRun" | "listRuns">;
  assignments(threadId: string): InboundAssignment[];
  customers: InboundCustomers;
  /** The language the person reads, for what the main bot writes to them. */
  language(): string;
  changed(): void;
  /** Messages began to wait for a reason the person can do something about. */
  held(hold: InboundHold): void;
  /** Someone wrote again in a conversation this person took over. */
  wroteAgain(conversation: { id: string; sender: string; by: string }): void;
}

const NOTIFIED: ReadonlySet<InboundHold["code"]> = new Set(["no-main-bot", "bot-paused", "engine", "usage-cap"]);
const TAKEN_OVER = "A person has taken this conversation over or settled it.";

const rules = (language: string) => [
  "People outside wrote to an account you look after. You are the first to see this. Decide what it needs: deal with it yourself, set it aside, or hand it to the one teammate it suits with coordinate_bots (reply \"resume\") and finish with what they send back.",
  "Then record it with message_decision, once, as the last thing you do: what the person needs to know in one line, what it is about and, where an answer is due, the draft. Use archive for a casual comment that needs nothing.",
  `Write the summary in ${language}. Write the draft in the sender's language. A draft for a comment will be read by everyone, so it never asks for an order number, an address or anything private: ask them to send a private message.`,
  "Nothing here reaches the sender: do not send, post, accept, buy or change anything.",
].join("\n");

export const isInboundRun = (run: Pick<RoutineRun, "webhookId">): boolean => run.webhookId?.startsWith(RUN_PREFIX) === true;
const unfinished = (run: RoutineRun): boolean => ["queued", "running", "waiting"].includes(run.status);
const neverStarted = (run: RoutineRun): boolean => run.startedAt === undefined && ["cancelled", "failed", "missed"].includes(run.status);

interface Live { connection: InboundConnection; stop: (() => void) | null }

export function createInboundListener(deps: InboundListenerDeps) {
  const { store } = deps;
  const now = deps.now ?? Date.now;
  const views = inboundViews({ store, botName: deps.botName, customer: deps.customers.get });
  const live = new Map<string, Live>();
  let hold: InboundHold | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let open = false, draining = false;

  function fail(message: string, status: number): never {
    throw new InboundError(message, status);
  }
  const account = (accountId: string): InboundAccount => store.accounts().find((one) => one.id === accountId) ?? fail("No such account.", 404);
  const conversation = (of: string): StoredConversation => store.conversation(of) ?? fail("No such conversation.", 404);
  const laneOf = (of: string) => `${RUN_PREFIX}${of}`;
  const appOf = (event: Pick<InboundEvent, "source">) => deps.sources[event.source].label;
  const runOf = (runId: string): RoutineRun | undefined => deps.runs.listRuns().find((run) => run.id === runId);
  const step = (of: string, kind: InboundStep["kind"], by: string, more: Partial<InboundStep> = {}, same?: string) => store.step(of, { at: now(), kind, by, ...more }, same);

  // ---- the main bot's work ----

  function holdNow(): InboundHold | null {
    const main = deps.mainBot();
    return main ? deps.hold(main.id) : { code: "no-main-bot", text: "There is no main bot here to take these messages. They wait until there is one." };
  }
  function setHold(next: InboundHold | null): void {
    if (next?.code === hold?.code && next?.text === hold?.text) return;
    const fresh = next && next.code !== hold?.code;
    hold = next;
    if (fresh && NOTIFIED.has(next.code)) deps.held(next);
    deps.changed();
  }
  const mainHas = (of: StoredConversation, epoch = of.epoch): boolean => of.takenBy === null && of.state === "open" && of.epoch === epoch;

  function blockOf(of: StoredConversation, { event, receivedAt }: StoredEvent): string {
    const comment = event.type === "comment", into = store.accounts().find((one) => one.id === of.account);
    const title = comment && (into?.videos.find((video) => video.id === event.videoId)?.title || event.videoTitle);
    return eventBlock(
      { appName: appOf(event), eventName: comment ? "Comment" : "Direct message", accountLabel: into?.name ?? event.accountId },
      { id: event.eventId, receivedAt, test: false, data: {
        sender_id: event.senderId, ...(event.senderName ? { sender_name: event.senderName } : {}),
        ...(comment ? { video_id: event.videoId, ...(title ? { video_title: title } : {}) } : { conversation_id: event.conversationId }),
        sent_at: new Date(event.at).toISOString(), text: event.text,
      } },
    );
  }

  /** Wakes the main bot for these messages, or adds them to a run of theirs that has not begun. */
  function wake(of: StoredConversation, main: { id: string; name: string }, events: readonly StoredEvent[], active: StoredBatch | null): "started" | "later" | "full" {
    const webhookId = laneOf(of.id);
    const [first, ...rest] = events;
    const deliveryOf = (event: StoredEvent) => `${event.seq}:${event.attempt}`;
    const join = (event: StoredEvent) => deps.runs.mergeIntoQueuedRun(webhookId, deliveryOf(event), true, (prompt) => mergeEventBlock(prompt, blockOf(of, event)));
    if (active) {
      if (runOf(active.runId)?.status !== "queued") return "later";
      for (const event of events) if (join(event)?.id === active.runId) store.begin(active.runId, of, main.id, [event], now());
      deps.changed();
      return "started";
    }
    if (deps.runs.listRuns().filter((run) => isInboundRun(run) && unfinished(run)).length >= MAX_UNFINISHED_RUNS) return "full";
    const { event } = first!;
    const { id: runId } = deps.runs.enqueueWebhook({
      webhookId, webhookName: `${appOf(event)}: ${store.accounts().find((one) => one.id === of.account)?.name ?? event.accountId}`, botId: main.id, runOn: "maus",
      deliveryId: deliveryOf(first!), receivedAt: first!.receivedAt, sameConversation: true, prompt: eventPrompt(rules(deps.language()), blockOf(of, first!)),
    });
    store.begin(runId, of, main.id, [first!], now());
    // The queue can remember this delivery from before a restart, as a run that was called off: it needs a new one.
    const known = runOf(runId);
    if (known && neverStarted(known)) {
      store.giveBack(runId);
      return wake(of, main, store.waiting(of.id), null);
    }
    store.patch(of.id, { bot: null });
    step(of.id, "woken", main.name, { run: runId }, `woken:${runId}`);
    for (const later of rest) if (join(later)?.id === runId) store.begin(runId, of, main.id, [later], now());
    deps.changed();
    return "started";
  }

  function drain(): void {
    if (retry) { clearTimeout(retry); retry = null; }
    if (!open || draining) return;
    draining = true;
    try {
      const due = store.due(), main = deps.mainBot();
      const blocked = holdNow();
      if (blocked || !main) {
        for (const batch of store.activeBatches()) if (runOf(batch.runId)?.status === "queued") callOff(batch.conversation, blocked!.text);
        return setHold(store.due().length ? blocked : null);
      }
      let next: InboundHold | null = null;
      for (const { conversation: of, events, active } of due) {
        try {
          if (wake(of, main, events, active) === "full") next = { code: "busy", text: `${MAX_UNFINISHED_RUNS} conversations are being worked on. The rest start as those finish.` };
        } catch (error) {
          next = { code: "queue", text: error instanceof Error ? error.message : String(error) };
          break;
        }
      }
      setHold(next);
    } finally {
      draining = false;
      if (open && store.due().length) {
        retry = setTimeout(drain, RETRY_MS);
        retry.unref?.();
      }
    }
  }

  /** Ends a run of this conversation that has not begun; its messages wait again. */
  function callOff(of: string, why: string): void {
    const batch = store.activeBatch(of);
    if (!batch || runOf(batch.runId)?.status !== "queued") return;
    deps.runs.cancelQueuedWebhook(laneOf(of), why);
    if (store.batch(batch.runId)?.state === "active") store.giveBack(batch.runId);
  }

  /** Why a run may not begin now, asked right before it does. */
  function refusal(run: Pick<RoutineRun, "id" | "botId">): string | null {
    const batch = store.batch(run.id);
    if (!batch) return "Its messages wait for another run";
    if (!mainHas(conversation(batch.conversation), batch.epoch)) return TAKEN_OVER;
    if (deps.mainBot()?.id !== run.botId) return "Another bot is the main bot now";
    return holdNow()?.text ?? null;
  }

  function batchIn(threadId: string): StoredBatch | null {
    const run = deps.runs.listRuns().find((one) => one.threadId === threadId && isInboundRun(one) && unfinished(one));
    const batch = run ? store.batch(run.id) : null;
    return batch?.state === "active" ? batch : null;
  }

  /** Puts what was handed on, and what came back, into the conversation's history. */
  function noteAssignments(batch: StoredBatch): void {
    const threadId = runOf(batch.runId)?.threadId;
    if (!threadId) return;
    const of = conversation(batch.conversation);
    let news = false, waitingOn = 0;
    for (const one of deps.assignments(threadId)) {
      const about = { run: batch.runId, assignment: one.id };
      if (step(of.id, "assigned", one.botName, { ...about, at: one.at }, `assigned:${one.id}`)) {
        news = true;
        if (mainHas(of, batch.epoch)) store.patch(of.id, { bot: one.botId });
      }
      if (one.state === "open") waitingOn += 1;
      else news = step(of.id, "returned", one.botName, { ...about, ...(one.state === "failed" ? { detail: "failed" } : {}) }, `returned:${one.id}`) || news;
    }
    if (store.out(batch.runId, waitingOn) || news) deps.changed();
  }

  /** The run of a batch is over. Its result counts only while the main bot still had the conversation. */
  function settle(batch: StoredBatch, run: RoutineRun | undefined): void {
    noteAssignments(batch);
    if (run && neverStarted(run) && refusal(run)) return store.giveBack(batch.runId);
    const of = conversation(batch.conversation), decided = store.batch(batch.runId)?.decidedAt !== null;
    if (!mainHas(of, batch.epoch)) {
      store.end(batch.runId, "late");
      if (mainHas(of)) store.again(batch.runId);
    } else if (run?.status === "completed" && decided) store.end(batch.runId, "done");
    else {
      const why = run?.error ?? "";
      store.end(batch.runId, "failed", why.slice(0, 500));
      step(of.id, "failed", "", { run: batch.runId }, `failed:${batch.runId}`);
    }
  }

  /** message_decision, from the turn working on this very batch. */
  function decide(threadId: string, botId: string, raw: unknown): { recorded: boolean; text: string } {
    const batch = batchIn(threadId);
    if (!batch || batch.bot !== botId) fail("Only the main bot can record this, in the conversation the messages woke it for.", 403);
    const parsed = inboundDecisionSchema.safeParse(raw);
    if (!parsed.success) fail(`${parsed.error.issues[0]?.path.join(".") || "decision"}: ${parsed.error.issues[0]?.message ?? "not valid"}`, 400);
    const decision = parsed.data, of = conversation(batch.conversation);
    noteAssignments(batch);
    store.decide(batch.runId, decision, now());
    const by = deps.botName(botId) ?? "";
    if (!mainHas(of, batch.epoch)) {
      step(of.id, "late", by, { run: batch.runId }, `late:${batch.runId}`);
      deps.changed();
      return { recorded: false, text: `${TAKEN_OVER} Your draft is kept for them to see and nothing else changed. Stop here.` };
    }
    store.together(() => {
      const archive = decision.action === "archive" && !store.waiting(of.id).length;
      store.patch(of.id, { summary: decision.summary, topic: decision.topic, sentiment: decision.sentiment, draft: decision.draft || null, draft_at: decision.draft ? now() : null, ...(archive ? { state: "archived" } : {}) });
      step(of.id, "decided", by, { run: batch.runId, detail: decision.action }, `decided:${batch.runId}:${decision.action}`);
    });
    deps.changed();
    return { recorded: true, text: decision.action === "archive" ? "Recorded and set aside." : "Recorded for the person to review. Nothing was sent." };
  }

  // ---- what a person does ----

  /** Changes a conversation as a person: whatever the main bot was doing with it is out of date from here on. */
  function act(of: StoredConversation, change: Parameters<InboundStore["patch"]>[1], kind: InboundStep["kind"], by: string): void {
    store.together(() => {
      store.patch(of.id, change);
      store.bump(of.id);
      step(of.id, kind, by);
    });
    callOff(of.id, TAKEN_OVER);
  }
  function close(of: string, state: "resolved" | "archived", by: string): void {
    const found = conversation(of);
    if (found.state === state) return;
    act(found, { state }, state, by);
    store.settle(of);
  }
  /** The main bot has the conversation again: what came too late for it before, it looks at afresh. */
  function resume(of: string): void {
    const last = store.lastBatch(of);
    if (last?.state === "late" && mainHas(conversation(of))) store.again(last.runId);
  }

  const messageOf = ({ event }: StoredEvent): NewMessage => ({ from: "customer", text: event.text || "…", at: event.at, app: appOf(event), ref: JSON.stringify([event.source, event.accountId, event.type, event.eventId]) });
  /** Gives linked customers the messages their history does not hold yet. */
  function fillCustomers(): void {
    const missing = store.outsideCrm();
    for (const customerId of new Set(missing.map((row) => row.customerId))) {
      const rows = missing.filter((row) => row.customerId === customerId);
      if (!deps.customers.get(customerId)) for (const of of new Set(rows.map((row) => row.conversation))) store.patch(of, { customer_id: null });
      else {
        deps.customers.add(customerId, rows.map((row) => messageOf(row.event)));
        store.inCrm(rows.map((row) => row.event.seq), customerId);
      }
    }
  }
  function unlinked(of: string): StoredConversation {
    const found = conversation(of);
    if (found.customerId && deps.customers.get(found.customerId)) fail("This conversation already belongs to a customer.", 409);
    return found;
  }
  function detail(of: string): InboundConversationDetail {
    return views.detail(of) ?? fail("No such conversation.", 404);
  }

  const acts = {
    seen(of: string) { conversation(of); store.see(of); },
    take(of: string, by: string) { const found = conversation(of); if (found.takenBy === null) act(found, { taken_by: by, state: "open" }, "took", by); },
    "give-back"(of: string, by: string) {
      const found = conversation(of);
      if (found.takenBy === null) return;
      act(found, { taken_by: null, bot: null }, "gave-back", by);
      resume(of);
    },
    resolve: (of: string, by: string) => close(of, "resolved", by),
    archive: (of: string, by: string) => close(of, "archived", by),
    reopen(of: string, by: string) {
      const found = conversation(of);
      if (found.state === "open") return;
      act(found, { state: "open" }, "reopened", by);
      resume(of);
    },
    retry(of: string) {
      const last = store.lastBatch(of);
      if (last?.state !== "failed" || !mainHas(conversation(of))) fail("There is nothing to try again here.", 409);
      store.again(last.runId);
    },
    convert(of: string, by: string) {
      const found = unlinked(of), events = store.events(of), first = events[0]!.event;
      const channel = `${appOf(first)} · ${store.accountOf(first.source, first.accountId)?.name ?? first.accountId}`;
      const customer = deps.customers.convert({ name: found.senderName, channel }, events.map(messageOf), by);
      store.together(() => {
        store.patch(of, { customer_id: customer.id, ...(found.state === "archived" ? { state: "open" } : {}) });
        step(of, "converted", by, { detail: `#${customer.number}` });
      });
      fillCustomers();
    },
    unlink(of: string, by: string) {
      const found = conversation(of);
      if (!found.customerId) return;
      const events = store.events(of);
      deps.customers.forget(found.customerId, events.map(messageOf));
      store.together(() => {
        store.patch(of, { customer_id: null });
        store.inCrm(events.map((event) => event.seq), null);
        step(of, "unlinked", by);
      });
    },
  };

  // ---- accounts ----

  function disconnect(of: string): void {
    const now = live.get(of);
    if (!now) return;
    now.stop?.();
    live.set(of, { stop: null, connection: { ...now.connection, state: "off", detail: undefined, retryAt: undefined } });
  }

  function connect(into: InboundAccount): void {
    disconnect(into.id);
    const connection: InboundConnection = { state: "off", gaps: store.sourceState<InboundConnection["gaps"]>(into.id, "gaps") ?? [],
      ...(store.sourceState<number>(into.id, "last-sync") ? { lastSyncAt: store.sourceState<number>(into.id, "last-sync") } : {}) };
    const mine: Live = { connection, stop: null };
    live.set(into.id, mine);
    if (!open || into.state !== "running") return;
    let on = true;
    connection.state = "connecting";
    const stop = deps.sources[into.source].start({
      account: into,
      accept: (event) => {
        if (!on) fail("This account is off.", 409);
        return accept(event);
      },
      connection: ({ gap, ...change }) => {
        if (!on) return;
        mine.connection = { ...mine.connection, ...change, gaps: gap ? [gap, ...mine.connection.gaps].slice(0, MAX_GAPS) : mine.connection.gaps };
        if (gap) store.saveSourceState(into.id, "gaps", mine.connection.gaps);
        if (change.lastSyncAt) store.saveSourceState(into.id, "last-sync", change.lastSyncAt);
        deps.changed();
      },
      recall: (name) => store.sourceState(into.id, `source:${name}`),
      remember: (name, value) => { if (on) store.saveSourceState(into.id, `source:${name}`, value); },
    });
    mine.stop = () => { on = false; stop(); };
  }

  /** Adds an account, off until started, or changes one already here. */
  function saveAccount(input: InboundAccountInput): InboundAccount {
    if (input.source === "simulated" && !deps.simulation) fail("Simulated accounts exist only on a test server.", 400);
    const at = now(), earlier = store.accountOf(input.source, input.accountId);
    const here = earlier ? store.accounts().some((one) => one.id === earlier.id) : false;
    const { token, relttk, ...fields } = input;
    const saved: InboundAccount = { ...fields, id: earlier?.id ?? randomUUID(), ...(relttk ? { relttk } : {}), state: here ? earlier!.state : "paused", createdAt: earlier?.createdAt ?? at, updatedAt: at };
    const source = deps.sources[input.source], refused = source.refusal?.(saved, Boolean(token));
    if (refused) fail(refused, 400);
    if (earlier?.relttk?.managed && here) source.forget?.(earlier);
    if (token) source.keepToken?.(saved.id, token);
    store.saveAccount(saved);
    connect(saved);
    deps.changed();
    return saved;
  }
  /** Takes in the TikTok account someone just signed in to, off until started. One already here keeps its name, choices,
   * state and messages, and is read through the new sign-in from now on, however it was read before. */
  function signedIn({ accountId, username, name, browser }: { accountId: string; username: string; name: string; browser?: string }): { account: InboundAccount; known: boolean } {
    const at = now(), earlier = store.accountOf("relttk", accountId), relttk = { managed: true as const, username, ...(browser ? { browser } : {}) };
    const known = earlier !== null && store.accounts().some((one) => one.id === earlier.id);
    if (known && !earlier.relttk?.managed) deps.sources.relttk.forget?.(earlier);
    const account: InboundAccount = known ? { ...earlier, relttk, updatedAt: at }
      : { id: earlier?.id ?? randomUUID(), source: "relttk", accountId, name: name.slice(0, INBOUND_LIMITS.name), collect: { direct_message: true, comment: true }, videos: [], relttk, state: "paused", createdAt: earlier?.createdAt ?? at, updatedAt: at };
    store.saveAccount(account);
    connect(account);
    deps.changed();
    return { account, known };
  }
  function setAccount(of: string, change: Partial<Pick<InboundAccount, "state" | "collect" | "videos" | "allVideos" | "name">>): InboundAccount {
    const next: InboundAccount = { ...account(of), ...change, updatedAt: now() };
    store.saveAccount(next);
    connect(next);
    deps.changed();
    return next;
  }
  /** Private messages and the comments on every video, from now on. */
  const takeOver = (of: string): InboundAccount => setAccount(of, { state: "running", collect: { direct_message: true, comment: true }, allVideos: true });
  /** Stops watching it. Its messages stay, as history and as the duplicate check. */
  function removeAccount(of: string): void {
    const gone = account(of);
    disconnect(of);
    live.delete(of);
    store.saveAccount({ ...gone, state: "paused" }, true);
    deps.sources[gone.source].forget?.(gone);
    deps.changed();
  }

  /** Takes one message in: kept before this returns, shown to the main bot when it can work. */
  function accept(raw: unknown): InboundReceipt {
    const parsed = inboundEventSchema.safeParse(raw);
    if (!parsed.success) fail(`This is not an inbound event: ${parsed.error.issues[0]?.path.join(".") || "event"} ${parsed.error.issues[0]?.message ?? ""}`.trim(), 400);
    const event = parsed.data, key = store.keyOf(event);
    const into = store.accounts().find((one) => one.source === event.source && one.accountId === event.accountId) ?? fail("Nobody watches this account.", 409);
    if (into.state !== "running") fail("Collection is paused for this account.", 409);
    if (event.senderId === into.accountId) return { outcome: "self", key };
    if (!into.collect[event.type] || (event.type === "comment" && !into.allVideos && !into.videos.some((video) => video.id === event.videoId))) return { outcome: "off", key };
    const of = store.add(into.id, event, now());
    if (!of) return { outcome: "duplicate", key };
    if (of.state !== "open") {
      store.patch(of.id, { state: "open" });
      step(of.id, "reopened", of.senderName, { detail: "message" });
    }
    if (of.takenBy !== null) deps.wroteAgain({ id: of.id, sender: of.senderName, by: of.takenBy });
    fillCustomers();
    drain();
    deps.changed();
    return { outcome: "accepted", key };
  }

  return {
    accept, drain, decide, saveAccount, signedIn, setAccount, takeOver, removeAccount, detail, account, accounts: store.accounts,
    list: views.list, analysis: views.analysis as InboundViews["analysis"],
    overview: (since: number): InboundOverview => {
      const accounts = store.accounts();
      const overview = views.overview(since);
      return {
        ...overview, hold: overview.waiting ? holdNow() ?? hold : null,
        accounts: accounts.map((one) => ({ ...one, ...views.account(one, since), app: deps.sources[one.source].label, ...(one.relttk?.managed && one.relttk.browser ? { browserBot: deps.botName(one.relttk.browser) ?? "" } : {}), connection: live.get(one.id)?.connection ?? { state: "off", gaps: [] } })),
      };
    },
    act(of: string, what: keyof typeof acts, by: string): InboundConversationDetail {
      acts[what](of, by);
      drain();
      deps.changed();
      return detail(of);
    },
    link(of: string, customerId: string, by: string): InboundConversationDetail {
      unlinked(of);
      const customer = deps.customers.get(customerId) ?? fail("No such customer.", 404);
      store.together(() => {
        store.patch(of, { customer_id: customer.id });
        step(of, "linked", by, { detail: `#${customer.number}` });
      });
      fillCustomers();
      deps.changed();
      return detail(of);
    },
    note(of: string, text: string, by: string): InboundConversationDetail {
      conversation(of);
      store.note(of, text, by, now());
      deps.changed();
      return detail(of);
    },
    /** Asked before the main bot hands work on: a person may have taken the conversation over since it was woken. */
    handoffRefusal(threadId: string): string | null {
      const batch = batchIn(threadId);
      return batch && !mainHas(conversation(batch.conversation), batch.epoch) ? `${TAKEN_OVER} Hand nothing on and stop here.` : null;
    },
    handoffsChanged(): void {
      for (const batch of store.activeBatches()) noteAssignments(batch);
    },
    runRefusal: (run: Pick<RoutineRun, "id" | "botId" | "webhookId">): string | null => (isInboundRun(run) ? refusal(run) : null),
    runChanged(run: RoutineRun): void {
      const batch = isInboundRun(run) ? store.batch(run.id) : null;
      if (batch?.state !== "active") return;
      if (unfinished(run)) noteAssignments(batch);
      else {
        settle(batch, run);
        queueMicrotask(drain);
      }
      deps.changed();
    },
    running: (): InboundAccount[] => store.accounts().filter((one) => one.state === "running"),
    /** The server is up: connects what runs and goes on with what waited through the restart. */
    open(): void {
      open = true;
      for (const one of store.accounts()) connect(one);
      for (const batch of store.activeBatches()) {
        const run = runOf(batch.runId);
        if (!run || !unfinished(run)) settle(batch, run); else noteAssignments(batch);
      }
      // A crash can bring back a queued run whose messages already wait for another one.
      for (const run of deps.runs.listRuns()) if (isInboundRun(run) && run.status === "queued" && !store.batch(run.id)) void deps.runs.cancelRun(run.id, "Its messages wait for another run");
      fillCustomers();
      drain();
    },
    close(): void {
      open = false;
      if (retry) { clearTimeout(retry); retry = null; }
      for (const of of live.keys()) disconnect(of);
    },
  };
}

export type InboundListenerService = ReturnType<typeof createInboundListener>;
