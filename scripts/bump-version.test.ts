import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { nextVersion } from "./bump-version.mjs";

describe("the desktop version bump", () => {
  it("raises patch or minor, or takes an explicit newer version", () => {
    expect(nextVersion("0.1.182", "patch")).toBe("0.1.183");
    expect(nextVersion("0.1.182", "minor")).toBe("0.2.0");
    expect(nextVersion("0.1.182", "1.0.0")).toBe("1.0.0");
    expect(nextVersion("0.1.182", "v0.1.190")).toBe("0.1.190");
  });

  it("refuses a version that is not newer, or not X.Y.Z", () => {
    expect(() => nextVersion("0.1.182", "0.1.182")).toThrow("must be newer");
    expect(() => nextVersion("0.1.182", "0.1.9")).toThrow("must be newer");
    expect(() => nextVersion("0.1.182", "major")).toThrow("X.Y.Z");
    expect(() => nextVersion("0.1.182", undefined)).toThrow("X.Y.Z");
  });

  it("runs every step the bump owns", () => {
    const script = readFileSync(new URL("./bump-version.mjs", import.meta.url), "utf8");
    for (const step of ['run("scripts/tighten-ratchets.mjs")', 'run("scripts/record-data-format.mjs"', 'run("scripts/generate-locale.mjs", "--record-hashes")']) {
      expect(script).toContain(step);
    }
  });
});
