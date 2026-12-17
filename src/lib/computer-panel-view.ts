export type ComputerPanelView = "computer" | "android" | "browser" | "routines" | "files" | "data" | "terminal";

type PanelTabsContext = { advanced: boolean; androidConnected: boolean; terminal?: boolean };

export function computerPanelTabs({ advanced, androidConnected, terminal = false }: PanelTabsContext): ComputerPanelView[] {
  const android = androidConnected ? (["android"] as const) : [];
  const shell = terminal ? (["terminal"] as const) : [];
  return advanced
    ? ["computer", "routines", ...android, "browser", "data", ...shell]
    : ["computer", ...android, "browser", "data", "files", ...shell];
}

export function resolveComputerPanelView(view: ComputerPanelView, context: PanelTabsContext): ComputerPanelView {
  return computerPanelTabs(context).includes(view) ? view : "computer";
}

export function computerPanelLayout(stored: ComputerPanelView, context: PanelTabsContext): { panelTabs: ComputerPanelView[]; panelView: ComputerPanelView } {
  const panelTabs = computerPanelTabs(context);
  return { panelTabs, panelView: panelTabs.includes(stored) ? stored : "computer" };
}

const STORAGE_PREFIX = "omb-computer-panel-view";

function storageKey(botId: string): string {
  return `${STORAGE_PREFIX}:${botId}`;
}

export function readComputerPanelView(
  botId: string,
  storage: Pick<Storage, "getItem"> = localStorage,
): ComputerPanelView {
  try {
    const value = storage.getItem(storageKey(botId));
    if (value === "android" || value === "browser" || value === "routines" || value === "files" || value === "data" || value === "terminal") return value;
  } catch {
  }
  return "computer";
}

export function writeComputerPanelView(
  botId: string,
  view: ComputerPanelView,
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  try {
    storage.setItem(storageKey(botId), view);
  } catch {
  }
}
