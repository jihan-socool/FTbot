import { afterEach, describe, expect, it } from "vitest";
import { type FtbotEvent, liveCursor, noteBot, noteGroup, noteMessage, resetLive, subscribeChatEvents } from "./live";
import { cardAnswerRequests, type FtbotMessage, formAnswer, MessageSeqs, messageBlocks } from "./messages";
import { shownSchedule } from "./routines";

const card = (patch: Partial<NonNullable<FtbotMessage["card"]>> = {}): FtbotMessage => ({
  id: "m1",
  role: "bot",
  kind: "options",
  at: 1_000,
  card: { title: "Sort by?", subtitle: "", options: ["Price", "Name"], ...patch },
});

afterEach(resetLive);

describe("FTbot live events", () => {
  it("opens a waiting run for an open card and ends it when the card settles", () => {
    const start = liveCursor();
    const events: FtbotEvent[] = [];
    const abort = new AbortController();
    void subscribeChatEvents({ kind: "bot", id: "b1" }, start, (event) => events.push(event), abort.signal);
    noteMessage("t1", { kind: "bot", id: "b1" }, card(), false);
    noteMessage("t1", { kind: "bot", id: "b1" }, card({ answered: "Price" }), true);
    abort.abort();
    expect(events.map((event) => [event.type, event.runId])).toEqual([
      ["run.waiting_input", "card-m1"],
      ["thread.message.created", "card-m1"],
      ["thread.message.updated", undefined],
      ["run.completed", "card-m1"],
    ]);
    expect(events[2]?.payload.blocks).toMatchObject([{ kind: "ask", status: "answered", answer: "Price" }]);
  });

  it("replays only a bot's events after the cursor", () => {
    noteBot({ id: "b1", threadId: "t1", activity: "working" });
    const cursor = liveCursor();
    noteBot({ id: "b2", threadId: "t2", activity: "working" });
    noteBot({ id: "b1", threadId: "t1", activity: "idle" });
    const events: FtbotEvent[] = [];
    const abort = new AbortController();
    void subscribeChatEvents({ kind: "bot", id: "b1" }, cursor, (event) => events.push(event), abort.signal);
    abort.abort();
    expect(events.map((event) => event.type)).toEqual(["run.completed"]);
  });
});

describe("FTbot channels", () => {
  it("replays a channel's events with the speaking bot, not a bot chat's", () => {
    const cursor = liveCursor();
    noteGroup({ id: "g1", threadId: "t9", working: true });
    noteMessage("t9", { kind: "group", id: "g1" }, { id: "m9", role: "bot", kind: "text", text: "Hi", at: 2_000, from: { botId: "b2", name: "B", color: "blue" } }, false);
    const events: FtbotEvent[] = [];
    const abort = new AbortController();
    void subscribeChatEvents({ kind: "group", id: "g1" }, cursor, (event) => events.push(event), abort.signal);
    void subscribeChatEvents({ kind: "bot", id: "b2" }, cursor, () => events.push({} as FtbotEvent), abort.signal);
    abort.abort();
    expect(events.map((event) => [event.type, event.botId])).toEqual([
      ["run.started", undefined],
      ["thread.message.created", "b2"],
    ]);
  });

  it("sends a channel's plain card to the computer", () => {
    expect(messageBlocks(card(), { kind: "group", id: "g1" })).toEqual([
      { kind: "text", text: "Waiting for your decision on the computer." },
    ]);
  });
});

describe("cardAnswerRequests", () => {
  it("answers a provider question on its thread's respond route", () => {
    const steps = cardAnswerRequests(
      "b1",
      "t1",
      "m1",
      { title: "Sort by?", subtitle: "", options: ["Price"], requestId: "r1", questionRequest: { questions: [{ question: "Sort by?" }] } },
      "Price",
      false,
    );
    expect(steps).toEqual([
      {
        method: "POST",
        path: "/api/threads/t1/respond",
        json: { requestId: "r1", behavior: "answer", message: "The user answered your questions.\n\nQ: Sort by?\nA: Price" },
      },
    ]);
  });

  it("refuses a tool card's Cancel", () => {
    const [step] = cardAnswerRequests("b1", "t1", "m1", { title: "Turn on notes?", subtitle: "", options: ["Turn on", "Cancel"], requestId: "r1", tool: "mcp_server" }, "Cancel", false);
    expect(step?.json).toEqual({ requestId: "r1", behavior: "deny" });
  });

  it("sends a plain card's answer before closing the card", () => {
    const steps = cardAnswerRequests("b1", "t1", "m1", { title: "Sort by?", subtitle: "", options: ["Price"] }, "Price", false);
    expect(steps.map((step) => step.method)).toEqual(["POST", "PATCH"]);
  });
});

