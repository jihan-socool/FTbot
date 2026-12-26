import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { PERSON_FEATURES, type FeatureUseReport, type PersonFeatureCounts } from "../../shared/feature-use.ts";
import { writeFileAtomic } from "../atomic.ts";
import { createBotAbilityCounter } from "../bot-abilities.ts";
import { DATA_DIR, EVENTS_DIR } from "../config.ts";
import { fromPairedDevice, ownerOrAdmin } from "../request-auth.ts";
import { PASS, type RouteHandler } from "./table.ts";

const feature = z.enum(PERSON_FEATURES);
const count = z.object({ count: z.number().int().positive(), lastAt: z.number().int().nonnegative() });
/** A count saved under a name this version does not know is dropped, never the whole file. */
const counts = z.record(z.string(), count).transform((saved) =>
  Object.fromEntries(Object.entries(saved).filter(([name]) => feature.safeParse(name).success)) as PersonFeatureCounts);
const saved = z.object({ on: z.boolean(), person: counts });
const change = z.object({ on: z.boolean().optional(), person: counts.optional() }).strict();
const used = z.object({ feature }).strict();

type Saved = z.infer<typeof saved>;

/** GET /api/feature-use: which features the person and their bots have used, and how often. PUT turns the counting on or
 * off and replaces the person's counts (to clear them, or put them back). POST counts one use, only while it is on.
 * Security: names and counts only, never what was typed or opened, and only for the desktop app on this computer. */
export function createFeatureUseRoutes({ dataDir, eventsDir, now = Date.now }: { dataDir: string; eventsDir: string; now?: () => number }): RouteHandler {
  const file = join(dataDir, "feature-use.json");
  const botAbilities = createBotAbilityCounter(eventsDir);
  const read = (): Saved => {
    try { return saved.parse(JSON.parse(readFileSync(file, "utf8"))); } catch { return { on: false, person: {} }; }
  };
  const write = (next: Saved) => writeFileAtomic(file, `${JSON.stringify(next)}\n`, { mode: 0o600, durable: false });
  const report = async ({ on, person }: Saved): Promise<FeatureUseReport> => ({ here: true, on, person, bots: on ? await botAbilities() : {} });

  return async ({ req, res, path, method, auth, json, readBody }) => {
    if (path !== "/api/feature-use") return PASS;
    if (auth.kind !== "loopback" || !ownerOrAdmin(auth) || fromPairedDevice(req, auth)) {
      return json(res, 200, { here: false, on: false } satisfies FeatureUseReport);
    }
    if (method === "GET") return json(res, 200, await report(read()));
    if (method === "PUT") {
      const body = change.safeParse(await readBody(req, 64_000).catch(() => null));
      if (!body.success) return json(res, 400, { error: "Send on, person or both." });
      const next = { ...read(), ...body.data };
      write(next);
      return json(res, 200, await report(next));
    }
    if (method === "POST") {
      const body = used.safeParse(await readBody(req, 1_000).catch(() => null));
      if (!body.success) return json(res, 400, { error: "Send a known feature." });
      const current = read();
      if (current.on) {
        const before = current.person[body.data.feature];
        write({ on: true, person: { ...current.person, [body.data.feature]: { count: (before?.count ?? 0) + 1, lastAt: now() } } });
      }
      return json(res, 200, { on: current.on });
    }
    return json(res, 405, { error: "Use GET, PUT or POST." });
  };
}

export const featureUseRoutes = createFeatureUseRoutes({ dataDir: DATA_DIR, eventsDir: EVENTS_DIR });
