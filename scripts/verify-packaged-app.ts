// The packaged FTbot.app as a person uses it, in throwaway profiles on a Mac with no FTbot of its own: the real window
// (driven over the DevTools protocol), its real server and phone sidecar, a real relay on 127.0.0.1 and the reference
// phone. First a fresh profile, then one written by an earlier release and opened by this build.
//
//   node --experimental-strip-types scripts/verify-packaged-app.ts --app FTbot.app --earlier v0.1.182/FTbot.app --shots dir
//
// It refuses to start where an FTbot already answers, since the app's phone ports are fixed. Nothing it prints or
// photographs holds a key, a token or a pairing code.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { admission, credentialHash, fromB64u, keyId, psk } from "../companion/src/e2e/credentials.ts";
import { TRANSPORT_DIRECT, TRANSPORT_RELAY } from "../companion/src/e2e/noise.ts";
import { dial } from "../companion/src/e2e/phone.ts";
import type { E2ESession } from "../companion/src/e2e/session.ts";
import { freePort, http, json, spawnRelay, type RelayProcess } from "../companion/test/e2e/rig.ts";
import { build } from "esbuild";
import { WELCOME_VERSION } from "../electron/onboarding-record.mjs";

// The renderer's own lists; its modules import each other as Vite resolves them, which plain Node does not.
const { outputFiles } = await build({
  stdin: { contents: `export { BOT_ROLES } from "@/lib/bot-roles"; export { SPOTLIGHTS } from "@/lib/first-conversation"; export { TOUR_STEPS } from "@/lib/guided-tour"; export { NOTICES } from "@/lib/notices";`, resolveDir: fileURLToPath(new URL("..", import.meta.url)) },
  alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) }, bundle: true, write: false, format: "esm", platform: "node", jsx: "automatic",
  packages: "external", loader: { ".png": "dataurl", ".svg": "dataurl", ".webp": "dataurl", ".mp4": "empty", ".css": "empty" }, define: { "import.meta.env": "{}" },
});
const lists = join(fileURLToPath(new URL("..", import.meta.url)), "node_modules", `.packaged-smoke-${process.pid}.mjs`);
writeFileSync(lists, outputFiles[0]!.text);
const { BOT_ROLES, SPOTLIGHTS, TOUR_STEPS, NOTICES } = await import(lists) as {
  BOT_ROLES: Array<{ id: string; name: string; title: string; soul: string }>; SPOTLIGHTS: string[]; TOUR_STEPS: Array<{ id: string }>; NOTICES: string[];
};
rmSync(lists);

const flag = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  if (at < 0 || !process.argv[at + 1]) throw new Error(`missing --${name}`);
  return resolve(process.argv[at + 1]!);
};
const [candidate, earlier, shots] = [flag("app"), flag("earlier"), flag("shots")];
mkdirSync(shots, { recursive: true });
const ENGINE = fileURLToPath(new URL("../server/testing/fake-claude-cli.ts", import.meta.url));
const REPLY = "Round trip complete.";
const SERVER_PORTS = [8799, 18799, 28799];
const DIRECT = "ws://127.0.0.1:8810/v1/e2e";

// A Linux package runs the same steps, to try them where runners are plentiful; the Mac's are what counts.
const MAC = process.platform === "darwin";
const executable = (bundle: string) => join(bundle, MAC ? "Contents/MacOS/FTbot" : "ftbot");

