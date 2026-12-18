// Drives a packaged FTbot's own server, browser engine and Companion in a disposable home, the way the desktop panel
// and the iPhone app use them. Nothing here reads or writes the operator's FTbot, ports or data: every port is asked of
// the OS, every directory is fresh, and only processes this script started (or that carry its unique directory) stop.
//
//   node packaged-live.mjs --resources <FTbot.app/Contents/Resources> [--runtime <exe>] [--electron] --page <html> --out <dir>
//
// --runtime runs the server and Companion; with --electron it is the app's own Electron binary as Node.
import { execFile, execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, promisify } from "node:util";

const { values } = parseArgs({ options: {
  resources: { type: "string" }, runtime: { type: "string" }, electron: { type: "boolean", default: false },
  page: { type: "string" }, out: { type: "string" },
} });
if (!values.resources || !values.page || !values.out) throw new Error("--resources, --page and --out are required");
const resources = realpathSync(values.resources);
const runtime = values.runtime ?? process.execPath;
const out = values.out;
mkdirSync(out, { recursive: true });

// agent-browser's control socket lives under $HOME and macOS caps a socket path at 103 bytes, so the home is kept as
// short as a real one.
const root = realpathSync(mkdtempSync(process.platform === "darwin" ? "/tmp/fv" : join(tmpdir(), "ftbot-verify-live-")));
const home = root;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
const check = (name, ok, detail = {}) => {
  results.push({ name, ok: Boolean(ok), ...detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name} ${JSON.stringify(detail)}`);
  return Boolean(ok);
};
/** Chrome main processes started by this run's server: their parent chain reaches a process of this copy or this home. */
function ownBrowsers() {
  const table = execFileSync("ps", ["-A", "-o", "pid=,ppid=,command="], { encoding: "utf8" }).split("\n").map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean)
    .map(([, pid, ppid, command]) => ({ pid: Number(pid), ppid: Number(ppid), command }));
  const byPid = new Map(table.map((entry) => [entry.pid, entry]));
  const ours = (entry) => { for (let at = entry, hops = 0; at && hops < 32; at = byPid.get(at.ppid), hops++) if (at !== entry && (at.command.includes(resources) || at.command.includes(root))) return true; return false; };
  return table.filter((entry) => /chrome/i.test(entry.command) && !entry.command.includes("--type=") && ours(entry)).map((entry) => ({
    pid: entry.pid,
    executable: entry.command.split(" --")[0],
    profile: / --user-data-dir=(.*?)(?= --|$)/.exec(entry.command)?.[1] ?? "",
  }));
}
const launchedBrowsers = new Set();
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function poll(read, { timeout = 30_000, interval = 100 } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > end) return value;
    await sleep(interval);
  }
}

async function freePorts(count) {
  const servers = [];
  try {
    for (let i = 0; i < count; i++) {
      const server = createNetServer();
      servers.push(server);
      await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    }
    return servers.map((server) => server.address().port);
  } finally {
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(() => resolve()))));
  }
}

// ---- The fixture pages. The page reports what it saw to this server, so a check never reads its own screenshots.
const seen = [];
const say = `<script>
const say = (what) => fetch("/seen?" + new URLSearchParams({ what }), { keepalive: true });
const rect = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return [id, Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)].join(","); };
</script>`;
const formPage = readFileSync(values.page, "utf8").replace("</html>", `${say}<script>
document.querySelector('#name').id = 'name';
document.querySelector('#greeting').addEventListener('submit', () => setTimeout(() => say('result:' + document.querySelector('#result').textContent)));
document.querySelector('#name').addEventListener('input', (event) => say('input:' + event.target.value));
document.querySelector('#name').addEventListener('click', () => say('click:name'));
window.addEventListener('load', () => say('load:' + rect('name')));
</script>
</html>`);
const scrollPage = `<!doctype html><title>Scroll fixture</title>${say}<body style="margin:0;font:18px sans-serif">
<div style="height:1400px;background:linear-gradient(#fafafa,#ddd)">Top</div>
<button id="low" style="display:block;margin:0 40px;width:240px;height:60px">Below the fold</button>
<div style="height:1400px"></div>
<script>
let last = -1;
addEventListener('scroll', () => { if (scrollY !== last) { last = scrollY; say('scroll:' + scrollY + ':' + rect('low')); } });
document.getElementById('low').addEventListener('click', (event) => say('click:low:' + event.isTrusted));
addEventListener('load', () => say('load:' + rect('low')));
</script>`;
// Changes every animation frame, so the browser has a new frame to send for as long as a view watches.
const animatedPage = `<!doctype html><title>Animated fixture</title><body style="margin:0;background:#111">
<canvas id="c" width="1280" height="720" style="display:block"></canvas>
<script>
const c = document.getElementById('c').getContext('2d');
let n = 0;
(function draw() { n++; c.fillStyle = 'hsl(' + (n * 7 % 360) + ',70%,50%)'; c.fillRect(0, 0, 1280, 720);
  c.fillStyle = '#fff'; c.font = 'bold 160px sans-serif'; c.fillText(String(n), 80, 400); requestAnimationFrame(draw); })();
