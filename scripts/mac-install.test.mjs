import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { answeringPort, bundleProcesses, install, layout, recover } from "./mac-install.mjs";
import { buildOf, launchApp, makeApp, testOps } from "./testing/mac-install-fixture.mjs";

const FIXTURE = new URL("./testing/mac-install-fixture.mjs", import.meta.url).pathname;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const quick = { quitTimeoutMs: 3_000, launchTimeoutMs: 8_000 };

async function waitAnswer(app) {
  for (let i = 0; i < 100; i++) {
    const port = await answeringPort(app);
    if (port) return port;
    await sleep(100);
  }
  throw new Error(`${app} never answered`);
}

describe.skipIf(process.platform === "win32")("installing a Mac build into a disposable Applications folder", () => {
  let root = "", apps = "", incoming = "", paths;
  const newBuild = (build, options = {}) => makeApp(mkdtempSync(join(incoming, "build-")), { build, ...options });
  const run = (newApp, build, options = {}) => install({ newApp, appsDir: apps, expect: { version: "0.1.181", build }, ...quick, ...options }, testOps());
  const pids = (app) => bundleProcesses(app).map((entry) => entry.pid).sort();
  const leftovers = () => readdirSync(paths.work, { withFileTypes: true }).map((entry) => entry.name).sort();

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "ftbot-mac-install-")));
    apps = join(root, "Applications");
    incoming = join(root, "incoming");
    for (const dir of [apps, incoming]) mkdirSync(dir);
    paths = layout(apps);
  });
  afterEach(async () => {
    try { await promisify(execFile)("pkill", ["-9", "-f", root]); } catch {}
    rmSync(root, { recursive: true, force: true });
  });

  it("refuses a build whose signature or identity does not check out, and leaves the running FTbot alone", async () => {
    makeApp(apps, { build: "10.1" });
    launchApp(paths.app);
    await waitAnswer(paths.app);
    const before = pids(paths.app);

    for (const [newApp, why] of [
      [newBuild("11.1", { signed: false }), "signature"],
      [newBuild("11.9"), "is {"],
      [newBuild("11.1", { bundleId: "com.example.other" }), "is {"],
    ]) {
      const result = await run(newApp, "11.1");
      expect(result.outcome).toBe("refused");
      expect(result.steps.join("\n")).toContain(why);
    }
    expect(buildOf(paths.app)).toBe("10.1");
    expect(pids(paths.app)).toEqual(before);
    expect(existsSync(paths.staged)).toBe(false);
  }, 30_000);

  it("stops without replacing an FTbot whose bots are working", async () => {
    makeApp(apps, { build: "10.1", behavior: { busy: true } });
    launchApp(paths.app);
    await waitAnswer(paths.app);
    const before = pids(paths.app);
    const result = await run(newBuild("11.1"), "11.1");
    expect(result).toMatchObject({ outcome: "busy", installed: "installed bundle untouched, still running" });
    expect(buildOf(paths.app)).toBe("10.1");
    expect(pids(paths.app)).toEqual(before);
    expect(existsSync(paths.staged)).toBe(false);
  }, 30_000);

  it("stops without replacing or forcing an FTbot that does not quit when asked", async () => {
    makeApp(apps, { build: "10.1", behavior: { ignoreQuit: true } });
    launchApp(paths.app);
    await waitAnswer(paths.app);
    const before = pids(paths.app);
    const result = await run(newBuild("11.1"), "11.1");
    expect(result).toMatchObject({ outcome: "wouldNotQuit", installed: "installed bundle untouched" });
    expect(buildOf(paths.app)).toBe("10.1");
    expect(pids(paths.app)).toEqual(before);
    expect(existsSync(paths.staged)).toBe(false);
    expect(existsSync(paths.previous)).toBe(false);
  }, 30_000);

  it("upgrades an idle FTbot: the old one quits, the new build answers from Applications, the old bundle goes", async () => {
    makeApp(apps, { build: "10.1" });
    launchApp(paths.app);
    await waitAnswer(paths.app);
    const old = pids(paths.app);
    const result = await run(newBuild("11.1"), "11.1");
    expect(result).toMatchObject({ outcome: "installed", installed: "build 11.1" });
    expect(buildOf(paths.app)).toBe("11.1");
    expect(await answeringPort(paths.app)).toBeTruthy();
    expect(pids(paths.app).some((pid) => old.includes(pid))).toBe(false);
    expect(leftovers()).toEqual([]);
  }, 30_000);

  it("installs re-runs of the same commit as separate builds, and installing the same build again is harmless", async () => {
    makeApp(apps, { build: "12.1" });
    for (const build of ["12.2", "12.3", "12.3"]) {
      const result = await run(newBuild(build), build);
      expect(result).toMatchObject({ outcome: "installed", installed: `build ${build}` });
      expect(buildOf(paths.app)).toBe(build);
    }
    expect(leftovers()).toEqual([]);
  }, 60_000);

  it("puts the previous bundle back, and reopens it, when the new build never answers", async () => {
    makeApp(apps, { build: "10.1" });
    launchApp(paths.app);
    await waitAnswer(paths.app);
    for (const behavior of [{ answer: false }, { crash: true }]) {
      const result = await run(newBuild("11.1", { behavior }), "11.1");
      expect(result).toMatchObject({ outcome: "rolledBack", installed: "previous bundle" });
      expect(buildOf(paths.app)).toBe("10.1");
      expect(await answeringPort(paths.app)).toBeTruthy();
      expect(existsSync(paths.previous)).toBe(false);
      expect(existsSync(paths.journal)).toBe(false);
    }
    const parked = leftovers().filter((name) => name.startsWith("failed-"));
    expect(parked).toHaveLength(2);
    for (const name of parked) expect(bundleProcesses(join(paths.work, name, "FTbot.app"))).toEqual([]);
  }, 60_000);

  it("does not take another FTbot answering on this Mac for the new build", async () => {
    const elsewhere = makeApp(mkdtempSync(join(root, "elsewhere-")), { build: "99.1" });
    launchApp(elsewhere);
    await waitAnswer(elsewhere);
    const unrelated = pids(elsewhere);
    makeApp(apps, { build: "10.1" });
    const result = await run(newBuild("11.1", { behavior: { answer: false } }), "11.1");
    expect(result.outcome).toBe("rolledBack");
    expect(buildOf(paths.app)).toBe("10.1");
    expect(pids(elsewhere)).toEqual(unrelated);
  }, 30_000);

  it.each([
    ["staged", "10.1"],
    ["previous-set-aside", "10.1"],
    ["new-in-place", "10.1"],
    ["launched", "10.1"],
  ])("an install killed at %s leaves a bundle to recover, and the next run puts build %s back", async (crashAt, restored) => {
    makeApp(apps, { build: "10.1" });
    const newApp = newBuild("11.1", { behavior: { answer: false } });
    await promisify(execFile)(process.execPath, [FIXTURE, newApp, apps, "0.1.181", "11.1", crashAt]).catch((error) => {
      if (error.signal !== "SIGKILL") throw error;
    });
    const recoverable = [paths.app, paths.previous].filter((path) => existsSync(path)).map(buildOf);
    expect(recoverable).toContain("10.1");
    const result = await recover(apps);
    expect(result.recovered).toBe(true);
    expect(buildOf(paths.app)).toBe(restored);
    expect(existsSync(paths.previous)).toBe(false);
    expect(existsSync(paths.journal)).toBe(false);
    expect(bundleProcesses(paths.app)).toEqual([]);
    expect(leftovers().every((name) => name.startsWith("failed-"))).toBe(true);
  }, 30_000);
});
