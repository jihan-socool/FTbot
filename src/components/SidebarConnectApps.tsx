import { Puzzle } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "@/lib/cn";
import { preloadConnectedApps } from "@/lib/connected-apps";
import { t } from "@/lib/i18n";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

import { TOOL_RAIL_BUTTON } from "./SidebarSimpleTop";

/** Whether any app is connected, read again whenever the Apps page closes. */
function useAnyAppConnected(pluginsOpen: boolean): boolean {
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (pluginsOpen) return;
    let alive = true;
    void preloadConnectedApps()
      .then((inventory) => { if (alive) setConnected(Object.values(inventory.services).some((status) => status.connected)); })
      .catch(() => {});
    return () => { alive = false; };
  }, [pluginsOpen]);
  return connected;
}

/** The way into the Apps page, on Simple's icon rail. */
export function SidebarConnectApps() {
  const pluginsOpen = useStoreSelector((state) => state.pluginsOpen);
  const dispatch = useStoreDispatch();
  const label = useAnyAppConnected(pluginsOpen) ? t("sidebar.nav.apps") : t("sidebar.connectApps");
  return (
    <button
      type="button"
      data-tour="nav-apps"
      data-sidebar-nav="apps"
      aria-pressed={pluginsOpen}
      aria-label={label}
      title={label}
      onClick={() => dispatch({ type: "togglePlugins", open: true })}
      className={cn(TOOL_RAIL_BUTTON, pluginsOpen && "bg-ink/[0.1] text-ink hover:bg-ink/[0.1]")}
    >
      <Puzzle aria-hidden="true" />
    </button>
  );
}
