import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { redactSecrets } from "./redact.ts";

/** A finding a teammate sent the main bot with report_to_main_bot. */
export interface TeamReport {
  at: number;
  botId: string;
  threadId: string;
  summary: string;
  details?: string;
  urgent: boolean;
}

const DIR = "team-reports";
const MONTH_FILE = /^(\d{4}-\d{2})\.ndjson$/;
const KEPT_MONTHS = 3;
const monthOf = (at: number) => new Date(at).toISOString().slice(0, 7);

export function appendTeamReport(dataDir: string, report: TeamReport): void {
  const dir = join(dataDir, DIR);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(join(dir, `${monthOf(report.at)}.ndjson`), `${JSON.stringify(redactSecrets(report))}\n`, { mode: 0o600 });
  const months = readdirSync(dir).filter((name) => MONTH_FILE.test(name)).sort();
  for (const old of months.slice(0, Math.max(0, months.length - KEPT_MONTHS))) rmSync(join(dir, old), { force: true });
}

export function readTeamReports(dataDir: string, from: number, to: number): TeamReport[] {
  const dir = join(dataDir, DIR);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const first = monthOf(from), last = monthOf(to);
  return names.flatMap((name) => {
    const month = MONTH_FILE.exec(name)?.[1];
    if (!month || month < first || month > last) return [];
    return readFileSync(join(dir, name), "utf8").split("\n").flatMap((line) => {
      try {
        const row = JSON.parse(line) as TeamReport;
        return typeof row.at === "number" && row.at >= from && row.at <= to ? [row] : [];
      } catch {
        return [];
      }
    });
  }).sort((a, b) => a.at - b.at);
}
