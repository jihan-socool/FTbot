import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const PRELOAD = readFileSync(new URL("./preload.cjs", import.meta.url), "utf8");
const MAIN = readFileSync(new URL("./main.mjs", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const LOCAL = "http://127.0.0.1:8799";

function app(origin, argv = [`--omb-local-origin=${LOCAL}`, "--omb-company-desktop=1", "--omb-app-version=0.1.127"]) {
  let bridge;
  vm.runInNewContext(PRELOAD, {
    process: { platform: "darwin", argv },
    location: { origin }, navigator: { userActivation: { isActive: false } }, TextEncoder, localStorage: { getItem: () => null },
    require: () => ({ webUtils: {}, contextBridge: { exposeInMainWorld: (_name, value) => { bridge = value; } },
      ipcRenderer: { on() {}, removeListener() {}, send() {}, sendSync: () => undefined, invoke: () => Promise.resolve() } }),
  });
  return bridge.app ? { ...bridge.app } : undefined;
}

test("every page in the window learns this app's own version, and only this computer's page counts as this app's own", () => {
  assert.deepEqual(app(LOCAL), { version: "0.1.127", build: "", ownPage: true });
  assert.deepEqual(app("https://bots.example.test"), { version: "0.1.127", build: "", ownPage: false }, "a server added in the Server menu");
  assert.deepEqual(app("https://home-7f3k2.fly.dev"), { version: "0.1.127", build: "", ownPage: false }, "My Cloud");
  assert.equal(app(LOCAL, [`--omb-local-origin=${LOCAL}`]).version, "", "no version passed: About keeps the page's own");
});

test("a CI build's id and commit reach the page beside the version", () => {
  const argv = [`--omb-local-origin=${LOCAL}`, "--omb-app-version=0.1.181", "--omb-app-build=412.1 · 2decc2a"];
  assert.deepEqual(app(LOCAL, argv), { version: "0.1.181", build: "412.1 · 2decc2a", ownPage: true });
});

test("main passes the app's version, and its build when it has one, to the window it opens", () => {
  const start = MAIN.indexOf("additionalArguments: [");
  assert.ok(start >= 0);
  const args = MAIN.slice(start, MAIN.indexOf("],\n", start));
  assert.ok(args.includes("`--omb-app-version=${app.getVersion()}`"));
  assert.ok(args.includes("...(BUILD_LABEL ? [`--omb-app-build=${BUILD_LABEL}`] : [])"));
});
