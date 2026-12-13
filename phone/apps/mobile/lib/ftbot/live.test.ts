import { afterEach, describe, expect, it } from "vitest";
import { type FtbotEvent, liveCursor, noteBot, noteMessage, resetLive, subscribeBotEvents } from "./live";
import { cardAnswerRequests, type FtbotMessage } from "./messages";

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
    void subscribeBotEvents("b1", start, (event) => events.push(event), abort.signal);
    noteMessage("t1", "b1", card(), false);
    noteMessage("t1", "b1", card({ answered: "Price" }), true);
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
    void subscribeBotEvents("b1", cursor, (event) => events.push(event), abort.signal);
    abort.abort();
    expect(events.map((event) => event.type)).toEqual(["run.completed"]);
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
});
