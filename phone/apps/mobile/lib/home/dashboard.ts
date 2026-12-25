import type { MobileGroup } from "../api/mobile-types";
import type { PairedBot } from "../ftbot/roster";
import type { WaitingAsk } from "../ftbot/waiting-asks";

export type DayPart = "morning" | "afternoon" | "evening";

export function dayPart(hour: number): DayPart {
  if (hour >= 5 && hour < 12) return "morning";
  return hour >= 12 && hour < 18 ? "afternoon" : "evening";
}

type DashboardBot = Pick<PairedBot, "id" | "name" | "color" | "status" | "unread" | "updatedAt"> & { threadId?: string };
type DashboardGroup = Pick<MobileGroup, "id" | "name" | "unread" | "updatedAt"> & { threadId?: string };

export type TodoRow = {
  key: string;
  reason: "waiting" | "unread";
  chat: { kind: "bot" | "group"; id: string; name: string };
  at: string;
  /** What the conversation asks, when the computer said. */
  ask?: Pick<WaitingAsk, "text" | "approve">;
};

const newest = (a: TodoRow, b: TodoRow) => b.at.localeCompare(a.at);

export function todoRows(
  bots: readonly DashboardBot[],
  groups: readonly DashboardGroup[],
  asks: readonly WaitingAsk[] = [],
): TodoRow[] {
  const askIn = new Map(asks.map((ask) => [ask.threadId, ask]));
  const askOf = (chat: DashboardBot | DashboardGroup) => (chat.threadId ? askIn.get(chat.threadId) : undefined);
  const row = (kind: "bot" | "group", reason: TodoRow["reason"], chat: DashboardBot | DashboardGroup): TodoRow => {
    const ask = reason === "waiting" ? askOf(chat) : undefined;
    return {
      key: `${kind}:${chat.id}`,
      reason,
      chat: { kind, id: chat.id, name: chat.name },
      at: ask ? new Date(ask.at).toISOString() : chat.updatedAt,
      ...(ask ? { ask } : {}),
    };
  };
  const asking = groups.filter(askOf);
  const waiting = bots.filter((bot) => bot.status === "waiting_input");
  const unread = bots.filter((bot) => bot.status !== "waiting_input" && bot.unread);
  return [
    ...[
      ...waiting.map((bot) => row("bot", "waiting", bot)),
      ...asking.map((group) => row("group", "waiting", group)),
    ].sort(newest),
    ...[
      ...unread.map((bot) => row("bot", "unread", bot)),
      ...groups.filter((group) => group.unread && !askOf(group)).map((group) => row("group", "unread", group)),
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
