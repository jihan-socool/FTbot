// A restored copy of inbound.db starts nothing by itself: the server it came from may still run, and the messages may be
// long dealt with. Accounts come back paused, and what was unfinished reads as failed, which a person can try again.
import { DatabaseSync } from "node:sqlite";

import type { InboundAccount } from "../../shared/inbound-events.ts";

const WHY = "Not resumed after workspace restore.";

export function settleRestoredInbound(file: string, now = Date.now()): void {
  const db = new DatabaseSync(file);
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'inbound_events'").get()) return;
    db.exec("BEGIN");
    const save = db.prepare("UPDATE inbound_accounts SET record = ? WHERE id = ?");
    for (const row of db.prepare("SELECT id, record FROM inbound_accounts").all()) {
      const account = JSON.parse(String(row.record)) as InboundAccount;
      if (account.state === "running") save.run(JSON.stringify({ ...account, state: "paused", updatedAt: now }), row.id!);
    }
    // One failed run per conversation, holding all of its unfinished messages: that is what trying again picks up.
    const failed = db.prepare("INSERT INTO inbound_batches (run_id, conversation, epoch, state, bot, error, created_at) VALUES (?, ?, ?, 'failed', '', ?, ?)");
    const take = db.prepare(`UPDATE inbound_events SET state = 'taken', run_id = ? WHERE conversation = ?
      AND (state = 'waiting' OR run_id IN (SELECT run_id FROM inbound_batches WHERE state = 'active'))`);
    for (const row of db.prepare(`SELECT id, epoch FROM inbound_conversations c WHERE state = 'open' AND taken_by IS NULL AND (
      EXISTS (SELECT 1 FROM inbound_events e WHERE e.conversation = c.id AND e.state = 'waiting') OR EXISTS (SELECT 1 FROM inbound_batches b WHERE b.conversation = c.id AND b.state = 'active'))`).all()) {
      const run = `restored:${String(row.id)}:${now}`;
      failed.run(run, row.id!, row.epoch!, WHY, now);
      take.run(run, row.id!);
    }
    db.prepare("UPDATE inbound_batches SET state = 'late', error = ? WHERE state = 'active'").run(WHY);
    db.exec("COMMIT");
    db.exec("PRAGMA journal_mode = DELETE");
  } finally { db.close(); }
}
