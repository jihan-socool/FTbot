import { describe, expect, it } from "vitest";

import { answerSendId, applyFrame, handoffText, NOT_CONFIRMED, restoredOutbox, unconfirmedSends, chatRows, firstUnread, botStatus, cardAnswerRequests, cardOpen, busyThread, currentStep, quietRow, threadWorking, emptyModel, homeSections, needsYou, liveTurnId, unreadThreads, lastLine, messageText, openAsks, otherAskThreads, reduce, visibleMessages, waitingThreads, workLine, groupMembers, groupWorking, homeChannels, threadLastLine, contextUse, openChats, pinnedMessage, type OptionCardData, type WireBot, type WireGroup, type WireMessage } from "../src/lib/model.ts";
import { connectionLine, connectionSummary, routeHost, routeKind } from "../src/ui/connection-line.ts";

const bot = (fields: Partial<WireBot> = {}): WireBot => ({ id: "b1", threadId: "t1", name: "Scout", title: "", description: "", notifications: true, color: "blue", avatarUrl: null, unread: false, ...fields }) as WireBot;
const text = (id: string, body: string, role: "bot" | "user" = "bot"): WireMessage => ({ id, role, kind: "text", text: body }) as WireMessage;
const card = (fields: Partial<OptionCardData> = {}): OptionCardData => ({ title: "Run a command?", subtitle: "ls", options: ["Allow", "Deny"], ...fields }) as OptionCardData;

describe("the model", () => {
  it("adds a live message only to a thread the phone has loaded, and patches it in place", () => {
    let model = applyFrame(emptyModel(), { kind: "message", threadId: "t1", message: text("m1", "hi") });
    expect(model.threads.t1).toBeUndefined();
    model = reduce(model, { type: "thread", threadId: "t1", messages: [text("m1", "hi")], more: false });
    model = applyFrame(model, { kind: "message", threadId: "t1", message: text("m2", "there") });
    model = applyFrame(model, { kind: "message.patch", threadId: "t1", message: text("m2", "there!") });
    expect(model.threads.t1!.map((message) => message.text)).toEqual(["hi", "there!"]);
  });

  it("puts an older page before what is loaded, without duplicates", () => {
    let model = reduce(emptyModel(), { type: "thread", threadId: "t1", messages: [text("m3", "c"), text("m4", "d")], more: true });
    model = reduce(model, { type: "thread", threadId: "t1", messages: [text("m1", "a"), text("m2", "b"), text("m3", "c")], more: false, older: true });
    expect(model.threads.t1!.map((message) => message.id)).toEqual(["m1", "m2", "m3", "m4"]);
    expect(model.more.t1).toBe(false);
  });

  it("merges a bot frame, keeping unchanged tasks when only some were sent", () => {
    let model = reduce(emptyModel(), { type: "bots", bots: [bot({ tasks: [{ threadId: "t1", title: "One" }, { threadId: "t2", title: "Two" }] as WireBot["tasks"] })] });
    model = applyFrame(model, { kind: "bot", bot: bot({ activity: "working", tasks: [{ threadId: "t2", title: "Two, renamed" }] as WireBot["tasks"] }), tasksPartial: true });
    expect(model.bots[0]!.activity).toBe("working");
    expect(model.bots[0]!.tasks!.map((task) => task.title)).toEqual(["One", "Two, renamed"]);
  });

  it("asks for a reload when the stream could not resume, and orders and deletes bots", () => {
    let model = reduce(emptyModel(), { type: "bots", bots: [bot({ id: "a" }), bot({ id: "b" })] });
    expect(applyFrame(model, { kind: "hello", cursor: "s:1", resumed: true }).stale).toBe(false);
    expect(applyFrame(model, { kind: "hello", cursor: "s:1", resumed: false }).stale).toBe(true);
    model = applyFrame(model, { kind: "bots.order", botIds: ["b", "a"] });
    expect(model.bots.map((item) => item.id)).toEqual(["b", "a"]);
    model = applyFrame(model, { kind: "bot.deleted", botId: "b" });
    expect(model.bots.map((item) => item.id)).toEqual(["a"]);
  });
});

