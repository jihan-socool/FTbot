import { t } from "@lingui/core/macro";
import type { RpcInput, RpcOutput } from "@rakazo/contracts";
import { ONCE_ROUTINE_CRON, presetFromCron } from "@rakazo/core";
import type { FtbotClient } from "./client";
import { FtbotUnavailable } from "./rpc";

/** The computer's `RoutineSchedule` (packages/phone-protocol). `daily` and a restricted `interval` follow the
 * computer's own clock; `cron` names its zone. */
export type FtbotSchedule =
  | { type: "cron"; expression: string; timeZone: string }
  | { type: "once"; at: number }
  | { type: "daily"; time: string; weekdays: number[] }
  | {
      type: "interval";
      everyMinutes: number;
      anchorAt?: number;
      weekdays?: number[];
      window?: { start: string; end: string };
      endsAt?: number;
    }
  | { type: "limit_reset"; engine: string; repeat?: string; at?: number | null };

/** The fields of the computer's `Routine` (packages/phone-protocol) this app reads. */
type FtbotRoutine = {
  id: string;
  botId: string;
  groupId?: string;
  name: string;
  prompt: string;
  enabled: boolean;
  schedule: FtbotSchedule;
  nextRunAt: number | null;
  createdAt: number;
};

/** The fields of the computer's `RoutineRun` (packages/phone-protocol) this app reads. */
type FtbotRun = {
  id: string;
  routineId: string;
  botId: string;
  groupId?: string;
  status: "queued" | "running" | "waiting" | "completed" | "failed" | "cancelled" | "missed";
  scheduledFor: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  report?: { state: string; messageId?: string };
  createdAt: number;
};

type Routine = RpcOutput<"routines/list">[number];
type RoutineRun = RpcOutput<"routines/history">["runs"][number];

const ACTIVE = new Set<FtbotRun["status"]>(["queued", "running", "waiting"]);
const iso = (ms: number | undefined) => (ms ? new Date(ms).toISOString() : null);
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const MINUTES_PER_DAY = 1_440;
const MIN_INTERVAL_MINUTES = 5;
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** A schedule as Rakazo's editor shows it. `exact` is false when the computer's schedule says more than the crons can,
 * so the phone shows it but leaves changing it to the computer. */
export function shownSchedule(schedule: FtbotSchedule): { crons: string[]; timezone: string; exact: boolean } {
  switch (schedule.type) {
    case "cron":
      return { crons: [schedule.expression], timezone: schedule.timeZone, exact: true };
    case "once":
      return { crons: [ONCE_ROUTINE_CRON], timezone: deviceZone(), exact: true };
    case "daily": {
      const [hour = "9", minute = "0"] = schedule.time.split(":");
      const days = cronWeekdays(schedule.weekdays);
      return { crons: [`${Number(minute)} ${Number(hour)} * * ${days}`], timezone: deviceZone(), exact: true };
    }
    case "interval": {
      const { everyMinutes: minutes } = schedule;
      const cron =
        minutes % MINUTES_PER_DAY === 0
          ? `0 0 */${minutes / MINUTES_PER_DAY} * *`
          : minutes % 60 === 0
            ? `0 */${minutes / 60} * * *`
            : `*/${minutes} * * * *`;
      const restricted = Boolean(schedule.weekdays || schedule.window || schedule.endsAt !== undefined);
      return { crons: [cron], timezone: deviceZone(), exact: !restricted };
    }
    default:
      return { crons: [], timezone: deviceZone(), exact: false };
  }
}

/** Rakazo's editor names Monday to Friday `1-5` and every day `*`. */
function cronWeekdays(weekdays: readonly number[]): string {
  const days = [...new Set(weekdays)].sort();
  if (days.length === 0 || days.length >= 7) return "*";
  return days.join(",") === "1,2,3,4,5" ? "1-5" : days.join(",");
}

function weekdaysOf(field: string): number[] | null {
  if (field === "*") return EVERY_DAY;
  const days = new Set<number>();
  for (const part of field.split(",")) {
    const range = /^(\d)(?:-(\d))?$/.exec(part);
    if (!range) return null;
    const from = Number(range[1]);
    const to = Number(range[2] ?? range[1]);
    if (from > to || to > 7) return null;
    for (let day = from; day <= to; day += 1) days.add(day % 7);
  }
  return [...days].sort();
}

const pad = (value: number) => String(value).padStart(2, "0");

/** The schedule the computer stores for what Rakazo's editor picked. Intervals stay intervals (a cron step would restart
 * at each hour or day), and a routine that ran on the computer's clock keeps doing so. */
