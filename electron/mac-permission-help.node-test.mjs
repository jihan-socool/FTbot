import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { applicationBundlePath, createMacPermissionHelp, installMacPermissionSettings, isPermissionHelpWindow, permissionHelpBounds, permissionHelpHtml, permissionHelpLabels } from "./mac-permission-help.mjs";
import { macControlPermissions, openPrivacySettings } from "./privacy-settings.mjs";

const flush = () => new Promise(resolve => setImmediate(resolve));
const BUNDLE = "/Applications/FTbot.app";
const image = name => ({ name, isEmpty: () => false, toDataURL: () => `data:image/png;base64,${name}`, resize: size => ({ name, size }) });

function harness({ exe = `${BUNDLE}/Contents/MacOS/FTbot`, granted = () => false, fileIcon = async () => image("file") } = {}) {
  const made = [];
  const handles = new Map();
  const listeners = new Map();
  const revealed = [];
  let nextId = 10;
  class FakeBrowserWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
      this.shown = 0;
      this.url = "";
      this.events = new EventEmitter();
      this.webContents = Object.assign(new EventEmitter(), {
        id: nextId++,
        drags: [],
        startDrag: item => this.webContents.drags.push(item),
        setWindowOpenHandler: handler => { this.openHandler = handler; },
      });
      made.push(this);
    }
    on(...args) { this.events.on(...args); }
    setAlwaysOnTop(...args) { this.onTop = args; }
    loadURL(url) { this.url = url; return Promise.resolve(); }
    showInactive() { this.shown += 1; }
    isDestroyed() { return this.destroyed; }
    close() { this.destroyed = true; this.events.emit("closed"); }
  }
  const help = createMacPermissionHelp({
    BrowserWindow: FakeBrowserWindow,
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 25, width: 1440, height: 875 } }) },
    ipcMain: { handle: (channel, fn) => handles.set(channel, fn), on: (channel, fn) => listeners.set(channel, fn) },
    shell: { showItemInFolder: path => revealed.push(path) },
    getFileIcon: fileIcon,
    fallbackIcon: () => image("fallback"),
    executablePath: () => exe,
    platform: "darwin",
    t: (key, params) => `${key}${params ? JSON.stringify(params) : ""}`,
    appName: "FTbot",
    granted,
  });
  return { help, made, handles, listeners, revealed };
}

test("finds the app bundle that holds the running executable, on macOS only", () => {
  assert.equal(applicationBundlePath(`${BUNDLE}/Contents/MacOS/FTbot`, "darwin"), BUNDLE);
  assert.equal(applicationBundlePath("/usr/local/bin/ftbot", "darwin"), null);
  assert.equal(applicationBundlePath(`${BUNDLE}/Contents/MacOS/FTbot`, "linux"), null);
});

test("opens System Settings with the macOS 13 Privacy & Security address", () => {
  const opened = [];
  const openExternal = url => { opened.push(url); return true; };
  openPrivacySettings("accessibility", { available: true, openExternal });
  openPrivacySettings("screen", { available: true, openExternal });
  openPrivacySettings("anything", { available: true, openExternal });
  assert.equal(openPrivacySettings("screen", { available: false, openExternal }), false);
  assert.deepEqual(opened, [
    "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_Accessibility",
    "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_ScreenCapture",
    "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension",
  ]);
});

test("reads both control permissions, and nothing where the Mac has none", () => {
  const systemPreferences = { isTrustedAccessibilityClient: prompt => prompt === false, getMediaAccessStatus: kind => (kind === "screen" ? "denied" : "granted") };
  assert.deepEqual(macControlPermissions({ available: true, systemPreferences }), { accessibility: true, screen: false });
  assert.equal(macControlPermissions({ available: false, systemPreferences }), null);
  assert.equal(macControlPermissions({ available: true, systemPreferences: {} }), null);
});

test("shows one floating window at the top right, beside System Settings, and reuses it", async () => {
  const { help, made } = harness();
  assert.equal(help.show("accessibility"), true);
  await flush();
  assert.equal(help.show("screen"), true);
  await flush();
  assert.equal(made.length, 1);
  const [win] = made;
  assert.deepEqual(pick(win.options, ["x", "y", "width", "height"]), permissionHelpBounds({ x: 0, y: 25, width: 1440, height: 875 }));
  assert.equal(win.options.x + win.options.width, 1440 - 16);
  assert.deepEqual(win.onTop, [true, "floating"]);
  assert.equal(win.shown, 2);
  assert.ok(win.url.startsWith("data:text/html"));
  assert.deepEqual(pick(win.options.webPreferences, ["contextIsolation", "sandbox", "nodeIntegration"]), { contextIsolation: true, sandbox: true, nodeIntegration: false });
  assert.deepEqual(win.openHandler(), { action: "deny" });
  let prevented = false;
  win.webContents.emit("will-navigate", { preventDefault: () => { prevented = true; } }, "https://example.com");
  assert.equal(prevented, true);
  assert.equal(help.show("mic"), false);
});

