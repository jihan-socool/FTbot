import { describe, expect, it } from "vitest";
import appConfig from "../../app.json";
import { launchDotOpacity, launchFrame, launchSettled, SPLASH_BALL_RADIUS, SPLASH_IMAGE_WIDTH } from "./launch";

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
  it("starts exactly as the native splash image: same ball, eyes open, no ripples", () => {
    const splash = appConfig.expo.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen");
    expect(JSON.stringify(splash)).toContain(`"imageWidth":${SPLASH_IMAGE_WIDTH}`);
    const first = launchFrame(0, 400, 800);
    expect(first.cy).toBe(400);
    expect(first.rx).toBeCloseTo(SPLASH_BALL_RADIUS, 0);
    expect(first.wave.alpha).toBe(0);
    for (const ring of first.rings) expect(ring.alpha).toBe(0);
  });

  it("grows to its place above the middle, then blinks", () => {
    const settled = launchFrame(1, 400, 800);
    expect(settled.cy).toBeCloseTo(352, 0);
    expect(settled.rx).toBeCloseTo(66, 0);
    expect(launchFrame(0.73, 400, 800).leftEye).not.toBe(launchFrame(0.9, 400, 800).leftEye);
  });

  it("keeps its ripples inside the fade", () => {
    for (const seconds of [0, 0.3, 2, 7.5]) {
      for (const ring of launchFrame(seconds, 400, 800).rings) {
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
