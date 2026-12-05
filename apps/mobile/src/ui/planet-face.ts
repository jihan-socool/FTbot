export type MausState = string;
import type { PlanetBody, PlanetEyeStyle } from "../../../../packages/phone-protocol/src/planet-bodies.ts";

/**
 * Every number the planet face is drawn from, as fractions of the planet's radius. `cut` -1 is a
 * whole eye; above that the top is sliced off flat. `closed` swaps the eyes for lid arcs that sag
 * (`arc` 1, asleep or blinking) or lift (`arc` -1, a happy squint).
 */
export interface PlanetPose {
  lrx: number; lry: number; ltilt: number; lcut: number; ldx: number; ldy: number;
  rrx: number; rry: number; rtilt: number; rcut: number; rdx: number; rdy: number;
  gazeX: number; gazeY: number;
  pupilR: number;
  browAlphaL: number; browAlphaR: number;
  browAngleL: number; browAngleR: number;
  browLiftL: number; browLiftR: number;
  browArchL: number; browArchR: number;
  furrowAlpha: number;
  sweatAlpha: number;
  ideaAlpha: number;
  closed: number;
  arc: number;
}

const BASE_POSE: PlanetPose = {
  lrx: 0.17, lry: 0.23, ltilt: -0.04, lcut: -1, ldx: 0, ldy: 0,
  rrx: 0.17, rry: 0.23, rtilt: 0.04, rcut: -1, rdx: 0, rdy: 0,
  gazeX: 0, gazeY: 0,
  pupilR: 0.068,
  browAlphaL: 0, browAlphaR: 0,
  browAngleL: 0, browAngleR: 0,
  browLiftL: 0, browLiftR: 0,
  browArchL: 0, browArchR: 0,
  furrowAlpha: 0,
  sweatAlpha: 0,
  ideaAlpha: 0,
  closed: 0,
  arc: 1,
};

export const POSE_KEYS = Object.keys(BASE_POSE) as Array<keyof PlanetPose>;

const pose = (overrides: Partial<PlanetPose>): PlanetPose => ({ ...BASE_POSE, ...overrides });

const IDLE: Record<PlanetEyeStyle, PlanetPose> = {
  curious: pose({ lrx: 0.165, lry: 0.245, rrx: 0.165, rry: 0.245 }),
  angry: pose({
    lrx: 0.2, lry: 0.21, ltilt: 0.28, lcut: -0.14, ldy: 0.03,
    rrx: 0.2, rry: 0.21, rtilt: -0.28, rcut: -0.14, rdy: 0.03,
    furrowAlpha: 1,
  }),
  smug: pose({
    lrx: 0.21, lry: 0.19, ltilt: -0.16, lcut: -0.05, ldy: 0.02,
    rrx: 0.21, rry: 0.19, rtilt: -0.14, rcut: -0.08, rdy: -0.01,
    browAlphaR: 1, browLiftR: -0.04, browArchR: 0.08,
  }),
  wide: pose({
    lrx: 0.155, lry: 0.185, ltilt: -0.05, ldx: -0.02, ldy: 0.03,
    rrx: 0.2, rry: 0.24, rtilt: 0.04, rdx: 0.02, rdy: -0.01,
  }),
  focused: pose({
    lrx: 0.205, lry: 0.21, ltilt: -0.32, lcut: -0.08, ldy: 0.04,
    rrx: 0.205, rry: 0.21, rtilt: 0.32, rcut: -0.08, rdy: 0.04,
    sweatAlpha: 1,
  }),
  confident: pose({
    lrx: 0.2, lry: 0.195, ltilt: 0.14, lcut: -0.1, ldy: 0.04,
    rrx: 0.2, rry: 0.195, rtilt: -0.14, rcut: -0.1, rdy: 0.04,
    browAlphaL: 1, browAlphaR: 1, browAngleL: 0.26, browAngleR: 0.26, browLiftL: -0.02, browLiftR: -0.02,
  }),
};

