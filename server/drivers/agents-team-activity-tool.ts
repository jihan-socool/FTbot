// The agents catalog's team_activity tool: a Chief's read-only look at what each teammate did in a recent window, from
// the internal route (server/routes/internal-chief-team.ts).
import type { Json } from "./agents-client.ts";
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";

export const TEAM_ACTIVITY_TOOL = "team_activity";

const rows = (value: unknown): Json[] => Array.isArray(value) ? value.filter((row): row is Json => typeof row === "object" && row !== null && !Array.isArray(row)) : [];
const when = (at: unknown) => typeof at === "number" && Number.isFinite(at) ? new Date(at).toISOString().slice(0, 16).replace("T", " ") : "?";
const counts = (value: unknown) => {
  const entries = value && typeof value === "object" ? Object.entries(value as Record<string, unknown>) : [];
  return entries.length ? entries.map(([key, n]) => `${key} ${String(n)}`).join(", ") : "none";
};

function botBlock(bot: Json): string {
  const lines = [`## @${String(bot.name)}${bot.title ? ` (${String(bot.title)})` : ""}${bot.busy === true ? ", working now" : ""} [bot id: ${String(bot.id)}]`];
  const threads = rows(bot.threads);
  lines.push(threads.length ? "Conversations with new messages:" : "Conversations: no new messages.");
  for (const thread of threads) {
    const reply = typeof thread.lastReply === "string" && thread.lastReply ? ` Last reply: "${thread.lastReply}"` : "";
    lines.push(`- #${String(thread.title)}, last at ${when(thread.lastAt)} UTC: ${String(thread.fromPerson)} from the person, ${String(thread.replies)} replies.${reply} [thread id: ${String(thread.threadId)}]`);
  }
  if (typeof bot.moreThreads === "number" && bot.moreThreads > 0) lines.push(`- and ${bot.moreThreads} more.`);
  lines.push(`Routine runs: ${counts(bot.runs)}.`);
  for (const run of rows(bot.failedRuns)) lines.push(`- ${String(run.status)}: ${String(run.routine)} at ${when(run.at)} UTC${run.error ? `: ${String(run.error)}` : ""}`);
  lines.push(`Approvals: ${counts(bot.decisions)}.`);
  for (const row of rows(bot.denied)) lines.push(`- denied at ${when(row.at)} UTC: ${String(row.tool)}${row.summary ? `: ${String(row.summary)}` : ""}`);
  return lines.join("\n");
}

export async function callTeamActivityTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const query = new URLSearchParams({
    ...(args.hours === undefined ? {} : { hours: String(args.hours) }),
    ...(typeof args.bot === "string" && args.bot.trim() ? { bot: args.bot.trim() } : {}),
  });
  const r = await context.client.apiResponse(`/api/internal/team-activity?${query.toString()}`);
  if (!r.ok) return { text: String(r.body.error ?? `team_activity failed (HTTP ${r.status}).`), isError: true };
  const bots = rows(r.body.bots);
  const window = `${when(r.body.from)} to ${when(r.body.to)} UTC (last ${String(r.body.hours)} hours)`;
  if (!bots.length) return { text: `No teammates to review for ${window}.` };
  return { text: [`Team activity, ${window}:`, ...bots.map(botBlock)].join("\n\n") };
}
