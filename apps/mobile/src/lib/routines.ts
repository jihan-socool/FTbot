import type { AppTrigger } from "../../../../packages/phone-protocol/src/app-triggers.ts";
import type { Routine, RoutineRun, RoutineScheduleInput } from "../../../../packages/phone-protocol/src/routines.ts";
import type { WebhookTrigger } from "../../../../packages/phone-protocol/src/webhooks.ts";

export type { AppTrigger, Routine, RoutineRun, WebhookTrigger };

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

export type ScheduleDraft =
  | { kind: "daily"; time: string; weekdays: number[] }
  | { kind: "interval"; everyMinutes: number }
  | { kind: "once"; date: string; time: string };

export interface RoutineDraft {
  name: string;
  prompt: string;
  botId: string;
  enabled: boolean;
  schedule: ScheduleDraft | null;
}

export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
export const INTERVALS = [15, 30, 60, 120, 240, 480, 720, 1440];

const pad = (n: number) => String(n).padStart(2, "0");
const localDate = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
const localTime = (at: Date) => `${pad(at.getHours())}:${pad(at.getMinutes())}`;

export const everyLine = (minutes: number) => (minutes % 60 === 0 ? `Every ${minutes / 60} h` : `Every ${minutes} min`);

export function scheduleDraft(routine: Routine | undefined): ScheduleDraft | null {
  const schedule = routine?.schedule;
  if (!schedule) return { kind: "daily", time: "09:00", weekdays: EVERY_DAY };
  if (schedule.type === "daily") return { kind: "daily", time: schedule.time, weekdays: schedule.weekdays.length ? schedule.weekdays : EVERY_DAY };
  if (schedule.type === "interval") return { kind: "interval", everyMinutes: schedule.everyMinutes };
  if (schedule.type === "once") {
    const at = new Date(schedule.at);
    return { kind: "once", date: localDate(at), time: localTime(at) };
  }
  return null;
}

export function routineDraft(routine: Routine | undefined, botId: string): RoutineDraft {
  return {
    name: routine?.name ?? "",
    prompt: routine?.prompt ?? "",
    botId: routine?.botId ?? botId,
    enabled: routine?.enabled ?? true,
    schedule: scheduleDraft(routine),
  };
}

export function scheduleInput(draft: ScheduleDraft, now = Date.now()): RoutineScheduleInput {
  if (draft.kind === "daily") return { type: "daily", time: draft.time, weekdays: [...draft.weekdays].sort((a, b) => a - b) };
  if (draft.kind === "interval") return { type: "interval", everyMinutes: draft.everyMinutes, anchorAt: now + draft.everyMinutes * 60_000 };
  const [y, m, d] = draft.date.split("-").map(Number);
  const [h, min] = draft.time.split(":").map(Number);
  return { type: "once", at: new Date(y!, m! - 1, d!, h, min).getTime() };
}

export function passedOnce(draft: RoutineDraft, now = Date.now()): boolean {
  return draft.enabled && draft.schedule?.kind === "once" && (scheduleInput(draft.schedule, now) as { at: number }).at <= now;
}

export function routineChanges(before: RoutineDraft, after: RoutineDraft, now = Date.now()): Record<string, unknown> {
  const changes: Record<string, unknown> = {};
  if (after.name.trim() !== before.name) changes.name = after.name.trim();
  if (after.prompt.trim() !== before.prompt) changes.prompt = after.prompt.trim();
  if (after.enabled !== before.enabled) changes.enabled = after.enabled;
  if (after.schedule && JSON.stringify(after.schedule) !== JSON.stringify(before.schedule)) changes.schedule = scheduleInput(after.schedule, now);
  return changes;
}

export function routineRuns(runs: RoutineRun[], routineId: string): RoutineRun[] {
  const at = (run: RoutineRun) => run.finishedAt ?? run.startedAt ?? run.scheduledFor;
  return runs.filter((run) => run.routineId === routineId).sort((a, b) => at(b) - at(a));
}

export function startedBy(run: RoutineRun): string {
  if (run.eventSource === "app") return "App event";
  if (run.triggerSource === "webhook") return "Webhook";
  if (run.triggerSource === "startup") return "At start-up";
  if (run.triggerSource === "api") return "API";
  return run.manual || run.triggerSource === "manual" ? "Run by hand" : "On schedule";
}
