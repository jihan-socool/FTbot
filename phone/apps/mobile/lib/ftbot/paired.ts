import { useSyncExternalStore } from "react";
import { isPaired, subscribePaired } from "./presence";

/** Whether this iPhone talks to a paired FTbot computer instead of a Rakazo server. */
export const usePaired = () => useSyncExternalStore(subscribePaired, isPaired, isPaired);

/** The screens that work against a paired FTbot computer. Every other screen asks a Rakazo server for what it shows. */
export const PAIRED_ROUTES: ReadonlySet<string> = new Set([
  "/",
  "/chats",
  "/material",
  "/library",
  "/customer",
  "/inquiry-sources",
  "/follow-ups",
  "/workspace",
  "/thread",
  "/group-thread",
  "/search",
  "/routines",
  "/routine",
  "/routine-runs",
  "/bot-profile",
  "/bot-settings",
  "/new-bot",
  "/browser",
  "/image",
  "/share",
  "/pair",
  "/sign-in",
  "/account",
  "/general",
  "/computer-usage",
  "/computer-memory",
  "/language",
  "/app-icon",
]);

/** Where a paired phone goes instead of `pathname`: the pairing screen stands in for the server picker, any other
 * screen FTbot has no counterpart for goes home. Null when the screen works with FTbot. */
export function pairedRedirect(pathname: string): "/" | "/pair" | null {
  if (PAIRED_ROUTES.has(pathname)) return null;
  return pathname === "/server" ? "/pair" : "/";
}
