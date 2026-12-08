import path from "node:path";
import { fileURLToPath } from "node:url";

export const PERMISSION_HELP = Object.freeze({ width: 340, height: 330, margin: 16, top: 52, pollMs: 1_000 });
const HELP_PERMISSIONS = Object.freeze(["accessibility", "screen"]);

export const isHelpPermission = (value) => HELP_PERMISSIONS.includes(value);
const helpWindows = new WeakSet();
export const isPermissionHelpWindow = (win) => helpWindows.has(win);

export function applicationBundlePath(executablePath, platform) {
  if (platform !== "darwin" || typeof executablePath !== "string") return null;
  let directory = path.dirname(executablePath);
  while (directory !== path.dirname(directory)) {
    if (directory.endsWith(".app")) return directory;
    directory = path.dirname(directory);
  }
  return null;
}

export const applicationBundleName = (bundlePath) => path.basename(bundlePath).replace(/\.app$/, "");

export function permissionHelpBounds(workArea) {
  return {
    x: Math.round(workArea.x + workArea.width - PERMISSION_HELP.width - PERMISSION_HELP.margin),
    y: Math.round(workArea.y + PERMISSION_HELP.top),
    width: PERMISSION_HELP.width,
    height: PERMISSION_HELP.height,
  };
}

export function permissionHelpLabels(t, permission, app) {
  const pane = t(permission === "screen" ? "native.permissionHelp.screen" : "native.permissionHelp.accessibility");
  return {
    title: t("native.permissionHelp.title", { app, permission: pane }),
    paneOpen: t("native.permissionHelp.paneOpen", { permission: pane }),
    dragToAdd: t("native.permissionHelp.dragToAdd"),
    dragLabel: t("native.permissionHelp.dragLabel", { name: app, permission: pane }),
    stepDrag: t("native.permissionHelp.stepDrag", { name: app }),
    stepTurnOn: t("native.permissionHelp.stepTurnOn", { name: app }),
    stepRestart: permission === "screen" ? t("native.permissionHelp.stepRestart", { name: app }) : null,
    showInFinder: t("native.permissionHelp.showInFinder"),
    revealFailed: t("native.permissionHelp.revealFailed"),
    allowed: t("native.permissionHelp.allowed"),
    done: t("native.permissionHelp.done"),
  };
}

