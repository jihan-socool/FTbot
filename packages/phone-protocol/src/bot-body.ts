/** Every body a bot can wear: the gradient catalog, the festival bodies, the object avatars and the planets. */

import { z } from "zod";

import { DEFAULT_MASCOT_BODY, MASCOT_BODY_IDS, type MascotBodyId } from "./mascot-bodies.ts";
import { CARVED_BODY_IDS, DIWALI_BODY_IDS, HALLOWEEN_BODY_IDS, type CarvedBodyId } from "./carved-bodies.ts";
import { OBJECT_BODY_IDS, type ObjectBodyId } from "./object-bodies.ts";
import { PLANET_BODY_IDS, planetForColor } from "./planet-bodies.ts";
import type { MausColor } from "./wire.ts";

export const BOT_BODY_IDS = [...MASCOT_BODY_IDS, ...CARVED_BODY_IDS, ...OBJECT_BODY_IDS, ...PLANET_BODY_IDS] as const;

export type BotBodyId = (typeof BOT_BODY_IDS)[number];

/** The shapes a picker offers; the cursor is left out because a bot on it is drawn as its colour's planet. */
export const PICKABLE_SHAPE_IDS = MASCOT_BODY_IDS.filter((id): id is Exclude<MascotBodyId, "cursor"> => id !== "cursor");

/** The bodies a look picker always offers, in its order: the planets, the shapes, then the objects. */
export const EVERYDAY_BODY_IDS: readonly BotBodyId[] = [...PLANET_BODY_IDS, ...PICKABLE_SHAPE_IDS, ...OBJECT_BODY_IDS];

export const botBodySchema = z.enum(BOT_BODY_IDS);

/** Runtime-safe read of an untrusted persisted or streamed body id. */
export function botBodyId(value: unknown): BotBodyId {
  return botBodySchema.safeParse(value).data ?? DEFAULT_MASCOT_BODY;
}

/** The planet a bot on the default cursor wears: Earth for the main bot (the person's default bot), else its colour's. */
export function defaultPlanet(color: MausColor, main = false): BotBodyId {
  return main ? "planet-earth" : planetForColor(color);
}

/** The body a bot is drawn in: its default planet while it keeps the default cursor. */
export function shownBody(body: BotBodyId | null | undefined, color: MausColor, main = false): BotBodyId {
  return !body || body === DEFAULT_MASCOT_BODY ? defaultPlanet(color, main) : body;
}

/** What to store when a picker chooses `body`: the default again for the planet the bot already gets by default. */
export function pickedBody(body: BotBodyId, color: MausColor, main = false): BotBodyId {
  return body === defaultPlanet(color, main) ? DEFAULT_MASCOT_BODY : body;
}

export function isCarvedBody(value: unknown): value is CarvedBodyId {
  return (CARVED_BODY_IDS as readonly unknown[]).includes(value);
}

export function isObjectBody(value: unknown): value is ObjectBodyId {
  return (OBJECT_BODY_IDS as readonly unknown[]).includes(value);
}

export type CostumeColor = Exclude<MausColor, "silver" | "chrome">;

/** A festival skin's own bodies, and the costume each bot colour wears while "Dress my bots up" is on with it. */
const festival = <Id extends CarvedBodyId>(bodies: readonly Id[], costumes: Record<CostumeColor, NoInfer<Id>>) => ({ bodies, costumes });

/** Keyed by the skin id that turns each festival on. */
export const FESTIVALS = {
  halloween: festival(HALLOWEEN_BODY_IDS, {
    orange: "pumpkin",
    purple: "ghost",
    teal: "witch",
    red: "bat",
    blue: "cat",
    cyan: "skull",
    green: "monster",
    yellow: "mummy",
    coral: "vampire",
    pink: "spider",
  }),
  diwali: festival(DIWALI_BODY_IDS, {
    orange: "laddu",
    purple: "chakri",
    teal: "karanji",
    red: "rocket",
    blue: "bomb",
    cyan: "chakli",
    green: "anaar",
    yellow: "katli",
    coral: "jalebi",
    pink: "sparkler",
  }),
};

export type FestivalId = keyof typeof FESTIVALS;

export const FESTIVAL_IDS = Object.keys(FESTIVALS) as FestivalId[];

export function isFestival(value: unknown): value is FestivalId {
  return typeof value === "string" && Object.hasOwn(FESTIVALS, value);
}