/** The faces a planet runs through while it thinks or works, in order. */
export const THINKING_POSES: readonly PlanetPose[] = [
  pose({
    lrx: 0.195, lry: 0.195, ltilt: 0.22, lcut: -0.08, ldy: 0.02,
    rrx: 0.195, rry: 0.195, rtilt: -0.22, rcut: -0.08, rdy: 0.02,
    gazeX: -0.03, gazeY: 0.02,
    browAlphaL: 1, browAlphaR: 1, browAngleL: 0.34, browAngleR: 0.34,
    furrowAlpha: 1,
  }),
  pose({
    lrx: 0.175, lry: 0.235, rrx: 0.175, rry: 0.235,
    gazeX: 0.08, gazeY: -0.09,
    browAlphaL: 0.45, browAlphaR: 0.45, browLiftL: -0.06, browLiftR: -0.06, browArchL: 0.05, browArchR: 0.05,
  }),
  pose({
    lrx: 0.21, lry: 0.145, ltilt: 0.05, lcut: 0.12, ldy: 0.02,
    rrx: 0.21, rry: 0.145, rtilt: -0.05, rcut: 0.12, rdy: 0.02,
    gazeX: -0.07, gazeY: 0.01,
    browAlphaL: 0.9, browAlphaR: 1, browAngleL: 0.06, browAngleR: -0.1, browLiftR: -0.05, browArchR: 0.07,
  }),
  pose({
    lrx: 0.2, lry: 0.205, ltilt: -0.28, lcut: -0.08, ldy: 0.03,
    rrx: 0.2, rry: 0.205, rtilt: 0.28, rcut: -0.08, rdy: 0.03,
    gazeX: 0.02, gazeY: 0.02,
    sweatAlpha: 1,
  }),
  pose({
    lrx: 0.188, lry: 0.258, ltilt: -0.02, rrx: 0.188, rry: 0.258, rtilt: 0.02,
    gazeY: -0.04,
    browAlphaL: 0.55, browAlphaR: 0.55, browLiftL: -0.08, browLiftR: -0.08, browArchL: 0.07, browArchR: 0.07,
    ideaAlpha: 1,
  }),
];

const ASLEEP = pose({ closed: 1, arc: 1 });
const HAPPY = pose({ closed: 1, arc: -1 });
const STARTLED = pose({
  lrx: 0.2, lry: 0.27, rrx: 0.2, rry: 0.27,
  browAlphaL: 1, browAlphaR: 1, browLiftL: -0.07, browLiftR: -0.07, browArchL: 0.06, browArchR: 0.06,
});
const SAD = pose({
  lrx: 0.17, lry: 0.2, ldy: 0.03, rrx: 0.17, rry: 0.2, rdy: 0.03, gazeY: 0.03,
  browAlphaL: 1, browAlphaR: 1, browAngleL: -0.3, browAngleR: -0.3,
});
const DROWSY = pose({ lry: 0.2, lcut: 0.25, rry: 0.2, rcut: 0.25 });
const SUSPICIOUS = pose({
  lrx: 0.2, lry: 0.18, lcut: 0.2, rry: 0.22,
  browAlphaR: 1, browLiftR: -0.05, browArchR: 0.07,
});

/** What a planet does for a mascot state: a fixed face, or the thinking run while it turns. */
export type PlanetMood = { kind: "face"; pose: PlanetPose; turns: boolean } | { kind: "thinking" };

const face = (p: PlanetPose, turns = false): PlanetMood => ({ kind: "face", pose: p, turns });

export function planetMood(body: PlanetBody, state: MausState): PlanetMood {
  switch (state) {
    case "thinking": case "working": case "writing": case "loading": case "searching": case "radar": case "orbit":
    case "progress": case "uploading": case "sending": case "receiving": case "dictating":
      return { kind: "thinking" };
    case "sleeping": case "powering-down":
      return face(ASLEEP);
    case "drowsy": case "bored":
      return face(DROWSY);
    case "happy": case "laughing": case "proud": case "playful":
      return face(HAPPY);
    case "celebrate":
      return face(HAPPY, true);
    case "spawning":
      return face(STARTLED, true);
    case "surprised": case "alerting": case "notifying": case "scared": case "excited": case "waking":
      return face(STARTLED);
    case "sad":
      return face(SAD);
    case "angry":
      return face(IDLE.angry);
    case "suspicious":
      return face(SUSPICIOUS);
    default:
      return face(IDLE[body.eyeStyle]);
  }
}

