import { spawn } from "node:child_process";
import { constants, mkdirSync, statSync } from "node:fs";
import { access } from "node:fs/promises";
import { constants as osConstants } from "node:os";
import { join } from "node:path";

import { stripWorkspaceCredentialEnv } from "./credential-env.ts";
import { clipExecOutput } from "./container-computer.ts";

export const BOT_COMMAND_DEFAULT_SECONDS = 60;
export const BOT_COMMAND_MAX_SECONDS = 300;
export const BOT_COMMAND_MAX_LENGTH = 20_000;
const CAPTURE_LIMIT = 2 * 1024 * 1024;
const KILL_GRACE_MS = 2_000;
const OUTPUT_GRACE_MS = 500;
const APP_PREFIXES = ["OMB_", "FTBOT_", "ELECTRON_"];

export interface BotCommandResult { exitCode: number; stdout: string; stderr: string; timedOut: boolean }

export type BotCommandEvent =
  | { kind: "start"; command: string }
  | { kind: "output"; data: string }
  | { kind: "end"; exitCode: number; timedOut: boolean };

/** Security: the person's own login environment, without the app's keys and switches. */
export function botCommandEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...source };
  stripWorkspaceCredentialEnv(env);
  for (const name of Object.keys(env)) {
    if (APP_PREFIXES.some((prefix) => name.toUpperCase().startsWith(prefix))) delete env[name];
  }
  delete env.PORT;
  return env;
}

/** The bot's Terminal tab starts in the same folder (electron/bot-terminals.mjs). */
export function botCommandFolder(bot: { id: string; cwd?: string }, dataDir: string): string {
  const chosen = bot.cwd?.trim();
  if (chosen) {
    let folder = false;
    try { folder = statSync(chosen).isDirectory(); } catch { folder = false; }
    if (!folder) throw Object.assign(new Error(`This bot's working folder ${chosen} is not on this computer.`), { status: 409 });
    return chosen;
  }
  const own = join(dataDir, "task-workspaces", bot.id);
  mkdirSync(own, { recursive: true, mode: 0o700 });
  return own;
}

export async function loginShell(env: NodeJS.ProcessEnv): Promise<string> {
  const candidates = [env.SHELL?.trim(), "/bin/zsh", "/bin/bash", "/bin/sh"].filter((file): file is string => Boolean(file?.startsWith("/")));
  for (const file of new Set(candidates)) {
    if (await access(file, constants.X_OK).then(() => true, () => false)) return file;
  }
  throw Object.assign(new Error("No shell was found on this computer."), { status: 500 });
}

export function commandSeconds(value: unknown): number {
  const seconds = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : BOT_COMMAND_DEFAULT_SECONDS;
  return Math.min(Math.max(seconds, 1), BOT_COMMAND_MAX_SECONDS);
}

export async function runBotCommand(input: {
  command: unknown;
  cwd: string;
  timeoutSeconds?: unknown;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  onEvent?: (event: BotCommandEvent) => void;
}): Promise<BotCommandResult> {
  const command = typeof input.command === "string" ? input.command : "";
  if (!command.trim()) throw Object.assign(new Error("command is required"), { status: 400 });
  if (command.length > BOT_COMMAND_MAX_LENGTH) throw Object.assign(new Error("command is too long"), { status: 400 });
  const env = botCommandEnvironment(input.env ?? process.env);
  const shell = await loginShell(env);
  const seconds = commandSeconds(input.timeoutSeconds);
  input.signal?.throwIfAborted();
  const child = spawn(shell, ["-lc", command], { cwd: input.cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  input.onEvent?.({ kind: "start", command });
  const captured = { stdout: "", stderr: "" };
  const capture = (stream: "stdout" | "stderr") => (text: string) => {
    if (captured[stream].length < CAPTURE_LIMIT) captured[stream] += text;
    input.onEvent?.({ kind: "output", data: text });
  };
  child.stdout.setEncoding("utf8").on("data", capture("stdout"));
  child.stderr.setEncoding("utf8").on("data", capture("stderr"));
  let timedOut = false;
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  let outputGrace: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (child.exitCode !== null || child.signalCode !== null || killTimer) return;
    const group = (signal: NodeJS.Signals) => { try { process.kill(-child.pid!, signal); } catch { child.kill(signal); } };
    group("SIGTERM");
    killTimer = setTimeout(() => group("SIGKILL"), KILL_GRACE_MS);
  };
  const deadline = setTimeout(() => { timedOut = true; stop(); }, seconds * 1000);
  input.signal?.addEventListener("abort", stop, { once: true });
  try {
    const exitCode = await new Promise<number>((resolve, reject) => {
      let status = 1;
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        status = code ?? 128 + (signal ? osConstants.signals[signal] ?? 0 : 0);
        // A job the command left running in the background keeps the output pipes open after the shell exits.
        outputGrace = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, OUTPUT_GRACE_MS);
      });
      child.once("close", () => resolve(status));
    });
    input.onEvent?.({ kind: "end", exitCode, timedOut });
    return { exitCode, stdout: clipExecOutput(captured.stdout), stderr: clipExecOutput(captured.stderr), timedOut };
  } finally {
    clearTimeout(deadline);
    if (killTimer) clearTimeout(killTimer);
    if (outputGrace) clearTimeout(outputGrace);
    input.signal?.removeEventListener("abort", stop);
  }
}

