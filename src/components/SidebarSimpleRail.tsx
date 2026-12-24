import { SidebarPlaceStatus, useSimplePlace } from "./SidebarFooter";

export function SidebarRailSeparator() {
  return <div aria-hidden="true" data-sidebar-rail-separator="" className="mx-auto my-1.5 h-px w-8 shrink-0 bg-hairline/70" />;
}

/** The place's status beside the sidebar's column of avatars; the account and Connect apps are on the icon rail. */
export function SimpleRailFooter() {
  return (
    <div data-sidebar-rail-footer="" className="relative">
      <SidebarPlaceStatus place={useSimplePlace()} className="absolute bottom-3 left-full z-40 ml-2 w-56 rounded-md bg-menu px-2 py-1 text-[12px] leading-4 shadow-lg" />
    </div>
  );
}