/** The face held while nothing moves: the first thinking face for a thinking state. */
export function restingPose(body: PlanetBody, state: MausState): PlanetPose {
  const mood = planetMood(body, state);
  return mood.kind === "thinking" ? THINKING_POSES[0]! : mood.pose;
}

export interface PlanetFrame {
  pose: PlanetPose;
  /** Turn of the surface, radians. */
  spin: number;
  /** Where the eyes look, -1..1 each way. */
  look: { x: number; y: number };
  /** Lids shut for a blink, on top of the pose. */
  blinking: boolean;
  /** Seconds, for the sweat drops' bob and the idea star's pulse. */
  time: number;
  /** Vertical hover while working, fractions of the radius. */
  bob: number;
}

export type PartAttributes = Record<string, string>;

export const INK = "#111111";

const r2 = (n: number) => String(Math.round(n * 100) / 100);
const deg = (radians: number) => r2((radians * 180) / Math.PI);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const VIEW = 100;
const CENTRE = VIEW / 2;

export const planetRadius = (body: PlanetBody) => (body.ring ? 29 : 38);
export const outlineWidth = (body: PlanetBody) => planetRadius(body) * 0.085;

/** Each feature drawn as one or two ellipses, in a fixed order with fixed fills. */
export function featureFills(body: PlanetBody): string[] {
  return body.features.flatMap((f) =>
    f.type === "crater" ? [f.rim ?? "rgba(255,255,255,0.45)", f.color] : f.type === "storm" && f.inner ? [f.color, f.inner] : [f.color],
  );
}

function featureParts(body: PlanetBody, spin: number): PartAttributes[] {
  const R = planetRadius(body);
  return body.features.flatMap((f) => {
    const theta = f.lon + spin;
    const cos = Math.cos(theta);
    const latCos = Math.sqrt(Math.max(0.15, 1 - f.lat * f.lat));
    const fx = CENTRE + Math.sin(theta) * R * latCos;
    const fy = CENTRE + f.lat * R;
    const rx = f.rx * R * Math.max(0.06, cos);
    const ry = f.ry * R;
    const opacity = r2(cos < -0.18 ? 0 : cos < 0.08 ? (cos + 0.18) / 0.26 : 1);
    const at = (x: number, y: number, sx: number, sy: number): PartAttributes => ({ cx: r2(x), cy: r2(y), rx: r2(sx), ry: r2(sy), opacity });
    if (f.type === "crater") return [at(fx + rx * 0.12, fy + ry * 0.12, rx, ry), at(fx, fy, rx * 0.92, ry * 0.92)];
    if (f.type === "storm" && f.inner) return [at(fx, fy, rx, ry), at(fx, fy, rx * 0.56, ry * 0.56)];
    return [at(fx, fy, rx, ry)];
  });
}

function eyePath(rx: number, ry: number, cut: number): string {
  if (cut <= -0.985) return `M${r2(-rx)} 0A${r2(rx)} ${r2(ry)} 0 1 0 ${r2(rx)} 0A${r2(rx)} ${r2(ry)} 0 1 0 ${r2(-rx)} 0Z`;
  const theta = Math.asin(clamp(cut, -0.985, 0.65));
  const x = rx * Math.cos(theta);
  const y = r2(ry * Math.sin(theta));
  return `M${r2(x)} ${y}A${r2(rx)} ${r2(ry)} 0 ${theta < 0 ? 1 : 0} 1 ${r2(-x)} ${y}Z`;
}

function dropPath(s: number): string {
  return `M0 ${r2(-s)}C${r2(s * 0.72)} ${r2(-s * 0.1)} ${r2(s * 0.78)} ${r2(s * 0.75)} 0 ${r2(s * 0.85)}C${r2(-s * 0.78)} ${r2(s * 0.75)} ${r2(-s * 0.72)} ${r2(-s * 0.1)} 0 ${r2(-s)}Z`;
}

function starPath(s: number): string {
  const q = s * 0.18;
  return `M0 ${r2(-s)}Q${r2(q)} ${r2(-q)} ${r2(s)} 0Q${r2(q)} ${r2(q)} 0 ${r2(s)}Q${r2(-q)} ${r2(q)} ${r2(-s)} 0Q${r2(-q)} ${r2(-q)} 0 ${r2(-s)}Z`;
}

