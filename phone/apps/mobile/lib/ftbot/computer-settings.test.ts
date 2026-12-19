import { describe, expect, it } from "vitest";
import {
  type ComputerEngine,
  engineState,
  type UsageGroup,
  updatesItself,
  usageBars,
  usageCost,
  usageRange,
  usageTokens,
} from "./computer-settings";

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

describe("the usage chart", () => {
  const day = (key: string, input: number, costUsd: number | null): UsageGroup => ({
    key: `day:${key}`,
    label: key,
    turns: 1,
    input,
    output: 0,
    costUsd,
    estimatedUsd: null,
  });

  it("counts back whole days from today", () => {
    expect(usageRange(7, new Date(Date.UTC(2026, 11, 19, 13, 0)))).toEqual({ from: "2026-12-13", to: "2026-12-19" });
    expect(usageRange(1, new Date(Date.UTC(2026, 0, 1, 0, 5)))).toEqual({ from: "2026-01-01", to: "2026-01-01" });
    expect(usageRange(1, new Date("2026-12-19T07:00:00+08:00"))).toEqual({ from: "2026-12-18", to: "2026-12-18" });
  });

  it("gives every day a bar, empty days included", () => {
    const bars = usageBars({ from: "2026-12-28", to: "2027-01-02" }, [day("2026-12-30", 50, 0.25), day("2027-01-02", 10, null)]);
    expect(bars.map((bar) => bar.key)).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
    expect(bars[2]).toEqual({ key: "2026-12-30", tokens: 50, cost: 0.25 });
    expect(bars[5]).toEqual({ key: "2027-01-02", tokens: 10, cost: 0 });
  });

  it("adds a long range up by month", () => {
    const bars = usageBars(usageRange(365, new Date(Date.UTC(2026, 11, 19))), [day("2026-12-01", 5, 1), day("2026-12-19", 7, 2)]);
    expect(bars).toHaveLength(13);
    expect(bars.at(-1)).toEqual({ key: "2026-12", tokens: 12, cost: 3 });
  });
});
