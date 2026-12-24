import { describe, expect, it, vi } from "vitest";
import { availablePeriods, type BusinessReport, costPerInquiry, seriesPath } from "./business-report";
import { businessSections } from "./business-source";
import { dayPart, rosterCounts, todoRows } from "./dashboard";
import { mainBotHas } from "./media-source";

type Bot = Parameters<typeof todoRows>[0][number];
const bot = (id: string, patch: Partial<Bot> = {}): Bot => ({
  id,
  name: id,
  color: "#000",
  status: "idle",
  unread: false,
  updatedAt: "2026-12-23T01:00:00.000Z",
  ...patch,
});
const group = { id: "g1", name: "Team", unread: true, updatedAt: "2026-12-23T03:00:00.000Z" };

describe("what the dashboard counts", () => {
  const bots = [
    bot("read"),
    bot("unread", { unread: true, updatedAt: "2026-12-23T02:00:00.000Z" }),
    bot("waiting", { status: "waiting_input", unread: true }),
    bot("working", { status: "running" }),
  ];

  it("lists waiting bots first and each conversation once, linked to its own chat", () => {
    expect(todoRows(bots, [group]).map(({ reason, chat }) => [reason, chat.kind, chat.id])).toEqual([
      ["waiting", "bot", "waiting"],
      ["unread", "group", "g1"],
      ["unread", "bot", "unread"],
    ]);
  });

  it("shows what a conversation asks only where that conversation opens", () => {
    const asked = { ...bot("waiting", { status: "waiting_input" }), threadId: "t1" };
    const room = { ...group, threadId: "t2" };
    const asks = [
      { threadId: "t1", text: "Which colour?", at: Date.parse("2026-12-23T04:00:00.000Z") },
      { threadId: "t2", text: "Approve: Send", approve: "Send", at: Date.parse("2026-12-23T05:00:00.000Z") },
      { threadId: "elsewhere", text: "Not open here", at: 1 },
    ];
    const rows = todoRows([asked, { ...bot("idle"), threadId: "t3" }], [room], asks);
    expect(rows.map(({ key, reason, ask }) => [key, reason, ask?.text])).toEqual([
      ["group:g1", "waiting", "Approve: Send"],
      ["bot:waiting", "waiting", "Which colour?"],
    ]);
  });

  it("counts bots as bots and conversations as conversations", () => {
    expect(rosterCounts(bots, [group])).toEqual({ waiting: 1, working: 1, unread: 3, assistants: 4 });
  });

  it("greets by the hour", () => {
    expect([4, 5, 12, 18].map(dayPart)).toEqual(["evening", "morning", "afternoon", "evening"]);
  });
});

describe("business figures", () => {
  const report: BusinessReport = {
    period: "week",
    currency: "CNY",
    revenue: null,
    revenueChange: null,
    received: null,
    inquiries: 4,
    spend: 100,
    spendElsewhere: false,
    series: [],
  };

  it("has no cost per inquiry without inquiries or spend", () => {
    expect(costPerInquiry(report)).toBe(25);
    expect(costPerInquiry({ ...report, inquiries: 0 })).toBeNull();
    expect(costPerInquiry({ ...report, inquiries: null })).toBeNull();
    expect(costPerInquiry({ ...report, spend: null })).toBeNull();
    expect(costPerInquiry({ ...report, spend: 0 })).toBe(0);
  });

  it("offers only periods with a report and no line for a single point", () => {
    expect(availablePeriods([report])).toEqual(["week"]);
    expect(seriesPath([5], 100, 10)).toBe("");
    expect(seriesPath([0, 10], 100, 10)).toBe("M0.0 10.0 L100.0 0.0");
  });

  it("says the computer has none unless a development build asks for the fixture", () => {
    vi.stubGlobal("__DEV__", false);
    vi.stubEnv("EXPO_PUBLIC_FTBOT_HOME_FIXTURE", "populated");
    expect(businessSections()).toEqual({
      customers: { state: "unsupported" },
      reports: { state: "unsupported" },
      fixture: false,
    });
  });
});

it("treats only the main bot's own open conversation as already shared with it", () => {
  const item = { chat: { kind: "bot", id: "b1" }, threadId: "t1" } as Parameters<typeof mainBotHas>[0];
  expect(mainBotHas(item, { id: "b1", threadId: "t1" })).toBe(true);
  expect(mainBotHas(item, { id: "b1", threadId: "t2" })).toBe(false);
  expect(mainBotHas(item, { id: "b2", threadId: "t1" })).toBe(false);
  expect(mainBotHas(item, null)).toBe(false);
});
