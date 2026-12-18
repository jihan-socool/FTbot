import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  TERMINAL_INPUT_LIMIT, botCommandText, createBotTerminals, decodeSize, decodeWrite, homeRelative, registerBotTerminalIpc, scrollbackTail, shellCandidates, shellEnvironment,
} from "./bot-terminals.mjs";

const POSIX_SHELL = { skip: process.platform === "win32" && "the fake shell is /bin/sh, which a Windows host does not have" };

function fakePty() {
  const spawned = [];
  const pty = {
    spawn(file, args, options) {
      const listeners = { data: [], exit: [] };
      const process = {
        file, args, options, written: [], sizes: [], killed: [],
        onData: (cb) => listeners.data.push(cb),
        onExit: (cb) => listeners.exit.push(cb),
        write: (data) => process.written.push(data),
        resize: (cols, rows) => process.sizes.push([cols, rows]),
        kill: (signal) => { process.killed.push(signal); process.exit(0); },
        emit: (data) => listeners.data.forEach((cb) => cb(data)),
        exit: (exitCode) => listeners.exit.splice(0).forEach((cb) => cb({ exitCode })),
      };
      spawned.push(process);
      return process;
    },
  };
  return { pty, spawned };
}

function setup({ bots = [{ id: "scout" }, { id: "atlas" }], platform = "linux" } = {}) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "bot-terminals-"));
  const { pty, spawned } = fakePty();
  const list = { bots };
  const events = [];
  const terminals = createBotTerminals({
    loadPty: () => Promise.resolve(pty),
    bots: async () => list.bots,
    dataDir: () => dataDir,
    platform,
    environment: { SHELL: "/bin/sh", PATH: "/usr/bin", PORT: "3000", ELECTRON_RUN_AS_NODE: "1", OMB_SECRET: "x", HOME: "/home/me" },
  });
  terminals.subscribe((channel, payload) => events.push([channel, payload]));
  return { terminals, spawned, list, events, dataDir, cleanup: () => rmSync(dataDir, { recursive: true, force: true }) };
}

test("each bot gets its own shell, started in the bot's own folder", POSIX_SHELL, async (t) => {
  const { terminals, spawned, dataDir, cleanup } = setup();
  t.after(cleanup);
  const scout = await terminals.open({ botId: "scout", cols: 80, rows: 24 });
  const atlas = await terminals.open({ botId: "atlas", cols: 80, rows: 24 });
  assert.equal(spawned.length, 2);
  assert.equal(spawned[0].options.cwd, path.join(dataDir, "task-workspaces", "scout"));
  assert.equal(spawned[1].options.cwd, path.join(dataDir, "task-workspaces", "atlas"));
  assert.ok(statSync(spawned[0].options.cwd).isDirectory());
  assert.equal(scout.running, true);
  assert.equal(atlas.botId, "atlas");
  await terminals.dispose();
});

test("a bot with a working folder starts there; a missing one is refused", POSIX_SHELL, async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), "bot-cwd-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const { terminals, spawned, cleanup } = setup({ bots: [{ id: "scout", cwd: folder }, { id: "gone", cwd: path.join(folder, "missing") }] });
  t.after(cleanup);
  await terminals.open({ botId: "scout", cols: 80, rows: 24 });
  assert.equal(spawned[0].options.cwd, folder);
  await assert.rejects(terminals.open({ botId: "gone", cols: 80, rows: 24 }), { code: "no-folder" });
  await assert.rejects(terminals.open({ botId: "stranger", cols: 80, rows: 24 }), { code: "no-folder" });
  await terminals.dispose();
});

test("reopening keeps the running shell and returns its scrollback", POSIX_SHELL, async (t) => {
  const { terminals, spawned, events, cleanup } = setup();
  t.after(cleanup);
  await terminals.open({ botId: "scout", cols: 80, rows: 24 });
  spawned[0].emit("hello\r\n");
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(events, [["output", { botId: "scout", data: "hello\r\n", seq: 1 }]]);
  const again = await terminals.open({ botId: "scout", cols: 100, rows: 30 });
  assert.equal(spawned.length, 1);
  assert.deepEqual(spawned[0].sizes.at(-1), [100, 30]);
  assert.equal(again.data, "hello\r\n");
  assert.equal(again.seq, 1);
  terminals.write({ botId: "scout", data: "ls\r" });
  assert.deepEqual(spawned[0].written, ["ls\r"]);
  await terminals.dispose();
});