let failures = 0;
const check = (ok: unknown, line: string) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${line}`);
  if (!ok) failures += 1;
};
async function eventually<T>(what: string, look: () => Promise<T | null | undefined | false>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const found = await look().catch(() => null);
    if (found) return found;
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
    await delay(200);
  }
}
const taken = (port: number) => new Promise<boolean>((done) => {
  const socket = createConnection({ host: "127.0.0.1", port }, () => { socket.destroy(); done(true); });
  socket.once("error", () => done(false));
});

interface Bot { id: string; name: string; title?: string; soul?: string; approvalMode?: string; threadId: string }
interface Descriptor { k: string; h?: string }
/** What a phone keeps from pairing: its own credential, and where the computer is. */
interface Phone { token: string; descriptor: Descriptor }

class App {
  process!: ChildProcess;
  socket!: WebSocket;
  port = 0;
  #next = 0;
  #waiting = new Map<number, { done: (value: any) => void; fail: (error: Error) => void }>();
  readonly bundle: string;
  readonly home: string;
  readonly relayPort: number;
  constructor(bundle: string, home: string, relayPort: number) { this.bundle = bundle; this.home = home; this.relayPort = relayPort; }
  get dataDir() { return join(this.home, ".ftbot"); }

  async open() {
    for (const port of [...SERVER_PORTS, 8810, 8811]) if (await taken(port)) throw new Error(`port ${port} is taken: an FTbot runs here`);
    const debug = await freePort();
    this.process = spawn(executable(this.bundle), [`--user-data-dir=${join(this.home, "user-data")}`, MAC ? "--use-mock-keychain" : "--password-store=basic", `--remote-debugging-port=${debug}`], {
      env: {
        PATH: `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: this.home, OMB_DATA_DIR: this.dataDir, TMPDIR: process.env.TMPDIR ?? tmpdir(), LANG: "en_US.UTF-8",
        OMB_EXTRA_PATH: dirname(process.execPath), OMB_COMPANION_RELAY_URL: `ws://127.0.0.1:${this.relayPort}`,
        OMB_DISABLE_ANNOUNCEMENTS: "1", OMB_DISABLE_MODEL_MANIFEST_FETCH: "1", OMB_BUG_REPORT_URL: "http://127.0.0.1:9/",
        ...(MAC ? {} : { DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY }),
      },
      stdio: "ignore",
    });
    this.port = await eventually("the packaged server answers", async () => {
      if (this.process.exitCode !== null) throw new Error("FTbot quit as it opened");
      for (const port of SERVER_PORTS) {
        const body = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.text(), () => "");
        if (body.includes('"app":"ftbot"')) return port;
      }
      return null;
    }, 120_000);
    const target = await eventually("the window's page", async () => {
      const targets = await (await fetch(`http://127.0.0.1:${debug}/json/list`)).json() as Array<{ type: string; url: string; webSocketDebuggerUrl: string }>;
      return targets.find((one) => one.type === "page" && new URL(one.url).origin === `http://127.0.0.1:${this.port}` && new URL(one.url).pathname === "/");
    }, 60_000);
    this.socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((done, fail) => { this.socket.onopen = done; this.socket.onerror = () => fail(new Error("no DevTools connection")); });
    this.socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      const call = this.#waiting.get(message.id);
      if (!call) return;
      this.#waiting.delete(message.id);
      if (message.error) call.fail(new Error(message.error.message)); else call.done(message.result);
    };
    this.socket.onclose = () => { for (const call of this.#waiting.values()) call.fail(new Error("the window closed")); this.#waiting.clear(); };
    await this.send("Page.enable");
    // The target has its address before its page: until the app has drawn, a relative fetch has nothing to be relative to.
    await eventually("the window has drawn", () => this.eval<boolean>(`location.origin === "http://127.0.0.1:${this.port}" && document.readyState === "complete" && document.querySelector("#root")?.childElementCount > 0`), 60_000);
    // Offers and one-time notices would sit over what is clicked.
    await this.send("Page.addScriptToEvaluateOnNewDocument", { source: `try { for (const notice of ${JSON.stringify(NOTICES)}) localStorage.setItem(notice, "1"); } catch {}` });
  }
  send(method: string, params: object = {}): Promise<any> {
    return new Promise((done, fail) => {
      const id = ++this.#next;
      this.#waiting.set(id, { done, fail });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval<T = any>(expression: string): Promise<T> {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value as T;
  }
  api = <T = any>(path: string, method = "GET", body?: unknown) => this.eval<T>(`fetch(${JSON.stringify(path)}, { method: ${JSON.stringify(method)}${body === undefined ? "" : `, headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))}`} }).then((r) => r.json())`);
  bridge = <T = any>(call: string) => this.eval<T>(`window.ogb.companion.${call}`);
  bots = async () => (await this.api<{ bots: Bot[] }>("/api/bots")).bots;
  async shot(name: string) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(shots, `${name}.png`), Buffer.from(data, "base64"));
  }
  /** Where the visible element `find` (an expression) is, once nothing covers it and it is enabled. */
  at = (what: string, find: string, ms = 15_000) => eventually(what, () => this.eval<{ x: number; y: number } | null>(`(() => {
    const el = ${find}; if (!el || el.disabled) return null;
    el.scrollIntoView({ block: "nearest" });
    const box = el.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2;
    const top = document.elementFromPoint(x, y);
    return box.width && top && (el.contains(top) || top.contains(el)) ? { x, y } : null;
  })()`), ms);
  async click(what: string, find: string, times = 1) {
    const { x, y } = await this.at(what, find);
    for (let clickCount = 1; clickCount <= times; clickCount++) {
      for (const type of ["mousePressed", "mouseReleased"]) await this.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount });
    }
  }
  async enter(presses = 1) {
    for (let press = 0; press < presses; press++) await this.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13, autoRepeat: press > 0 });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  }
  async quit() {
    this.socket?.close();
    const gone = new Promise<void>((done) => (this.process.exitCode !== null ? done() : this.process.once("exit", () => done())));
    this.process.kill("SIGTERM");
    await Promise.race([gone, delay(15_000)]);
    try { execFileSync("pkill", ["-9", "-f", this.bundle + (MAC ? "/Contents" : "/")]); } catch { /* none left */ }
    await eventually("its ports are free again", async () => !(await Promise.all([this.port, 8810, 8811].map(taken))).some(Boolean), 30_000);
  }
}

