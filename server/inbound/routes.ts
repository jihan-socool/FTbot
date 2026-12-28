// /api/inbound-listener for the people who run this server (request-auth.ts gives these routes the admin scope).
import type { InboundListenerService } from "./listener.ts";
import { InboundError, inboundListenerInputSchema, NO_LISTENER } from "./listener.ts";
import { PASS, type RouteHandler } from "../routes/table.ts";

const BASE = "/api/inbound-listener";
const MAX_BODY = 64_000;

export interface InboundRouteDeps {
  /** Why this server has no listener; null when it can have one. */
  unavailable: string | null;
  existing(): InboundListenerService | null;
  make(): InboundListenerService;
}

export function createInboundRoutes(deps: InboundRouteDeps): RouteHandler {
  return async ({ req, res, path, method, json, readBody }) => {
    if (path !== BASE && !path.startsWith(`${BASE}/`)) return PASS;
    if (deps.unavailable) return json(res, 404, { error: deps.unavailable });
    const body = async (): Promise<unknown> => {
      try { return await readBody(req, MAX_BODY); } catch { throw new InboundError("Send valid JSON.", 400); }
    };
    const route = `${method} ${path.slice(BASE.length)}`;
    try {
      if (route === "PUT ") {
        const parsed = inboundListenerInputSchema.safeParse(await body());
        if (!parsed.success) return json(res, 400, { error: `${parsed.error.issues[0]?.path.join(".") || "listener"}: ${parsed.error.issues[0]?.message ?? "not valid"}` });
        const listener = deps.make();
        listener.save(parsed.data);
        return json(res, 200, listener.snapshot());
      }
      const listener = deps.existing();
      if (route === "GET ") return json(res, 200, listener?.snapshot() ?? NO_LISTENER);
      if (!listener) return json(res, 404, { error: "No inbound listener is set up." });
      switch (route) {
        case "DELETE ": return listener.remove() ? json(res, 200, { ok: true }) : json(res, 404, { error: "No inbound listener is set up." });
        case "POST /start": listener.start(); return json(res, 200, listener.snapshot());
        case "POST /pause": listener.pause(); return json(res, 200, listener.snapshot());
        case "POST /events": {
          const event = await body();
          // Only the source itself reports what a real account received.
          if (listener.snapshot().listener?.source !== "simulated") return json(res, 409, { error: "Only a simulated account takes events here." });
          return json(res, 202, listener.accept(event));
        }
        default: return json(res, 404, { error: "Not found." });
      }
    } catch (error) {
      if (!(error instanceof InboundError)) throw error;
      return json(res, error.status, { error: error.message });
    }
  };
}
