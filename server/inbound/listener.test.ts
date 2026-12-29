import { describe, expect, it, vi } from "vitest";

import type { InboundHold } from "../../shared/inbound-events.ts";
import { openCrmStore } from "../crm/store.ts";
import type { RoutineRun } from "../routines.ts";
import { INBOUND_REFUSAL, inboundRouteRefused } from "./fence.ts";
import { inboundEngineProblem } from "./engine.ts";
import { inboundCustomers } from "./host.ts";
import { createInboundListener, MAX_UNFINISHED_RUNS, type InboundAssignment } from "./listener.ts";
import { simulatedSource } from "./source.ts";
import { openInboundStore } from "./store.ts";

/** The queue as the listener sees it: one receipt per delivery, and a queued run takes later events in. */
function fakeQueue(changed: (run: RoutineRun) => void) {
  const runs: RoutineRun[] = [], receipts = new Map<string, string>();
  const receipt = (webhookId: string, deliveryId: string) => `${webhookId}|${deliveryId}`;
  const end = (run: RoutineRun, change: Partial<RoutineRun>) => { Object.assign(run, change); changed(run); };
  return {
    runs, end,
    listRuns: () => runs,
    enqueueWebhook(input: any) {
      const known = runs.find((run) => run.id === receipts.get(receipt(input.webhookId, input.deliveryId)));
      if (known) return known;
      const run = { id: `run-${runs.length + 1}`, status: "queued", ...input } as unknown as RoutineRun;
      runs.push(run); receipts.set(receipt(input.webhookId, input.deliveryId), run.id);
      return run;
    },
    mergeIntoQueuedRun(webhookId: string, deliveryId: string, _same: boolean, merge: (prompt: string) => string) {
      const run = runs.find((entry) => entry.webhookId === webhookId && entry.status === "queued");
      if (!run) return undefined;
      run.prompt = merge(run.prompt!); receipts.set(receipt(webhookId, deliveryId), run.id);
      return run;
    },
    cancelQueuedWebhook(webhookId: string, error?: string) {
      for (const run of runs) if (run.webhookId === webhookId && run.status === "queued") end(run, { status: "cancelled", error });
    },
    async cancelRun(id: string, error?: string) { const run = runs.find((entry) => entry.id === id); if (run) end(run, { status: "cancelled", error }); return run; },
  };
}

function setup() {
  const store = openInboundStore(":memory:", "home"), crm = openCrmStore(":memory:");
  let main: { id: string; name: string } | undefined = { id: "chief", name: "Chief" }, hold: InboundHold | null = null, clock = 1_000;
  const held = vi.fn(), wroteAgain = vi.fn(), handed = new Map<string, InboundAssignment[]>();
  let service: ReturnType<typeof createInboundListener>;
  const queue = fakeQueue((run) => service.runChanged(run));
  const make = () => createInboundListener({
    store, sources: { simulated: simulatedSource } as never, simulation: true, now: () => (clock += 1), mainBot: () => main, botName: (id) => ({ chief: "Chief", sales: "Sales" })[id], hold: () => hold,
    runs: queue as never, assignments: (threadId) => handed.get(threadId) ?? [], customers: inboundCustomers(() => crm), language: () => "English", changed: () => {}, held, wroteAgain,
  });
  service = make();
  service.open();
  const shop = service.saveAccount({ source: "simulated", accountId: "shop", name: "Main shop", collect: { direct_message: true, comment: true }, videos: [{ id: "v1", title: "Launch" }] });
  service.setAccount(shop.id, { state: "running" });
  const dm = (eventId: string, more: Record<string, unknown> = {}) =>
    service.accept({ source: "simulated", accountId: "shop", type: "direct_message", eventId, conversationId: "c1", senderId: "s1", senderName: "Emma", text: `text ${eventId}`, at: 1, ...more });
  const comment = (eventId: string, more: Record<string, unknown> = {}) => dm(eventId, { type: "comment", videoId: "v1", conversationId: undefined, ...more });
  const t = { queue, held, wroteAgain, handed, crm, shop, dm, comment, get service() { return service; },
    main: (bot: typeof main) => { main = bot; }, hold: (next: InboundHold | null) => { hold = next; },
    restart: () => { service.close(); service = make(); service.open(); },
    overview: () => service.overview(0),
    /** The conversation of the newest message. */
    latest: () => service.detail(service.list({}).conversations[0]!.id),
    /** The run starts and its turn works in a thread of its own. */
    begin(index = queue.runs.length - 1) { const run = queue.runs[index]!; queue.end(run, { status: "running", startedAt: 5, threadId: `thread-${run.id}` }); return run; },
    decide: (run: RoutineRun, more: Record<string, unknown> = {}) => service.decide(run.threadId!, run.botId, { action: "review", summary: "Emma wants 500 units", topic: "quote", sentiment: "neutral", draft: "Happy to help.", ...more }),
    async finish(run: RoutineRun, change: Partial<RoutineRun> = {}) { queue.end(run, { status: "completed", finishedAt: 9, ...change }); await Promise.resolve(); },
  };
  return t;
}
const paused: InboundHold = { code: "bot-paused", text: "Chief is paused." };

