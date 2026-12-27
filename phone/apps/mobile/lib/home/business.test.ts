import { describe, expect, it } from "vitest";
import type { BusinessMoney, Customer } from "../ftbot/crm";
import { axisDates, change, changeText, costPerInquiry, initials, inquirySources, linePath, moneyText, runningTotal } from "./business";
import { followUps, homeTasks, weekOf } from "./today";
import type { TodoRow } from "./dashboard";

const money = (patch: Partial<BusinessMoney>): BusinessMoney => ({
  currency: "USD",
  ordered: null,
  orders: 0,
  previousOrdered: null,
  spend: null,
  series: [],
  ...patch,
});
const customer = (id: string, patch: Partial<Customer> = {}): Customer => ({
  id,
  name: id,
  stage: null,
  country: "",
  channel: "",
  notes: "",
  lastContactAt: null,
  latestNote: null,
  updatedAt: 5_000,
  ...patch,
});
const todo = (id: string, reason: TodoRow["reason"], at: number): TodoRow => ({
  key: `bot:${id}`,
  reason,
  chat: { kind: "bot", id, name: id },
  at: new Date(at).toISOString(),
});

describe("figures", () => {
  it("writes minor units in the currency's own decimals", () => {
    expect(moneyText(240_000, "USD", "en")).toBe("$2,400");
    expect(moneyText(1_250, "USD", "en")).toBe("$12.50");
    expect(moneyText(1_250, "JPY", "en")).toBe("¥1,250");
  });

  it("compares only with something to compare with", () => {
    expect(change(120, 100)).toBeCloseTo(0.2);
    expect(change(120, null)).toBeNull();
    expect(change(120, 0)).toBeNull();
    expect(change(null, 100)).toBeNull();
    expect(changeText(0.186, "en")).toBe("↗ 18.6%");
    expect(changeText(-0.05, "en")).toBe("↘ 5%");
  });

  it("has no cost per inquiry without inquiries, spend or a single currency", () => {
    expect(costPerInquiry({ inquiries: 4, money: [money({ spend: 1_000 })] })).toEqual({ amount: 250, currency: "USD" });
    expect(costPerInquiry({ inquiries: 0, money: [money({ spend: 1_000 })] })).toBeNull();
    expect(costPerInquiry({ inquiries: null, money: [money({ spend: 1_000 })] })).toBeNull();
    expect(costPerInquiry({ inquiries: 4, money: [money({})] })).toBeNull();
    expect(costPerInquiry({ inquiries: 4, money: [money({ spend: 1 }), money({ currency: "JPY", spend: 1 })] })).toBeNull();
  });

  it("draws the running total over evenly spread days", () => {
    const series = Array.from({ length: 10 }, (_, index) => ({ date: `d${index}`, ordered: index === 2 ? 5 : 1 }));
    expect(runningTotal(series).at(-1)).toBe(14);
    expect(axisDates(series)).toEqual(["d0", "d3", "d6", "d9"]);
    expect(axisDates(series.slice(0, 2))).toEqual(["d0", "d1"]);
    expect(linePath([0, 10], 100, 20)).toBe("M0.0 20.0 L100.0 0.0");
    expect(linePath([0, 0], 100, 20)).toBe("M0.0 20.0 L100.0 20.0");
    expect(linePath([1], 100, 20)).toBe("");
  });

  it("groups inquiries by app and keeps the unrecorded last", () => {
    const from = (app: string) => ({ app });
    expect(inquirySources([from(""), from(""), from("TikTok"), from("Email "), from("TikTok"), from("Email")])).toEqual([
      { app: "Email", count: 2 },
      { app: "TikTok", count: 2 },
      { app: "", count: 2 },
    ]);
  });

  it("marks a customer by initials in Latin names and one character in others", () => {
    expect(["Sora Uniform", "nami", "佐藤 健一", ""].map(initials)).toEqual(["SU", "N", "佐", ""]);
  });
});

describe("what waits on the person", () => {
  const customers = [
    customer("quote-new", { stage: "to-quote", lastContactAt: 4_000 }),
    customer("quote-old", { stage: "to-quote", lastContactAt: 1_000 }),
    customer("done", { stage: "followed-up" }),
    customer("none"),
  ];
  const todos = [todo("asks", "waiting", 9_000), todo("news", "unread", 100)];

  it("counts customers by stage between the bots that ask and the unread", () => {
    expect(homeTasks(todos, customers).map((task) => (task.kind === "stage" ? [task.stage, task.count] : task.key))).toEqual([
      "bot:asks",
      ["to-quote", 2],
      "bot:news",
    ]);
  });

  it("lists the longest wait first and leaves out customers who owe the answer", () => {
    expect(followUps(todos, customers).map((row) => row.key)).toEqual(["bot:asks", "customer:quote-old", "customer:quote-new", "bot:news"]);
  });

  it("starts the week on Monday", () => {
    expect(weekOf(new Date(2026, 11, 27)).map((day) => day.getDate())).toEqual([21, 22, 23, 24, 25, 26, 27]);
    expect(weekOf(new Date(2026, 11, 28))[0]!.getDate()).toBe(28);
  });
});
