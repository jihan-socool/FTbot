// The Message Center on the client: one shared copy of its overview, for the bell's dot and the page, kept current by the
// "inbound" live frames.
import { useEffect, useSyncExternalStore } from "react";

import type { InboundOverview } from "../../shared/inbound-events";
import { t } from "@/lib/i18n";
import { listenLiveFrames } from "@/lib/live-events";
import { api } from "@/state/api";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

export interface InboundState { overview: InboundOverview | null; failed: boolean; /** Grows with every change on the server. */ revision: number }

const EMPTY: InboundState = { overview: null, failed: false, revision: 0 };
let state = EMPTY, started = false, loading: Promise<void> | null = null, again = false;
const listeners = new Set<() => void>();

function set(next: Partial<InboundState>): void {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export function startOfDay(daysBack = 0, now = new Date()): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack).getTime();
}

/** Reads it again; asked while a read is on its way, once more after it, so the last change is never missed. */
export function loadInbound(): Promise<void> {
  if (loading) { again = true; return loading; }
  loading = api<InboundOverview>(`/api/inbound?since=${startOfDay()}`)
    .then((overview) => set({ overview, failed: false }), () => set({ failed: true }))
    .finally(() => {
      loading = null;
      if (again) { again = false; void loadInbound(); }
    });
  return loading;
}

function changed(): void {
  set({ revision: state.revision + 1 });
  void loadInbound();
}

function start(): void {
  if (started) return;
  started = true;
  listenLiveFrames({ onFrame: (frame) => { if (frame.kind === "inbound") changed(); }, onMissedFrames: changed });
  const nextDay = () => setTimeout(() => { changed(); nextDay(); }, startOfDay(-1) - Date.now() + 1_000);
  nextDay();
  void loadInbound();
}

/** Only this computer's own window has it: a Cloud, a team and a window onto another computer don't. */
export function useInboundHere(): boolean {
  const elsewhere = useStoreSelector((store) => Boolean(store.config?.team || store.config?.cloudHome));
  return !elsewhere && !(typeof window !== "undefined" && window.ogb?.remoteClient?.active);
}

export function useInbound(on = true): InboundState {
  useEffect(() => { if (on) start(); }, [on]);
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => state, () => EMPTY);
}

/** The bell: lit while a message waits unseen, and then it opens the latest one. Null where there is no Message Center. */
export function useMessageBell(): { lit: boolean; label: string; open: () => void } | null {
  const here = useInboundHere(), { overview } = useInbound(here), dispatch = useStoreDispatch();
  if (!here) return null;
  const latest = overview?.unseen.latest ?? null;
  return { lit: latest !== null, label: t(latest === null ? "messages.title" : "messages.bell.new"), open: () => dispatch({ type: "showMessages", ...(latest === null ? {} : { open: latest }) }) };
}
