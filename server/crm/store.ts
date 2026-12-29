// The customer list lives in its own SQLite file, crm.db, beside messages.db. Every query binds its values.
import { randomUUID } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { CRM_LIMITS, type CrmAuthor, type CrmCustomer, type CrmCustomerDetail, type CrmList, type CrmNote, type CrmPayment, type CrmStage, type CrmStatus } from "../../shared/crm.ts";
import { MESSAGES_SCHEMA, openCrmMessages, type NewMessage } from "./messages.ts";
import { openCrmReports, REPORTS_SCHEMA } from "./reports.ts";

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

const ADDED_COLUMNS = {
  crm_customers: { stage: "TEXT", last_contact_at: "INTEGER" },
  crm_reports: { stage_before_order: "TEXT" },
} as const;

export interface CrmFields {
  name: string;
  status: CrmStatus;
  stage?: CrmStage | null;
  lastContactAt?: number | null;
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
  after?: CrmPosition;
}

/** A customer's place in the list, newest change first. */
export interface CrmPosition {
  updatedAt: number;
  number: number;
}

export function parseCrmCursor(cursor: string): CrmPosition | null {
  const match = /^(\d{1,15})\.(\d{1,15})$/.exec(cursor);
  return match ? { updatedAt: Number(match[1]), number: Number(match[2]) } : null;
}

export interface NewPayment {
  label: string;
  amount: number;
  currency: string;
  dueOn: string | null;
  paidAt: number | null;
}

type Row = Record<string, unknown>;
const FIELD_COLUMNS = {
  name: "name", status: "status", stage: "stage", email: "email", phone: "phone", country: "country", channel: "channel", notes: "notes",
  lastContactAt: "last_contact_at",
} as const satisfies Record<keyof Required<CrmFields>, string>;
const FIELDS = Object.keys(FIELD_COLUMNS) as (keyof CrmFields)[];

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

