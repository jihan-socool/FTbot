// run_command end to end: an isolated desktop-mode server, an offline chat-completions provider that asks for one
// command per turn, and the harness's own approval cards. Every command is harmless and writes only inside the
// launcher's disposable data directory.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchVerificationServer, runControlOmb, type VerificationServer } from "../scripts/control-omb.ts";
import { isTitleCall } from "./testing/title-call.ts";

type ChatRequest = { messages: Array<{ role: string; content?: string }>; tools?: Array<{ function: { name: string } }> };

const KEY = "synthetic-run-command-key";
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** The provider: each turn's first reply calls run_command with `next.command`, the second reports the result. */
function provider() {
  const requests: ChatRequest[] = [];
  const next = { command: "true", timeout: undefined as number | undefined };
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) { res.writeHead(401).end(); return; }
    if (req.url === "/v1/models") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [{ id: "fixture-model" }] })); return; }
    let body = "";
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body) as ChatRequest;
    if (isTitleCall(request)) { res.writeHead(500).end(); return; }
    requests.push(request);
    const frame = (delta: unknown, finish: string | null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    res.writeHead(200, { "content-type": "text/event-stream" });
    const last = request.messages.at(-1);
    if (last?.role === "tool") { res.end(frame({ content: "Reported." }, "stop") + "data: [DONE]\n\n"); return; }
    const direct = request.tools?.find((tool) => /(^|_)run_command$/.test(tool.function.name))?.function.name;
    // The fixture's server has only node on PATH; the app's server has the person's login PATH.
    const args = { command: `PATH=/usr/bin:/bin; ${next.command}`, ...(next.timeout ? { timeout_seconds: next.timeout } : {}) };
    const call = direct
      ? { name: direct, arguments: JSON.stringify(args) }
      : { name: "agents_use_tool", arguments: JSON.stringify({ name: "run_command", arguments: args }) };
    res.end(frame({ tool_calls: [{ index: 0, id: `call-${requests.length}`, type: "function", function: call }] }, "tool_calls") + "data: [DONE]\n\n");
  });
  return { server, requests, next };
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no fixture address");
  return address.port;
}

async function launch(desktop: boolean, port: number) {
  const owner = randomBytes(32).toString("base64url");
  const realFetch = globalThis.fetch;
  if (desktop) globalThis.fetch = (input, init = {}) => realFetch(input, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), "x-ftbot-desktop-owner": owner } });
  const fixture = await launchVerificationServer(desktop ? { ...process.env, OMB_TEST_DESKTOP_OWNER_TOKEN: owner } : process.env);
  const api = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${fixture.info.url}${path}`, { method, headers: { "content-type": "application/json", origin: fixture.info.url }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json() as any;
    expect(response.ok, `${method} ${path}: ${JSON.stringify(result)}`).toBe(true);
    return result;
  };
  const control = (args: string[]) => runControlOmb([...args, "--url", fixture.info.url]) as Promise<any>;
  await api("PATCH", "/api/config", { openaiCompat: { key: KEY, url: `http://127.0.0.1:${port}/v1`, model: "fixture-model" } });
  await api("POST", "/api/instances/openaiCompat/refresh-models", {});
  const newBot = async (name: string, approvalMode: "ask" | "full") => {
    const { bot } = await control(["new-bot", "--name", name]);
    await control(["set-model", "--bot", bot.id, "--instance", "openaiCompat", "--model", "fixture-model"]);
    await api("PATCH", `/api/bots/${bot.id}`, { approvalMode, mcpServers: [] });
    return bot as { id: string; activeTaskId: string };
  };
  const send = async (bot: { id: string; activeTaskId: string }, text = "Run the command.") => {
    expect((await control(["send", "--bot", bot.id, "--task", bot.activeTaskId, "--text", text])).success).toBe(true);
    return control(["wait", "--bot", bot.id, "--task", bot.activeTaskId, "--timeout", "30"]);
  };
  const card = async (bot: { id: string }) => {
    const current = (await api("GET", "/api/bots")).bots.find((item: any) => item.id === bot.id);
    return current.messages.find((message: any) => message.card?.requestId && !message.card.answered)?.card;
  };
  const toolResult = (requests: ChatRequest[]) => requests.at(-1)?.messages.findLast((message) => message.role === "tool")?.content ?? "";
  return { fixture, api, control, newBot, send, card, toolResult, restore: () => { globalThis.fetch = realFetch; } };
}

