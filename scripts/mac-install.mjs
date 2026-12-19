// Replaces FTbot.app in an Applications folder with a verified new build, and keeps the working one until the new one
// answers. The new bundle is staged and checked first; a busy FTbot, or one that does not quit when asked, is left
// running and unreplaced; the old bundle is set aside (never deleted) until the expected build has launched from its
// place and answered; on failure the old bundle goes back. A journal beside the bundles lets the next run finish an
// interrupted one. User data (~/.ftbot or wherever it lives) is never touched, and never rolled back.
//
//   node scripts/mac-install.mjs --app <new FTbot.app> --version <x.y.z> --build <id> [--apps-dir /Applications]
//   node scripts/mac-install.mjs --recover [--apps-dir /Applications]
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const BUNDLE_ID = "com.ftbot.app";
export const OUTCOME = { installed: 0, refused: 2, busy: 3, wouldNotQuit: 4, rolledBack: 5 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function layout(appsDir) {
  const work = join(appsDir, ".FTbot-upgrade");
  return { app: join(appsDir, "FTbot.app"), work, staged: join(work, "staged", "FTbot.app"), previous: join(work, "previous", "FTbot.app"), journal: join(work, "journal.json") };
}

/** Processes started from `app`'s bundle, by full command line, so another copy of FTbot never counts. */
export function bundleProcesses(app) {
  const prefix = `${app}/Contents/`;
  return execFileSync("ps", ["-A", "-o", "pid=", "-o", "command="], { encoding: "utf8" }).split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!match || !match[2].includes(prefix) || Number(match[1]) === process.pid) return [];
    const executable = `${app}/Contents/MacOS/FTbot`;
    return [{ pid: Number(match[1]), main: match[2].includes(`${executable} `) || match[2].endsWith(executable) }];
  });
}

/** TCP ports these processes listen on. */
export function listeningPorts(pids) {
  if (pids.length === 0) return [];
  if (process.platform === "darwin") {
    let out = "";
    try { out = execFileSync("lsof", ["-nP", "-a", "-p", pids.join(","), "-iTCP", "-sTCP:LISTEN", "-Fn"], { encoding: "utf8" }); } catch (error) { out = error.stdout ?? ""; }
    return [...new Set(out.split("\n").flatMap((line) => /^n.*:(\d+)$/.exec(line)?.[1] ?? []).map(Number))];
  }
  const wanted = new Set(pids);
  return [...new Set(execFileSync("ss", ["-ltnpH"], { encoding: "utf8" }).split("\n").flatMap((line) => {
    const owners = [...line.matchAll(/pid=(\d+)/g)].map((match) => Number(match[1]));
    const port = /:(\d+)\s/.exec(line)?.[1];
    return port && owners.some((pid) => wanted.has(pid)) ? [Number(port)] : [];
  }))];
}

async function getJson(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3_000) });
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  }
}

/** The port on which the FTbot started from `app` answers, or null. */
export async function answeringPort(app) {
  for (const port of listeningPorts(bundleProcesses(app).map((entry) => entry.pid))) {
    if ((await getJson(`http://127.0.0.1:${port}/api/health`)).body?.app === "ftbot") return port;
  }
  return null;
}

/** Whether any bot is in the middle of a turn. Null when FTbot cannot say. */
export async function busy(port) {
  const { status, body } = await getJson(`http://127.0.0.1:${port}/api/bots`);
  if (status !== 200 || !Array.isArray(body?.bots)) return null;
  return body.bots.some((bot) => (bot.tasks ?? []).some((task) => task.busy === true));
}

export function macOps() {
  const plist = (app, key) => {
    try { return execFileSync("/usr/libexec/PlistBuddy", ["-c", `Print :${key}`, join(app, "Contents", "Info.plist")], { encoding: "utf8" }).trim(); } catch { return null; }
  };
  return {
    signatureValid(app) {
      try { execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "ignore" }); return true; } catch { return false; }
    },
    identity: (app) => ({ bundleId: plist(app, "CFBundleIdentifier"), version: plist(app, "CFBundleShortVersionString"), build: plist(app, "FTbotBuildId") }),
    copy(from, to) {
      execFileSync("ditto", [from, to]);
      try { execFileSync("xattr", ["-dr", "com.apple.quarantine", to], { stdio: "ignore" }); } catch {}
    },
    launch(app) {
      // A GitHub runner stops whatever it started when the job ends; FTbot must outlive the job.
      const env = { ...process.env };
      delete env.RUNNER_TRACKING_ID;
      spawn("open", ["-a", app], { env, stdio: "ignore", detached: true }).unref();
    },
    checkpoint() {},
  };
}

