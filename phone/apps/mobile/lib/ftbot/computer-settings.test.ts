import { describe, expect, it } from "vitest";
import { type ComputerEngine, engineState, updatesItself, usageCost, usageTokens } from "./computer-settings";

const engine = (snapshot: ComputerEngine["snapshot"]): ComputerEngine => ({
  instanceId: "codex",
  driverKind: "codex",
  displayName: "Codex",
  snapshot,
  models: { default: "m", options: [] },
});

describe("the computer's settings on the phone", () => {
  it("leaves the desktop app's own updates to the desktop app", () => {
    expect(updatesItself({ current: "0.2.0", install: "desktop", available: false })).toBe(true);
    expect(updatesItself({ current: "0.2.0", install: "managed", available: false })).toBe(true);
    expect(updatesItself({ current: "0.2.0", install: "npm", available: false })).toBe(false);
  });

  it("tells a ready engine from a signed-out or unavailable one", () => {
    expect(engineState(engine({ state: "available" }))).toBe("ready");
    expect(engineState(engine({ state: "available", authenticated: false }))).toBe("signed-out");
    expect(engineState(engine({ state: "unavailable", reason: "not installed" }))).toBe("unavailable");
  });

  it("counts input and output tokens and falls back to the estimated cost", () => {
    const group = { key: "total", label: "total", turns: 2, input: 100, output: 20, costUsd: null, estimatedUsd: 0.5 };
    expect(usageTokens(group)).toBe(120);
    expect(usageCost(group)).toBe(0.5);
    expect(usageCost({ ...group, costUsd: 0.2 })).toBe(0.2);
  });
});
