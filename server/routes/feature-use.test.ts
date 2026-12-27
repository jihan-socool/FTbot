import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { FeatureUseReport } from "../../shared/feature-use.ts";
import { botAbility } from "../bot-abilities.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { toolDetailPreview } from "../tool-summary.ts";
import { createFeatureUseRoutes } from "./feature-use.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

const OWNER = { kind: "loopback", scopes: ["admin", "client"] };
let dataDir: string;
let eventsDir: string;
let routes: RouteHandler;
let clock = 1_000;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "ftbot-feature-use-"));
  eventsDir = join(dataDir, "events");
  mkdirSync(eventsDir);
  clock = 1_000;
  routes = createFeatureUseRoutes({ dataDir, eventsDir, now: () => clock });
});
afterEach(() => removeTempDir(dataDir));

async function ask<T = FeatureUseReport>(method: string, body?: unknown, { auth = OWNER, headers = {}, path = "/api/feature-use" }: { auth?: object; headers?: object; path?: string } = {}) {
  let answer: { status: number; body: unknown } | undefined;
  const json = (_res: unknown, status: number, sent: unknown) => { answer = { status, body: sent }; };
  const out = await routes({ req: { headers }, res: {}, path, method, auth, json, readBody: async () => body } as unknown as RouteContext);
  return { out, status: answer?.status, body: answer?.body as T };
}

let next = 0;
const event = (threadId: string, fields: Record<string, unknown>, at = "2026-12-20T10:00:00.000Z") =>
  appendFileSync(join(eventsDir, `${threadId}.ndjson`), JSON.stringify({ eventId: `e${next++}`, provider: "claude", threadId, turnId: "turn", createdAt: at, ...fields }) + "\n");
const call = (threadId: string, title: string, ok = true, at?: string) => {
  const itemId = `i${next++}`;
  event(threadId, { type: "item.started", itemType: "tool", itemId, title }, at);
  event(threadId, { type: "item.completed", itemType: "tool", itemId, ok }, at);
};

describe("/api/feature-use", () => {
  it("leaves other routes alone", async () => {
    expect((await ask("GET", undefined, { path: "/api/usage" })).out).toBe(PASS);
  });

  it("counts nothing and writes nothing until it is turned on", async () => {
    expect((await ask("POST", { feature: "files" })).body).toEqual({ on: false });
    expect(existsSync(join(dataDir, "feature-use.json"))).toBe(false);
    call("t1", "Bash");
    expect((await ask("GET")).body).toEqual({ here: true, on: false, person: {}, bots: {} });
  });

  it("counts each use with when it last happened, and keeps the counts while it is off", async () => {
    await ask("PUT", { on: true });
    await ask("POST", { feature: "files" });
    clock = 2_000;
    await ask("POST", { feature: "files" });
    await ask("POST", { feature: "settings.ai" });
    const person = { files: { count: 2, lastAt: 2_000 }, "settings.ai": { count: 1, lastAt: 2_000 } };
    expect((await ask("GET")).body).toMatchObject({ on: true, person });
    await ask("PUT", { on: false });
    await ask("POST", { feature: "files" });
    expect((await ask("GET")).body).toMatchObject({ on: false, person });
    if (process.platform !== "win32") expect(statSync(join(dataDir, "feature-use.json")).mode & 0o777).toBe(0o600);
  });

  it("clears the counts and puts them back", async () => {
    await ask("PUT", { on: true });
    await ask("POST", { feature: "call" });
    const person = { call: { count: 1, lastAt: 1_000 } };
    expect((await ask("PUT", { person: {} })).body).toMatchObject({ on: true, person: {} });
    expect((await ask("PUT", { person })).body).toMatchObject({ on: true, person });
  });

  it("refuses a feature it does not know, so no free text is ever stored", async () => {
    await ask("PUT", { on: true });
    expect((await ask("POST", { feature: "what I typed" })).status).toBe(400);
    expect((await ask("POST", { feature: "files", note: "x" })).status).toBe(400);
    expect(JSON.parse(readFileSync(join(dataDir, "feature-use.json"), "utf8"))).toEqual({ on: true, person: {} });
  });

  it("drops only the names a newer or older version saved", async () => {
    writeFileSync(join(dataDir, "feature-use.json"), JSON.stringify({ on: true, person: { files: { count: 3, lastAt: 5 }, renamed: { count: 1, lastAt: 5 } } }));
    expect((await ask("GET")).body).toMatchObject({ on: true, person: { files: { count: 3, lastAt: 5 } } });
  });

  it.each([
    ["a paired phone", { headers: { "x-ftbot-companion": "1" } }],
    ["a bot's shell on a shared server", { auth: { kind: "loopback", scopes: ["client"], trust: "service" } }],
    ["a signed-in session", { auth: { kind: "session", scopes: ["admin", "client"] } }],
  ])("is not here for %s", async (_who, as) => {
    for (const [method, body] of [["GET", undefined], ["PUT", { on: true }], ["POST", { feature: "files" }]] as const) {
      expect((await ask(method, body, as)).body).toEqual({ here: false, on: false });
    }
    expect(existsSync(join(dataDir, "feature-use.json"))).toBe(false);
  });

  it("adds up the bots' tool calls and failures over every conversation, and reads new ones", async () => {
    await ask("PUT", { on: true });
    call("t1", "browser_agent_browser_open");
    call("t1", "mcp__browser__agent_browser_click", false, "2026-12-21T10:00:00.000Z");
    call("t2", "browser_agent_browser_open");
    call("t2", "agents_find_tool");
    event("t2", { type: "content.delta", streamKind: "assistant_text", delta: '"item.started"' });
    appendFileSync(join(eventsDir, "t2.ndjson"), '{"type":"item.started", cut');
    expect((await ask("GET")).body).toMatchObject({ bots: { browser: { count: 3, failed: 1, lastAt: Date.parse("2026-12-21T10:00:00.000Z") } } });
    call("t1", "Bash");
    const { bots } = (await ask<Extract<FeatureUseReport, { here: true }>>("GET")).body;
    expect(Object.keys(bots).sort()).toEqual(["browser", "commands"]);
  });
});

