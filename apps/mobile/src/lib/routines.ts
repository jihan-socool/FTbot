import type { Routine, RoutineRun } from "../../../../packages/phone-protocol/src/routines.ts";

export type { Routine, RoutineRun };

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function days(weekdays: number[] | undefined): string {
  if (!weekdays || weekdays.length === 0 || weekdays.length === 7) return "Every day";
  const set = [...weekdays].sort((a, b) => a - b);
  if (set.join() === "1,2,3,4,5") return "Weekdays";
  if (set.join() === "0,6") return "Weekends";
  return set.map((day) => DAYS[day]).join(", ");
}

/** How often a routine runs, in a few words. */
export function scheduleLine(routine: Routine): string {
  const schedule = routine.schedule;
  if (schedule.type === "daily") return `${days(schedule.weekdays)} at ${schedule.time}`;
  if (schedule.type === "interval") {
    const every = schedule.everyMinutes % 60 === 0 ? `${schedule.everyMinutes / 60} h` : `${schedule.everyMinutes} min`;
    return `Every ${every}${schedule.weekdays ? `, ${days(schedule.weekdays)}` : ""}`;
  }
  if (schedule.type === "once") return "Once";
  return "Custom schedule";
}

/** Each routine's newest run. */
export function lastRuns(runs: RoutineRun[]): Map<string, RoutineRun> {
  const newest = new Map<string, RoutineRun>();
  const at = (run: RoutineRun) => run.finishedAt ?? run.startedAt ?? run.scheduledFor;
  for (const run of runs) {
    const seen = newest.get(run.routineId);
    if (!seen || at(run) > at(seen)) newest.set(run.routineId, run);
  }
  return newest;
}

export function runLine(run: RoutineRun | undefined): { text: string; tone: "ok" | "bad" | "busy" | "none" } {
  if (!run) return { text: "Not run yet", tone: "none" };
  if (run.status === "running" || run.status === "queued" || run.status === "waiting") return { text: "Running now", tone: "busy" };
  if (run.status === "completed") return { text: "Last run done", tone: "ok" };
  if (run.status === "failed") return { text: "Last run failed", tone: "bad" };
  if (run.status === "cancelled") return { text: "Last run stopped", tone: "none" };
  return { text: "Last run skipped", tone: "none" };
}
