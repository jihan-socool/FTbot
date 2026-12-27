import { useSyncExternalStore } from "react";
import type { OpenStage } from "./business";

export type HomeTab = "home" | "content" | "customers" | "business" | "ai";
export type CustomerFilter = "all" | OpenStage;

type State = { computer: string | null; tab: HomeTab; customerFilter: CustomerFilter; assistantsOpen: boolean };

let state: State = { computer: null, tab: "home", customerFilter: "all", assistantsOpen: false };
const listeners = new Set<() => void>();

function update(next: Partial<State>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export const homeTab = (computer: string): HomeTab => (state.computer === computer ? state.tab : "home");

export const setHomeTab = (computer: string, tab: HomeTab) => update({ computer, tab });

export const setCustomerFilter = (customerFilter: CustomerFilter) => update({ customerFilter });

export const setAssistantsOpen = (assistantsOpen: boolean) => update({ assistantsOpen });

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function useHomeState<T>(read: () => T): T {
  return useSyncExternalStore(subscribe, read, read);
}

export const useHomeTab = (computer: string): HomeTab => useHomeState(() => homeTab(computer));
export const useCustomerFilter = (): CustomerFilter => useHomeState(() => state.customerFilter);
export const useAssistantsOpen = (): boolean => useHomeState(() => state.assistantsOpen);

export const MAIN_CHAT_ENTRY = "main";

export const mainChatRoute = (bot: { id: string; name: string }) => ({
  pathname: "/thread" as const,
  params: { botId: bot.id, name: bot.name, entry: MAIN_CHAT_ENTRY },
});
