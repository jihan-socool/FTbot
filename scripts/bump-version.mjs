// The desktop app's version bump, run on a branch of its own and opened as a pull request:
//   node scripts/bump-version.mjs patch|minor|X.Y.Z
// It sets the version, lowers the ratchet tests to the tree, records the data format the version writes and reads
// (server/data-format.test.ts holds the next release to it), and records the English source hashes the translations are
// checked against. It commits nothing. The Mac build is published from main by "Build FTbot for Mac" with release=true.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

const parse = (value) => {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value ?? "");
  if (!match) throw new Error(`expected a stable X.Y.Z version, got: ${value || "(empty)"}`);
  return match.slice(1).map(Number);
};

/** The version after `current`: `patch`, `minor`, or an explicit X.Y.Z that must be newer. */
export function nextVersion(current, bump) {
  const [major, minor, patch] = parse(current);
  const after = bump === "patch" ? [major, minor, patch + 1] : bump === "minor" ? [major, minor + 1, 0] : parse(bump);
  const newer = after[0] - major || after[1] - minor || after[2] - patch;
  if (newer <= 0) throw new Error(`${after.join(".")} must be newer than ${current}`);
  return after.join(".");
}

const run = (...args) => execFileSync(process.execPath, args, { cwd: ROOT, stdio: "inherit" });
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const packagePath = join(ROOT, "package.json");
  const pkg = JSON.parse(readFileSync(packagePath, "utf8"));
  const previous = pkg.version;
  const version = nextVersion(previous, process.argv[2]);
  pkg.version = version;
  writeFileSync(packagePath, `${JSON.stringify(pkg, null, 2)}\n`);
  run("scripts/tighten-ratchets.mjs");
  // A release that reads format 2 and still writes 1 may start writing 2 only once that release was published:
  // record-data-format.mjs checks the published tag's own record, when this clone has the tag.
  const record = JSON.parse(readFileSync(join(ROOT, "server/data-format-released.json"), "utf8"));
  const scratch = mkdtempSync(join(tmpdir(), "ftbot-bump-"));
  try {
    const published = [];
    if (record.reads === 2 && record.writes === 1) {
      try {
        const file = join(scratch, "published-format.json");
        writeFileSync(file, git("show", `refs/tags/v${previous}:server/data-format-released.json`));
        published.push(file);
      } catch {
        console.warn(`No tag v${previous} here: the data format stays as it is (git fetch --tags, then run this again to raise it).`);
      }
    }
    run("scripts/record-data-format.mjs", ...published);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  run("scripts/generate-locale.mjs", "--record-hashes");
  console.log(`\nFTbot ${previous} -> ${version}. Review what changed with git status, then commit it.`);
  if (git("diff", "--name-only", "--", "server/data-format.ts").trim()) {
    console.log("This bump also raises the data format this version writes: say so in the pull request.");
  }
}
