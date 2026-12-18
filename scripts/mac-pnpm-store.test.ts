import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { interpolate } from "./testing/github-expression.ts";

type Step = { if?: string; run?: string; uses?: string; with?: Record<string, string>; env?: Record<string, string> };
type Job = { "runs-on": unknown; steps?: Step[] };

const read = (path: string) => parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const workflows = { ci: read("../.github/workflows/ci.yml"), build: read("../.github/workflows/build-mac.yml") };
const action = read("../.github/actions/mac-pnpm-store/action.yml");

/** Jobs that can land on the self-hosted Mac: their runner is the Mac's labels or the PR-dependent mac_runner. */
const macJobs = Object.entries(workflows).flatMap(([file, workflow]) =>
  Object.entries(workflow.jobs as Record<string, Job>)
    .filter(([, job]) => /mac_runner|macOS/.test(JSON.stringify(job["runs-on"])) && job.steps?.some((step) => step.run?.startsWith("pnpm install")))
    .map(([name, job]) => ({ file, name, steps: job.steps! })));

const runners = {
  mac: { environment: "self-hosted", os: "macOS" },
  hosted: { environment: "github-hosted", os: "macOS" },
  linux: { environment: "github-hosted", os: "Linux" },
};

describe("pnpm on the self-hosted Mac", () => {
  it("finds every Mac job that installs dependencies", () => {
    expect(macJobs.map(({ file, name }) => `${file}:${name}`).sort()).toEqual(
      ["build:mac", "ci:browser-driver", "ci:browser-identity", "ci:electron-smokes", "ci:packaged-server", "ci:vitest"]);
  });

  it("each points pnpm at a kept store before installing, and skips GitHub's cache only on the self-hosted Mac", () => {
    for (const { file, name, steps } of macJobs) {
      const label = `${file}:${name}`;
      const store = steps.findIndex((step) => step.uses === "./.github/actions/mac-pnpm-store");
      const install = steps.findIndex((step) => step.run === "pnpm install --frozen-lockfile");
      expect(store, label).toBeGreaterThan(0);
      expect(store, label).toBeLessThan(install);
      expect(steps[store].with?.store, label).toBe(file === "build" ? "pnpm-build" : "pnpm-ci");
      const node = steps.find((step) => step.uses?.startsWith("actions/setup-node@"))!;
      expect(interpolate(node.with!.cache, { runner: runners.mac }), label).toBe("");
      expect(interpolate(node.with!.cache, { runner: runners.hosted }), label).toBe("pnpm");
      expect(interpolate(node.with!.cache, { runner: runners.linux }), label).toBe("pnpm");
    }
  });

  it("other jobs keep GitHub's pnpm cache", () => {
    for (const [name, job] of Object.entries(workflows.ci.jobs as Record<string, Job>)) {
      if (macJobs.some((mac) => mac.file === "ci" && mac.name === name)) continue;
      for (const step of job.steps ?? []) if (step.uses?.startsWith("actions/setup-node@") && step.with?.cache) expect(step.with.cache, name).toBe("pnpm");
    }
  });

  describe("the store step", () => {
    const [step] = action.runs.steps as Step[];
    const run = (store: string) => {
      const home = mkdtempSync(join(tmpdir(), "mac-pnpm-store-"));
      const env = join(home, "github-env");
      writeFileSync(env, "");
      try {
        const result = spawnSync("bash", ["-e", "-c", step.run!], { env: { PATH: process.env.PATH, HOME: home, GITHUB_ENV: env, STORE: store }, encoding: "utf8" });
        return { status: result.status, env: readFileSync(env, "utf8"), home };
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    };

    it("runs only on the self-hosted Mac", () => {
      for (const [where, runner] of Object.entries(runners)) expect(interpolate(`\${{ ${step.if} }}`, { runner }), where).toBe(where === "mac");
    });

    it("keeps the store under ~/.cache/ftbot, outside the checkout, the runner's temp and PNPM_HOME, and prefers it to the network", () => {
      const { status, env, home } = run("pnpm-ci");
      expect(status).toBe(0);
      expect(env).toBe(`npm_config_store_dir=${home}/.cache/ftbot/pnpm-ci\nnpm_config_prefer_offline=true\n`);
    });

    it("refuses a store it does not know", () => {
      expect(run("../elsewhere").status).not.toBe(0);
    });
  });
});
