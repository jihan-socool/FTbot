import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { TIKTOK_AGES, TIKTOK_EVERY_HOURS, TIKTOK_GOALS, TIKTOK_MAX_RUN_DAYS, type TikTokGoal, type TikTokSettings, type TikTokStatus } from "../../shared/tiktok.ts";
import { writeFileAtomic } from "../atomic.ts";

const id = z.string().trim().min(1).max(128);
const name = z.string().max(200);
const timeZone = z.string().max(64).refine((zone) => { try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; } catch { return false; } });
const unique = <T>(list: T[]): T[] => [...new Set(list)];

/** What the setup may change. The creator and the advertiser are chosen through their own routes, which check them. */
export const settingsPatchSchema = z.object({
  on: z.boolean(),
  goal: z.enum(TIKTOK_GOALS as [TikTokGoal, ...TikTokGoal[]]),
  markets: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).max(20).transform(unique),
  ages: z.array(z.enum(TIKTOK_AGES)).min(1).transform(unique),
  runDays: z.number().int().min(1).max(TIKTOK_MAX_RUN_DAYS),
  everyHours: z.number().refine((hours) => (TIKTOK_EVERY_HOURS as readonly number[]).includes(hours)),
  timeZone,
  analystBotId: id.nullable(),
}).partial().strict();
export type TikTokSettingsPatch = z.infer<typeof settingsPatchSchema>;

const fileSchema = z.object({
  version: z.literal(1),
  endpoint: z.enum(["layer", "flat"]),
  settings: z.object({
    on: z.boolean(), goal: z.enum(TIKTOK_GOALS as [TikTokGoal, ...TikTokGoal[]]), markets: z.array(z.string()), ages: z.array(z.string()),
    runDays: z.number(), everyHours: z.number(), timeZone, analystBotId: id.optional(),
    creator: z.object({ id, name }).optional(), advertiser: z.object({ id, name, currency: z.string() }).optional(),
  }),
  /** Whoever turned it on: only they are asked, and only they can approve. */
  operator: z.string().max(400).optional(),
  routineId: z.string().max(512).optional(),
  scan: z.object({ at: z.number(), outcome: z.enum(["quiet", "asked", "failed"]), trouble: z.enum(["social-sign-in", "social-unreachable", "no-main-bot", "analysis-failed"]).optional() }).optional(),
});
type SettingsFile = z.infer<typeof fileSchema>;
export type TikTokConfig = Omit<SettingsFile, "version" | "settings" | "scan"> & { settings: TikTokSettings; scan?: Omit<TikTokStatus["scan"], "nextAt"> };

export function openTikTokSettings(dataDir: string, hostTimeZone: () => string | undefined) {
  const file = join(dataDir, "tiktok.json");
  const fresh = (): TikTokConfig => ({
    endpoint: "layer",
    settings: { on: false, goal: "views", markets: [], ages: [...TIKTOK_AGES], runDays: 3, everyHours: 6, timeZone: hostTimeZone() ?? "UTC" },
  });
  let config: TikTokConfig | undefined;
  const read = (): TikTokConfig => {
    if (config) return config;
    if (!existsSync(file)) return config = fresh();
    const parsed = fileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    // A damaged file reads as off: the person sets it up again, and nothing scans or asks meanwhile.
    if (!parsed.success) return config = fresh();
    const { version: _, ...saved } = parsed.data;
    return config = saved as TikTokConfig;
  };
  return {
    get: read,
    update(change: (config: TikTokConfig) => void): TikTokConfig {
      const next = structuredClone(read());
      change(next);
      writeFileAtomic(file, `${JSON.stringify({ version: 1, ...next })}\n`, { mode: 0o600 });
      return config = next;
    },
  };
}

export type TikTokSettingsStore = ReturnType<typeof openTikTokSettings>;