describe("a bot with several conversations", () => {
  it("stops the busy conversation's live turn and reads every unread one", () => {
    const tasks = [{ threadId: "t1", title: "Now" }, { threadId: "t2", title: "Background", busy: true, unread: true, turnStartedAt: 100 }] as WireBot["tasks"];
    const scout = bot({ busy: true, unread: true, tasks });
    expect(busyThread(scout)).toBe("t2");
    expect(busyThread(bot({ tasks: [...tasks!, { threadId: "t1", title: "Now", busy: true }] as WireBot["tasks"] }))).toBe("t1");
    expect(unreadThreads(scout)).toEqual(["t2"]);
    expect([threadWorking(scout, "t1"), threadWorking(scout, "t2"), threadWorking(bot({ busy: true }), "t1")]).toEqual([false, true, true]);
    expect(unreadThreads(bot({ unread: true }))).toEqual(["t1"]);
    let model = reduce(emptyModel(), { type: "thread", threadId: "t2", messages: [{ ...text("a", "a"), at: 50, turnId: "old" }], more: false });
    expect(liveTurnId(model, scout, "t2")).toBeUndefined();
    model = reduce(model, { type: "sent", threadId: "t2", message: { ...text("b", "b"), at: 120, turnId: "turn-2" } });
    expect(liveTurnId(model, scout, "t2")).toBe("turn-2");
  });
});

describe("tool steps", () => {
  const step = (id: string, name: string, ok?: boolean) => ({ id, role: "bot", kind: "activity", tool: { name, ...(ok === undefined ? {} : { ok }) } }) as WireMessage;

  it("hides digests and plain steps as the desktop does, and keeps stops and failures", () => {
    expect(quietRow({ id: "d", role: "bot", kind: "digest", text: "[digest] · no tool calls" } as WireMessage)).toBe(true);
    expect(quietRow(step("a", "Bash"))).toBe(true);
    expect(quietRow(step("b", "Bash", false))).toBe(false);
    expect(quietRow(step("c", "stopped: You stopped this."))).toBe(false);
    expect(quietRow(text("t", "hello"))).toBe(false);
  });

  it("names the running turn's newest step until the person writes again", () => {
    let model = reduce(emptyModel(), { type: "thread", threadId: "t1", messages: [text("q", "go", "user"), step("s1", "Bash"), step("s2", "Read")], more: false });
    expect(currentStep(model, "t1")).toBe("Read");
    model = reduce(model, { type: "sent", threadId: "t1", message: text("q2", "again", "user") });
    expect(currentStep(model, "t1")).toBeNull();
  });
});

describe("edited conversations", () => {
  const node = (id: string, parentId: string | null, role: "bot" | "user" = "bot") => ({ ...text(id, id, role), parentId });

  it("shows only the path to the active leaf, and follows the computer's branch switch", () => {
    const messages = [node("q1", null, "user"), node("a1", "q1"), node("q2", null, "user"), node("a2", "q2")];
    let model = reduce(emptyModel(), { type: "thread", threadId: "t1", messages, more: false, leaf: "a2" });
    expect(visibleMessages(model, "t1")!.map((message) => message.id)).toEqual(["q2", "a2"]);
    model = applyFrame(model, { kind: "thread", threadId: "t1", activeLeafId: "a1" });
    expect(visibleMessages(model, "t1")!.map((message) => message.id)).toEqual(["q1", "a1"]);
  });

  it("moves the leaf to a new reply on it, but not to a late insert on another branch", () => {
    let model = reduce(emptyModel(), { type: "thread", threadId: "t1", messages: [node("q1", null, "user"), node("a1", "q1"), node("q2", null, "user")], more: false, leaf: "q2" });
    model = applyFrame(model, { kind: "message", threadId: "t1", message: node("a2", "q2") });
    model = applyFrame(model, { kind: "message", threadId: "t1", message: node("late", "a1") });
    expect(visibleMessages(model, "t1")!.map((message) => message.id)).toEqual(["q2", "a2"]);
    expect(lastLine(model, bot())?.text).toBe("a2");
  });
});

