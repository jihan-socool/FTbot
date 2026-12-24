import { afterEach, describe, expect, it } from "vitest";

import type { CrmBusiness, CrmPeriod, CrmReport } from "../../shared/crm-reports.ts";
import { crmReportRoute, submitCrmReport } from "./report-routes.ts";
import { periodRange } from "./reports.ts";
import { openCrmStore, type CrmStore } from "./store.ts";

const opened: CrmStore[] = [];
afterEach(() => { for (const store of opened.splice(0)) store.close(); });

/** Wednesday 23 December 2026, 15:00 on this computer's clock. */
const NOW = new Date(2026, 11, 23, 15).getTime();
const DAY = 86_400_000;
const iso = (at: number) => new Date(at).toISOString();

function setup(now = Date.now()) {
  const crm = openCrmStore(":memory:", () => now);
  opened.push(crm);
  const submit = (body: Record<string, unknown>, bot = { id: "b1", name: "Sales" }, threadId = "t1") => {
    const answer = submitCrmReport(crm, bot, threadId, body);
    const { report, created, error } = answer.body as { report: CrmReport; created: boolean; error?: string };
    return { status: answer.status, report, created, error: error ?? "" };
  };
  const get = async (path: string, method = "GET", body?: unknown) => {
    const url = new URL(path, "http://x");
    return (await crmReportRoute({ reports: () => crm.reports, path: url.pathname, method, params: url.searchParams, body: async () => body }))!;
  };
  return { crm, submit, get };
}

const inquiry = { kind: "inquiry", customer: { name: "Sato", phone: "+81 90 1234 5678", country: "Japan" }, what: "500 embroidered caps", said: "Unit price and lead time?", quantity: "500", app: "WhatsApp", ref: "wa-1", at: iso(Date.now() - DAY) };
const order = { kind: "order", what: "500 caps", said: "We confirm the order.", amount: "4800", currency: "usd", app: "WhatsApp", ref: "wa-9", at: iso(Date.now() - 3_600_000) };

