import { describe, expect, it, vi } from "vitest";
import { businessReports } from "./business";
import { ApiError, errorText, type FtbotClient } from "./client";
import { customerMoney, customerPage, customerRefusal } from "./customers";
import { waitingAsks } from "./waiting-asks";

const answering = (answer: () => unknown) => {
  const api = vi.fn(async () => answer());
  return { api, client: { api } as unknown as FtbotClient };
};

describe("the computer's customers", () => {
  it("asks for the page after the cursor it was given", async () => {
    const { api, client } = answering(() => ({ customers: [], nextCursor: null }));
    await customerPage(client, null);
    await customerPage(client, "17.4");
    expect(api.mock.calls.map((call) => (call as unknown[])[1])).toEqual(["/api/crm/customers?limit=20", "/api/crm/customers?limit=20&cursor=17.4"]);
  });

  it("tells an old computer from one that hides customers and from a failure", () => {
    expect(customerRefusal(new ApiError(404, "no route"))).toBe("unsupported");
    expect(customerRefusal(new ApiError(403, "off"))).toBe("denied");
    expect(customerRefusal(new ApiError(502, "down"))).toBeNull();
    expect(customerRefusal(new Error("offline"))).toBeNull();
    expect(customerRefusal(null)).toBeNull();
    expect(errorText(403, JSON.stringify({ error: "customer access is off for this device — turn on" }))).toContain("Show customers and business");
  });

  it("reads amounts in each currency's smallest unit", () => {
    expect(customerMoney(9950, "USD", "en-US")).toBe("$99.50");
    expect(customerMoney(120, "JPY", "en-US")).toBe("¥120");
  });
});

describe("the Business board's figures", () => {
  const money = { currency: "USD", ordered: 15_000, previousOrdered: 10_000, received: 3_000, spend: null, series: [{ date: "2026-12-23", ordered: 15_000 }] };

  it("become one report for each currency, in whole units, with nothing left as nothing", () => {
    const reports = businessReports({
      updatedAt: 1,
      periods: [{ period: "month", inquiries: 4, money: [money, { currency: "JPY", ordered: 9_000, previousOrdered: 0, received: 0, spend: 800, series: [] }] }],
    });
    expect(reports).toEqual([
      { period: "month", currency: "USD", revenue: 150, revenueChange: 0.5, received: 30, inquiries: 4, spend: null, spendElsewhere: true, series: [{ date: "2026-12-23", value: 150 }] },
      { period: "month", currency: "JPY", revenue: 9_000, revenueChange: null, received: 0, inquiries: 4, spend: 800, spendElsewhere: false, series: [] },
    ]);
  });

  it("keep the inquiries of a period with no money yet", () => {
    expect(businessReports({ updatedAt: 1, periods: [{ period: "week", inquiries: 2, money: [] }] })).toEqual([
      expect.objectContaining({ period: "week", currency: null, revenue: null, inquiries: 2 }),
    ]);
  });
});

describe("what the computer says is waiting", () => {
  it("keeps questions and approvals with their conversation, and leaves faults out", async () => {
    const { client } = answering(() => ({
      items: [
        { kind: "signed-out", at: 1, instanceId: "claude", botIds: ["b"] },
        { kind: "question", at: 2, botId: "b", threadId: "t1", text: "Which colour?" },
        { kind: "question", at: 3, botId: "b", threadId: "t2", text: "Approve: Send", textCode: "chat.notice.approve", textParams: { what: "Send" } },
      ],
    }));
    expect(await waitingAsks(client)).toEqual([
      { threadId: "t1", text: "Which colour?", at: 2 },
      { threadId: "t2", text: "Approve: Send", at: 3, approve: "Send" },
    ]);
  });

  it("has nothing to add on a computer without the route, and reports any other failure", async () => {
    const refusing = (status: number) => answering(() => { throw new ApiError(status, "x"); }).client;
    expect(await waitingAsks(refusing(404))).toEqual([]);
    await expect(waitingAsks(refusing(500))).rejects.toThrow("x");
  });
});
