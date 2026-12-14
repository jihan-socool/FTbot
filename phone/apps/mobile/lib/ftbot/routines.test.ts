import type { ListedBot } from "@rakazo/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { FtbotClient } from "./client";
import { resetLive } from "./live";
import { type FtbotSchedule, scheduleFor } from "./routines";
import { ftbotRpc } from "./rpc";

type Call = { method: string; path: string; json?: unknown };

function computer(schedule: FtbotSchedule, runs: Array<{ id: string; status: string }> = []) {
  const calls: Call[] = [];
  const stored = {
    id: "r1",
    botId: "b1",
    name: "Check mail",
    prompt: "Check my mail",
    enabled: true,
    schedule,
    nextRunAt: null,
    createdAt: 1,
  };
  const client = {
    pairing: { name: "Mac" },
    async api(method: string, path: string, json?: unknown) {
      calls.push({ method, path, ...(json === undefined ? {} : { json }) });
      await Promise.resolve();
      if (path === "/api/routines" && method === "GET")
        return { routines: [stored], runs: runs.map((run) => ({ routineId: "r1", botId: "b1", createdAt: 1, scheduledFor: 1, ...run })) };
      if (path === "/api/routines/r1" && method === "PATCH") return { routine: { ...stored, ...(json as object) } };
      if (path === "/api/routines/r1/run") return { run: { id: `run-${calls.length}`, routineId: "r1" } };
      return {};
    },
  } as unknown as FtbotClient;
  const writes = () => calls.filter((call) => call.method !== "GET");
  return { client, calls, writes };
}

const list = async (client: FtbotClient) =>
  (await ftbotRpc(client, "routines/list", { botId: "b1" })) as Array<{ crons: string[]; timezone: string; editable: boolean }>;

afterEach(resetLive);

describe("routine schedules keep what the computer means", () => {
  const restricted: FtbotSchedule = {
    type: "interval",
    everyMinutes: 30,
    anchorAt: 1_000,
    weekdays: [1, 2, 3, 4, 5],
    window: { start: "09:00", end: "17:00" },
  };

  it("sends no schedule when only the name changed", async () => {
    const daily: FtbotSchedule = { type: "daily", time: "09:00", weekdays: [1, 2, 3, 4, 5] };
    for (const schedule of [restricted, daily]) {
      const { client, writes } = computer(schedule);
      const [shown] = await list(client);
      await ftbotRpc(client, "routines/update", { routineId: "r1", name: "Mail", crons: shown!.crons, timezone: shown!.timezone });
      expect(writes()).toEqual([{ method: "PATCH", path: "/api/routines/r1", json: { name: "Mail" } }]);
    }
  });

  it("keeps an interval's anchor, weekdays and window when its cadence changes", () => {
    expect(scheduleFor(["*/45 * * * *"], "Asia/Shanghai", undefined, restricted)).toEqual({ ...restricted, everyMinutes: 45 });
  });

  it("leaves a restricted interval read-only on the phone", async () => {
    const { client, writes } = computer(restricted);
    expect((await list(client))[0]?.editable).toBe(false);
    await expect(
      ftbotRpc(client, "routines/update", { routineId: "r1", crons: ["0 9 * * *"], timezone: "Asia/Shanghai" }),
    ).rejects.toThrow("on the computer");
    expect(writes()).toEqual([]);
  });

  it("keeps a daily routine on the computer's clock", () => {
    const daily: FtbotSchedule = { type: "daily", time: "09:00", weekdays: [1, 2, 3, 4, 5] };
    expect(scheduleFor(["30 7 * * 1-5"], "Europe/Paris", undefined, daily)).toEqual({
      type: "daily",
      time: "07:30",
      weekdays: [1, 2, 3, 4, 5],
    });
  });

  it("makes a new interval an interval, not a cron step", () => {
    expect(scheduleFor(["*/45 * * * *"], "UTC", undefined, undefined, 5_000)).toEqual({
      type: "interval",
      everyMinutes: 45,
      anchorAt: 5_000,
    });
    expect(scheduleFor(["0 9 * * *"], "Asia/Tokyo", undefined, undefined)).toEqual({
      type: "cron",
      expression: "0 9 * * *",
      timeZone: "Asia/Tokyo",
    });
  });

  it("refuses an interval FTbot cannot run", () => {
    expect(() => scheduleFor(["*/2 * * * *"], "UTC", undefined, undefined)).toThrow("every 5 minutes");
  });
});

