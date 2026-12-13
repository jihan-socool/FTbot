import { t } from "@lingui/core/macro";
import type { RpcInput, RpcOutput } from "@rakazo/contracts";
import type { FtbotClient } from "./client";
import { FtbotUnavailable } from "./rpc";

/** The fields of the computer's `RoutineSchedule` (packages/phone-protocol) this app reads. */
type FtbotSchedule =
  | { type: "cron"; expression: string; timeZone: string }
  | { type: "once"; at: number }
  | { type: "daily"; time: string; weekdays: number[] }
  | { type: "interval"; everyMinutes: number }
  | { type: string };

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

const ACTIVE = new Set(["queued", "running", "waiting"]);
const iso = (ms: number | undefined) => (ms ? new Date(ms).toISOString() : null);
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export function routineCrons(schedule: FtbotSchedule): { crons: string[]; timezone: string } {
  if (schedule.type === "cron" && "expression" in schedule)
    return { crons: [schedule.expression], timezone: schedule.timeZone };
  if (schedule.type === "once") return { crons: ["@once"], timezone: deviceZone() };
  if (schedule.type === "daily" && "time" in schedule) {
    const [hour = "9", minute = "0"] = schedule.time.split(":");
    const days = schedule.weekdays.length && schedule.weekdays.length < 7 ? schedule.weekdays.join(",") : "*";
    return { crons: [`${Number(minute)} ${Number(hour)} * * ${days}`], timezone: deviceZone() };
  }
  if (schedule.type === "interval" && "everyMinutes" in schedule) {
    const minutes = schedule.everyMinutes;
    const cron =
      minutes % 1440 === 0
        ? `0 0 */${minutes / 1440} * *`
        : minutes % 60 === 0
          ? `0 */${minutes / 60} * * *`
          : `*/${minutes} * * * *`;
    return { crons: [cron], timezone: deviceZone() };
  }
  return { crons: [], timezone: deviceZone() };
}

function schedule(crons: string[], timezone: string, runAt?: string) {
  if (crons.length > 1) throw new Error(t`A routine on FTbot runs on one schedule.`);
  const cron = crons[0]?.trim();
  if (!cron) throw new Error(t`Choose when this routine runs.`);
  if (cron === "@once") {
    if (!runAt) throw new Error(t`Choose when this routine runs.`);
    return { type: "once", at: Date.parse(runAt) };
  }
  return { type: "cron", expression: cron, timeZone: timezone };
}

function routine(found: FtbotRoutine, runs: readonly FtbotRun[], withActive: boolean): Routine {
  const own = runs.filter((run) => run.routineId === found.id);
  const active = withActive ? own.find((run) => ACTIVE.has(run.status)) : undefined;
  return {
    id: found.id,
    botId: found.botId,
    name: found.name,
    prompt: found.prompt,
    ...routineCrons(found.schedule),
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
    editable: true,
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

async function everything(client: FtbotClient) {
  const reply = await client.api<{ routines?: FtbotRoutine[]; runs?: FtbotRun[] }>("GET", "/api/routines");
  return { routines: reply.routines ?? [], runs: reply.runs ?? [] };
}

async function savedRoutine(client: FtbotClient, saved: FtbotRoutine | undefined) {
  if (!saved) throw new Error(t`This routine is no longer on the computer.`);
  const { runs } = await everything(client);
  return routine(saved, runs, false);
}

export async function routinesRpc(client: FtbotClient, procedure: string, input: Record<string, unknown>) {
  switch (procedure) {
    case "routines/list": {
      const { botId, includeActiveRuns } = input as RpcInput<"routines/list">;
      const { routines, runs } = await everything(client);
      return routines
        .filter((found) => found.botId === botId && !found.groupId)
        .map((found) => routine(found, runs, includeActiveRuns === true));
    }
    case "routines/listForMentions": {
      const { botIds } = input as RpcInput<"routines/listForMentions">;
      const { routines, runs } = await everything(client);
      return botIds.map((botId) => ({
        botId,
        routines: routines.filter((found) => found.botId === botId && !found.groupId).map((found) => routine(found, runs, false)),
      }));
    }
    case "routines/history": {
      const { routineId, before, limit } = input as RpcInput<"routines/history">;
      const { runs } = await everything(client);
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
      const create = input as RpcInput<"routines/create">;
      if (create.endsAt) throw new FtbotUnavailable("routines/create");
      const reply = await client.api<{ routine?: FtbotRoutine }>("POST", "/api/routines", {
        botId: create.botId,
        name: create.name,
        prompt: create.prompt,
        enabled: create.active ?? false,
        schedule: schedule(create.crons ?? [], create.timezone ?? deviceZone()),
      });
      return savedRoutine(client, reply.routine);
    }
    case "routines/update": {
      const update = input as RpcInput<"routines/update">;
      if (update.endsAt) throw new FtbotUnavailable("routines/update");
      const reply = await client.api<{ routine?: FtbotRoutine }>("PATCH", `/api/routines/${enc(update.routineId)}`, {
        ...(update.name !== undefined ? { name: update.name } : {}),
        ...(update.prompt !== undefined ? { prompt: update.prompt } : {}),
        ...(update.active !== undefined ? { enabled: update.active } : {}),
        ...(update.crons !== undefined
          ? { schedule: schedule(update.crons, update.timezone ?? deviceZone(), update.runAt) }
          : {}),
      });
      return savedRoutine(client, reply.routine);
    }
    case "routines/remove": {
      const { routineId } = input as RpcInput<"routines/remove">;
      await client.api("DELETE", `/api/routines/${enc(routineId)}`);
      return { ok: true as const };
    }
    case "routines/testRun": {
      const { routineId } = input as RpcInput<"routines/testRun">;
      const reply = await client.api<{ run: FtbotRun }>("POST", `/api/routines/${enc(routineId)}/run`, {});
      return { runId: reply.run.id, groupId: reply.run.groupId ?? null };
    }
    case "routines/stopRun": {
      const { runId } = input as RpcInput<"routines/stopRun">;
      await client.api("POST", `/api/routine-runs/${enc(runId)}/cancel`, {});
      return { ok: true as const };
    }
    default:
      return undefined;
  }
}
