import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

import type { InboundEvent } from "../../shared/inbound-events.ts";
import type { RoutineRun } from "../routines.ts";
import { applyPendingWorkspaceRestore, commitPendingWorkspaceRestore, createWorkspaceBackup, stageWorkspaceBackup } from "../workspace-backup.ts";
import { createInboundListener } from "./listener.ts";
import { simulatedSource } from "./source.ts";
import { openInboundStore } from "./store.ts";

const PASSWORD = "correct horse battery staple";
const scratch: string[] = [];
afterEach(() => { for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
const directory = () => { const path = mkdtempSync(join(tmpdir(), "omb-inbound-restore-")); scratch.push(path); return path; };

function serverOn(dataDir: string) {
  const store = openInboundStore(dataDir, "home"), runs: RoutineRun[] = [];
  const service = createInboundListener({
    store, sources: { simulated: simulatedSource } as never, simulation: true, mainBot: () => ({ id: "chief", name: "Chief" }), botName: () => "Chief", hold: () => null,
    runs: { listRuns: () => runs, enqueueWebhook: (input: any) => { const run = { id: `run-${runs.length + 1}`, status: "queued", ...input } as RoutineRun; runs.push(run); return run; }, mergeIntoQueuedRun: () => undefined, cancelQueuedWebhook: () => {}, cancelRun: async () => undefined } as never,
    assignments: () => [], customers: { get: () => null } as never, language: () => "English", changed: () => {}, held: () => {}, wroteAgain: () => {},
  });
  return { store, runs, service, close: () => { service.close(); store.close(); } };
}

it("restores with its accounts paused and its unfinished messages waiting for the person to try them again", async () => {
  const source = directory(), here = serverOn(source);
  here.service.open();
  const shop = here.service.saveAccount({ source: "simulated", accountId: "shop", name: "Main shop", collect: { direct_message: true, comment: true }, videos: [] });
  here.service.setAccount(shop.id, { state: "running" });
  const dm = (eventId: string, conversationId: string): InboundEvent => ({ source: "simulated", accountId: "shop", type: "direct_message", eventId, conversationId, senderId: conversationId, senderName: conversationId, text: eventId, at: 1 });
  here.service.accept(dm("working", "c1"));
  Object.assign(here.runs[0]!, { status: "running", threadId: "t1" });
  here.service.accept(dm("arrived later", "c1"));
  here.service.close();
  here.store.add(shop.id, dm("never seen by a bot", "c2"), 2);
  here.store.add(shop.id, dm("a person has it", "c3"), 3);
  here.store.patch(here.store.conversation(String(here.store.get("SELECT id FROM inbound_conversations WHERE sender_id = 'c3'")!.id))!.id, { taken_by: "Ann" });
  const { path } = await createWorkspaceBackup(source, { password: PASSWORD });
  here.close();

  const target = directory(), staged = await stageWorkspaceBackup(target, path, { password: PASSWORD });
  commitPendingWorkspaceRestore(target, staged.id);
  expect(applyPendingWorkspaceRestore(target)).toMatchObject({ restored: true });
  const there = serverOn(target);
  try {
    there.service.open();
    expect(there.runs).toEqual([]);
    const { accounts, waiting } = there.service.overview(0);
    expect(accounts.map((one) => [one.name, one.state, one.connection.state])).toEqual([["Main shop", "paused", "off"]]);
    expect(waiting).toBe(0);
    const found = () => Object.fromEntries(there.service.list({}).conversations.map((one) => [one.sender.name, one]));
    expect(Object.entries(found()).map(([name, one]) => [name, one.work]).sort()).toEqual([["c1", "failed"], ["c2", "failed"], ["c3", "person"]]);
    expect(there.service.detail(found().c2!.id).error).toBe("Not resumed after workspace restore.");
    there.service.act(found().c1!.id, "retry", "Ann");
    expect(there.runs).toHaveLength(1);
    expect(there.store.has(there.store.keyOf(dm("arrived later", "c1")))).toBe(true);
    expect(there.store.waiting(found().c1!.id).length + there.store.activeBatches().length).toBeGreaterThan(0);
    expect(there.store.events(found().c1!.id)).toHaveLength(2);
  } finally { there.close(); }
}, 120_000);
