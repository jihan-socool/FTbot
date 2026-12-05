import { describe, expect, it } from "vitest";

import { BOT_BODY_IDS, EVERYDAY_BODY_IDS, FESTIVAL_IDS, FESTIVALS, botBodyId, botBodySchema, isCarvedBody, isFestival, isObjectBody, pickedBody, shownBody } from "./bot-body.ts";
import { CARVED_BODY_IDS } from "./carved-bodies.ts";
import { MASCOT_BODY_IDS } from "./mascot-bodies.ts";
import { OBJECT_BODY_IDS } from "./object-bodies.ts";
import { PLANET_BODY_IDS, isPlanetBody, planetForColor } from "./planet-bodies.ts";
import { MAUS_COLOR_NAMES } from "./wire.ts";

describe("bot bodies", () => {
  it("accepts every gradient body, every festival body, every object body and every planet", () => {
    expect(BOT_BODY_IDS).toEqual([...MASCOT_BODY_IDS, ...CARVED_BODY_IDS, ...OBJECT_BODY_IDS, ...PLANET_BODY_IDS]);
    expect(new Set(BOT_BODY_IDS).size).toBe(BOT_BODY_IDS.length);
    for (const id of BOT_BODY_IDS) expect(botBodySchema.safeParse(id).success).toBe(true);
  });

  it("falls back to the cursor for anything it does not know", () => {
    expect(botBodyId("pumpkin")).toBe("pumpkin");
    expect(botBodyId("laddu")).toBe("laddu");
    expect(botBodyId("star")).toBe("star");
    expect(botBodyId("hexagram")).toBe("cursor");
    expect(botBodyId(undefined)).toBe("cursor");
  });

  it("draws a bot on the default cursor as its colour's planet, and keeps any other body", () => {
    expect(shownBody(undefined, "green")).toBe("planet-earth");
    expect(shownBody(null, "yellow")).toBe("planet-saturn");
    expect(shownBody("cursor", "red")).toBe("planet-mars");
    expect(shownBody("cursor", "chrome")).toBe("planet-moon");
    expect(shownBody("hexagon", "red")).toBe("hexagon");
    expect(shownBody("cursor", "red", true)).toBe("planet-earth");
    expect(shownBody("planet-mars", "red", true)).toBe("planet-mars");
    expect(shownBody("planet-neptune", "red")).toBe("planet-neptune");
    for (const color of MAUS_COLOR_NAMES) expect(isPlanetBody(planetForColor(color))).toBe(true);
  });

  it("stores the default again when a picker chooses the planet the colour already gives", () => {
    expect(pickedBody("planet-earth", "green")).toBe("cursor");
    expect(pickedBody("planet-earth", "red")).toBe("planet-earth");
    expect(pickedBody("hexagon", "green")).toBe("hexagon");
    expect(pickedBody("planet-earth", "red", true)).toBe("cursor");
    expect(pickedBody("planet-mars", "red", true)).toBe("planet-mars");
  });

  it("offers the planets first in the pickers, and never the cursor they stand in for", () => {
    expect(EVERYDAY_BODY_IDS.slice(0, PLANET_BODY_IDS.length)).toEqual([...PLANET_BODY_IDS]);
    expect(EVERYDAY_BODY_IDS).not.toContain("cursor");
    expect(new Set(EVERYDAY_BODY_IDS).size).toBe(EVERYDAY_BODY_IDS.length);
  });

  it("tells the festival bodies apart", () => {
    expect(isCarvedBody("ghost")).toBe(true);
    expect(isCarvedBody("jalebi")).toBe(true);
    expect(isCarvedBody("cursor")).toBe(false);
    expect(isCarvedBody(null)).toBe(false);
    expect(isCarvedBody("obj-ghost")).toBe(false);
    expect(isObjectBody("obj-ghost")).toBe(true);
    expect(isObjectBody("ghost")).toBe(false);
  });

  it("splits the festival bodies between the festivals, one pack each", () => {
    expect(FESTIVAL_IDS).toEqual(["halloween", "diwali"]);
    expect(FESTIVAL_IDS.flatMap((festival) => FESTIVALS[festival].bodies)).toEqual([...CARVED_BODY_IDS]);
    expect(isFestival("diwali")).toBe(true);
    expect(isFestival("midnight")).toBe(false);
    expect(isFestival("toString")).toBe(false);
  });

  it.each(FESTIVAL_IDS)("gives every bot colour but silver and chrome its own %s costume from that festival", (festival) => {
    const { bodies, costumes } = FESTIVALS[festival];
    const dressed = MAUS_COLOR_NAMES.filter((color) => color !== "silver" && color !== "chrome");
    expect(Object.keys(costumes).sort()).toEqual([...dressed].sort());
    expect(new Set(Object.values(costumes)).size).toBe(dressed.length);
    for (const body of Object.values(costumes)) expect(bodies).toContain(body);
  });
});
