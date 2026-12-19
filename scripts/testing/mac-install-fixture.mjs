// Stand-in FTbot.app bundles for scripts/mac-install.mjs: a real process per bundle, started from inside the bundle so the
// installer finds it by path, answering /api/health and /api/bots on a port the OS picks. Info.json stands in for
// Info.plist and a `signature` file for codesign. Run directly, it installs with a crash at a named checkpoint.
import { spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { install } from "../mac-install.mjs";

const EXECUTABLE = (node) => `#!${node}
const { readFileSync } = require("node:fs");
const { createServer } = require("node:http");
const { join } = require("node:path");
const contents = join(__dirname, "..");
const behavior = JSON.parse(readFileSync(join(contents, "behavior.json"), "utf8"));
const info = JSON.parse(readFileSync(join(contents, "Info.json"), "utf8"));
if (behavior.crash) process.exit(1);
process.on("SIGTERM", () => { if (!behavior.ignoreQuit) process.exit(0); });
if (!behavior.answer) setInterval(() => {}, 1000);
else createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url === "/api/health") return res.end(JSON.stringify({ app: "ftbot" }));
  if (req.url === "/api/bots") return res.end(JSON.stringify({ bots: [{ id: "a", tasks: [{ threadId: "t", busy: Boolean(behavior.busy) }] }] }));
  res.statusCode = 404; res.end("{}");
}).listen(0, "127.0.0.1");
`;

/** A bundle at `dir`/FTbot.app. `behavior`: answer (default true), busy, ignoreQuit, crash. */
export function makeApp(dir, { version = "0.1.181", build, bundleId = "com.ftbot.app", signed = true, behavior = {} }) {
  const app = join(dir, "FTbot.app");
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(app, "Contents", "Info.json"), JSON.stringify({ bundleId, version, build }));
  writeFileSync(join(app, "Contents", "behavior.json"), JSON.stringify({ answer: true, ...behavior }));
  writeFileSync(join(app, "Contents", "signature"), signed ? "valid" : "broken");
  writeFileSync(join(app, "Contents", "MacOS", "FTbot"), EXECUTABLE(process.execPath));
  chmodSync(join(app, "Contents", "MacOS", "FTbot"), 0o755);
  return app;
}

export function buildOf(app) {
  return existsSync(app) ? JSON.parse(readFileSync(join(app, "Contents", "Info.json"), "utf8")).build : null;
}

export function launchApp(app) {
  spawn(join(app, "Contents", "MacOS", "FTbot"), [], { detached: true, stdio: "ignore" }).unref();
}

export function testOps(checkpoint = () => {}) {
  return {
    signatureValid: (app) => existsSync(join(app, "Contents", "MacOS", "FTbot")) && readFileSync(join(app, "Contents", "signature"), "utf8") === "valid",
    identity: (app) => {
      try { return JSON.parse(readFileSync(join(app, "Contents", "Info.json"), "utf8")); } catch { return { bundleId: null, version: null, build: null }; }
    },
    copy: (from, to) => cpSync(from, to, { recursive: true }),
    launch: launchApp,
    checkpoint,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [newApp, appsDir, version, build, crashAt] = process.argv.slice(2);
  await install({ newApp, appsDir, expect: { version, build }, quitTimeoutMs: 5_000, launchTimeoutMs: 10_000 },
    testOps((name) => { if (name === crashAt) process.kill(process.pid, "SIGKILL"); }));
}