export function permissionHelpHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title></title><style>
:root{color-scheme:light dark;--bg:#fafafa;--ink:#0d0d0d;--ink2:#5c5c5c;--line:#0000001a;--card:#ffffff;--ok:#1a7f37;--danger:#c02b3a;--button:#0d0d0d;--button-ink:#fafafa}
@media (prefers-color-scheme: dark){:root{--bg:#161616;--ink:#fcfcfc;--ink2:#a3a3a3;--line:#ffffff1f;--card:#222222;--ok:#4ac26b;--danger:#ff5667;--button:#fcfcfc;--button-ink:#0d0d0d}}
*{box-sizing:border-box}
body{margin:0;padding:18px;font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink);-webkit-user-select:none;user-select:none}
h1{margin:0 0 4px;font-size:15px;font-weight:600;line-height:20px}
p{margin:0;color:var(--ink2)}
.card{display:flex;align-items:center;gap:12px;margin:14px 0 12px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card);cursor:grab;width:100%;font:inherit;color:inherit;text-align:left}
.card:active{cursor:grabbing}
.card img{width:40px;height:40px;-webkit-user-drag:element}
.card strong{display:block;font-weight:600}
.card span{color:var(--ink2);font-size:12px}
ol{margin:0;padding-inline-start:18px;color:var(--ink)}
li+li{margin-top:4px}
.status{margin-top:10px;font-size:12px}
.status.ok{color:var(--ok)}
.status.error{color:var(--danger)}
footer{position:fixed;inset-inline:18px;bottom:16px;display:flex;justify-content:flex-end;gap:8px}
button.action{border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--ink);padding:5px 12px;font:inherit;cursor:pointer}
button.primary{background:var(--button);color:var(--button-ink);border-color:var(--button)}
[hidden]{display:none!important}
</style></head><body>
<h1 id="title"></h1><p id="pane"></p>
<button type="button" class="card" id="card" draggable="true" hidden><img id="icon" alt="" draggable="true"><div><strong id="name"></strong><span id="drag"></span></div></button>
<ol><li id="step-drag"></li><li id="step-on"></li><li id="step-restart" hidden></li></ol>
<p class="status" id="status" role="status"></p>
<footer><button type="button" class="action" id="reveal" hidden></button><button type="button" class="action" id="done"></button></footer>
<script>
const $ = (id) => document.getElementById(id);
let labels = null;
function showGranted(granted) {
  if (!labels) return;
  $("status").textContent = granted ? labels.allowed : "";
  $("status").className = granted ? "status ok" : "status";
  $("done").className = granted ? "action primary" : "action";
}
async function load() {
  const view = await window.permissionHelp.view();
  if (!view) return;
  labels = view.labels;
  document.title = labels.title;
  $("title").textContent = labels.title;
  $("pane").textContent = labels.paneOpen;
  $("step-drag").textContent = labels.stepDrag;
  $("step-on").textContent = labels.stepTurnOn;
  if (labels.stepRestart) { $("step-restart").textContent = labels.stepRestart; $("step-restart").hidden = false; }
  $("done").textContent = labels.done;
  $("reveal").textContent = labels.showInFinder;
  if (view.app) {
    $("card").hidden = false;
    $("card").setAttribute("aria-label", labels.dragLabel);
    $("name").textContent = view.app.name + ".app";
    $("drag").textContent = labels.dragToAdd;
    if (view.app.icon) $("icon").src = view.app.icon;
    $("reveal").hidden = false;
  }
  showGranted(view.granted);
}
async function reveal() {
  try { await window.permissionHelp.reveal(); }
  catch { if (labels) { $("status").textContent = labels.revealFailed; $("status").className = "status error"; } }
}
$("card").addEventListener("dragstart", (event) => { event.preventDefault(); window.permissionHelp.drag(); });
$("card").addEventListener("click", () => void reveal());
$("reveal").addEventListener("click", () => void reveal());
$("done").addEventListener("click", () => window.permissionHelp.close());
window.addEventListener("keydown", (event) => { if (event.key === "Escape") window.permissionHelp.close(); });
setInterval(() => { window.permissionHelp.granted().then(showGranted, () => {}); }, ${PERMISSION_HELP.pollMs});
void load();
</script></body></html>`;
}

/** The small window beside System Settings that shows which app to turn on, and lets the person drag its icon into the
 * permission list. Its IPC answers only this window's own page. */
export function createMacPermissionHelp({ BrowserWindow, screen, ipcMain, shell, getFileIcon, fallbackIcon, executablePath, platform, t, appName, granted }) {
  let win = null;
  let permission = "accessibility";
  const page = `data:text/html;charset=utf-8,${encodeURIComponent(permissionHelpHtml())}`;
  const live = () => (win && !win.isDestroyed() ? win : null);
  const fromHelp = (event) => {
    const current = live();
    return current !== null && event?.sender === current.webContents;
  };
  const bundle = () => applicationBundlePath(executablePath(), platform);

  async function icon(bundlePath) {
    const image = await getFileIcon(bundlePath).catch(() => null);
    return image && !image.isEmpty() ? image : fallbackIcon();
  }

  function create() {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const target = new BrowserWindow({
      ...permissionHelpBounds(area),
      show: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: appName,
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
        preload: fileURLToPath(new URL("./mac-permission-help-preload.cjs", import.meta.url)),
      },
    });
    helpWindows.add(target);
    target.setAlwaysOnTop(true, "floating");
    target.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    target.webContents.on("will-navigate", (event) => event.preventDefault());
    target.on("closed", () => {
      if (win === target) win = null;
    });
    return target;
  }

  ipcMain.handle("perm-help:view", async (event) => {
    if (!fromHelp(event)) return null;
    const bundlePath = bundle();
    const name = bundlePath ? applicationBundleName(bundlePath) : appName;
    const image = bundlePath ? await icon(bundlePath) : null;
    return {
      permission,
      granted: granted(permission) === true,
      app: bundlePath ? { name, icon: image && !image.isEmpty() ? image.toDataURL() : null } : null,
      labels: permissionHelpLabels(t, permission, name),
    };
  });
  ipcMain.handle("perm-help:granted", (event) => (fromHelp(event) ? granted(permission) === true : false));
  ipcMain.handle("perm-help:reveal", (event) => {
    const bundlePath = fromHelp(event) ? bundle() : null;
    if (!bundlePath) throw new Error("no app to show");
    shell.showItemInFolder(bundlePath);
    return true;
  });
  ipcMain.on("perm-help:drag", (event) => {
    const bundlePath = fromHelp(event) ? bundle() : null;
    if (!bundlePath) return;
    void icon(bundlePath).then((image) => {
      if (fromHelp(event)) event.sender.startDrag({ file: bundlePath, icon: image.resize({ width: 32, height: 32 }) });
    });
  });
  ipcMain.on("perm-help:close", (event) => {
    if (fromHelp(event)) close();
  });

  function show(next) {
    if (!isHelpPermission(next)) return false;
    permission = next;
    const target = live() ?? (win = create());
    target.loadURL(page).then(() => {
      if (live() === target) target.showInactive();
    }, () => {});
    return true;
  }

  function close() {
    const current = live();
    win = null;
    current?.close();
  }

  return { show, close, isOpen: () => live() !== null };
}

export function installMacPermissionSettings({ ipcMain, localOnly, openSettings, status, help }) {
  const helpWindow = help ? createMacPermissionHelp({ ...help, ipcMain, granted: (permission) => status()?.[permission] === true }) : null;
  ipcMain.handle("perm:open-settings", localOnly("perm:open-settings", async (_event, pane) => {
    const opened = await openSettings(pane);
    if (opened !== false && isHelpPermission(pane)) helpWindow?.show(pane);
    return opened;
  }));
  ipcMain.handle("perm:control-status", localOnly("perm:control-status", () => status()));
  return helpWindow;
}
