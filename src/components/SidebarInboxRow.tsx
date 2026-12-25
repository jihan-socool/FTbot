// The one way into the Inbox, on every plan and with no account: a row at the top of the sidebar shaped like a bot's, or an
// icon on Simple's icon rail, with what waits on the person as its count and a dot while any bot is at work. The row stays
// when nothing waits, with no count; the rail's icon is there only while something waits, or while the Inbox is open.
import { Inbox } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { closeInbox, openInbox, useInboxPanel, useInboxSupport, useInboxView } from "@/state/inbox";
import { useStore } from "@/state/store";
import { useTeamPeople } from "@/state/team-people";
import { TOOL_RAIL_BUTTON } from "./SidebarSimpleTop";
import { inboxFixes, waitingCount } from "./inbox/inbox-view";
import { inboxAttentionEntries, unreadConversations } from "./inbox/InboxActive";

export function SidebarInboxRow({ look, running, onOpened }: {
  /** `icons`: among the sidebar's avatars. `large`: Simple's row on a phone. `rail`: on Simple's icon rail. */
  look: "row" | "large" | "icons" | "rail";
  running: boolean;
  onOpened?: () => void;
}) {
  const support = useInboxSupport();
  const view = useInboxView();
  const { state } = useStore();
  const team = useTeamPeople();
  const { open } = useInboxPanel();
  if (support === "no") return null;
  const waiting = waitingCount(view) + inboxFixes(team?.needsYou, view).length;
  if (look === "rail" && waiting === 0 && !open) return null;
  // Beside the rail the list has its own Unread tab.
  const count = look === "rail" ? waiting : waiting + unreadConversations(inboxAttentionEntries(state, view), view);
  const shown = count > 9 ? "9+" : String(count);
  const label = count > 0 ? t("inbox.row.count", { count }) : t("inbox.panel.title");
  const toggle = () => {
    if (open) closeInbox();
    else { openInbox(); onOpened?.(); }
  };
  const icons = look === "icons" || look === "rail";
  const dot = running && <span data-inbox-running="" aria-hidden="true" className={cn("absolute -bottom-0.5 -right-0.5 rounded-full border-2 border-panel bg-success", look === "icons" ? "size-3" : "size-2.5", look === "rail" && "bottom-1 right-1 border-frame")} />;
  if (icons) {
    return (
      <button type="button" data-sidebar-inbox={count} aria-label={label} title={label} aria-pressed={open} onClick={toggle}
        className={look === "rail" ? cn(TOOL_RAIL_BUTTON, open && "bg-ink/[0.1] text-ink hover:bg-ink/[0.1]")
          : cn("relative mx-auto mb-1 flex size-[46px] shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus", open && "bg-raised text-ink")}>
        <Inbox size={20} aria-hidden="true" />
        {count > 0 && <span aria-hidden="true" data-inbox-count className={cn("absolute flex min-w-4 items-center justify-center rounded-full bg-warning px-0.5 text-[10px] font-semibold leading-4 text-panel", look === "rail" ? "end-0.5 top-0.5" : "-right-0.5 -top-0.5")}>{shown}</span>}
        {dot}
      </button>
    );
  }
  return (
    <div className="px-3 pb-1">
      <button type="button" data-sidebar-inbox={count} aria-label={label} title={label} aria-pressed={open} onClick={toggle}
        className={cn("flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-raised/60 focus-visible:ring-2 focus-visible:ring-accent/60")}>
        <span className={cn("relative grid shrink-0 place-items-center rounded-full", open ? "bg-ink/[0.16] text-ink" : "bg-raised text-ink-secondary", look === "large" ? "size-9" : "size-8")}>
          <Inbox size={16} aria-hidden="true" />
          {dot}
        </span>
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium leading-5 text-ink">{t("inbox.panel.title")}</span>
        {count > 0 && <span aria-hidden="true" data-inbox-count className="shrink-0 rounded-full bg-warning px-1.5 text-[11px] font-semibold tabular-nums text-panel">{shown}</span>}
      </button>
    </div>
  );
}
