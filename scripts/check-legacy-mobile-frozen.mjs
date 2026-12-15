#!/usr/bin/env node
// Refuses pull-request changes to the legacy iPhone app in apps/mobile/. The iPhone app is phone/apps/mobile/;
// apps/mobile/ stays only as a fallback for phones already on its TestFlight builds, and a PR labelled
// `legacy-mobile-fix` may still change it (a fix those phones need).
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const LEGACY_MOBILE = "apps/mobile/";
export const LEGACY_FIX_LABEL = "legacy-mobile-fix";
const STILL_EDITABLE = new Set(["apps/mobile/README.md"]);

/** The changed files that touch the frozen client, none when the PR carries the fix label. */
export function frozenChanges(files, labels = []) {
  if (labels.includes(LEGACY_FIX_LABEL)) return [];
  return files.filter((file) => file.startsWith(LEGACY_MOBILE) && !STILL_EDITABLE.has(file));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const base = process.argv[process.argv.indexOf("--against") + 1];
  if (!process.argv.includes("--against") || !base) {
    console.log("No pull-request base: nothing to check.");
    process.exit(0);
  }
  const files = execFileSync("git", ["diff", "--name-only", "--no-renames", `${base}...HEAD`], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  const labels = (process.env.PR_LABELS ?? "").split(",").map((label) => label.trim()).filter(Boolean);
  const touched = frozenChanges(files, labels);
  if (touched.length) {
    console.error(
      `apps/mobile/ is the frozen legacy iPhone app. Make this change in phone/apps/mobile/ instead, or label the PR ` +
        `"${LEGACY_FIX_LABEL}" if phones on the legacy TestFlight builds need it:\n  ${touched.join("\n  ")}`,
    );
    process.exit(1);
  }
  console.log("apps/mobile/ untouched.");
}
