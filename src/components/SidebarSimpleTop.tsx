import { Search, X } from "lucide-react";
import { useRef, type ReactNode } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { ELEVATED_CONTROL, ELEVATED_HOVER, ELEVATED_TINT } from "./elevated";

/** Keyboard focus on a Simple row or tile: the focus ring drawn inside its edge. */
export const SIMPLE_ROW_FOCUS = "focus-visible:outline-2 focus-visible:-outline-offset-2! focus-visible:outline-focus";

const SIMPLE_TOP = "flex size-9 shrink-0 items-center justify-center rounded-full text-ink/90";
const SIMPLE_TOP_FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
export const SIMPLE_TOP_BUTTON = `${SIMPLE_TOP} ${ELEVATED_CONTROL} ${ELEVATED_HOVER} ${SIMPLE_TOP_FOCUS}`;
/** The same round control for the button of the window's rail, which is shown most of the time: its aria-expanded never
 * wears the tint of an open menu. */
export const SIMPLE_TOP_TOGGLE = `${SIMPLE_TOP} ${ELEVATED_CONTROL} ${ELEVATED_TINT} ${SIMPLE_TOP_FOCUS}`;

/** An icon of the window's icon rail (ToolRail), its places and its foot alike. */
export const TOOL_RAIL_BUTTON = "relative flex size-10 shrink-0 items-center justify-center rounded-xl text-ink-secondary transition-colors duration-[120ms] hover:bg-ink/[0.06] hover:text-ink motion-reduce:transition-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus [&>svg]:size-5";

/** The round control at either end of the phone bot list's top row. */
export const PHONE_TOP_BUTTON = "flex size-10 shrink-0 items-center justify-center rounded-full border border-hairline bg-card text-ink hover:bg-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

export const SIMPLE_RAIL_BUTTON = "flex size-9 shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-raised/60 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/** Search at the top of Simple's sidebar on a computer: always there, filling the room beside New.
 * `children` sits at its end, as the list's filter does. */
export function SidebarSearchPill({ query, onQuery, autoFocus = false, children }: { query: string; onQuery: (query: string) => void; autoFocus?: boolean; children?: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div data-sidebar-search-pill className={cn("flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full ps-3 pe-1.5 text-ink-secondary focus-within:ring-focus", ELEVATED_CONTROL)}>
      <Search size={16} aria-hidden="true" className="shrink-0" />
      <input
        ref={input}
        autoFocus={autoFocus}
        dir={query ? "auto" : undefined}
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          if (query) onQuery("");
          else event.currentTarget.blur();
        }}
        placeholder={t("sidebar.search")}
        aria-label={t("sidebar.searchAria")}
        className="min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-ink-tertiary focus:outline-none"
      />
      {query && <button
        type="button"
        onClick={() => { onQuery(""); input.current?.focus(); }}
        aria-label={t("sidebar.searchClose")}
        title={t("sidebar.searchClose")}
        className="flex size-6 shrink-0 items-center justify-center rounded-full text-ink-tertiary hover:bg-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
      >
        <X size={14} aria-hidden="true" />
      </button>}
      {children}
    </div>
  );
}
