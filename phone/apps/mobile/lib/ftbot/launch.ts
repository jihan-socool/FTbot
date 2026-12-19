import type { ConnectionStatus } from "./core/connection";

export const LAUNCH_MIN_MS = 1800;
export const LAUNCH_MAX_MS = 8000;

/** Whether the launch screen may give way: unpaired, or the computer answered, refused, or is out of fast retries. */
export function launchSettled(ready: boolean, paired: boolean, status: ConnectionStatus | null): boolean {
  if (!ready) return false;
  if (!paired) return true;
  if (!status) return false;
  return status.kind === "open" || status.kind === "stopped" || (status.kind === "waiting" && status.offline);
}

type Pose = {
  gazeX: number;
  gazeY: number;
  gap: number;
  rx: number;
  ry: number;
  topClip: number;
  botClip: number;
  scaleX: number;
  scaleY: number;
};

const BASE_POSE: Pose = {
  gazeX: 0.16,
  gazeY: -0.06,
  gap: 0.23,
  rx: 0.145,
  ry: 0.255,
  topClip: 0,
  botClip: 0,
  scaleX: 1,
  scaleY: 1,
};

const CENTER_POSE: Pose = { ...BASE_POSE, gazeX: 0, gazeY: 0 };

const THINKING: ReadonlyArray<{ duration: number; pose: Pose; spark?: boolean; compute?: boolean }> = [
  { duration: 1.7, pose: { ...BASE_POSE, gazeX: 0.17, gazeY: -0.07, ry: 0.258 } },
  {
    duration: 1.5,
    pose: { ...BASE_POSE, gazeX: 0.04, gazeY: 0.02, rx: 0.148, ry: 0.225, topClip: 0.28, botClip: 0.06, scaleX: 1.012, scaleY: 0.988 },
  },
  { duration: 1.45, pose: { ...BASE_POSE, gazeX: -0.17, gazeY: -0.09, ry: 0.252 } },
  {
    duration: 1.5,
    pose: { ...BASE_POSE, gazeX: 0.1, gazeY: 0.03, rx: 0.156, ry: 0.205, topClip: 0.36, botClip: 0.26, scaleX: 1.016, scaleY: 0.984 },
  },
  {
    duration: 1.4,
    compute: true,
    pose: { ...BASE_POSE, gazeX: 0, gazeY: 0, gap: 0.215, rx: 0.142, ry: 0.238, topClip: 0.12, botClip: 0.12 },
  },
  { duration: 1.35, spark: true, pose: { ...BASE_POSE, gazeX: 0.02, gazeY: -0.09, rx: 0.158, ry: 0.282, scaleX: 0.988, scaleY: 1.02 } },
];

const THINKING_LENGTH = THINKING.reduce((sum, step) => sum + step.duration, 0);
const INTRO_HOLD = 0.45;
const INTRO_GROW = 0.52;
const RING_COUNT = 6;
const EYE_SEGMENTS = 40;

export type LaunchRing = { radius: number; alpha: number };

export type LaunchFrame = {
  cy: number;
  rx: number;
  ry: number;
  rings: LaunchRing[];
  wave: LaunchRing;
  leftEye: string;
  rightEye: string;
};

function mix(from: number, to: number, amount: number) {
  "worklet";
  return from + (to - from) * amount;
}

function easeOutBack(t: number) {
  "worklet";
  const c1 = 1.35;
  return 1 + (c1 + 1) * (t - 1) ** 3 + c1 * (t - 1) ** 2;
}