describe("what a bot submits", () => {
  it("adds the customer once, and keeps which bot and conversation it came from", () => {
    const { crm, submit } = setup();
    const first = submit(inquiry);
    expect(first).toMatchObject({ status: 201, created: true, report: { stage: "open", bot: { id: "b1", name: "Sales" }, threadId: "t1", customer: { name: "Sato" }, amount: null } });
    const customer = crm.customer(first.report.customer!.id!)!;
    expect(customer).toMatchObject({ status: "lead", channel: "WhatsApp", createdBy: { kind: "bot", name: "Sales" }, lastContactAt: first.report.at });

    const placed = submit({ ...order, customer: { name: "K. Sato", phone: "+81-90-1234-5678" } }, { id: "b2", name: "Orders" });
    expect(placed).toMatchObject({ status: 201, report: { amount: 480_000, currency: "USD", stage: "confirmed", inquiryId: first.report.id, customer: { id: customer.id, name: "Sato" } } });
    expect(crm.list().customers).toHaveLength(1);
    expect(crm.customer(customer.id)).toMatchObject({ status: "customer", lastContactAt: placed.report.at });
    expect(crm.reports.report(first.report.id)!.stage).toBe("ordered");
    expect(crm.detail(customer.id)!.reports.map((one) => one.kind)).toEqual(["order", "inquiry"]);
  });

  it("changes the earlier one for the same reference, whichever bot sends it", () => {
    const { crm, submit } = setup();
    const { report } = submit(inquiry);
    expect(submit({ kind: "inquiry", ref: "wa-1", stage: "quoted" }, { id: "b2", name: "Other" })).toMatchObject({ status: 200, created: false, report: { id: report.id, stage: "quoted", said: "Unit price and lead time?", bot: { name: "Sales" } } });
    expect(crm.reports.list().reports).toHaveLength(1);
  });

  it("keeps the same order number of two apps, or two shops, apart", () => {
    const { crm, submit } = setup();
    const first = submit({ ...order, customer: { name: "Emily" }, app: "Shopify", ref: "1001" });
    const other = submit({ ...order, customer: { name: "Marta" }, app: "TikTok Shop", ref: "1001", amount: "20" });
    expect(other.status).toBe(201);
    expect(submit({ ...order, customer: { name: "Ken" }, app: "shopify ", ref: "1001", amount: "30" })).toMatchObject({ status: 409 });
    expect(submit({ kind: "order", ref: "1001", stage: "cancelled" })).toMatchObject({ status: 409 });
    expect(submit({ kind: "order", ref: "1001", app: "TikTok Shop", stage: "cancelled" }).report.id).toBe(other.report.id);
    expect(crm.reports.report(first.report.id)).toMatchObject({ amount: 480_000, stage: "confirmed", customer: { name: "Emily" } });

    const bill = { kind: "spend", what: "Ads, shop A", amount: "10", currency: "USD", app: "TikTok", ref: "7", at: order.at };
    expect(submit(bill).status).toBe(201);
    expect(submit({ ...bill, what: "Ads, shop B" })).toMatchObject({ status: 409 });
    expect(submit({ ...bill, amount: "12" })).toMatchObject({ status: 200, report: { amount: 1_200 } });
  });

  it("asks before counting what looks like the same order twice", () => {
    const { crm, submit } = setup();
    const customerId = submit(inquiry).report.customer!.id!;
    const first = submit({ ...order, customerId });
    const again = submit({ ...order, customerId, ref: "mail-3", app: "email" }, { id: "b2", name: "Mail" });
    expect(again).toMatchObject({ status: 409 });
    expect(again.error).toContain(first.report.id);
    expect(submit({ ...order, customerId, ref: "mail-3", app: "email", separate: true }).status).toBe(201);
    expect(submit({ ...order, customerId, ref: "wa-10", amount: "10" }).status).toBe(201);
    expect(crm.reports.list({ kind: "order" }).reports).toHaveLength(3);
  });

  it("refuses what no customer said, no record shows, or it cannot place", () => {
    const { crm, submit } = setup();
    const refused = (body: Record<string, unknown>) => { const answer = submit(body); expect(answer.status, JSON.stringify(body)).toBeGreaterThanOrEqual(400); return answer.error; };
    expect(refused({ ...inquiry, said: undefined })).toContain("own words");
    expect(refused({ ...inquiry, customer: undefined })).toContain("which customer");
    expect(refused({ ...inquiry, ref: undefined })).toContain("ref");
    expect(refused({ ...inquiry, at: iso(Date.now() + DAY) })).toContain("future");
    expect(refused({ ...inquiry, stage: "confirmed" })).toContain("stage");
    expect(refused({ ...order, customer: { name: "A" }, amount: undefined, currency: undefined })).toContain("amount");
    expect(refused({ ...order, customer: { name: "A" }, amount: "1.555" })).toContain("amount");
    expect(refused({ ...order, customerId: "nobody" })).toContain("crm_find");
    expect(refused({ kind: "order", id: "nobody", stage: "cancelled" })).toContain("No order");
    expect(refused({ ...order, customer: { name: "A" }, inquiryId: "nobody" })).toContain("inquiryId");
    expect(crm.list().customers).toEqual([]);
    expect(crm.reports.list().reports).toEqual([]);
  });

  it("asks which customer when two could be meant", () => {
    const { crm, submit } = setup();
    for (const channel of ["", ""]) crm.create({ name: "Li Wei", status: "lead", email: "", phone: "", country: "", channel, notes: "" }, [], { kind: "person", name: "" });
    expect(submit({ ...inquiry, customer: { name: "li wei" } })).toMatchObject({ status: 409 });
  });

  it("outlives a deleted customer", () => {
    const { crm, submit } = setup();
    const { report } = submit({ ...order, customer: { name: "Emily" } });
    crm.remove(report.customer!.id!);
    expect(crm.reports.report(report.id)!.customer).toEqual({ id: null, name: "Emily" });
  });
});