test("an exited shell reports its code and the next open starts a new one", POSIX_SHELL, async (t) => {
  const { terminals, spawned, events, cleanup } = setup();
  t.after(cleanup);
  await terminals.open({ botId: "scout", cols: 80, rows: 24 });
  spawned[0].exit(3);
  assert.deepEqual(events.at(-1), ["exit", { botId: "scout", exitCode: 3 }]);
  await terminals.open({ botId: "scout", cols: 80, rows: 24 });
  assert.equal(spawned.length, 2);
  await terminals.dispose();
});

test("a deleted bot's shell ends at the next open of any terminal, and dispose ends every shell", POSIX_SHELL, async (t) => {
  const { terminals, spawned, list, cleanup } = setup();
  t.after(cleanup);
  await terminals.open({ botId: "scout", cols: 80, rows: 24 });
  await terminals.open({ botId: "atlas", cols: 80, rows: 24 });
  list.bots = [{ id: "atlas" }, { id: "nova" }];
  await terminals.open({ botId: "atlas", cols: 80, rows: 24 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(spawned[0].killed, ["SIGHUP"]);
  assert.equal(spawned.length, 2);
  await terminals.open({ botId: "nova", cols: 80, rows: 24 });
  await terminals.dispose();
  assert.deepEqual(spawned[1].killed, ["SIGHUP"]);
  assert.deepEqual(spawned[2].killed, ["SIGHUP"]);
});

test("the shell does not inherit FTbot's own variables", () => {
  const environment = shellEnvironment({ PATH: "/usr/bin", PORT: "1", ELECTRON_RUN_AS_NODE: "1", OMB_DATA_DIR: "/d", FTBOT_X: "1", COLUMNS: "80", HOME: "/h" });
  assert.deepEqual(environment, { PATH: "/usr/bin", HOME: "/h", TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "FTbot" });
});

test("shells are chosen per platform", () => {
  assert.deepEqual(shellCandidates("darwin", { SHELL: "/bin/zsh" }).map((shell) => shell.file), ["/bin/zsh", "/bin/bash", "/bin/sh"]);
  assert.deepEqual(shellCandidates("linux", { SHELL: "fish" }).map((shell) => shell.file), ["/bin/zsh", "/bin/bash", "/bin/sh"]);
  assert.match(shellCandidates("win32", { SystemRoot: "C:\\Windows" })[0].file, /powershell\.exe$/);
});

test("scrollback keeps whole lines from the end", POSIX_SHELL, () => {
  assert.equal(scrollbackTail("abc", 10), "abc");
  assert.equal(scrollbackTail("one\ntwo\nthree", 9), "three");
  assert.equal(homeRelative("/home/me/work", "/home/me"), "~/work");
  assert.equal(homeRelative("/srv/x", "/home/me"), "/srv/x");
});

test("payloads from the page are checked", () => {
  assert.deepEqual(decodeSize({ botId: "scout", cols: 80, rows: 24 }), { botId: "scout", cols: 80, rows: 24 });
  assert.throws(() => decodeSize({ botId: "../etc", cols: 80, rows: 24 }));
  assert.throws(() => decodeSize({ botId: "scout", cols: 0, rows: 24 }));
  assert.throws(() => decodeSize({ botId: "scout", cols: 80.5, rows: 24 }));
  assert.throws(() => decodeWrite({ botId: "scout", data: "x".repeat(TERMINAL_INPUT_LIMIT + 1) }));
  assert.throws(() => decodeWrite({ botId: "scout", data: 1 }));
});

test("only an allowed sender reaches the shell, and output goes to the pages that opened one", async () => {
  const handlers = new Map();
  const calls = [];
  let listener;
  const terminals = {
    subscribe: (cb) => { listener = cb; },
    open: async (size) => { calls.push(["open", size]); return { botId: size.botId }; },
    write: (input) => { calls.push(["write", input]); },
    resize: (size) => { calls.push(["resize", size]); },
  };
  registerBotTerminalIpc({ ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) }, terminals, allowed: (event) => event.local });
  const sent = [];
  const page = { local: true, sender: { isDestroyed: () => false, send: (...args) => sent.push(args) } };
  await assert.rejects(handlers.get("bot-terminal:open")({ local: false, sender: page.sender }, { botId: "scout", cols: 80, rows: 24 }), /only available/);
  await assert.rejects(handlers.get("bot-terminal:write")(page, { botId: "scout", data: 5 }), /bot-terminal:failed/);
  await handlers.get("bot-terminal:open")(page, { botId: "scout", cols: 80, rows: 24 });
  await handlers.get("bot-terminal:write")(page, { botId: "scout", data: "pwd\r" });
  listener("output", { botId: "scout", data: "x", seq: 1 });
  assert.deepEqual(calls, [["open", { botId: "scout", cols: 80, rows: 24 }], ["write", { botId: "scout", data: "pwd\r" }]]);
  assert.deepEqual(sent, [["bot-terminal:output", { botId: "scout", data: "x", seq: 1 }]]);
});

