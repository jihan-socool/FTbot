// The agents catalog's team_activity tool, a Chief's read-only look at what each teammate did in a recent window, and
// report_to_main_bot, a teammate's finding for it, from the internal routes (server/routes/internal-chief-team.ts).
import type { Json } from "./agents-client.ts";
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";

export const TEAM_ACTIVITY_TOOL = "team_activity";
export const REPORT_TO_MAIN_BOT_TOOL = "report_to_main_bot";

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
  const reports = rows(bot.reports);
  lines.push(reports.length ? "Reports it sent you:" : "Reports it sent you: none.");
  for (const report of reports) {
    lines.push(`- ${report.urgent === true ? "urgent, " : ""}at ${when(report.at)} UTC: ${String(report.summary)}${report.details ? ` Details: ${String(report.details)}` : ""}`);
  }
  if (typeof bot.moreReports === "number" && bot.moreReports > 0) lines.push(`- and ${bot.moreReports} earlier.`);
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

export async function callReportToMainBotTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const r = await context.client.apiResponse("/api/internal/team-reports", { method: "POST", body: JSON.stringify({ summary: args.summary, details: args.details, urgent: args.urgent }) });
  if (!r.ok) return { text: String(r.body.error ?? `report_to_main_bot failed (HTTP ${r.status}).`), isError: true };
  const main = r.body.main && typeof r.body.main === "object" ? r.body.main as Json : {};
  const name = `@${String(main.name ?? "the main bot")}`;
  const saved = `Saved for ${name}'s next team review.`;
  if (r.body.urgent !== true) return { text: saved };
  const message = [`Urgent report from a teammate: ${String(args.summary).trim()}`, typeof args.details === "string" && args.details.trim() ? args.details.trim() : ""].filter(Boolean).join("\n\n");
  const sent = await context.client.apiResponse("/api/internal/coordinate-bots", { method: "POST", body: JSON.stringify({ botIds: [String(main.id)], message, reply: "none", reason: "Urgent report" }) });
  if (!sent.ok) return { text: `${saved} It could not be sent to ${name} now: ${String(sent.body.error ?? `HTTP ${sent.status}`)}. If ${name} handed you this work, put the finding at the top of your result: that reaches it as soon as you finish.` };
  return { text: `${saved} ${name} was also told now; nothing comes back to you.` };
}
