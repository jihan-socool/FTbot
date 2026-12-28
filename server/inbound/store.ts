// The inbound listener's own records, in inbound.db beside messages.db: which account it watches, and every event it ever
// took. An event's row is its duplicate check, so rows are never removed, and it is written before anything acts on it.
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { InboundEvent, InboundListener } from "../../shared/inbound-events.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS inbound_listener (
  one INTEGER PRIMARY KEY CHECK(one = 1),
  listener TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS inbound_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  listener_id TEXT NOT NULL,
  event TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('waiting', 'started', 'dropped')),
  attempt INTEGER NOT NULL DEFAULT 1,
  run_id TEXT
);
CREATE INDEX IF NOT EXISTS inbound_events_state ON inbound_events(state, seq);
CREATE INDEX IF NOT EXISTS inbound_events_run ON inbound_events(run_id);
CREATE TABLE IF NOT EXISTS inbound_counts (
  listener_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  n INTEGER NOT NULL,
  PRIMARY KEY (listener_id, kind)
);
CREATE TABLE IF NOT EXISTS inbound_source_state (
  listener_id TEXT NOT NULL,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (listener_id, name)
);
`;

export interface StoredInboundEvent {
  key: string;
  event: InboundEvent;
  receivedAt: number;
  state: "waiting" | "started" | "dropped";
  /** Grows each time a run that never started gave the event back, so the next run is not taken for a repeat of it. */
  attempt: number;
  runId?: string;
}
export type InboundCount = "duplicates" | "self";

/** One event, whoever delivers it and however often. */
export const inboundEventKey = (event: Pick<InboundEvent, "source" | "accountId" | "type" | "eventId">): string =>
  JSON.stringify([event.source, event.accountId, event.type, event.eventId]);

type Row = Record<string, unknown>;
const stored = (row: Row): StoredInboundEvent => ({
  key: String(row.key), event: JSON.parse(String(row.event)) as InboundEvent, receivedAt: Number(row.received_at),
  state: row.state as StoredInboundEvent["state"], attempt: Number(row.attempt), ...(row.run_id ? { runId: String(row.run_id) } : {}),
});

export type InboundStore = ReturnType<typeof openInboundStore>;

export function openInboundStore(dataDir: string) {
  const file = dataDir === ":memory:" ? ":memory:" : join(dataDir, "inbound.db");
  if (file !== ":memory:") {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    closeSync(openSync(file, "a", 0o600));
    chmodSync(file, 0o600);
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(SCHEMA);

  return {
    listener(): InboundListener | null {
      const row = db.prepare("SELECT listener FROM inbound_listener WHERE one = 1").get() as Row | undefined;
      return row ? JSON.parse(String(row.listener)) as InboundListener : null;
    },
    saveListener(listener: InboundListener): void {
      db.prepare("INSERT INTO inbound_listener (one, listener) VALUES (1, ?) ON CONFLICT(one) DO UPDATE SET listener = excluded.listener").run(JSON.stringify(listener));
    },
    /** Its events stay as the duplicate check; the ones nobody handled yet are dropped. */
    removeListener(listenerId: string): void {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("DELETE FROM inbound_listener WHERE one = 1").run();
        db.prepare("UPDATE inbound_events SET state = 'dropped' WHERE listener_id = ? AND state = 'waiting'").run(listenerId);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    /** False when the event was already here. */
    add(listenerId: string, event: InboundEvent, receivedAt: number): boolean {
      return db.prepare("INSERT INTO inbound_events (key, listener_id, event, received_at, state) VALUES (?, ?, ?, ?, 'waiting') ON CONFLICT(key) DO NOTHING")
        .run(inboundEventKey(event), listenerId, JSON.stringify(event), receivedAt).changes === 1;
    },
    count(listenerId: string, kind: InboundCount): void {
      db.prepare("INSERT INTO inbound_counts (listener_id, kind, n) VALUES (?, ?, 1) ON CONFLICT(listener_id, kind) DO UPDATE SET n = n + 1").run(listenerId, kind);
    },
    counts(listenerId: string): { accepted: number; duplicates: number; self: number } {
      const kinds = Object.fromEntries((db.prepare("SELECT kind, n FROM inbound_counts WHERE listener_id = ?").all(listenerId) as Row[]).map((row) => [String(row.kind), Number(row.n)]));
      const accepted = Number((db.prepare("SELECT count(*) AS n FROM inbound_events WHERE listener_id = ?").get(listenerId) as Row).n);
      return { accepted, duplicates: kinds.duplicates ?? 0, self: kinds.self ?? 0 };
    },
    waiting(listenerId: string): StoredInboundEvent[] {
      return (db.prepare("SELECT * FROM inbound_events WHERE state = 'waiting' AND listener_id = ? ORDER BY seq").all(listenerId) as Row[]).map(stored);
    },
    started(key: string, runId: string): void {
      db.prepare("UPDATE inbound_events SET state = 'started', run_id = ? WHERE key = ?").run(runId, key);
    },
    /** The run never started: its events wait again, under a new attempt. */
    giveBack(runId: string): number {
      return Number(db.prepare("UPDATE inbound_events SET state = 'waiting', run_id = NULL, attempt = attempt + 1 WHERE run_id = ? AND state = 'started'").run(runId).changes);
    },
    /** Some event started, or joined, this run. */
    holds: (runId: string): boolean => db.prepare("SELECT 1 FROM inbound_events WHERE run_id = ? AND state = 'started'").get(runId) !== undefined,
    recent(listenerId: string, limit: number): StoredInboundEvent[] {
      return (db.prepare("SELECT * FROM inbound_events WHERE listener_id = ? ORDER BY seq DESC LIMIT ?").all(listenerId, limit) as Row[]).map(stored);
    },
    /** What a source needs to pick up where it stopped. */
    sourceState<T>(listenerId: string, name: string): T | undefined {
      const row = db.prepare("SELECT value FROM inbound_source_state WHERE listener_id = ? AND name = ?").get(listenerId, name) as Row | undefined;
      return row ? JSON.parse(String(row.value)) as T : undefined;
    },
    saveSourceState(listenerId: string, name: string, value: unknown): void {
      db.prepare("INSERT INTO inbound_source_state (listener_id, name, value) VALUES (?, ?, ?) ON CONFLICT(listener_id, name) DO UPDATE SET value = excluded.value").run(listenerId, name, JSON.stringify(value));
    },
    close: (): void => db.close(),
  };
}
