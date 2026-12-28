// Wires the inbound listener into this server. Until the person saves one there is no inbound.db and nothing runs.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { InboundHold, InboundListener } from "../../shared/inbound-events.ts";
import { writeFileAtomic } from "../atomic.ts";
import type { RoutineRun } from "../routines.ts";
import type { RouteHandler } from "../routes/table.ts";
import { createInboundListener, isInboundRun, type InboundListenerDeps, type InboundListenerService } from "./listener.ts";
import { createInboundRoutes } from "./routes.ts";
import { RELTTK_TIMING, relttkSource, type RelttkTiming } from "./relttk.ts";
import { simulatedSource, type InboundSources } from "./source.ts";
import { openInboundStore } from "./store.ts";

/** Holds full control of a TikTok account: never logged, answered or backed up (workspace-backup-policy.ts). */
const RELTTK_TOKEN_FILE = "relttk-token";

function sourcesFor(dataDir: string): InboundSources {
  const file = join(dataDir, RELTTK_TOKEN_FILE), scale = Number(process.env.OMB_INBOUND_TIME_SCALE) || 1;
  const timing = Object.fromEntries(Object.entries(RELTTK_TIMING).map(([name, ms]) => [name, name === "requestMs" ? ms : ms * scale])) as unknown as RelttkTiming;
  return {
    simulated: simulatedSource,
    relttk: {
      ...relttkSource({ timing, token: () => { try { return readFileSync(file, "utf8").trim() || null; } catch { return null; } } }),
      keepToken: (token) => (token ? writeFileAtomic(file, token, { mode: 0o600 }) : rmSync(file, { force: true })),
    },
  };
}

export interface InboundHostDeps extends Omit<InboundListenerDeps, "store" | "sources"> {
  dataDir: string;
  /** Why this server has no listener (a Cloud); null on the person's own computer. */
  unavailable: string | null;
  sources?: InboundSources;
}

export interface InboundHost {
  routes: RouteHandler;
  /** The listener once the person has ever saved one. */
  existing(): InboundListenerService | null;
  open(): void;
  close(): void;
  runRefusal(run: Pick<RoutineRun, "webhookId">): string | null;
  runChanged(run: RoutineRun): void;
}

export function createInboundHost({ dataDir, unavailable, sources = sourcesFor(dataDir), ...deps }: InboundHostDeps): InboundHost {
  let service: InboundListenerService | null = null;
  let up = false;
  const make = (): InboundListenerService => {
    if (!service) {
      service = createInboundListener({ ...deps, sources, store: openInboundStore(dataDir) });
      if (up) service.open();
    }
    return service;
  };
  const existing = () => service ?? (!unavailable && existsSync(join(dataDir, "inbound.db")) ? make() : null);
  return {
    routes: createInboundRoutes({ unavailable, existing, make }),
    existing,
    open: () => { if (up) return; up = true; if (service) service.open(); else existing(); },
    close: () => { up = false; service?.close(); },
    runRefusal: (run) => (isInboundRun(run) ? existing()?.runRefusal(run) ?? null : null),
    runChanged: (run) => { if (isInboundRun(run)) existing()?.runChanged(run); },
  };
}

/** What waits, and why, in one line for the person. */
export const heldLine = (listener: InboundListener, hold: InboundHold): string =>
  `Messages to ${listener.accountName ?? listener.accountId} are waiting. ${hold.text}`;
