import { describe, expect, it, vi } from "vitest";

import type { InboundHold } from "../../shared/inbound-events.ts";
import type { RoutineRun } from "../routines.ts";
import { INBOUND_REFUSAL, inboundRouteRefused } from "./fence.ts";
import { inboundEngineProblem } from "./engine.ts";
import { createInboundListener, MAX_UNFINISHED_RUNS } from "./listener.ts";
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
  const store = openInboundStore(":memory:");
  let main: { id: string; name: string } | undefined = { id: "chief", name: "Chief" }, hold: InboundHold | null = null;
  const held = vi.fn();
  let service: ReturnType<typeof createInboundListener>;
  const queue = fakeQueue((run) => service.runChanged(run));
  const make = () => createInboundListener({
    store, sources: { simulated: simulatedSource } as never, mainBot: () => main, hold: () => hold, runs: queue as never,
    resultsThread: (_listener, _name, earlier) => earlier ?? "results", changed: () => {}, held,
  });
  service = make();
  service.open();
  service.save({ source: "simulated", accountId: "shop", instructions: "Be brief." });
  service.start();
  const dm = (eventId: string, more: Record<string, unknown> = {}) =>
    service.accept({ source: "simulated", accountId: "shop", type: "direct_message", eventId, conversationId: "c1", senderId: "s1", text: `text ${eventId}`, at: 1, ...more });
  return { queue, held, dm, get service() { return service; },
    main: (bot: typeof main) => { main = bot; }, hold: (next: InboundHold | null) => { hold = next; },
    restart: () => { service.close(); service = make(); service.open(); } };
}
const paused: InboundHold = { code: "bot-paused", text: "Chief is paused." };

describe("the inbound listener", () => {
  it("gives one customer one run at a time and another customer their own", () => {
    const { dm, queue } = setup();
    dm("1"); dm("2"); dm("3", { conversationId: "c2" });
    expect(queue.runs).toHaveLength(2);
    expect(queue.runs[0]!.webhookId).not.toBe(queue.runs[1]!.webhookId);
    expect(queue.runs[0]!.prompt).toContain("text 1");
    expect(queue.runs[0]!.prompt).toContain("text 2");
    expect(queue.runs[1]!.prompt).not.toContain("text 1");
  });

  it("keeps ids whole and refuses numbers, other accounts and unknown shapes", () => {
    const { dm, queue, service } = setup();
    dm("7300000000000000001");
    expect(dm("7300000000000000002").outcome).toBe("accepted");
    expect(service.snapshot().events.map((row) => row.eventId)).toEqual(["7300000000000000002", "7300000000000000001"]);
    expect(() => dm("x", { eventId: 73 })).toThrow(/eventId/);
    expect(() => dm("x", { accountId: "elsewhere" })).toThrow(/another account/);
    expect(() => dm("x", { type: "follow" })).toThrow();
    expect(queue.runs).toHaveLength(1);
  });

  it("holds what arrives while the main bot can't work, says why once, and starts it afterwards", () => {
    const t = setup();
    t.hold(paused);
    t.dm("1"); t.dm("2");
    expect(t.queue.runs).toEqual([]);
    expect(t.held).toHaveBeenCalledTimes(1);
    expect(t.service.snapshot()).toMatchObject({ waiting: 2, hold: paused });
    t.restart();
    expect(t.service.snapshot().waiting).toBe(2);
    t.hold(null);
    t.service.drain();
    expect(t.queue.runs).toHaveLength(1);
    expect(t.service.snapshot()).toMatchObject({ waiting: 0 });
  });

  it("never gives the work to a new main bot by itself", () => {
    const t = setup();
    t.main({ id: "newcomer", name: "Newcomer" });
    t.dm("1");
    expect(t.queue.runs).toEqual([]);
    expect(t.service.snapshot().hold?.code).toBe("main-bot-changed");
    t.main(undefined);
    expect(t.service.snapshot().hold?.code).toBe("no-main-bot");
    t.main({ id: "newcomer", name: "Newcomer" });
    t.service.save({ source: "simulated", accountId: "shop", instructions: "" });
    expect(t.queue.runs.map((run) => run.botId)).toEqual(["newcomer"]);
  });

  it("takes back a run refused before it began and starts it as a new one, once", () => {
    const t = setup();
    t.dm("1");
    t.hold(paused);
    const [run] = t.queue.runs;
    expect(t.service.runRefusal(run!)).toBe(paused.text);
    t.queue.end(run!, { status: "cancelled", error: paused.text });
    expect(t.service.snapshot().waiting).toBe(1);
    t.hold(null);
    t.service.drain();
    t.service.drain();
    expect(t.queue.runs.map((entry) => entry.status)).toEqual(["cancelled", "queued"]);
  });

  it("does not start again what the person called off, or what failed after it began", () => {
    const t = setup();
    t.dm("1");
    t.queue.end(t.queue.runs[0]!, { status: "cancelled" });
    t.dm("2");
    t.queue.end(t.queue.runs[1]!, { status: "failed", startedAt: 5, finishedAt: 6 });
    t.restart();
    expect(t.queue.runs).toHaveLength(2);
    expect(t.service.snapshot().waiting).toBe(0);
  });

  it("works on a few messages at once and starts the rest as those finish", async () => {
    const t = setup();
    for (let n = 1; n <= MAX_UNFINISHED_RUNS + 2; n += 1) t.dm(String(n), { conversationId: `c${n}` });
    expect(t.queue.runs).toHaveLength(MAX_UNFINISHED_RUNS);
    expect(t.service.snapshot()).toMatchObject({ waiting: 2, hold: { code: "busy" } });
    t.queue.end(t.queue.runs[0]!, { status: "completed", startedAt: 1, finishedAt: 2 });
    await Promise.resolve();
    expect(t.queue.runs).toHaveLength(MAX_UNFINISHED_RUNS + 1);
  });

  it("pausing calls off what has not begun and starting picks it up", () => {
    const t = setup();
    t.dm("1");
    t.service.pause();
    expect(t.queue.runs[0]!.status).toBe("cancelled");
    expect(t.service.snapshot()).toMatchObject({ waiting: 1, connection: { state: "off" } });
    t.service.start();
    expect(t.queue.runs.map((run) => run.status)).toEqual(["cancelled", "queued"]);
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
