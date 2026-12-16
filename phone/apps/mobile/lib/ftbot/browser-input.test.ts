import { describe, expect, it, vi } from "vitest";
import { click, hover, key, scroll, typed } from "./browser-live";
import { BATCH_BYTES, createInputQueue, type InputBody, QUEUE_LIMIT } from "./browser-input";

const LATENCY_MS = 300;

function slowComputer(latency = LATENCY_MS) {
  const requests: Array<{ body: InputBody; requestId: number }> = [];
  const send = (body: InputBody, requestId: number) => {
    requests.push({ body, requestId });
    return new Promise((resolve) => setTimeout(resolve, latency));
  };
  const events = () =>
    requests.flatMap(({ body }) => (body.type === "input_batch" ? (body.events as InputBody[]) : [body]));
  return { requests, send, events };
}

describe("browser input queue over a slow link", () => {
  it("sends a 60-move drag as a few requests that end on the finger's last position", async () => {
    vi.useFakeTimers();
    const link = slowComputer();
    const queue = createInputQueue(link.send, () => undefined, { batchLimit: () => 64 });
    for (let step = 1; step <= 60; step += 1) {
      queue.enqueue(hover({ x: step * 10, y: step * 5 }));
      await vi.advanceTimersByTimeAsync(16);
    }
    await vi.advanceTimersByTimeAsync(LATENCY_MS * 2);
    expect(link.requests.length).toBeLessThanOrEqual(5);
    expect(link.events().at(-1)).toMatchObject({ eventType: "mouseMoved", x: 600, y: 300 });
  });

  it("scrolls as far as every finger movement added up, in fewer requests", async () => {
    vi.useFakeTimers();
    const link = slowComputer();
    const queue = createInputQueue(link.send, () => undefined, { batchLimit: () => 64 });
    for (let step = 0; step < 40; step += 1) {
      queue.enqueue(scroll({ x: 100, y: 100 }, 1, 25));
      await vi.advanceTimersByTimeAsync(16);
    }
    await vi.advanceTimersByTimeAsync(LATENCY_MS * 3);
    const wheels = link.events().filter((event) => event.eventType === "mouseWheel");
    expect(wheels.reduce((total, event) => total + Number(event.deltaY), 0)).toBe(1_000);
    expect(wheels.reduce((total, event) => total + Number(event.deltaX), 0)).toBe(40);
    expect(link.requests.length).toBeLessThanOrEqual(4);
  });

  it("sends a click right after the request in flight, after the pointer moves waiting before it", async () => {
    vi.useFakeTimers();
    const link = slowComputer();
    const queue = createInputQueue(link.send, () => undefined, { batchLimit: () => 64 });
    queue.enqueue(hover({ x: 1, y: 1 }));
    queue.enqueue(hover({ x: 2, y: 2 }));
    queue.enqueue(hover({ x: 3, y: 3 }));
    queue.enqueue(click({ x: 3, y: 3 }));
    await vi.advanceTimersByTimeAsync(LATENCY_MS * 3);
    expect(link.requests).toHaveLength(2);
    expect(link.requests[1]!.body).toMatchObject({
      type: "input_batch",
      events: [
        { eventType: "mouseMoved", x: 3, y: 3 },
        { eventType: "mousePressed" },
        { eventType: "mouseReleased" },
      ],
    });
  });

  it("keeps typing, Backspace and Enter in order and in one request behind the one in flight", async () => {
    vi.useFakeTimers();
    const link = slowComputer();
    const queue = createInputQueue(link.send, () => undefined, { batchLimit: () => 64 });
    for (const chunk of typed("he")) queue.enqueue(chunk);
    for (const letter of "llo") for (const chunk of typed(letter)) queue.enqueue(chunk);
    queue.enqueue(key("Backspace"));
    queue.enqueue(key("Enter"));
    await vi.advanceTimersByTimeAsync(LATENCY_MS * 3);
    expect(link.requests).toHaveLength(2);
    expect(link.events().map((event) => event.text ?? `${event.key}:${event.eventType}`)).toEqual([
      "he",
      "l",
      "l",
      "o",
      "Backspace:keyDown",
      "Backspace:keyUp",
      "\r",
      "Enter:keyUp",
    ]);
  });

  it("keeps each batch of a long Chinese paste under the computer's body limit in UTF-8 bytes", async () => {
    const link = slowComputer(0);
    const queue = createInputQueue(link.send, () => undefined, { batchLimit: () => 64 });
    queue.enqueue(hover({ x: 1, y: 1 }));
    for (const body of typed("中".repeat(4096 * 3))) queue.enqueue(body);
    await queue.drain();
    expect(link.requests.every(({ body }) => new TextEncoder().encode(JSON.stringify(body)).length <= BATCH_BYTES)).toBe(true);
    expect(link.events().map((body) => body.text ?? "").join("")).toBe("中".repeat(4096 * 3));
  });

  it("sends one event per request when the computer takes no batches", async () => {
    vi.useFakeTimers();
    const link = slowComputer(10);
    const queue = createInputQueue(link.send, () => undefined);
    queue.enqueue(key("Tab"));
    await vi.advanceTimersByTimeAsync(100);
    expect(link.requests.map(({ body }) => body.type)).toEqual(["input_keyboard", "input_keyboard"]);
  });

  it("repeats a request that got no answer under the same number, then goes on", async () => {
    vi.useFakeTimers();
    const sent: number[] = [];
    let failures = 2;
    const queue = createInputQueue(
      (_body, requestId) => {
        sent.push(requestId);
        return failures-- > 0 ? Promise.reject(new Error("timed out")) : Promise.resolve();
      },
      () => undefined,
      { delays: [10, 10, 10] },
    );
    queue.enqueue(hover({ x: 1, y: 1 }));
    queue.enqueue(scroll({ x: 1, y: 1 }, 0, 5));
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toEqual([1, 1, 1, 2]);
  });

  it("stops on a refusal, keeps the releases, and takes input again after clear", async () => {
    vi.useFakeTimers();
    const refused = Object.assign(new Error("Browser control changed. Try again."), { status: 409 });
    const sent: InputBody[] = [];
    const errors: unknown[] = [];
    let refuse = true;
    const queue = createInputQueue(
      (body) => {
        sent.push(body);
        return refuse ? Promise.reject(refused) : Promise.resolve();
      },
      (cause) => errors.push(cause),
      { batchLimit: () => 1 },
    );
    queue.enqueue(click({ x: 5, y: 5 }));
    await vi.advanceTimersByTimeAsync(10);
    expect(errors).toEqual([refused]);
    expect(sent.map((body) => body.eventType)).toEqual(["mouseMoved", "mouseReleased"]);
    queue.enqueue(hover({ x: 6, y: 6 }));
    await vi.advanceTimersByTimeAsync(10);
    expect(sent).toHaveLength(2);
    refuse = false;
    queue.clear();
    queue.enqueue(hover({ x: 7, y: 7 }));
    await vi.advanceTimersByTimeAsync(10);
    expect(sent.at(-1)).toMatchObject({ eventType: "mouseMoved", x: 7 });
  });

  it("never banks more than its limit while the computer is stuck", async () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    const queue = createInputQueue(() => new Promise(() => undefined), (cause) => errors.push(cause));
    for (let count = 0; count < QUEUE_LIMIT * 3; count += 1) queue.enqueue(typed("a")[0]!);
    expect(queue.depth).toBeLessThanOrEqual(QUEUE_LIMIT);
    expect(errors).toHaveLength(1);
  });

  it("reports each request's round trip", async () => {
    vi.useFakeTimers();
    const link = slowComputer();
    const trips: number[] = [];
    const queue = createInputQueue(link.send, () => undefined, { onDelivered: (ms) => trips.push(ms) });
    queue.enqueue(hover({ x: 1, y: 1 }));
    await vi.advanceTimersByTimeAsync(LATENCY_MS);
    expect(trips).toEqual([LATENCY_MS]);
  });
});