/** How often the reply is in the window: every reply is the same text. */
const replies = (app: App) => app.eval<number>(`document.body.innerText.split(${JSON.stringify(REPLY)}).length - 1`);
const inDialog = (text: string) => `[...document.querySelectorAll("[role=dialog] button")].find((b) => b.textContent.trim() === ${JSON.stringify(text)})`;
const dialogs = (app: App) => app.eval<number>(`document.querySelectorAll("[role=dialog]").length`);

function writeProfile(home: string) {
  mkdirSync(join(home, ".ftbot"), { recursive: true });
  writeFileSync(join(home, ".ftbot", "config.json"), JSON.stringify({
    features: { smartSetupChoices: false },
    instances: { claude: { driver: "claudeAgent", displayName: "Test engine", config: { cli: ENGINE }, environment: { FAKE_CLAUDE_MODE: "happy", FAKE_CLAUDE_REPLIES: JSON.stringify(Array(50).fill(REPLY)) } } },
  }));
}
/** Past the welcome and the tours, by the record they leave. */
async function pastWelcome(app: App) {
  await app.api("/api/config", "PATCH", { onboarding: { completedAt: new Date().toISOString(), version: WELCOME_VERSION, hintsSeen: [...TOUR_STEPS.map((step) => step.id), ...SPOTLIGHTS] } });
  await app.send("Page.reload");
  await app.at("the sidebar", `document.querySelector('[aria-label="New or share"]')`, 60_000);
}

async function chat(app: App, text: string, label: string) {
  const before = await replies(app);
  await app.click("the composer", `document.querySelector('textarea[aria-label^="Message "]')`);
  await app.send("Input.insertText", { text });
  await app.enter();
  await eventually("the reply in the window", async () => (await app.eval<boolean>(`document.body.innerText.includes(${JSON.stringify(text)})`)) && (await replies(app)) > before, 60_000);
  check(true, `${label}: a message typed in the window got its reply in the window`);
}

async function openForm(app: App) {
  await app.click("New or share", `document.querySelector('[aria-label="New or share"]')`);
  await app.click("New bot", `[...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent.trim().startsWith("New bot"))`);
  await app.at("Create bot", inDialog("Create bot"));
}

