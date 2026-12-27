import { afterEach, describe, expect, it } from "vitest";
import type { FtbotClient } from "./client";
import { resetLive } from "./live";
import type { FtbotMessage } from "./messages";
import { activeBranch, lastBotReply, mainBot, type PairedBot } from "./roster";
import { ftbotRpc } from "./rpc";
import { sharedMedia } from "./shared-media";

const said = (id: string, patch: Partial<FtbotMessage> = {}): FtbotMessage => ({
  id,
  role: "bot",
  kind: "text",
  text: id,
  at: 1_000,
  ...patch,
});

afterEach(resetLive);

describe("the main bot", () => {
  type Row = { id: string; name: string; pinned?: boolean; defaultBot?: { person?: string } };
  const helper: Row = { id: "b1", name: "Renamed", defaultBot: {} };

  it("is the one the computer marks, whatever its name, place or pin", () => {
    const bots: Row[] = [{ id: "b2", name: "FTbot", pinned: true }, { id: "b3", name: "Chief" }, helper];
    expect(mainBot(bots)).toBe(helper);
    expect(mainBot([...bots].reverse())).toBe(helper);
  });

  it("is unknown when none, several, or only another member's is marked", () => {
    expect(mainBot<Row>([{ id: "b2", name: "FTbot" }])).toBeNull();
    expect(mainBot([helper, { id: "b4", name: "FTbot", defaultBot: {} }])).toBeNull();
    expect(mainBot<Row>([{ id: "b5", name: "FTbot", defaultBot: { person: "a@example.test" } }])).toBeNull();
  });
});

describe("a bot's last reply", () => {
  it("stays the bot's own when the person wrote after it", () => {
    expect(lastBotReply([said("m1", { text: "**Done**" }), said("m2", { role: "user", at: 2_000 })], "b1")).toEqual({
      text: "Done",
      at: 1_000,
    });
  });

  it("skips tool activity, introductions and other bots", () => {
    const messages = [
      said("m1"),
      said("m2", { kind: "activity" }),
      said("m3", { helperIntro: true }),
      said("m4", { from: { botId: "b2", name: "Other", color: "blue" } }),
    ];
    expect(lastBotReply(messages, "b1")?.text).toBe("m1");
    expect(lastBotReply(messages.slice(1), "b1")).toBeNull();
  });

  it("comes from the branch the computer shows", () => {
    const messages = [
      said("ask", { role: "user", parentId: null }),
      said("old", { parentId: "ask" }),
      said("edited", { role: "user", parentId: null }),
      said("new", { parentId: "edited" }),
      said("late", { parentId: "old" }),
    ];
    expect(activeBranch(messages, "new").map((message) => message.id)).toEqual(["edited", "new"]);
    expect(activeBranch(messages, "elsewhere")).toEqual([]);
  });
});

describe("the roster read", () => {
  const video = { kind: "file", path: "/Users/me/clip.mp4", name: "clip.mp4", mime: "video/mp4" };
  const bot = (id: string, patch: object = {}) => ({
    id,
    threadId: `t-${id}`,
    name: id,
    description: "",
    color: "blue",
    unread: true,
    notifications: true,
    activeLeafId: "m2",
    messages: [said("m1", { parentId: null, attachments: [video] }), said("m2", { role: "user", parentId: "m1", at: 2_000 })],
    ...patch,
  });

  it("carries the mark, replies and shared files in one request and leaves unread alone", async () => {
    const calls: string[] = [];
    const client = {
      pairing: { name: "Mac" },
      async api(method: string, path: string) {
        calls.push(`${method} ${path}`);
        return { bots: [bot("b1", { defaultBot: {} }), bot("b2"), bot("b3", { hidden: true })], groups: [] };
      },
    } as unknown as FtbotClient;

    const bots = (await ftbotRpc(client, "bots/list")) as PairedBot[];

    expect(calls).toEqual(["GET /api/bots?messages=10"]);
    expect(mainBot(bots)?.id).toBe("b1");
    expect(bots.map(({ id, unread, lastReply }) => [id, unread, lastReply?.at])).toEqual([
      ["b1", true, 1_000],
      ["b2", true, 1_000],
    ]);
    expect(sharedMedia().map((item) => item.chat.id).sort()).toEqual(["b1", "b2"]);
  });
});
