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

  it("ties an order that names no inquiry to the one open before it, never to a later one", () => {
    const { crm, submit } = setup();
    const { report } = submit(inquiry);
    const customerId = report.customer!.id!;
    expect(submit({ ...order, customerId, at: iso(Date.now() - 20 * DAY) }).report.inquiryId).toBeNull();
    expect(crm.reports.report(report.id)!.stage).toBe("open");
    const earlier = submit({ ...inquiry, ref: "wa-0", at: iso(Date.now() - 10 * DAY), separate: true }).report;
    expect(submit({ ...order, customerId, ref: "wa-10", at: iso(Date.now() - 9 * DAY), separate: true }).report.inquiryId).toBe(earlier.id);
    expect(crm.reports.report(report.id)!.stage).toBe("open");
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

describe("an order and the inquiry it came from", () => {
  const alice = { name: "Alice", phone: "+1 555 010 0001" };
  const bob = { name: "Bob", phone: "+1 555 010 0002" };
  function two() {
    const shop = setup();
    const { crm, submit } = shop;
    const asked = submit({ ...inquiry, customer: alice, ref: "alice-asks", stage: "quoted" }).report;
    const bobAsked = submit({ ...inquiry, customer: bob, ref: "bob-asks" }).report;
    const everything = () => ({ customers: crm.list().customers, reports: crm.reports.list().reports, business: crm.reports.business() });
    const stage = (id: string) => crm.reports.report(id)!.stage;
    return { ...shop, asked, bobAsked, everything, stage, aliceId: asked.customer!.id!, bobId: bobAsked.customer!.id! };
  }
  type Shop = ReturnType<typeof two>;

  describe("belong to one customer", () => {
    const refusedUntouched = ({ everything, submit }: Shop, body: Record<string, unknown>) => {
      const before = everything();
      expect(submit(body)).toMatchObject({ status: 409, error: expect.stringContaining("inquiryId") });
      expect(everything()).toEqual(before);
    };

    it.each([
      ["a known customer by id", ({ bobId }: Shop) => ({ customerId: bobId })],
      ["a known customer by name", () => ({ customer: bob })],
      ["a customer nobody has met", () => ({ customer: { name: "Carol", phone: "+1 555 010 0003" } })],
    ])("refuses a new order that names another customer's inquiry: %s", (_who, customer) => {
      const shop = two();
      refusedUntouched(shop, { ...order, ...customer(shop), inquiryId: shop.asked.id });
    });

    it("refuses to move an order to another customer's inquiry, by its id or by its app and ref", () => {
      const shop = two();
      const placed = shop.submit({ ...order, customerId: shop.bobId, inquiryId: shop.bobAsked.id }).report;
      refusedUntouched(shop, { kind: "order", id: placed.id, inquiryId: shop.asked.id, amount: "1" });
      refusedUntouched(shop, { kind: "order", id: placed.id, customerId: shop.aliceId, inquiryId: shop.asked.id });
      refusedUntouched(shop, { kind: "order", app: order.app, ref: order.ref, inquiryId: shop.asked.id, amount: "1" });
    });

    it("refuses a link nobody can check, once either customer is deleted", () => {
      const shop = two();
      const placed = shop.submit({ ...order, customerId: shop.bobId, inquiryId: shop.bobAsked.id }).report;
      shop.crm.remove(shop.aliceId);
      refusedUntouched(shop, { ...order, ref: "wa-20", amount: "7", customerId: shop.bobId, inquiryId: shop.asked.id });
      shop.crm.remove(shop.bobId);
      refusedUntouched(shop, { kind: "order", id: placed.id, inquiryId: shop.asked.id });
    });

    it("links the same customer's order on all three paths", () => {
      const { submit, asked, aliceId, stage } = two();
      expect(submit({ ...order, customerId: aliceId, inquiryId: asked.id })).toMatchObject({ status: 201, report: { inquiryId: asked.id, customer: { id: aliceId } } });
      expect(stage(asked.id)).toBe("ordered");
      const later = submit({ ...inquiry, customer: alice, ref: "alice-asks-again", separate: true }).report;
      expect(submit({ kind: "order", app: order.app, ref: order.ref, inquiryId: later.id })).toMatchObject({ status: 200, report: { inquiryId: later.id } });
      expect([stage(asked.id), stage(later.id)]).toEqual(["quoted", "ordered"]);
      expect(submit({ kind: "order", id: submit({ kind: "order", app: order.app, ref: order.ref }).report.id, inquiryId: asked.id })).toMatchObject({ status: 200, report: { inquiryId: asked.id } });
      expect([stage(asked.id), stage(later.id)]).toEqual(["ordered", "open"]);
    });
  });

  describe("after the order is cancelled", () => {
    const placeFor = ({ submit, aliceId, asked }: Shop, extra: Record<string, unknown> = {}) => submit({ ...order, customerId: aliceId, inquiryId: asked.id, ...extra }).report;
    const cancel = ({ submit }: Shop, id: string) => expect(submit({ kind: "order", id, stage: "cancelled" }).status).toBe(200);

    it.each(["open", "quoted", "lost"])("puts an inquiry that was %s back there, takes the money out, and keeps the history", (stage) => {
      const shop = two();
      shop.submit({ kind: "inquiry", id: shop.asked.id, stage });
      const bobs = shop.submit({ ...order, customerId: shop.bobId, inquiryId: shop.bobAsked.id, ref: "bob-orders", amount: "10" }).report;
      const placed = placeFor(shop);
      expect(shop.stage(shop.asked.id)).toBe("ordered");
      cancel(shop, placed.id);
      expect(shop.stage(shop.asked.id)).toBe(stage);
      expect([shop.stage(shop.bobAsked.id), shop.stage(bobs.id)]).toEqual(["ordered", "confirmed"]);
      expect(shop.crm.reports.business().periods[2]!.money).toMatchObject([{ currency: "USD", ordered: 1_000, orders: 1 }]);
      expect(shop.crm.detail(shop.aliceId)!.reports.map((one) => [one.kind, one.stage])).toEqual([["order", "cancelled"], ["inquiry", stage]]);
    });

    it("does nothing more when cancelled again, and marks the inquiry again when the order is back on", () => {
      const shop = two();
      const placed = placeFor(shop);
      cancel(shop, placed.id);
      shop.submit({ kind: "inquiry", id: shop.asked.id, stage: "lost" });
      cancel(shop, placed.id);
      expect(shop.stage(shop.asked.id)).toBe("lost");
      shop.submit({ kind: "inquiry", id: shop.asked.id, stage: "open" });
      shop.submit({ kind: "order", id: placed.id, stage: "confirmed" });
      expect(shop.stage(shop.asked.id)).toBe("ordered");
      cancel(shop, placed.id);
      expect(shop.stage(shop.asked.id)).toBe("open");
    });

    it("stays ordered until the last of two orders is cancelled", () => {
      const shop = two();
      const [first, second] = [placeFor(shop), placeFor(shop, { ref: "wa-10", amount: "20" })];
      cancel(shop, first.id);
      expect(shop.stage(shop.asked.id)).toBe("ordered");
      cancel(shop, second.id);
      expect(shop.stage(shop.asked.id)).toBe("quoted");
    });

    it("keeps what was decided about the inquiry later, also when the order only changes", () => {
      const shop = two();
      const placed = placeFor(shop);
      shop.submit({ kind: "inquiry", id: shop.asked.id, stage: "lost" });
      shop.submit({ kind: "order", id: placed.id, amount: "4900" });
      expect(shop.stage(shop.asked.id)).toBe("lost");
      cancel(shop, placed.id);
      expect(shop.stage(shop.asked.id)).toBe("lost");
    });

    it("keeps an inquiry ordered that was said to be ordered before any order, but not one that only repeats it", () => {
      const said = two();
      said.submit({ kind: "inquiry", id: said.asked.id, stage: "ordered" });
      cancel(said, placeFor(said).id);
      expect(said.stage(said.asked.id)).toBe("ordered");

      const repeated = two();
      const placed = placeFor(repeated);
      repeated.submit({ kind: "inquiry", id: repeated.asked.id, stage: "ordered" });
      cancel(repeated, placed.id);
      expect(repeated.stage(repeated.asked.id)).toBe("quoted");
    });

    it("is not what leaving an order out of the figures does", async () => {
      const shop = two();
      const placed = placeFor(shop);
      await shop.get(`/api/crm/reports/${placed.id}`, "PATCH", { excluded: true });
      expect([shop.stage(placed.id), shop.stage(shop.asked.id)]).toEqual(["confirmed", "ordered"]);
      const second = placeFor(shop, { ref: "wa-10", amount: "20" });
      cancel(shop, second.id);
      expect(shop.stage(shop.asked.id)).toBe("ordered");
      cancel(shop, placed.id);
      expect(shop.stage(shop.asked.id)).toBe("quoted");
      await shop.get(`/api/crm/reports/${placed.id}`, "PATCH", { excluded: false });
      expect([shop.stage(placed.id), shop.stage(shop.asked.id)]).toEqual(["cancelled", "quoted"]);
    });

    it("puts the inquiry back even when its customer was deleted since", () => {
      const shop = two();
      const placed = placeFor(shop);
      shop.crm.remove(shop.aliceId);
      cancel(shop, placed.id);
      expect(shop.stage(shop.asked.id)).toBe("quoted");
    });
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
