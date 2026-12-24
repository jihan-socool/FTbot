import { Settings } from "lucide-react";
import type { CSSProperties } from "react";

import { t } from "@/lib/i18n";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

import { openArchivedBots } from "./archived-bots-open";
import { useCloudOwner } from "./CloudOwner";
import { SidebarConnectApps } from "./SidebarConnectApps";
import { SidebarPlaceStatus, useSimplePlace } from "./SidebarFooter";
import { SidebarProfileMenu, useSimpleAccount } from "./SidebarProfileMenu";
import { TOOL_RAIL_BUTTON } from "./SidebarSimpleTop";
import { UpdateIndicator } from "./UpdateIndicator";

// SAFETY: Electron's -webkit-app-region is not in React's CSSProperties type; the renderer accepts it as an inline style.
const NO_DRAG = { WebkitAppRegion: "no-drag" } as CSSProperties;

/** The icon rail's foot: Connect apps, an update while one waits, Settings and the account. */
export function ToolRailFoot() {
  const cloudHome = useStoreSelector((state) => state.config?.cloudHome === true);
  const archivedCount = useStoreSelector((state) => state.bots.filter((bot) => bot.hidden && !bot.movedTo).length);
  const dispatch = useStoreDispatch();
  const place = useSimplePlace();
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const account = useSimpleAccount(place, useCloudOwner(cloudHome), remoteClient ? undefined : { count: archivedCount, open: openArchivedBots });
  const settings = t("sidebar.menu.settings");
  return (
    <div data-tool-rail-foot="" style={NO_DRAG} className="relative flex w-full shrink-0 flex-col items-center gap-1 pb-3 pt-1">
      <SidebarConnectApps />
      <UpdateIndicator />
      <button type="button" data-tool-rail-settings="" aria-label={settings} title={settings} onClick={() => dispatch({ type: "toggleAppSettings", open: true })} className={TOOL_RAIL_BUTTON}>
        <Settings aria-hidden="true" />
      </button>
      <div aria-hidden="true" className="my-1.5 h-px w-7 bg-hairline/70" />
      <SidebarProfileMenu simple={account} />
      {place.error && <SidebarPlaceStatus place={place} className="absolute bottom-3 start-full z-40 ms-2 w-56 rounded-md bg-menu px-2 py-1 leading-4 shadow-lg" />}
    </div>
  );
}