describe("waking the main bot", () => {
  it("gives one conversation one run at a time and another conversation its own", () => {
    const { dm, comment, queue } = setup();
    dm("1"); dm("2"); comment("3"); comment("4", { senderId: "s2" });
    expect(queue.runs).toHaveLength(3);
    expect(new Set(queue.runs.map((run) => run.webhookId)).size).toBe(3);
    expect(queue.runs[0]!.prompt).toContain("text 1");
    expect(queue.runs[0]!.prompt).toContain("text 2");
    expect(queue.runs[1]!.prompt).not.toContain("text 1");
  });

  it("takes an event once, and the same id of another account, kind or sender's thread as its own", () => {
    const t = setup();
    const other = t.service.saveAccount({ source: "simulated", accountId: "other", name: "Other", collect: { direct_message: true, comment: true }, videos: [] });
    t.service.setAccount(other.id, { state: "running" });
    expect([t.dm("1").outcome, t.dm("1").outcome, t.dm("1", { accountId: "other" }).outcome, t.comment("1").outcome]).toEqual(["accepted", "duplicate", "accepted", "accepted"]);
    t.restart();
    expect(t.dm("1").outcome).toBe("duplicate");
    expect(t.queue.runs).toHaveLength(3);
    expect(t.overview()).toMatchObject({ today: { direct_message: 2, comment: 1 }, states: { open: 3 } });
    expect(t.overview().accounts.map((one) => one.today)).toEqual([{ direct_message: 1, comment: 1 }, { direct_message: 1, comment: 0 }]);
  });

  it("keeps ids whole and refuses numbers, unknown accounts and unknown shapes", () => {
    const { dm, service } = setup();
    dm("7300000000000000001");
    expect(dm("7300000000000000002").outcome).toBe("accepted");
    expect(service.detail(service.list({}).conversations[0]!.id).originals.map((row) => JSON.parse(row.key).at(-1))).toEqual(["7300000000000000001", "7300000000000000002"]);
    expect(() => dm("x", { eventId: 73 })).toThrow(/eventId/);
    expect(() => dm("x", { accountId: "elsewhere" })).toThrow(/Nobody watches/);
    expect(() => dm("x", { type: "follow" })).toThrow();
  });

  it("leaves out what the account wrote, and what it was told not to collect", () => {
    const t = setup();
    expect(t.dm("1", { senderId: "shop" }).outcome).toBe("self");
    expect(t.comment("2", { videoId: "v9" }).outcome).toBe("off");
    t.service.setAccount(t.shop.id, { collect: { direct_message: false, comment: true } });
    expect([t.dm("3").outcome, t.comment("4").outcome]).toEqual(["off", "accepted"]);
    t.service.setAccount(t.shop.id, { state: "paused" });
    expect(() => t.comment("5")).toThrow(/paused/);
    expect(t.overview().today).toEqual({ direct_message: 0, comment: 1 });
  });

  it("keeps messages waiting while no main bot can work, says why once, and starts them afterwards", () => {
    const t = setup();
    t.main(undefined);
    t.dm("1"); t.dm("2");
    expect(t.queue.runs).toEqual([]);
    expect(t.held).toHaveBeenCalledTimes(1);
    expect(t.overview()).toMatchObject({ waiting: 2, hold: { code: "no-main-bot" } });
    t.restart();
    t.main({ id: "chief", name: "Chief" });
    t.hold(paused);
    t.service.drain();
    expect(t.overview().hold).toEqual(paused);
    t.hold(null);
    t.service.drain();
    expect(t.queue.runs).toHaveLength(1);
    expect(t.overview()).toMatchObject({ waiting: 0, hold: null });
  });

  it("refuses a queued run once another bot is the main bot, and wakes that one", () => {
    const t = setup();
    t.dm("1");
    t.main({ id: "sales", name: "Sales" });
    const run = t.queue.runs[0]!;
    expect(t.service.runRefusal(run)).toContain("main bot now");
    t.queue.end(run, { status: "cancelled" });
    t.service.drain();
    expect(t.queue.runs.map((one) => one.botId)).toEqual(["chief", "sales"]);
  });

  it("holds later messages for a follow-up run once the first one began", async () => {
    const t = setup();
    t.dm("1");
    const run = t.begin();
    t.dm("2");
    expect(t.queue.runs).toHaveLength(1);
    t.decide(run);
    await t.finish(run);
    expect(t.queue.runs).toHaveLength(2);
    expect(t.queue.runs[1]!.prompt).toContain("text 2");
    expect(t.queue.runs[1]!.prompt).not.toContain("text 1");
  });

  it("works on a few conversations at once and starts the rest as those finish", async () => {
    const t = setup();
    for (let n = 1; n <= MAX_UNFINISHED_RUNS + 2; n += 1) t.dm(String(n), { conversationId: `c${n}` });
    expect(t.queue.runs).toHaveLength(MAX_UNFINISHED_RUNS);
    expect(t.overview()).toMatchObject({ waiting: 2, hold: { code: "busy" } });
    await t.finish(t.begin(0));
    expect(t.queue.runs).toHaveLength(MAX_UNFINISHED_RUNS + 1);
  });

  it("goes on after a restart without waking anyone twice", () => {
    const t = setup();
    t.dm("1");
    t.begin();
    t.restart();
    t.service.drain();
    expect(t.queue.runs).toHaveLength(1);
    t.queue.runs[0]!.status = "completed";
    t.restart();
    expect(t.latest()).toMatchObject({ work: "failed", error: expect.stringContaining("without recording") });
    t.service.act(t.latest().id, "retry", "");
    expect(t.queue.runs).toHaveLength(2);
  });
});