export function scheduleFor(
  crons: readonly string[],
  timezone: string,
  runAt: string | undefined,
  previous: FtbotSchedule | undefined,
  now = Date.now(),
): FtbotSchedule {
  if (crons.length > 1) throw new Error(t`A routine on FTbot runs on one schedule.`);
  const cron = crons[0]?.trim().replace(/\s+/g, " ");
  if (!cron) throw new Error(t`Choose when this routine runs.`);
  if (cron === ONCE_ROUTINE_CRON) {
    const at = runAt ? Date.parse(runAt) : Number.NaN;
    if (!Number.isFinite(at)) throw new Error(t`Choose when this routine runs.`);
    return { type: "once", at };
  }
  const preset = presetFromCron(cron);
  if (preset.freq === "Interval") {
    const everyMinutes = preset.n * (preset.unit === "days" ? MINUTES_PER_DAY : preset.unit === "hours" ? 60 : 1);
    if (everyMinutes < MIN_INTERVAL_MINUTES || everyMinutes > MINUTES_PER_DAY)
      throw new Error(t`FTbot runs a routine at most every 5 minutes and at least once a day.`);
    if (previous?.type === "interval") return { ...previous, everyMinutes };
    return { type: "interval", everyMinutes, anchorAt: now };
  }
  const [minute = "", hour = "", day = "", month = "", weekdays = ""] = cron.split(" ");
  const days = day === "*" && month === "*" ? weekdaysOf(weekdays) : null;
  if (previous?.type === "daily" && days && /^\d+$/.test(minute) && /^\d+$/.test(hour))
    return { type: "daily", time: `${pad(Number(hour))}:${pad(Number(minute))}`, weekdays: days };
  return { type: "cron", expression: cron, timeZone: timezone };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, field]) => field !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, field]) => [key, canonical(field)]),
    );
  return value;
}

const sameSchedule = (a: FtbotSchedule, b: FtbotSchedule) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

function routine(found: FtbotRoutine, runs: readonly FtbotRun[], withActive: boolean): Routine {
  const own = runs.filter((run) => run.routineId === found.id);
  const active = withActive ? own.find((run) => ACTIVE.has(run.status)) : undefined;
  const { exact, ...shown } = shownSchedule(found.schedule);
  return {
    id: found.id,
    botId: found.botId,
    name: found.name,
    prompt: found.prompt,
    ...shown,
    active: found.enabled,
    ...(active ? { activeRunId: active.id } : {}),
    notify: true,
    inChat: false,
    webhookEnabled: false,
    githubEnabled: false,
    messageProvider: null,
    emailSenders: null,
    eventFilters: {},
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
    watch: null,
    watchState: null,
    lastRunAt: iso(own[0]?.startedAt ?? own[0]?.scheduledFor),
    nextRunAt: iso(found.nextRunAt ?? undefined),
    endsAt: null,
    createdAt: new Date(found.createdAt).toISOString(),
    editable: exact,
  };
}

const RUN_STATUS: Record<FtbotRun["status"], RoutineRun["status"]> = {
  queued: "queued",
  running: "running",
  waiting: "waiting_input",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  missed: "failed",
};

function routineRun(run: FtbotRun): RoutineRun {
  return {
    id: run.id,
    botId: run.botId,
    groupId: run.groupId ?? null,
    status: RUN_STATUS[run.status],
    error: run.error ?? null,
    createdAt: new Date(run.createdAt).toISOString(),
    startedAt: iso(run.startedAt),
    lateSince: null,
    completedAt: iso(run.finishedAt),
    messageId: run.report?.messageId ?? null,
  };
}

const enc = encodeURIComponent;
const HISTORY_PAGE = 20;

async function everything(client: FtbotClient, signal?: AbortSignal) {
  const reply = await client.api<{ routines?: FtbotRoutine[]; runs?: FtbotRun[] }>(
    "GET",
    "/api/routines",
    undefined,
    signal,
  );
  return { routines: reply.routines ?? [], runs: reply.runs ?? [] };
}

async function savedRoutine(client: FtbotClient, saved: FtbotRoutine | undefined, signal?: AbortSignal) {
  if (!saved) throw new Error(t`This routine is no longer on the computer.`);
  const { runs } = await everything(client, signal);
  return routine(saved, runs, false);
}

type Started = { runId: string; groupId: string | null };
const creating = new Map<string, Promise<Routine>>();
/** By the Run tap's nonce, kept for the session: a retry of the same tap gets the same run. */
const started = new Map<string, Promise<Started>>();

/** Starts a run unless one of this routine's runs is already on its way; the computer starts another on every call. */
async function startRun(client: FtbotClient, routineId: string, signal?: AbortSignal): Promise<Started> {
  const { runs } = await everything(client, signal);
  const running = runs.find((run) => run.routineId === routineId && ACTIVE.has(run.status));
  if (running) return { runId: running.id, groupId: running.groupId ?? null };
  const reply = await client.api<{ run: FtbotRun }>("POST", `/api/routines/${enc(routineId)}/run`, {}, signal);
  return { runId: reply.run.id, groupId: reply.run.groupId ?? null };
}