function smoothMin(a: number, b: number, k: number) {
  "worklet";
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function poseAt(seconds: number): { pose: Pose; step: number; stepAt: number } {
  "worklet";
  if (seconds < INTRO_HOLD) return { pose: CENTER_POSE, step: -1, stepAt: 0 };
  const since = seconds - INTRO_HOLD;
  const cycle = Math.floor(since / THINKING_LENGTH);
  let local = since - cycle * THINKING_LENGTH;
  let index = 0;
  while (index < THINKING.length - 1 && local >= THINKING[index]!.duration) {
    local -= THINKING[index]!.duration;
    index += 1;
  }
  const previous = index > 0 ? THINKING[index - 1]!.pose : cycle > 0 ? THINKING[THINKING.length - 1]!.pose : CENTER_POSE;
  const target = THINKING[index]!.pose;
  const amount = 1 - Math.exp(-7.5 * local);
  const pose = { ...target };
  for (const key of Object.keys(target) as Array<keyof Pose>) pose[key] = mix(previous[key], target[key], amount);
  return { pose, step: index, stepAt: local };
}

function blinkAt(seconds: number) {
  "worklet";
  if (seconds < 0.22) return 1;
  if (seconds < 0.48) return 1 - (seconds - 0.22) / 0.26;
  const phase = (seconds - 2.4) % 3.6;
  if (seconds < 2.4 || phase > 0.13) return 0;
  return Math.sin((Math.PI * phase) / 0.13);
}

function eyePath(ex: number, ey: number, radius: number, pose: Pose, blink: number) {
  "worklet";
  const rx = pose.rx * radius;
  const ry = Math.max(radius * 0.02, pose.ry * radius * (1 - blink * 0.92));
  const k = radius * 0.03;
  const top = -ry * (1 - pose.topClip * 1.1);
  const bottom = ry * (1 - pose.botClip * 1.1);
  let path = "";
  for (let i = 0; i <= EYE_SEGMENTS; i++) {
    const angle = (i / EYE_SEGMENTS) * Math.PI * 2;
    let y = ry * Math.sin(angle);
    if (pose.topClip > 0.001) y = -smoothMin(-y, -top, k);
    if (pose.botClip > 0.001) y = smoothMin(y, bottom, k);
    path += `${i === 0 ? "M" : "L"}${(ex + rx * Math.cos(angle)).toFixed(2)} ${(ey + y).toFixed(2)}`;
  }
  return `${path}Z`;
}

/** One frame of the launch mascot at `seconds`, growing out of the native splash's ball (`startRadius`, centered). */
export function launchFrame(seconds: number, width: number, height: number, startRadius: number): LaunchFrame {
  "worklet";
  const grow = easeOutBack(Math.min(1, seconds / INTRO_GROW));
  const radius = mix(startRadius, Math.min(width * 0.165, height * 0.095), grow);
  const cy = mix(height * 0.5, height * 0.44, grow);
  const { pose, step, stepAt } = poseAt(seconds);
  const compute = step >= 0 && THINKING[step]!.compute === true;
  const breath = Math.sin(seconds * (compute ? 9 : 2.2)) * (compute ? 0.012 : 0.006);

  const startR = radius * 0.96;
  const span = Math.max(width * 1.28, height * 0.62) - startR;
  const fadeIn = Math.min(1, seconds / INTRO_GROW);
  const phase = (seconds * 0.22) % 1;
  const rings: LaunchRing[] = [];
  for (let i = 0; i < RING_COUNT; i++) {
    const p = (phase + i / RING_COUNT) % 1;
    rings.push({
      radius: startR + (1 - (1 - p) ** 1.55) * span,
      alpha: (1 - p) ** 1.45 * 0.22 * fadeIn,
    });
  }
  rings.sort((a, b) => b.radius - a.radius);

  const sparkWave = step >= 0 && THINKING[step]!.spark === true ? 0.85 * Math.max(0, 1 - stepAt / 1.2) : 0;
  const level = Math.max(Math.max(0, 1 - seconds / 1.2), sparkWave);
  const wave = {
    radius: startR + (1 - level) * (radius * 2.45 - startR),
    alpha: level ** 1.3 * 0.25,
  };

  const blink = blinkAt(seconds);
  const driftX = Math.sin(seconds * 1.8) * radius * 0.012;
  const driftY = Math.cos(seconds * 1.4) * radius * 0.008;
  const sx = pose.scaleX + breath;
  const sy = pose.scaleY - breath;
  const gazeX = width / 2 + (pose.gazeX * radius + driftX) * sx;
  const gazeY = cy + (pose.gazeY * radius + driftY) * sy;
  const gap = pose.gap * radius * sx;
  const eyeRadius = radius * Math.min(sx, sy);
  return {
    cy,
    rx: radius * sx,
    ry: radius * sy,
    rings,
    wave,
    leftEye: eyePath(gazeX - gap, gazeY, eyeRadius, pose, blink),
    rightEye: eyePath(gazeX + gap, gazeY, eyeRadius, pose, blink),
  };
}

/** The opacity of loading dot `index` (0–2) at `seconds`. */
export function launchDotOpacity(seconds: number, index: number) {
  "worklet";
  const x = (((seconds + 0.16 * (2 - index)) / 1.4) % 1 + 1) % 1;
  if (x < 0.4) return 0.22 + 0.5 * (x / 0.4);
  if (x < 0.8) return 0.72 - 0.5 * ((x - 0.4) / 0.4);
  return 0.22;
}