describe("the main bot's decision", () => {
  it("is recorded with its draft, from its own turn only", async () => {
    const t = setup();
    t.dm("1");
    const run = t.begin();
    expect(() => t.service.decide(run.threadId!, "sales", {})).toThrow(/Only the main bot/);
    expect(() => t.service.decide("elsewhere", "chief", {})).toThrow(/Only the main bot/);
    expect(() => t.decide(run, { topic: "refund" })).toThrow(/topic/);
    expect(t.decide(run)).toMatchObject({ recorded: true });
    await t.finish(run);
    expect(t.latest()).toMatchObject({ state: "open", work: "draft", summary: "Emma wants 500 units", topic: "quote", draft: { text: "Happy to help.", late: false } });
    expect(() => t.decide(run)).toThrow(/Only the main bot/);
  });

  it("sets a casual comment aside without a customer, and takes the conversation up again when they write", async () => {
    const t = setup();
    t.comment("1", { text: "nice!" });
    const run = t.begin();
    t.decide(run, { action: "archive", topic: "praise", sentiment: "positive", draft: undefined });
    await t.finish(run);
    expect(t.latest().state).toBe("archived");
    expect(t.crm.list().customers).toEqual([]);
    t.comment("2", { text: "how much?" });
    expect(t.latest()).toMatchObject({ state: "open", work: "working" });
    expect(t.queue.runs).toHaveLength(2);
  });

  it("follows what was handed on and who has it", async () => {
    const t = setup();
    t.dm("1");
    const run = t.begin();
    const work = { id: "a1", botId: "sales", botName: "Sales", state: "open", at: 7 } as InboundAssignment;
    t.handed.set(run.threadId!, [work]);
    t.service.handoffsChanged(); t.service.handoffsChanged();
    expect(t.latest()).toMatchObject({ work: "teammate", owner: { kind: "bot", id: "sales", name: "Sales" } });
    work.state = "done";
    t.service.handoffsChanged();
    expect(t.latest().work).toBe("working");
    t.decide(run);
    await t.finish(run);
    expect(t.latest().steps.map((step) => [step.kind, step.assignment])).toEqual([["woken", undefined], ["assigned", "a1"], ["returned", "a1"], ["decided", undefined]]);
    expect(t.service.list({ owner: "sales" }).total).toBe(1);
  });

  it("counts what was sorted, what waits and what failed, and finds the originals", async () => {
    const t = setup();
    t.comment("1", { text: "It leaks!" });
    const run = t.begin();
    t.decide(run, { topic: "quality", sentiment: "negative" });
    await t.finish(run);
    t.comment("2", { senderId: "s2" });
    await t.finish(t.begin(), { status: "failed", error: "no credit" });
    t.comment("3", { senderId: "s3" });
    const all = t.service.analysis({ kind: "comment", since: 0 });
    expect(all).toMatchObject({ total: 3, videos: [{ value: "v1", label: "Launch", count: 3 }] });
    expect(new Map(all.sentiments.map((bar) => [bar.value, bar.count]))).toEqual(new Map([["negative", 1], ["failed", 1], ["pending", 1]]));
    expect(t.service.analysis({ kind: "comment", since: 0, pick: { by: "sentiment", value: "negative" } })).toMatchObject({ total: 3, matching: 1, messages: [{ text: "It leaks!" }] });
  });
});

