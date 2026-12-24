import { Check, ListFilter } from "lucide-react";
import { useState } from "react";

import { botShowsUnread } from "@/lib/bot-unread";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { AppState, Bot, Group } from "@/state/store";

import { sidebarBotStatus } from "./SidebarBotActivity";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";
import { useUnreadHold } from "./unread-notice";

export type SidebarListTab = "all" | "unread";
export interface SidebarListChoice { tab: SidebarListTab; kind: "all" | "bots" | "rooms"; working: boolean }

const EVERYTHING: SidebarListChoice = { tab: "all", kind: "all", working: false };
const KINDS = [["all", "sidebar.list.allChats"], ["bots", "sidebar.section.bots"], ["rooms", "sidebar.section.channels"]] as const;

type Listed = Pick<AppState, "activeView" | "selectedId" | "newChat" | "pendingQueued">;

/** Which conversations Simple's list shows: its All and Unread tabs and the filter in its search field. `off` (Advanced,
 * the phone, the column of avatars, a search) lists everything and keeps the choice. */
export function useSidebarListFilter({ state, bots, rooms, off }: { state: Listed; bots: readonly Bot[]; rooms: readonly Group[]; off: boolean }) {
  const [choice, setChoice] = useState(EVERYTHING);
  const openId = state.activeView === "chat" ? state.selectedId : null;
  const botHold = useUnreadHold(openId, bots, state.newChat?.botId), roomHold = useUnreadHold(openId, rooms);
  const { tab, kind, working } = off ? EVERYTHING : choice;
  return {
    choice,
    setChoice,
    botHold,
    narrowed: tab !== "all" || kind !== "all" || working,
    showsBot: (bot: Bot) => kind !== "rooms" && (tab === "all" || botShowsUnread(bot) || bot.id === botHold?.id)
      && (!working || sidebarBotStatus(bot, state.pendingQueued).working),
    showsRoom: (room: Group) => kind !== "bots" && (tab === "all" || room.unread || room.id === roomHold?.id)
      && (!working || Boolean(room.busyBotId) || Boolean(room.working)),
  };
}

type Props = { choice: SidebarListChoice; onChoice: (choice: SidebarListChoice) => void };

export function SidebarListTabs({ choice, onChoice }: Props) {
  return (
    <div role="group" aria-label={t("sidebar.list.label")} data-sidebar-list-tabs="" className="flex items-center gap-4 px-4 pb-1.5">
      {(["all", "unread"] as const).map((tab) => (
        <button key={tab} type="button" data-sidebar-list-tab={tab} aria-pressed={choice.tab === tab} onClick={() => onChoice({ ...choice, tab })}
          className={cn("relative h-8 text-[13px] font-medium leading-[18px] transition-colors duration-[120ms] motion-reduce:transition-none",
            choice.tab === tab ? "text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-ink" : "text-ink-secondary hover:text-ink")}>
          {t(tab === "all" ? "sidebar.list.all" : "sidebar.section.unread")}
        </button>
      ))}
    </div>
  );
}

export function SidebarFilterButton({ choice, onChoice }: Props) {
  const on = choice.kind !== "all" || choice.working;
  const mark = (chosen: boolean) => (chosen ? <Check size={16} /> : <span className="size-4" />);
  const items: SidebarMenuItem[] = [
    ...KINDS.map(([kind, label]) => ({ key: kind, label: t(label), icon: mark(choice.kind === kind), checked: choice.kind === kind, keepOpen: true, onSelect: () => onChoice({ ...choice, kind }) })),
    { key: "working", label: t("chat.activity.working"), icon: mark(choice.working), checked: choice.working, keepOpen: true, separatorBefore: true, onSelect: () => onChoice({ ...choice, working: !choice.working }) },
  ];
  const label = t(on ? "sidebar.list.filterOn" : "sidebar.list.filter");
  return (
    <SidebarPopoverMenu items={items} ariaLabel={t("sidebar.list.filter")} align="end" triggerLabel={label} triggerTitle={label}
      triggerClassName="flex size-7 shrink-0 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-ink/[0.06] hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus motion-reduce:transition-none"
      renderTrigger={() => <span data-sidebar-filter={on ? "on" : "off"} className={cn("relative flex", on && "text-ink")}>
        <ListFilter size={16} aria-hidden="true" />
        {on && <span aria-hidden="true" className="absolute -end-0.5 -top-0.5 size-1.5 rounded-full bg-accent" />}
      </span>} />
  );
}

/** In place of the list when nothing matches: an empty Unread says so, a filter offers to be cleared. */
export function SidebarListEmpty({ choice, onChoice }: Props) {
  const filtered = choice.kind !== "all" || choice.working;
  return (
    <div data-sidebar-list-empty="" className="flex flex-col items-center gap-2 px-3 py-6 text-center text-[13px] text-ink-secondary">
      <p>{t(filtered ? "sidebar.list.noMatch" : "sidebar.list.noUnread")}</p>
      {filtered && <button type="button" className="ui-button ui-button-sm" onClick={() => onChoice({ ...EVERYTHING, tab: choice.tab })}>{t("sidebar.list.clear")}</button>}
    </div>
  );
}