async function newBot(app: App) {
  const saved = () => readFileSync(join(app.dataDir, "bots.json"), "utf8");
  await delay(1_500);
  const [before, file] = [await app.bots(), saved()];
  await app.eval(`(() => { const real = window.fetch.bind(window); window.__writes = [];
    window.fetch = (input, init) => { const method = init?.method ?? "GET"; const path = String(input?.url ?? input); if (method !== "GET" && path.includes("/api/bots")) window.__writes.push(method + " " + path); return real(input, init); }; })()`);
  await openForm(app);
  await delay(500);
  check((await app.eval<string[]>("window.__writes")).length === 0 && (await app.bots()).length === before.length, "New bot: the form is open and nothing has been written");
  await app.shot("new-bot-form");
  await app.click("Cancel", inDialog("Cancel"));
  await eventually("the form is gone", async () => (await dialogs(app)) === 0);
  await delay(1_000);
  check((await app.eval<string[]>("window.__writes")).length === 0 && (await app.bots()).length === before.length && saved() === file, "New bot: Cancel made nothing, and bots.json is byte for byte the same");

  const role = BOT_ROLES[0]!;
  for (const [how, submit] of [
    ["a double click", () => app.click("Create bot", inDialog("Create bot"), 2)],
    ["Enter held down", async () => { await app.eval(`${inDialog("Create bot")}.focus()`); await app.enter(8); }],
  ] as const) {
    const known = new Set((await app.bots()).map((bot) => bot.id));
    await openForm(app);
    await app.eval(`(() => { const select = [...document.querySelectorAll("[role=dialog] select")].find((s) => [...s.options].some((o) => o.value === ${JSON.stringify(role.id)}));
      select.value = ${JSON.stringify(role.id)}; select.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await app.click("Permissions", inDialog("Permissions"));
    await app.click("the approval level", `document.querySelector("[role=dialog] [aria-haspopup=menu]")`);
    await app.at("the levels", `document.querySelector("[role=dialog] [role=menuitemradio]")`);
    const asked = await app.eval<string>(`[...document.querySelectorAll("[role=dialog] [role=menuitemradio]")].find((o) => o.getAttribute("aria-checked") === "false" && /full access/i.test(o.innerText))?.innerText.split("\\n")[0] ?? ""`);
    await app.click("Full access", `[...document.querySelectorAll("[role=dialog] [role=menuitemradio]")].find((o) => /full access/i.test(o.innerText))`);
    await delay(500);
    await submit();
    await eventually("a bot is made", async () => (await app.bots()).some((bot) => !known.has(bot.id)));
    await delay(3_000);
    const made = (await app.bots()).filter((bot) => !known.has(bot.id));
    const open = await dialogs(app);
    check(made.length === 1 && open === 0, `New bot: ${how} made exactly one bot and closed the form (made ${made.length}, forms open ${open})`);
    check(made[0]?.title === role.title && made[0]?.soul === role.soul && made[0]?.approvalMode === "full", `New bot: it has the chosen role (${role.title}) and permission (${asked || "?"} -> ${made[0]?.approvalMode})`);
  }
  await app.shot("new-bot-made");
}

type Session = E2ESession<never>;
async function phoneDial(app: App, { token, descriptor }: Phone, route: "relay" | "direct"): Promise<Session> {
  const k = fromB64u(descriptor.k)!;
  const common = { remoteStatic: k, psk: psk(credentialHash(token), keyId(k)), app: "smoke/1" };
  if (route === "direct") return dial({ ...common, url: DIRECT, transportByte: TRANSPORT_DIRECT });
  const hostId = fromB64u(descriptor.h!)!;
  return dial({ ...common, url: `ws://127.0.0.1:${app.relayPort}/v1/phone`, transportByte: TRANSPORT_RELAY, relay: { hostId, adm: admission(credentialHash(token), hostId) } });
}
const reach = (app: App, phone: Phone, route: "relay" | "direct") => eventually(`the phone gets in over ${route}`, () => phoneDial(app, phone, route), 30_000);
const healthy = async (session: Session, token: string) => (await http(session, "GET", "/api/health", { token })).status === 200;
const relayUp = (app: App) => eventually("the app is connected to the relay", async () => (await app.bridge("state()")).e2e?.relay === "connected", 45_000);
const relayKey = (serverSetting: string) => Buffer.from((JSON.parse(serverSetting.slice("RELAY_TOKEN_KEYS='".length, -1)) as { k1: string }).k1, "base64url");

async function pair(app: App, route: "relay" | "direct"): Promise<Phone> {
  const token = (await app.bridge<{ pairing: { token: string } }>("pairing(true)")).pairing.token;
  const descriptor = await eventually("the pairing code says where the computer is on the relay", async () => {
    const found = (await app.bridge<{ e2e: { descriptor: Descriptor } }>("state()")).e2e.descriptor;
    return found?.h ? found : null;
  });
  const session = await reach(app, { token, descriptor }, route);
  const paired = await http(session, "POST", "/api/pair", { body: JSON.stringify({ credential: token, deviceName: "Smoke phone" }), headers: { "content-type": "application/json" } });
  session.shutdown();
  check(paired.status === 201, `pairing: the reference phone paired over ${route === "relay" ? "the relay" : "the direct connection"} (${paired.status})`);
  return { token: (json(paired) as { token: string }).token, descriptor };
}

async function phoneChat(app: App, phone: Phone, route: "relay" | "direct", text: string) {
  const session = await reach(app, phone, route);
  const list = json(await http(session, "GET", "/api/bots", { token: phone.token })) as unknown as { bots: Bot[] };
  const bot = list.bots[0]!;
  const sent = await http(session, "POST", `/api/bots/${bot.id}/messages`, { token: phone.token, body: JSON.stringify({ text }), headers: { "content-type": "application/json" } });
  const answered = await eventually("the phone sees the reply", async () => {
    const { messages } = json(await http(session, "GET", `/api/threads/${bot.threadId}/messages`, { token: phone.token })) as unknown as { messages: Array<{ text?: string }> };
    const asked = messages.findLastIndex((message) => message.text === text);
    return asked >= 0 && messages.slice(asked + 1).some((message) => message.text?.includes(REPLY));
  }, 60_000).catch(() => false);
  session.shutdown();
  check(sent.status < 300 && answered, `chat: the phone sent a message over ${route} and read the reply (${sent.status})`);
}

/** Turn off, restart, put back: what Settings does, with a phone connected throughout. */
async function turnOff(app: App, phone: Phone, hosts: string[]) {
  const [relayed, direct] = [await reach(app, phone, "relay"), await reach(app, phone, "direct")];
  const started = Date.now();
  await app.bridge("relayOff()");
  const closed = await Promise.race([relayed.closed.then(() => true), delay(5_000).then(() => false)]);
  check(closed, `Turn off: the open relay session closed (${Date.now() - started} ms)`);
  check(await healthy(direct, phone.token), "Turn off: the direct session stayed open and still answers");
  const refused = async () => phoneDial(app, phone, "relay").then((session) => (session.shutdown(), "accepted"), (error: Error & { code?: number }) => String(error.code ?? error));
  const now = await refused();
  check(now === "4404", `Turn off: a new relay session is refused (${now})`);
  direct.shutdown();
  await app.quit();
  await app.open();
  await eventually("the phone link is back", async () => (await app.bridge("state()")).e2e?.enabled);
  await delay(3_000);
  const settings = await app.bridge<{ mode: string; hosts: string[]; previous: string[] }>("relaySettings()");
  check(settings.mode === "off" && settings.previous.join() === hosts.join(), `Turn off: still off after a restart, with ${hosts.join(", ")} to put back`);
  const later = await refused();
  check(later === "4404", `Turn off: after the restart a relay session is still refused (${later})`);
  const again = await reach(app, phone, "direct");
  check(await healthy(again, phone.token), "Turn off: after the restart the same pairing still works directly");
  again.shutdown();
  const restored = await app.bridge<{ mode: string; hosts: string[] }>(`saveRelay(${JSON.stringify(settings.previous)})`);
  await relayUp(app);
  const back = await reach(app, phone, "relay");
  check(restored.hosts.join() === hosts.join() && (await healthy(back, phone.token)), "Restore: the same addresses are back and the same pairing works through the relay");
  back.shutdown();
}

async function fresh(work: string) {
  console.log("\n== A fresh profile");
  const home = join(work, "fresh");
  const relayPort = await freePort();
  writeProfile(home);
  const app = new App(candidate, home, relayPort);
  let relay: RelayProcess | undefined;
  try {
    await app.open();
    check(true, `the packaged app opened on port ${app.port}`);
    await delay(4_000);
    await app.shot("fresh-first-open");
    check(!existsSync(join(app.dataDir, "own-relay.json")), "a new profile has no relay set up");
    await pastWelcome(app);
    await newBot(app).catch(async (error: Error) => { check(false, `New bot: stopped early: ${error.message}`); await app.shot("new-bot-failure"); await app.send("Page.reload"); await delay(4_000); });
    await chat(app, "Hello from the packaged window", "chat");
    await app.shot("chat-reply");

    const hosts = ["relay-a.example.test", "relay-b.example.test"];
    const first = await app.bridge<{ mode: string; hosts: string[]; serverSetting: string }>("relaySettings()");
    check(first.mode === "unset" && first.hosts.length === 0, "relay settings: not set up, with no default address");
    const privateKey = JSON.parse(readFileSync(join(app.dataDir, "own-relay-key.json"), "utf8")).privateKey as string;
    check(!JSON.stringify(first).includes(privateKey), "relay settings: what the window gets holds no private key");
    relay = await spawnRelay(relayKey(first.serverSetting), relayPort);
    await app.bridge(`start(["wifi", "relay"])`);
    check((await app.bridge(`checkRelay(["relay.example.test:443"])`)).invalid === "hostname", "diagnostics: an address with a port is refused");
    const missing = await app.bridge(`checkRelay(["relay.invalid"])`);
    check(missing.hosts[0].reach.ok === false && missing.hosts[0].relay === null, `diagnostics: a name that does not resolve is reported (${missing.hosts[0].reach.problem})`);
    check((await app.bridge(`saveRelay(${JSON.stringify(hosts)})`)).hosts.join() === hosts.join(), "relay settings: two addresses saved in order");
    await relayUp(app);
    check(true, "the app connected to the relay with its own key");
    await app.bridge(`saveRelay(${JSON.stringify([...hosts].reverse())})`);
    check((await app.bridge("relaySettings()")).previous.join() === hosts.join(), "Restore: after a reorder the whole earlier list is offered, in its order");
    await app.bridge(`saveRelay(${JSON.stringify(hosts)})`);
    await relayUp(app);

    const phone = await pair(app, "relay");
    await phoneChat(app, phone, "relay", "Hello from the phone through the relay");
    await phoneChat(app, phone, "direct", "Hello from the phone directly");

    const open = await reach(app, phone, "relay");
    await relay.stop();
    await open.closed;
    relay = await spawnRelay(relayKey(first.serverSetting), relayPort);
    await relayUp(app);
    const back = await reach(app, phone, "relay");
    check(await healthy(back, phone.token), "reconnect: after the relay restarted, the app and the same pairing came back by themselves");
    back.shutdown();
    await turnOff(app, phone, hosts);
  } catch (error) {
    await app.shot("fresh-failure").catch(() => {});
    throw error;
  } finally {
    await app.quit().catch(() => {});
    await relay?.stop();
  }
}

async function upgraded(work: string) {
  const version = (bundle: string) => !MAC ? bundle : execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleShortVersionString", "-c", "Print :FTbotBuildId", join(bundle, "Contents/Info.plist")], { encoding: "utf8" }).trim().split("\n").join(" build ");
  console.log(`\n== A profile made by FTbot ${version(earlier)}, opened by ${version(candidate)}`);
  const home = join(work, "upgraded");
  const relayPort = await freePort();
  const hosts = ["earlier-a.example.test", "earlier-b.example.test"];
  writeProfile(home);
  // As `ftbot relay use` in that version leaves it.
  writeFileSync(join(home, ".ftbot", "own-relay.json"), JSON.stringify({ v: 1, hosts }));
  let relay: RelayProcess | undefined;
  let app = new App(earlier, home, relayPort);
  try {
    await app.open();
    await pastWelcome(app);
    await chat(app, "Written before the upgrade", "earlier version");
    await app.bridge(`start(["wifi", "relay"])`);
    await app.bridge("pairing(true)"); // it makes its keys when a person first pairs
    // That version has no relay settings in its window; its key file is where this version looks for it too.
    const keyFile = join(app.dataDir, "own-relay-key.json");
    await eventually("the earlier version made its relay key", async () => existsSync(keyFile));
    const { ownRelayKey, ownRelayTokenKeys } = await import("../electron/own-relay.mjs");
    const setting = `RELAY_TOKEN_KEYS='${ownRelayTokenKeys(ownRelayKey(app.dataDir))}'`;
    relay = await spawnRelay(relayKey(setting), relayPort);
    await relayUp(app);
    const phone = await pair(app, "relay");
    const before = await app.bots();
    const key = readFileSync(keyFile, "utf8");
    await app.quit();

    app = new App(candidate, home, relayPort);
    await app.open();
    await app.at("the sidebar", `document.querySelector('[aria-label="New or share"]')`, 60_000);
    // Its offer to add the FTbot helper is new to this profile's window; a person says no and goes on.
    await delay(3_000);
    if (await dialogs(app)) await app.click("Not now", inDialog("Not now"));
    const after = await app.bots();
    check(before.every((bot) => after.some((one) => one.id === bot.id && one.name === bot.name)) && after.length === before.length, `upgrade: the same ${before.length} bot(s)`);
    check(await eventually("the old message", () => app.eval<boolean>(`document.body.innerText.includes("Written before the upgrade")`)).catch(() => false), "upgrade: the conversation from before is in the window");
    const settings = await app.bridge<{ mode: string; hosts: string[] }>("relaySettings()");
    check(settings.mode === "custom" && settings.hosts.join() === hosts.join() && readFileSync(keyFile, "utf8") === key, "upgrade: the relay addresses and key are kept");
    await relayUp(app);
    await phoneChat(app, phone, "relay", "The phone paired before the upgrade, through the relay");
    await phoneChat(app, phone, "direct", "The phone paired before the upgrade, directly");
    await chat(app, "Written after the upgrade", "upgrade");
    await app.shot("upgraded");
    await newBot(app).catch(async (error: Error) => { check(false, `New bot: stopped early: ${error.message}`); await app.shot("new-bot-failure"); await app.send("Page.reload"); await delay(4_000); });
    await turnOff(app, phone, hosts);
  } catch (error) {
    await app.shot("upgraded-failure").catch(() => {});
    throw error;
  } finally {
    await app.quit().catch(() => {});
    await relay?.stop();
  }
}

const work = mkdtempSync(join(tmpdir(), "ftbot-packaged-"));
try {
  for (const run of [fresh, upgraded]) {
    await run(work).catch((error: Error) => check(false, `${run.name}: stopped early: ${error.message}`));
  }
} finally {
  for (const name of ["fresh", "upgraded"]) {
    const log = [join(work, name, "Library/Logs/FTbot/server.log"), join(work, name, "user-data/logs/server.log")].find(existsSync) ?? "";
    if (failures && existsSync(log)) console.log(`\n--- ${name}: the end of the app's log\n${readFileSync(log, "utf8").split("\n").slice(-60).join("\n")}`);
  }
  rmSync(work, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : "\nEvery check passed");
process.exit(failures ? 1 : 0);