describe("a person's part", () => {
  it("takes a conversation over while it is worked on, and a late draft changes nothing", async () => {
    const t = setup();
    t.dm("1");
    const run = t.begin(), { id } = t.latest();
    t.service.act(id, "take", "Kim");
    expect(t.service.handoffRefusal(run.threadId!)).toContain("Hand nothing on");
    expect(t.decide(run)).toMatchObject({ recorded: false });
    await t.finish(run);
    expect(t.latest()).toMatchObject({ state: "following", owner: { kind: "person", name: "Kim" }, summary: "", topic: null, draft: { text: "Happy to help.", late: true } });
    t.dm("2");
    expect(t.wroteAgain).toHaveBeenCalledTimes(1);
    expect(t.queue.runs).toHaveLength(1);
    expect(t.latest().work).toBe("person");
    t.service.act(id, "give-back", "Kim");
    expect(t.queue.runs).toHaveLength(2);
    expect(t.queue.runs[1]!.prompt).toContain("text 1");
    expect(t.queue.runs[1]!.prompt).toContain("text 2");
  });

  it("ends the old work first when the conversation is handed back before it is over", async () => {
    const t = setup();
    t.dm("1");
    const run = t.begin(), { id } = t.latest();
    t.service.act(id, "take", ""); t.service.act(id, "give-back", "");
    expect(t.decide(run)).toMatchObject({ recorded: false });
    expect(t.queue.runs).toHaveLength(1);
    await t.finish(run);
    expect(t.queue.runs).toHaveLength(2);
    expect(t.latest()).toMatchObject({ state: "open", work: "working" });
  });

  it("calls off a run that has not begun", () => {
    const t = setup();
    t.dm("1");
    t.service.act(t.latest().id, "take", "");
    expect(t.queue.runs[0]!.status).toBe("cancelled");
    t.service.act(t.latest().id, "resolve", "");
    expect(t.latest()).toMatchObject({ state: "resolved", work: "idle" });
    t.service.act(t.latest().id, "give-back", "");
    expect(t.queue.runs).toHaveLength(1);
  });

  it("opens a resolved conversation again for a new message, still with whoever has it", async () => {
    const t = setup();
    t.dm("1");
    const run = t.begin(), { id } = t.latest();
    t.decide(run);
    await t.finish(run);
    t.service.act(id, "take", ""); t.service.act(id, "resolve", "");
    t.dm("2");
    expect(t.latest()).toMatchObject({ state: "following", work: "person" });
    expect(t.queue.runs).toHaveLength(1);
    expect(t.wroteAgain).toHaveBeenCalledTimes(1);
  });

  it("marks one conversation seen and leaves the others", () => {
    const t = setup();
    t.dm("1"); t.dm("2", { conversationId: "c2" });
    const { count, latest } = t.overview().unseen;
    expect(count).toBe(2);
    t.service.act(latest!, "seen", "");
    expect(t.overview().unseen).toMatchObject({ count: 1 });
    expect(t.overview().unseen.latest).not.toBe(latest);
  });

  it("makes one customer however often it is asked, with the whole history and every later message", () => {
    const t = setup();
    t.dm("1");
    const { id } = t.latest();
    const customer = t.service.act(id, "convert", "Kim").customer!;
    expect(() => t.service.act(id, "convert", "Kim")).toThrow(/already belongs/);
    t.dm("2");
    expect(t.crm.messages.page(customer.id).messages.map((message) => message.text)).toEqual(["text 1", "text 2"]);
    expect(t.crm.customer(customer.id)).toMatchObject({ name: "Emma", status: "lead", stage: null, channel: "Simulated account · Main shop" });
    t.service.act(id, "unlink", "");
    expect(t.crm.messages.page(customer.id).total).toBe(0);
    const other = t.crm.create({ name: "Emma", status: "customer", email: "", phone: "", country: "", channel: "", notes: "" }, [], { kind: "person", name: "" });
    expect(t.service.link(id, other.id, "").customer).toMatchObject({ id: other.id });
    expect(t.crm.messages.page(other.id).total).toBe(2);
    expect(t.crm.customer(other.id)!.status).toBe("customer");
    t.crm.remove(other.id);
    expect(t.latest().customer).toBeNull();
    t.dm("3");
    expect(t.service.act(id, "convert", "").customer).not.toBeNull();
  });
});

describe("what a stranger's words may reach", () => {
  it("is the hand-off and little else", () => {
    expect(inboundRouteRefused("POST", "/api/internal/coordinate-bots")).toBe(false);
    for (const path of ["run-command", "connectors", "memory", "browser", "triggers", "post-to-thread", "pages", "anything-new"]) expect(inboundRouteRefused("POST", `/api/internal/${path}`)).toBe(true);
    expect(INBOUND_REFUSAL).toContain("a stranger sent");
  });

  it("needs an engine that can be confined, signed in and recent enough", () => {
    const claude = { driverKind: "claudeAgent", adapter: { capabilities: { guestTurns: "confined" } } } as const;
    expect(inboundEngineProblem("Chief", claude, { state: "available", authenticated: true, version: "2.1.284" })).toBeNull();
    expect(inboundEngineProblem("Chief", claude, { state: "available", version: "2.1.232" })).toContain("too old");
    expect(inboundEngineProblem("Chief", claude, { state: "available", authenticated: false })).toContain("signed out");
    expect(inboundEngineProblem("Chief", { ...claude, adapter: { capabilities: {} } }, null)).toContain("strangers");
    expect(inboundEngineProblem("Chief", undefined, undefined)).toContain("no AI");
  });
});