describe("routine runs start once", () => {
  it("starts one run for a double tap and its retry", async () => {
    const { client, writes } = computer({ type: "cron", expression: "0 9 * * *", timeZone: "UTC" });
    const input = { routineId: "r1", clientNonce: "tap-1" };
    const [a, b] = await Promise.all([ftbotRpc(client, "routines/testRun", input), ftbotRpc(client, "routines/testRun", input)]);
    const again = await ftbotRpc(client, "routines/testRun", input);
    expect(writes()).toHaveLength(1);
    expect(b).toEqual(a);
    expect(again).toEqual(a);
  });

  it("joins a run that is already going", async () => {
    const { client, writes } = computer({ type: "cron", expression: "0 9 * * *", timeZone: "UTC" }, [{ id: "busy", status: "running" }]);
    expect(await ftbotRpc(client, "routines/testRun", { routineId: "r1", clientNonce: "tap-2" })).toEqual({
      runId: "busy",
      groupId: null,
    });
    expect(writes()).toEqual([]);
  });
});

describe("bot settings from a paired phone", () => {
  function botComputer(soul: string) {
    const calls: Call[] = [];
    const bot = { id: "b1", threadId: "t1", name: "Ada", description: "", color: "green", unread: false, notifications: true, soul };
    const client = {
      pairing: { name: "Mac" },
      async api(method: string, path: string, json?: unknown) {
        calls.push({ method, path, ...(json === undefined ? {} : { json }) });
        if (path.startsWith("/api/bots?")) return { bots: [bot] };
        return { bot };
      },
    } as unknown as FtbotClient;
    return { client, calls };
  }

  it("saves through the profile route and checks the instructions in the bot list", async () => {
    const { client, calls } = botComputer("Be brief.");
    const saved = (await ftbotRpc(client, "bots/update", {
      botId: "b1",
      instructions: "Be kind.",
      expectedInstructions: "Be brief.",
    })) as ListedBot;
    expect(saved.id).toBe("b1");
    expect(calls.map((call) => `${call.method} ${call.path.split("?")[0]}`)).toEqual([
      "GET /api/bots",
      "PATCH /api/bots/b1/profile",
      "GET /api/bots",
    ]);
    expect(calls[1]?.json).toEqual({ soul: "Be kind." });
  });

  it("refuses to overwrite instructions changed on the computer", async () => {
    const { client, calls } = botComputer("Changed on the Mac.");
    await expect(
      ftbotRpc(client, "bots/update", { botId: "b1", instructions: "Be kind.", expectedInstructions: "Be brief." }),
    ).rejects.toThrow("changed on the computer");
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });
});

describe("chat actions from a paired phone", () => {
  function chatComputer() {
    const calls: Call[] = [];
    const bot = { id: "b1", threadId: "t1", name: "Ada", description: "", color: "green", unread: false, notifications: true };
    const client = {
      pairing: { name: "Mac" },
      async api(method: string, path: string, json?: unknown) {
        calls.push({ method, path, ...(json === undefined ? {} : { json }) });
        if (path.startsWith("/api/bots?")) return { bots: [bot] };
        return { bot };
      },
    } as unknown as FtbotClient;
    return { client, writes: () => calls.filter((call) => call.method !== "GET") };
  }

  it("reacts once for a retried tap", async () => {
    const { client, writes } = chatComputer();
    const input = { botId: "b1", messageId: "m1", reaction: "👍", clientNonce: "tap-9" };
    await ftbotRpc(client, "threads/react", input);
    await ftbotRpc(client, "threads/react", input);
    expect(writes()).toEqual([{ method: "POST", path: "/api/threads/t1/messages/m1/reactions", json: { emoji: "👍" } }]);
  });

  it("pins a bot and marks its chat unread through the fields a paired device may set", async () => {
    const { client, writes } = chatComputer();
    await ftbotRpc(client, "bots/update", { botId: "b1", pinned: true });
    await ftbotRpc(client, "threads/markUnread", { botId: "b1" });
    expect(writes()).toEqual([
      { method: "PATCH", path: "/api/bots/b1", json: { pinned: true } },
      { method: "PATCH", path: "/api/bots/b1", json: { unread: true } },
    ]);
  });
});
