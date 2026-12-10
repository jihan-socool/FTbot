import { NoiseError } from "./noise.ts";
import { SessionClosed, type PhoneSession } from "./session.ts";

export const FAST_RETRY_MS = [0, 1_000, 2_000, 4_000, 8_000] as const;
export const OFFLINE_FIRST_MS = 15_000;
export const OFFLINE_MAX_MS = 5 * 60_000;
/** A session that closes sooner than this did not prove the computer is fine, so the wait keeps growing. */
export const STABLE_SESSION_MS = 30_000;
/** On a direct route this close means the computer does not know this phone (wire spec, section 11). */
export const NOT_PAIRED = 4001;
/** On the relay, when to look for a direct route again, counted from when the relay session opened. */
export const DIRECT_PROBE_MS = [60_000, 3 * 60_000, 9 * 60_000] as const;
/** A network change or a return to the foreground while on the relay: a short wait, so a burst makes one try. */
export const DIRECT_PROBE_AFTER_NETWORK_MS = 1_000;
/** The relay session left behind by a move to a direct route closes once its requests are done, or after this. */
export const RELAY_RETIRE_MAX_MS = 60_000;
const RELAY_RETIRE_CHECK_MS = 1_000;

/** `removed`: the computer said so inside the encryption, so delete the pairing. `refused`: a direct route closed with
 * 4001 before or without that message; the close code is not authenticated, so keep the pairing and offer to pair
 * again. `untrusted`: the computer's key does not match the pairing. */
export type StopReason = "removed" | "refused" | "untrusted" | "stopped";

export type ConnectionStatus =
  | { kind: "connecting"; route: string; attempt: number }
  | { kind: "open"; route: string; session: PhoneSession }
  /** `retryAt` is for a countdown; `offline` once the fast tries are used up. */
  | { kind: "waiting"; retryAt: number; attempt: number; offline: boolean }
  | { kind: "stopped"; reason: StopReason };

export class ConnectionStopped extends Error {
  readonly reason: StopReason;
  constructor(reason: StopReason) {
    super(`connection stopped (${reason})`);
    this.reason = reason;
  }
}

export interface ConnectionOptions {
  routes: readonly string[];
  dial(route: string): Promise<PhoneSession>;
  onStatus?(status: ConnectionStatus): void;
  /** Routes that pass through a relay. While a session runs on one, the direct routes are tried now and then, and the
   * first that opens takes over. Without it, no route counts as a relay. */
  isRelay?(route: string): boolean;
  now?(): number;
  random?(): number;
}

export function retryDelay(attempt: number, random: () => number = Math.random): number {
  const base = attempt < FAST_RETRY_MS.length
    ? FAST_RETRY_MS[attempt]!
    : Math.min(OFFLINE_MAX_MS, OFFLINE_FIRST_MS * 2 ** (attempt - FAST_RETRY_MS.length));
  return Math.round(base * (0.8 + 0.4 * random()));
}

type Failure = { stop: StopReason } | { retry: true };

function classify(error: unknown): Failure {
  if (error instanceof NoiseError) return { stop: "untrusted" };
  if (error instanceof SessionClosed && error.code === NOT_PAIRED) return { stop: "refused" };
  return { retry: true };
}

/** Keeps one session to the computer open: tries each route, last good one first, then waits a jittered delay that
 * grows, and grows slower once the computer looks offline. Stops for good when the computer refuses this phone or its
 * key does not match the pairing. On a relay it keeps looking for a direct route and moves to the first that opens. */
export class Connection {
  readonly #options: ConnectionOptions;
  readonly #now: () => number;
  readonly #random: () => number;
  #routes: string[];
  #status: ConnectionStatus = { kind: "waiting", retryAt: 0, attempt: 0, offline: false };
  #attempt = 0;
  #lastTry = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #cycle = 0;
  #started = false;
  #waiters: Array<{ resolve(session: PhoneSession): void; reject(error: Error): void }> = [];
  #probes: Array<ReturnType<typeof setTimeout>> = [];
  #probing = false;
  readonly #retiring = new Set<PhoneSession>();
  #moveTo: ((route: string, session: PhoneSession) => void) | null = null;