describe("the fleet and what needs you", () => {
  const ask = (id: string, at: number, fields: Partial<OptionCardData> = {}) => ({ id, role: "bot", kind: "options", at, card: card(fields) }) as WireMessage;

  it("seeds each bot's thread from the bot list, keeping older pages already read", () => {
    let model = reduce(emptyModel(), { type: "thread", threadId: "t1", messages: [text("m1", "old"), text("m2", "b")], more: false });
    model = reduce(model, { type: "fleet", bots: [{ ...bot(), messages: [text("m2", "b"), text("m3", "new")], hasMore: true }] });
    expect(model.threads.t1!.map((message) => message.id)).toEqual(["m1", "m2", "m3"]);
    expect(model.bots[0]).not.toHaveProperty("messages");
    model = reduce(model, { type: "fleet", bots: [{ ...bot({ id: "b2", threadId: "t2" }), messages: [text("x", "y")], hasMore: true }] });
    expect(model.more.t2).toBe(true);
  });

  it("replaces a loaded thread when the newest page does not reach it, so older pages fill the gap", () => {
    let model = reduce(emptyModel(), { type: "thread", threadId: "t1", messages: [text("m1", "a"), text("m2", "b")], more: false });
    model = reduce(model, { type: "fleet", bots: [{ ...bot(), messages: [text("m8", "h"), text("m9", "i")], hasMore: true }] });
    expect(model.threads.t1!.map((message) => message.id)).toEqual(["m8", "m9"]);
    expect(model.more.t1).toBe(true);
  });

  it("keeps a loaded older branch the thread still shows when the newest page holds only other branches", () => {
    let model = reduce(emptyModel(), { type: "thread", threadId: "t1", messages: [text("m1", "a"), text("m2", "b")], more: false, leaf: "m2" });
    model = reduce(model, { type: "fleet", bots: [{ ...bot(), messages: [text("m8", "h"), text("m9", "i")], hasMore: true, activeLeafId: "m2" }] });
    expect(model.threads.t1!.map((message) => message.id)).toEqual(["m1", "m2", "m8", "m9"]);
  });

  it("lists open cards newest first, and bots waiting on you without a loaded card", () => {
    let model = reduce(emptyModel(), {
      type: "fleet",
      bots: [
        { ...bot({ id: "a", threadId: "ta" }), messages: [ask("q1", 10), ask("q2", 30, { answered: "Allow" }), ask("q3", 20)] },
        { ...bot({ id: "b", threadId: "tb", activity: "waiting-on-you" }), messages: [] },
        { ...bot({ id: "c", threadId: "tc", activity: "waiting-on-you" }), messages: [ask("q4", 5)] },
      ],
    });
    const { asks, waiting } = openAsks(model);
    expect(asks.map((item) => item.message.id)).toEqual(["q3", "q1", "q4"]);
    expect(waiting.map((item) => [item.bot.id, item.threadId])).toEqual([["b", "tb"]]);
    model = reduce(model, { type: "cardAnswered", threadId: "ta", messageId: "q3", answer: "Deny" });
    expect(openAsks(model).asks.map((item) => item.message.id)).toEqual(["q1", "q4"]);
  });

  it("lists a waiting conversation the phone has not opened, then its card once that conversation loads", () => {
    const tasks = [{ threadId: "t1", title: "One" }, { threadId: "t2", title: "Two", activity: "waiting-on-you" }] as WireBot["tasks"];
    let model = reduce(emptyModel(), { type: "fleet", bots: [{ ...bot({ activity: "waiting-on-you", tasks }), messages: [text("m1", "hi")] }] });
    expect(waitingThreads(model.bots).map((item) => item.threadId)).toEqual(["t2"]);
    expect(openAsks(model).waiting.map((item) => item.threadId)).toEqual(["t2"]);
    expect(needsYou(model)).toEqual({ count: 1, first: "Scout needs you" });
    model = reduce(model, { type: "thread", threadId: "t2", messages: [{ ...text("q1", ""), kind: "options", card: card() } as WireMessage], more: false });
    expect(openAsks(model).asks.map((item) => [item.threadId, item.message.id])).toEqual([["t2", "q1"]]);
    expect(openAsks(model).waiting).toEqual([]);
  });

  it("names the loaded conversations other than the current ones that hold a request, for a full sync to reload", () => {
    const tasks = [{ threadId: "t1", title: "One" }, { threadId: "t2", title: "Two" }, { threadId: "t3", title: "Three" }, { threadId: "t4", title: "Four", activity: "waiting-on-you" }] as WireBot["tasks"];
    let model = reduce(emptyModel(), { type: "fleet", bots: [{ ...bot({ tasks }), messages: [{ ...text("q0", ""), kind: "options", card: card() } as WireMessage] }] });
    model = reduce(model, { type: "thread", threadId: "t2", messages: [{ ...text("q1", ""), kind: "options", card: card() } as WireMessage], more: false });
    model = reduce(model, { type: "thread", threadId: "t3", messages: [text("m1", "hi")], more: false });
    model = reduce(model, { type: "thread", threadId: "t4", messages: [text("m2", "hi")], more: false });
    expect(otherAskThreads(model)).toEqual(["t2", "t4"]);
  });

  it("keeps open cards from a bot's other loaded threads after it switches chats", () => {
    let model = reduce(emptyModel(), { type: "bots", bots: [bot({ threadId: "t2", tasks: [{ threadId: "t1", title: "One" }, { threadId: "t2", title: "Two" }] as WireBot["tasks"] })] });
    model = reduce(model, { type: "thread", threadId: "t1", messages: [{ ...text("q1", ""), kind: "options", card: card() } as WireMessage], more: false });
    model = reduce(model, { type: "thread", threadId: "t2", messages: [{ ...text("i1", ""), kind: "options", card: card(), helperIntro: true } as WireMessage], more: false });
    expect(openAsks(model).asks.map((item) => [item.threadId, item.message.id])).toEqual([["t1", "q1"]]);
  });
});