describe("messageBlocks", () => {
  const form = card({
    requestId: "r1",
    questionRequest: {
      questions: [
        { question: "Sort by?", options: [{ label: "Price" }, { label: "Name" }] },
        { question: "Which shops?", multiSelect: true, options: [{ label: "TikTok" }, { label: "Shopify" }], custom: false },
      ],
    },
  });

  it("asks every question of a form, each under its own heading", () => {
    const [block] = messageBlocks(form);
    expect(block?.kind === "tool_question" && block.question.fields.map((field) => [field.name, field.type, field.heading])).toEqual([
      ["0", "choice", "Sort by?"],
      ["0.other", "text", undefined],
      ["1.0", "boolean", "Which shops?"],
      ["1.1", "boolean", undefined],
    ]);
  });

  it("answers a form on the respond route with every question beside its picks", () => {
    const text = formAnswer(form.card!, { "0": "Price", "0.other": "", "1.0": true, "1.1": true });
    const [step] = cardAnswerRequests("b1", "t1", "m1", form.card!, text, false);
    expect(step?.json).toEqual({
      requestId: "r1",
      behavior: "answer",
      message: "The user answered your questions.\n\nQ: Sort by?\nA: Price\n\nQ: Which shops?\nA: TikTok, Shopify",
    });
    expect(() => formAnswer(form.card!, {})).toThrow();
    expect(() => formAnswer(form.card!, { "0": "Price" })).toThrow();
    expect(formAnswer(form.card!, { "0": "Price", "0.other": "Newest", "1.0": true })).toBe(
      "The user answered your questions.\n\nQ: Sort by?\nA: Newest\n\nQ: Which shops?\nA: TikTok",
    );
  });

  it("shows a settled form's picks beside each question", () => {
    const answered = { ...form.card!, answered: "The user answered your questions.\n\nQ: Sort by?\nA: Price\n\nQ: Which shops?\nA: TikTok" };
    expect(messageBlocks({ ...form, card: answered })).toMatchObject([
      { kind: "ask", status: "answered", answer: "Sort by?：Price\nWhich shops?：TikTok" },
    ]);
  });
});

describe("shownSchedule", () => {
  it("writes the computer's daily and interval schedules as cron lines", () => {
    expect(shownSchedule({ type: "daily", time: "08:30", weekdays: [1, 2, 3, 4, 5] }).crons).toEqual(["30 8 * * 1-5"]);
    expect(shownSchedule({ type: "daily", time: "08:30", weekdays: [] }).crons).toEqual(["30 8 * * *"]);
    expect(shownSchedule({ type: "interval", everyMinutes: 120 }).crons).toEqual(["0 */2 * * *"]);
  });
});

describe("MessageSeqs", () => {
  it("pages newer from the end of the loaded window, not from the next loaded page", () => {
    const seqs = new MessageSeqs();
    const at = (id: string, time: number) => seqs.seqOf({ id, at: time } as FtbotMessage);
    const windowEnd = at("old-2", 2_000);
    at("old-1", 1_000);
    at("latest-1", 9_000);
    expect(seqs.idUpTo(windowEnd + 1)).toBe("old-2");
    expect(seqs.idUpTo(500)).toBeUndefined();
  });
});

