// Verification only, never merged. The factory owner's day on the Mac alone, in throwaway profiles: bots record inquiries
// and orders with the real crm_* tools (a scripted engine makes the calls), and the window shows them.
//   --app FTbot.app --earlier v0.1.182/FTbot.app --shots dir   the packaged apps
//   --fixture --shots dir                                      the renderer and server from source, in Chrome
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { WELCOME_VERSION } from "../electron/onboarding-record.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const { outputFiles } = await build({
  stdin: { contents: `export { SPOTLIGHTS } from "@/lib/first-conversation"; export { TOUR_STEPS } from "@/lib/guided-tour"; export { NOTICES } from "@/lib/notices";`, resolveDir: ROOT },
  alias: { "@": join(ROOT, "src") }, bundle: true, write: false, format: "esm", platform: "node", jsx: "automatic",
  packages: "external", loader: { ".png": "dataurl", ".svg": "dataurl", ".webp": "dataurl", ".mp4": "empty", ".css": "empty" }, define: { "import.meta.env": "{}" },
});
const lists = join(ROOT, "node_modules", `.business-smoke-${process.pid}.mjs`);
writeFileSync(lists, outputFiles[0]!.text);
const { SPOTLIGHTS, TOUR_STEPS, NOTICES } = await import(lists) as { SPOTLIGHTS: string[]; TOUR_STEPS: Array<{ id: string }>; NOTICES: string[] };
rmSync(lists);

const FIXTURE = process.argv.includes("--fixture");
const flag = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  if (at < 0 || !process.argv[at + 1]) throw new Error(`missing --${name}`);
  return resolve(process.argv[at + 1]!);
};
const shots = flag("shots");
mkdirSync(shots, { recursive: true });
const ENGINE = join(ROOT, "server/testing/fake-claude-cli.ts");
const SERVER_PORTS = [8799, 18799, 28799];
const MAC = process.platform === "darwin";
const executable = (bundle: string) => join(bundle, MAC ? "Contents/MacOS/FTbot" : "ftbot");
const freePort = () => new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => done(port)); }); });