describe("cards", () => {
  it("is open only while it still takes an answer", () => {
    expect(cardOpen(card())).toBe(true);
    for (const settled of [{ answered: "Allow" }, { dismissed: true }, { expired: true }, { stopped: true }, { options: [] }]) {
      expect(cardOpen(card(settled))).toBe(false);
    }
  });

  it("answers a live approval through its thread's respond route, as the desktop does", () => {
    expect(cardAnswerRequests("b1", "t1", "m1", card({ requestId: "r1", tool: "Bash" }), "Deny")).toEqual([
      { method: "POST", path: "/api/threads/t1/respond", json: { requestId: "r1", behavior: "deny" } },
    ]);
    expect(cardAnswerRequests("b1", "t1", "m1", card({ requestId: "r1", tool: "Bash" }), "Allow")[0]!.json).toEqual({ requestId: "r1", behavior: "allow" });
    expect(cardAnswerRequests("b1", "t1", "m1", card({ requestId: "r2", options: ["Red", "Blue"] }), "Blue")[0]!.json).toEqual({ requestId: "r2", behavior: "answer", message: "Blue" });
  });

  it("answers a card without a live request by marking it and sending the answer", () => {
    expect(cardAnswerRequests("b 1", "t1", "m/1", card({ options: ["Yes", "No"] }), "Yes")).toEqual([
      { method: "PATCH", path: "/api/bots/b%201/cards/m%2F1", json: { answered: "Yes", dismissed: true, threadId: "t1" } },
      { method: "POST", path: "/api/bots/b%201/messages", json: { text: "Yes", threadId: "t1", sendId: "answer-m_1______" } },
    ]);
  });

  it("gives every answer to the same card the same valid sendId", () => {
    const id = answerSendId("01J/long:id");
    expect(id).toBe(answerSendId("01J/long:id"));
    expect(id).toMatch(/^[A-Za-z0-9_-]{16,80}$/);
    expect(answerSendId("x".repeat(200))).toHaveLength(80);
  });
});

