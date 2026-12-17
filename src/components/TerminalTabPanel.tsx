import { lazy, Suspense } from "react";
import { cn } from "@/lib/cn";
import { TAB_PANEL_FOCUS, tabPanelProps } from "./computer-panel-tabs";

const BotTerminalPane = lazy(() => import("./BotTerminalPane").then((module) => ({ default: module.BotTerminalPane })));

export function TerminalTabPanel({ botId, botName }: { botId: string; botName: string }) {
  return (
    <div {...tabPanelProps("terminal")} className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", TAB_PANEL_FOCUS)}>
      <Suspense fallback={null}>
        <BotTerminalPane botId={botId} botName={botName} />
      </Suspense>
    </div>
  );
}
