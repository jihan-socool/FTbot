// @vitest-environment happy-dom
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";

const xterm = vi.hoisted(() => ({ terminals: [] as { written: string[]; input?: (data: string) => void; resets: number; disposed: boolean }[] }));

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    state = { written: [] as string[], resets: 0, disposed: false, input: undefined as ((data: string) => void) | undefined };
    constructor() { xterm.terminals.push(this.state); }
    loadAddon() {}
    open() {}
    focus() {}
    reset() { this.state.resets += 1; this.state.written = []; }
    write(data: string, done?: () => void) {
      this.state.written.push(data);
      if (data.includes("\x1b[c")) this.state.input?.("\x1b[?1;2c");
      done?.();
    }
    onData(cb: (data: string) => void) { this.state.input = cb; return { dispose: () => {} }; }
    onResize() { return { dispose: () => {} }; }
    dispose() { this.state.disposed = true; }
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

const { BotTerminalPane } = await import("./BotTerminalPane");

type Output = { botId: string; data: string; seq: number };
let root: Root;
let host: HTMLDivElement;
let outputListeners: ((output: Output) => void)[];
let exitListeners: ((exit: { botId: string; exitCode: number }) => void)[];
const bridge = {
  open: vi.fn(),
  write: vi.fn(async () => undefined),
  resize: vi.fn(async () => undefined),
  onOutput: (cb: (output: Output) => void) => { outputListeners.push(cb); return () => { outputListeners = outputListeners.filter((x) => x !== cb); }; },
  onExit: (cb: (exit: { botId: string; exitCode: number }) => void) => { exitListeners.push(cb); return () => {}; },
};

beforeEach(() => {
  setLocale("en");
  xterm.terminals.length = 0;
  outputListeners = [];
  exitListeners = [];
  bridge.open.mockReset();
  bridge.write.mockClear();
  window.ogb = { botTerminal: bridge } as unknown as NonNullable<Window["ogb"]>;
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete window.ogb;
});

const render = async (botId = "scout") => {
  await act(async () => { root.render(createElement(BotTerminalPane, { botId, botName: "Scout" })); });
};

describe("bot terminal pane", () => {
  it("shows the bot's scrollback and folder, then live output and typed input", async () => {
    bridge.open.mockResolvedValue({ botId: "scout", cwd: "~/work", data: "old\r\n", seq: 2, running: true });
    await render();
    expect(bridge.open).toHaveBeenCalledWith("scout", { cols: 80, rows: 24 });
    expect(host.querySelector("[data-testid=bot-terminal-cwd]")?.textContent).toBe("~/work");
    expect(host.querySelector("[data-testid=bot-terminal]")?.getAttribute("aria-label")).toBe("Terminal for Scout");
    const terminal = xterm.terminals[0]!;
    expect(terminal.written).toEqual(["old\r\n"]);
    act(() => {
      for (const listener of outputListeners) {
        listener({ botId: "scout", data: "stale", seq: 2 });
        listener({ botId: "atlas", data: "other", seq: 3 });
        listener({ botId: "scout", data: "new", seq: 3 });
      }
    });
    expect(terminal.written).toEqual(["old\r\n", "new"]);
    terminal.input?.("ls\r");
    await act(async () => {});
    expect(bridge.write).toHaveBeenCalledWith("scout", "ls\r");
  });

  it("does not send the terminal's answers to queries in replayed scrollback", async () => {
    bridge.open.mockResolvedValue({ botId: "scout", cwd: "~", data: "\x1b[c", seq: 1, running: true });
    await render();
    await act(async () => {});
    expect(bridge.write).not.toHaveBeenCalled();
    xterm.terminals[0]!.input?.("a");
    await act(async () => {});
    expect(bridge.write).toHaveBeenCalledWith("scout", "a");
  });

  it("offers a restart when the shell exits", async () => {
    bridge.open.mockResolvedValue({ botId: "scout", cwd: "~", data: "", seq: 0, running: true });
    await render();
    act(() => { for (const listener of exitListeners) listener({ botId: "scout", exitCode: 1 }); });
    expect(host.textContent).toContain("The shell exited with code 1.");
    const restart = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("Restart"))!;
    await act(async () => { restart.click(); });
    expect(bridge.open).toHaveBeenCalledTimes(2);
    expect(xterm.terminals[0]!.disposed).toBe(true);
  });

  it("says when the bot's folder is not on this computer", async () => {
    bridge.open.mockRejectedValue(new Error("Error invoking remote method 'bot-terminal:open': Error: bot-terminal:no-folder"));
    await render();
    expect(host.querySelector("[role=alert]")?.textContent).toBe("This bot's folder is not on this computer.");
  });
});
