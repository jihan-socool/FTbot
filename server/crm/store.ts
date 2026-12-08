// The customer list lives in its own SQLite file, crm.db, beside messages.db. Every query binds its values.
import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { CRM_LIMITS, type CrmAuthor, type CrmCustomer, type CrmCustomerDetail, type CrmList, type CrmNote, type CrmPayment, type CrmStatus } from "../../shared/crm.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS crm_counter (
  one INTEGER PRIMARY KEY CHECK(one = 1),
  value INTEGER NOT NULL CHECK(value >= 0)
);
INSERT OR IGNORE INTO crm_counter (one, value) VALUES (1, 0);
CREATE TABLE IF NOT EXISTS crm_customers (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('lead', 'customer', 'former')),
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS crm_customers_updated ON crm_customers(updated_at DESC);
CREATE TABLE IF NOT EXISTS crm_tags (
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  tag TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (customer_id, tag)
);
CREATE INDEX IF NOT EXISTS crm_tags_tag ON crm_tags(tag);
CREATE TABLE IF NOT EXISTS crm_notes (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  by TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS crm_notes_customer ON crm_notes(customer_id, at);
CREATE TABLE IF NOT EXISTS crm_payments (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount >= 0),
  currency TEXT NOT NULL,
  due_on TEXT,
  paid_at INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS crm_payments_customer ON crm_payments(customer_id, created_at);
`;

export interface CrmFields {
  name: string;
  status: CrmStatus;
  email: string;
  phone: string;
  country: string;
  channel: string;
  notes: string;
}

export interface CrmQuery {
  query?: string;
  status?: CrmStatus;
  tag?: string;
  limit?: number;
}

export interface NewPayment {
  label: string;
  amount: number;
  currency: string;
  dueOn: string | null;
  paidAt: number | null;
}

type Row = Record<string, unknown>;
const FIELD_COLUMNS = ["name", "status", "email", "phone", "country", "channel", "notes"] as const;

const author = (json: unknown): CrmAuthor => {
  try {
    const parsed = JSON.parse(String(json)) as Partial<CrmAuthor>;
    return { kind: parsed.kind === "bot" ? "bot" : "person", name: typeof parsed.name === "string" ? parsed.name : "" };
  } catch {
    return { kind: "person", name: "" };
  }
};

const likeText = (text: string) => `%${text.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export function cleanTags(tags: readonly string[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of tags) {
    const tag = raw.replace(/\s+/g, " ").trim().slice(0, CRM_LIMITS.tag);
    if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
  }
  return [...seen.values()].slice(0, CRM_LIMITS.tags);
}

export type CrmStore = ReturnType<typeof openCrmStore>;

export function openCrmStore(dataDir: string, now: () => number = Date.now) {
  const file = dataDir === ":memory:" ? ":memory:" : join(dataDir, "crm.db");
  if (file !== ":memory:") {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    closeSync(openSync(file, "a", 0o600));
    chmodSync(file, 0o600);
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.function("crm_fold", { deterministic: true }, (value) => String(value ?? "").toLowerCase());
  db.exec(SCHEMA);

  const transaction = <T>(work: () => T): T => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const out = work();
      db.exec("COMMIT");
      return out;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  const tagsOf = (id: string): string[] =>
    (db.prepare("SELECT tag FROM crm_tags WHERE customer_id = ? ORDER BY rowid").all(id) as Row[]).map((row) => String(row.tag));

  const customerFrom = (row: Row): CrmCustomer => ({
    id: String(row.id),
    number: Number(row.number),
    name: String(row.name),
    status: row.status as CrmStatus,
    email: String(row.email),
    phone: String(row.phone),
    country: String(row.country),
    channel: String(row.channel),
    notes: String(row.notes),
    tags: tagsOf(String(row.id)),
    openPayments: Number(row.open_payments ?? 0),
    createdBy: author(row.created_by),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  });

  const paymentFrom = (row: Row): CrmPayment => ({
    id: String(row.id),
    customerId: String(row.customer_id),
    label: String(row.label),
    amount: Number(row.amount),
    currency: String(row.currency),
    dueOn: row.due_on === null ? null : String(row.due_on),
    paidAt: row.paid_at === null ? null : Number(row.paid_at),
    createdBy: author(row.created_by),
    createdAt: Number(row.created_at),
  });

  const SELECT_CUSTOMER = `SELECT c.*, (SELECT COUNT(*) FROM crm_payments p WHERE p.customer_id = c.id AND p.paid_at IS NULL) AS open_payments
    FROM crm_customers c`;

  const customer = (id: string): CrmCustomer | null => {
    const row = db.prepare(`${SELECT_CUSTOMER} WHERE c.id = ?`).get(id) as Row | undefined;
    return row ? customerFrom(row) : null;
  };

  const writeTags = (id: string, tags: readonly string[]) => {
    db.prepare("DELETE FROM crm_tags WHERE customer_id = ?").run(id);
    const insert = db.prepare("INSERT OR IGNORE INTO crm_tags (customer_id, tag) VALUES (?, ?)");
    for (const tag of cleanTags(tags)) insert.run(id, tag);
  };

  const touch = (id: string) => db.prepare("UPDATE crm_customers SET updated_at = ? WHERE id = ?").run(now(), id);

  return {
    list(query: CrmQuery = {}): CrmList {
      const where: string[] = [];
      const values: (string | number)[] = [];
      const text = query.query?.trim();
      if (text) {
        const number = /^#?(\d{1,9})$/.exec(text);
        where.push(`(${["name", "email", "phone", "country", "channel", "notes"].map((column) => `crm_fold(c.${column}) LIKE ? ESCAPE '\\'`).join(" OR ")}
          OR EXISTS (SELECT 1 FROM crm_tags t WHERE t.customer_id = c.id AND crm_fold(t.tag) LIKE ? ESCAPE '\\')${number ? " OR c.number = ?" : ""})`);
        values.push(...Array(7).fill(likeText(text)));
        if (number) values.push(Number(number[1]));
      }
      if (query.status) {
        where.push("c.status = ?");
        values.push(query.status);
      }
      if (query.tag) {
        where.push("EXISTS (SELECT 1 FROM crm_tags t WHERE t.customer_id = c.id AND t.tag = ?)");
        values.push(query.tag);
      }
      const limit = Math.max(1, Math.min(query.limit ?? CRM_LIMITS.page, CRM_LIMITS.page));
      const rows = db.prepare(`${SELECT_CUSTOMER}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY c.updated_at DESC, c.number DESC LIMIT ?`)
        .all(...values, limit + 1) as Row[];
      const tags = (db.prepare("SELECT tag FROM crm_tags GROUP BY tag ORDER BY COUNT(*) DESC, tag LIMIT 200").all() as Row[]).map((row) => String(row.tag));
      return { customers: rows.slice(0, limit).map(customerFrom), tags, more: rows.length > limit };
    },

    customer,

    detail(id: string): CrmCustomerDetail | null {
      const found = customer(id);
      if (!found) return null;
      const payments = (db.prepare("SELECT * FROM crm_payments WHERE customer_id = ? ORDER BY created_at DESC").all(id) as Row[]).map(paymentFrom);
      const notes = (db.prepare("SELECT * FROM crm_notes WHERE customer_id = ? ORDER BY at DESC LIMIT 200").all(id) as Row[]).map((row): CrmNote => ({
        id: String(row.id), customerId: id, text: String(row.text), by: author(row.by), at: Number(row.at),
      }));
      return { customer: found, payments, notes };
    },

    create(fields: CrmFields, tags: readonly string[], by: CrmAuthor): CrmCustomer {
      const id = randomUUID();
      transaction(() => {
        db.prepare("UPDATE crm_counter SET value = value + 1 WHERE one = 1").run();
        const { value } = db.prepare("SELECT value FROM crm_counter WHERE one = 1").get() as { value: number };
        const at = now();
        db.prepare(`INSERT INTO crm_customers (id, number, ${FIELD_COLUMNS.join(", ")}, created_by, created_at, updated_at)
          VALUES (?, ?, ${FIELD_COLUMNS.map(() => "?").join(", ")}, ?, ?, ?)`)
          .run(id, value, ...FIELD_COLUMNS.map((column) => fields[column]), JSON.stringify(by), at, at);
        writeTags(id, tags);
      });
      return customer(id)!;
    },

    update(id: string, patch: Partial<CrmFields>, tags?: readonly string[]): CrmCustomer | null {
      if (!customer(id)) return null;
      transaction(() => {
        const columns = FIELD_COLUMNS.filter((column) => patch[column] !== undefined);
        if (columns.length) {
          db.prepare(`UPDATE crm_customers SET ${columns.map((column) => `${column} = ?`).join(", ")} WHERE id = ?`)
            .run(...columns.map((column) => patch[column]!), id);
        }
        if (tags) writeTags(id, tags);
        touch(id);
      });
      return customer(id);
    },

    remove(id: string): boolean {
      return Number(db.prepare("DELETE FROM crm_customers WHERE id = ?").run(id).changes) > 0;
    },

    addNote(customerId: string, text: string, by: CrmAuthor): CrmNote | null {
      if (!customer(customerId)) return null;
      const note: CrmNote = { id: randomUUID(), customerId, text, by, at: now() };
      transaction(() => {
        db.prepare("INSERT INTO crm_notes (id, customer_id, text, by, at) VALUES (?, ?, ?, ?, ?)").run(note.id, customerId, text, JSON.stringify(by), note.at);
        touch(customerId);
      });
      return note;
    },

    addPayment(customerId: string, input: NewPayment, by: CrmAuthor): CrmPayment | null {
      if (!customer(customerId)) return null;
      const id = randomUUID();
      transaction(() => {
        db.prepare("INSERT INTO crm_payments (id, customer_id, label, amount, currency, due_on, paid_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(id, customerId, input.label, input.amount, input.currency.toUpperCase(), input.dueOn, input.paidAt, JSON.stringify(by), now());
        touch(customerId);
      });
      return paymentFrom(db.prepare("SELECT * FROM crm_payments WHERE id = ?").get(id) as Row);
    },

    setPaid(paymentId: string, paid: boolean): CrmPayment | null {
      const row = db.prepare("SELECT * FROM crm_payments WHERE id = ?").get(paymentId) as Row | undefined;
      if (!row) return null;
      transaction(() => {
        db.prepare("UPDATE crm_payments SET paid_at = ? WHERE id = ?").run(paid ? (row.paid_at ?? now()) as number : null, paymentId);
        touch(String(row.customer_id));
      });
      return paymentFrom(db.prepare("SELECT * FROM crm_payments WHERE id = ?").get(paymentId) as Row);
    },

    removePayment(paymentId: string): boolean {
      const row = db.prepare("SELECT customer_id FROM crm_payments WHERE id = ?").get(paymentId) as Row | undefined;
      if (!row) return false;
      transaction(() => {
        db.prepare("DELETE FROM crm_payments WHERE id = ?").run(paymentId);
        touch(String(row.customer_id));
      });
      return true;
    },

    close(): void {
      db.close();
    },
  };
}

/** Opens crm.db on first use, so a server whose person never opens the customer list makes no file. */
export function lazyCrmStore(dataDir: string): () => CrmStore {
  let store: CrmStore | null = null;
  return () => (store ??= openCrmStore(dataDir));
}
