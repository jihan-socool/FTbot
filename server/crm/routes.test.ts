import { mkdtempSync, rmSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

import type { CrmReport } from "../../shared/crm-reports.ts";
import type { RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext } from "../routes/table.ts";
import { submitCrmReport } from "./report-routes.ts";
import { createCrmRoutes, createCrmToolRoutes } from "./routes.ts";
import { lazyCrmStore, openCrmStore, type CrmStore } from "./store.ts";

const dirs: string[] = [];
const opened: CrmStore[] = [];
// Close every database first: Windows won't remove a folder with an open SQLite file in it.
afterEach(() => {
  for (const store of opened.splice(0)) store.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function freshDir() {
  const dir = mkdtempSync(join(tmpdir(), "ftbot-crm-"));
  dirs.push(dir);
  return dir;
}

const owner = { kind: "session", session: { id: "s1", email: "owner@shop.test" }, via: "cookie", scopes: ["admin", "client"] } as unknown as RequestAuth;

/** lazyCrmStore, remembering the store once it opens so afterEach can close it. */
function lazyStore(dir: string): () => CrmStore {
  const get = lazyCrmStore(dir);
  let store: CrmStore | null = null;
  return () => {
    if (!store) opened.push(store = get());
    return store;
  };
}

function call(route: ReturnType<typeof createCrmRoutes>, method: string, path: string, body?: unknown, auth: RequestAuth = owner) {
  let status = 0;
  let out: any;
  const url = new URL(`http://127.0.0.1${path}`);
  const ctx = {
    req: {} as IncomingMessage,
    res: {} as ServerResponse,
    url,
    path: url.pathname,
    method,
    auth,
    json: (_res: unknown, code: number, value: unknown) => { status = code; out = value; },
    readBody: async () => body,
  } as unknown as RouteContext;
  return route(ctx).then((result) => ({ status, body: out, passed: result === PASS }));
}

describe("CRM routes", () => {
  it("gives a paired phone a customer's record without their conversation", async () => {
    const crm = lazyStore(freshDir());
    const route = createCrmRoutes({ crm, personName: () => "" });
    const customer = crm().create({ name: "Emily", status: "lead", email: "", phone: "", country: "", channel: "", notes: "" }, [], { kind: "bot", name: "Sales" });
    crm().messages.add(customer.id, [{ from: "customer", text: "A private word", at: 1_000, app: "WhatsApp" }], { kind: "bot", name: "Sales" });
    const path = `/api/crm/customers/${customer.id}`;
    expect(JSON.stringify((await call(route, "GET", path)).body)).toContain("A private word");
    const phone = await call(route, "GET", path, undefined, { kind: "loopback", scopes: ["admin", "client"], companionDevice: "phone-1" });
    expect(phone.body).toMatchObject({ customer: { name: "Emily" }, payments: [], notes: [], reports: [] });
    expect(phone.body).not.toHaveProperty("chat");
  });

  it("adds, finds, tags, notes and bills a customer; the file is private to its owner", async () => {
    const dir = freshDir();
    const crm = lazyStore(dir);
    const route = createCrmRoutes({ crm, personName: () => "owner@shop.test", now: () => Date.UTC(2026, 0, 2) });
    const made = await call(route, "POST", "/api/crm/customers", { name: "Ana Lima", country: "BR", channel: "TikTok @ana", tags: ["vip", "VIP", " wholesale "] });
    expect(made.status).toBe(201);
    const id = made.body.customer.id;
    expect(made.body.customer.tags).toEqual(["vip", "wholesale"]);
    if (process.platform !== "win32") expect(statSync(join(dir, "crm.db")).mode & 0o777).toBe(0o600);

    expect((await call(route, "POST", `/api/crm/customers/${id}/notes`, { text: "Asked for samples" })).status).toBe(201);
    const bill = await call(route, "POST", `/api/crm/customers/${id}/payments`, { label: "Sample order", amount: "99.5", currency: "usd", dueOn: "2026-01-10" });
    expect(bill.status).toBe(201);
    expect(bill.body.payment).toMatchObject({ amount: 9950, currency: "USD", paidAt: null });
    expect((await call(route, "PATCH", `/api/crm/payments/${bill.body.payment.id}`, { paid: true })).body.payment.paidAt).toBeGreaterThan(0);

    const found = await call(route, "GET", "/api/crm/customers?q=tiktok&tag=vip");
    expect(found.body.customers.map((c: { id: string }) => c.id)).toEqual([id]);
    const detail = await call(route, "GET", `/api/crm/customers/${id}`);
    expect(detail.body.notes[0]).toMatchObject({ text: "Asked for samples", by: { kind: "person", name: "owner@shop.test" } });

    expect((await call(route, "DELETE", `/api/crm/customers/${id}`)).status).toBe(200);
    expect((await call(route, "GET", `/api/crm/customers/${id}`)).status).toBe(404);
  });

  it("records the next step and the last contact, which editing the record never moves", async () => {
    const route = createCrmRoutes({ crm: lazyStore(freshDir()), personName: () => "" });
    const { customer } = (await call(route, "POST", "/api/crm/customers", { name: "Sato" })).body;
    expect(customer).toMatchObject({ stage: null, lastContactAt: null, latestNote: null });
    const at = Date.UTC(2026, 0, 2, 9, 30);
    const path = `/api/crm/customers/${customer.id}`;
    expect((await call(route, "PATCH", path, { stage: "to-quote", lastContactAt: at })).body.customer).toMatchObject({ stage: "to-quote", lastContactAt: at });
    expect((await call(route, "PATCH", path, { tags: ["japan"] })).body.customer).toMatchObject({ stage: "to-quote", lastContactAt: at });
    expect((await call(route, "PATCH", path, { stage: null, lastContactAt: null })).body.customer).toMatchObject({ stage: null, lastContactAt: null });
    expect((await call(route, "PATCH", path, { stage: "won" })).status).toBe(400);
    expect((await call(route, "PATCH", path, { lastContactAt: Date.now() + 86_400_000 })).status).toBe(400);
  });

  it("lists the latest note of each customer and pages through all of them once", async () => {
    let at = 1_000;
    const crm = openCrmStore(freshDir(), () => at);
    opened.push(crm);
    const route = createCrmRoutes({ crm: () => crm, personName: () => "" });
    expect((await call(route, "GET", "/api/crm/customers")).body).toMatchObject({ customers: [], nextCursor: null });
    for (const name of ["A", "B", "C", "D", "E"]) {
      if (name !== "C") at += 1_000;
      await call(route, "POST", "/api/crm/customers", { name });
    }
    at += 1_000;
    const [e] = (await call(route, "GET", "/api/crm/customers?limit=1")).body.customers;
    for (const text of ["500 caps?", "Wants samples first"]) await call(route, "POST", `/api/crm/customers/${e.id}/notes`, { text });

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { body: any } = await call(route, "GET", `/api/crm/customers?limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      expect(page.body).toMatchObject({ more: page.body.nextCursor !== null });
      seen.push(...page.body.customers.map((c: { name: string }) => c.name));
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(["E", "D", "C", "B", "A"]);
    expect((await call(route, "GET", "/api/crm/customers?limit=1")).body.customers[0].latestNote).toMatchObject({ text: "Wants samples first", at });
    expect((await call(route, "GET", "/api/crm/customers?cursor=x")).status).toBe(400);
  });

  it("refuses bad input and leaves other routes alone", async () => {
    const route = createCrmRoutes({ crm: lazyStore(freshDir()), personName: () => "" });
    expect((await call(route, "POST", "/api/crm/customers", { name: "" })).status).toBe(400);
    expect((await call(route, "POST", "/api/crm/customers", { name: "A", admin: true })).status).toBe(400);
    expect((await call(route, "POST", "/api/crm/customers", { name: "A", tags: Array(21).fill("t") })).status).toBe(400);
    const { body } = await call(route, "POST", "/api/crm/customers", { name: "A" });
    const pay = (value: object) => call(route, "POST", `/api/crm/customers/${body.customer.id}/payments`, { label: "x", amount: "1", currency: "USD", ...value });
    expect((await pay({ amount: "1.234" })).status).toBe(400);
    expect((await call(route, "PATCH", `/api/crm/customers/${body.customer.id}`, { tags: ["B2B, retail"] })).status).toBe(400);
    expect((await pay({ amount: "1.5", currency: "JPY" })).status).toBe(400);
    expect((await pay({ amount: "120", currency: "jpy" })).body.payment).toMatchObject({ amount: 120, currency: "JPY" });
    expect((await pay({ amount: "1.234", currency: "KWD" })).body.payment).toMatchObject({ amount: 1234, currency: "KWD" });
    expect((await pay({ currency: "US" })).status).toBe(400);
    expect((await pay({ dueOn: "10/01/2026" })).status).toBe(400);
    expect((await call(route, "GET", "/api/bots")).passed).toBe(true);
  });
});

describe("crm_* tool routes", () => {
  it("lets a bot find, read and save customers as itself", async () => {
    const crm = lazyStore(freshDir());
    const tools = (body: unknown, refusal: string | null = null) =>
      createCrmToolRoutes({ crm, bot: { id: "b1", name: "Sales bot" }, threadId: "t1", refusal, readBody: async () => body });
    const saved = await call(tools({ name: "Li Wei", tags: ["lead-tiktok"], note: "DM'd about prices", payment: { label: "Deposit", amount: "20", currency: "EUR", paid: true } }), "POST", "/api/internal/crm/save");
    expect(saved.status).toBe(200);
    expect(saved.body.notes[0].by).toEqual({ kind: "bot", name: "Sales bot" });
    expect(saved.body.payments[0]).toMatchObject({ amount: 2000, currency: "EUR" });
    const id = saved.body.customer.id;
    expect((await call(tools({ query: "li" }), "POST", "/api/internal/crm/find")).body.customers).toHaveLength(1);
    expect((await call(tools({ customerId: id, status: "customer" }), "POST", "/api/internal/crm/save")).body.customer.status).toBe("customer");
    expect((await call(tools({ customerId: "nope" }), "POST", "/api/internal/crm/save")).status).toBe(404);
    expect((await call(tools({}), "POST", "/api/internal/crm/save")).status).toBe(400);
    expect((await call(tools({}, "Not on this server."), "POST", "/api/internal/crm/find")).status).toBe(403);
  });
});

describe("a bot saving a customer", () => {
  it("marks a payment it listed as paid when it arrives, and lists none twice", async () => {
    const crm = lazyStore(freshDir());
    const save = async (body: unknown) => (await call(createCrmToolRoutes({ crm, bot: { id: "b1", name: "Sales bot" }, threadId: "t1", refusal: null, readBody: async () => body }), "POST", "/api/internal/crm/save")).body;
    const deposit = { label: "Deposit", amount: "100", currency: "USD" };
    const { customer } = await save({ name: "Emily", payment: { ...deposit, dueOn: "2026-01-10" } });
    const [listed] = crm().detail(customer.id)!.payments;
    const again = { ...deposit, label: "Deposit received", paid: true };
    const asked = await save({ customerId: customer.id, note: "Paid today", payment: again });
    expect(asked.error).toContain(listed!.id);
    expect(crm().detail(customer.id)).toMatchObject({ payments: [{ paidAt: null }], notes: [] });
    expect((await save({ customerId: customer.id, payment: { ...again, id: listed!.id } })).payments).toEqual([expect.objectContaining({ label: "Deposit", paidAt: expect.any(Number) })]);
    expect((await save({ customerId: customer.id, payment: { ...again, id: "nobody" } })).error).toContain("no payment");
    expect((await save({ customerId: customer.id, payment: { ...deposit, id: listed!.id } })).error).toContain("Send paid");
    for (const other of [{ amount: "300" }, { currency: "EUR" }, { dueOn: "2026-03-01" }])
      expect((await save({ customerId: customer.id, payment: { ...again, ...other, id: listed!.id } })).error, JSON.stringify(other)).toContain("another amount");
    expect(crm().detail(customer.id)!.payments).toEqual([expect.objectContaining({ amount: 10_000, paidAt: expect.any(Number) })]);
    expect((await save({ customerId: customer.id, payment: { ...deposit, id: listed!.id, paid: false } })).payments).toEqual([expect.objectContaining({ paidAt: null })]);
  });

  it("takes off a payment it listed by mistake, only by its id and as it is listed", async () => {
    const crm = lazyStore(freshDir());
    const save = async (body: unknown) => (await call(createCrmToolRoutes({ crm, bot: { id: "b1", name: "Sales bot" }, threadId: "t1", refusal: null, readBody: async () => body }), "POST", "/api/internal/crm/save")).body;
    const wrong = { label: "Deposit", amount: "100", currency: "USD" };
    const { customer, payments: [listed] } = await save({ name: "Emily", payment: wrong });
    expect((await save({ customerId: customer.id, payment: { ...wrong, remove: true } })).error).toContain("Send the id");
    expect((await save({ customerId: customer.id, payment: { ...wrong, amount: "90", id: listed.id, remove: true } })).error).toContain("another amount");
    expect((await save({ customerId: customer.id, payment: { ...wrong, id: listed.id, remove: true } })).payments).toEqual([]);
  });

  it("keeps invoices of the same amount apart", async () => {
    const crm = lazyStore(freshDir());
    const save = async (body: unknown) => (await call(createCrmToolRoutes({ crm, bot: { id: "b1", name: "Sales bot" }, threadId: "t1", refusal: null, readBody: async () => body }), "POST", "/api/internal/crm/save")).body;
    const rent = { label: "Monthly order", amount: "500", currency: "USD" };
    const { customer } = await save({ name: "Emily", payment: { ...rent, dueOn: "2026-01-01" } });
    expect((await save({ customerId: customer.id, payment: { ...rent, dueOn: "2026-02-01" } })).payments).toHaveLength(2);
    const third = await save({ customerId: customer.id, payment: { ...rent, paid: true, separate: true } });
    expect(third.payments.map((one: { paidAt: number | null }) => one.paidAt === null).sort()).toEqual([false, true, true]);
  });

  it("records when they last spoke, with the zone it must name", async () => {
    const crm = lazyStore(freshDir());
    const save = (body: unknown) => call(createCrmToolRoutes({ crm, bot: { id: "b1", name: "Sales bot" }, threadId: "t1", refusal: null, readBody: async () => body }), "POST", "/api/internal/crm/save");
    const saved = await save({ name: "Emily", stage: "to-sample", contactedAt: "2026-01-02T17:30:00+08:00" });
    expect(saved.body.customer).toMatchObject({ stage: "to-sample", lastContactAt: Date.UTC(2026, 0, 2, 9, 30) });
    expect((await save({ customerId: saved.body.customer.id, contactedAt: "2026-01-03" })).status).toBe(400);
    expect((await save({ customerId: saved.body.customer.id, contactedAt: "2999-01-01T00:00:00Z" })).status).toBe(400);
  });
});

describe("a customer's conversation", () => {
  const setup = async () => {
    const crm = lazyStore(freshDir());
    const save = (body: unknown) => call(createCrmToolRoutes({ crm, bot: { id: "b1", name: "Sales bot" }, threadId: "t1", refusal: null, readBody: async () => body }), "POST", "/api/internal/crm/save");
    const { body } = await save({ name: "Emily" });
    const id = body.customer.id as string;
    return { crm, id, record: (...messages: unknown[]) => save({ customerId: id, chat: messages }) };
  };
  const hello = { from: "customer", text: "Do you ship to Spain?", at: "2026-01-02T09:30:12+08:00", app: "WhatsApp" };
  const reply = { from: "us", text: "Yes, in 7 days.", at: "2026-01-02T09:31:00+08:00", app: "WhatsApp" };

  it("lists both sides oldest first, whatever order the bot read them in, and moves the last contact on", async () => {
    const { crm, id, record } = await setup();
    const { status, body } = await record(reply, hello);
    expect(status).toBe(200);
    expect(body.chat).toEqual({ olderCursor: null, total: 2, messages: [
      expect.objectContaining({ from: "customer", text: hello.text, at: Date.UTC(2026, 0, 2, 1, 30, 12), app: "WhatsApp", by: { kind: "bot", name: "Sales bot" } }),
      expect.objectContaining({ from: "us", text: reply.text }),
    ] });
    expect(crm().customer(id)!.lastContactAt).toBe(Date.UTC(2026, 0, 2, 1, 31));
    await record({ ...hello, text: "Hi", at: "2026-01-01T00:00:00Z" });
    expect(crm().customer(id)!.lastContactAt, "an older message read later moves nothing back").toBe(Date.UTC(2026, 0, 2, 1, 31));
  });

  it("lists a message once however often it is read, with its new words once edited", async () => {
    const { crm, id, record } = await setup();
    const texts = () => crm().messages.page(id).messages.map((one) => one.text);
    await record(hello, reply);
    await record({ ...hello, at: "2026-01-02T01:30:00Z", app: "whatsapp" }, reply);
    expect(texts(), "the same minute, words and sender").toEqual([hello.text, reply.text]);
    await record({ ...hello, at: "2026-01-02T09:40:00+08:00" });
    expect(texts(), "asked again ten minutes later").toEqual([hello.text, reply.text, hello.text]);
    const sent = { ...reply, text: "Price is 12", at: "2026-01-02T10:00:00+08:00", ref: "m-9" };
    await record(sent);
    await record({ ...sent, text: "Price is 11" });
    expect(texts().slice(3)).toEqual(["Price is 11"]);
  });

  it("reads a long conversation back a page at a time, with messages that share a time in order", async () => {
    const { crm, id, record } = await setup();
    const at = "2026-01-02T09:30:00Z";
    for (const start of [0, 50, 100]) await record(...Array.from({ length: start === 100 ? 20 : 50 }, (_, index) => ({ ...hello, at, text: String(start + index) })));
    const route = createCrmRoutes({ crm, personName: () => "" });
    const path = `/api/crm/customers/${id}/messages`;
    const read: string[][] = [];
    for (let before: string | null = ""; before !== null;) {
      const { body } = await call(route, "GET", `${path}${before && `?before=${before}`}`);
      read.unshift(body.messages.map((one: { text: string }) => one.text));
      before = body.olderCursor;
    }
    expect(read.map((page) => page.length)).toEqual([20, 50, 50]);
    expect(read.flat()).toEqual(Array.from({ length: 120 }, (_, index) => String(index)));
    expect((await call(route, "GET", `${path}?before=x`)).status).toBe(400);
    expect((await call(route, "POST", path, hello)).status).toBe(405);
    expect((await call(route, "GET", "/api/crm/customers/nobody/messages")).status).toBe(404);
  });

  it("goes with the customer, and takes no message without a side, its words, a time with a zone and an app", async () => {
    const { crm, id, record } = await setup();
    for (const wrong of [{ from: "bot" }, { text: " " }, { at: "2026-01-02" }, { app: "" }, { at: "2999-01-01T00:00:00Z" }]) expect((await record({ ...hello, ...wrong })).status, JSON.stringify(wrong)).toBe(400);
    await record(hello);
    crm().remove(id);
    expect(crm().messages.page(id).messages).toEqual([]);
  });
});

describe("CRM store", () => {
  it("opens a crm.db from before the Business board with its customers, tags, notes and payments", () => {
    const dir = freshDir();
    const old = new DatabaseSync(join(dir, "crm.db"));
    old.exec(`CREATE TABLE crm_counter (one INTEGER PRIMARY KEY CHECK(one = 1), value INTEGER NOT NULL CHECK(value >= 0));
      CREATE TABLE crm_customers (id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, name TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('lead', 'customer', 'former')), email TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
        country TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE crm_tags (customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE, tag TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY (customer_id, tag));
      CREATE TABLE crm_notes (id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE, text TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE crm_payments (id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES crm_customers(id) ON DELETE CASCADE, label TEXT NOT NULL,
        amount INTEGER NOT NULL CHECK(amount >= 0), currency TEXT NOT NULL, due_on TEXT, paid_at INTEGER, created_by TEXT NOT NULL, created_at INTEGER NOT NULL);
      INSERT INTO crm_counter VALUES (1, 1);
      INSERT INTO crm_customers (id, number, name, status, phone, created_by, created_at, updated_at) VALUES ('c1', 1, 'Kept', 'customer', '+81 90 1234 5678', '{}', 5, 5);
      INSERT INTO crm_tags VALUES ('c1', 'vip');
      INSERT INTO crm_notes VALUES ('n1', 'c1', 'Wants navy', '{"kind":"bot","name":"Sales"}', 6);
      INSERT INTO crm_payments VALUES ('p1', 'c1', 'Deposit', 5000, 'USD', '2026-01-31', NULL, '{}', 7), ('p2', 'c1', 'Sample', 900, 'EUR', NULL, 8, '{}', 8)`);
    old.close();
    for (let time = 0; time < 2; time += 1) {
      const crm = openCrmStore(dir);
      expect(crm.detail("c1")).toMatchObject({
        customer: { name: "Kept", number: 1, stage: null, lastContactAt: null, tags: ["vip"], openPayments: 1, latestNote: { text: "Wants navy" } },
        notes: [{ id: "n1", text: "Wants navy", by: { kind: "bot", name: "Sales" }, at: 6 }],
        payments: [{ id: "p2", amount: 900, currency: "EUR", dueOn: null, paidAt: 8 }, { id: "p1", amount: 5_000, currency: "USD", dueOn: "2026-01-31", paidAt: null }],
        reports: [],
        chat: { messages: [], total: 0, olderCursor: null },
      });
      crm.close();
    }
  });

  it("opens a crm.db whose submissions don't say yet which stage an order replaced", () => {
    const dir = freshDir();
    const by = { id: "b1", name: "Sales" };
    const first = openCrmStore(dir);
    const { report } = submitCrmReport(first, by, "t1", { kind: "inquiry", customer: { name: "Kept" }, what: "Caps", said: "Price?", ref: "1", at: "2026-01-02T03:04:05Z" }).body as { report: CrmReport };
    first.close();
    const old = new DatabaseSync(join(dir, "crm.db"));
    old.exec("ALTER TABLE crm_reports DROP COLUMN stage_before_order");
    old.close();
    const crm = openCrmStore(dir);
    opened.push(crm);
    const order = { kind: "order", ref: "2", customerId: report.customer!.id, inquiryId: report.id, what: "Caps", said: "Yes", amount: "1", currency: "USD", at: "2026-01-03T03:04:05Z" };
    expect(submitCrmReport(crm, by, "t1", order).status).toBe(201);
    submitCrmReport(crm, by, "t1", { kind: "order", ref: "2", stage: "cancelled" });
    expect(crm.reports.report(report.id)!.stage).toBe("open");
  });

  it("tells of every change once it is saved, and of nothing else", () => {
    let told = 0;
    const crm = openCrmStore(freshDir(), Date.now, () => { told += 1; });
    opened.push(crm);
    const by = { kind: "person", name: "" } as const;
    const count = (work: () => unknown) => { const before = told; work(); return told - before; };
    let id = "", payment = "";
    expect(count(() => { id = crm.create({ name: "A", status: "lead", email: "", phone: "", country: "", channel: "", notes: "" }, [], by).id; })).toBe(1);
    expect(count(() => crm.update(id, { status: "customer" }))).toBe(1);
    expect(count(() => crm.addNote(id, "Hi", by))).toBe(1);
    expect(count(() => { payment = crm.addPayment(id, { label: "x", amount: 1, currency: "USD", dueOn: null, paidAt: null }, by)!.id; })).toBe(1);
    expect(count(() => crm.setPaid(payment, true))).toBe(1);
    expect(count(() => crm.removePayment(payment))).toBe(1);
    expect(count(() => { crm.list(); crm.detail(id); crm.update("nobody", {}); crm.remove("nobody"); })).toBe(0);
    expect(count(() => crm.remove(id))).toBe(1);
  });

  it("keeps data across a reopen and numbers customers in order", () => {
    const dir = freshDir();
    const first = openCrmStore(dir);
    const a = first.create({ name: "A", status: "lead", email: "", phone: "", country: "", channel: "", notes: "" }, [], { kind: "person", name: "" });
    first.close();
    const again = openCrmStore(dir);
    const b = again.create({ name: "B", status: "lead", email: "", phone: "", country: "", channel: "", notes: "" }, [], { kind: "person", name: "" });
    expect([a.number, b.number]).toEqual([1, 2]);
    expect(again.list().customers.map((c) => c.name).sort()).toEqual(["A", "B"]);
    again.close();
  });

  it("finds a name with capital accented letters by the name itself", () => {
    const crm = openCrmStore(freshDir());
    crm.create({ name: "Élodie Ünal", status: "lead", email: "", phone: "", country: "", channel: "", notes: "" }, ["Édition"], { kind: "person", name: "" });
    for (const query of ["Élodie", "élodie", "ÜNAL", "édition"]) expect(crm.list({ query }).customers.map((c) => c.name), query).toEqual(["Élodie Ünal"]);
    crm.close();
  });
});
