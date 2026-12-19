import { describe, expect, it } from "vitest";
import { launchDotOpacity, launchFrame, launchSettled } from "./launch";

describe("when the launch screen gives way", () => {
  it("waits for the app to load", () => {
    expect(launchSettled(false, false, null)).toBe(false);
  });

  it("goes at once without a paired computer", () => {
    expect(launchSettled(true, false, null)).toBe(true);
  });

  it("waits while the paired computer is still being reached", () => {
    expect(launchSettled(true, true, null)).toBe(false);
    expect(launchSettled(true, true, { kind: "connecting", route: "relay", attempt: 0 })).toBe(false);
    expect(launchSettled(true, true, { kind: "waiting", retryAt: 1, attempt: 1, offline: false })).toBe(false);
  });

  it("goes once the computer answers, refuses, or is out of fast retries", () => {
    expect(launchSettled(true, true, { kind: "stopped", reason: "refused" })).toBe(true);
    expect(launchSettled(true, true, { kind: "waiting", retryAt: 1, attempt: 5, offline: true })).toBe(true);
  });
});

describe("the launch mascot", () => {
  it("starts as the native splash's ball and grows to its place above the middle", () => {
    const first = launchFrame(0, 400, 800, 27);
    expect(first.cy).toBe(400);
    expect(first.rx).toBeCloseTo(27, 0);
    const settled = launchFrame(1, 400, 800, 27);
    expect(settled.cy).toBeCloseTo(352, 0);
    expect(settled.rx).toBeCloseTo(66, 0);
  });

  it("starts with its eyes shut and opens them", () => {
    const shut = launchFrame(0, 400, 800, 27).leftEye;
    const open = launchFrame(1, 400, 800, 27).leftEye;
    expect(shut).toMatch(/^M.*Z$/);
    expect(open).not.toBe(shut);
  });

  it("keeps its ripples inside the fade", () => {
    for (const seconds of [0, 0.3, 2, 7.5]) {
      for (const ring of launchFrame(seconds, 400, 800, 27).rings) {
        expect(ring.alpha).toBeGreaterThanOrEqual(0);
        expect(ring.alpha).toBeLessThanOrEqual(0.22);
      }
    }
  });

  it("pulses its loading dots one after another", () => {
    expect(launchDotOpacity(0, 0)).not.toBeCloseTo(launchDotOpacity(0, 2), 2);
    for (const index of [0, 1, 2]) expect(launchDotOpacity(3.3, index)).toBeLessThanOrEqual(0.72);
  });
});
