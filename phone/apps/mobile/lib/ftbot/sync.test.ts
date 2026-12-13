import type { ListedBot, ThreadSnapshot } from "@rakazo/contracts";
import { afterEach, describe, expect, it } from "vitest";
import type { FtbotClient } from "./client";
import type { ServerEvent } from "./core/http";
import {
  ChatReload,
  type FtbotEvent,
  followComputer,
  liveCursor,
  noteMessage,
  resetLive,
  subscribeChatEvents,
} from "./live";
import type { FtbotMessage } from "./messages";
import { ftbotRpc } from "./rpc";

type Call = { method: string; path: string; json?: unknown };
type Bot = { id: string; threadId: string; activity?: string; busy?: boolean; tasks?: unknown[] };

/** A computer that answers from `routes`, records each request, and can push event frames. */
function computer(routes: (call: Call) => unknown) {
  const calls: Call[] = [];
  const frames: ServerEvent[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  const client = {
    pairing: { name: "Mac" },
    async api(method: string, path: string, json?: unknown, signal?: AbortSignal) {
      if (signal?.aborted) throw signal.reason;
      calls.push({ method, path, ...(json === undefined ? {} : { json }) });
      await Promise.resolve();
      if (signal?.aborted) throw signal.reason;
      return routes({ method, path, json });
    },
    events() {
      async function* events() {
        while (!closed) {
          const frame = frames.shift();
          if (frame) yield frame;
          else await new Promise<void>((resolve) => (wake = resolve));
        }
      }
      return {
        events: events(),
        close() {
          closed = true;
          wake?.();
        },
      };
    },
  } as unknown as FtbotClient;
  const push = (frame: unknown) => {
    frames.push({ id: null, event: "message", data: JSON.stringify(frame) });
    wake?.();
  };
  return { client, calls, push };
}

const bot = (patch: Partial<Bot> = {}) => ({
  id: "b1",
  threadId: "t1",
  name: "Ada",
  description: "",
  color: "green",
  unread: false,
  notifications: true,
  ...patch,
});

const text = (id: string, parentId: string | null, at: number, role: "user" | "bot" = "bot"): FtbotMessage => ({
  id,
  role,
  kind: "text",
  text: id,
  at,
  parentId,
});

const BOT = { kind: "bot" as const, id: "b1" };

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function subscribe(cursor = liveCursor()) {
  const events: FtbotEvent[] = [];
  const abort = new AbortController();
  const done = subscribeChatEvents(BOT, cursor, (event) => events.push(event), abort.signal);
  done.catch(() => {});
  return { events, abort, done };
}

afterEach(resetLive);

describe("the chat shows the computer's active branch", () => {
  // a ── b ── c        (old branch)
  //   └─ b2 ── c2      (edited; the computer shows this one)
  const tree = [
    text("a", null, 1, "user"),
    text("b", "a", 2),
    text("c", "b", 3, "user"),
    text("b2", "a", 4),
    text("c2", "b2", 5, "user"),
  ];

  it("leaves out messages on other branches", async () => {
    const { client } = computer(({ path }) =>
      path.startsWith("/api/bots")
        ? { bots: [bot()] }
        : { messages: tree, activeLeafId: "c2", hasMore: false },
    );
    const snap = (await ftbotRpc(client, "threads/get", { botId: "b1" })) as ThreadSnapshot;
    expect(snap.messages.map((message) => message.id)).toEqual(["a", "b2", "c2"]);
  });

  it("reads around the leaf when the newest rows are all on another branch", async () => {
    const { client, calls } = computer(({ path }) => {
      if (path.startsWith("/api/bots")) return { bots: [bot()] };
      if (path.includes("around=b")) return { messages: tree.slice(0, 3), activeLeafId: "b", hasMore: false };
      return { messages: tree.slice(3), activeLeafId: "b", hasMore: true };
    });
    const snap = (await ftbotRpc(client, "threads/get", { botId: "b1" })) as ThreadSnapshot;
    expect(calls.at(-1)?.path).toBe("/api/threads/t1/messages?limit=50&around=b");
    expect(snap.messages.map((message) => message.id)).toEqual(["a", "b"]);
  });

  it("follows new messages on the shown branch and holds back the others", async () => {
    const { client } = computer(({ path }) =>
      path.startsWith("/api/bots") ? { bots: [bot()] } : { messages: tree, activeLeafId: "c2", hasMore: false },
    );
    await ftbotRpc(client, "threads/get", { botId: "b1" });
    const { events, abort } = subscribe();
    noteMessage("t1", BOT, text("d2", "c2", 6), false);
    noteMessage("t1", BOT, text("d", "c", 7), false);
    noteMessage("t1", BOT, { ...text("b", "a", 2), text: "b, edited" }, true);
    abort.abort();
    expect(events.map((event) => [event.type, event.payload.messageId])).toEqual([
      ["thread.message.created", "d2"],
    ]);
  });

  it("reads the chat again when the computer moves its leaf", async () => {
    const { client, push } = computer(({ path }) =>
      path.startsWith("/api/bots") ? { bots: [bot()] } : { messages: tree, activeLeafId: "c2", hasMore: false },
    );
    await ftbotRpc(client, "threads/get", { botId: "b1" });
    const stop = followComputer(client);
    const { done } = subscribe();
    push({ kind: "thread", threadId: "t1", activeLeafId: "c" });
    await expect(done).rejects.toBeInstanceOf(ChatReload);
    stop();
  });

  it("shows a reply that arrived on a leaf the phone had not seen yet", async () => {
    let page = { messages: tree.slice(0, 2), activeLeafId: "b" };
    const { client } = computer(({ path }) => (path.startsWith("/api/bots") ? { bots: [bot()] } : page));
    await ftbotRpc(client, "threads/get", { botId: "b1" });
    const { events, abort } = subscribe();
    noteMessage("t1", BOT, text("d", "c", 9), false);
    expect(events).toEqual([]);
    page = { messages: tree.slice(0, 3), activeLeafId: "c" };
    const snap = (await ftbotRpc(client, "threads/get", { botId: "b1" })) as ThreadSnapshot;
    abort.abort();
    expect(snap.messages.map((message) => message.id)).toEqual(["a", "b", "c"]);
    expect(events.map((event) => event.payload.messageId)).toEqual(["d"]);
  });
});

describe("the chat follows the computer's open thread", () => {
  it("reads the chat again and drops the old thread's events when the bot switches threads", async () => {
    const { client, push } = computer(({ path }) =>
      path.startsWith("/api/bots") ? { bots: [bot()] } : { messages: [], activeLeafId: null },
    );
    await ftbotRpc(client, "threads/get", { botId: "b1" });
    const stop = followComputer(client);
    const before = liveCursor();
    const { events, done } = subscribe(before);
    push({ kind: "bot", bot: bot({ threadId: "t2" }) });
    await expect(done).rejects.toBeInstanceOf(ChatReload);
    const next = subscribe(before);
    noteMessage("t1", BOT, text("old", null, 1), false);
    noteMessage("t2", BOT, text("new", null, 2), false);
    next.abort.abort();
    expect(events).toEqual([]);
    expect(next.events.map((event) => event.type)).toContain("bot.updated");
    expect(next.events.map((event) => event.payload.messageId).filter(Boolean)).toEqual(["new"]);
    stop();
  });

  it("reads everything again when the computer could not resume the stream", async () => {
    const { client, calls, push } = computer(({ path }) =>
      path.startsWith("/api/bots") ? { bots: [bot({ activity: "working" })] } : { messages: [] },
    );
    const stop = followComputer(client);
    const { done } = subscribe();
    push({ kind: "hello", cursor: "s:1", resumed: true });
    await settle();
    expect(calls).toEqual([]);
    push({ kind: "hello", cursor: "s2:0", resumed: false });
    await expect(done).rejects.toBeInstanceOf(ChatReload);
    await settle();
    expect(calls.map((call) => call.path)).toEqual(["/api/bots?messages=0"]);
    stop();
  });

  it("asks once for a fresh read when events after the cursor were dropped", async () => {
    const cursor = liveCursor();
    for (let index = 0; index < 2_100; index += 1) noteMessage("tx", { kind: "bot", id: "b9" }, text(`m${index}`, null, index), false);
    await expect(subscribe(cursor).done).rejects.toBeInstanceOf(ChatReload);
    const again = subscribe(cursor);
    again.abort.abort();
    await expect(again.done).resolves.toBeUndefined();
  });
});

describe("a bot's status", () => {
  const listed = async (patch: Partial<Bot>) => {
    const { client } = computer(() => ({ bots: [bot(patch)] }));
    return ((await ftbotRpc(client, "bots/list")) as ListedBot[])[0]?.status;
  };

  it("needs the person when its open thread waits on them", async () => {
    expect(await listed({ activity: "waiting-on-you", busy: true })).toBe("waiting_input");
  });

  it("reads the open thread's task, not another thread's work", async () => {
    expect(
      await listed({ activity: "working", busy: true, tasks: [{ threadId: "t1" }, { threadId: "t9", activity: "working" }] }),
    ).toBe("idle");
    expect(await listed({ busy: true })).toBe("running");
  });
});

describe("answers and sends happen once", () => {
  const open = (card: Partial<NonNullable<FtbotMessage["card"]>> = {}): FtbotMessage => ({
    id: "q1",
    role: "bot",
    kind: "options",
    at: 1,
    parentId: null,
    card: { title: "Sort by?", subtitle: "", options: ["Price", "Name"], ...card },
  });

  function cardComputer(card: FtbotMessage) {
    return computer(({ method, path }) => {
      if (path.startsWith("/api/bots?")) return { bots: [bot()] };
      if (method === "GET") return { messages: [card], activeLeafId: card.id };
      return { ok: true };
    });
  }

  it("sends one answer for two taps", async () => {
    const { client, calls } = cardComputer(open());
    await ftbotRpc(client, "threads/get", { botId: "b1" });
    const input = { botId: "b1", messageId: "q1", answer: "Price" };
    await Promise.all([ftbotRpc(client, "threads/answer", input), ftbotRpc(client, "threads/answer", input)]);
    expect(calls.filter((call) => call.method !== "GET").map((call) => `${call.method} ${call.path}`)).toEqual([
      "POST /api/bots/b1/messages",
      "PATCH /api/bots/b1/cards/q1",
    ]);
  });

  it("sends nothing for a card already answered on the computer", async () => {
    let answered = false;
    const { client, calls } = computer(({ method, path }) => {
      if (path.startsWith("/api/bots?")) return { bots: [bot()] };
      if (method === "GET") return { messages: [open(answered ? { answered: "Name" } : {})], activeLeafId: "q1" };
      return { ok: true };
    });
    await ftbotRpc(client, "threads/get", { botId: "b1" });
    answered = true;
    await expect(ftbotRpc(client, "threads/answer", { botId: "b1", messageId: "q1", answer: "Price" })).rejects.toThrow(
      "no longer waiting",
    );
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("stops after a timeout instead of finishing the answer later", async () => {
    const { client, calls } = cardComputer(open());
    await ftbotRpc(client, "threads/get", { botId: "b1" });
    const abort = new AbortController();
    const answering = ftbotRpc(client, "threads/answer", { botId: "b1", messageId: "q1", answer: "Price" }, abort.signal);
    abort.abort(new Error("Request timed out"));
    await expect(answering).rejects.toThrow("timed out");
    await settle();
    expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("leaves a routine approval to the computer", async () => {
    const { client } = cardComputer(open({ requestId: "r1", routineRequest: { name: "Daily" } }));
    const snap = (await ftbotRpc(client, "threads/get", { botId: "b1" })) as ThreadSnapshot;
    expect(snap.activeRuns).toEqual([]);
    expect(snap.messages[0]?.blocks).toEqual([{ kind: "text", text: "Waiting for your decision on the computer." }]);
    await expect(ftbotRpc(client, "threads/answer", { botId: "b1", messageId: "q1", answer: "Allow" })).rejects.toThrow(
      "no longer waiting",
    );
  });

  it("posts a retried send with the same send id", async () => {
    const { client, calls } = computer(({ path }) => (path.startsWith("/api/bots?") ? { bots: [bot()] } : {}));
    const input = { botId: "b1", text: "hi", clientNonce: "2f1c7a8e-0d7b-4a51-9c39-0a8f8d7e1b11" };
    await Promise.all([ftbotRpc(client, "threads/send", input), ftbotRpc(client, "threads/send", input)]);
    await ftbotRpc(client, "threads/send", input);
    const posts = calls.filter((call) => call.method === "POST");
    expect(posts).toHaveLength(2);
    expect(new Set(posts.map((call) => (call.json as { sendId: string }).sendId)).size).toBe(1);
  });
});
