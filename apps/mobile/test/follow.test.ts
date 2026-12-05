import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventStreamRefused, followEvents } from "../src/core/follow.ts";
import { HttpError, type EventStream, type ServerEvent } from "../src/core/http.ts";
import { SessionClosed, StreamReset } from "../src/core/session.ts";

const event = (id: string | null, data = `d${id}`): ServerEvent => ({ id, event: "message", data });

function stream(events: ServerEvent[], end: Error | "hang" | null, status = 200): EventStream & { closes: number } {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const result = {
    status,
    headers: new Map<string, string>(),
    closes: 0,
    events: (async function* () {
      for (const item of events) yield item;
      if (end === "hang") await released;
      else if (end) throw end;
    })(),
    close() {
      result.closes += 1;
      release();
    },
  };
  return result;
}

describe("followEvents", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function take(source: AsyncGenerator<ServerEvent>, count: number): Promise<ServerEvent[]> {
    const taken: ServerEvent[] = [];
    const reading = (async () => {
      for await (const item of source) {
        taken.push(item);
        if (taken.length === count) break;
      }
    })();
    await vi.runAllTimersAsync();
    await reading;
    return taken;
  }

  it("opens again after a drop or a cut chunked body, and resumes from the last event id it saw", async () => {
    const asked: Array<string | null> = [];
    const streams = [
      stream([event("1"), event(null, "keep"), event("2")], new SessionClosed(1006)),
      stream([event("3")], new StreamReset()),
      stream([event("4")], new HttpError("chunk_size")),
      stream([event("5")], null),
    ];
    const followed = followEvents({ lastEventId: "0", open: async (id) => (asked.push(id), streams[asked.length - 1]!) });
    const taken = await take(followed.events, 6);
    expect(taken.map((item) => item.data)).toEqual(["d1", "keep", "d2", "d3", "d4", "d5"]);
    expect(asked).toEqual(["0", "2", "3", "4"]);
    expect(streams.every((item) => item.closes > 0)).toBe(true);
  });

  it("tries again when opening fails because the session dropped", async () => {
    let tries = 0;
    const followed = followEvents({
      open: async () => {
        tries += 1;
        if (tries === 1) throw new SessionClosed(1006);
        return stream([event("1")], "hang");
      },
    });
    expect((await take(followed.events, 1)).map((item) => item.id)).toEqual(["1"]);
    expect(tries).toBe(2);
  });

  it("close ends the events while they wait for the next one, and closes the stream", async () => {
    const quiet = stream([event("1")], "hang");
    const followed = followEvents({ open: async () => quiet });
    expect((await followed.events.next()).value).toEqual(event("1"));
    const waiting = followed.events.next();
    await vi.advanceTimersByTimeAsync(0);
    followed.close();
    await expect(waiting).resolves.toEqual({ done: true, value: undefined });
    expect(quiet.closes).toBeGreaterThan(0);
  });

  it("close ends the events during the pause before opening again", async () => {
    let opens = 0;
    const followed = followEvents({ open: async () => (opens += 1, stream([event(String(opens))], null)) });
    await followed.events.next();
    const waiting = followed.events.next();
    await vi.advanceTimersByTimeAsync(0);
    followed.close();
    await expect(waiting).resolves.toEqual({ done: true, value: undefined });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(opens).toBe(1);
  });

  it("close ends the events while open still waits for the computer, and closes the late stream", async () => {
    let answer!: (stream: EventStream) => void;
    const followed = followEvents({ open: () => new Promise((resolve) => (answer = resolve)) });
    const waiting = followed.events.next();
    await vi.advanceTimersByTimeAsync(0);
    followed.close();
    await expect(waiting).resolves.toEqual({ done: true, value: undefined });
    const late = stream([event("1")], "hang");
    answer(late);
    await vi.advanceTimersByTimeAsync(0);
    expect(late.closes).toBeGreaterThan(0);
  });

  it("gives no events already parsed from the same read after close", async () => {
    const batch = stream([event("1"), event("2"), event("3")], "hang");
    const followed = followEvents({ open: async () => batch });
    expect((await followed.events.next()).value).toEqual(event("1"));
    followed.close();
    await expect(followed.events.next()).resolves.toEqual({ done: true, value: undefined });
  });

  it("throws on a status other than 200 and closes that stream", async () => {
    const refused = stream([], null, 401);
    const followed = followEvents({ open: async () => refused });
    await expect(followed.events.next()).rejects.toEqual(new EventStreamRefused(401));
    expect(refused.closes).toBeGreaterThan(0);
  });

  it("passes on an error that a reconnect cannot fix", async () => {
    const followed = followEvents({ open: async () => stream([event("1")], new TypeError("bad")) });
    await followed.events.next();
    await expect(followed.events.next()).rejects.toBeInstanceOf(TypeError);
  });

  it("passes on what open throws when the connection has stopped", async () => {
    const stopped = new Error("connection stopped (removed)");
    const followed = followEvents({ open: async () => Promise.reject(stopped) });
    await expect(followed.events.next()).rejects.toBe(stopped);
  });
});
