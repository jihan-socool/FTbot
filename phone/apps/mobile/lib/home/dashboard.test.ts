import { describe, expect, it } from "vitest";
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

  it("counts bots as bots and conversations as conversations", () => {
    expect(rosterCounts(bots, [group])).toEqual({ waiting: 1, working: 1, unread: 3, assistants: 4 });
  });

  it("greets by the hour", () => {
    expect([4, 5, 12, 18].map(dayPart)).toEqual(["evening", "morning", "afternoon", "evening"]);
  });
});

it("treats only the main bot's own open conversation as already shared with it", () => {
  const item = { chat: { kind: "bot", id: "b1" }, threadId: "t1" } as Parameters<typeof mainBotHas>[0];
  expect(mainBotHas(item, { id: "b1", threadId: "t1" })).toBe(true);
  expect(mainBotHas(item, { id: "b1", threadId: "t2" })).toBe(false);
  expect(mainBotHas(item, { id: "b2", threadId: "t1" })).toBe(false);
  expect(mainBotHas(item, null)).toBe(false);
});
