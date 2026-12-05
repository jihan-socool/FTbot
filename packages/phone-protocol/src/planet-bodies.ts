/** The planet bodies: comic planets that turn while their bot works. */

import type { MausColor } from "./wire.ts";

export const PLANET_BODY_IDS = ["planet-earth", "planet-mars", "planet-saturn", "planet-moon", "planet-jupiter", "planet-neptune"] as const;

export type PlanetBodyId = (typeof PLANET_BODY_IDS)[number];

export type PlanetEyeStyle = "curious" | "angry" | "smug" | "wide" | "focused" | "confident";

/**
 * A mark on the sphere. `lon` is radians round the planet, `lat` -0.85..0.85 top to bottom, and
 * `rx`/`ry` are fractions of the radius. A crater draws its `rim` under a slightly smaller floor; a
 * storm draws its `inner` eye on top.
 */
export interface PlanetFeature {
  type: "blob" | "crater" | "storm" | "wisp";
  lon: number;
  lat: number;
  rx: number;
  ry: number;
  color: string;
  rim?: string;
  inner?: string;
}

/** A horizontal stripe of a gas giant, as fractions of the radius from the centre. */
export interface PlanetBand {
  y: number;
  h: number;
  color: string;
}

export interface PlanetBody {
  id: PlanetBodyId;
  name: string;
  base: string;
  shadow: string;
  highlight: string;
  eyeStyle: PlanetEyeStyle;
  pupils: boolean;
  ring: boolean;
  bands: readonly PlanetBand[];
  features: readonly PlanetFeature[];
}

const blob = (lon: number, lat: number, rx: number, ry: number, color: string): PlanetFeature => ({ type: "blob", lon, lat, rx, ry, color });
const wisp = (lon: number, lat: number, rx: number, ry: number, color: string): PlanetFeature => ({ type: "wisp", lon, lat, rx, ry, color });
const crater = (lon: number, lat: number, rx: number, ry: number, color: string, rim: string): PlanetFeature => ({ type: "crater", lon, lat, rx, ry, color, rim });
const storm = (lon: number, lat: number, rx: number, ry: number, color: string, inner: string): PlanetFeature => ({ type: "storm", lon, lat, rx, ry, color, inner });
const band = (y: number, h: number, color: string): PlanetBand => ({ y, h, color });