test("a bot's run_command shows in its own Terminal tab, without a shell and apart from other bots", async (t) => {
  const { terminals, spawned, events, cleanup } = setup();
  t.after(cleanup);
  const command = (event) => terminals.receive({ type: "ftbot:bot-command", botId: "scout", botName: "Scout", event });
  assert.equal(command({ kind: "start", command: "ls\n\u001b[2Jpwd" }), true);
  command({ kind: "output", data: "a.txt\nb.txt" });
  command({ kind: "end", exitCode: 0, timedOut: false });
  assert.equal(terminals.receive({ type: "other" }), false);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(spawned.length, 0);
  const shown = events.map(([, payload]) => payload.data).join("");
  assert.equal(shown, "\r\n\u001b[1;36mScout\u001b[0m\u001b[2m $\u001b[0m ls\r\n   [2Jpwd\r\na.txt\r\nb.txt\r\n\u001b[2mScout \u00b7 exit 0\u001b[0m\r\n");
  assert.ok(events.every(([, payload]) => payload.botId === "scout"));
  const opened = await terminals.open({ botId: "scout", cols: 80, rows: 24 });
  assert.equal(opened.data, shown);
  assert.equal(spawned.length, 1);
  assert.deepEqual(spawned[0].written, []);
  const other = await terminals.open({ botId: "atlas", cols: 80, rows: 24 });
  assert.equal(other.data, "");
  await terminals.dispose();
});

test("run_command messages for an unknown bot id or event are dropped", () => {
  assert.equal(botCommandText({ botId: "../x", event: { kind: "output", data: "x" } }), null);
  assert.equal(botCommandText({ botId: "scout", event: { kind: "end", exitCode: "0" } }), null);
  assert.equal(botCommandText({ botId: "scout", botName: "S", event: { kind: "end", exitCode: 124, timedOut: true } }, false), "\r\n\u001b[2mS \u00b7 exit 124 (time limit)\u001b[0m\r\n");
});

test("a bot command's output shows as text and colour only: nothing in it can query the terminal, move the cursor or reach the clipboard", () => {
  const shown = (data) => botCommandText({ botId: "scout", event: { kind: "output", data } });
  // Queries xterm would answer into the person's shell: cursor position, device attributes, DECRQSS, a colour query.
  assert.equal(shown("a\u001b[6nb\u001b[cc\u001b[>0cd\u001bP$qm\u001b\\e\u001b]11;?\u0007f"), "abcdef");
  // Cursor moves, clearing, the alternate screen, a window title, OSC 52 clipboard and 8-bit CSI.
  assert.equal(shown("x\u001b[2J\u001b[H\u001b[?1049h\u001b]0;title\u0007\u001b]52;c;aGk=\u001b\\\u009b6ny"), "xy");
  // Shift-out (another character set), a bell, and a sequence cut off at the end of a chunk.
  assert.equal(shown("p\u000eq\u0007r\u001b["), "pqr");
  assert.equal(shown("\u001b[1;31mred\u001b[0m\tdone\r\n50%\r100%\b"), "\u001b[1;31mred\u001b[0m\tdone\r\n50%\r100%\b");
});

test("output full of unclosed OSC sequences is filtered in linear time", () => {
  const data = "\u001b]0;".repeat(65536);
  const started = performance.now();
  const shown = botCommandText({ botId: "scout", event: { kind: "output", data } });
  assert.ok(performance.now() - started < 1000);
  assert.equal(shown, "0;".repeat(65536));
});