let failures = 0;
const check = (ok: unknown, line: string, seen?: unknown) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${line}${ok || seen === undefined ? "" : `\n     saw ${JSON.stringify(seen)}`}`);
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
interface Bot { id: string; name: string; threadId: string; busy?: boolean; chiefOfStaff?: boolean }
const callsFile = (home: string) => join(home, "tool-calls.json");
const repliesFor = () => JSON.stringify(Array(200).fill("Noted."));

class App {
  process!: ChildProcess;
  socket!: WebSocket;
  port = 0;
  #next = 0;
  #waiting = new Map<number, { done: (value: any) => void; fail: (error: Error) => void }>();
  readonly bundle: string;
  readonly home: string;
  constructor(bundle: string, home: string) { this.bundle = bundle; this.home = home; }
  get dataDir() { return join(this.home, ".ftbot"); }

  async open() {
    for (const port of SERVER_PORTS) if (await taken(port)) throw new Error(`port ${port} is taken: an FTbot runs here`);
    const debug = await freePort();
    this.process = spawn(executable(this.bundle), [`--user-data-dir=${join(this.home, "user-data")}`, MAC ? "--use-mock-keychain" : "--password-store=basic", `--remote-debugging-port=${debug}`], {
      env: {
        PATH: `${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: this.home, OMB_DATA_DIR: this.dataDir, TMPDIR: process.env.TMPDIR ?? tmpdir(), LANG: "en_US.UTF-8",
        OMB_EXTRA_PATH: dirname(process.execPath), 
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
    await this.attach(debug, `http://127.0.0.1:${this.port}`);
  }
  async attach(debug: number, origin: string) {
    const target = await eventually("the window's page", async () => {
      const targets = await (await fetch(`http://127.0.0.1:${debug}/json/list`)).json() as Array<{ type: string; url: string; webSocketDebuggerUrl: string }>;
      return targets.find((one) => one.type === "page" && new URL(one.url).origin === origin);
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
    await eventually("the window has drawn", () => this.eval<boolean>(`location.origin === ${JSON.stringify(origin)} && document.readyState === "complete" && document.querySelector("#root")?.childElementCount > 0`), 60_000);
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
  async quit(): Promise<void> {
    this.socket?.close();
    const gone = new Promise<void>((done) => (this.process.exitCode !== null ? done() : this.process.once("exit", () => done())));
    this.process.kill("SIGTERM");
    await Promise.race([gone, delay(15_000)]);
    try { execFileSync("pkill", ["-9", "-f", this.bundle + (MAC ? "/Contents" : "/")]); } catch { /* none left */ }
    await eventually("its ports are free again", async () => !(await Promise.all([this.port].map(taken))).some(Boolean), 30_000);
  }
}


/** The same window in Chrome over the source fixture, to try the steps without a package. */
class Fixture extends App {
  #launcher!: ChildProcess;
  #chrome!: ChildProcess;
  #data = "";
  get dataDir() { return this.#data; }
  async open() {
    this.#launcher = spawn(process.execPath, ["--experimental-strip-types", "scripts/control-omb.ts", "ui", "launch"], { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"],
      env: { ...process.env, FAKE_CLAUDE_MODE: "happy", FAKE_CLAUDE_REPLIES: repliesFor(), FAKE_CLAUDE_TOOL_CALLS_FILE: callsFile(this.home) } });
    let text = "";
    this.#launcher.stdout!.on("data", (chunk) => { text += chunk; });
    const info = await eventually("the fixture", async () => JSON.parse(text) as { previewUrl: string; dataDir: string }, 120_000);
    this.#data = info.dataDir;
    const debug = await freePort();
    const chrome = globSync(join(ROOT, ".omb-scratch/verify-tools/.agent-browser/browsers/chrome-*/chrome"))[0]!;
    this.#chrome = spawn(chrome, ["--headless=new", "--no-first-run", `--user-data-dir=${join(this.home, "chrome")}`, `--remote-debugging-port=${debug}`, "--window-size=1040,760", info.previewUrl], { stdio: "ignore" });
    await this.attach(debug, new URL(info.previewUrl).origin);
  }
  async quit() { this.socket?.close(); this.#chrome?.kill(); this.#launcher?.kill("SIGINT"); await delay(4_000); }
}

function writeProfile(home: string) {
  mkdirSync(join(home, ".ftbot"), { recursive: true });
  writeFileSync(join(home, ".ftbot", "config.json"), JSON.stringify({
    features: { smartSetupChoices: false },
    instances: { claude: { driver: "claudeAgent", displayName: "Test engine", config: { cli: ENGINE }, environment: { FAKE_CLAUDE_MODE: "happy", FAKE_CLAUDE_REPLIES: repliesFor(), FAKE_CLAUDE_TOOL_CALLS_FILE: callsFile(home) } } },
  }));
}
/** Past the welcome and the tours, by the record they leave, in the chosen mode. */
async function ready(app: App, advanced = false) {
  await app.api("/api/config", "PATCH", { onboarding: { completedAt: new Date().toISOString(), version: WELCOME_VERSION, hintsSeen: [...TOUR_STEPS.map((step) => step.id), ...SPOTLIGHTS] } });
  // The starter bot's own introduction opens whenever it is ready, over whatever is on screen: marked as met, it never does.
  const starters = await eventually("the starter bot", async () => { const found = (await app.api<{ bots: any[] }>("/api/bots")).bots.filter((bot) => bot.defaultBot); return found.length ? found : null; }, 15_000).catch(() => []);
  for (const bot of starters) await app.api(`/api/bots/${bot.id}`, "PATCH", { welcomed: true });
  console.log(`     starter bots marked as met: ${starters.length}`);
  await app.eval(`localStorage.setItem("omb-advanced-mode", ${JSON.stringify(advanced ? "1" : "0")})`);
  await app.send("Page.reload");
  await app.at("the sidebar", `document.querySelector('[aria-label="New or share"]')`, 60_000);
  await delay(1_000);
  if (await app.eval(`!!document.querySelector("[role=dialog]")`)) throw new Error("a dialog covers the window");
}

interface Call { name: string; input: Record<string, unknown> }
/** One turn of `bot` in which it makes these real tool calls. The answers are the tool's own. */
async function turn(app: App, bot: Bot, text: string, calls: Call[], typed = false): Promise<string[]> {
  writeFileSync(callsFile(app.home), JSON.stringify(calls.map((call) => ({ ...call, server: "agents" }))));
  const read = async () => (await app.api<{ messages: any[] }>(`/api/threads/${bot.threadId}/messages`)).messages;
  const known = new Set((await read()).map((row) => row.id));
  if (typed) {
    await app.click("the composer", `document.querySelector('textarea[aria-label^="Message "]')`);
    await app.send("Input.insertText", { text });
    await app.enter();
  } else await app.api(`/api/bots/${bot.id}/messages`, "POST", { text });
  const added = await eventually(`${bot.name} finishes: ${text}`, async () => {
    const rows = (await read()).filter((row) => !known.has(row.id));
    return rows.some((row) => row.role === "bot" && String(row.text ?? "").includes("Noted.")) && !(await app.bots()).find((one) => one.id === bot.id)?.busy ? rows : null;
  }, 90_000);
  return added.filter((row) => row.tool).map((row) => `${row.tool.ok ? "" : "refused: "}${row.tool.output}`);
}

interface Board { ordered: string; stats: Record<string, string>; rows: string[]; currencies: string[] }
const board = (app: App) => app.eval<Board>(`(() => ({
  ordered: document.querySelector("[data-business-ordered]")?.textContent ?? "",
  stats: Object.fromEntries([...document.querySelectorAll("[data-business] dl > div")].map((d) => [d.querySelector("dt").textContent, d.querySelector("dd").textContent])),
  rows: [...document.querySelectorAll("[data-business-submissions] > li > button")].map((b) => b.innerText.replace(/\\s+/g, " ").trim()),
  currencies: [...document.querySelectorAll('[role=group][aria-label="Currency"] button')].map((b) => b.textContent),
}))()`);
/** The page as it is, never reloaded: what it shows came to it live. */
const shows = async (app: App, line: string, right: (now: Board) => boolean) => {
  const seen = await eventually(line, async () => { const now = await board(app); return right(now) ? now : null; }, 20_000).catch(() => null);
  check(seen, line, seen ? undefined : await board(app));
};
const rowOf = (now: Board, ...words: string[]) => now.rows.find((row) => words.every((word) => row.includes(word))) ?? "";
const rail = (key: string) => `document.querySelector('[data-tool-rail-item="${key}"]')`;
const reports = async (app: App) => (await app.api<{ reports: any[] }>("/api/crm/reports")).reports;
const everything = async (app: App) => JSON.stringify([await reports(app), await app.api("/api/crm/customers"), await app.api("/api/crm/business").then((b) => b.periods)]);
const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

async function factoryOwner(work: string) {
  console.log("\n== A factory owner on the Mac alone, in a new profile");
  const home = join(work, "owner");
  mkdirSync(home, { recursive: true });
  if (!FIXTURE) writeProfile(home);
  const app = FIXTURE ? new Fixture("", home) : new App(flag("app"), home);
  try {
    await app.open();
    await ready(app);
    if (!(await app.bots()).length) await app.api("/api/bots", "POST", { name: "FTbot" });
    const main = (await app.bots()).find((bot) => bot.chiefOfStaff) ?? (await app.bots())[0]!;
    const made = await app.api<{ bot: Bot }>("/api/bots", "POST", { name: "Orders desk" });
    const desk = (await app.bots()).find((bot) => bot.id === made.bot.id)!;
    await delay(1_000);

    const look = await app.eval<{ rail: string[]; first: string; tiles: number }>(`(() => ({ rail: [...document.querySelectorAll("[data-tool-rail-item]")].map((b) => b.getAttribute("aria-label")),
      first: document.querySelector("[data-sidebar-bot-row]")?.dataset.sidebarBotRow, tiles: document.querySelectorAll("[data-sidebar-tile]").length }))()`);
    check(look.rail.slice(0, 4).join() === "Chats,Business,Customers,Automations", `Simple mode: the icon rail leads with ${look.rail.slice(0, 4).join(", ")}`, look);
    if (main.chiefOfStaff) check(look.first === main.id && look.tiles === 0, `Simple mode: the main bot (${main.name}) is the first row, with no tile`, look);

    await app.click("the main bot", `document.querySelector('[data-sidebar-bot-row="${main.id}"]')`);
    const alice = { name: "Alice Chen", phone: "+1 555 010 0001", email: "alice@northwind.example", country: "United States" };
    const bob = { name: "Bob Meyer", phone: "+49 30 555 0002", country: "Germany" };
    await turn(app, main, "Alice asked on WhatsApp about caps", [{ name: "crm_submit", input: { kind: "inquiry", customer: alice, what: "500 embroidered caps", said: "What is your price for 500 caps, and how long?", quantity: "500", app: "WhatsApp", ref: "wa-alice-1", at: ago(30) } }], true);
    await app.shot("1-simple-mode-chat");
    await app.click("Business", rail("business"));
    await shows(app, "a bot's inquiry from the chat is on the Business board, open, with no order and no money received", (now) => rowOf(now, "Alice Chen", "Inquiry").endsWith("Open") && now.stats.Inquiries === "1" && now.stats.Orders === "No data" && now.stats.Received === "No data");

    await app.eval("window.__samePage = true");
    await turn(app, main, "Alice has the quote; Bob asked too", [
      { name: "crm_submit", input: { kind: "inquiry", app: "WhatsApp", ref: "wa-alice-1", stage: "quoted" } },
      { name: "crm_submit", input: { kind: "inquiry", customer: bob, what: "200 tote bags", said: "Can you make 200 tote bags?", quantity: "200", app: "Email", ref: "mail-bob-1", at: ago(28) } }]);
    await shows(app, "live: the quote and Bob's inquiry appeared without a reload", (now) => rowOf(now, "Alice Chen").endsWith("Quoted") && rowOf(now, "Bob Meyer").endsWith("Open"));
    const [aliceAsked, bobAsked] = ["wa-alice-1", "mail-bob-1"].map(((all) => (ref: string) => all.find((one) => one.ref === ref))(await reports(app)));

    const order = { kind: "order", customerId: aliceAsked.customer.id, inquiryId: aliceAsked.id, what: "500 embroidered caps", said: "We confirm the order.", quantity: "500", amount: "4800", currency: "USD", app: "WhatsApp", ref: "wa-alice-order", at: ago(4) };
    await turn(app, desk, "Alice confirmed", [{ name: "crm_submit", input: order }]);
    await shows(app, "live: Alice's confirmed order counts $4,800, marks her inquiry ordered and leaves Bob's open; nothing is received yet", (now) =>
      now.ordered === "$4,800" && now.stats.Orders === "1" && now.stats.Received === "No data" && rowOf(now, "Alice Chen", "Inquiry").endsWith("Ordered") && rowOf(now, "Bob Meyer", "Inquiry").endsWith("Open"));
    const customers = (await app.api<{ customers: any[] }>("/api/crm/customers")).customers;
    check(customers.length === 2 && customers.find((one) => one.id === aliceAsked.customer.id)?.status === "customer" && customers.find((one) => one.id === bobAsked.customer.id)?.status === "lead", "the order made Alice a customer, and Bob is still a lead", customers);

    const before = await everything(app);
    const copy = await turn(app, desk, "The same order again, from another app", [{ name: "crm_submit", input: { ...order, app: "Email", ref: "mail-copy" } }]);
    check(copy[0]?.includes("looks like one") && await everything(app) === before, "a copy of the order under another reference was refused, and nothing changed");
    await turn(app, desk, "The same order again", [{ name: "crm_submit", input: order }]);
    check((await reports(app)).filter((one) => one.kind === "order").length === 1 && (await board(app)).ordered === "$4,800", "the same order sent twice is one order, still $4,800");

    const refused = (answers: string[], count: number, why: string) => answers.length === count && answers.every((one) => one.startsWith("refused: ") && one.includes(why));
    const steady = async () => JSON.stringify([(await reports(app)).map((one) => [one.id, one.stage, one.amount, one.inquiryId, one.customer]), (await app.api("/api/crm/customers")).customers.map((one: any) => [one.id, one.status]), (await app.api("/api/crm/business")).periods[0].money]);
    const held = await steady();
    const wrong = await turn(app, desk, "Bob's order, wrongly tied to Alice's inquiry", [{ name: "crm_submit", input: { ...order, customerId: bobAsked.customer.id, ref: "mail-bob-order", app: "Email", what: "200 tote bags", amount: "900", currency: "EUR" } }]);
    wrong.push(...await turn(app, desk, "A stranger's order, tied to Alice's inquiry", [{ name: "crm_submit", input: { ...order, customerId: undefined, customer: { name: "Carol", phone: "+44 20 5550 0003" }, ref: "x-1", app: "Email", amount: "5" } }]));
    check(refused(wrong, 2, "inquiryId: That inquiry is from Alice Chen") && await steady() === held, "an order tied to another customer's inquiry was refused twice: no customer, order, inquiry or total changed", wrong);
    await turn(app, desk, "Bob confirmed", [{ name: "crm_submit", input: { ...order, customerId: bobAsked.customer.id, inquiryId: bobAsked.id, ref: "mail-bob-order", app: "Email", what: "200 tote bags", said: "Please go ahead.", quantity: "200", amount: "900", currency: "EUR" } }]);
    const bobOrder = (await reports(app)).find((one) => one.ref === "mail-bob-order");
    const linked = await steady();
    const moved = await turn(app, desk, "Bob's order moved to Alice's inquiry", [{ name: "crm_submit", input: { kind: "order", id: bobOrder.id, inquiryId: aliceAsked.id } }, { name: "crm_submit", input: { kind: "order", app: "Email", ref: "mail-bob-order", inquiryId: aliceAsked.id } }]);
    check(refused(moved, 2, "inquiryId: That inquiry is from Alice Chen") && await steady() === linked, "moving Bob's order to Alice's inquiry was refused by id and by app and reference", moved);
    await shows(app, "two currencies stay apart: a currency switch appears and USD still says $4,800 for one order", (now) => now.currencies.length === 2 && now.currencies.includes("USD") && now.currencies.includes("EUR"));
    await app.click("EUR", `[...document.querySelectorAll('[role=group][aria-label="Currency"] button')].find((b) => b.textContent === "EUR")`);
    await shows(app, "EUR shows €900 for one order", (now) => now.ordered === "€900" && now.stats.Orders === "1");
    await app.click("USD", `[...document.querySelectorAll('[role=group][aria-label="Currency"] button')].find((b) => b.textContent === "USD")`);

    const pay = { label: "Deposit 30%", amount: "1440", currency: "USD" };
    await turn(app, desk, "Alice owes a deposit", [{ name: "crm_save", input: { customerId: aliceAsked.customer.id, stage: "to-sample", note: "Navy thread, sample before the full run.", payment: { ...pay, dueOn: "2027-01-15" } } }]);
    await shows(app, "a payment that is only due is not money received", (now) => now.ordered === "$4,800" && now.stats.Received === "No data");
    const payments = async () => (await app.api(`/api/crm/customers/${aliceAsked.customer.id}`)).payments;
    const [deposit] = await payments();
    await turn(app, desk, "The deposit arrived, with no id", [{ name: "crm_save", input: { customerId: aliceAsked.customer.id, payment: { ...pay, paid: true } } }]);
    check((await payments()).length === 1 && (await payments())[0].paidAt === null, "a payment that looks like a listed one is refused until the bot says which");
    await turn(app, desk, "The deposit arrived", [{ name: "crm_save", input: { customerId: aliceAsked.customer.id, payment: { ...pay, id: deposit.id, paid: true } } }]);
    await shows(app, "live: the deposit counts as $1,440 received, and confirmed orders stay $4,800", (now) => now.ordered === "$4,800" && now.stats.Received === "$1,440");
    await turn(app, desk, "Sent again without saying whether it is paid", [{ name: "crm_save", input: { customerId: aliceAsked.customer.id, payment: { ...pay, id: deposit.id } } }]);
    check((await payments()).length === 1 && (await payments())[0].paidAt !== null, "the deposit stays paid when it is sent again without saying so");
    await turn(app, main, "What the ads cost", [{ name: "crm_submit", input: { kind: "spend", what: "TikTok ads, caps", amount: "120", currency: "USD", app: "TikTok", ref: "bill-7", at: ago(20) } }]);
    await shows(app, "spend is its own figure, with the cost per inquiry", (now) => now.stats.Spend === "$120" && now.stats["Cost per inquiry"] === "$60");
    await delay(500);
    await app.shot("2-business-board");

    const aliceOrder = (await reports(app)).find((one) => one.ref === "wa-alice-order");
    await app.click("Alice's order", `[...document.querySelectorAll("[data-business-submissions] > li > button")].find((b) => b.innerText.includes("Alice Chen") && b.innerText.includes("Order "))`);
    const exclude = (label: string) => app.click(label, `[...document.querySelectorAll("[data-business-submissions] button")].find((b) => b.textContent === ${JSON.stringify(label)} && b.offsetParent)`);
    await exclude("Leave out of figures");
    await shows(app, "left out of the figures: USD orders lose $4,800, and Alice's inquiry is still ordered", (now) => !now.ordered.includes("4,800") && rowOf(now, "Alice Chen", "Inquiry").endsWith("Ordered") && rowOf(now, "Alice Chen", "$4,800").endsWith("Left out"));
    await exclude("Count again");
    await shows(app, "counted again: back to $4,800", (now) => now.ordered === "$4,800");

    await turn(app, desk, "Alice cancelled", [{ name: "crm_submit", input: { kind: "order", id: aliceOrder.id, stage: "cancelled" } }]);
    await shows(app, "live: the cancelled order leaves the figures, Alice's inquiry is back to quoted, and Bob's stays ordered", (now) =>
      !now.ordered.includes("4,800") && rowOf(now, "Alice Chen", "Inquiry").endsWith("Quoted") && rowOf(now, "Bob Meyer", "Inquiry").endsWith("Ordered") && rowOf(now, "Alice Chen", "$4,800").endsWith("Cancelled") && rowOf(now, "Bob Meyer", "€900").endsWith("Confirmed"));
    await turn(app, desk, "Alice cancelled, again", [{ name: "crm_submit", input: { kind: "order", app: "WhatsApp", ref: "wa-alice-order", stage: "cancelled" } }]);
    check((await reports(app)).find((one) => one.id === aliceAsked.id).stage === "quoted", "a second cancellation changes nothing: the inquiry stays quoted");
    await delay(500);
    await app.shot("3-after-cancellation");
    check(await app.eval("window.__samePage === true"), "every change above reached the open page without a reload");

    await app.click("Customers", rail("crm"));
    await app.click("Alice", `[...document.querySelectorAll("button")].find((b) => b.innerText.includes("Alice Chen") && b.innerText.includes("#1"))`);
    await app.at("her record", `document.querySelector('aside[aria-label="Alice Chen"] h2')`);
    await turn(app, main, "Alice wrote again", [{ name: "crm_save", input: { customerId: aliceAsked.customer.id, note: "Cancelled for now; wants a new quote for 300 caps.", stage: "to-quote" } }]);
    const panel = await eventually("the note", async () => { const text = await app.eval<string>(`document.querySelector('aside[aria-label="Alice Chen"]').innerText`); return text.includes("300 caps") ? text : null; }, 15_000).catch(() => "");
    check(panel.includes("Navy thread") && panel.includes("Deposit 30%"), "live: the open customer record shows the bot's new note, with the earlier note and the deposit kept", panel);
    await app.eval(`(() => { const a = document.querySelector('aside[aria-label="Alice Chen"]'); a.scrollTop = a.scrollHeight; })()`);
    await delay(500);
    const cut = await app.eval<string[]>(`[...document.querySelectorAll('ul[aria-label="Customers"] li button > span:nth-child(2) > span:first-child')].filter((n) => n.scrollWidth > n.clientWidth).map((n) => n.textContent)`);
    check(cut.length === 0, "with a customer open in the app's default window, every customer's whole name is in the list", cut);
    await app.shot("4-customer-history");

    await ready(app, true);
    const advanced = await app.eval<{ rail: number; nav: string[] }>(`(() => ({ rail: document.querySelectorAll("[data-tool-rail]").length, nav: [...document.querySelectorAll("[data-sidebar-nav]")].map((b) => b.dataset.sidebarNav) }))()`);
    check(advanced.rail === 0 && advanced.nav.includes("business") && advanced.nav.includes("crm"), "Advanced mode: no icon rail, and Business and Customers are named under Tools", advanced);
    await app.click("Business in Advanced", `document.querySelector('[data-sidebar-nav="business"]')`);
    await shows(app, "Advanced mode: the same Business board", (now) => rowOf(now, "Alice Chen", "Inquiry").endsWith("Quoted"));
    await app.shot("5-advanced-mode");

    if (!FIXTURE) {
      const saved = await steady();
      const companion = await app.eval<any>(`window.ogb.companion.state()`);
      check(!companion.enabled && !(companion.devices?.length) && !existsSync(join(app.dataDir, "own-relay.json")), "no phone, pairing or relay was involved", { enabled: companion.enabled, devices: companion.devices?.length });
      await app.quit();
      await app.open();
      check(await steady() === saved, "after quitting and opening again, every record and figure is the same");
    }
  } catch (error) {
    await app.shot("owner-failure").catch(() => {});
    throw error;
  } finally { await app.quit().catch(() => {}); }
}

async function upgraded(work: string) {
  if (FIXTURE) return;
  console.log("\n== A customer list made by FTbot v0.1.182, opened by this build");
  const home = join(work, "upgraded");
  writeProfile(home);
  let app = new App(flag("earlier"), home);
  try {
    await app.open();
    const { customer } = await app.api("/api/crm/customers", "POST", { name: "Kept Trading", status: "customer", email: "kept@example.test", phone: "+81 90 1234 5678", country: "Japan", channel: "WhatsApp", notes: "Pays by transfer", tags: ["vip"] });
    const lead = (await app.api("/api/crm/customers", "POST", { name: "Second Shop" })).customer;
    await app.api(`/api/crm/customers/${customer.id}/notes`, "POST", { text: "Wants navy" });
    await app.api(`/api/crm/customers/${customer.id}/payments`, "POST", { label: "Deposit", amount: "50", currency: "USD", paid: true });
    await app.api(`/api/crm/customers/${customer.id}/payments`, "POST", { label: "Balance", amount: "9000", currency: "JPY", dueOn: "2027-01-31" });
    const before = await app.api(`/api/crm/customers/${customer.id}`);
    await app.quit();
    const columns = () => { const db = new DatabaseSync(join(app.dataDir, "crm.db"), { readOnly: true }); try { return (db.prepare("PRAGMA table_info(crm_customers)").all() as Array<{ name: string }>).map((c) => c.name).join(); } finally { db.close(); } };
    check(!columns().includes("last_contact_at"), "the database is on the earlier schema");
    for (const time of ["first", "second"]) {
      app = new App(flag("app"), home);
      await app.open();
      const after = await app.api(`/api/crm/customers/${customer.id}`);
      const same = Object.keys(before.customer).every((key) => JSON.stringify(before.customer[key]) === JSON.stringify(after.customer[key]));
      check(same && JSON.stringify(after.notes) === JSON.stringify(before.notes) && JSON.stringify(after.payments) === JSON.stringify(before.payments), `${time} opening after the upgrade: the customer, note and both payments are unchanged`, { before, after });
      check((await app.api("/api/crm/customers")).customers.length === 2 && (await app.api(`/api/crm/customers/${lead.id}`)).customer.name === "Second Shop", `${time} opening after the upgrade: both customers are there`);
      if (time === "first") await app.quit();
    }
    check(columns().includes("last_contact_at"), "the database is on the new schema");
    await ready(app);
    await app.click("Business", rail("business"));
    await shows(app, "the earlier paid deposit is on the board as $50 received, with no orders", (now) => now.stats.Received === "$50" && now.stats.Orders === "No data");
    if (!(await app.bots()).length) await app.api("/api/bots", "POST", { name: "FTbot" });
    await turn(app, (await app.bots())[0]!, "The kept customer ordered", [{ name: "crm_submit", input: { kind: "order", customer: { name: "Kept Trading", email: "kept@example.test" }, what: "80 aprons", said: "Please make 80.", amount: "640", currency: "USD", app: "WhatsApp", ref: "wa-kept-1", at: ago(1) } }]);
    await shows(app, "a bot's order for an earlier customer is added live, beside the $50 received", (now) => now.ordered === "$640" && now.stats.Received === "$50" && rowOf(now, "Kept Trading").endsWith("Confirmed"));
    check((await app.api("/api/crm/customers")).customers.length === 2, "that order found the earlier customer and made no second one");
    await app.shot("6-upgraded-board");
  } catch (error) {
    await app.shot("upgraded-failure").catch(() => {});
    throw error;
  } finally { await app.quit().catch(() => {}); }
}

const work = mkdtempSync(join(tmpdir(), "ftbot-business-"));
try {
  for (const run of [factoryOwner, upgraded]) await run(work).catch((error: Error) => check(false, `${run.name}: stopped early: ${error.message}`));
} finally {
  if (failures) for (const name of ["owner", "upgraded"]) {
    const log = join(work, name, "Library/Logs/FTbot/server.log");
    if (existsSync(log)) console.log(`\n--- ${name}: the end of the app's log\n${readFileSync(log, "utf8").split("\n").slice(-40).join("\n")}`);
  }
  rmSync(work, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : "\nEvery check passed");
process.exit(failures ? 1 : 0);