function readJournal(paths) {
  try { return JSON.parse(readFileSync(paths.journal, "utf8")); } catch { return null; }
}
function writeJournal(paths, entry) {
  mkdirSync(paths.work, { recursive: true });
  writeFileSync(`${paths.journal}.tmp`, JSON.stringify({ ...entry, at: new Date().toISOString() }));
  renameSync(`${paths.journal}.tmp`, paths.journal);
}
const clearJournal = (paths) => rmSync(paths.journal, { force: true });
/** Where a bundle that did not prove itself goes: kept for a look, never launched. */
function park(paths, app) {
  const dir = join(paths.work, `failed-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  renameSync(app, join(dir, "FTbot.app"));
  return join(dir, "FTbot.app");
}

/** Finishes an interrupted run: before verification the previous bundle goes back, after it the previous one goes. */
export async function recover(appsDir) {
  const paths = layout(appsDir);
  const journal = readJournal(paths);
  rmSync(join(paths.work, "staged"), { recursive: true, force: true });
  if (!journal) return { recovered: false, app: existsSync(paths.app) ? "installed bundle untouched" : "no bundle" };
  if (journal.phase === "verified") {
    rmSync(join(paths.work, "previous"), { recursive: true, force: true });
    clearJournal(paths);
    return { recovered: true, app: `new build ${journal.build} (it had answered)` };
  }
  let parked = null;
  if (existsSync(paths.previous)) {
    if (existsSync(paths.app)) {
      await stopBundle(paths.app, { timeoutMs: 30_000, force: true });
      parked = park(paths, paths.app);
    }
    renameSync(paths.previous, paths.app);
    rmSync(join(paths.work, "previous"), { recursive: true, force: true });
    clearJournal(paths);
    return { recovered: true, app: "previous bundle restored", parked };
  }
  clearJournal(paths);
  if (!existsSync(paths.app)) return { recovered: true, app: "no bundle" };
  return { recovered: true, app: journal.phase === "staging" || journal.hadPrevious ? "installed bundle untouched" : `unverified build ${journal.build}: there was no earlier bundle to restore` };
}

async function stopBundle(app, { timeoutMs, force }) {
  for (const entry of bundleProcesses(app)) if (entry.main) try { process.kill(entry.pid, "SIGTERM"); } catch {}
  const end = Date.now() + timeoutMs;
  while (Date.now() < end && bundleProcesses(app).length) await sleep(250);
  if (!bundleProcesses(app).length) return true;
  if (!force) return false;
  for (const entry of bundleProcesses(app)) try { process.kill(entry.pid, "SIGKILL"); } catch {}
  await sleep(500);
  return bundleProcesses(app).length === 0;
}

async function waitForAnswer(app, timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const port = await answeringPort(app);
    if (port) return port;
    await sleep(500);
  }
  return null;
}

/**
 * Installs `newApp` as `appsDir`/FTbot.app. `expect` is the version and build id the new bundle must carry. Returns an
 * outcome from OUTCOME, what is installed afterwards, and the steps taken.
 */
export async function install({ newApp, appsDir, expect, quitTimeoutMs = 60_000, launchTimeoutMs = 300_000 }, ops = macOps()) {
  const paths = layout(appsDir);
  const steps = [];
  const step = (text) => { steps.push(text); console.log(text); };
  const done = (outcome, installed) => ({ outcome, code: OUTCOME[outcome], installed, steps });

  const recovered = await recover(appsDir);
  if (recovered.recovered) step(`finished an interrupted run: ${recovered.app}`);

  const matches = (app) => {
    const found = ops.identity(app);
    return found.bundleId === BUNDLE_ID && found.version === expect.version && found.build === expect.build ? null : found;
  };
  if (!existsSync(newApp)) return step(`refused: ${newApp} does not exist`), done("refused", "installed bundle untouched");
  if (!ops.signatureValid(newApp)) return step("refused: the new bundle's signature does not verify"), done("refused", "installed bundle untouched");
  const wrong = matches(newApp);
  if (wrong) return step(`refused: the new bundle is ${JSON.stringify(wrong)}, not ${BUNDLE_ID} ${expect.version} build ${expect.build}`), done("refused", "installed bundle untouched");
  if (existsSync(paths.app) && ops.identity(paths.app).bundleId !== BUNDLE_ID) return step(`refused: ${paths.app} is not ${BUNDLE_ID}`), done("refused", "installed bundle untouched");

  writeJournal(paths, { phase: "staging", build: expect.build });
  rmSync(join(paths.work, "staged"), { recursive: true, force: true });
  mkdirSync(join(paths.work, "staged"), { recursive: true });
  ops.copy(newApp, paths.staged);
  ops.checkpoint("staged");
  if (!ops.signatureValid(paths.staged) || matches(paths.staged)) {
    rmSync(join(paths.work, "staged"), { recursive: true, force: true });
    clearJournal(paths);
    return step("refused: the staged copy does not verify"), done("refused", "installed bundle untouched");
  }
  step(`staged and verified build ${expect.build}`);

  const unstage = () => { rmSync(join(paths.work, "staged"), { recursive: true, force: true }); clearJournal(paths); };
  const wasRunning = bundleProcesses(paths.app).length > 0;
  if (wasRunning) {
    const port = await answeringPort(paths.app);
    const working = port ? await busy(port) : null;
    if (working !== false) {
      unstage();
      step(working ? "stopped: bots are working; FTbot was left running and unreplaced" : "stopped: the running FTbot could not say whether bots are working; it was left running and unreplaced");
      return done("busy", "installed bundle untouched, still running");
    }
    if (!await stopBundle(paths.app, { timeoutMs: quitTimeoutMs, force: false })) {
      unstage();
      step(`stopped: FTbot did not quit within ${Math.round(quitTimeoutMs / 1000)}s of being asked; it was not forced and not replaced`);
      return done("wouldNotQuit", "installed bundle untouched");
    }
    step("the running FTbot quit when asked");
  }

  const hadPrevious = existsSync(paths.app);
  writeJournal(paths, { phase: "swapping", build: expect.build, hadPrevious, wasRunning });
  rmSync(join(paths.work, "previous"), { recursive: true, force: true });
  if (hadPrevious) {
    mkdirSync(join(paths.work, "previous"), { recursive: true });
    renameSync(paths.app, paths.previous);
    ops.checkpoint("previous-set-aside");
  }
  renameSync(paths.staged, paths.app);
  rmSync(join(paths.work, "staged"), { recursive: true, force: true });
  ops.checkpoint("new-in-place");
  writeJournal(paths, { phase: "launching", build: expect.build, hadPrevious, wasRunning });

  ops.launch(paths.app);
  ops.checkpoint("launched");
  const port = await waitForAnswer(paths.app, launchTimeoutMs);
  if (port && !matches(paths.app)) {
    writeJournal(paths, { phase: "verified", build: expect.build, hadPrevious, wasRunning });
    rmSync(join(paths.work, "previous"), { recursive: true, force: true });
    clearJournal(paths);
    step(`build ${expect.build} answers on port ${port} from ${paths.app}`);
    return done("installed", `build ${expect.build}`);
  }

  step(`build ${expect.build} did not answer within ${Math.round(launchTimeoutMs / 1000)}s; restoring the previous bundle`);
  await stopBundle(paths.app, { timeoutMs: 30_000, force: true });
  if (!hadPrevious) {
    clearJournal(paths);
    step("there was no earlier bundle to restore");
    return done("rolledBack", `unverified build ${expect.build}`);
  }
  const parked = park(paths, paths.app);
  renameSync(paths.previous, paths.app);
  rmSync(join(paths.work, "previous"), { recursive: true, force: true });
  clearJournal(paths);
  step(`previous bundle restored; the failed build is kept at ${parked}`);
  if (wasRunning) {
    ops.launch(paths.app);
    const back = await waitForAnswer(paths.app, launchTimeoutMs);
    step(back ? `the previous FTbot answers again on port ${back}` : "the previous FTbot did not answer after its restore");
  }
  return done("rolledBack", "previous bundle");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { values } = parseArgs({ options: {
    app: { type: "string" }, version: { type: "string" }, build: { type: "string" }, "apps-dir": { type: "string", default: "/Applications" }, recover: { type: "boolean", default: false },
  } });
  if (values.recover) {
    console.log(JSON.stringify(await recover(values["apps-dir"])));
    process.exit(0);
  }
  if (!values.app || !values.version || !values.build) throw new Error("--app, --version and --build are required");
  const result = await install({ newApp: values.app, appsDir: values["apps-dir"], expect: { version: values.version, build: values.build } });
  console.log(JSON.stringify({ outcome: result.outcome, installed: result.installed }));
  process.exit(result.code);
}