describe("botAbility", () => {
  it.each([
    ["computer_click", "computer"], ["computer_read_file", "files"], ["mcp__computer__exec", "commands"], ["agents_run_command", "commands"],
    ["data_data_sql", "data"], ["agents_coordinate_bots", "teammates"], ["mcp__agents__crm_save", "customers"], ["mcp__agents__check_back", "automations"],
    ["mcp__agents__generate_image", "images"], ["mcp__agents__publish_page", "pages"], ["mcp__agents__memory_update", "memory"], ["mcp__agents__x_search", "web"],
    ["WebSearch", "web"], ["Edit", "files"], ["Skill", "skills"], ["GMAIL_SEND_EMAIL", "apps"], ["mcp__claude_ai_Linear__save_issue", "apps"], ["mcp__linear__read_file", "apps"],
    ["mcp__device__PHONE_CREATE_EVENT", "phone"], ["agents_fill_login", "browser"], ["agents_tool_result_read", null], ["constructor", null],
  ])("counts %s under %s", (title, ability) => {
    expect(botAbility(title, undefined)).toBe(ability);
  });

  it.each([
    ["a Codex command, titled by itself", "ls -la", { command: "ls -la", cwd: "/work" }, "commands"],
    ["a one-word Codex command", "pwd", { command: "pwd" }, "commands"],
    ["an ACP command, its title cut", "x".repeat(80), { command: "x".repeat(200) }, "commands"],
    ["a command whose secret was masked in the log", "curl -H token https://example.com", { command: "[redacted]" }, "commands"],
    ["a Codex file change", "edit", [{ path: "a.ts" }], "files"],
    ["a Codex MCP call, without its server", "crm_find", { query: "x" }, "customers"],
    ["a Codex browser call", "agent_browser_open", { url: "https://example.com" }, "browser"],
    ["a Codex computer call", "get_window_state", {}, "computer"],
    ["a Codex data call", "data_sql", {}, "data"],
    ["an ACP agents call", "agents__crm_find", {}, "customers"],
    ["an ACP browser call", "browser__agent_browser_open", {}, "browser"],
    ["an ACP call to a person's own MCP server", "linear__save_issue", {}, "apps"],
    ["an ACP file edit", "Edit notes.md", { path: "notes.md" }, "files"],
    ["an ACP plan line", "Plan: 1 of 3 done", undefined, null],
  ])("counts %s", (_what, title, input, ability) => {
    expect(botAbility(title, toolDetailPreview(input))).toBe(ability);
  });

  it("counts a command too long for its log line", () => {
    const command = `echo ${"word ".repeat(2_000)}`;
    const input = toolDetailPreview({ command, cwd: "/work" })!;
    expect(() => JSON.parse(input)).toThrow();
    expect(botAbility(command, input)).toBe("commands");
  });

  it("counts a bridged call as the tool it ran", () => {
    expect(botAbility("mcp__agents__use_tool", { name: "crm_find", arguments: {} })).toBe("customers");
  });
});