export const PLANET_BODIES: Record<PlanetBodyId, PlanetBody> = {
  "planet-earth": {
    id: "planet-earth",
    name: "Earth",
    base: "#2589F5",
    shadow: "rgba(13, 56, 122, 0.28)",
    highlight: "rgba(255, 255, 255, 0.26)",
    eyeStyle: "curious",
    pupils: false,
    ring: false,
    bands: [],
    features: [
      blob(0.4, -0.25, 0.34, 0.26, "#4AD66D"),
      blob(0.9, 0.28, 0.26, 0.3, "#4AD66D"),
      blob(2.1, -0.15, 0.4, 0.28, "#3FC45E"),
      blob(2.6, 0.32, 0.22, 0.22, "#4AD66D"),
      blob(3.9, -0.35, 0.35, 0.24, "#4AD66D"),
      blob(4.5, 0.12, 0.32, 0.34, "#3FC45E"),
      blob(5.5, -0.05, 0.25, 0.2, "#4AD66D"),
      wisp(1.4, -0.68, 0.38, 0.11, "rgba(255,255,255,0.75)"),
      wisp(4.2, -0.66, 0.35, 0.1, "rgba(255,255,255,0.75)"),
      wisp(3.1, 0.56, 0.28, 0.08, "rgba(255,255,255,0.55)"),
    ],
  },
  "planet-mars": {
    id: "planet-mars",
    name: "Mars",
    base: "#D95333",
    shadow: "rgba(92, 22, 10, 0.32)",
    highlight: "rgba(255, 196, 156, 0.25)",
    eyeStyle: "angry",
    pupils: false,
    ring: false,
    bands: [],
    features: [
      blob(0.5, 0.18, 0.38, 0.16, "#A6341B"),
      blob(1.8, -0.32, 0.32, 0.18, "#B83D22"),
      blob(3.2, 0.26, 0.42, 0.15, "#9E2E17"),
      blob(4.7, -0.18, 0.34, 0.2, "#B83D22"),
      blob(5.6, 0.38, 0.28, 0.14, "#A6341B"),
      blob(1.1, -0.48, 0.25, 0.12, "#EB7452"),
      blob(3.9, -0.45, 0.28, 0.12, "#EB7452"),
      crater(2.5, -0.05, 0.14, 0.13, "#B0371E", "#EA6B49"),
      crater(5.1, 0.08, 0.12, 0.11, "#B0371E", "#EA6B49"),
    ],
  },
  "planet-saturn": {
    id: "planet-saturn",
    name: "Saturn",
    base: "#D9B878",
    shadow: "rgba(97, 72, 28, 0.28)",
    highlight: "rgba(255, 245, 214, 0.30)",
    eyeStyle: "smug",
    pupils: true,
    ring: true,
    bands: [band(-0.62, 0.18, "#C7A15E"), band(-0.28, 0.16, "#E8CC92"), band(0.06, 0.2, "#C29A55"), band(0.38, 0.16, "#E6C98C"), band(0.64, 0.22, "#B38B47")],
    features: [
      wisp(0.8, -0.2, 0.28, 0.07, "rgba(255, 246, 218, 0.55)"),
      wisp(2.9, 0.16, 0.32, 0.08, "rgba(156, 118, 54, 0.45)"),
      wisp(4.8, -0.42, 0.26, 0.07, "rgba(255, 246, 218, 0.50)"),
    ],
  },
  "planet-moon": {
    id: "planet-moon",
    name: "Moon",
    base: "#C5CAD2",
    shadow: "rgba(65, 72, 84, 0.28)",
    highlight: "rgba(255, 255, 255, 0.38)",
    eyeStyle: "wide",
    pupils: true,
    ring: false,
    bands: [],
    features: [
      crater(0.4, -0.38, 0.17, 0.14, "#9DA4B0", "#DFE3EA"),
      crater(1.5, 0.32, 0.2, 0.17, "#969DA8", "#DFE3EA"),
      crater(2.6, -0.18, 0.13, 0.12, "#9DA4B0", "#DFE3EA"),
      crater(3.5, 0.42, 0.15, 0.13, "#969DA8", "#DFE3EA"),
      crater(4.4, -0.42, 0.19, 0.15, "#9BA2AE", "#DFE3EA"),
      crater(5.3, 0.12, 0.14, 0.13, "#969DA8", "#DFE3EA"),
      crater(0.9, 0.52, 0.11, 0.09, "#A3AAB5", "#E2E6EC"),
      crater(3.0, -0.58, 0.12, 0.09, "#A3AAB5", "#E2E6EC"),
    ],
  },
  "planet-jupiter": {
    id: "planet-jupiter",
    name: "Jupiter",
    base: "#E59F67",
    shadow: "rgba(112, 50, 18, 0.26)",
    highlight: "rgba(255, 232, 204, 0.25)",
    eyeStyle: "focused",
    pupils: false,
    ring: false,
    bands: [
      band(-0.72, 0.18, "#C96D3B"), band(-0.46, 0.16, "#F6DFC4"), band(-0.2, 0.2, "#D47B46"), band(0.08, 0.14, "#F7E7D0"),
      band(0.26, 0.2, "#C66635"), band(0.54, 0.15, "#F2D3B1"), band(0.74, 0.18, "#B3582B"),
    ],
    features: [
      storm(1.0, 0.36, 0.26, 0.15, "#D94929", "#F07148"),
      wisp(3.4, -0.16, 0.32, 0.07, "rgba(255, 244, 228, 0.65)"),
      wisp(4.8, 0.32, 0.26, 0.08, "rgba(176, 72, 32, 0.55)"),
      wisp(2.2, -0.44, 0.24, 0.06, "rgba(255, 244, 228, 0.55)"),
    ],
  },
  "planet-neptune": {
    id: "planet-neptune",
    name: "Neptune",
    base: "#2B4DE0",
    shadow: "rgba(13, 21, 92, 0.34)",
    highlight: "rgba(147, 213, 255, 0.32)",
    eyeStyle: "confident",
    pupils: false,
    ring: false,
    bands: [band(-0.68, 0.18, "#1E38B8"), band(-0.34, 0.16, "#3E68F5"), band(0.02, 0.2, "#2240CC"), band(0.36, 0.16, "#3B66F0"), band(0.66, 0.2, "#1A30A6")],
    features: [
      storm(1.4, 0.24, 0.24, 0.14, "#13247A", "#1F37A8"),
      wisp(1.6, 0.12, 0.24, 0.055, "rgba(219, 244, 255, 0.85)"),
      wisp(3.7, -0.34, 0.3, 0.06, "rgba(191, 232, 255, 0.72)"),
      wisp(5.2, 0.36, 0.26, 0.055, "rgba(219, 244, 255, 0.75)"),
    ],
  },
};

const BY_COLOR: Record<MausColor, PlanetBodyId> = {
  green: "planet-earth",
  blue: "planet-earth",
  cyan: "planet-neptune",
  teal: "planet-neptune",
  purple: "planet-neptune",
  red: "planet-mars",
  coral: "planet-mars",
  pink: "planet-mars",
  orange: "planet-jupiter",
  yellow: "planet-saturn",
  silver: "planet-moon",
  chrome: "planet-moon",
};

/** The planet a bot wears when it has not picked a body of its own. */
export function planetForColor(color: MausColor): PlanetBodyId {
  return BY_COLOR[color] ?? "planet-earth";
}

export function isPlanetBody(value: unknown): value is PlanetBodyId {
  return (PLANET_BODY_IDS as readonly unknown[]).includes(value);
}
