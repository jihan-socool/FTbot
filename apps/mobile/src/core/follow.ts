import { HttpError, type EventStream, type ServerEvent } from "./http.ts";
import { SessionClosed, StreamReset } from "./session.ts";

export const REOPEN_DELAY_MS = 1_000;

export interface FollowOptions {
  /** Opens the stream on the current session, resuming after `lastEventId`. */
  open(lastEventId: string | null): Promise<EventStream>;
  lastEventId?: string | null;
  reopenDelayMs?: number;
}

/** Opens the stream again after a dropped session, sending the last event id as Last-Event-ID so the computer replays
 * only what was missed. Ends when the consumer stops; throws an HttpError for a status other than 200, and whatever
 * `open` throws other than a drop (for example ConnectionStopped). */
export async function* followEvents(options: FollowOptions): AsyncGenerator<ServerEvent> {
  let lastEventId = options.lastEventId ?? null;
  const delay = options.reopenDelayMs ?? REOPEN_DELAY_MS;
  for (;;) {
    let stream: EventStream | null = null;
    try {
      stream = await options.open(lastEventId);
      if (stream.status !== 200) {
        stream.close();
        throw new HttpError(`event stream answered ${stream.status}`);
      }
      for await (const event of stream.events) {
        if (event.id !== null) lastEventId = event.id;
        yield event;
      }
    } catch (error) {
      if (!(error instanceof SessionClosed || error instanceof StreamReset)) throw error;
    } finally {
      stream?.close();
    }
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

