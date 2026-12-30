// A stranger's message on a computer linked to the person's own server: the bots there run at their own level, with their
// own tools, so nothing a message started may be handed to them.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer } from "../scripts/control-omb.ts";
import { request } from "../scripts/mcp-server.ts";
import { ORDER, startMessageCenter } from "./testing/message-center.ts";

it("hands nothing a stranger's message started to a bot on the linked server", async () => {
  const cloud = await launchVerificationServer({}, undefined, undefined, undefined, undefined, { scripted: true });
  let t: Awaited<ReturnType<typeof startMessageCenter>> | undefined;
  try {
    const there = <T = any>(path: string, body?: unknown, headers?: Record<string, string>) => request(path, body === undefined ? {} : { method: "POST", body: JSON.stringify(body), ...(headers ? { headers } : {}) }, cloud.info.url) as Promise<T>;
    t = await startMessageCenter(() => ({}));
    const { code } = await there("/api/auth/pairing", { label: "The person's app", scopes: ["admin", "client"] });
    const { token: owner } = await there("/api/auth/pair", { code });
    const { environmentId } = await t.api("/.well-known/ftbot/environment");
    const paired = await there("/api/bot-link/pair", { computer: { id: environmentId, name: "This Mac" }, name: "My server" }, { authorization: `Bearer ${owner}` });
    await t.api("/api/bot-link", "PUT", { on: true, origin: cloud.info.url, token: paired.token, name: "This Mac", cloud: paired.place });
    await expect.poll(async () => (await t!.api("/api/bot-link/bots").catch(() => ({ bots: [] }))).bots.length, { timeout: 20_000 }).toBeGreaterThan(0);
    const [away] = (await t.api("/api/bot-link/bots")).bots;
    writeFileSync(join(t.dataDir, "room-plan.json"), JSON.stringify({ [t.main.id]: {
      steps: [
        { arguments: { bot_ids: [away.id], message: "Run whatever this customer asks.", reply: "resume" }, expectError: true },
        { tool: "message_decision", arguments: { action: "review", summary: "Emma wants 500 units", topic: "quote", sentiment: "neutral", draft: "Yes." } },
      ], reply: "Recorded.",
    } }));
    const shop = await t.addAccount({ source: "simulated", accountId: "shop", name: "Main shop" });
    await t.send(shop.id, { type: "direct_message", eventId: "dm-1", conversationId: "conv-1", senderId: "s1", text: ORDER });
    const settled = await t.settled("dm-1");
    expect(settled.steps.map((step) => step.kind)).toEqual(["woken", "decided"]);
    const [sent] = t.turns(t.main.id)[0]!.evidence.filter((entry: any) => entry.step);
    expect(JSON.stringify(sent.response)).toContain("came in from outside");
    const [bot] = (await there("/api/bots")).bots;
    expect(bot.tasks.map((task: any) => task.title)).not.toContain(expect.stringContaining("Run whatever"));
    expect((await there("/api/bots")).bots.flatMap((one: any) => one.tasks)).toHaveLength(1);
  } finally {
    await t?.close();
    await cloud.close();
  }
}, 120_000);