  constructor(options: ConnectionOptions) {
    if (!options.routes.length) throw new Error("no routes");
    this.#options = options;
    this.#routes = [...options.routes];
    this.#now = options.now ?? Date.now;
    this.#random = options.random ?? Math.random;
  }

  get status(): ConnectionStatus {
    return this.#status;
  }

  start(): void {
    if (this.#started) return;
    this.#started = true;
    void this.#run();
  }

  /** The open session, now or once one opens. Rejects with ConnectionStopped. */
  session(): Promise<PhoneSession> {
    if (this.#status.kind === "open") return Promise.resolve(this.#status.session);
    if (this.#status.kind === "stopped") return Promise.reject(new ConnectionStopped(this.#status.reason));
    return new Promise((resolve, reject) => this.#waiters.push({ resolve, reject }));
  }

  /** A new network path: what failed on the old one may work now. */
  networkChanged(): void {
    if (this.#status.kind === "open" && this.#moveTo) {
      this.#probeIn(DIRECT_PROBE_AFTER_NETWORK_MS, this.#cycle);
      return;
    }
    if (this.#status.kind !== "waiting" || !this.#started) return;
    this.#attempt = 0;
    this.#dialNow();
  }

  /** The app came back to the foreground: keep the backoff, but try no later than OFFLINE_FIRST_MS after the last try.
   * On a relay, the phone may have come home to the computer's network: look for a direct route. */
  resume(): void {
    if (this.#status.kind === "open" && this.#moveTo) {
      this.#probeIn(DIRECT_PROBE_AFTER_NETWORK_MS, this.#cycle);
      return;
    }
    if (this.#status.kind !== "waiting" || !this.#started) return;
    const latest = Math.max(this.#now(), this.#lastTry + OFFLINE_FIRST_MS);
    if (this.#status.retryAt > latest) this.#schedule(latest - this.#now());
  }

  /** The person asked to try again. */
  retryNow(): void {
    if (this.#status.kind === "waiting" && this.#started) this.#dialNow();
  }

  stop(): void {
    if (this.#status.kind === "open") this.#status.session.shutdown();
    for (const session of this.#retiring) session.shutdown();
    this.#finish("stopped");
  }

  #set(status: ConnectionStatus): void {
    this.#status = status;
    if (status.kind === "open") for (const waiter of this.#waiters.splice(0)) waiter.resolve(status.session);
    if (status.kind === "stopped") for (const waiter of this.#waiters.splice(0)) waiter.reject(new ConnectionStopped(status.reason));
    this.#options.onStatus?.(status);
  }

  #finish(reason: StopReason): void {
    if (this.#status.kind === "stopped") return;
    this.#cycle += 1;
    this.#endProbes();
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#set({ kind: "stopped", reason });
  }

  #dialNow(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    void this.#run();
  }

  #schedule(delay: number): void {
    if (this.#timer) clearTimeout(this.#timer);
    const cycle = this.#cycle;
    this.#set({ kind: "waiting", retryAt: this.#now() + delay, attempt: this.#attempt, offline: this.#attempt >= FAST_RETRY_MS.length });
    this.#timer = setTimeout(() => {
      this.#timer = null;
      if (cycle === this.#cycle) void this.#run();
    }, delay);
  }

  async #run(): Promise<void> {
    const cycle = ++this.#cycle;
    this.#endProbes();
    this.#lastTry = this.#now();
    for (let route of this.#routes) {
      this.#set({ kind: "connecting", route, attempt: this.#attempt });
      let session: PhoneSession;
      try {
        session = await this.#options.dial(route);
      } catch (error) {
        if (cycle !== this.#cycle) return;
        const failure = classify(error);
        if ("stop" in failure) return this.#finish(failure.stop);
        continue;
      }
      if (cycle !== this.#cycle) return session.shutdown();
      this.#routes = [route, ...this.#routes.filter((other) => other !== route)];
      const openedAt = this.#now();
      this.#set({ kind: "open", route, session });
      let code: number;
      for (;;) {
        const held = await this.#hold(route, session, cycle);
        if ("code" in held) {
          code = held.code;
          break;
        }
        // The relay stays first in the list: it works from any network, and a later relay session looks for a direct
        // route again.
        this.#retire(session);
        ({ route, session } = held);
        this.#set({ kind: "open", route, session });
      }
      this.#endProbes();
      if (cycle !== this.#cycle) return;
      if (session.removed) return this.#finish("removed");
      if (code === NOT_PAIRED) return this.#finish("refused");
      this.#attempt = this.#now() - openedAt >= STABLE_SESSION_MS ? 0 : this.#attempt + 1;
      return this.#schedule(retryDelay(this.#attempt, this.#random));
    }
    if (cycle !== this.#cycle) return;
    this.#attempt += 1;
    this.#schedule(retryDelay(this.#attempt, this.#random));
  }

  /** Waits for `session` to close; on a relay, also for a direct route to open, which it then returns instead. */
  #hold(route: string, session: PhoneSession, cycle: number): Promise<{ code: number } | { route: string; session: PhoneSession }> {
    const direct = this.#directRoutes();
    return new Promise((resolve) => {
      void session.closed.then((code) => resolve({ code }));
      if (!this.#options.isRelay?.(route) || !direct.length) {
        this.#moveTo = null;
        return;
      }
      this.#moveTo = (next, opened) => {
        this.#moveTo = null;
        this.#endProbes();
        resolve({ route: next, session: opened });
      };
      for (const delay of DIRECT_PROBE_MS) this.#probeIn(delay, cycle);
    });
  }

  #directRoutes(): string[] {
    const isRelay = this.#options.isRelay;
    return isRelay ? this.#routes.filter((route) => !isRelay(route)) : [];
  }

  #probeIn(delay: number, cycle: number): void {
    const timer = setTimeout(() => {
      this.#probes = this.#probes.filter((other) => other !== timer);
      void this.#probe(cycle);
    }, delay);
    this.#probes.push(timer);
  }

  /** Tries the direct routes once, in order. A failure leaves the relay session alone, whatever it was: a direct
   * route's close is not authenticated, and anyone on the network could answer it. */
  async #probe(cycle: number): Promise<void> {
    if (this.#probing || !this.#moveTo || cycle !== this.#cycle) return;
    this.#probing = true;
    try {
      for (const route of this.#directRoutes()) {
        let session: PhoneSession;
        try {
          session = await this.#options.dial(route);
        } catch {
          if (!this.#moveTo || cycle !== this.#cycle) return;
          continue;
        }
        if (!this.#moveTo || cycle !== this.#cycle) return session.shutdown();
        return this.#moveTo(route, session);
      }
    } finally {
      this.#probing = false;
    }
  }

  #endProbes(): void {
    for (const timer of this.#probes.splice(0)) clearTimeout(timer);
    this.#moveTo = null;
  }

  /** Closes a relay session that a direct one replaced, once no request runs on it or RELAY_RETIRE_MAX_MS passed. */
  #retire(session: PhoneSession): void {
    const until = this.#now() + RELAY_RETIRE_MAX_MS;
    this.#retiring.add(session);
    void session.closed.then(() => this.#retiring.delete(session));
    const check = () => {
      if (!this.#retiring.has(session)) return;
      if (session.activeStreams === 0 || this.#now() >= until) return session.shutdown();
      setTimeout(check, RELAY_RETIRE_CHECK_MS);
    };
    check();
  }
}
