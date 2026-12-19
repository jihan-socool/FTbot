import { describe, expect, it } from "vitest";
import { coast, follow, inView, MOMENTUM, NO_ZOOM, pageAt, pan, pinch, viewAt, ZOOM_LIMITS } from "./browser-gestures";

describe("browser gestures", () => {
  it("zooms about the fingers, keeping the page point under them in place", () => {
    const centre = { x: 0.25, y: 0.75 };
    const under = pageAt(NO_ZOOM, centre);
    const zoomed = pinch(NO_ZOOM, 2, centre);
    expect(zoomed.scale).toBe(2);
    expect(pageAt(zoomed, centre)).toEqual(under);
    expect(viewAt(zoomed, under)).toEqual(centre);
  });

  it("keeps zoom between 1× and 6× and the window on the page", () => {
    expect(pinch(NO_ZOOM, 0.5, { x: 0.5, y: 0.5 })).toEqual(NO_ZOOM);
    expect(pinch(NO_ZOOM, 100, { x: 1, y: 1 })).toMatchObject({ scale: ZOOM_LIMITS.max });
    const zoomed = pinch(NO_ZOOM, 2, { x: 0.5, y: 0.5 });
    expect(pan(zoomed, 5, 5)).toMatchObject({ x: 0, y: 0 });
    expect(pan(zoomed, -5, -5)).toMatchObject({ x: 0.5, y: 0.5 });
    expect(pan(NO_ZOOM, 0.3, 0.3)).toEqual(NO_ZOOM);
  });

  it("pans a zoomed view just enough to keep the pointer in sight", () => {
    const zoomed = { scale: 2, x: 0, y: 0 };
    expect(follow(zoomed, { x: 0.25, y: 0.25 })).toBe(zoomed);
    expect(follow(zoomed, { x: 0.8, y: 0.1 })).toMatchObject({ x: 0.30000000000000004, y: 0 });
  });

  it("lets a flick coast and die out", () => {
    let velocity: { x: number; y: number } | null = { x: 0, y: 40 };
    let travelled = 0;
    let frames = 0;
    while (velocity) {
      travelled += velocity.y;
      velocity = coast(velocity);
      frames += 1;
    }
    expect(frames).toBeGreaterThan(30);
    expect(frames).toBeLessThan(120);
    expect(travelled).toBeLessThan(40 / (1 - MOMENTUM.decay));
  });

  it("brings a point outside the zoomed window to its nearest visible edge", () => {
    const zoom = { scale: 4, x: 0.5, y: 0.5 };
    expect(inView(zoom, { x: 0.1, y: 0.9 })).toEqual({ x: 0.5, y: 0.75 });
    expect(inView(zoom, { x: 0.6, y: 0.6 })).toEqual({ x: 0.6, y: 0.6 });
  });
});
