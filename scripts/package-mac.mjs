// Packages the Apple silicon DMG and updater zip with this build's identity: the version, a build id unique to the workflow run and its
// attempt, and the commit. The same three appear in About, the DMG's name, Info.plist and the workflow summary.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** The build id is the run number and attempt, so a re-run of the same commit is a different build. */
export function macBuildIdentity(env = process.env, gitHead = () => execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()) {
  const commit = /^[0-9a-f]{40}$/.test(env.GITHUB_SHA ?? "") ? env.GITHUB_SHA : gitHead();
  const run = env.GITHUB_RUN_NUMBER, attempt = env.GITHUB_RUN_ATTEMPT;
  const id = /^\d+$/.test(run ?? "") && /^\d+$/.test(attempt ?? "") ? `${run}.${attempt}` : "local";
  return { id, commit, short: commit.slice(0, 7) };
}

export function macPackageConfig(identity) {
  return {
    extraMetadata: { ftbotBuild: { id: identity.id, commit: identity.commit } },
    mac: {
      identity: "-",
      sign: "./scripts/mac-sign-local-identity.mjs",
      extendInfo: { FTbotBuildId: identity.id, FTbotCommit: identity.commit },
    },
    dmg: { sign: false, artifactName: `FTbot-\${version}-build${identity.id}-${identity.short}-\${arch}.dmg` },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { Arch, build, Platform } = await import("electron-builder");
  const identity = macBuildIdentity();
  console.log(`Packaging build ${identity.id} of ${identity.commit}`);
  await build({ targets: Platform.MAC.createTarget(["dmg", "zip"], Arch.arm64), publish: "never", config: macPackageConfig(identity) });
}
