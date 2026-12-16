import { describe, expect, it } from "vitest";
import { type ComputerEngine, engineState, monthSoFar, usageCost, usageTokens } from "./computer-settings";

const engine = (snapshot: ComputerEngine["snapshot"]): ComputerEngine => ({
  instanceId: "codex",
  driverKind: "codex",
  displayName: "Codex",
  snapshot,
  models: { default: "m", options: [] },
});

describe("the computer's settings on the phone", () => {
  it("reads the usage range as this month so far", () => {
    expect(monthSoFar(new Date(2026, 11, 16, 22, 30))).toEqual({ from: "2026-12-01", to: "2026-12-16" });
    expect(monthSoFar(new Date(2026, 0, 1))).toEqual({ from: "2026-01-01", to: "2026-01-01" });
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
