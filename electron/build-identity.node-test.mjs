import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { buildLabel, readBuildLabel } from "./build-identity.mjs";
import { macBuildIdentity, macPackageConfig } from "../scripts/package-mac.mjs";

const COMMIT = "2decc2a75cb19dc09bf3751178524a8f360f01cb";

test("a CI build names its run and attempt and its commit; a re-run of the same commit is another build", () => {
  const first = macBuildIdentity({ GITHUB_SHA: COMMIT, GITHUB_RUN_NUMBER: "412", GITHUB_RUN_ATTEMPT: "1" });
  const rerun = macBuildIdentity({ GITHUB_SHA: COMMIT, GITHUB_RUN_NUMBER: "412", GITHUB_RUN_ATTEMPT: "2" });
  assert.deepEqual(first, { id: "412.1", commit: COMMIT, short: "2decc2a" });
  assert.equal(rerun.id, "412.2");
  assert.equal(macBuildIdentity({}, () => COMMIT).id, "local");
});

test("the DMG's name, Info.plist and the app's own package.json carry the same build, as strings", () => {
  const config = macPackageConfig({ id: "412.1", commit: COMMIT, short: "2decc2a" });
  assert.equal(config.dmg.artifactName, "FTbot-${version}-build412.1-2decc2a-${arch}.dmg");
  assert.deepEqual(config.mac.extendInfo, { FTbotBuildId: "412.1", FTbotCommit: COMMIT });
  assert.deepEqual(config.extraMetadata, { ftbotBuild: { id: "412.1", commit: COMMIT } });
  assert.equal(config.mac.identity, "-");
  assert.equal(config.dmg.sign, false);
});

test("About reads that build back from the packaged app, and shows nothing extra for a build without one", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "ftbot-build-label-"));
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version: "0.1.181", ...macPackageConfig({ id: "412.1", commit: COMMIT }).extraMetadata }));
  assert.equal(readBuildLabel(dir), "412.1 · 2decc2a");
  assert.equal(buildLabel({ version: "0.1.181" }), "");
  assert.equal(buildLabel({ ftbotBuild: { id: "412.1", commit: "not a commit" } }), "");
  assert.equal(readBuildLabel(path.join(dir, "missing")), "");
});
