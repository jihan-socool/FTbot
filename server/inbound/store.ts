// The Message Center's own records, in inbound.db beside messages.db: the accounts it watches, every message it ever
// took, the conversations those belong to and what was decided about them. A message's row is its duplicate check, so rows
// are never removed, and it is written before anything acts on it.
import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import type { InboundAccount, InboundDecision, InboundEvent, InboundKind, InboundNote, InboundStep } from "../../shared/inbound-events.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS inbound_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS inbound_accounts (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  account_id TEXT NOT NULL,
  record TEXT NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0,
  UNIQUE (source, account_id)
);
CREATE TABLE IF NOT EXISTS inbound_conversations (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL REFERENCES inbound_accounts(id),
  key TEXT NOT NULL,
  kind TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  video_id TEXT,
  state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open', 'resolved', 'archived')),
  taken_by TEXT,
  epoch INTEGER NOT NULL DEFAULT 1,
  bot TEXT,
  customer_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  topic TEXT,
  sentiment TEXT,
  draft TEXT,
  draft_at INTEGER,
  seen_seq INTEGER NOT NULL DEFAULT 0,
  UNIQUE (account, key)
);
CREATE INDEX IF NOT EXISTS inbound_conversations_customer ON inbound_conversations(customer_id);
CREATE TABLE IF NOT EXISTS inbound_batches (
  run_id TEXT PRIMARY KEY,
  conversation TEXT NOT NULL REFERENCES inbound_conversations(id),
  epoch INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('active', 'done', 'late', 'failed')),
  bot TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  topic TEXT,
  sentiment TEXT,
  draft TEXT,
  decided_at INTEGER,
  error TEXT NOT NULL DEFAULT '',
  out INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS inbound_batches_conversation ON inbound_batches(conversation, created_at);
