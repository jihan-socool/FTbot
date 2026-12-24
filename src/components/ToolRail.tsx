import { MessagesSquare } from "lucide-react";
import type { CSSProperties } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

import { useDesktopCapabilities, windowFramed } from "./DesktopCapabilities";
import { useAutomationsNeedYou } from "./SidebarFooterNav";
import { useToolItems } from "./SidebarProfileMenu";
import type { SidebarMenuItem } from "./SidebarPopoverMenu";
import { hasCrossBotRunningWork } from "./SidebarBotActivity";
import { SidebarInboxRow } from "./SidebarInboxRow";
import { TOOL_RAIL_BUTTON } from "./SidebarSimpleTop";
import { ToolRailFoot } from "./ToolRailFoot";

// SAFETY: Electron's -webkit-app-region is not in React's CSSProperties type; the renderer accepts it as an inline style.
const DRAG = { WebkitAppRegion: "drag" } as CSSProperties, NO_DRAG = { WebkitAppRegion: "no-drag" } as CSSProperties;

/** Simple mode's places as icons down the window's edge, beside the sidebar: the chats, the Inbox, then every page, with
 * Connect apps, Settings and the account at its foot. A phone-width window has them in its own menu instead. */
export function ToolRail() {
  const chatShown = useStoreSelector((state) => state.activeView === "chat");
  const running = useStoreSelector((state) => hasCrossBotRunningWork(state.bots, state.pendingQueued, state.groups));
  const dispatch = useStoreDispatch();
  const { capabilities } = useDesktopCapabilities();
  const framed = windowFramed(capabilities), underLights = capabilities.windowChrome === "mac-inset" && !framed;
  const automationsNeedYou = useAutomationsNeedYou();
  const chats: SidebarMenuItem = { key: "chats", label: t("sidebar.nav.chats"), icon: <MessagesSquare />, active: chatShown, onSelect: () => dispatch({ type: "showChat" }) };
  const place = (item: SidebarMenuItem) => (
    <button
      key={item.key}
      type="button"
      data-tool-rail-item={item.key}
      aria-label={item.label}
      title={item.label}
      aria-current={item.active ? "page" : undefined}
      onClick={item.onSelect}
      style={NO_DRAG}
      className={cn(TOOL_RAIL_BUTTON, item.active && "bg-ink/[0.1] text-ink hover:bg-ink/[0.1]")}
    >
      {item.icon}
      {item.attention && <span aria-hidden="true" data-tool-rail-attention className="absolute end-1 top-1 size-2 rounded-full bg-danger" />}
    </button>
  );
  return (
    <nav
      data-tool-rail
      aria-label={t("sidebar.tools")}
      style={capabilities.windowChrome === "native" ? undefined : DRAG}
      className={cn(
        "flex w-14 shrink-0 flex-col items-center max-md:hidden",
        framed ? "bg-frame pt-1.5" : cn("border-e-[0.5px] border-edge bg-panel", underLights ? "pt-12" : "pt-3"),
      )}
    >
      <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto pb-2 [scrollbar-width:none]">
        {place(chats)}
        <div className="shrink-0 empty:hidden" style={NO_DRAG}><SidebarInboxRow look="rail" running={running} /></div>
        {useToolItems()({ automationsNeedYou }).map(place)}
      </div>
      <ToolRailFoot />
    </nav>
  );
}
