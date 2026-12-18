import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { interpolate } from "./testing/github-expression.ts";

const workflow = parse(readFileSync(new URL("../.github/workflows/build-mac.yml", import.meta.url), "utf8"));
type Step = { name?: string; if?: string; run?: string; uses?: string };
const macSteps: Step[] = workflow.jobs.mac.steps;
const installStep = macSteps.find((step) => step.name === "Install FTbot into Applications on this Mac and open it")!;

/** A step's `if` as GitHub decides it, given the inputs and how the steps before it went. */
function runs(step: Step, inputs: Record<string, boolean>, earlier: "success" | "failure" | "cancelled"): boolean {
  const condition = step.if ?? "success()";
  const statuses = /\b(success|failure|cancelled|always)\(\)/.test(condition) ? condition : `success() && (${condition})`;
  const literal = statuses
    .replace(/\bsuccess\(\)/g, String(earlier === "success"))
    .replace(/\bfailure\(\)/g, String(earlier === "failure"))
    .replace(/\bcancelled\(\)/g, String(earlier === "cancelled"))
    .replace(/\balways\(\)/g, "true");
  return Boolean(interpolate(`\${{ ${literal} }}`, { inputs }));
}

describe("Build FTbot for Mac", () => {
  it("installs only when asked to and only after every earlier step passed", () => {
    for (const install of [true, false]) for (const earlier of ["success", "failure", "cancelled"] as const) {
      expect(runs(installStep, { install, check: false }, earlier), `install=${install} earlier=${earlier}`).toBe(install && earlier === "success");
    }
  });

  it("installs through the installer that keeps the working bundle until the new build answers", () => {
    expect(installStep.run).toContain("node scripts/mac-install.mjs");
    expect(installStep.run).toContain('--build "$FTBOT_BUILD_ID"');
    for (const step of macSteps.filter((each) => each !== installStep)) expect(step.run ?? "").not.toMatch(/\/Applications/);
  });

  it("a check-only run builds nothing and changes nothing in Applications", () => {
    expect(interpolate(`\${{ ${workflow.jobs.mac.if.replace(/^\$\{\{\s*|\s*\}\}$/g, "")} }}`, { inputs: { check: true } })).toBe(false);
    for (const step of workflow.jobs.installed.steps as Step[]) {
      expect(step.run ?? "").not.toMatch(/\b(rm|mv|ditto|cp|open|pkill|kill|xattr)\b/);
    }
  });

  it("packages with the build's identity and names it in the summary", () => {
    expect(macSteps.find((step) => step.name === "Package the DMG (Apple silicon, signed)")?.run).toBe("node scripts/package-mac.mjs");
    const summary = macSteps.find((step) => step.name === "Name the build in the run's summary")?.run ?? "";
    for (const part of ["$FTBOT_BUILD_ID", "$FTBOT_BUILD_SHORT", "$FTBOT_BUILD_COMMIT", "basename \"$dmg\"", "shasum -a 256"]) expect(summary).toContain(part);
  });

  it("publishes a release only when asked to, after the Mac build passed, from a GitHub-hosted job", () => {
    const release = workflow.jobs.release;
    expect(release.needs).toBe("mac");
    expect(release["runs-on"]).toBe("ubuntu-24.04");
    expect(release.permissions).toEqual({ contents: "write" });
    expect(workflow.jobs.mac.permissions).toBeUndefined();
    for (const input of [true, false]) for (const result of ["success", "failure", "cancelled", "skipped"]) {
      const condition = release.if.replace("needs.mac.result", `'${result}'`);
      expect(interpolate(`\${{ ${condition} }}`, { inputs: { release: input } }), `release=${input} mac=${result}`).toBe(input && result === "success");
    }
  });

  it("refuses to release a build that installed copies could not update to", () => {
    const check = macSteps.find((step) => step.name === "Check a release is signed with Developer ID")!;
    expect(check.if).toBe("inputs.release");
    expect(check.run).toContain("Authority=Developer ID Application:");
    expect(check.run).toContain("latest-mac.yml");
    const publish = (workflow.jobs.release.steps as Step[]).find((step) => step.name === "Publish")?.run ?? "";
    expect(publish).toContain('gh release view "v$v"');
    for (const asset of ["release/*.dmg", "release/*.zip", "release/*.blockmap", "release/latest-mac.yml"]) expect(publish).toContain(asset);
  });
});