CREATE TABLE IF NOT EXISTS inbound_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  conversation TEXT NOT NULL REFERENCES inbound_conversations(id),
  kind TEXT NOT NULL,
  event TEXT NOT NULL,
  text TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting', 'taken', 'settled')),
  attempt INTEGER NOT NULL DEFAULT 1,
  run_id TEXT REFERENCES inbound_batches(run_id),
  in_crm TEXT
);
CREATE INDEX IF NOT EXISTS inbound_events_state ON inbound_events(state, seq);
CREATE INDEX IF NOT EXISTS inbound_events_conversation ON inbound_events(conversation, seq);
CREATE INDEX IF NOT EXISTS inbound_events_received ON inbound_events(received_at);
CREATE TABLE IF NOT EXISTS inbound_steps (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation TEXT NOT NULL REFERENCES inbound_conversations(id),
  same TEXT NOT NULL UNIQUE,
  step TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inbound_steps_conversation ON inbound_steps(conversation, seq);
CREATE TABLE IF NOT EXISTS inbound_notes (
  id TEXT PRIMARY KEY,
  conversation TEXT NOT NULL REFERENCES inbound_conversations(id),
  text TEXT NOT NULL,
  by TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS inbound_source_state (
  account TEXT NOT NULL,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (account, name)
);
`;

export type Row = Record<string, unknown>;

export interface StoredEvent {
  seq: number;
  key: string;
  conversation: string;
  event: InboundEvent;
  receivedAt: number;
  /** Grows each time a run that never started gave the message back, so the next run is not taken for a repeat of it. */
  attempt: number;
}

export interface StoredConversation {
  id: string;
  account: string;
  key: string;
  kind: InboundKind;
  senderId: string;
  senderName: string;
  state: "open" | "resolved" | "archived";
  /** Who took it over; null while the main bot has it. */
  takenBy: string | null;
  /** Grows with everything a person decides, so work that began before can tell it is out of date. */
  epoch: number;
  customerId: string | null;
  draft: string | null;
}

export interface StoredBatch { runId: string; conversation: string; epoch: number; state: "active" | "done" | "late" | "failed"; bot: string; decidedAt: number | null }

const eventFrom = (row: Row): StoredEvent => ({
  seq: Number(row.seq), key: String(row.key), conversation: String(row.conversation), event: JSON.parse(String(row.event)) as InboundEvent,
  receivedAt: Number(row.received_at), attempt: Number(row.attempt),
});
const conversationFrom = (row: Row): StoredConversation => ({
  id: String(row.id), account: String(row.account), key: String(row.key), kind: row.kind as InboundKind, senderId: String(row.sender_id), senderName: String(row.sender_name),
  state: row.state as StoredConversation["state"], takenBy: row.taken_by === null ? null : String(row.taken_by), epoch: Number(row.epoch),
  customerId: row.customer_id === null ? null : String(row.customer_id), draft: row.draft === null ? null : String(row.draft),
});
const batchFrom = (row: Row): StoredBatch => ({
  runId: String(row.run_id), conversation: String(row.conversation), epoch: Number(row.epoch), state: row.state as StoredBatch["state"], bot: String(row.bot),
  decidedAt: row.decided_at === null ? null : Number(row.decided_at),
});

/** Whose work a message is: a direct conversation, or one person's comments on one video. */
const conversationKey = (event: InboundEvent): string =>
  JSON.stringify(event.type === "direct_message" ? [event.type, event.conversationId] : [event.type, event.videoId, event.senderId]);

export type InboundStore = ReturnType<typeof openInboundStore>;

export function openInboundStore(dataDir: string, workspace: string) {
  const file = dataDir === ":memory:" ? ":memory:" : join(dataDir, "inbound.db");
  if (file !== ":memory:") {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    closeSync(openSync(file, "a", 0o600));
    chmodSync(file, 0o600);
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.function("inbound_fold", { deterministic: true }, (value) => String(value ?? "").toLowerCase());
  db.exec(SCHEMA);
  const get = (sql: string, ...values: SQLInputValue[]) => db.prepare(sql).get(...values) as Row | undefined;
  const all = (sql: string, ...values: SQLInputValue[]) => db.prepare(sql).all(...values) as Row[];
  const run = (sql: string, ...values: SQLInputValue[]) => Number(db.prepare(sql).run(...values).changes);

  // The workspace these records began in: a copy moved to another computer still knows what it already took.
  run("INSERT OR IGNORE INTO inbound_meta (name, value) VALUES ('workspace', ?)", workspace);
  const home = String(get("SELECT value FROM inbound_meta WHERE name = 'workspace'")!.value);

  let inside = false;
  const together = <T>(work: () => T): T => {
    if (inside) return work();
    db.exec("BEGIN IMMEDIATE");
    inside = true;
    try {
      const out = work();
      db.exec("COMMIT");
      return out;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    } finally {
      inside = false;
    }
  };

  const accountFrom = (row: Row): InboundAccount => JSON.parse(String(row.record)) as InboundAccount;
  const conversation = (id: string): StoredConversation | null => {
    const row = get("SELECT * FROM inbound_conversations WHERE id = ?", id);
    return row ? conversationFrom(row) : null;
  };

  return {
    db, get, all, together, conversation,

    /** One message, whoever delivers it and however often. */
    keyOf: (event: Pick<InboundEvent, "source" | "accountId" | "type" | "eventId">): string =>
      JSON.stringify([home, event.source, event.accountId, event.type, event.eventId]),

    accounts: (): InboundAccount[] => all("SELECT record FROM inbound_accounts WHERE removed = 0 ORDER BY rowid").map(accountFrom),
    /** Also one removed earlier: its messages stay, and adding it again goes on from there. */
    accountOf(source: string, accountId: string): InboundAccount | null {
      const row = get("SELECT record FROM inbound_accounts WHERE source = ? AND account_id = ?", source, accountId);
      return row ? accountFrom(row) : null;
    },
    saveAccount(account: InboundAccount, removed = false): void {
      run("INSERT INTO inbound_accounts (id, source, account_id, record, removed) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET record = excluded.record, removed = excluded.removed",
        account.id, account.source, account.accountId, JSON.stringify(account), removed ? 1 : 0);
    },

    /** Keeps a message under its conversation; null when it was already here. */
    add(account: string, event: InboundEvent, receivedAt: number): StoredConversation | null {
      const key = this.keyOf(event), of = conversationKey(event);
      return together(() => {
        if (get("SELECT 1 FROM inbound_events WHERE key = ?", key)) return null;
        const name = event.senderName || event.senderId;
        run(`INSERT INTO inbound_conversations (id, account, key, kind, sender_id, sender_name, video_id) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(account, key) DO UPDATE SET sender_name = CASE WHEN ? THEN excluded.sender_name ELSE sender_name END`,
          randomUUID(), account, of, event.type, event.senderId, name, event.type === "comment" ? event.videoId : null, event.senderName ? 1 : 0);
        const found = conversationFrom(get("SELECT * FROM inbound_conversations WHERE account = ? AND key = ?", account, of)!);
        run("INSERT INTO inbound_events (key, conversation, kind, event, text, sent_at, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          key, found.id, event.type, JSON.stringify(event), event.text, event.at, receivedAt);
        return found;
      });
    },
    has: (key: string): boolean => get("SELECT 1 FROM inbound_events WHERE key = ?", key) !== undefined,

    patch(id: string, change: Partial<Record<"state" | "taken_by" | "bot" | "customer_id" | "summary" | "topic" | "sentiment" | "draft", string | null>> & { draft_at?: number | null }): void {
      const columns = Object.keys(change) as (keyof typeof change)[];
      run(`UPDATE inbound_conversations SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`, ...columns.map((column) => change[column]!), id);
    },
    bump: (id: string): void => { run("UPDATE inbound_conversations SET epoch = epoch + 1 WHERE id = ?", id); },
    see: (id: string): number => run("UPDATE inbound_conversations SET seen_seq = (SELECT MAX(seq) FROM inbound_events WHERE conversation = id) WHERE id = ?", id),

    /** The conversations with messages the main bot has yet to see, longest waiting first. A person's
     * own, a settled one and one already being worked on are left out. */
    due(): { conversation: StoredConversation; events: StoredEvent[]; active: StoredBatch | null }[] {
      const rows = all(`SELECT c.*, MIN(e.seq) AS first FROM inbound_conversations c JOIN inbound_events e ON e.conversation = c.id AND e.state = 'waiting'
        WHERE c.state = 'open' AND c.taken_by IS NULL GROUP BY c.id ORDER BY first`);
      return rows.map((row) => ({ conversation: conversationFrom(row), events: this.waiting(String(row.id)), active: this.activeBatch(String(row.id)) }));
    },
    waiting: (id: string): StoredEvent[] => all("SELECT * FROM inbound_events WHERE conversation = ? AND state = 'waiting' ORDER BY seq", id).map(eventFrom),
    /** A person dealt with what still waited. */
    settle: (id: string): number => run("UPDATE inbound_events SET state = 'settled' WHERE conversation = ? AND state = 'waiting'", id),

    batch(runId: string): StoredBatch | null {
      const row = get("SELECT * FROM inbound_batches WHERE run_id = ?", runId);
      return row ? batchFrom(row) : null;
    },
    activeBatch(id: string): StoredBatch | null {
      const row = get("SELECT * FROM inbound_batches WHERE conversation = ? AND state = 'active'", id);
      return row ? batchFrom(row) : null;
    },
    activeBatches: (): StoredBatch[] => all("SELECT * FROM inbound_batches WHERE state = 'active' ORDER BY created_at").map(batchFrom),
    begin(runId: string, of: StoredConversation, bot: string, events: readonly StoredEvent[], at: number): void {
      together(() => {
        run("INSERT OR IGNORE INTO inbound_batches (run_id, conversation, epoch, state, bot, created_at) VALUES (?, ?, ?, 'active', ?, ?)", runId, of.id, of.epoch, bot, at);
        for (const event of events) run("UPDATE inbound_events SET state = 'taken', run_id = ? WHERE seq = ?", runId, event.seq);
      });
    },
    /** The run never began: its messages wait again, under a new attempt. */
    giveBack(runId: string): void {
      together(() => {
        run("UPDATE inbound_events SET state = 'waiting', run_id = NULL, attempt = attempt + 1 WHERE run_id = ?", runId);
        run("DELETE FROM inbound_batches WHERE run_id = ?", runId);
      });
    },
    /** The messages of a run that ended wait for another one; what that run left stays on record. */
    again: (runId: string): number => run("UPDATE inbound_events SET state = 'waiting', run_id = NULL, attempt = attempt + 1 WHERE run_id = ? AND state = 'taken'", runId),
    lastBatch(id: string): (StoredBatch & { error: string }) | null {
      const row = get("SELECT * FROM inbound_batches WHERE conversation = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", id);
      return row ? { ...batchFrom(row), error: String(row.error) } : null;
    },
    decide(runId: string, decision: InboundDecision, at: number): void {
      run("UPDATE inbound_batches SET summary = ?, topic = ?, sentiment = ?, draft = ?, decided_at = ? WHERE run_id = ?",
        decision.summary, decision.topic, decision.sentiment, decision.draft ?? null, at, runId);
    },
    end: (runId: string, state: "done" | "late" | "failed", error = ""): number => run("UPDATE inbound_batches SET state = ?, error = ? WHERE run_id = ? AND state = 'active'", state, error, runId),

    /** How many of its hand-offs have not come back. */
    out: (runId: string, count: number): number => run("UPDATE inbound_batches SET out = ? WHERE run_id = ? AND out <> ?", count, runId, count),

    /** One line of a conversation's history; `same` keeps a repeat of it out. */
    step(id: string, step: Omit<InboundStep, "id">, same: string = randomUUID()): boolean {
      return run("INSERT INTO inbound_steps (conversation, same, step) VALUES (?, ?, ?) ON CONFLICT(same) DO NOTHING", id, same, JSON.stringify(step)) === 1;
    },
    steps: (id: string): InboundStep[] =>
      all("SELECT seq, step FROM inbound_steps WHERE conversation = ? ORDER BY seq", id).map((row) => ({ ...(JSON.parse(String(row.step)) as Omit<InboundStep, "id">), id: String(row.seq) })),
    note(id: string, text: string, by: string, at: number): InboundNote {
      const note: InboundNote = { id: randomUUID(), text, by, at };
      run("INSERT INTO inbound_notes (id, conversation, text, by, at) VALUES (?, ?, ?, ?, ?)", note.id, id, text, by, at);
      return note;
    },
    notes: (id: string): InboundNote[] =>
      all("SELECT * FROM inbound_notes WHERE conversation = ? ORDER BY at, rowid", id).map((row) => ({ id: String(row.id), text: String(row.text), by: String(row.by), at: Number(row.at) })),

    events: (id: string): StoredEvent[] => all("SELECT * FROM inbound_events WHERE conversation = ? ORDER BY sent_at, seq", id).map(eventFrom),
    /** Messages of linked conversations their customer's history does not hold yet. */
    outsideCrm: (): { customerId: string; conversation: string; event: StoredEvent }[] =>
      all(`SELECT e.*, c.customer_id FROM inbound_events e JOIN inbound_conversations c ON c.id = e.conversation
        WHERE c.customer_id IS NOT NULL AND e.in_crm IS NOT c.customer_id ORDER BY e.seq`).map((row) => ({ customerId: String(row.customer_id), conversation: String(row.conversation), event: eventFrom(row) })),
    inCrm: (seqs: readonly number[], customerId: string | null): void => { for (const seq of seqs) run("UPDATE inbound_events SET in_crm = ? WHERE seq = ?", customerId, seq); },

    /** What a source needs to pick up where it stopped. */
    sourceState<T>(account: string, name: string): T | undefined {
      const row = get("SELECT value FROM inbound_source_state WHERE account = ? AND name = ?", account, name);
      return row ? JSON.parse(String(row.value)) as T : undefined;
    },
    saveSourceState(account: string, name: string, value: unknown): void {
      run("INSERT INTO inbound_source_state (account, name, value) VALUES (?, ?, ?) ON CONFLICT(account, name) DO UPDATE SET value = excluded.value", account, name, JSON.stringify(value));
    },
    close: (): void => db.close(),
  };
}
