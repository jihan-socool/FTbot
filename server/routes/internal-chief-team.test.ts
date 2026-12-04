import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { json, readBody } from "../harness/http.ts";
import type { RequestAuth } from "../request-auth.ts";
import type { BotRecord } from "../store.ts";
import type { LibraryTeamRoles } from "../team-library.ts";
import type { TeamReport } from "../team-reports.ts";
import { createInternalChiefTeamRoutes, type TeamActivitySources } from "./internal-chief-team.ts";
import { dispatchRoutes } from "./table.ts";

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

const bot = (id: string, extra: Partial<BotRecord> = {}): BotRecord => ({
  id, threadId: `${id}-thread`, name: id, title: "", description: "", soul: "", notifications: true, color: "blue", unread: false,
  createdAt: 1, resumeCursors: {}, modelSelection: { instanceId: "claude", model: "sonnet" }, ...extra,
});

const TEAMS: LibraryTeamRoles[] = [{ name: "Inbox Follow-up", summary: "Recover quiet sales threads.", roles: [{ name: "Scout", title: "Researcher" }] }];

async function serve(caller: BotRecord, library: () => Promise<LibraryTeamRoles[]>, team: { teams?: string[]; bots?: BotRecord[]; activity?: TeamActivitySources } = {}) {
  const state = { caller: caller as BotRecord | null, active: true, body: undefined as unknown, reports: [] as TeamReport[] };
  const routes = [createInternalChiefTeamRoutes({
    bot: () => state.caller,
    requireActive: () => { if (!state.active) throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 }); },
    teams: () => team.teams ?? [""],
    bots: () => team.bots ?? [caller],
    instances: async () => [{ instanceId: "claude", driverKind: "claudeAgent", displayName: "Claude", snapshot: { state: "available" },
      models: { default: "sonnet", options: [] }, capabilities: { effortLevels: ["low", "high"] } }],
    library,
    ...(team.activity ? { activity: team.activity } : {}),
    reports: { threadId: () => `${state.caller?.id}-work`, readBody: async () => state.body, append: (report) => state.reports.push(report), now: () => 5 },
  })];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const auth = { kind: "loopback", scopes: ["admin"] } as unknown as RequestAuth;
    try {
      if (!await dispatchRoutes(routes, { req, res, url, path: url.pathname, method: req.method ?? "GET", auth, json, readBody })) json(res, 404, { from: "next routes" });
    } catch (error) {
      json(res, (error as { status?: number }).status ?? 500, { error: (error as Error).message });
    }
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async (path: string) => {
    const response = await fetch(`${base}${path}`);
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  const post = async (path: string, body: unknown) => {
    state.body = body;
    const response = await fetch(`${base}${path}`, { method: "POST" });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  return { state, get, post };
}

describe("what a Chief of Staff reads about its team", () => {
  it("gives an active Chief the library's teams and roles, read only", async () => {
    const library = vi.fn(async () => TEAMS);
    const { get } = await serve(bot("chief", { chiefOfStaff: true }), library);
    expect(await get("/api/internal/team-library")).toEqual({ status: 200, body: { teams: TEAMS } });
    expect(library).toHaveBeenCalledOnce();
  });

  it("refuses any other bot before it reads anything", async () => {
    const library = vi.fn(async () => TEAMS);
    const { get } = await serve(bot("helper"), library);
    for (const path of ["/api/internal/team-library", "/api/internal/team-setup-catalog"]) {
      expect(await get(path)).toEqual({ status: 403, body: { error: "Only an active Chief may plan team setup" } });
    }
    expect(library).not.toHaveBeenCalled();
    const hidden = await serve(bot("archived", { chiefOfStaff: true, hidden: true }), library);
    expect((await hidden.get("/api/internal/team-library")).status).toBe(403);
  });

  it("says plainly when the library can't be reached", async () => {
    const { get } = await serve(bot("chief", { chiefOfStaff: true }), async () => { throw new Error("GitHub returned HTTP 503"); });
    expect(await get("/api/internal/team-library")).toEqual({
      status: 502, body: { error: "The team library can't be reached right now. Build the team from what the person asked." },
    });
  });

  it("answers nothing once the turn's capability expired or the bot stopped being the Chief while the library loaded", async () => {
    const loading: Array<(teams: LibraryTeamRoles[]) => void> = [];
    const { state, get } = await serve(bot("chief", { chiefOfStaff: true }), () => new Promise((resolve) => { loading.push(resolve); }));
    const expired = get("/api/internal/team-library");
    await vi.waitFor(() => expect(loading).toHaveLength(1));
    state.active = false;
    loading[0]!(TEAMS);
    expect((await expired).status).toBe(401);
    state.active = true;
    const demoted = get("/api/internal/team-library");
    await vi.waitFor(() => expect(loading).toHaveLength(2));
    state.caller = bot("chief");
    loading[1]!(TEAMS);
    expect((await demoted).status).toBe(403);
  });

  it("lists the teams, reachable teammates and exact model choices a Chief plans team setup with", async () => {
    const chief = bot("chief", { chiefOfStaff: true, section: "Work" });
    const { get } = await serve(chief, async () => TEAMS, {
      teams: ["", "Work", "Private"],
      bots: [chief, bot("writer", { section: "Work", title: "Writer" }), bot("gone", { section: "Work", hidden: true }), bot("other", { section: "Private" })],
    });
    expect((await get("/api/internal/team-setup-catalog")).body).toMatchObject({
      teams: ["Work"],
      bots: [
        { id: "chief", section: "Work", chiefOfStaff: true },
        { id: "writer", title: "Writer", section: "Work", chiefOfStaff: false, modelSelection: { instanceId: "claude", model: "sonnet" } },
      ],
      instances: [{ instanceId: "claude", driverKind: "claudeAgent", displayName: "Claude", state: "available", effortLevels: ["low", "high"] }],
    });
  });

  it("gives the main bot each teammate's recent conversations, failed runs and denied actions, and nothing older or hidden", async () => {
    const now = Date.UTC(2026, 11, 4, 12);
    const hour = 60 * 60_000;
    const main = bot("main", { defaultBot: {} });
    const scout = bot("scout", { name: "Scout" });
    const msg = (id: string, role: "bot" | "user", at: number, text: string) => ({ id, role, kind: "text" as const, text, at });
    const activity: TeamActivitySources = {
      tasks: (id) => (id === "scout" ? [{ threadId: "scout-work", title: "Comments", createdAt: 1 } as never, { threadId: "scout-secret", title: "Hidden", createdAt: 1 } as never] : []),
      messages: (threadId) => threadId === "scout-work"
        ? [msg("old", "bot", now - 30 * hour, "yesterday"), msg("ask", "user", now - 2 * hour, "reply to comments"), { ...msg("run", "user", now - 2 * hour, "Routine: read comments"), automated: true }, msg("done", "bot", now - hour, "Replied to 12 comments.")]
        : threadId === "scout-secret" ? [msg("s", "bot", now - hour, "private")] : [],
      shown: (threadId) => threadId !== "scout-secret",
      runs: () => [
        { botId: "scout", routineName: "Read comments", status: "failed", scheduledFor: now - hour, error: "TikTok did not load" } as never,
        { botId: "scout", routineName: "Read comments", status: "succeeded", scheduledFor: now - 3 * hour } as never,
        { botId: "scout", routineName: "Read comments", status: "missed", scheduledFor: now - 4 * hour, skipped: { count: 3, firstAt: now - 6 * hour, lastAt: now - 4 * hour } } as never,
        { botId: "main", routineName: "Brief", status: "failed", scheduledFor: now - hour } as never,
        { botId: "scout", routineName: "Private", status: "failed", scheduledFor: now - hour, threadId: "scout-secret", error: "secret" } as never,
      ],
      reports: () => [
        { at: now - hour, botId: "scout", threadId: "scout-work", summary: "Three buyers asked for EU shipping", details: "See #Comments", urgent: false },
        { at: now - hour, botId: "scout", threadId: "scout-secret", summary: "private", urgent: true },
      ],
      decisions: () => [
        { at: new Date(now - hour).toISOString(), threadId: "scout-work", botId: "scout", tool: "send_dm", summary: "Message a buyer", decision: "user-denied", source: "user" } as never,
        { at: new Date(now - hour).toISOString(), threadId: "scout-secret", botId: "scout", tool: "send_dm", summary: "Private", decision: "user-denied", source: "user" } as never,
      ],
      now: () => now,
    };
    const { get } = await serve(main, async () => TEAMS, { bots: [main, scout], activity });
    const answer = await get("/api/internal/team-activity?hours=24");
    expect(answer.status).toBe(200);
    expect(answer.body.bots).toEqual([{
      id: "scout", name: "Scout", title: "", busy: false, moreThreads: 0,
      threads: [{ threadId: "scout-work", title: "Comments", lastAt: now - hour, fromPerson: 1, replies: 1, lastReply: "Replied to 12 comments." }],
      runs: { failed: 1, succeeded: 1, missed: 3 },
      failedRuns: [{ routine: "Read comments", at: now - hour, status: "failed", error: "TikTok did not load" }, { routine: "Read comments", at: now - 4 * hour, status: "missed", error: "" }],
      decisions: { "user-denied": 1 },
      denied: [{ at: now - hour, tool: "send_dm", summary: "Message a buyer" }],
      reports: [{ at: now - hour, urgent: false, summary: "Three buyers asked for EU shipping", details: "See #Comments" }], moreReports: 0,
    }]);
    expect((await get("/api/internal/team-activity?hours=0")).status).toBe(400);
    expect((await get("/api/internal/team-activity?bot=nobody")).status).toBe(404);
    const helper = await serve(scout, async () => TEAMS, { bots: [main, scout], activity });
    expect((await helper.get("/api/internal/team-activity")).status).toBe(403);
  });

  it("files a teammate's report for the main bot, and refuses the main bot itself, a bad report or no main bot", async () => {
    const main = bot("main", { defaultBot: {} });
    const scout = bot("scout", { name: "Scout" });
    const team = { bots: [main, scout], activity: { tasks: () => [], messages: () => [], shown: () => true, runs: () => [], decisions: () => [], reports: () => [] } };
    const { state, post } = await serve(scout, async () => TEAMS, team);
    expect(await post("/api/internal/team-reports", { summary: " TikTok logged out ", urgent: true })).toEqual({ status: 201, body: { main: { id: "main", name: "main" }, urgent: true } });
    expect(state.reports).toEqual([{ at: 5, botId: "scout", threadId: "scout-work", summary: "TikTok logged out", urgent: true }]);
    expect((await post("/api/internal/team-reports", { summary: "" })).status).toBe(400);
    expect((await post("/api/internal/team-reports", { summary: "x", urgent: "yes" })).status).toBe(400);
    expect((await post("/api/internal/team-reports", { summary: "x".repeat(301) })).status).toBe(400);
    const self = await serve(main, async () => TEAMS, team);
    expect((await self.post("/api/internal/team-reports", { summary: "x" })).status).toBe(400);
    const alone = await serve(scout, async () => TEAMS, { ...team, bots: [scout] });
    expect((await alone.post("/api/internal/team-reports", { summary: "x" })).status).toBe(409);
    const outside = await serve(bot("away", { section: "Private" }), async () => TEAMS, { ...team, bots: [main, bot("away", { section: "Private" })] });
    expect((await outside.post("/api/internal/team-reports", { summary: "x" })).status).toBe(409);
    const otherMain = bot("their-main", { defaultBot: {}, chiefOfStaff: true, section: "Private" });
    const picked = await serve(scout, async () => TEAMS, { ...team, bots: [otherMain, main, scout] });
    expect((await picked.post("/api/internal/team-reports", { summary: "x" })).body.main).toEqual({ id: "main", name: "main" });
    expect(state.reports).toHaveLength(1);
  });

  it("leaves every other route to the next handler", async () => {
    const { get } = await serve(bot("chief", { chiefOfStaff: true }), async () => TEAMS);
    expect(await get("/api/internal/team-setup-requests")).toEqual({ status: 404, body: { from: "next routes" } });
  });
});
