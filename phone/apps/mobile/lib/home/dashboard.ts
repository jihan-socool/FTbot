import type { MobileGroup } from "../api/mobile-types";
import type { PairedBot } from "../ftbot/roster";

export type DayPart = "morning" | "afternoon" | "evening";

export function dayPart(hour: number): DayPart {
  if (hour >= 5 && hour < 12) return "morning";
  return hour >= 12 && hour < 18 ? "afternoon" : "evening";
}

type DashboardBot = Pick<PairedBot, "id" | "name" | "color" | "status" | "unread" | "updatedAt">;
type DashboardGroup = Pick<MobileGroup, "id" | "name" | "unread" | "updatedAt">;

export type TodoRow = {
  key: string;
  reason: "waiting" | "unread";
  chat: { kind: "bot" | "group"; id: string; name: string };
  at: string;
};

const newest = (a: TodoRow, b: TodoRow) => b.at.localeCompare(a.at);

export function todoRows(bots: readonly DashboardBot[], groups: readonly DashboardGroup[]): TodoRow[] {
  const row = (kind: "bot" | "group", reason: TodoRow["reason"], chat: DashboardBot | DashboardGroup): TodoRow => ({
    key: `${kind}:${chat.id}`,
    reason,
    chat: { kind, id: chat.id, name: chat.name },
    at: chat.updatedAt,
  });
  const waiting = bots.filter((bot) => bot.status === "waiting_input");
  const unread = bots.filter((bot) => bot.status !== "waiting_input" && bot.unread);
  return [
    ...waiting.map((bot) => row("bot", "waiting", bot)).sort(newest),
    ...[
      ...unread.map((bot) => row("bot", "unread", bot)),
      ...groups.filter((group) => group.unread).map((group) => row("group", "unread", group)),
    ].sort(newest),
  ];
}

export function rosterCounts(bots: readonly DashboardBot[], groups: readonly DashboardGroup[]) {
  return {
    waiting: bots.filter((bot) => bot.status === "waiting_input").length,
    working: bots.filter((bot) => bot.status === "running").length,
    unread: [...bots, ...groups].filter((chat) => chat.unread).length,
    assistants: bots.length,
  };
}
