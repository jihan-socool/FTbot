import { t } from "@lingui/core/macro";

import { utf8 } from "./core/bytes";

export type InputBody = Record<string, unknown> & { type: string };

export const QUEUE_LIMIT = 32;
export const BATCH_BYTES = 24_000;
export const RETRY_DELAYS = [250, 500, 1_000, 2_000, 4_000] as const;

const movement = (body: InputBody) =>
  body.type === "input_mouse" && (body.eventType === "mouseMoved" || body.eventType === "mouseWheel");
const batchable = (body: InputBody) => body.type === "input_mouse" || body.type === "input_keyboard";
const releases = (body: InputBody) =>
  (body.type === "input_mouse" && body.eventType === "mouseReleased") ||
  (body.type === "input_keyboard" && body.eventType === "keyUp");
const afterHalt = (body: InputBody) => releases(body) || !batchable(body);
/** The computer reads an action body of at most 32 KiB, counted in UTF-8 bytes. */
const bytesOf = (body: InputBody) => utf8(JSON.stringify(body)).length;
const delta = (value: number) => Math.max(-10_000, Math.min(10_000, Math.round(value)));

/** No answer at all, the computer busy with this view's actions, or a proxy failing. The computer runs a numbered request once. */
export function transientFailure(cause: unknown): boolean {
  const status = (cause as { status?: unknown } | null)?.status;
  return status === undefined || status === 429 || status === 502 || status === 504;
}

export interface InputQueueOptions {
  /** Events the computer takes in one `input_batch`, from its `ready` event; 1 sends each on its own. */
  batchLimit?: () => number;
  onHalted?: (halted: boolean) => void;
  onDelivered?: (ms: number, bytes: number) => void;
  delays?: readonly number[];
  now?: () => number;
}

/**
 * One request in flight: key and button order is kept, a newer pointer move replaces a waiting one, waiting wheel turns add
 * up, and everything queued behind a request goes in the next one. A transient failure repeats the request under the same
 * `requestId`; one that stays halts the queue until a request goes through, keeping only releases and non-input actions.
 */
export function createInputQueue(
  send: (body: InputBody, requestId: number) => Promise<unknown>,
  onError: (cause: unknown) => void,
  options: InputQueueOptions = {},
) {
  const delays = options.delays ?? RETRY_DELAYS;
  const now = options.now ?? Date.now;
  const batchLimit = options.batchLimit ?? (() => 1);
  let queue: InputBody[] = [];
  let active: Promise<void> | null = null;
  let generation = 0;
  let requests = 0;
  let stopped = false;

  const halt = (cause: unknown) => {
    queue = queue.filter(afterHalt);
    if (stopped) return;
    stopped = true;
    onError(cause);
    options.onHalted?.(true);
  };
  const resume = () => {
    if (!stopped) return;
    stopped = false;
    options.onHalted?.(false);
  };
  const next = (): InputBody[] => {
    const taken = [queue.shift()!];
    const limit = stopped ? 1 : batchLimit();
    let bytes = bytesOf(taken[0]!);
    while (batchable(taken[0]!) && taken.length < limit && queue.length && batchable(queue[0]!)) {
      const size = bytesOf(queue[0]!);
      if (bytes + size > BATCH_BYTES) break;
      bytes += size;
      taken.push(queue.shift()!);
    }
    return taken;
  };
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const deliver = async (body: InputBody, current: number) => {
    const requestId = ++requests;
    const started = now();
    for (let attempt = 0; ; attempt++) {
      try {
        const answer = await send(body, requestId);
        if (current === generation) options.onDelivered?.(now() - started, bytesOf(body));
        return answer;
      } catch (cause) {
        if (current !== generation || attempt >= delays.length || !transientFailure(cause)) throw cause;
      }
      await wait(delays[attempt]!);
      if (current !== generation) return;
    }
  };
  const run = () => {
    if (active || !queue.length) return;
    const current = generation;
    active = (async () => {
      while (current === generation && queue.length) {
        const taken = next();
        try {
          await deliver(taken.length === 1 ? taken[0]! : { type: "input_batch", events: taken }, current);
          if (current === generation) resume();
        } catch (cause) {
          if (current !== generation) continue;
          // The computer stops a batch at its first failure, so its later releases may never have been sent.
          if (taken.length > 1) queue.unshift(...taken.slice(1).filter(releases));
          halt(cause);
        }
      }
    })().finally(() => {
      active = null;
      run();
    });
  };
  const add = (body: InputBody) => {
    if (body.type === "input_batch" && Array.isArray(body.events)) {
      for (const event of body.events as InputBody[]) add(event);
      return;
    }
    if (stopped && !afterHalt(body)) return;
    const last = queue.at(-1);
    if (
      last &&
      movement(body) &&
      last.type === body.type &&
      last.eventType === body.eventType &&
      last.modifiers === body.modifiers &&
      last.button === body.button
    ) {
      queue[queue.length - 1] =
        body.eventType === "mouseWheel"
          ? {
              ...body,
              deltaX: delta(Number(last.deltaX ?? 0) + Number(body.deltaX ?? 0)),
              deltaY: delta(Number(last.deltaY ?? 0) + Number(body.deltaY ?? 0)),
            }
          : { ...body };
      return;
    }
    if (queue.length >= QUEUE_LIMIT) {
      if (movement(body)) return;
      const replaceable = queue.findIndex(movement);
      if (replaceable >= 0) queue.splice(replaceable, 1);
      else {
        halt(new Error(t`The connection is too slow for this input. Wait a moment, then try again.`));
        if (!afterHalt(body) || queue.length >= QUEUE_LIMIT) return;
      }
    }
    queue.push({ ...body });
  };

  return {
    enqueue(body: InputBody) {
      add(body);
      run();
    },
    get depth() {
      return queue.length;
    },
    async drain() {
      queue = queue.filter((body) => !movement(body));
      while (active || queue.length) {
        run();
        await active;
      }
    },
    /** Forgets everything, a halt included: input from before a reconnect would act on a page that has moved on. */
    clear() {
      generation += 1;
      queue = [];
      active = null;
      resume();
    },
  };
}

export type InputQueue = ReturnType<typeof createInputQueue>;