/** Every attribute that changes from frame to frame, keyed by the part's name. */
export function planetParts(body: PlanetBody, frame: PlanetFrame): Record<string, PartAttributes> {
  const R = planetRadius(body);
  const p = frame.pose;
  const parts: Record<string, PartAttributes> = {
    bob: { transform: `translate(0 ${r2(frame.bob * R)})` },
  };
  featureParts(body, frame.spin).forEach((attrs, i) => (parts[`f${i}`] = attrs));

  const normX = clamp(frame.look.x + p.gazeX * 9, -1, 1);
  const normY = clamp(frame.look.y + p.gazeY * 9, -1, 1);
  const ex = CENTRE + frame.look.x * R * 0.1 + p.gazeX * R;
  const ey = CENTRE - R * 0.03 + frame.look.y * R * 0.1 + p.gazeY * R;
  const gap = R * 0.255;
  const closed = frame.blinking ? 1 : clamp(p.closed, 0, 1);
  const arc = frame.blinking ? 1 : p.arc;
  const eyes = [
    { x: ex - gap + p.ldx * R, y: ey + p.ldy * R, rx: p.lrx * R, ry: p.lry * R, tilt: p.ltilt, cut: p.lcut },
    { x: ex + gap + p.rdx * R, y: ey + p.rdy * R, rx: p.rrx * R, ry: p.rry * R, tilt: p.rtilt, cut: p.rcut },
  ];
  eyes.forEach((eye, i) => {
    const d = eyePath(eye.rx, eye.ry, eye.cut);
    const pr = p.pupilR * R;
    const px = normX * eye.rx * 0.28;
    const py = normY * eye.ry * 0.24;
    parts[`eye${i}`] = { transform: `translate(${r2(eye.x)} ${r2(eye.y)}) rotate(${deg(eye.tilt)})`, opacity: r2(1 - closed) };
    parts[`eyeFill${i}`] = { d };
    parts[`eyeClip${i}`] = { d };
    parts[`eyeLine${i}`] = { d };
    parts[`pupil${i}`] = { cx: r2(px), cy: r2(py), r: r2(pr) };
    parts[`glint${i}`] = { cx: r2(px - pr * 0.35), cy: r2(py - pr * 0.35), r: r2(pr * 0.38), opacity: r2(p.ideaAlpha) };
    parts[`lid${i}`] = {
      d: `M${r2(eye.x - R * 0.14)} ${r2(eye.y)}Q${r2(eye.x)} ${r2(eye.y + arc * R * 0.08)} ${r2(eye.x + R * 0.14)} ${r2(eye.y)}`,
      opacity: r2(closed),
    };
    const left = i === 0;
    const dir = left ? 1 : -1;
    const halfW = R * 0.165;
    const baseY = eye.y - R * 0.23 + (left ? p.browLiftL : p.browLiftR) * R;
    const dy = Math.sin(left ? p.browAngleL : p.browAngleR) * halfW * 0.65;
    const arch = (left ? p.browArchL : p.browArchR) * R;
    parts[`brow${i}`] = {
      d: `M${r2(eye.x - halfW * dir)} ${r2(baseY - dy)}Q${r2(eye.x)} ${r2(baseY - arch)} ${r2(eye.x + halfW * dir)} ${r2(baseY + dy)}`,
      opacity: r2(left ? p.browAlphaL : p.browAlphaR),
    };
  });
  parts.furrow = {
    d: `M${r2(ex - R * 0.055)} ${r2(ey - R * 0.16)}L${r2(ex - R * 0.02)} ${r2(ey - R * 0.065)}M${r2(ex + R * 0.055)} ${r2(ey - R * 0.16)}L${r2(ex + R * 0.02)} ${r2(ey - R * 0.065)}`,
    opacity: r2(p.furrowAlpha * (1 - closed)),
  };
  const bob = Math.sin(frame.time * 5.2) * R * 0.025;
  const [l, r] = eyes as [(typeof eyes)[0], (typeof eyes)[0]];
  const drops: Array<[number, number, number, number]> = [
    [l.x - R * 0.34, ey - R * 0.12 + bob, R * 0.135, 0.12],
    [l.x - R * 0.27, ey + R * 0.22 - bob * 0.8, R * 0.11, 0.06],
    [r.x + R * 0.33, ey - R * 0.14 - bob, R * 0.13, -0.14],
  ];
  drops.forEach(([x, y, s, rot], i) => {
    parts[`drop${i}`] = { d: dropPath(s), transform: `translate(${r2(x)} ${r2(y)}) rotate(${deg(rot)})`, opacity: r2(p.sweatAlpha) };
  });
  parts.idea = {
    d: starPath(R * 0.12 * (0.85 + 0.15 * Math.sin(frame.time * 9))),
    transform: `translate(${r2(r.x + R * 0.27)} ${r2(r.y - R * 0.27)})`,
    opacity: r2(p.ideaAlpha),
  };
  return parts;
}

