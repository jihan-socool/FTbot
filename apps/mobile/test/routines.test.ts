import { describe, expect, it } from "vitest";

import { EVERY_DAY, lastRuns, passedOnce, routineChanges, routineDraft, routineRuns, runLine, scheduleDraft, scheduleInput, scheduleLine, startedBy, type Routine, type RoutineRun } from "../src/lib/routines.ts";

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

describe("editing a routine on the phone", () => {
  const NOW = new Date(2026, 11, 10, 8, 0).getTime();
  const daily = { id: "r1", name: "Comments", prompt: "Reply to comments", botId: "b1", enabled: true, schedule: { type: "daily", time: "18:30", weekdays: [1, 3, 5] } } as unknown as Routine;

  it("starts a new routine every day at nine, and reads an existing one's schedule", () => {
    expect(routineDraft(undefined, "b2")).toEqual({ name: "", prompt: "", botId: "b2", enabled: true, schedule: { kind: "daily", time: "09:00", weekdays: EVERY_DAY } });
    expect(routineDraft(daily, "b2").schedule).toEqual({ kind: "daily", time: "18:30", weekdays: [1, 3, 5] });
    expect(scheduleDraft({ ...daily, schedule: { type: "cron", expression: "0 9 * * *" } } as unknown as Routine)).toBeNull();
  });

  it("sends only what changed, so a schedule set on the computer stays as it is", () => {
    const before = routineDraft(daily, "b1");
    expect(routineChanges(before, { ...before, name: " Comments ", enabled: false }, NOW)).toEqual({ enabled: false });
    expect(routineChanges(before, { ...before, schedule: { kind: "interval", everyMinutes: 120 } }, NOW)).toEqual({
      schedule: { type: "interval", everyMinutes: 120, anchorAt: NOW + 120 * 60_000 },
    });
  });

  it("turns a picked day and time into one local moment", () => {
    expect(scheduleInput({ kind: "once", date: "2026-12-11", time: "07:45" }, NOW)).toEqual({ type: "once", at: new Date(2026, 11, 11, 7, 45).getTime() });
    expect(scheduleInput({ kind: "daily", time: "09:00", weekdays: [5, 1] }, NOW)).toEqual({ type: "daily", time: "09:00", weekdays: [1, 5] });
  });

  it("keeps a past one-off time as it was, and will not save it while the routine is on", () => {
    const once = { ...daily, schedule: { type: "once", at: new Date(2026, 11, 9, 7, 45).getTime() } } as unknown as Routine;
    const draft = routineDraft(once, "b1");
    expect(draft.schedule).toEqual({ kind: "once", date: "2026-12-09", time: "07:45" });
    expect(passedOnce(draft, NOW)).toBe(true);
    expect(passedOnce({ ...draft, enabled: false }, NOW)).toBe(false);
    expect(passedOnce({ ...draft, schedule: { kind: "once", date: "2026-12-11", time: "07:45" } }, NOW)).toBe(false);
  });

  it("lists one routine's runs newest first, and says what started each", () => {
    const run = (id: string, at: number, extra: Partial<RoutineRun> = {}) => ({ id, routineId: "r1", scheduledFor: at, status: "completed", manual: false, ...extra }) as RoutineRun;
    const runs = [run("a", 1), run("b", 3, { triggerSource: "webhook" }), run("c", 2, { routineId: "r2" }), run("d", 2, { manual: true })];
    expect(routineRuns(runs, "r1").map((item) => item.id)).toEqual(["b", "d", "a"]);
    expect(routineRuns(runs, "r1").map(startedBy)).toEqual(["Webhook", "Run by hand", "On schedule"]);
    expect(startedBy(run("e", 1, { triggerSource: "webhook", eventSource: "app" }))).toBe("App event");
  });
});
