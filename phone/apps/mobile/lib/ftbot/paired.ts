import { useSyncExternalStore } from "react";
import { isPaired, subscribePaired } from "./presence";

/** Whether this iPhone talks to a paired FTbot computer instead of a Rakazo server. */
export const usePaired = () => useSyncExternalStore(subscribePaired, isPaired, isPaired);

/** The screens that work against a paired FTbot computer. Every other screen asks a Rakazo server for what it shows. */
export const PAIRED_ROUTES: ReadonlySet<string> = new Set([
  "/",
  "/thread",
  "/group-thread",
  "/search",
  "/routines",
  "/routine",
  "/routine-runs",
  "/bot-profile",
  "/bot-settings",
  "/browser",
  "/image",
  "/share",
  "/pair",
  "/account",
  "/general",
  "/computer-models",
  "/computer-usage",
  "/computer-memory",
  "/language",
  "/app-icon",
]);

/** Where a paired phone goes instead of `pathname`: home, from a screen FTbot has no counterpart for. Null when the
 * screen works with FTbot. */
export const pairedRedirect = (pathname: string): "/" | null => (PAIRED_ROUTES.has(pathname) ? null : "/");
