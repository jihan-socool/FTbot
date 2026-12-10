import { mkdtempSync, rmSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { RequestAuth } from "../request-auth.ts";
import { PASS, type RouteContext } from "../routes/table.ts";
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

function call(route: ReturnType<typeof createCrmRoutes>, method: string, path: string, body?: unknown) {
  let status = 0;
  let out: any;
  const url = new URL(`http://127.0.0.1${path}`);
  const ctx = {
    req: {} as IncomingMessage,
    res: {} as ServerResponse,
    url,
    path: url.pathname,
    method,
    auth: owner,
    json: (_res: unknown, code: number, value: unknown) => { status = code; out = value; },
    readBody: async () => body,
  } as unknown as RouteContext;
  return route(ctx).then((result) => ({ status, body: out, passed: result === PASS }));
}

describe("CRM routes", () => {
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
      createCrmToolRoutes({ crm, bot: { id: "b1", name: "Sales bot" }, refusal, readBody: async () => body });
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

describe("CRM store", () => {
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
