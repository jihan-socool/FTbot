import { constants } from "node:fs";
import { access, chmod, mkdir, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import localOriginModule from "./local-origin.cjs";

export const TERMINAL_SCROLLBACK_LIMIT = 512 * 1024;
export const TERMINAL_INPUT_LIMIT = 64 * 1024;
export const TERMINAL_OUTPUT_LIMIT = 256 * 1024;
const OUTPUT_FLUSH_MS = 16;
const KILL_GRACE_MS = 1_000;
const LINE_START_SEARCH = 8 * 1024;
const BOT_ID = /^[A-Za-z0-9_-]{1,120}$/;

const BLOCKED_VARIABLES = new Set([
  "PORT", "TMUX", "TMUX_PANE", "STY", "WINDOW", "ZELLIJ", "ZELLIJ_SESSION_NAME", "ZELLIJ_PANE_ID",
  "TERM_PROGRAM_VERSION", "TERM_SESSION_ID", "COLUMNS", "LINES",
]);
const BLOCKED_PREFIXES = ["ELECTRON_", "OMB_", "FTBOT_"];

export class BotTerminalError extends Error {
  constructor(code) {
    super(code === "no-folder" ? "This bot's folder is not on this computer." : "The terminal could not start.");
    this.code = code;
  }
}

export function shellEnvironment(source) {
  const environment = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || BLOCKED_VARIABLES.has(name)) continue;
    if (BLOCKED_PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
    environment[name] = value;
  }
  environment.TERM = "xterm-256color";
  environment.COLORTERM = "truecolor";
  environment.TERM_PROGRAM = "FTbot";
  return environment;
}

export function shellCandidates(platform, environment) {
  if (platform === "win32") {
    const root = environment.SystemRoot?.trim() || environment.windir?.trim() || "C:\\Windows";
    return [
      { file: path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), args: ["-NoLogo"] },
      { file: environment.ComSpec?.trim() || path.win32.join(root, "System32", "cmd.exe"), args: [] },
    ];
  }
  const files = [environment.SHELL?.trim(), "/bin/zsh", "/bin/bash", "/bin/sh"].filter((file) => Boolean(file?.startsWith("/")));
  return [...new Set(files)].map((file) => ({ file, args: ["-l"] }));
}

function isLowSurrogate(text, index) {
  const code = text.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff;
}

export function scrollbackTail(data, limit = TERMINAL_SCROLLBACK_LIMIT) {
  if (data.length <= limit) return data;
  const cut = data.length - limit;
  const start = isLowSurrogate(data, cut) ? cut + 1 : cut;
  const line = data.indexOf("\n", start);
  return line === -1 || line - start > LINE_START_SEARCH ? data.slice(start) : data.slice(line + 1);
}

export function homeRelative(folder, home = os.homedir()) {
  if (folder === home) return "~";
  return folder.startsWith(home + path.sep) ? `~${folder.slice(home.length)}` : folder;
}

const integerIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export function decodeSize(value) {
  if (!value || typeof value !== "object" || !BOT_ID.test(String(value.botId)) || !integerIn(value.cols, 2, 1_000) || !integerIn(value.rows, 1, 500)) {
    throw new Error("Invalid terminal size.");
  }
  return { botId: value.botId, cols: value.cols, rows: value.rows };
}

export function decodeWrite(value) {
  if (!value || typeof value !== "object" || !BOT_ID.test(String(value.botId)) || typeof value.data !== "string" || value.data.length > TERMINAL_INPUT_LIMIT) {
    throw new Error("Invalid terminal input.");
  }
  return { botId: value.botId, data: value.data };
}

/** The packaged app ships node-pty outside ASAR in Resources/node-pty (scripts/prepare-node-pty.mjs). */
export function loadNodePty({ packaged, resourcesPath, platform = process.platform }) {
  const from = packaged ? path.join(resourcesPath, "node-pty", "index.cjs") : import.meta.url;
  const require = createRequire(from);
  const nodePty = require("@lydell/node-pty");
  if (platform !== "darwin") return Promise.resolve(nodePty);
  const helper = require.resolve(`@lydell/node-pty-darwin-${process.arch}/spawn-helper`).replace("app.asar", "app.asar.unpacked");
  return stat(helper)
    .then(({ mode }) => ((mode & 0o111) === 0o111 ? undefined : chmod(helper, mode | 0o755)))
    .catch(() => undefined)
    .then(() => nodePty);
}

const usable = (file) => access(file, constants.X_OK).then(() => true, () => false);

const controlCharacter = (code) => (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f);
const plain = (value, limit) => (typeof value === "string"
  ? Array.from(value.slice(0, limit), (char) => (controlCharacter(char.codePointAt(0)) ? " " : char)).join("")
  : "");