export async function routinesRpc(
  client: FtbotClient,
  procedure: string,
  input: Record<string, unknown>,
  signal?: AbortSignal,
) {
  switch (procedure) {
    case "routines/list": {
      const { botId, includeActiveRuns } = input as RpcInput<"routines/list">;
      const { routines, runs } = await everything(client, signal);
      return routines
        .filter((found) => found.botId === botId && !found.groupId)
        .map((found) => routine(found, runs, includeActiveRuns === true));
    }
    case "routines/listForMentions": {
      const { botIds } = input as RpcInput<"routines/listForMentions">;
      const { routines, runs } = await everything(client, signal);
      return botIds.map((botId) => ({
        botId,
        routines: routines.filter((found) => found.botId === botId && !found.groupId).map((found) => routine(found, runs, false)),
      }));
    }
    case "routines/history": {
      const { routineId, before, limit } = input as RpcInput<"routines/history">;
      const { runs } = await everything(client, signal);
      const own = runs
        .filter((run) => run.routineId === routineId)
        .map(routineRun)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      const start = before ? own.findIndex((run) => run.id === before.id) + 1 : 0;
      const page = own.slice(start, start + (limit ?? HISTORY_PAGE));
      const last = page.at(-1);
      return {
        runs: page,
        nextCursor: last && start + page.length < own.length ? { id: last.id, createdAt: last.createdAt } : null,
      };
    }
    case "routines/create": {
      const create = input as RpcInput<"routines/create"> & { runAt?: string };
      if (create.endsAt) throw new FtbotUnavailable("routines/create");
      const body = {
        botId: create.botId,
        name: create.name,
        prompt: create.prompt,
        enabled: create.active ?? false,
        schedule: scheduleFor(create.crons ?? [], create.timezone ?? deviceZone(), create.runAt, undefined),
      };
      const key = JSON.stringify(body);
      const pending = creating.get(key);
      if (pending) return pending;
      const next = client
        .api<{ routine?: FtbotRoutine }>("POST", "/api/routines", body, signal)
        .then((reply) => savedRoutine(client, reply.routine, signal))
        .finally(() => creating.delete(key));
      creating.set(key, next);
      return next;
    }
    case "routines/update": {
      const update = input as RpcInput<"routines/update">;
      if (update.endsAt) throw new FtbotUnavailable("routines/update");
      let schedule: FtbotSchedule | undefined;
      if (update.crons !== undefined) {
        const current = (await everything(client, signal)).routines.find((found) => found.id === update.routineId);
        if (!current) throw new Error(t`This routine is no longer on the computer.`);
        const shown = shownSchedule(current.schedule);
        const timezone = update.timezone ?? shown.timezone;
        const unchanged =
          timezone === shown.timezone &&
          update.crons.join("\n") === shown.crons.join("\n") &&
          (current.schedule.type !== "once" || !update.runAt);
        // Saving other fields sends the schedule back as shown: the computer keeps its own.
        const asked = unchanged ? current.schedule : scheduleFor(update.crons, timezone, update.runAt, current.schedule);
        if (!sameSchedule(asked, current.schedule)) {
          if (!shown.exact) throw new Error(t`Change this routine's schedule on the computer.`);
          schedule = asked;
        }
      }
      const reply = await client.api<{ routine?: FtbotRoutine }>(
        "PATCH",
        `/api/routines/${enc(update.routineId)}`,
        {
          ...(update.name !== undefined ? { name: update.name } : {}),
          ...(update.prompt !== undefined ? { prompt: update.prompt } : {}),
          ...(update.active !== undefined ? { enabled: update.active } : {}),
          ...(schedule ? { schedule } : {}),
        },
        signal,
      );
      return savedRoutine(client, reply.routine, signal);
    }
    case "routines/remove": {
      const { routineId } = input as RpcInput<"routines/remove">;
      await client.api("DELETE", `/api/routines/${enc(routineId)}`, undefined, signal);
      return { ok: true as const };
    }
    case "routines/testRun": {
      const { routineId, clientNonce } = input as RpcInput<"routines/testRun">;
      const key = `${routineId}:${clientNonce ?? ""}`;
      const known = clientNonce ? started.get(key) : undefined;
      if (known) return known;
      const next = startRun(client, routineId, signal);
      if (clientNonce) {
        started.set(key, next);
        next.catch(() => started.delete(key));
      }
      return next;
    }
    case "routines/stopRun": {
      const { runId } = input as RpcInput<"routines/stopRun">;
      await client.api("POST", `/api/routine-runs/${enc(runId)}/cancel`, {}, signal);
      return { ok: true as const };
    }
    default:
      return undefined;
  }
}
