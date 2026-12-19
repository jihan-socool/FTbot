import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { nativeFiles, nativePackage, stageNodePty, verifyNodePtyTree } from "./prepare-node-pty.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const temporary = [];
afterEach(() => { for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true }); });

function fakePackage(directory, version, files = []) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "package.json"), JSON.stringify({ version }));
  for (const file of files) {
    writeFileSync(join(directory, file), "x");
    chmodSync(join(directory, file), 0o755);
  }
  return directory;
}

describe("node-pty staging", () => {
  it("stages the library and this platform's binaries, fetching another arch's package", async () => {
    const work = mkdtempSync(join(tmpdir(), "node-pty-stage-"));
    temporary.push(work);
    writeFileSync(join(work, "package.json"), JSON.stringify({ dependencies: { "@lydell/node-pty": "1.1.0" } }));
    fakePackage(join(work, "node_modules", "@lydell", "node-pty"), "1.1.0", ["index.js"]);
    const fetched = [];
    const staged = await stageNodePty({
      root: work,
      targets: [{ platform: "darwin", arch: "x64" }, { platform: "win32", arch: "x64" }],
      pack: async (name, version) => { fetched.push(name); return fakePackage(join(work, "cache", name), version, [...nativeFiles(name.includes("darwin") ? "darwin" : "win32"), "conpty.pdb"]); },
      sign: false,
      log: null,
    });
    expect(fetched).toEqual(["node-pty-darwin-x64", "node-pty-win32-x64"]);
    expect(staged.map((path) => relative(work, path).split(sep).join("/"))).toEqual(["dist-native/node-pty/darwin-x64", "dist-native/node-pty/win32-x64"]);
    expect(() => readFileSync(join(staged[1], "node_modules", "@lydell", nativePackage("win32", "x64"), "conpty.pdb"))).toThrow();
  });

  it("refuses a tree without the binaries", () => {
    const tree = mkdtempSync(join(tmpdir(), "node-pty-tree-"));
    temporary.push(tree);
    fakePackage(join(tree, "node_modules", "@lydell", "node-pty"), "1.1.0");
    fakePackage(join(tree, "node_modules", "@lydell", nativePackage("darwin", "arm64")), "1.1.0", ["pty.node"]);
    expect(() => verifyNodePtyTree(tree, "darwin", "arm64", "1.1.0")).toThrow(/spawn-helper/);
  });

  it("is part of every desktop package and ships outside ASAR on each platform", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(pkg.scripts["package:prepare"]).toContain("pnpm build:node-pty");
    const builder = readFileSync(join(root, "electron-builder.yml"), "utf8").replaceAll("\r\n", "\n");
    for (const target of ["darwin-${arch}", "win32-x64", "linux-x64"]) {
      expect(builder).toContain(`- from: dist-native/node-pty/${target}/node_modules\n      to: node-pty/node_modules`);
    }
  });
});
