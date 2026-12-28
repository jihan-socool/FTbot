// Wires the inbound listener into this server. Until the person saves one there is no inbound.db and nothing runs.
import { existsSync } from "node:fs";
import { join } from "node:path";

import type { InboundHold, InboundListener } from "../../shared/inbound-events.ts";
import type { RoutineRun } from "../routines.ts";
import type { RouteHandler } from "../routes/table.ts";
import { createInboundListener, isInboundRun, type InboundListenerDeps, type InboundListenerService } from "./listener.ts";
import { createInboundRoutes } from "./routes.ts";
import { simulatedSource, type InboundSources } from "./source.ts";
import { openInboundStore } from "./store.ts";

const SOURCES: InboundSources = { simulated: simulatedSource };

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

export function createInboundHost({ dataDir, unavailable, sources = SOURCES, ...deps }: InboundHostDeps): InboundHost {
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
