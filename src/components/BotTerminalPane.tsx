import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";

const INPUT_CHUNK = 64 * 1024;

type Status = { kind: "starting" } | { kind: "running" } | { kind: "exited"; code: number } | { kind: "failed"; noFolder: boolean };

function cssColor(styles: CSSStyleDeclaration, name: string, fallback: string): string {
  return styles.getPropertyValue(name).trim() || fallback;
}

function terminalTheme(): ITheme {
  const styles = getComputedStyle(document.documentElement);
  const ink = cssColor(styles, "--color-ink", "#f5f5f5");
  return {
    background: cssColor(styles, "--color-panel", "#0e0e0e"),
    foreground: ink,
    cursor: ink,
    cursorAccent: cssColor(styles, "--color-panel", "#0e0e0e"),
    selectionBackground: `color-mix(in srgb, ${cssColor(styles, "--color-accent", "#1084fe")} 35%, transparent)`,
  };
}

function inputChunks(data: string): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < data.length) {
    let end = Math.min(start + INPUT_CHUNK, data.length);
    const code = data.charCodeAt(end - 1);
    if (end < data.length && code >= 0xd800 && code <= 0xdbff) end -= 1;
    chunks.push(data.slice(start, end));
    start = end;
  }
  return chunks;
}

export function BotTerminalPane({ botId, botName }: { botId: string; botName: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<Status>({ kind: "starting" });
  const [cwd, setCwd] = useState("");
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const bridge = window.ogb?.botTerminal;
    const host = hostRef.current;
    if (!bridge || !host) return;
    const styles = getComputedStyle(document.documentElement);
    const terminal = new Terminal({
      allowProposedApi: false,
      cursorBlink: true,
      fontFamily: cssColor(styles, "--font-mono", "ui-monospace, Menlo, monospace"),
      fontSize: 12,
      scrollback: 5_000,
      theme: terminalTheme(),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host);
    try { fit.fit(); } catch { }
    let disposed = false;
    let seq = 0;
    let opened = false;
    let replaying = false;
    const pending: { data: string; seq: number }[] = [];
    let writes = Promise.resolve();
    const send = (data: string) => {
      for (const chunk of inputChunks(data)) writes = writes.then(() => bridge.write(botId, chunk)).catch(() => undefined);
    };
    const show = (output: { data: string; seq: number }) => {
      if (output.seq <= seq) return;
      seq = output.seq;
      terminal.write(output.data);
    };
    const stopOutput = bridge.onOutput((output) => {
      if (output.botId !== botId) return;
      if (opened) show(output);
      else pending.push(output);
    });
    const stopExit = bridge.onExit((exit) => {
      if (exit.botId === botId && !disposed) setStatus({ kind: "exited", code: exit.exitCode });
    });
    const input = terminal.onData((data) => {
      if (!replaying) send(data);
    });
    const resize = terminal.onResize((size) => {
      if (opened) void bridge.resize(botId, size).catch(() => undefined);
    });
    const observer = new ResizeObserver(() => {
      try { fit.fit(); } catch { }
    });
    observer.observe(host);
    const themeObserver = new MutationObserver(() => { terminal.options.theme = terminalTheme(); });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    setStatus({ kind: "starting" });
    bridge.open(botId, { cols: terminal.cols, rows: terminal.rows }).then((snapshot) => {
      if (disposed) return;
      opened = true;
      setCwd(snapshot.cwd);
      terminal.reset();
      replaying = true;
      terminal.write(snapshot.data, () => { replaying = false; });
      seq = snapshot.seq;
      for (const output of pending.splice(0)) show(output);
      setStatus(snapshot.running ? { kind: "running" } : { kind: "exited", code: 0 });
      terminal.focus();
    }, (error: unknown) => {
      if (disposed) return;
      setStatus({ kind: "failed", noFolder: String(error).includes("bot-terminal:no-folder") });
    });
    return () => {
      disposed = true;
      stopOutput();
      stopExit();
      input.dispose();
      resize.dispose();
      observer.disconnect();
      themeObserver.disconnect();
      terminal.dispose();
    };
  }, [botId, generation]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 pb-4 pt-2">
      <div className="flex min-h-7 items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-secondary" title={cwd} data-testid="bot-terminal-cwd">{cwd}</span>
        {(status.kind === "exited" || status.kind === "failed") && (
          <button
            type="button"
            onClick={() => setGeneration((value) => value + 1)}
            className="flex items-center gap-1.5 rounded-full bg-raised px-3 py-1 text-[12px] text-ink hover:bg-raised-hover"
          >
            <RotateCcw size={12} /> {t("computer.terminal.restart")}
          </button>
        )}
      </div>
      {status.kind === "exited" && (
        <p role="status" className="text-[12px] text-ink-secondary">{t("computer.terminal.exited", { code: String(status.code) })}</p>
      )}
      {status.kind === "failed" && (
        <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger">
          {t(status.noFolder ? "computer.terminal.noFolder" : "computer.terminal.failed")}
        </div>
      )}
      <div
        ref={hostRef}
        role="group"
        aria-label={t("computer.terminal.label", { name: botName })}
        data-testid="bot-terminal"
        className="min-h-0 flex-1 overflow-hidden rounded-xl bg-panel p-2"
      />
    </div>
  );
}
