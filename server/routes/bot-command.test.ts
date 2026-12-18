import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { BotCommandEvent } from "../bot-command.ts";
import { createBotCommandRoutes, type BotCommandRouteDeps } from "./bot-command.ts";
import { PASS, type RouteContext } from "./table.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const posix = process.platform === "win32" ? it.skip : it;

function call(deps: Partial<BotCommandRouteDeps>, body: Record<string, unknown>, opts: { path?: string; bot?: { id: string; name: string; cwd?: string } } = {}) {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), "bot-command-route-")));
  dirs.push(dataDir);
  const shown: Array<[string, BotCommandEvent]> = [];
  const routes = createBotCommandRoutes({
    available: true, dataDir, ownsThread: (botId, threadId) => botId === "scout" && threadId === "t1", engineHasShell: () => false,
    show: (bot, event) => shown.push([bot.id, event]), ...deps,
  });
  const res = Object.assign(new EventEmitter(), { writableEnded: false });
  let answer: { status: number; body: Record<string, unknown> } | undefined;
  const json = ((_res: unknown, status: number, sent: Record<string, unknown>) => { answer = { status, body: sent }; res.writableEnded = true; }) as unknown as RouteContext["json"];
  const handler = routes({ bot: opts.bot ?? { id: "scout", name: "Scout" }, threadId: "t1", readBody: async () => body });
  const ctx = { res, path: opts.path ?? "/api/internal/run-command", method: "POST", json } as unknown as RouteContext;
  return handler(ctx).then((out) => ({ out, answer, shown, dataDir }));
}

describe("POST /api/internal/run-command", () => {
  it("leaves other routes alone", async () => {
    expect((await call({}, {}, { path: "/api/internal/vm-exec" })).out).toBe(PASS);
  });

  it("refuses a conversation the bot does not own", async () => {
    const { answer } = await call({}, { command: "true" }, { bot: { id: "atlas", name: "Atlas" } });
    expect(answer?.status).toBe(403);
  });

  it("refuses outside the desktop app, for an engine with its own shell, and for a missing engine", async () => {
    for (const deps of [{ available: false }, { engineHasShell: () => true }, { engineHasShell: () => undefined }]) {
      const { answer, shown } = await call(deps, { command: "true" });
      expect(answer?.status).toBe(409);
      expect(shown).toEqual([]);
    }
  });

  it("judges the engine of this conversation, not the bot's default", async () => {
    const asked: string[] = [];
    await call({ engineHasShell: (_bot, threadId) => { asked.push(threadId); return true; } }, { command: "true" });
    expect(asked).toEqual(["t1"]);
  });

  posix("runs in the bot's own folder and shows the command on that bot's Terminal tab", async () => {
    const { answer, shown, dataDir } = await call({}, { command: "pwd" });
    expect(answer).toEqual({ status: 200, body: { exitCode: 0, stdout: `${join(dataDir, "task-workspaces", "scout")}\n`, stderr: "", timedOut: false } });
    expect(shown.map(([botId, event]) => [botId, event.kind])).toEqual([["scout", "start"], ["scout", "output"], ["scout", "end"]]);
  });

  posix("runs in the bot's working folder when it has one, and refuses one that is gone", async () => {
    const project = realpathSync(mkdtempSync(join(tmpdir(), "bot-command-project-")));
    dirs.push(project);
    expect((await call({}, { command: "pwd" }, { bot: { id: "scout", name: "Scout", cwd: project } })).answer?.body.stdout).toBe(`${project}\n`);
    expect((await call({}, { command: "pwd" }, { bot: { id: "scout", name: "Scout", cwd: join(project, "gone") } })).answer?.status).toBe(409);
  });

  it("answers a bad command with its status", async () => {
    expect((await call({}, { command: "" })).answer?.status).toBe(400);
  });
});
