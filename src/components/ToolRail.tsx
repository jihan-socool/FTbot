import { MessagesSquare } from "lucide-react";
import type { CSSProperties } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

import { useDesktopCapabilities, windowFramed } from "./DesktopCapabilities";
import { useAutomationsNeedYou } from "./SidebarFooterNav";
import { useToolItems } from "./SidebarProfileMenu";
import type { SidebarMenuItem } from "./SidebarPopoverMenu";

// SAFETY: Electron's -webkit-app-region is not in React's CSSProperties type; the renderer accepts it as an inline style.
const DRAG = { WebkitAppRegion: "drag" } as CSSProperties, NO_DRAG = { WebkitAppRegion: "no-drag" } as CSSProperties;

/** Simple mode's places as icons down the window's edge, beside the sidebar: the chats, then every page. A phone-width
 * window has them in its own menu instead. */
export function ToolRail() {
  const chatShown = useStoreSelector((state) => state.activeView === "chat");
  const dispatch = useStoreDispatch();
  const { capabilities } = useDesktopCapabilities();
  const framed = windowFramed(capabilities), underLights = capabilities.windowChrome === "mac-inset" && !framed;
  const automationsNeedYou = useAutomationsNeedYou();
  const items: SidebarMenuItem[] = [
    { key: "chats", label: t("sidebar.nav.chats"), icon: <MessagesSquare size={16} />, active: chatShown, onSelect: () => dispatch({ type: "showChat" }) },
    ...useToolItems()({ automationsNeedYou }),
  ];
  return (
    <nav
      data-tool-rail
      aria-label={t("sidebar.tools")}
      style={capabilities.windowChrome === "native" ? undefined : DRAG}
      className={cn(
        "flex w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto pb-3 [scrollbar-width:none] max-md:hidden",
        framed ? "bg-frame pt-1.5" : cn("border-e-[0.5px] border-edge bg-panel", underLights ? "pt-12" : "pt-3"),
      )}
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          data-tool-rail-item={item.key}
          aria-label={item.label}
          title={item.label}
          aria-current={item.active ? "page" : undefined}
          onClick={item.onSelect}
          style={NO_DRAG}
          className={cn(
            "relative flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors duration-[120ms] motion-reduce:transition-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus",
            item.active ? "bg-ink/[0.1] text-ink" : "text-ink-secondary hover:bg-ink/[0.06] hover:text-ink",
          )}
        >
          {item.icon}
          {item.attention && <span aria-hidden="true" data-tool-rail-attention className="absolute end-1 top-1 size-2 rounded-full bg-danger" />}
        </button>
      ))}
    </nav>
  );
}