export function openCrmStore(dataDir: string, now: () => number = Date.now, changed: () => void = () => {}) {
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
  db.exec(REPORTS_SCHEMA);
  db.exec(MESSAGES_SCHEMA);
  for (const [table, columns] of Object.entries(ADDED_COLUMNS)) {
    const present = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map((column) => String(column.name)));
    for (const [column, type] of Object.entries(columns)) if (!present.has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }

  const change = <T>(work: () => T): T => {
    let out: T;
    db.exec("BEGIN IMMEDIATE");
    try {
      out = work();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    changed();
    return out;
  };

  const tagsOf = (id: string): string[] =>
    (db.prepare("SELECT tag FROM crm_tags WHERE customer_id = ? ORDER BY rowid").all(id) as Row[]).map((row) => String(row.tag));

  const customerFrom = (row: Row): CrmCustomer => ({
    id: String(row.id),
    number: Number(row.number),
    name: String(row.name),
    status: row.status as CrmStatus,
    stage: row.stage as CrmStage | null,
    email: String(row.email),
    phone: String(row.phone),
    country: String(row.country),
    channel: String(row.channel),
    notes: String(row.notes),
    tags: tagsOf(String(row.id)),
    openPayments: Number(row.open_payments ?? 0),
    lastContactAt: row.last_contact_at === null ? null : Number(row.last_contact_at),
    latestNote: row.note_text === null ? null : { text: String(row.note_text), by: author(row.note_by), at: Number(row.note_at) },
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

  const SELECT_CUSTOMER = `SELECT c.*, (SELECT COUNT(*) FROM crm_payments p WHERE p.customer_id = c.id AND p.paid_at IS NULL) AS open_payments,
    n.text AS note_text, n.by AS note_by, n.at AS note_at
    FROM crm_customers c LEFT JOIN crm_notes n ON n.id = (SELECT id FROM crm_notes WHERE customer_id = c.id ORDER BY at DESC, rowid DESC LIMIT 1)`;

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

  const insert = (fields: CrmFields, tags: readonly string[], by: CrmAuthor): string => {
    const id = randomUUID();
    db.prepare("UPDATE crm_counter SET value = value + 1 WHERE one = 1").run();
    const { value } = db.prepare("SELECT value FROM crm_counter WHERE one = 1").get() as { value: number };
    const at = now();
    db.prepare(`INSERT INTO crm_customers (id, number, ${FIELDS.map((field) => FIELD_COLUMNS[field]).join(", ")}, created_by, created_at, updated_at)
      VALUES (?, ?, ${FIELDS.map(() => "?").join(", ")}, ?, ?, ?)`)
      .run(id, value, ...FIELDS.map((field) => fields[field] ?? null), JSON.stringify(by), at, at);
    writeTags(id, tags);
    return id;
  };
  const reports = openCrmReports(db, now, change);
  const messages = openCrmMessages(db, now, change, author);

  return {
    reports,
    messages,

    /** `create` inside a transaction the caller already holds. */
    insert,

    /** The customers who are this person: the same email or phone, else the same name in the same place. */
    matching(person: { name: string; email: string; phone: string; channel: string }): CrmCustomer[] {
      const digits = (phone: string) => phone.replace(/\D/g, "");
      const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
      const all = (db.prepare(`${SELECT_CUSTOMER} WHERE crm_fold(c.name) = ? OR (c.email <> '' AND crm_fold(c.email) = ?) OR c.phone <> ''`)
        .all(person.name.trim().toLowerCase(), person.email.trim().toLowerCase()) as Row[]).map(customerFrom);
      const reached = all.filter((one) => (person.email && same(one.email, person.email)) || (digits(person.phone).length >= 7 && digits(one.phone) === digits(person.phone)));
      if (reached.length) return reached;
      const within = (a: string, b: string) => a.toLowerCase().includes(b.trim().toLowerCase());
      return all.filter((one) => same(one.name, person.name) && !(one.email && person.email) && !(digits(one.phone) && digits(person.phone)) &&
        (within(one.channel, person.channel) || within(person.channel, one.channel)));
    },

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
      if (query.after) {
        where.push("(c.updated_at < ? OR (c.updated_at = ? AND c.number < ?))");
        values.push(query.after.updatedAt, query.after.updatedAt, query.after.number);
      }
      const limit = Math.max(1, Math.min(query.limit ?? CRM_LIMITS.page, CRM_LIMITS.page));
      const rows = db.prepare(`${SELECT_CUSTOMER}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY c.updated_at DESC, c.number DESC LIMIT ?`)
        .all(...values, limit + 1) as Row[];
      const tags = (db.prepare("SELECT tag FROM crm_tags GROUP BY tag ORDER BY COUNT(*) DESC, tag LIMIT 200").all() as Row[]).map((row) => String(row.tag));
      const customers = rows.slice(0, limit).map(customerFrom);
      const more = rows.length > limit;
      const last = customers.at(-1);
      return { customers, tags, more, nextCursor: more && last ? `${last.updatedAt}.${last.number}` : null };
    },

    customer,

    detail(id: string): CrmCustomerDetail | null {
      const found = customer(id);
      if (!found) return null;
      const payments = (db.prepare("SELECT * FROM crm_payments WHERE customer_id = ? ORDER BY created_at DESC").all(id) as Row[]).map(paymentFrom);
      const notes = (db.prepare("SELECT * FROM crm_notes WHERE customer_id = ? ORDER BY at DESC LIMIT 200").all(id) as Row[]).map((row): CrmNote => ({
        id: String(row.id), customerId: id, text: String(row.text), by: author(row.by), at: Number(row.at),
      }));
      return { customer: found, chat: messages.page(id), payments, notes, reports: reports.ofCustomer(id) };
    },

    create(fields: CrmFields, tags: readonly string[], by: CrmAuthor): CrmCustomer {
      return customer(change(() => insert(fields, tags, by)))!;
    },

    /** The customer who already holds one of these messages, else a new lead who does: asked twice, it is one customer. */
    fromMessages(lead: { name: string; channel: string }, chat: readonly NewMessage[], by: CrmAuthor): CrmCustomer {
      return customer(change(() => {
        const id = messages.holder(chat) ?? insert({ name: lead.name.slice(0, CRM_LIMITS.name), status: "lead", email: "", phone: "", country: "", channel: lead.channel.slice(0, CRM_LIMITS.field), notes: "" }, [], by);
        messages.write(id, chat, by);
        return id;
      }))!;
    },

    update(id: string, patch: Partial<CrmFields>, tags?: readonly string[]): CrmCustomer | null {
      if (!customer(id)) return null;
      change(() => {
        const fields = FIELDS.filter((field) => patch[field] !== undefined);
        if (fields.length) {
          db.prepare(`UPDATE crm_customers SET ${fields.map((field) => `${FIELD_COLUMNS[field]} = ?`).join(", ")} WHERE id = ?`)
            .run(...fields.map((field) => patch[field]!), id);
        }
        if (tags) writeTags(id, tags);
        touch(id);
      });
      return customer(id);
    },

    remove(id: string): boolean {
      if (!customer(id)) return false;
      change(() => db.prepare("DELETE FROM crm_customers WHERE id = ?").run(id));
      return true;
    },

    addNote(customerId: string, text: string, by: CrmAuthor): CrmNote | null {
      if (!customer(customerId)) return null;
      const note: CrmNote = { id: randomUUID(), customerId, text, by, at: now() };
      change(() => {
        db.prepare("INSERT INTO crm_notes (id, customer_id, text, by, at) VALUES (?, ?, ?, ?, ?)").run(note.id, customerId, text, JSON.stringify(by), note.at);
        touch(customerId);
      });
      return note;
    },

    addPayment(customerId: string, input: NewPayment, by: CrmAuthor): CrmPayment | null {
      if (!customer(customerId)) return null;
      const id = randomUUID();
      change(() => {
        db.prepare("INSERT INTO crm_payments (id, customer_id, label, amount, currency, due_on, paid_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(id, customerId, input.label, input.amount, input.currency.toUpperCase(), input.dueOn, input.paidAt, JSON.stringify(by), now());
        touch(customerId);
      });
      return paymentFrom(db.prepare("SELECT * FROM crm_payments WHERE id = ?").get(id) as Row);
    },

    setPaid(paymentId: string, paid: boolean): CrmPayment | null {
      const row = db.prepare("SELECT * FROM crm_payments WHERE id = ?").get(paymentId) as Row | undefined;
      if (!row) return null;
      change(() => {
        db.prepare("UPDATE crm_payments SET paid_at = ? WHERE id = ?").run(paid ? (row.paid_at ?? now()) as number : null, paymentId);
        touch(String(row.customer_id));
      });
      return paymentFrom(db.prepare("SELECT * FROM crm_payments WHERE id = ?").get(paymentId) as Row);
    },

    removePayment(paymentId: string): boolean {
      const row = db.prepare("SELECT customer_id FROM crm_payments WHERE id = ?").get(paymentId) as Row | undefined;
      if (!row) return false;
      change(() => {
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
export function lazyCrmStore(dataDir: string, changed?: () => void): () => CrmStore {
  let store: CrmStore | null = null;
  return () => (store ??= openCrmStore(dataDir, Date.now, changed));
}