describe("what rows say", () => {
  it("names a bot's state", () => {
    expect(botStatus(bot({ activity: "waiting-on-you" })).tone).toBe("needs");
    expect(botStatus(bot({ busy: true })).label).toBe("Working");
    expect(botStatus(bot()).tone).toBe("idle");
  });

  it("draws text and skips rows the phone does not draw yet", () => {
    expect(messageText(text("m", "hello"))).toBe("hello");
    expect(messageText({ id: "d", role: "bot", kind: "digest" } as WireMessage)).toBeNull();
  });

  it("describes the connection: a countdown while waiting, 'off' once offline, and why it stopped", () => {
    const now = 1_000_000;
    expect(connectionLine({ kind: "waiting", retryAt: now + 4_200, attempt: 2, offline: false }, now)!.text).toBe("Reconnecting in 5s…");
    expect(connectionLine({ kind: "waiting", retryAt: now + 15_000, attempt: 6, offline: true }, now)!.text).toMatch(/^Can't reach the computer/);
    expect(connectionLine({ kind: "waiting", retryAt: now + 15_000, attempt: 6, offline: true }, now, false)!.text).toMatch(/^This iPhone is offline/);
    expect(connectionLine({ kind: "stopped", reason: "removed" }, now, false)!.text).toMatch(/removed/);
    expect(connectionLine({ kind: "stopped", reason: "removed" }, now)!.tone).toBe("stop");
    expect(connectionLine({ kind: "connecting", route: "wss://relay.example.com/v1/phone", attempt: 0 }, now)!.text).toMatch(/relay/);
  });
});

describe("home", () => {
  it("pins the main bot and puts bots that need the person first", () => {
    const model = reduce(emptyModel(), {
      type: "bots",
      bots: [
        bot({ id: "a", name: "Idle" }),
        bot({ id: "main", name: "Main", defaultBot: {} as WireBot["defaultBot"] }),
        bot({ id: "w", name: "Busy", activity: "working" }),
        bot({ id: "n", name: "Asks", activity: "waiting-on-you" }),
      ],
    });
    const { main, team } = homeSections(model);
    expect(main?.id).toBe("main");
    expect(team.map((item) => item.id)).toEqual(["n", "w", "a"]);
  });

  it("previews the newest readable line and skips work lines", () => {
    const model = reduce(emptyModel(), {
      type: "thread",
      threadId: "t1",
      messages: [text("m1", "first"), text("m2", "hello\nthere", "user"), { id: "m3", role: "bot", kind: "digest", text: "[digest] · tools: Bash ×1" } as WireMessage],
      more: false,
    });
    expect(lastLine(model, bot())).toEqual({ text: "hello there", at: undefined, mine: true });
    expect(workLine(model.threads.t1![2]!)).toBe("tools: Bash ×1");
    expect(workLine({ id: "m4", role: "bot", kind: "activity", tool: { name: "Bash" } } as WireMessage)).toBe("Bash");
  });
});

describe("chat dividers", () => {
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
  const line = (id: string, role: "user" | "bot", time: number) => ({ id, role, kind: "text", text: id, at: time }) as WireMessage;

  it("marks a new day and an hour of quiet, not every message", () => {
    const rows = chatRows([line("a", "user", at(5, 9)), line("b", "bot", at(5, 9, 2)), line("c", "user", at(5, 11)), line("d", "bot", at(6, 8))]);
    expect(rows.map((row) => (row.kind === "time" ? `time:${row.day}` : row.kind === "message" ? row.message.id : row.kind))).toEqual(
      ["time:true", "a", "b", "time:false", "c", "time:true", "d"]);
  });

  it("puts New messages above the bot's first reply since the person last wrote", () => {
    const messages = [line("a", "user", at(5, 9)), line("b", "bot", at(5, 9, 1)), line("c", "bot", at(5, 9, 2))];
    expect(firstUnread(messages)).toBe("b");
    expect(chatRows(messages, "b").map((row) => row.kind)).toEqual(["time", "message", "unread", "message", "message"]);
    expect(firstUnread([...messages, line("d", "user", at(5, 9, 3))])).toBeNull();
  });
});

describe("pinned bots", () => {
  it("come first on the home screen, after the main bot", () => {
    const bot = (id: string, extra: Partial<WireBot> = {}) => ({ id, name: id, threadId: `t-${id}`, ...extra }) as WireBot;
    const model = { ...emptyModel(), bots: [bot("main", { defaultBot: {} }), bot("a", { unread: true }), bot("b", { pinned: true })] };
    expect(homeSections(model).team.map((item) => item.id)).toEqual(["b", "a"]);
  });
});

describe("requests only the computer can answer", () => {
  const bot = (fields: Partial<WireBot> = {}) => ({ id: "b1", name: "Ada", threadId: "t1", ...fields }) as WireBot;
  const secret = (id: string, at: number, fields = {}) => ({ id, role: "bot", kind: "secret", at, secret: { target: "custom", label: "Shop API key", description: "", placeholder: "", helpUrl: "", requestKey: id, ...fields } }) as unknown as WireMessage;
  const signIn = (id: string, at: number, fields = {}) => ({ id, role: "bot", kind: "signin", at, signIn: { url: "https://shop.example", site: "shop.example", place: { kind: "loopback" }, ...fields } }) as unknown as WireMessage;

  it("lists open password and sign-in requests, newest first, and keeps their bot out of the bare waiting list", () => {
    let model = emptyModel();
    model = reduce(model, { type: "fleet", bots: [
      { ...bot({ activity: "waiting-on-you" }), messages: [secret("s1", 10), signIn("g1", 20), secret("s2", 30, { provided: true })] },
    ] });
    const { handoffs, waiting } = openAsks(model);
    expect(handoffs.map((item) => [item.message.id, item.kind])).toEqual([["g1", "signin"], ["s1", "secret"]]);
    expect(waiting).toEqual([]);
  });

  it("counts a lone sign-in request on the home screen, and stops once the computer finishes it", () => {
    const waiting = reduce(emptyModel(), { type: "fleet", bots: [{ ...bot({ activity: "waiting-on-you" }), messages: [signIn("g1", 20)] }] });
    expect(waiting.synced).toBe(true);
    expect(needsYou(waiting)).toEqual({ count: 1, first: "Ada: Wants you to sign in to shop.example · on the computer" });
    const done = reduce(waiting, { type: "fleet", bots: [{ ...bot(), messages: [signIn("g1", 20, { done: true })] }] });
    expect(needsYou(done)).toEqual({ count: 0, first: null });
  });

  it("drops a request once the computer settles it", () => {
    for (const fields of [{ provided: true }, { savedAt: 1 }, { dismissed: true }, { superseded: true }, { stopped: true }]) {
      expect(handoffText(secret("s", 1, fields)).settled).not.toBeNull();
    }
    for (const fields of [{ done: true }, { cancelled: true }, { expired: true }, { superseded: true }, { stopped: true }, { answeredInChat: true }, { savedLogin: "shop.example" }]) {
      const model = reduce(emptyModel(), { type: "fleet", bots: [{ ...bot(), messages: [signIn("g", 1, fields)] }] });
      expect(openAsks(model).handoffs).toEqual([]);
    }
    expect(handoffText(signIn("g", 1))).toEqual({ title: "Wants you to sign in to shop.example", reason: undefined, settled: null });
    expect(handoffText(signIn("g", 1, { instruction: "Solve the captcha", reason: "To check out" }))).toMatchObject({ title: "Solve the captcha", reason: "On shop.example · To check out" });
    expect(handoffText(signIn("g", 1, { expired: true })).settled).toBe("Expired");
  });
});

describe("the outbox across restarts", () => {
  it("reads back only well-formed saved messages, each waiting for the person to send it again", () => {
    const saved = [{ sendId: "ios-a-1", botId: "b1", threadId: "t1", text: "hi", at: 5, error: "old" }, { sendId: 3 }, null];
    expect(restoredOutbox(saved)).toEqual([{ sendId: "ios-a-1", botId: "b1", threadId: "t1", text: "hi", at: 5, error: NOT_CONFIRMED }]);
    expect(restoredOutbox("nope")).toEqual([]);
  });

  it("drops a message the computer already shows, so a lost reply does not leave a copy to send twice", () => {
    const model = reduce(emptyModel(), { type: "thread", threadId: "t1", messages: [{ id: "m1", role: "user", kind: "text", text: "hi", sendId: "ios-a-1" } as WireMessage], more: false });
    const outbox = [
      { sendId: "ios-a-1", botId: "b1", threadId: "t1", text: "hi", at: 5 },
      { sendId: "ios-a-2", botId: "b1", threadId: "t1", text: "there", at: 6 },
    ];
    expect(unconfirmedSends(outbox, model).map((item) => item.sendId)).toEqual(["ios-a-2"]);
    const kept = outbox.slice(1);
    expect(unconfirmedSends(kept, model)).toBe(kept);
  });
});

describe("channels", () => {
  const room = (fields: Partial<WireGroup> = {}): WireGroup => ({ id: "g1", threadId: "gt1", name: "Launch", memberIds: ["b1", "b2"], unread: false, createdAt: 1, ...fields }) as WireGroup;

  it("seeds each channel's thread from the bot list, and follows group frames", () => {
    let model = reduce(emptyModel(), { type: "fleet", bots: [bot()], groups: [{ ...room(), messages: [text("m1", "hi")], hasMore: true }] });
    expect(model.groups.map((group) => group.id)).toEqual(["g1"]);
    expect(model.threads.gt1!.map((message) => message.id)).toEqual(["m1"]);
    expect(model.more.gt1).toBe(true);
    expect("messages" in model.groups[0]!).toBe(false);
    model = applyFrame(model, { kind: "group", group: room({ busyBotId: "b2", unread: true }) });
    expect(groupWorking(model.groups[0]!)).toBe(true);
    expect(model.groups[0]!.unread).toBe(true);
    model = applyFrame(model, { kind: "group", group: room({ busyBotId: null, working: true, tasks: [{ threadId: "gt1", title: "", createdAt: 1, working: true }, { threadId: "other", title: "", createdAt: 1, working: false }] }) });
    expect(groupWorking(model.groups[0]!)).toBe(true);
    model = applyFrame(model, { kind: "group", group: room({ working: true, tasks: [{ threadId: "gt1", title: "", createdAt: 1, working: false }, { threadId: "other", title: "", createdAt: 1, working: true }] }) });
    expect(groupWorking(model.groups[0]!)).toBe(false);
    model = applyFrame(model, { kind: "group", group: room({ id: "g2", threadId: "gt2", name: "Support" }) });
    model = applyFrame(model, { kind: "group.deleted", groupId: "g1" });
    expect(model.groups.map((group) => group.id)).toEqual(["g2"]);
  });

  it("keeps the channels it had when a fleet arrives without them", () => {
    let model = reduce(emptyModel(), { type: "fleet", bots: [bot()], groups: [room()] });
    model = reduce(model, { type: "fleet", bots: [bot()] });
    expect(model.groups).toHaveLength(1);
  });

  it("lists rooms the person made, unread first, then the newest talk, with who said the last line", () => {
    const said = { ...text("m1", "Shipped", "bot"), at: 50, from: { botId: "b2", name: "Writer", color: "red" } } as WireMessage;
    const model = reduce(emptyModel(), {
      type: "fleet",
      bots: [bot(), bot({ id: "b2", threadId: "t2", name: "Writer" })],
      groups: [room({ id: "old", threadId: "o", createdAt: 10 }), { ...room({ id: "new", threadId: "n", createdAt: 5 }), messages: [said] }, room({ id: "dm", threadId: "d", dm: true }), room({ id: "unread", threadId: "u", unread: true })],
    });
    expect(homeChannels(model).map((group) => group.id)).toEqual(["unread", "new", "old"]);
    expect(threadLastLine(model, "n")).toEqual({ text: "Shipped", at: 50, mine: false, from: "Writer" });
    expect(groupMembers(model, room({ memberIds: ["b2", "gone", "b1"] })).map((member) => member.name)).toEqual(["Writer", "Scout"]);
  });
});

describe("chat extras", () => {
  it("keeps the computer's waiting messages from the bot list and the live frame", () => {
    let model = reduce(emptyModel(), { type: "fleet", bots: [bot()], queued: { t1: [{ queueId: "q1", text: "and the price?" }] } });
    expect(model.queued.t1?.[0]?.text).toBe("and the price?");
    model = reduce(model, { type: "fleet", bots: [bot()] });
    expect(model.queued.t1).toHaveLength(1);
    model = applyFrame(model, { kind: "bot.queued", queues: {} });
    expect(model.queued).toEqual({});
  });

  it("lists only chats that are not hidden, and finds the pinned message", () => {
    const tasks = [
      { threadId: "t1", title: "Main", createdAt: 1, pinnedMessageId: "m2" },
      { threadId: "t2", title: "Old", createdAt: 2, archivedAt: 5 },
    ] as WireBot["tasks"];
    const scout = bot({ tasks });
    expect(openChats(scout).map((task) => task.threadId)).toEqual(["t1"]);
    const model = reduce(emptyModel(), { type: "thread", threadId: "t1", messages: [{ id: "m1", role: "user", kind: "text", text: "hi", at: 1 }, { id: "m2", role: "bot", kind: "text", text: "Prices are in the sheet.", at: 2 }] as WireMessage[], more: false });
    expect(pinnedMessage(model, scout)?.message?.text).toBe("Prices are in the sheet.");
    expect(pinnedMessage(emptyModel(), scout)).toEqual({ id: "m2" });
    expect(pinnedMessage(model, bot({ tasks: [{ threadId: "t1", title: "", createdAt: 1 }] as WireBot["tasks"] }))).toBeUndefined();
  });

  it("says how full the chat's context is", () => {
    expect(contextUse(undefined)).toBeNull();
    expect(contextUse({ threadId: "t1", title: "", createdAt: 1, usage: { input: 1, output: 1, costUsd: null, turns: 1, context: { tokens: 45_200, window: 200_000 } } })).toBe("Context: 45k of 200k tokens (23%)");
    expect(contextUse({ threadId: "t1", title: "", createdAt: 1, usage: { input: 1, output: 1, costUsd: null, turns: 1, context: { tokens: 800 } } })).toBe("Context: 800 tokens");
  });
});

describe("how the phone reaches the computer", () => {
  it("names the way in words and keeps the address for the details page", () => {
    expect(connectionSummary({ kind: "open", route: "wss://ccodex.pro/v1/phone" } as never)).toBe("Connected through the relay");
    expect(connectionSummary({ kind: "open", route: "ws://192.168.3.19:8810/v1/e2e" } as never)).toBe("Connected on this network");
    expect(connectionSummary({ kind: "waiting", retryAt: 0, attempt: 6, offline: true })).toBe("Can't reach the computer");
    expect(routeKind("wss://ccodex.pro/v1/phone")).toBe("relay");
    expect(routeHost("ws://192.168.3.19:8810/v1/e2e")).toBe("192.168.3.19:8810");
  });
});

describe("editing a message with attachments", () => {
  it("keeps the attachment lines", async () => {
    const { attachmentTagLines } = await import("../src/lib/attachments.ts");
    expect(attachmentTagLines('look\n\n<attached-image path="/u/a.png" name="a.png" />')).toEqual(['<attached-image path="/u/a.png" name="a.png" />']);
  });
});