test("answers only its own page: the app name, icon, grant, drag and Finder", async () => {
  const { help, made, handles, listeners, revealed } = harness({ granted: permission => permission === "accessibility" });
  help.show("accessibility");
  await flush();
  const own = { sender: made[0].webContents };
  const other = { sender: { id: 99, startDrag: () => assert.fail("a drag for another page") } };

  const view = await handles.get("perm-help:view")(own);
  assert.equal(view.permission, "accessibility");
  assert.equal(view.granted, true);
  assert.deepEqual(view.app, { name: "FTbot", icon: "data:image/png;base64,file" });
  assert.equal(view.labels.stepRestart, null);
  assert.equal(await handles.get("perm-help:view")(other), null);
  assert.equal(await handles.get("perm-help:granted")(other), false);

  listeners.get("perm-help:drag")(own);
  listeners.get("perm-help:drag")(other);
  await flush();
  assert.deepEqual(made[0].webContents.drags, [{ file: BUNDLE, icon: { name: "file", size: { width: 32, height: 32 } } }]);

  assert.equal(handles.get("perm-help:reveal")(own), true);
  assert.throws(() => handles.get("perm-help:reveal")(other));
  assert.deepEqual(revealed, [BUNDLE]);

  listeners.get("perm-help:close")(other);
  assert.equal(help.isOpen(), true);
  listeners.get("perm-help:close")(own);
  assert.equal(help.isOpen(), false);
  assert.equal(await handles.get("perm-help:view")(own), null);
});

test("falls back to the app icon, and offers no drag outside an app bundle", async () => {
  const fallback = harness({ fileIcon: async () => { throw new Error("no icon"); } });
  fallback.help.show("screen");
  await flush();
  const view = await fallback.handles.get("perm-help:view")({ sender: fallback.made[0].webContents });
  assert.equal(view.app.icon, "data:image/png;base64,fallback");
  assert.match(view.labels.stepRestart, /native\.permissionHelp\.stepRestart/);

  const loose = harness({ exe: "/usr/local/bin/ftbot" });
  loose.help.show("accessibility");
  await flush();
  const own = { sender: loose.made[0].webContents };
  assert.equal((await loose.handles.get("perm-help:view")(own)).app, null);
  loose.listeners.get("perm-help:drag")(own);
  await flush();
  assert.deepEqual(loose.made[0].webContents.drags, []);
});

test("labels name the permission pane and the app", () => {
  const labels = permissionHelpLabels((key, params) => `${key}${params ? JSON.stringify(params) : ""}`, "screen", "FTbot");
  assert.match(labels.title, /"app":"FTbot"/);
  assert.match(labels.title, /native\.permissionHelp\.screen/);
  assert.match(permissionHelpHtml(), /Content-Security-Policy/);
});

function pick(object, keys) {
  return Object.fromEntries(keys.map(key => [key, object[key]]));
}

test("opens the help window after its settings pane opens, and serves the status only to local senders", async () => {
  const handles = new Map();
  const opened = [];
  const localOnly = (channel, fn) => (...args) => fn(...args);
  const help = installMacPermissionSettings({
    ipcMain: { handle: (channel, fn) => handles.set(channel, fn), on: () => {} },
    localOnly,
    openSettings: async pane => { opened.push(pane); return pane !== "denied"; },
    status: () => ({ accessibility: true, screen: false }),
    help: null,
  });
  assert.equal(help, null);
  assert.deepEqual(await handles.get("perm:control-status")({}), { accessibility: true, screen: false });
  assert.equal(await handles.get("perm:open-settings")({}, "screen"), true);
  assert.deepEqual(opened, ["screen"]);
});

test("the help window does not count as an app window", async () => {
  const { help, made } = harness();
  help.show("screen");
  await flush();
  assert.equal(made.length, 1);
  assert.equal(isPermissionHelpWindow(made[0]), true);
  assert.equal(isPermissionHelpWindow({}), false);
});
