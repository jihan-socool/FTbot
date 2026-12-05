import { hasTeamAuthority, peerAllowed } from "../peer-roster.ts"; import { chiefLevel } from "../chief-level.ts";
import { isMainBot } from "../ftbot-main-bot.ts";
import type { DecisionRow } from "../decision-log.ts";
import type { RoutineRun } from "../routines.ts";
import type { BotRecord, Message, TaskRecord } from "../store.ts";
import { libraryTeamRoles } from "../team-library.ts";
import type { TeamReport } from "../team-reports.ts";
import { PASS, type RouteHandler } from "./table.ts";

interface CatalogInstance {
  instanceId: string;
  driverKind: string;
  displayName: string;
  snapshot: { state: string };
  models: unknown;
  capabilities?: { effortLevels?: readonly string[] };
}

const NOT_CHIEF = "Only an active Chief may plan team setup";
const HOUR_MS = 60 * 60_000;
const MAX_ACTIVITY_HOURS = 31 * 24;
const THREADS_PER_BOT = 20;
const LISTED_PER_KIND = 5;
const LISTED_REPORTS = 10;
const SUMMARY_MAX = 300;
const DETAILS_MAX = 2000;
const clip = (text: string | undefined, max: number) => (text && text.length > max ? `${text.slice(0, max - 1)}…` : text ?? "");
const DENIED = new Set(["auto-denied", "user-denied"]);
const FAILED_RUN = new Set(["failed", "missed"]);

/** What a Chief reads to review its teammates' recent work. */
export interface TeamActivitySources {
  tasks(botId: string): readonly TaskRecord[];
  messages(threadId: string): readonly Message[];
  /** Whether the calling turn may read this conversation at all. */
  shown(threadId: string): boolean;
  runs(from: number, to: number): readonly RoutineRun[];
  decisions(range: { from: Date; to: Date }): readonly DecisionRow[];
  reports(from: number, to: number): readonly TeamReport[];
  now?(): number;
}

/** Where a teammate's report_to_main_bot lands. */
export interface TeamReportSink {
  threadId(): string;
  readBody(): Promise<unknown>;
  append(report: TeamReport): void;
  now?(): number;
}

