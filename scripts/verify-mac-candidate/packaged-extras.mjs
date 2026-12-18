// Checks on the packaged app that need no window: its bundled terminal library runs a shell, and the updater zip,
// latest-mac.yml and the bundle agree. Run by the packaged runtime itself (ELECTRON_RUN_AS_NODE), so node-pty is loaded
// with the app's own Electron ABI. Writes extras.json to --out.
// usage: <FTbot.app/Contents/MacOS/FTbot> packaged-extras.mjs --app <FTbot.app> --artifacts <dir> --out <dir> --icon <icon.icns> --commit <sha>
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { app: { type: "string" }, artifacts: { type: "string" }, out: { type: "string" }, icon: { type: "string" }, commit: { type: "string" } } });
const results = [];
const check = (name, ok, detail = {}) => { results.push({ name, ok: Boolean(ok), ...detail }); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${JSON.stringify(detail)}`); };
const resources = join(values.app, "Contents", "Resources");
const sha = (file, algorithm) => createHash(algorithm).update(readFileSync(file)).digest(algorithm === "sha512" ? "base64" : "hex");

// The Terminal tab's library, as electron/bot-terminals.mjs loads it in a packaged app.
try {
  const require = createRequire(join(resources, "node-pty", "index.cjs"));
  const pty = require("@lydell/node-pty");
  const home = realpathSync(mkdtempSync(join(tmpdir(), "fx-pty-")));
  const output = await new Promise((resolve, reject) => {
    let text = "";
    const shell = pty.spawn("/bin/sh", ["-c", "printf 'pty-ok %s\\n' \"$PWD\"; exit 7"], { cwd: home, cols: 80, rows: 24, env: { PATH: "/usr/bin:/bin", HOME: home } });
    const timer = setTimeout(() => reject(new Error(`no exit; got ${JSON.stringify(text)}`)), 15_000);
    shell.onData((data) => { text += data; });
    shell.onExit(({ exitCode }) => { clearTimeout(timer); resolve({ text, exitCode }); });
  });
  check("the bundled terminal library runs a shell in a folder and reports its exit code", output.text.includes(`pty-ok ${home}`) && output.exitCode === 7, output);
  rmSync(home, { recursive: true, force: true });
} catch (error) {
  check("the bundled terminal library runs a shell in a folder and reports its exit code", false, { error: String(error?.stack ?? error) });
}

// Icon, identity and update source.
const plist = readFileSync(join(values.app, "Contents", "Info.plist"), "utf8");
const key = (name) => new RegExp(`<key>${name}</key>\\s*<string>([^<]*)</string>`).exec(plist)?.[1];
check("the app's icon is the repository's build/icon.icns", sha(join(resources, "icon.icns"), "sha256") === sha(values.icon, "sha256"));
check("Info.plist names this commit", key("FTbotCommit") === values.commit, { commit: key("FTbotCommit"), build: key("FTbotBuildId"), version: key("CFBundleShortVersionString") });
const source = readFileSync(join(resources, "app-update.yml"), "utf8");
check("updates come from jihan-socool/FTbot on GitHub", /^owner: jihan-socool$/m.test(source) && /^repo: FTbot$/m.test(source) && /^provider: github$/m.test(source), { source });

// latest-mac.yml against the files beside it.
const files = readdirSync(values.artifacts);
const feed = readFileSync(join(values.artifacts, "latest-mac.yml"), "utf8");
const listed = [...feed.matchAll(/- url: (\S+)\n\s+sha512: (\S+)\n\s+size: (\d+)/g)].map(([, url, sha512, size]) => ({ url, sha512, size: Number(size) }));
const zip = files.find((name) => name.endsWith("-arm64.zip"));
check("the artifact holds a DMG, the updater zip, their blockmaps and latest-mac.yml",
  files.some((name) => name.endsWith(".dmg")) && zip && files.some((name) => name.endsWith(".dmg.blockmap")) && files.includes(`${zip}.blockmap`), { files });
for (const entry of listed) {
  const ok = files.includes(entry.url) && sha(join(values.artifacts, entry.url), "sha512") === entry.sha512 && readFileSync(join(values.artifacts, entry.url)).length === entry.size;
  check(`latest-mac.yml's hash and size match ${entry.url}`, ok);
}
check("latest-mac.yml leads with the updater zip and names this version", listed[0]?.url === zip && new RegExp(`^version: ${key("CFBundleShortVersionString")}$`, "m").test(feed), { first: listed[0]?.url });

writeFileSync(join(values.out, "extras.json"), JSON.stringify(results, null, 2));
const failed = results.filter((result) => !result.ok).length;
console.log(`${results.length - failed}/${results.length} extra packaged checks passed`);
process.exit(failed ? 1 : 0);