/** The parts that never move: the bands, the shading and the ring. */
export function planetStill(body: PlanetBody) {
  const R = planetRadius(body);
  const c = CENTRE;
  const circle = (x: number, y: number, radius: number) =>
    `M${r2(x - radius)} ${r2(y)}A${r2(radius)} ${r2(radius)} 0 1 0 ${r2(x + radius)} ${r2(y)}A${r2(radius)} ${r2(radius)} 0 1 0 ${r2(x - radius)} ${r2(y)}Z`;
  const ring = (front: boolean) => {
    const [oRx, oRy, iRx, iRy] = [R * 1.62, R * 0.44, R * 1.15, R * 0.3];
    const s = front ? 1 : -1;
    const half = (rx: number, ry: number) => `M${r2(s * rx)} 0A${r2(rx)} ${r2(ry)} 0 0 1 ${r2(-s * rx)} 0`;
    return {
      band: `M${r2(s * oRx)} 0A${r2(oRx)} ${r2(oRy)} 0 0 1 ${r2(-s * oRx)} 0L${r2(-s * iRx)} 0A${r2(iRx)} ${r2(iRy)} 0 0 0 ${r2(s * iRx)} 0Z`,
      middle: half((oRx + iRx) / 2, (oRy + iRy) / 2),
      outer: half(oRx, oRy),
      inner: half(iRx, iRy),
    };
  };
  return {
    R,
    sphere: circle(c, c, R),
    bands: body.bands.map((b) => ({ x: r2(c - R), y: r2(c + b.y * R), width: r2(R * 2), height: r2(b.h * R), fill: b.color })),
    shadow: `${circle(c, c, R * 1.05)}${circle(c - R * 0.24, c - R * 0.22, R * 0.96)}`,
    highlight: { cx: r2(c - R * 0.36), cy: r2(c - R * 0.42), rx: r2(R * 0.24), ry: r2(R * 0.12), transform: `rotate(-38.96 ${r2(c - R * 0.36)} ${r2(c - R * 0.42)})` },
    ringTransform: `translate(${c} ${c}) rotate(-14.9)`,
    ringBack: body.ring ? ring(false) : null,
    ringFront: body.ring ? ring(true) : null,
  };
}

/** Eases every pose number toward `target` by `k` (0..1). */
export function easePose(current: PlanetPose, target: PlanetPose, k: number): number {
  let gap = 0;
  for (const key of POSE_KEYS) {
    const delta = target[key] - current[key];
    current[key] += delta * k;
    gap = Math.max(gap, Math.abs(delta));
  }
  return gap;
}

function hueAndSaturation(hex: string): { hue: number; saturation: number; lightness: number } {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return { hue: 0, saturation: 0, lightness: l };
  const hue = (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  return { hue, saturation: d / (1 - Math.abs(2 * l - 1)), lightness: l };
}

/** The hue turn (degrees), saturation factor and brightness factor that bring a planet's own colour to a bot's custom `#rrggbb`. */
export function planetTint(body: PlanetBody, tint: string): { hue: number; saturate: number; brightness: number } {
  const from = hueAndSaturation(body.base);
  const to = hueAndSaturation(tint);
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    hue: Math.round(to.hue - from.hue),
    saturate: round(Math.min(2, to.saturation / Math.max(0.01, from.saturation))),
    brightness: round(Math.max(0.2, Math.min(2, to.lightness / Math.max(0.01, from.lightness)))),
  };
}