describe.skipIf(process.platform === "win32")("run_command for a chat-only bot", () => {
  const upstream = provider();
  let port = 0;
  let desktop: Awaited<ReturnType<typeof launch>>;
  let fixture: VerificationServer;
  const file = (name: string) => join(fixture.info.dataDir, name);
  const workspace = (bot: { id: string }) => join(fixture.info.dataDir, "task-workspaces", bot.id);

  beforeAll(async () => {
    port = await listen(upstream.server);
    desktop = await launch(true, port);
    fixture = desktop.fixture;
  }, 120_000);
  afterAll(async () => {
    desktop?.restore();
    await fixture?.close();
    upstream.server.closeAllConnections();
    await new Promise<void>((resolve) => upstream.server.close(() => resolve()));
  });

  it("asks first on Ask: a denied command never runs, an allowed one runs in the bot's own folder and reports exit code and output", async () => {
    const bot = await desktop.newBot("Runner ask", "ask");
    const marker = file("denied-marker");
    upstream.next.command = `touch ${JSON.stringify(marker)}`;
    expect((await desktop.send(bot)).status).toBe("needs-user");
    const denied = await desktop.card(bot);
    expect(JSON.stringify(denied)).toContain("denied-marker");
    await desktop.api("POST", `/api/bots/${bot.id}/respond`, { threadId: bot.activeTaskId, requestId: denied.requestId, behavior: "deny" });
    await desktop.control(["wait", "--bot", bot.id, "--task", bot.activeTaskId, "--timeout", "30"]);
    expect(existsSync(marker)).toBe(false);
    expect(desktop.toolResult(upstream.requests)).toMatch(/denied/i);

    const where = file("allowed-pwd");
    upstream.next.command = `pwd > ${JSON.stringify(where)}; echo to-stdout; echo to-stderr >&2; exit 3`;
    expect((await desktop.send(bot)).status).toBe("needs-user");
    const allowed = await desktop.card(bot);
    await desktop.api("POST", `/api/bots/${bot.id}/respond`, { threadId: bot.activeTaskId, requestId: allowed.requestId, behavior: "allow" });
    await desktop.control(["wait", "--bot", bot.id, "--task", bot.activeTaskId, "--timeout", "30"]);
    expect(readFileSync(where, "utf8").trim()).toBe(workspace(bot));
    const result = desktop.toolResult(upstream.requests);
    expect(result).toContain("exit code 3");
    expect(result).toContain("to-stdout");
    expect(result).toContain("to-stderr");
  }, 120_000);

  it("runs at once on Full access, but the safety floor still refuses, and the app's settings and keys stay out of its environment", async () => {
    const bot = await desktop.newBot("Runner full", "full");
    const env = file("full-env");
    upstream.next.command = `env > ${JSON.stringify(env)}`;
    expect((await desktop.send(bot)).status).toBe("settled");
    const seen = readFileSync(env, "utf8");
    expect(seen).not.toMatch(/^(OMB_|FTBOT_|ELECTRON_)/m);
    expect(seen).not.toContain(KEY);

    // The safety floor is the person's opt-in never-list; Full access does not get past it. `false &&` keeps the
    // command harmless even if the floor let it through.
    await desktop.api("PATCH", "/api/config", { safetyFloor: { enabled: true } });
    const floored = file("floored-marker");
    upstream.next.command = `false && rm -rf / ; touch ${JSON.stringify(floored)}`;
    await desktop.send(bot);
    expect(existsSync(floored)).toBe(false);
    expect(desktop.toolResult(upstream.requests)).toContain("Blocked by the safety floor");
    await desktop.api("PATCH", "/api/config", { safetyFloor: { enabled: false } });
  }, 120_000);

  it("stops the whole command at its time limit, and when the turn is stopped", async () => {
    const bot = await desktop.newBot("Runner limits", "full");
    const timedPid = file("timed-pid");
    upstream.next.command = `sleep 60 & echo $! > ${JSON.stringify(timedPid)}; wait`;
    upstream.next.timeout = 1;
    await desktop.send(bot);
    upstream.next.timeout = undefined;
    expect(desktop.toolResult(upstream.requests)).toContain("ran past its time limit");
    const timed = Number(readFileSync(timedPid, "utf8"));
    await expect.poll(() => alive(timed), { timeout: 5_000 }).toBe(false);

    const stoppedPid = file("stopped-pid");
    upstream.next.command = `sleep 60 & echo $! > ${JSON.stringify(stoppedPid)}; wait`;
    expect((await desktop.control(["send", "--bot", bot.id, "--task", bot.activeTaskId, "--text", "Run it."])).success).toBe(true);
    await expect.poll(() => existsSync(stoppedPid), { timeout: 20_000 }).toBe(true);
    const stopped = Number(readFileSync(stoppedPid, "utf8"));
    expect(alive(stopped)).toBe(true);
    await desktop.control(["interrupt", "--bot", bot.id, "--task", bot.activeTaskId]);
    await expect.poll(() => alive(stopped), { timeout: 5_000 }).toBe(false);
  }, 120_000);

  it("keeps each bot in its own folder", async () => {
    const [a, b] = [await desktop.newBot("Runner A", "full"), await desktop.newBot("Runner B", "full")];
    for (const bot of [a, b]) {
      upstream.next.command = `pwd > ${JSON.stringify(file(`pwd-${bot.id}`))}`;
      await desktop.send(bot);
      expect(readFileSync(file(`pwd-${bot.id}`), "utf8").trim()).toBe(workspace(bot));
    }
    expect(workspace(a)).not.toBe(workspace(b));
  }, 120_000);
});

describe.skipIf(process.platform === "win32")("run_command outside the desktop app", () => {
  it("is not offered to a chat-only bot on a server the desktop app did not start", async () => {
    const upstream = provider();
    const port = await listen(upstream.server);
    const server = await launch(false, port);
    try {
      const bot = await server.newBot("Plain server", "full");
      const marker = join(server.fixture.info.dataDir, "plain-marker");
      upstream.next.command = `touch ${JSON.stringify(marker)}`;
      await server.send(bot);
      expect(upstream.requests[0]?.tools?.some((tool) => /run_command/.test(tool.function.name)) ?? false).toBe(false);
      expect(existsSync(marker)).toBe(false);
    } finally {
      server.restore();
      await server.fixture.close();
      upstream.server.closeAllConnections();
      await new Promise<void>((resolve) => upstream.server.close(() => resolve()));
    }
  }, 120_000);
});
