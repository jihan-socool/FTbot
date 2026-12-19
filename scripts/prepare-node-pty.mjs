import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { installedPackage, packedPackage, targetsFor } from "./prepare-duckdb.mjs";

const run = promisify(execFile);
const SCOPE = "@lydell";
const MAIN_PACKAGE = "node-pty";

export const nativePackage = (platform, arch) => `node-pty-${platform}-${arch}`;

export function nativeFiles(platform) {
  if (platform === "darwin") return ["pty.node", "spawn-helper"];
  if (platform === "win32") return ["conpty.node", "conpty_console_list.node"];
  return ["pty.node"];
}

const packageVersion = (directory) => JSON.parse(readFileSync(join(directory, "package.json"), "utf8")).version;

export function pinnedNodePtyVersion(root) {
  const pinned = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).dependencies?.[`${SCOPE}/${MAIN_PACKAGE}`];
  if (!/^\d+\.\d+\.\d+$/.test(pinned ?? "")) throw new Error(`package.json must pin ${SCOPE}/${MAIN_PACKAGE} to an exact version; found ${pinned}`);
  return pinned;
}

export function verifyNodePtyTree(directory, platform, arch, version) {
  const scope = join(directory, "node_modules", SCOPE);
  for (const name of [MAIN_PACKAGE, nativePackage(platform, arch)]) {
    const found = existsSync(join(scope, name, "package.json")) ? packageVersion(join(scope, name)) : null;
    if (found !== version) throw new Error(`${SCOPE}/${name} in ${directory} is ${found}; expected ${version}`);
  }
  for (const file of nativeFiles(platform)) {
    const path = join(scope, nativePackage(platform, arch), file);
    if (!existsSync(path) || !lstatSync(path).isFile()) throw new Error(`node-pty resource is missing: ${path}`);
    if (file === "spawn-helper" && process.platform !== "win32" && (lstatSync(path).mode & 0o111) !== 0o111) throw new Error(`${path} must be executable`);
  }
}

export async function stageNodePty({
  root,
  nodeModules = join(root, "node_modules"),
  stage = join(root, "dist-native", "node-pty"),
  targets = targetsFor(),
  cache = join(nodeModules, ".cache", "ftbot", "node-pty"),
  pack = packedPackage,
  sign = process.platform === "darwin",
  log = console.log,
}) {
  const version = pinnedNodePtyVersion(root);
  const staged = [];
  for (const { platform, arch } of targets) {
    const destination = join(stage, `${platform}-${arch}`);
    rmSync(destination, { recursive: true, force: true });
    const scope = join(destination, "node_modules", SCOPE);
    mkdirSync(scope, { recursive: true });
    for (const name of [MAIN_PACKAGE, nativePackage(platform, arch)]) {
      let source = installedPackage(nodeModules, name, SCOPE, [MAIN_PACKAGE]);
      if (!source) {
        if (name === MAIN_PACKAGE) throw new Error(`${SCOPE}/${name} is not installed; run pnpm install`);
        source = await pack(name, version, cache, SCOPE);
      }
      const found = packageVersion(source);
      if (found !== version) throw new Error(`${SCOPE}/${name} at ${source} is ${found}; package.json pins ${version}`);
      cpSync(source, join(scope, name), { recursive: true, dereference: true, filter: (file) => !file.endsWith(".pdb") });
    }
    if (platform === "darwin" && sign) {
      for (const file of nativeFiles(platform)) await run("/usr/bin/codesign", ["--force", "--sign", "-", join(scope, nativePackage(platform, arch), file)]);
    }
    verifyNodePtyTree(destination, platform, arch, version);
    staged.push(destination);
    log?.(`Staged node-pty ${version} for ${platform}-${arch} at ${destination}`);
  }
  return staged;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await stageNodePty({ root: join(dirname(fileURLToPath(import.meta.url)), "..") });
}
