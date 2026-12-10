import { describe, expect, it } from "vitest";

import { lastRuns, runLine, scheduleLine, type Routine, type RoutineRun } from "../src/lib/routines.ts";

const routine = (schedule: Routine["schedule"]) => ({ id: "r", name: "r", schedule }) as Routine;
const run = (id: string, status: RoutineRun["status"], finishedAt: number) => ({ id, routineId: "r", status, scheduledFor: 0, finishedAt }) as RoutineRun;

describe("routines on the phone", () => {
  it("says how often a routine runs", () => {
    expect(scheduleLine(routine({ type: "daily", time: "09:00", weekdays: [1, 2, 3, 4, 5] }))).toBe("Weekdays at 09:00");
    expect(scheduleLine(routine({ type: "interval", everyMinutes: 120, anchorAt: 0 }))).toBe("Every 2 h");
  });

  it("shows each routine's newest run", () => {
    const newest = lastRuns([run("a", "failed", 5), run("b", "completed", 9), run("c", "completed", 2)]).get("r");
    expect(newest?.id).toBe("b");
    expect(runLine(newest)).toEqual({ text: "Last run done", tone: "ok" });
    expect(runLine(undefined).tone).toBe("none");
  });
});
