// Local zoom, flick momentum and the two ways a finger drives the remote page, after OpenBot's GestureCore.

/** Touch: a finger scrolls and taps the page where it lands. Trackpad: a finger moves a pointer that taps where it is. */
export type GestureMode = "touch" | "trackpad";

/** Local magnification only; the computer's page never zooms. `x`/`y` are the top-left of the visible window as
 * fractions of the page, so the identity shows the whole page. */
export interface Zoom {
  scale: number;
  x: number;
  y: number;
}

export const NO_ZOOM: Zoom = { scale: 1, x: 0, y: 0 };
export const ZOOM_LIMITS = { min: 1, max: 6 } as const;
export const MOMENTUM = { decay: 0.94, cutoff: 0.5 } as const;
/** A two-finger gesture whose spread changes this much is a pinch, otherwise a pan. */
export const PINCH_START = 0.08;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function clampPan(zoom: Zoom): Zoom {
  const limit = Math.max(0, 1 - 1 / zoom.scale);
  return { scale: zoom.scale, x: clamp(zoom.x, 0, limit), y: clamp(zoom.y, 0, limit) };
}

/** `at` is a point on the shown view, 0 to 1 across each side; the result is the same point on the page. */
export function pageAt(zoom: Zoom, at: { x: number; y: number }): { x: number; y: number } {
  return { x: clamp(zoom.x + at.x / zoom.scale, 0, 1), y: clamp(zoom.y + at.y / zoom.scale, 0, 1) };
}

/** Where a page point shows on the view, 0 to 1 across each side when it is visible. */
export function viewAt(zoom: Zoom, at: { x: number; y: number }): { x: number; y: number } {
  return { x: (at.x - zoom.x) * zoom.scale, y: (at.y - zoom.y) * zoom.scale };
}

/** Zooms by `factor` about `centre` (a view point), keeping what is under it in place. */
export function pinch(zoom: Zoom, factor: number, centre: { x: number; y: number }): Zoom {
  if (!(factor > 0) || !Number.isFinite(factor)) return zoom;
  const scale = clamp(zoom.scale * factor, ZOOM_LIMITS.min, ZOOM_LIMITS.max);
  const anchor = pageAt(zoom, centre);
  return clampPan({ scale, x: anchor.x - centre.x / scale, y: anchor.y - centre.y / scale });
}

/** Moves the visible window with fingers that travelled `dx`/`dy` across the view. */
export function pan(zoom: Zoom, dx: number, dy: number): Zoom {
  return clampPan({ scale: zoom.scale, x: zoom.x - dx / zoom.scale, y: zoom.y - dy / zoom.scale });
}

/** Pans just enough to keep a page point inside the visible window. */
export function follow(zoom: Zoom, at: { x: number; y: number }): Zoom {
  const size = 1 / zoom.scale;
  const x = at.x < zoom.x ? at.x : at.x > zoom.x + size ? at.x - size : zoom.x;
  const y = at.y < zoom.y ? at.y : at.y > zoom.y + size ? at.y - size : zoom.y;
  return x === zoom.x && y === zoom.y ? zoom : clampPan({ scale: zoom.scale, x, y });
}

/** One display frame of a flick: the wheel delta to send now and what is left, or null once it has died out. */
export function coast(velocity: { x: number; y: number }): { x: number; y: number } | null {
  if (Math.abs(velocity.x) <= MOMENTUM.cutoff && Math.abs(velocity.y) <= MOMENTUM.cutoff) return null;
  return { x: velocity.x * MOMENTUM.decay, y: velocity.y * MOMENTUM.decay };
}

/** The nearest page point to `at` that the visible window shows. */
export function inView(zoom: Zoom, at: { x: number; y: number }): { x: number; y: number } {
  const size = 1 / zoom.scale;
  return { x: clamp(at.x, zoom.x, zoom.x + size), y: clamp(at.y, zoom.y, zoom.y + size) };
}
