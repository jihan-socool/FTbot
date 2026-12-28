// Runs ReLttk, the unofficial TikTok client the inbound listener can read (server/inbound/relttk.ts), read-only on this
// computer. `setup` fetches the one reviewed revision and takes out what could act on the account by itself; `run` starts
// it in the foreground, on loopback, and shows its sign-in code. Recipe: docs/verification/inbound-listener.md.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const REPOSITORY = "https://github.com/Linkmail16/ReLttk-TikTok-Client-Bot";
export const REVISION = "f8c83fa2610855063b9bcc0de356d547a81ccb8b";
/** Each had been out for a month when this revision was reviewed. */
const PACKAGES = ["websockets==16.1.1", "lz4==4.4.5", "qrcode==8.2", "pycryptodome==4.6.0", "curl_cffi==0.17.0", "aiohttp==3.14.5"];
const ACCEPTS = "AUTO_ACCEPT_REQUESTS = True", ASKS = "AUTO_ACCEPT_REQUESTS = False";

const places = (dir: string) => ({ code: join(dir, "relttk"), venv: join(dir, "venv"), token: join(dir, "api-token"),
  python: process.platform === "win32" ? join(dir, "venv", "Scripts", "python.exe") : join(dir, "venv", "bin", "python") });

/** Leaves a checkout that can only listen: no accepting of message requests, no plugins, no reading of browser logins. */
export function makeReadOnly(code: string): void {
  const config = join(code, "config.py"), text = readFileSync(config, "utf8");
  if (!text.includes(ASKS)) {
    if (text.split(ACCEPTS).length !== 2) throw new Error("config.py is not the reviewed one.");
    writeFileSync(config, text.replace(ACCEPTS, ASKS));
  }
  for (const name of readdirSync(join(code, "plugins"))) rmSync(join(code, "plugins", name), { recursive: true });
  rmSync(join(code, "browsercookies.py"), { force: true });
}

/** Why this checkout may not run; null when it is as `setup` left it. */
export function unsafe(code: string): string | null {
  const git = (...args: string[]) => execFileSync("git", ["-C", code, ...args], { encoding: "utf8" });
  if (!existsSync(join(code, "main.py"))) return "ReLttk is not set up here.";
  if (git("rev-parse", "HEAD").trim() !== REVISION) return "This is not the reviewed revision.";
  if (existsSync(join(code, "plugins")) && readdirSync(join(code, "plugins")).length) return "There are plugins, which can act on the account.";
  const changed = git("diff", "--name-only", "--no-renames", "HEAD").trim().split("\n").filter((path) => path && !path.startsWith("plugins/") && path !== "browsercookies.py");
  const lines = git("diff", "-U0", "HEAD", "--", "config.py").split(/\r?\n/).filter((line) => /^[+-][^+-]/.test(line));
  return changed.join() === "config.py" && lines.join("|") === `-${ACCEPTS}|+${ASKS}` ? null : "Its files are not as setup left them.";
}

/** ReLttk prints every message it receives. Only its own status lines and the sign-in code are shown. */
export const shown = (line: string): boolean => /^\[(?:api|lttk|qrlogin)\] /.test(line) || /^[\s█▀▄]+$/.test(line);

function setup(dir: string): void {
  const { code, venv, python } = places(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!existsSync(join(code, ".git"))) {
    mkdirSync(code, { recursive: true });
    const git = (...args: string[]) => execFileSync("git", ["-C", code, ...args], { stdio: ["ignore", "ignore", "inherit"] });
    git("init", "-q");
    git("fetch", "-q", "--depth", "1", REPOSITORY, REVISION);
    git("checkout", "-q", REVISION);
  }
  makeReadOnly(code);
  const problem = unsafe(code);
  if (problem) throw new Error(problem);
  if (!existsSync(python)) execFileSync("python3", ["-m", "venv", venv], { stdio: "inherit" });
  execFileSync(python, ["-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--only-binary", ":all:", ...PACKAGES], { stdio: "inherit" });
  console.log(`Ready in ${dir}. Nothing has contacted TikTok yet.`);
}

function run(dir: string, port: number): void {
  const { code, python, token } = places(dir);
  const problem = unsafe(code);
  if (problem) throw new Error(`${problem} Run setup in an empty folder.`);
  if (!existsSync(token)) writeFileSync(token, randomBytes(32).toString("base64url"), { mode: 0o600 });
  console.log(`Starting ReLttk on 127.0.0.1:${port}. Its token is in ${token}. Stop it with Ctrl-C.`);
  const child = spawn(python, ["-I", join(code, "main.py"), "--api", String(port), "--api-host", "127.0.0.1"], {
    cwd: dir, stdio: ["ignore", "pipe", "ignore"],
    env: { PATH: process.env.PATH, HOME: dir, PYTHONIOENCODING: "utf-8", NO_COLOR: "1", RELTTK_API_TOKEN: readFileSync(token, "utf8").trim(), ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}) },
  });
  createInterface({ input: child.stdout }).on("line", (line) => { if (shown(line)) console.log(line); });
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill("SIGTERM"));
  child.on("exit", (exit) => { process.exitCode = exit ?? 0; });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, folder, port = "3102"] = process.argv.slice(2);
  try {
    if (!folder || !["setup", "run"].includes(command ?? "") || !/^\d{1,5}$/.test(port)) throw new Error("Usage: node --experimental-strip-types scripts/relttk.ts setup|run <folder> [port]");
    if (command === "setup") setup(resolve(folder)); else run(resolve(folder), Number(port));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