const terminalLines = (text) => text.replace(/\r?\n/g, "\r\n");
// Security: a bot's command output shares the Terminal tab with the person's own shell. xterm answers a query
// (cursor position, device attributes, DECRQSS, colours) by typing into that shell, and other sequences move the cursor
// over its prompt, switch character sets or reach the clipboard. Only colour (SGR) and line control stay; a sequence cut
// off at a chunk's end is dropped or, past its ESC, shows as text.
// oxlint-disable-next-line no-control-regex -- these match terminal control sequences on purpose
const ESCAPE_SEQUENCE = /\u001b\[[0-?]*[ -/]*[@-~]|\u009b[0-?]*[ -/]*[@-~]|(?:\u001b[\]PX^_]|[\u0090\u0098\u009d-\u009f])[^\u0007\u001b\u009c]*(?:\u0007|\u001b\\|\u009c)|\u001b[ -/]*[0-~]/g;
// oxlint-disable-next-line no-control-regex -- these match terminal control sequences on purpose
const COLOUR = /^\u001b\[[0-9;:]*m$/;
// oxlint-disable-next-line no-control-regex -- these match terminal control sequences on purpose
const OUTPUT_CONTROL = /[\u0000-\u0007\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
// oxlint-disable-next-line no-control-regex -- these match terminal control sequences on purpose
const LONE_ESCAPE = /\u001b(?!\[[0-9;:]*m)/g;
const outputText = (data) => data.replace(ESCAPE_SEQUENCE, (sequence) => (COLOUR.test(sequence) ? sequence : ""))
  .replace(LONE_ESCAPE, "").replace(OUTPUT_CONTROL, (char) => (char === "\u001b" ? char : ""));

/** A command a chat-only bot ran through run_command (server/bot-command.ts), as lines for its Terminal tab. */
export function botCommandText(message, atLineStart = true) {
  if (!message || typeof message !== "object" || !BOT_ID.test(String(message.botId))) return null;
  const { event } = message;
  const name = plain(message.botName, 80).trim() || "bot";
  const newline = atLineStart ? "" : "\r\n";
  if (event?.kind === "start" && typeof event.command === "string") {
    return `${newline}\r\n\x1b[1;36m${name}\x1b[0m\x1b[2m $\x1b[0m ${terminalLines(plain(event.command.replace(/\r?\n/g, "\u2028"), 4_000)).replace(/\u2028/g, "\r\n  ")}\r\n`;
  }
  if (event?.kind === "output" && typeof event.data === "string") return terminalLines(outputText(event.data.slice(0, TERMINAL_OUTPUT_LIMIT)));
  if (event?.kind === "end" && Number.isInteger(event.exitCode)) {
    return `${newline}\x1b[2m${name} \u00b7 exit ${event.exitCode}${event.timedOut === true ? " (time limit)" : ""}\x1b[0m\r\n`;
  }
  return null;
}

export function createBotTerminals({ loadPty, bots, dataDir, platform = process.platform, environment = process.env, log = () => {} }) {
  const shells = new Map();
  const outputs = new Map();
  const listeners = new Set();
  let nodePty = null;

  const send = (channel, payload) => { for (const listener of listeners) listener(channel, payload); };

  const flush = (botId) => {
    const output = outputs.get(botId);
    if (!output) return;
    if (output.timer) clearTimeout(output.timer);
    output.timer = null;
    const { pending } = output;
    if (!pending) return;
    output.pending = "";
    output.data = scrollbackTail(output.data + pending);
    for (let start = 0; start < pending.length; start += TERMINAL_OUTPUT_LIMIT) {
      output.seq += 1;
      send("output", { botId, data: pending.slice(start, start + TERMINAL_OUTPUT_LIMIT), seq: output.seq });
    }
  };

  const append = (botId, data) => {
    let output = outputs.get(botId);
    if (!output) {
      output = { data: "", seq: 0, pending: "", timer: null };
      outputs.set(botId, output);
    }
    output.pending += data;
    if (output.pending.length >= TERMINAL_OUTPUT_LIMIT) flush(botId);
    else output.timer ??= setTimeout(() => flush(botId), OUTPUT_FLUSH_MS);
  };

  const forgetOutput = (botId) => {
    const output = outputs.get(botId);
    if (output?.timer) clearTimeout(output.timer);
    outputs.delete(botId);
  };

  const atLineStart = new Map();
  const receive = (message) => {
    if (message?.type !== "ftbot:bot-command") return false;
    const text = botCommandText(message, atLineStart.get(message.botId) ?? true);
    if (text) {
      atLineStart.set(message.botId, text.endsWith("\n"));
      append(message.botId, text);
    }
    return true;
  };

  const snapshot = (botId, shell) => {
    flush(botId);
    const output = outputs.get(botId);
    return { botId, cwd: homeRelative(shell.cwd), data: output?.data ?? "", seq: output?.seq ?? 0, running: shell.running };
  };

  const end = async (shell) => {
    if (!shell.running) return;
    if (platform === "win32") {
      try { shell.pty.kill(); } catch { }
      return;
    }
    try { shell.pty.kill("SIGHUP"); } catch { }
    let timer;
    const ended = await Promise.race([shell.exited.then(() => true), new Promise((resolve) => { timer = setTimeout(() => resolve(false), KILL_GRACE_MS); })]);
    clearTimeout(timer);
    if (!ended && shell.running) {
      try { shell.pty.kill("SIGKILL"); } catch { }
    }
  };

  const close = async (botId) => {
    const shell = shells.get(botId);
    shells.delete(botId);
    forgetOutput(botId);
    atLineStart.delete(botId);
    if (shell) await end(shell);
  };

  const folderOf = async (bot) => {
    const chosen = typeof bot.cwd === "string" && bot.cwd.trim() ? bot.cwd : null;
    if (chosen) {
      const details = await stat(chosen).catch(() => null);
      if (!details?.isDirectory()) throw new BotTerminalError("no-folder");
      return chosen;
    }
    const root = dataDir();
    if (!root) throw new BotTerminalError("no-folder");
    const own = path.join(root, "task-workspaces", bot.id);
    await mkdir(own, { recursive: true, mode: 0o700 }).catch(() => { throw new BotTerminalError("no-folder"); });
    return own;
  };

  const start = (pty, command, botId, cwd, size) => {
    const process = pty.spawn(command.file, command.args, { name: "xterm-256color", cols: size.cols, rows: size.rows, cwd, env: shellEnvironment(environment) });
    let markExited = () => {};
    const exited = new Promise((resolve) => { markExited = resolve; });
    const shell = { pty: process, cwd, running: true, exited };
    shells.set(botId, shell);
    process.onData((data) => { if (shells.get(botId) === shell) append(botId, data); });
    process.onExit(({ exitCode }) => {
      shell.running = false;
      markExited();
      if (shells.get(botId) !== shell) return;
      flush(botId);
      send("exit", { botId, exitCode });
    });
    return shell;
  };

  const open = async ({ botId, cols, rows }) => {
    const list = await bots().catch((error) => {
      log(`bots could not be listed: ${error?.message ?? error}`);
      return null;
    });
    if (list) {
      const present = new Set(list.map((bot) => bot.id));
      for (const id of new Set([...shells.keys(), ...outputs.keys()])) if (!present.has(id)) void close(id);
    }
    const running = shells.get(botId);
    if (running?.running) {
      running.pty.resize(cols, rows);
      return snapshot(botId, running);
    }
    if (!list) throw new BotTerminalError("failed");
    const bot = list.find((candidate) => candidate.id === botId);
    if (!bot) throw new BotTerminalError("no-folder");
    const cwd = await folderOf(bot);
    let pty;
    try {
      nodePty ??= loadPty();
      pty = await nodePty;
    } catch (error) {
      nodePty = null;
      log(`terminal library could not load: ${error?.message ?? error}`);
      throw new BotTerminalError("failed");
    }
    let command = null;
    for (const candidate of shellCandidates(platform, environment)) {
      if (platform === "win32" || (await usable(candidate.file))) { command = candidate; break; }
    }
    if (!command) throw new BotTerminalError("failed");
    const current = shells.get(botId);
    if (current?.running) return snapshot(botId, current);
    if (current) forgetOutput(botId);
    try {
      return snapshot(botId, start(pty, command, botId, cwd, { cols, rows }));
    } catch (error) {
      log(`terminal shell could not start: ${error?.message ?? error}`);
      throw new BotTerminalError("failed");
    }
  };

  const write = ({ botId, data }) => {
    const shell = shells.get(botId);
    if (shell?.running) shell.pty.write(data);
  };

  const resize = ({ botId, cols, rows }) => {
    const shell = shells.get(botId);
    if (shell?.running) shell.pty.resize(cols, rows);
  };

  const dispose = () => Promise.all([...shells.keys()].map((botId) => close(botId))).then(() => undefined);

  const subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  return { open, write, resize, close, dispose, subscribe, receive };
}

export function localMainFrameSender(event) {
  const frame = event?.senderFrame;
  const mainFrame = event?.sender?.mainFrame;
  const mainFrameSent = Boolean(frame && mainFrame && frame.processId === mainFrame.processId && frame.routingId === mainFrame.routingId);
  return mainFrameSent && localOriginModule.isLocalSender(event);
}

/** Only this computer's own page, from its main frame, reaches a shell. */
export function registerBotTerminalIpc({ ipcMain, terminals, allowed = localMainFrameSender }) {
  const subscribers = new Set();
  terminals.subscribe((channel, payload) => {
    for (const contents of subscribers) {
      if (contents.isDestroyed()) subscribers.delete(contents);
      else contents.send(`bot-terminal:${channel}`, payload);
    }
  });
  const guard = (handler) => async (event, value) => {
    if (!allowed(event)) throw new Error("The terminal is only available in this computer's FTbot window");
    try {
      return await handler(event, value);
    } catch (error) {
      throw new Error(error instanceof BotTerminalError ? `bot-terminal:${error.code}` : "bot-terminal:failed");
    }
  };
  ipcMain.handle("bot-terminal:open", guard((event, value) => {
    const size = decodeSize(value);
    subscribers.add(event.sender);
    return terminals.open(size);
  }));
  ipcMain.handle("bot-terminal:write", guard((_event, value) => terminals.write(decodeWrite(value))));
  ipcMain.handle("bot-terminal:resize", guard((_event, value) => terminals.resize(decodeSize(value))));
}
