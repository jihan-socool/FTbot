import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { BOT_COMMAND_MAX_SECONDS, botCommandEnvironment, botCommandFolder, commandSeconds, runBotCommand, type BotCommandEvent } from "./bot-command.ts";

const dirs: string[] = [];
const temp = () => { const dir = realpathSync(mkdtempSync(join(tmpdir(), "bot-command-"))); dirs.push(dir); return dir; };
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const posix = process.platform === "win32" ? it.skip : it;
const env = { PATH: process.env.PATH, HOME: process.env.HOME, SHELL: "/bin/sh" };

describe("a bot's run_command", () => {
  it("keeps the app's keys and switches out of the command", () => {
    const seen = botCommandEnvironment({ PATH: "/usr/bin", HOME: "/home/me", OPENAI_COMPAT_API_KEY: "k", OMB_CLOUD_AI_TOKEN: "t", OMB_LICENSE_KEY: "l", omb_bot_id: "b", FTBOT_X: "1", ELECTRON_RUN_AS_NODE: "1", PORT: "3000" });
    expect(seen).toEqual({ PATH: "/usr/bin", HOME: "/home/me" });
  });

  it("runs in the bot's working folder, or its own folder under the data directory", () => {
    const data = temp(), project = temp();
    expect(botCommandFolder({ id: "scout", cwd: project }, data)).toBe(project);
    expect(botCommandFolder({ id: "scout" }, data)).toBe(join(data, "task-workspaces", "scout"));
    expect(() => botCommandFolder({ id: "scout", cwd: join(project, "gone") }, data)).toThrow(/not on this computer/);
  });

  it("bounds the time limit", () => {
    expect(commandSeconds(undefined)).toBe(60);
    expect(commandSeconds(0)).toBe(1);
    expect(commandSeconds(10_000)).toBe(BOT_COMMAND_MAX_SECONDS);
    expect(commandSeconds(Number.NaN)).toBe(60);
  });

  posix("returns the exit code and both streams, and reports each step for the Terminal tab", async () => {
    const cwd = temp();
    const events: BotCommandEvent[] = [];
    const result = await runBotCommand({ command: "pwd; echo oops >&2; exit 3", cwd, env, onEvent: (event) => events.push(event) });
    expect(result).toEqual({ exitCode: 3, stdout: `${cwd}\n`, stderr: "oops\n", timedOut: false });
    expect(events[0]).toEqual({ kind: "start", command: "pwd; echo oops >&2; exit 3" });
    expect(events.filter((event) => event.kind === "output").map((event) => event.data).join("")).toContain("oops");
    expect(events.at(-1)).toEqual({ kind: "end", exitCode: 3, timedOut: false });
  });

  posix("does not pass the server's keys to the command", async () => {
    const result = await runBotCommand({ command: "echo \"[$OPENAI_COMPAT_API_KEY][$OMB_DESKTOP_PARENT]\"", cwd: temp(), env: { ...env, OPENAI_COMPAT_API_KEY: "secret", OMB_DESKTOP_PARENT: "1" } });
    expect(result.stdout).toBe("[][]\n");
  });

  posix("stops a command at its time limit, with what it printed", async () => {
    const started = Date.now();
    const result = await runBotCommand({ command: "echo begun; sleep 30", cwd: temp(), env, timeoutSeconds: 1 });
    expect(result.timedOut).toBe(true);
    expect(result.stdout).toBe("begun\n");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  posix("returns once the shell exits, even when a background job still holds the output", async () => {
    const started = Date.now();
    const result = await runBotCommand({ command: "sleep 30 & echo started", cwd: temp(), env, timeoutSeconds: 20 });
    expect(result).toMatchObject({ exitCode: 0, stdout: "started\n", timedOut: false });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  posix("keeps a character whole when it is split across output chunks", async () => {
    const result = await runBotCommand({ command: "yes 中文 | head -n 30000", cwd: temp(), env });
    expect(result.stdout).not.toContain("\uFFFD");
    expect(result.stdout.startsWith("中文\n中文\n")).toBe(true);
  });

  posix("still kills a stopped command's child that ignores the stop signal", async () => {
    const cwd = temp();
    const result = await runBotCommand({ command: "sh -c 'trap \"\" TERM; echo $$ > child.pid; while :; do sleep 0.1; done' & wait", cwd, env, timeoutSeconds: 1 });
    expect(result.timedOut).toBe(true);
    const pid = Number(readFileSync(join(cwd, "child.pid"), "utf8"));
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(() => process.kill(pid, 0)).toThrow();
  });

  posix("stops when the turn stops", async () => {
    const stop = new AbortController();
    const running = runBotCommand({ command: "sleep 30", cwd: temp(), env, signal: stop.signal });
    setTimeout(() => stop.abort(), 200);
    const result = await running;
    expect(result.timedOut).toBe(false);
    expect(result.exitCode).not.toBe(0);
  });

  it("refuses an empty or oversized command before starting anything", async () => {
    await expect(runBotCommand({ command: " ", cwd: temp(), env })).rejects.toThrow("command is required");
    await expect(runBotCommand({ command: "x".repeat(20_001), cwd: temp(), env })).rejects.toThrow("command is too long");
  });
});
