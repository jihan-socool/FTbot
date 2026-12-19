// Runs the adapter against a real FTbot server. Launch an isolated fixture first (docs/verification/README.md):
//   node --experimental-strip-types scripts/control-omb.ts launch
// then: FTBOT_FIXTURE_URL=http://127.0.0.1:PORT pnpm exec vitest run apps/mobile/lib/ftbot/fixture.test.ts
// The fixture answers on loopback with owner rights, so the paired device's narrower routes are not checked here.
import type { ListedBot, ThreadSnapshot } from "@rakazo/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { FtbotClient } from "./client";
import { resetLive } from "./live";
import { ftbotRpc } from "./rpc";

const base = process.env.FTBOT_FIXTURE_URL;

const client = {
  pairing: { name: "Fixture" },
  async api(method: string, path: string, json?: unknown, signal?: AbortSignal) {
    const response = await fetch(`${base}${path}`, {
      method,
      ...(json === undefined ? {} : { body: JSON.stringify(json), headers: { "content-type": "application/json" } }),
      ...(signal ? { signal } : {}),
    });
    const text = await response.text();
    if (!response.ok) throw Object.assign(new Error(`${method} ${path}: ${response.status} ${text}`), { status: response.status });
    return text ? JSON.parse(text) : undefined;
  },
} as unknown as FtbotClient;

const api = <T>(method: string, path: string, json?: unknown) => client.api<T>(method as "GET", path, json);

async function firstBot() {
  const { bots } = await api<{ bots: Array<{ id: string; threadId: string; soul?: string }> }>("GET", "/api/bots?messages=0");
  return bots[0]!;
}

async function settled(threadId: string, count: number) {
  for (let tries = 0; tries < 100; tries += 1) {
    const page = await api<{ messages: unknown[] }>("GET", `/api/threads/${threadId}/messages?limit=200`);
    if (page.messages.length >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

afterEach(resetLive);

describe.skipIf(!base)("the adapter against a real FTbot server", () => {
  it("shows only the active branch after an edit, as the desktop does", async () => {
    const bot = await firstBot();
    const sent = await api<{ message: { id: string } }>("POST", `/api/bots/${bot.id}/messages`, {
      text: "first try",
      threadId: bot.threadId,
      sendId: "fixture-first-try-0001",
    });
    await settled(bot.threadId, 3);
    await api("POST", `/api/bots/${bot.id}/messages/${sent.message.id}/edit`, { text: "second try", threadId: bot.threadId });
    await settled(bot.threadId, 5);
    const snap = (await ftbotRpc(client, "threads/get", { botId: bot.id })) as ThreadSnapshot;
    const texts = snap.messages.flatMap((message) => message.blocks.flatMap((block) => ("text" in block ? [block.text] : [])));
    expect(texts).toContain("second try");
    expect(texts).not.toContain("first try");
  });

  it("sends a retried message once", async () => {
    const bot = await firstBot();
    const input = { botId: bot.id, text: "only once", clientNonce: "1b0f6a1e-0c51-4c0b-9a8e-8d6b0f0c9e21" };
    await ftbotRpc(client, "threads/send", input);
    await ftbotRpc(client, "threads/send", input);
    const page = await api<{ messages: Array<{ text?: string }> }>("GET", `/api/threads/${bot.threadId}/messages?limit=200`);
    expect(page.messages.filter((message) => message.text === "only once")).toHaveLength(1);
  });

  it("creates a bot in the color and shape picked on the phone", async () => {
    const made = (await ftbotRpc(client, "bots/create", {
      name: "Phone made",
      color: "#2A92FE::shape_1",
      notifyOnFinish: true,
    })) as ListedBot;
    const { bots } = await api<{ bots: Array<{ id: string; name: string; color: string; mascotBody?: string }> }>(
      "GET",
      "/api/bots?messages=0",
    );
    await api("DELETE", `/api/bots/${made.id}`);
    expect(bots.find((bot) => bot.id === made.id)).toMatchObject({ name: "Phone made", color: "blue", mascotBody: "shield" });
    expect(made.color).toBe("#377FE6::shape_1");
  });

  it("saves instructions through the profile route and checks them against the bot list", async () => {
    const bot = await firstBot();
    const saved = (await ftbotRpc(client, "bots/update", {
      botId: bot.id,
      instructions: "Answer in one line.",
      expectedInstructions: bot.soul ?? "",
    })) as ListedBot;
    expect(saved.instructions).toBe("Answer in one line.");
    await expect(
      ftbotRpc(client, "bots/update", { botId: bot.id, instructions: "x", expectedInstructions: "stale" }),
    ).rejects.toThrow("changed on the computer");
  });

  it("keeps a restricted interval's schedule when only the name changes", async () => {
    const bot = await firstBot();
    const schedule = {
      type: "interval",
      everyMinutes: 30,
      anchorAt: Date.UTC(2026, 0, 5, 9),
      weekdays: [1, 2, 3, 4, 5],
      window: { start: "09:00", end: "17:00" },
    };
    const { routine } = await api<{ routine: { id: string } }>("POST", "/api/routines", {
      botId: bot.id,
      name: "Inbox sweep",
      prompt: "Sweep the inbox",
      enabled: false,
      schedule,
    });
    const [shown] = ((await ftbotRpc(client, "routines/list", { botId: bot.id })) as Array<{
      id: string;
      crons: string[];
      timezone: string;
      editable: boolean;
    }>).filter((found) => found.id === routine.id);
    expect(shown?.editable).toBe(false);
    await ftbotRpc(client, "routines/update", { routineId: routine.id, name: "Inbox check", crons: shown!.crons, timezone: shown!.timezone });
    const { routines } = await api<{ routines: Array<{ id: string; name: string; schedule: unknown }> }>("GET", "/api/routines");
    const stored = routines.find((found) => found.id === routine.id)!;
    expect(stored.name).toBe("Inbox check");
    expect(stored.schedule).toEqual(schedule);
  });

  it("starts one run for a double-tapped Run now", async () => {
    const bot = await firstBot();
    const { routine } = await api<{ routine: { id: string } }>("POST", "/api/routines", {
      botId: bot.id,
      name: "Once only",
      prompt: "Say hi",
      enabled: false,
      schedule: { type: "daily", time: "09:00", weekdays: [1] },
    });
    const input = { routineId: routine.id, clientNonce: "fixture-run-tap" };
    await Promise.all([ftbotRpc(client, "routines/testRun", input), ftbotRpc(client, "routines/testRun", input)]);
    const { runs } = await api<{ runs: Array<{ routineId: string }> }>("GET", "/api/routines");
    expect(runs.filter((run) => run.routineId === routine.id).length).toBe(1);
  });
});
