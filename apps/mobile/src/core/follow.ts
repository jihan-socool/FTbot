import { HttpError, type EventStream, type ServerEvent } from "./http.ts";
import { SessionClosed, StreamReset } from "./session.ts";

export const REOPEN_DELAY_MS = 1_000;

export class EventStreamRefused extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`event stream answered ${status}`);
    this.status = status;
  }
}

export interface FollowOptions {
  /** Opens the stream on the current session, resuming after `lastEventId`. */
  open(lastEventId: string | null): Promise<EventStream>;
  lastEventId?: string | null;
  reopenDelayMs?: number;
}

export interface FollowedEvents {
  events: AsyncGenerator<ServerEvent>;
  /** Ends `events` now, also while it waits for the next event. */
  close(): void;
}

const isDrop = (error: unknown) => error instanceof SessionClosed || error instanceof StreamReset || error instanceof HttpError;

/** Opens the stream again after a drop, sending the last event id as Last-Event-ID so the computer replays only what
 * was missed. `events` throws EventStreamRefused for a status other than 200, and whatever `open` throws other than a
 * drop (for example ConnectionStopped). */
export function followEvents(options: FollowOptions): FollowedEvents {
  const delay = options.reopenDelayMs ?? REOPEN_DELAY_MS;
  let lastEventId = options.lastEventId ?? null;
  let closed = false;
  let current: EventStream | null = null;
  let wake: (() => void) | null = null;

  const pause = () =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        wake = null;
        resolve();
      }, delay);
      wake = () => {
        clearTimeout(timer);
        wake = null;
        resolve();
      };
    });

  async function* events(): AsyncGenerator<ServerEvent> {
    try {
      while (!closed) {
        let stream: EventStream;
        try {
          stream = await options.open(lastEventId);
        } catch (error) {
          if (closed) return;
          if (!isDrop(error)) throw error;
          await pause();
          continue;
        }
        if (closed) return stream.close();
        if (stream.status !== 200) {
          stream.close();
          throw new EventStreamRefused(stream.status);
        }
        current = stream;
        try {
          for await (const event of stream.events) {
            if (event.id !== null) lastEventId = event.id;
            yield event;
          }
        } catch (error) {
          if (!closed && !isDrop(error)) throw error;
        } finally {
          current = null;
          stream.close();
        }
        if (!closed) await pause();
      }
    } finally {
      closed = true;
    }
  }

  return {
    events: events(),
    close() {
      closed = true;
      current?.close();
      wake?.();
    },
  };
}
