import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendTeamReport, readTeamReports } from "./team-reports.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("team reports", () => {
  it("reads back the reports in a window, oldest first, and keeps three months of files", () => {
    const dir = mkdtempSync(join(tmpdir(), "team-reports-"));
    dirs.push(dir);
    const at = (month: number, day: number) => Date.UTC(2026, month, day);
    for (const [month, day] of [[7, 1], [8, 1], [9, 1], [10, 2], [10, 1]] as const) {
      appendTeamReport(dir, { at: at(month, day), botId: "scout", threadId: "t", summary: `${month}-${day}`, urgent: false });
    }
    expect(readdirSync(join(dir, "team-reports")).sort()).toEqual(["2026-09.ndjson", "2026-10.ndjson", "2026-11.ndjson"]);
    expect(readTeamReports(dir, at(9, 15), at(10, 30)).map((report) => report.summary)).toEqual(["10-1", "10-2"]);
    expect(readTeamReports(join(dir, "missing"), 0, Date.now())).toEqual([]);
  });
});
