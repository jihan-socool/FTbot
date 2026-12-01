import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followEvents } from "../src/core/follow.ts";
import { HttpError, type EventStream, type ServerEvent } from "../src/core/http.ts";
import { SessionClosed, StreamReset } from "../src/core/session.ts";

const event = (id: string | null, data = `d${id}`): ServerEvent => ({ id, event: "message", data });

function stream(events: ServerEvent[], end: Error | null, status = 200): EventStream & { closes: number } {
  const result = {
    status,
    headers: new Map<string, string>(),
    closes: 0,
    events: (async function* () {
      for (const item of events) yield item;
      if (end) throw end;
    })(),
    close() {
      result.closes += 1;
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

  it("opens again after a drop and resumes from the last event id it saw", async () => {
    const asked: Array<string | null> = [];
    const streams = [
      stream([event("1"), event(null, "keep"), event("2")], new SessionClosed(1006)),
      stream([event("3")], new StreamReset()),
      stream([event("4")], null),
    ];
    const taken = await take(followEvents({ lastEventId: "0", open: async (id) => (asked.push(id), streams[asked.length - 1]!) }), 5);
    expect(taken.map((item) => item.data)).toEqual(["d1", "keep", "d2", "d3", "d4"]);
    expect(asked).toEqual(["0", "2", "3"]);
    expect(streams.map((item) => item.closes > 0)).toEqual([true, true, true]);
  });

  it("throws on a status other than 200 and closes that stream", async () => {
    const refused = stream([], null, 401);
    const source = followEvents({ open: async () => refused });
    await expect(source.next()).rejects.toBeInstanceOf(HttpError);
    expect(refused.closes).toBeGreaterThan(0);
  });

  it("passes on an error that a reconnect cannot fix", async () => {
    const source = followEvents({ open: async () => stream([event("1")], new TypeError("bad")) });
    await source.next();
    await expect(source.next()).rejects.toBeInstanceOf(TypeError);
  });

  it("passes on what open throws when the connection has stopped", async () => {
    const stopped = new Error("connection stopped (removed)");
    const source = followEvents({ open: async () => Promise.reject(stopped) });
    await expect(source.next()).rejects.toBe(stopped);
  });
});
