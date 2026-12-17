import { readFileSync } from "node:fs";
import path from "node:path";

/** "412.1 · 2decc2a": the build id and short commit scripts/package-mac.mjs writes into the packaged package.json, or "". */
export function buildLabel(pkg) {
  const build = pkg?.ftbotBuild;
  if (typeof build?.id !== "string" || !/^[\w.-]{1,24}$/.test(build.id) || !/^[0-9a-f]{40}$/.test(build.commit ?? "")) return "";
  return `${build.id} · ${build.commit.slice(0, 7)}`;
}

export function readBuildLabel(appPath) {
  try { return buildLabel(JSON.parse(readFileSync(path.join(appPath, "package.json"), "utf8"))); } catch { return ""; }
}