describe("typed", () => {
  it("sends long text in pieces without splitting a character", async () => {
    const { typed } = await import("./browser-live");
    const text = `${"a".repeat(4095)}😀${"b".repeat(10)}`;
    const chunks = typed(text);
    expect(chunks.map((chunk) => chunk.text).join("")).toBe(text);
    expect(chunks[0]!.text).toHaveLength(4095);
  });

  it("sends each keystroke once and replaces pinyin with the chosen characters", async () => {
    const { typingChange } = await import("./browser-live");
    expect(["a", "ab", "abc"].map((now, at, all) => typingChange(all[at - 1] ?? "", now).add).join("")).toBe("abc");
    expect(typingChange("abc", "ab")).toEqual({ erase: 1, add: "" });
    expect(typingChange("好ni", "好你")).toEqual({ erase: 2, add: "你" });
    expect(typingChange("a😀", "a")).toEqual({ erase: 1, add: "" });
    expect(typingChange("a👍🏽", "a")).toEqual({ erase: 1, add: "" });
  });

  it("erases one emoji or accented letter per Backspace without Intl.Segmenter", async () => {
    const { typingChange } = await import("./browser-live");
    const segmenter = Intl.Segmenter;
    try {
      Object.defineProperty(Intl, "Segmenter", { configurable: true, value: undefined });
      expect(typingChange("你😂👍🏽", "你😂")).toEqual({ erase: 1, add: "" });
      expect(typingChange("a👨‍👩‍👧", "a")).toEqual({ erase: 1, add: "" });
      expect(typingChange("a🇨🇳🇯🇵", "a🇨🇳")).toEqual({ erase: 1, add: "" });
      expect(typingChange("ae\u0301", "a")).toEqual({ erase: 1, add: "" });
      expect(typingChange("a1️⃣", "a")).toEqual({ erase: 1, add: "" });
      expect(typingChange("ണ്\u200d,", "ണ്\u200d")).toEqual({ erase: 1, add: "" });
      expect(typingChange("a👩‍❤️‍👨", "a")).toEqual({ erase: 1, add: "" });
      expect(typingChange("a🙂‍↔️", "a")).toEqual({ erase: 1, add: "" });
      expect(typingChange("ണ്\u200d+", "ണ്\u200d")).toEqual({ erase: 1, add: "" });
      expect(typingChange("ണ്\u200d₹", "ണ്\u200d")).toEqual({ erase: 1, add: "" });
      expect(typingChange("好ni", "好你")).toEqual({ erase: 2, add: "你" });
    } finally {
      Object.defineProperty(Intl, "Segmenter", { configurable: true, value: segmenter });
    }
  });
});

describe("browser pointer", () => {
  it("moves as far as a slow finger and up to three times as far as a fast one, staying on the page", async () => {
    const { movePointer, pointerGain } = await import("./browser-live");
    expect(movePointer({ x: 0.5, y: 0.5 }, 0.1, -0.1, 0.2)).toEqual({ x: 0.6, y: 0.4 });
    expect(pointerGain(0.35)).toBe(1);
    expect(pointerGain(10)).toBe(3);
    expect(movePointer({ x: 0.9, y: 0.1 }, 0.5, -0.5, 0.2)).toEqual({ x: 1, y: 0 });
  });

  it("clicks at the pointer with the tap count", async () => {
    const { click, pointerAt } = await import("./browser-live");
    const at = pointerAt({ x: 0.25, y: 0.5 }, { width: 1280, height: 720 });
    expect(at).toEqual({ x: 320, y: 360 });
    expect(pointerAt({ x: 1, y: 1 }, { width: 1280, height: 720 })).toEqual({ x: 1279, y: 719 });
    expect(click(at, 2).events.map((event) => [event.eventType, "clickCount" in event ? event.clickCount : 0])).toEqual([
      ["mouseMoved", 0],
      ["mousePressed", 2],
      ["mouseReleased", 2],
    ]);
  });

  it("knows a refusal because this iPhone no longer holds the browser", async () => {
    const { isControlRefusal } = await import("./browser-live");
    const { ApiError, errorText } = await import("./client");
    expect(isControlRefusal(new ApiError(409, errorText(409, JSON.stringify({ error: "Browser control changed. Try again." }))))).toBe(true);
    expect(isControlRefusal(new ApiError(409, "This browser view closed."))).toBe(false);
  });
});