</script>`;
const pages = createServer((req, res) => {
  const at = new URL(req.url ?? "/", "http://fixture.invalid");
  if (at.pathname === "/seen") { seen.push(at.searchParams.get("what") ?? ""); res.writeHead(204); res.end(); return; }
  const body = at.pathname === "/scroll" ? scrollPage : at.pathname === "/animate" ? animatedPage : formPage;
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(body);
});
await new Promise((resolve) => pages.listen(0, "127.0.0.1", resolve));
const pageBase = `http://127.0.0.1:${pages.address().port}`;

// ---- The packaged server, as the app starts it, in a fresh home.
const [port, webhookPort, companionPort, controlPort] = await freePorts(4);
const runtimeEnv = values.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {};
const fixtureEnv = {
  // A browser engine on the operator's PATH must not make this pass.
  PATH: "/usr/bin:/bin",
  HOME: home,
  ...(process.platform === "darwin" ? {} : { XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"), XDG_DATA_HOME: join(home, ".local", "share") }),
  OMB_DATA_DIR: join(home, ".ftbot"),
  OMB_PORT: String(port),
  OMB_WEBHOOK_PORT: String(webhookPort),
  OMB_RESOURCES_PATH: resources,
};
const logs = { server: join(out, "packaged-server.log"), companion: join(out, "packaged-companion.log") };
const children = [];
function start(name, entry, env) {
  const child = spawn(runtime, [entry], { cwd: root, env: { ...env, ...runtimeEnv }, stdio: ["ignore", "pipe", "pipe"] });
  let text = "";
  const keep = (chunk) => { text += chunk; };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  child.on("exit", () => writeFileSync(logs[name], text));
  children.push({ child, flush: () => writeFileSync(logs[name], text), output: () => text });
  return children.at(-1);
}

const url = `http://127.0.0.1:${port}`;
const api = async (method, path, body) => {
  const response = await fetch(url + path, { method, headers: { "content-type": "application/json", origin: url }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json().catch(() => null) };
};

let failed = false;
try {
  const server = start("server", join(resources, "server", "index.js"), fixtureEnv);
  const health = await poll(async () => {
    if (server.child.exitCode !== null) return { exited: server.child.exitCode };
    try { const res = await fetch(`${url}/api/health`); return res.ok ? await res.json() : null; } catch { return null; }
  }, { timeout: 90_000, interval: 300 });
  if (!check("packaged server answers in a fresh home", health?.app === "ftbot", { port, health })) throw new Error("server did not start");
  const manifest = JSON.parse(readFileSync(join(resources, "browser-engine", "manifest.json"), "utf8"));
  check("browser engine is the app's own bundle", manifest.target === `${process.platform}-${process.arch}`, { target: manifest.target, engine: manifest.engine?.version, chrome: manifest.chrome?.version });

  check("browser feature on, test page's loopback allowed", (await api("PATCH", "/api/config", { features: { browser: true }, browserEngine: { egress: { allow: ["127.0.0.1"] } } })).status === 200);
  const bot = (await api("POST", "/api/bots", { name: "Visitor" })).body?.bot;
  check("a test bot is made", bot?.id, { botId: bot?.id });
  check("the bot uses the browser", (await api("PATCH", `/api/bots/${bot.id}`, { computer: "browser", browserProfile: "guest" })).status === 200);

  // ---- The desktop panel's live view: event stream, every frame acknowledged.
  async function desktopView() {
    const abort = new AbortController();
    const response = await fetch(`${url}/api/bots/${bot.id}/browser/live?selects=1`, { headers: { origin: url, accept: "text/event-stream" }, signal: abort.signal });
    const view = { status: response.status, viewerId: "", frames: 0, ended: false, error: "", retryable: false };
    const post = (body) => api("POST", `/api/bots/${bot.id}/browser/action`, { ...body, viewerId: view.viewerId });
    void (async () => {
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const name = /^event: (.*)$/m.exec(block)?.[1];
          let data = {};
          try { data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "{}"); } catch { continue; }
          if (name === "ready") view.viewerId = data.viewerId;
          if (name === "frame") { view.frames += 1; void post({ type: "ack", seq: data.seq }).catch(() => undefined); }
          if (name === "error") { view.error = String(data.message); view.retryable = data.retryable === true; }
        }
      }
    })().catch(() => undefined).finally(() => { view.ended = true; });
    await poll(() => view.viewerId || view.ended, { timeout: 120_000 });
    return { view, post, close: () => abort.abort() };
  }
  async function openDesktopView() {
    let opened = await desktopView();
    for (let attempt = 1; attempt < 5 && !opened.view.viewerId && opened.view.retryable; attempt++) {
      opened.close();
      opened = await desktopView();
    }
    await poll(() => opened.view.frames > 0, { timeout: 60_000 });
    return opened;
  }
  const mouse = (kind, at) => ({ type: "input_mouse", eventType: kind === "down" ? "mousePressed" : kind === "up" ? "mouseReleased" : "mouseMoved",
    x: at.x, y: at.y, button: kind === "move" ? "none" : "left", clickCount: kind === "move" ? 0 : 1, modifiers: 0 });
  const wheel = (at, deltaY) => ({ type: "input_mouse", eventType: "mouseWheel", x: at.x, y: at.y, button: "none", deltaX: 0, deltaY, modifiers: 0 });
  const key = (action, k, code, keyCode, text) => ({ type: "input_keyboard", eventType: action === "up" ? "keyUp" : "keyDown", key: k, code, windowsVirtualKeyCode: keyCode, modifiers: 0, ...(text === undefined ? {} : { text }) });
  const letter = (ch) => [key("down", ch, `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0), ch), key("up", ch, `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0))];
  const special = (k, keyCode, text) => [key("down", k, k, keyCode, text), key("up", k, k, keyCode)];
  const allOk = (answers) => answers.every((answer) => answer.status === 200 && answer.body?.ok === true);
  const send = async (post, bodies) => { const answers = []; for (const body of bodies) answers.push(await post(body)); return answers; };
  const click = (post, at) => send(post, ["move", "down", "up"].map((kind) => mouse(kind, at)));
  const point = (report) => { const [, x, y] = report.split(","); return { x: Number(x), y: Number(y) }; };

  let first = await openDesktopView();
  check("desktop live view opens and streams frames", first.view.viewerId && first.view.frames > 0, { frames: first.view.frames, error: first.view.error });
  check("take control", (await first.post({ type: "take" })).body?.ok === true);
  const browsers = ownBrowsers();
  const chosen = /^browser: (.*)$/m.exec(server.output())?.[1] ?? "";
  const realProfile = join(homedir(), "Library", "Application Support", "Google", "Chrome");
  check("the page runs in the browser the server chose, on a throwaway profile", browsers.length > 0 && browsers.every((entry) =>
    (entry.executable.startsWith(join(resources, "browser-engine")) || (/\(installed\)$/.test(chosen) && /Google Chrome\.app\/Contents\/MacOS\/Google Chrome$/.test(entry.executable)) || entry.executable.startsWith(root))
    && entry.profile && !entry.profile.startsWith(realProfile) && (entry.profile.startsWith(root) || /agent-browser-chrome-/.test(entry.profile))),
  { chosen, browsers: browsers.map(({ pid, executable, profile }) => ({ pid, executable, profile })) });
  for (const { pid } of browsers) launchedBrowsers.add(pid);

  seen.length = 0;
  check("navigate to the scroll page", allOk([await first.post({ type: "navigate", url: `${pageBase}/scroll` })]));
  const loadedLow = await poll(() => seen.find((entry) => entry.startsWith("load:low")), { timeout: 30_000 });
  if (!loadedLow) throw new Error("the scroll page never loaded");
  const below = point(loadedLow.slice(5));
  check("scroll page loads with its button below the fold", below.y > 720, { button: below });
  check("wheel scroll is accepted", allOk(await send(first.post, [mouse("move", { x: 400, y: 300 }), wheel({ x: 400, y: 300 }, 1200)])));
  const scrolled = await poll(() => seen.filter((entry) => entry.startsWith("scroll:")).at(-1), { timeout: 15_000 });
  const scrolledTo = scrolled ? point(scrolled.split(":")[2]) : null;
  check("the page scrolled", scrolled && Number(scrolled.split(":")[1]) > 0, { scroll: scrolled });
  if (scrolledTo) {
    await poll(async () => { const now = seen.filter((entry) => entry.startsWith("scroll:")).at(-1); await sleep(300); return now === seen.filter((entry) => entry.startsWith("scroll:")).at(-1); }, { timeout: 5_000 });
    const target = point(seen.filter((entry) => entry.startsWith("scroll:")).at(-1).split(":")[2]);
    check("click lands on the scrolled-to button", allOk(await click(first.post, target)) && await poll(() => seen.includes("click:low:true"), { timeout: 15_000 }), { at: target });
  }

  seen.length = 0;
  check("navigate to the test page", allOk([await first.post({ type: "navigate", url: `${pageBase}/` })]));
  const loaded = await poll(() => seen.find((entry) => entry.startsWith("load:name")), { timeout: 30_000 });
  if (!loaded) throw new Error("the test page never loaded");
  const nameAt = point(loaded.slice(5));
  check("click the name field", allOk(await click(first.post, nameAt)) && await poll(() => seen.includes("click:name"), { timeout: 15_000 }), { at: nameAt });
  const typed = [...[..."AdaX"].flatMap(letter), ...special("Backspace", 8), ...special("Enter", 13, "\r")];
  check("type AdaX, Backspace, Enter", allOk(await send(first.post, typed)));
  await poll(() => seen.some((entry) => entry.startsWith("result:")), { timeout: 15_000 });
  await sleep(1_500);
  const greetings = seen.filter((entry) => entry === "result:Hello, Ada");
  check("the page says Hello, Ada exactly once", greetings.length === 1 && seen.filter((entry) => entry.startsWith("result:")).length === 1,
    { inputs: seen.filter((entry) => entry.startsWith("input:")), results: seen.filter((entry) => entry.startsWith("result:")) });

  // ---- Reconnect: a new view picks the same page up, frames flow, and editing and Enter still work. Nothing replays.
  first.close();
  await sleep(1_000);
  const second = await openDesktopView();
  const before = second.view.frames;
  await sleep(3_000);
  check("after reconnecting the stream resumes", second.view.viewerId && second.view.frames > 0, { framesAtOpen: before, framesAfter3s: second.view.frames });
  check("take control again", (await second.post({ type: "take" })).body?.ok === true);
  seen.length = 0;
  check("click into the field after reconnecting", allOk(await click(second.post, nameAt)) && await poll(() => seen.includes("click:name"), { timeout: 15_000 }));
  check("type and press Enter after reconnecting", allOk(await send(second.post, [...special("End", 35), ...letter("x"), ...special("Backspace", 8), ...letter("s"), ...special("Enter", 13, "\r")])));
  await poll(() => seen.some((entry) => entry.startsWith("result:")), { timeout: 15_000 });
  await sleep(1_500);
  check("the edit after reconnecting lands once and nothing earlier replays", seen.filter((entry) => entry.startsWith("result:")).join("|") === "result:Hello, Adas",
    { results: seen.filter((entry) => entry.startsWith("result:")) });

  // The animated page keeps frames coming for the phone's views.
  check("navigate to the animated page", allOk([await second.post({ type: "navigate", url: `${pageBase}/animate` })]));
  await sleep(2_000);
  check("hand the browser back", allOk([await second.post({ type: "release" })]));
  second.close();

  // ---- The bundled Companion, in front of the packaged server, with one paired test device.
  const controlToken = randomBytes(32).toString("base64url");
  const companion = start("companion", join(resources, "companion", "index.js"), {
    PATH: "/usr/bin:/bin", HOME: home,
    OMB_PORT: String(port), OMB_WEBHOOK_PORT: String(webhookPort),
    OMB_COMPANION_PORT: String(companionPort), OMB_CONTROL_PORT: String(controlPort), OMB_CONTROL_TOKEN: controlToken,
    OMB_COMPANION_DIR: join(home, "companion"), OMB_COMPANION_NAME: "Verification Mac",
    // The device port opens only with a route on; the test device reaches it over loopback. No Bonjour, no relay.
    OMB_COMPANION_BONJOUR: "0", OMB_COMPANION_ROUTES: "wifi",
  });
  const control = async (method, path) => (await fetch(`http://127.0.0.1:${controlPort}${path}`, { method, headers: { "x-ftbot-control-token": controlToken } })).json();
  const state = await poll(async () => companion.child.exitCode === null && await control("GET", "/state").catch(() => null), { timeout: 30_000, interval: 300 });
  if (!check("bundled Companion starts", state?.port === companionPort && state?.pid === companion.child.pid, { companionPort, pid: state?.pid, directRoutes: state?.directRoutes })) throw new Error("companion did not start");
  const pairing = await control("POST", "/pairing");
  const paired = await fetch(`http://127.0.0.1:${companionPort}/api/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ credential: pairing.token, deviceName: "Verification phone" }) });
  const device = await paired.json().catch(() => null);
  if (!check("a test device pairs with the Companion", paired.status === 201 && device?.token, { status: paired.status })) throw new Error("pairing failed");
  check("the test device may use the browser", (await control("POST", `/devices/${device.device.id}/browser-control`)).devices?.some((entry) => entry.id === device.device.id));
  const phone = (path, init = {}) => fetch(`http://127.0.0.1:${companionPort}${path}`, { ...init, headers: { authorization: `Bearer ${device.token}`, ...(init.headers ?? {}) } });

  function jpegInfo(bytes) {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null;
    for (let at = 2; at + 9 < bytes.length;) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1];
      const length = bytes.readUInt16BE(at + 2);
      if (marker >= 0xc0 && marker <= 0xc3) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
      at += 2 + length;
    }
    return null;
  }

  // Binary records, as the phone asks for them.
  const binaryAbort = new AbortController();
  const binary = await phone(`/api/bots/${bot.id}/browser/live?frames=binary&window=4&fps=30`, { signal: binaryAbort.signal });
  const stream = { ready: null, frames: [], events: [], bad: 0, acking: false, ended: false };
  const ack = (seq) => phone(`/api/bots/${bot.id}/browser/action`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "ack", seq, viewerId: stream.ready?.viewerId }) });
  const unacked = [];
  void (async () => {
    let pending = Buffer.alloc(0);
    for await (const chunk of binary.body) {
      pending = Buffer.concat([pending, Buffer.from(chunk)]);
      while (pending.length >= 5) {
        const kind = pending.readUInt8(0);
        const length = pending.readUInt32BE(1);
        if (pending.length < 5 + length) break;
        const payload = pending.subarray(5, 5 + length);
        pending = pending.subarray(5 + length);
        if (kind === 1) {
          const event = JSON.parse(payload.toString("utf8"));
          stream.events.push(event.type);
          if (event.type === "ready") stream.ready = event;
        } else if (kind === 2) {
          const headerEnd = 2 + payload.readUInt16BE(0);
          const header = JSON.parse(payload.subarray(2, headerEnd).toString("utf8"));
          const jpeg = Buffer.from(payload.subarray(headerEnd));
          const info = jpegInfo(jpeg);
          if (!info) stream.bad += 1;
          stream.frames.push({ at: Date.now(), seq: header.seq, bytes: jpeg.length, ...info, jpeg: stream.frames.length < 3 ? jpeg : undefined });
          if (stream.acking) void ack(header.seq).catch(() => undefined); else unacked.push(header.seq);
        } else stream.bad += 1;
      }
    }
  })().catch(() => undefined).finally(() => { stream.ended = true; });

  check("binary view is negotiated through the Companion", binary.status === 200 && (binary.headers.get("content-type") ?? "").startsWith("application/vnd.ftbot.browser-live"),
    { status: binary.status, contentType: binary.headers.get("content-type") });
  await poll(() => stream.ready || stream.ended, { timeout: 120_000 });
  check("its ready event names binary frames, window 4, 30 fps", stream.ready?.frames === "binary" && stream.ready?.window === 4 && stream.ready?.fps === 30,
    { ready: stream.ready && { frames: stream.ready.frames, window: stream.ready.window, fps: stream.ready.fps } });
  await poll(() => stream.frames.length >= 4, { timeout: 60_000 });
  await sleep(3_000);
  const withoutAcks = stream.frames.length;
  check("without acknowledgements it stops at the window of 4 frames", withoutAcks === 4, { frames: withoutAcks });
  stream.acking = true;
  const ackStart = Date.now();
  const ackFrom = stream.frames.length;
  for (const seq of unacked.splice(0)) void ack(seq).catch(() => undefined);
  await sleep(10_000);
  const delivered = stream.frames.length - ackFrom;
  const seconds = (Date.now() - ackStart) / 1000;
  check("with acknowledgements frames keep coming beyond 4", delivered > 4,
    { framesIn10s: delivered, fixtureFps: Number((delivered / seconds).toFixed(1)), note: "headless fixture over loopback, not an iPhone measurement" });
  check("every binary frame is a whole JPEG", stream.frames.length > 0 && stream.bad === 0 && stream.frames.every((frame) => frame.width > 0 && frame.height > 0),
    { frames: stream.frames.length, malformed: stream.bad, size: stream.frames[0] && `${stream.frames[0].width}x${stream.frames[0].height}` });
  stream.frames.filter((frame) => frame.jpeg).forEach((frame, index) => writeFileSync(join(out, `binary-frame-${index}.jpg`), frame.jpeg));
  if (process.platform === "darwin") {
    const decoded = stream.frames.filter((frame) => frame.jpeg).map((_, index) => {
      try { return /pixelWidth: \d+/.test(execFileSync("/usr/bin/sips", ["-g", "pixelWidth", join(out, `binary-frame-${index}.jpg`)], { encoding: "utf8" })); } catch { return false; }
    });
    check("macOS decodes the saved binary frames (sips)", decoded.length > 0 && decoded.every(Boolean), { decoded });
  }
  binaryAbort.abort();
  await sleep(1_000);

  // The event stream, for a viewer that does not ask for binary frames.
  const legacyAbort = new AbortController();
  const legacy = await phone(`/api/bots/${bot.id}/browser/live`, { headers: { accept: "text/event-stream" }, signal: legacyAbort.signal });
  const old = { ready: null, frames: 0, bad: 0, ended: false };
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of legacy.body) {
      buffer += decoder.decode(chunk, { stream: true });
      for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const name = /^event: (.*)$/m.exec(block)?.[1];
        let data = {};
        try { data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "{}"); } catch { old.bad += 1; continue; }
        if (name === "ready") old.ready = data;
        if (name === "frame") {
          old.frames += 1;
          if (!jpegInfo(Buffer.from(String(data.data ?? ""), "base64"))) old.bad += 1;
          void phone(`/api/bots/${bot.id}/browser/action`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "ack", seq: data.seq, viewerId: old.ready?.viewerId }) }).catch(() => undefined);
        }
      }
    }
  })().catch(() => undefined).finally(() => { old.ended = true; });
  check("event-stream view still works through the Companion", legacy.status === 200 && (legacy.headers.get("content-type") ?? "").startsWith("text/event-stream"),
    { status: legacy.status, contentType: legacy.headers.get("content-type") });
  await poll(() => old.ready || old.ended, { timeout: 120_000 });
  await sleep(8_000);
  check("its ready event does not offer binary frames", old.ready && old.ready.frames === undefined, { readyKeys: old.ready && Object.keys(old.ready) });
  check("its base64 frames are JPEGs and keep coming", old.frames > 4 && old.bad === 0, { frames: old.frames, malformed: old.bad });
  legacyAbort.abort();
} catch (error) {
  failed = true;
  check("no unexpected error", false, { error: String(error?.stack ?? error) });
} finally {
  // The engine's daemon and Chrome live under this home: close --all is scoped to it.
  const engine = (() => { try { const manifest = JSON.parse(readFileSync(join(resources, "browser-engine", "manifest.json"), "utf8")); return join(resources, "browser-engine", manifest.engine.executable); } catch { return null; } })();
  if (engine && existsSync(engine)) await promisify(execFile)(engine, ["close", "--all"], { env: { HOME: home, PATH: "/usr/bin:/bin" }, timeout: 15_000 }).catch(() => undefined);
  for (const { child, flush } of children.reverse()) {
    flush();
    if (child.exitCode === null) { child.kill("SIGTERM"); await poll(() => child.exitCode !== null, { timeout: 10_000 }); }
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  // Anything still carrying this run's own directory is ours.
  try { execFileSync("/usr/bin/pkill", ["-f", root]); } catch {}
  // Chrome's throwaway profile can sit outside this home, so its processes are also stopped by the pids seen above.
  for (const pid of launchedBrowsers) if (alive(pid)) { try { process.kill(pid, "SIGTERM"); } catch {} }
  await poll(() => [...launchedBrowsers].every((pid) => !alive(pid)), { timeout: 10_000 }).catch(() => undefined);
  for (const pid of launchedBrowsers) if (alive(pid)) { try { process.kill(pid, "SIGKILL"); } catch {} }
  if (launchedBrowsers.size) check("the run's own browser processes are gone afterwards", [...launchedBrowsers].every((pid) => !alive(pid)), { pids: [...launchedBrowsers] });
  await new Promise((resolve) => pages.close(resolve));
  writeFileSync(join(out, "packaged-live.json"), JSON.stringify({ runtime, electron: values.electron, resources, results }, null, 2));
  try { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
}
const failures = results.filter((result) => !result.ok);
console.log(`\n${results.length - failures.length}/${results.length} packaged live checks passed`);
process.exit(failed || failures.length ? 1 : 0);
