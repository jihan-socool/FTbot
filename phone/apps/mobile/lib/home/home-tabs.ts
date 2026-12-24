import { useSyncExternalStore } from "react";

export type HomeTab = "board" | "content" | "ai";

type State = { computer: string | null; tab: HomeTab; assistantsOpen: boolean };

let state: State = { computer: null, tab: "board", assistantsOpen: false };
const listeners = new Set<() => void>();

function update(next: Partial<State>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export const homeTab = (computer: string): HomeTab => (state.computer === computer ? state.tab : "board");

export const setHomeTab = (computer: string, tab: HomeTab) => update({ computer, tab });

export const setAssistantsOpen = (assistantsOpen: boolean) => update({ assistantsOpen });

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHomeTab(computer: string): HomeTab {
  const read = () => homeTab(computer);
  return useSyncExternalStore(subscribe, read, read);
}

export function useAssistantsOpen(): boolean {
  const read = () => state.assistantsOpen;
  return useSyncExternalStore(subscribe, read, read);
}

export const MAIN_CHAT_ENTRY = "main";

export const mainChatRoute = (bot: { id: string; name: string }) => ({
  pathname: "/thread" as const,
  params: { botId: bot.id, name: bot.name, entry: MAIN_CHAT_ENTRY },
});
