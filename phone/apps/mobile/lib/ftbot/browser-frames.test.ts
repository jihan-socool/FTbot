import { describe, expect, it } from "vitest";
import { createFrameFeed, frameOf } from "./browser-frames";

const event = (seq: number, data = `/9j/${seq}AAA`) =>
  JSON.stringify({ seq, data, metadata: { deviceWidth: 390, deviceHeight: 800 } });

function feedWithAcks() {
  const acks: number[] = [];
  const answers: Array<() => void> = [];
  let clock = 0;
  const feed = createFrameFeed(
    (seq) => {
      acks.push(seq);
      return new Promise<void>((resolve) => answers.push(resolve));
    },
    () => clock,
  );
  return {
    feed,
    acks,
    answer: async () => {
      answers.shift()?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    tick: (ms: number) => (clock += ms),
  };
}

describe("browser frames", () => {
  it("reads a frame event without touching the rest of the page state", () => {
    expect(frameOf(event(3))).toMatchObject({ seq: 3, width: 390, height: 800, uri: "data:image/jpeg;base64,/9j/3AAA", bytes: 6 });
    expect(frameOf("{}")).toBeNull();
    expect(frameOf("not json")).toBeNull();
  });

  it("shows the newest frame next when several arrive during a slow decode, and skips the rest", () => {
    const { feed } = feedWithAcks();
    feed.push(frameOf(event(1))!);
    feed.push(frameOf(event(2))!);
    feed.push(frameOf(event(3))!);
    feed.push(frameOf(event(4))!);
    expect(feed.current().painting?.seq).toBe(1);
    feed.painted(1);
    expect(feed.current()).toMatchObject({ shown: { seq: 1 }, painting: { seq: 4 } });
    feed.painted(4);
    expect(feed.current()).toMatchObject({ shown: { seq: 4 }, painting: null });
    expect(feed.stats().skipped).toBe(2);
  });

  it("acknowledges painted frames one at a time, the newest when several wait", async () => {
    const { feed, acks, answer } = feedWithAcks();
    for (const seq of [1, 2, 3]) {
      feed.push(frameOf(event(seq))!);
      feed.painted(seq);
    }
    expect(acks).toEqual([1]);
    await answer();
    expect(acks).toEqual([1, 3]);
    await answer();
    expect(acks).toEqual([1, 3]);
  });

  it("counts a picture identical to the one shown as painted, since its image never loads again", async () => {
    const { feed, acks, answer } = feedWithAcks();
    feed.push(frameOf(event(1, "/9j/SAME"))!);
    feed.painted(1);
    feed.push(frameOf(event(2, "/9j/SAME"))!);
    expect(feed.current()).toMatchObject({ shown: { seq: 1 }, painting: null });
    await answer();
    expect(acks).toEqual([1, 2]);
    feed.push(frameOf(event(3))!);
    feed.push(frameOf(event(4, "/9j/3AAA"))!);
    feed.painted(3);
    expect(feed.current()).toMatchObject({ shown: { seq: 3 }, painting: null });
    await answer();
    expect(acks).toEqual([1, 2, 4]);
  });

  it("ignores a paint for a frame it no longer waits for", () => {
    const { feed, acks } = feedWithAcks();
    feed.push(frameOf(event(1))!);
    feed.painted(7);
    expect(feed.current().shown).toBeNull();
    expect(acks).toEqual([]);
  });

  it("counts painted frames per second, traffic, and the median input round trip", () => {
    const { feed, tick } = feedWithAcks();
    for (let seq = 1; seq <= 30; seq += 1) {
      feed.push(frameOf(event(seq, `${seq}`.padEnd(4096, "A")))!);
      feed.painted(seq);
      tick(66);
    }
    feed.sent(120, 2048);
    feed.sent(400, 0);
    feed.sent(150, 0);
    const stats = feed.stats();
    expect(stats.fps).toBe(15);
    expect(stats.downKBps).toBe(45);
    expect(stats.upKBps).toBe(1);
    expect(stats.latencyMs).toBe(150);
  });
});
