import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { CRM_LIMITS, type CrmAuthor, type CrmMessage, type CrmMessagePage } from "../../shared/crm.ts";

export const MESSAGES_SCHEMA = `
CREATE TABLE IF NOT EXISTS crm_messages (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK(side IN ('customer', 'us')),
  text TEXT NOT NULL,
  at INTEGER NOT NULL,
  app TEXT NOT NULL DEFAULT '',
  same TEXT NOT NULL,
  by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (customer_id, same)
);
CREATE INDEX IF NOT EXISTS crm_messages_customer ON crm_messages(customer_id, at);
CREATE INDEX IF NOT EXISTS crm_messages_same ON crm_messages(same);
`;

const MINUTE_MS = 60_000;

export interface NewMessage {
  from: CrmMessage["from"];
  text: string;
  at: number;
  app: string;
  ref?: string;
}

export interface MessagePosition {
  at: number;
  row: number;
}

export function parseMessageCursor(cursor: string): MessagePosition | null {
  const match = /^(\d{1,15})\.(\d{1,15})$/.exec(cursor);
  return match ? { at: Number(match[1]), row: Number(match[2]) } : null;
}

// Messaging apps that show no message ids often show a time without its seconds.
function sameness({ from, text, at, app, ref }: NewMessage): string {
  return ref ? JSON.stringify([app.toLowerCase(), ref]) : JSON.stringify([app.toLowerCase(), from, Math.floor(at / MINUTE_MS), text]);
}

type Row = Record<string, unknown>;

export function openCrmMessages(db: DatabaseSync, now: () => number, change: <T>(work: () => T) => T, author: (json: unknown) => CrmAuthor) {
  /** `add` inside a transaction the caller already holds. */
  const write = (customerId: string, messages: readonly NewMessage[], by: CrmAuthor): number => {
    const insert = db.prepare("INSERT OR IGNORE INTO crm_messages (id, customer_id, side, text, at, app, same, by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const reword = db.prepare("UPDATE crm_messages SET text = ? WHERE customer_id = ? AND same = ? AND text <> ?");
    let added = 0;
    for (const message of messages) {
      const same = sameness(message);
      const { changes } = insert.run(randomUUID(), customerId, message.from, message.text, message.at, message.app, same, JSON.stringify(by), now());
      if (Number(changes)) added += 1;
      else reword.run(message.text, customerId, same, message.text);
    }
    const last = Math.max(...messages.map((message) => message.at));
    db.prepare("UPDATE crm_customers SET last_contact_at = MAX(COALESCE(last_contact_at, 0), ?) WHERE id = ?").run(last, customerId);
    if (added) db.prepare("UPDATE crm_customers SET updated_at = ? WHERE id = ?").run(now(), customerId);
    return added;
  };

  return {
    write,
    add: (customerId: string, messages: readonly NewMessage[], by: CrmAuthor): number => (messages.length ? change(() => write(customerId, messages, by)) : 0),

    /** The customer who already holds one of these messages. */
    holder(messages: readonly NewMessage[]): string | null {
      const find = db.prepare("SELECT customer_id FROM crm_messages WHERE same = ? LIMIT 1");
      for (const message of messages) {
        const row = find.get(sameness(message)) as Row | undefined;
        if (row) return String(row.customer_id);
      }
      return null;
    },
    /** Takes these messages out of this customer's history again. */
    forget(customerId: string, messages: readonly NewMessage[]): void {
      change(() => {
        const remove = db.prepare("DELETE FROM crm_messages WHERE customer_id = ? AND same = ?");
        for (const message of messages) remove.run(customerId, sameness(message));
        // Set by one of these, the last contact goes with them; set by a report or a person, it stays.
        const last = Math.max(...messages.map((message) => message.at));
        db.prepare("UPDATE crm_customers SET last_contact_at = (SELECT MAX(at) FROM crm_messages WHERE customer_id = ?) WHERE id = ? AND last_contact_at = ?").run(customerId, customerId, last);
        db.prepare("UPDATE crm_customers SET updated_at = ? WHERE id = ?").run(now(), customerId);
      });
    },

    page(customerId: string, before?: MessagePosition): CrmMessagePage {
      const rows = db.prepare(`SELECT rowid AS place, * FROM crm_messages WHERE customer_id = ?${before ? " AND (at < ? OR (at = ? AND rowid < ?))" : ""}
        ORDER BY at DESC, rowid DESC LIMIT ?`)
        .all(customerId, ...(before ? [before.at, before.at, before.row] : []), CRM_LIMITS.messagePage + 1) as Row[];
      const shown = rows.slice(0, CRM_LIMITS.messagePage);
      const { total } = db.prepare("SELECT COUNT(*) AS total FROM crm_messages WHERE customer_id = ?").get(customerId) as Row;
      const oldest = shown.at(-1);
      return {
        messages: shown.reverse().map((row): CrmMessage => ({
          id: String(row.id), from: row.side as CrmMessage["from"], text: String(row.text), at: Number(row.at), app: String(row.app), by: author(row.by),
        })),
        total: Number(total),
        olderCursor: rows.length > shown.length && oldest ? `${oldest.at}.${oldest.place}` : null,
      };
    },
  };
}