describe("the Business board's figures", () => {
  const at = (days: number) => iso(NOW - days * DAY);
  const shown = (business: CrmBusiness, period: CrmPeriod) => business.periods.find((one) => one.period === period)!;
  const seed = () => {
    const { crm, submit } = setup(NOW);
    const add = (body: Record<string, unknown>, bot?: { id: string; name: string }) => { const answer = submit({ separate: true, said: "Yes", what: "Caps", ...body }, bot); expect(answer.status, answer.error).toBe(201); return answer.report; };
    return { crm, submit, add };
  };

  it("has nothing, not zero, until a bot submits that kind", () => {
    const { crm, submit } = setup(NOW);
    expect(crm.reports.business()).toMatchObject({ updatedAt: null, periods: [{ period: "month", inquiries: null, money: [], bots: [] }, { period: "week" }, { period: "quarter" }] });
    submit({ kind: "spend", what: "TikTok ads", amount: "90", currency: "CNY", ref: "bill-1", at: at(1) });
    expect(shown(crm.reports.business(), "month")).toMatchObject({ inquiries: null, money: [{ currency: "CNY", ordered: null, received: null, spend: 9_000, series: [] }] });
  });

  it("adds up each currency by itself against the same days before, without cancelled or left out orders", () => {
    const { crm, submit, add } = seed();
    const customer = { name: "Emily" };
    add({ kind: "order", customer, amount: "100", currency: "USD", ref: "1", at: at(0) });
    add({ kind: "order", customer, amount: "50", currency: "USD", ref: "2", at: at(10) }, { id: "b2", name: "Orders" });
    add({ kind: "order", customer, amount: "80", currency: "USD", ref: "3", at: iso(new Date(2026, 10, 5, 12).getTime()) });
    add({ kind: "order", customer, amount: "999", currency: "USD", ref: "4", at: iso(new Date(2026, 10, 28, 12).getTime()) });
    add({ kind: "order", customer, amount: "9000", currency: "JPY", ref: "5", at: at(2) });
    add({ kind: "order", customer, amount: "70", currency: "USD", ref: "6", at: at(1) });
    submit({ kind: "order", ref: "6", stage: "cancelled" });
    crm.reports.setExcluded(add({ kind: "order", customer, amount: "60", currency: "USD", ref: "7", at: at(1) }).id, true);
    add({ kind: "inquiry", customer, ref: "8", at: at(3) });
    crm.addPayment(crm.list().customers[0]!.id, { label: "Deposit", amount: 3_000, currency: "USD", dueOn: null, paidAt: NOW - DAY }, { kind: "bot", name: "Sales" });

    const month = shown(crm.reports.business(), "month");
    expect(month).toMatchObject({ inquiries: 1, previousInquiries: 0 });
    expect(month.money.map(({ currency, ordered, orders, previousOrdered, received, spend }) => ({ currency, ordered, orders, previousOrdered, received, spend }))).toEqual([
      { currency: "USD", ordered: 15_000, orders: 2, previousOrdered: 8_000, received: 3_000, spend: null },
      { currency: "JPY", ordered: 9_000, orders: 1, previousOrdered: 0, received: 0, spend: null },
    ]);
    expect(month.money[0]!.series).toHaveLength(23);
    expect(month.money[0]!.series.at(-1)).toEqual({ date: "2026-12-23", ordered: 10_000 });
    expect(month.bots).toEqual([expect.objectContaining({ id: "b1", inquiries: 1, orders: 2 }), expect.objectContaining({ id: "b2", inquiries: 0, orders: 1 })]);

    const week = shown(crm.reports.business(), "week").money[0]!;
    expect(week).toMatchObject({ ordered: 10_000, previousOrdered: 5_000 });
    expect(week.series).toHaveLength(7);
    expect(shown(crm.reports.business(), "quarter").money[0]).toMatchObject({ ordered: 122_900 });
  });

  it("compares a long month's last days with the whole of a shorter month before it", () => {
    const { from, previousFrom, previousTo } = periodRange("month", new Date(2026, 2, 31, 12).getTime());
    expect([from, previousFrom, previousTo]).toEqual([new Date(2026, 2, 1).getTime(), new Date(2026, 1, 1).getTime(), new Date(2026, 2, 1).getTime()]);
    expect(periodRange("quarter", NOW)).toMatchObject({ from: new Date(2026, 9, 1).getTime(), previousFrom: new Date(2026, 6, 1).getTime() });
  });
});

describe("what a person may do with a submission", () => {
  it("leaves one out and puts it back, and adds none", async () => {
    const { submit, get } = setup();
    const { report } = submit({ ...order, customer: { name: "Emily" } });
    expect((await get(`/api/crm/reports/${report.id}`, "PATCH", { excluded: true })).body).toMatchObject({ report: { excluded: true } });
    expect(((await get("/api/crm/business")).body as CrmBusiness).periods[0]!.money).toEqual([]);
    expect(submit({ kind: "order", ref: "wa-9", quantity: "500" }).report.excluded).toBe(true);
    await get(`/api/crm/reports/${report.id}`, "PATCH", { excluded: false });
    expect(((await get("/api/crm/business")).body as CrmBusiness).periods[0]!.money[0]).toMatchObject({ ordered: 480_000 });
    expect((await get("/api/crm/reports", "POST", order)).status).toBe(405);
    expect((await get(`/api/crm/reports/${report.id}`, "PATCH", { amount: 1 })).status).toBe(400);
    expect((await get("/api/crm/reports/nobody", "PATCH", { excluded: true })).status).toBe(404);
  });

  it("pages through every submission once, latest first", async () => {
    const { submit, get } = setup();
    for (let index = 0; index < 5; index += 1) submit({ ...inquiry, ref: `r${index}`, separate: true, at: iso(Date.now() - (index < 2 ? 1 : index) * DAY) });
    const refs: string[] = [];
    let cursor: string | null = null;
    do {
      const { body } = await get(`/api/crm/reports?kind=inquiry&limit=2${cursor ? `&cursor=${cursor}` : ""}`) as { body: { reports: CrmReport[]; nextCursor: string | null } };
      refs.push(...body.reports.map((one) => one.ref));
      cursor = body.nextCursor;
    } while (cursor);
    expect(refs).toHaveLength(5);
    expect(new Set(refs).size).toBe(5);
    expect((await get("/api/crm/reports?kind=order")).body).toEqual({ reports: [], nextCursor: null });
    expect((await get("/api/crm/reports?cursor=x")).status).toBe(400);
  });
});