/** Only dispatch inside the internal capability gate. What a Chief of Staff reads before it changes its team. */
export function createInternalChiefTeamRoutes(deps: {
  /** The calling bot as stored now; read again after every wait. */
  bot(): BotRecord | null;
  requireActive(): void;
  teams(): string[];
  bots(): readonly BotRecord[];
  instances(): Promise<readonly CatalogInstance[]>;
  library?: typeof libraryTeamRoles;
  activity?: TeamActivitySources;
  reports?: TeamReportSink;
}): RouteHandler {
  const chief = () => {
    const bot = deps.bot();
    return chiefLevel(bot) && !bot!.hidden ? bot : null;
  };
  const teammates = (current: BotRecord) => deps.bots().filter((bot) =>
    !bot.hidden && hasTeamAuthority(current, bot.section) && (bot.id === current.id || peerAllowed(current, bot)));
  const activityOf = (bot: BotRecord, sources: TeamActivitySources, from: number, to: number) => {
    const titles = new Map(sources.tasks(bot.id).map((task) => [task.threadId, task.title]));
    const threads = [...new Set([bot.threadId, ...titles.keys()])].filter(sources.shown).flatMap((threadId) => {
      const recent = sources.messages(threadId).filter((message) => message.at >= from && message.at <= to && message.kind === "text");
      if (!recent.length) return [];
      const lastReply = recent.filter((message) => message.role === "bot").at(-1);
      return [{ threadId, title: titles.get(threadId) ?? "main chat", lastAt: recent.at(-1)!.at,
        fromPerson: recent.filter((message) => message.role === "user" && !message.automated && !message.aside).length, replies: recent.filter((message) => message.role === "bot").length,
        lastReply: clip(lastReply?.text, 300) }];
    }).sort((a, b) => b.lastAt - a.lastAt);
    const runs = sources.runs(from, to).filter((run) => run.botId === bot.id && [run.threadId, run.resultsThreadId].every((id) => !id || sources.shown(id)));
    const decisions = sources.decisions({ from: new Date(from), to: new Date(to) }).filter((row) => row.botId === bot.id && sources.shown(row.threadId));
    const reports = sources.reports(from, to).filter((report) => report.botId === bot.id && sources.shown(report.threadId));
    const count = <T>(rows: readonly T[], key: (row: T) => string, weight: (row: T) => number = () => 1) => rows.reduce<Record<string, number>>((all, row) => ({ ...all, [key(row)]: (all[key(row)] ?? 0) + weight(row) }), {});
    return {
      id: bot.id, name: bot.name, title: bot.title, busy: bot.busy === true,
      threads: threads.slice(0, THREADS_PER_BOT), moreThreads: Math.max(0, threads.length - THREADS_PER_BOT),
      runs: count(runs, (run) => run.status, (run) => run.skipped?.count ?? 1),
      failedRuns: runs.filter((run) => FAILED_RUN.has(run.status)).slice(0, LISTED_PER_KIND)
        .map((run) => ({ routine: run.routineName, at: run.finishedAt ?? run.scheduledFor, status: run.status, error: clip(run.error, 300) })),
      decisions: count(decisions, (row) => row.decision),
      denied: decisions.filter((row) => DENIED.has(row.decision)).slice(-LISTED_PER_KIND)
        .map((row) => ({ at: Date.parse(row.at), tool: row.tool ?? "", summary: clip(row.summary, 200) })),
      reports: reports.slice(-LISTED_REPORTS).map((report) => ({ at: report.at, urgent: report.urgent, summary: report.summary, details: clip(report.details, 500) })),
      moreReports: Math.max(0, reports.length - LISTED_REPORTS),
    };
  };
  return async ({ res, url, path, method, json }) => {
    if (method === "GET" && path === "/api/internal/team-activity" && deps.activity) {
      const current = chief();
      if (!current) return json(res, 403, { error: "Only the main bot or a Chief of Staff may read its team's activity" });
      const hours = url.searchParams.has("hours") ? Number(url.searchParams.get("hours")) : 24;
      if (!Number.isInteger(hours) || hours < 1 || hours > MAX_ACTIVITY_HOURS) {
        return json(res, 400, { error: `hours must be a whole number from 1 to ${MAX_ACTIVITY_HOURS}` });
      }
      const wanted = url.searchParams.get("bot")?.trim();
      const team = teammates(current).filter((bot) => bot.id !== current.id);
      const picked = wanted ? team.filter((bot) => bot.id === wanted || bot.id.startsWith(wanted) || bot.name.toLowerCase() === wanted.toLowerCase()) : team;
      if (wanted && !picked.length) return json(res, 404, { error: `No teammate you look after matches "${wanted}". Call list_bots for names.` });
      const to = deps.activity.now?.() ?? Date.now(), from = to - hours * HOUR_MS;
      return json(res, 200, { hours, from, to, bots: picked.map((bot) => activityOf(bot, deps.activity!, from, to)) });
    }
    if (method === "POST" && path === "/api/internal/team-reports" && deps.reports) {
      const current = deps.bot();
      if (!current || current.hidden) return json(res, 403, { error: "This bot can't send reports." });
      if (isMainBot(current)) return json(res, 400, { error: "You are the main bot: review your team with team_activity instead." });
      const main = deps.bots().find((bot) => isMainBot(bot) && !bot.movedTo && !bot.hidden && peerAllowed(current, bot) && hasTeamAuthority(bot, current.section));
      if (!main) return json(res, 409, { error: "There is no main bot you can reach that looks after your department; tell the person in your reply instead." });
      const body = await deps.reports.readBody() as { summary?: unknown; details?: unknown; urgent?: unknown } | null;
      const summary = typeof body?.summary === "string" ? body.summary.trim() : "";
      const details = typeof body?.details === "string" ? body.details.trim() : undefined;
      if (!summary || summary.length > SUMMARY_MAX || (body?.details !== undefined && details === undefined) || (details?.length ?? 0) > DETAILS_MAX
        || (body?.urgent !== undefined && typeof body.urgent !== "boolean")) {
        return json(res, 400, { error: `report_to_main_bot takes summary (1-${SUMMARY_MAX} characters), optional details (up to ${DETAILS_MAX}) and optional urgent (true or false).` });
      }
      deps.requireActive();
      const report: TeamReport = { at: deps.reports.now?.() ?? Date.now(), botId: current.id, threadId: deps.reports.threadId(), summary,
        ...(details ? { details } : {}), urgent: body?.urgent === true };
      deps.reports.append(report);
      return json(res, 201, { main: { id: main.id, name: main.name }, urgent: report.urgent });
    }
    if (method !== "GET" || (path !== "/api/internal/team-setup-catalog" && path !== "/api/internal/team-library")) return PASS;
    if (!chief()) return json(res, 403, { error: NOT_CHIEF });
    if (path === "/api/internal/team-library") {
      let teams: Awaited<ReturnType<typeof libraryTeamRoles>>;
      try {
        teams = await (deps.library ?? libraryTeamRoles)();
      } catch {
        return json(res, 502, { error: "The team library can't be reached right now. Build the team from what the person asked." });
      }
      deps.requireActive();
      return chief() ? json(res, 200, { teams }) : json(res, 403, { error: NOT_CHIEF });
    }
    const instances = await deps.instances();
    deps.requireActive();
    const current = chief();
    if (!current) return json(res, 403, { error: NOT_CHIEF });
    return json(res, 200, {
      teams: deps.teams().filter((name) => hasTeamAuthority(current, name)),
      bots: teammates(current)
        .map((bot) => ({ id: bot.id, name: bot.name, title: bot.title, section: bot.section ?? "", modelSelection: bot.modelSelection, chiefOfStaff: Boolean(bot.chiefOfStaff) })),
      instances: instances.map((instance) => ({ instanceId: instance.instanceId, driverKind: instance.driverKind, displayName: instance.displayName,
        state: instance.snapshot.state, models: instance.models, effortLevels: instance.capabilities?.effortLevels ?? [] })),
      scope: "Bot model defaults apply to groups and new threads; existing threads retain their models. Requested team setup applies immediately, and the person can undo it. Existing unauthorized teams remain outside this Chief's scope.",
    });
  };
}
