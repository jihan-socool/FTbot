import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Connection, ConnectionStopped, DIRECT_PROBE_AFTER_NETWORK_MS, DIRECT_PROBE_MS, FAST_RETRY_MS, OFFLINE_FIRST_MS, OFFLINE_MAX_MS, RELAY_RETIRE_MAX_MS, STABLE_SESSION_MS, retryDelay, type ConnectionStatus } from "../src/core/connection.ts";
import { NoiseError } from "../src/core/noise.ts";
import { SessionClosed, type PhoneSession } from "../src/core/session.ts";

interface FakeSession {
  session: PhoneSession;
  drop(code?: number, removed?: boolean): void;
  shutdowns: number;
  /** Requests running on it. */
  streams: number;
}

function fakeSession(): FakeSession {
  let settle!: (code: number) => void;
  const state = { removed: false, shutdowns: 0, streams: 0 };
  const closed = new Promise<number>((resolve) => (settle = resolve));
  const session = {
    closed,
    get removed() {
      return state.removed;
    },
    get activeStreams() {
      return state.streams;
    },
    shutdown() {
      state.shutdowns += 1;
      settle(1000);
    },
  } as unknown as PhoneSession;
  return {
    session,
    drop(code = 1006, removed = false) {
      state.removed = removed;
      settle(code);
    },
    get shutdowns() {
      return state.shutdowns;
    },
    get streams() {
      return state.streams;
    },
    set streams(count: number) {
      state.streams = count;
    },
  };
}

const flush = () => vi.advanceTimersByTimeAsync(0);
const middle = () => 0.5;

describe("retryDelay", () => {
  it("climbs the fast ladder, then backs off to a five-minute ceiling", () => {
    expect(FAST_RETRY_MS.map((_, attempt) => retryDelay(attempt, middle))).toEqual([...FAST_RETRY_MS]);
    expect(retryDelay(FAST_RETRY_MS.length, middle)).toBe(OFFLINE_FIRST_MS);
    expect(retryDelay(FAST_RETRY_MS.length + 1, middle)).toBe(OFFLINE_FIRST_MS * 2);
    expect(retryDelay(100, middle)).toBe(OFFLINE_MAX_MS);
  });

  it("spreads each delay by up to a fifth either way", () => {
    expect(retryDelay(2, () => 0)).toBe(1_600);
    expect(retryDelay(2, () => 1)).toBe(2_400);
  });
});

describe("Connection", () => {
  let statuses: ConnectionStatus[];
  beforeEach(() => {
    vi.useFakeTimers();
    statuses = [];
  });
  afterEach(() => vi.useRealTimers());

  function connect(dial: (route: string) => Promise<PhoneSession>, routes = ["ws://a/v1/e2e", "ws://b/v1/e2e"]) {
    const connection = new Connection({ routes, dial, random: middle, onStatus: (status) => statuses.push(status) });
    connection.start();
    return connection;
  }

  it("tries the routes in order and puts the one that worked first next time", async () => {
    const tried: string[] = [];
    const sessions: FakeSession[] = [];
    const connection = connect(async (route) => {
      tried.push(route);
      if (route === "ws://a/v1/e2e") throw new Error("unreachable");
      const fake = fakeSession();
      sessions.push(fake);
      return fake.session;
    });
    await flush();
    expect(connection.status).toMatchObject({ kind: "open", route: "ws://b/v1/e2e" });
    await vi.advanceTimersByTimeAsync(STABLE_SESSION_MS);
    sessions[0]!.drop();
    await flush();
    expect(tried).toEqual(["ws://a/v1/e2e", "ws://b/v1/e2e", "ws://b/v1/e2e"]);
    expect(connection.status).toMatchObject({ kind: "open" });
  });

  it("waits longer after each failed round and marks the computer offline after the fast tries", async () => {
    const connection = connect(async () => {
      throw new Error("refused");
    });
    await flush();
    const waits: number[] = [];
    for (let round = 0; round < FAST_RETRY_MS.length + 1; round += 1) {
      const status = connection.status;
      if (status.kind !== "waiting") throw new Error(`expected waiting, got ${status.kind}`);
      waits.push(status.retryAt - Date.now());
      await vi.advanceTimersByTimeAsync(status.retryAt - Date.now());
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, OFFLINE_FIRST_MS, OFFLINE_FIRST_MS * 2]);
    expect(statuses.filter((status) => status.kind === "waiting").map((status) => status.kind === "waiting" && status.offline).slice(0, 6)).toEqual([false, false, false, false, true, true]);
  });

  it("dials at once after a network change, from the first rung", async () => {
    let fail = true;
    const connection = connect(async () => {
      if (fail) throw new Error("refused");
      return fakeSession().session;
    });
    for (let round = 0; round < FAST_RETRY_MS.length; round += 1) {
      await flush();
      const status = connection.status;
      if (status.kind === "waiting") await vi.advanceTimersByTimeAsync(status.retryAt - Date.now());
    }
    expect(connection.status).toMatchObject({ kind: "waiting", offline: true });
    fail = false;
    connection.networkChanged();
    await flush();
    expect(connection.status.kind).toBe("open");
  });

  it("on resume keeps the backoff but tries no later than the first offline wait after the last try", async () => {
    const connection = connect(async () => {
      throw new Error("refused");
    });
    for (let round = 0; round < FAST_RETRY_MS.length + 3; round += 1) {
      await flush();
      const status = connection.status;
      if (status.kind === "waiting") await vi.advanceTimersByTimeAsync(status.retryAt - Date.now());
    }
    await flush();
    const before = connection.status;
    if (before.kind !== "waiting") throw new Error("expected waiting");
    expect(before.retryAt - Date.now()).toBeGreaterThan(OFFLINE_FIRST_MS);
    await vi.advanceTimersByTimeAsync(5_000);
    connection.resume();
    const after = connection.status;
    expect(after).toMatchObject({ kind: "waiting", attempt: before.attempt });
    expect(after.kind === "waiting" && after.retryAt - Date.now()).toBe(OFFLINE_FIRST_MS - 5_000);
  });

  it("keeps backing off when the computer accepts and drops the phone at once", async () => {
    let dials = 0;
    const connection = connect(async () => {
      dials += 1;
      const fake = fakeSession();
      queueMicrotask(() => fake.drop(1011));
      return fake.session;
    }, ["ws://a/v1/e2e"]);
    await vi.advanceTimersByTimeAsync(60_000);
    // 0, 1, 2, 4, 8 s, then 15 s and 30 s while the computer looks offline: not a busy loop.
    expect(dials).toBeLessThanOrEqual(8);
    expect(statuses.at(-1)).toMatchObject({ kind: "waiting", offline: true });
    connection.stop();
  });

  it("redials at once after a session that stayed open, and starts the backoff again", async () => {
    const sessions: FakeSession[] = [];
    const connection = connect(async () => {
      const fake = fakeSession();
      sessions.push(fake);
      return fake.session;
    }, ["ws://a/v1/e2e"]);
    await flush();
    await vi.advanceTimersByTimeAsync(STABLE_SESSION_MS);
    sessions[0]!.drop(1006);
    await flush();
    expect(sessions).toHaveLength(2);
    sessions[1]!.drop(1006);
    await flush();
    expect(sessions).toHaveLength(2);
    expect(statuses.at(-1)).toMatchObject({ kind: "waiting", attempt: 1 });
    connection.stop();
  });

  it("stops for good when the computer removed this phone, and rejects waiters", async () => {
    const fake = fakeSession();
    const connection = connect(async () => fake.session);
    await expect(connection.session()).resolves.toBe(fake.session);
    fake.drop(4001, true);
    await flush();
    expect(connection.status).toEqual({ kind: "stopped", reason: "removed" });
    await expect(connection.session()).rejects.toEqual(new ConnectionStopped("removed"));
    connection.retryNow();
    await flush();
    expect(connection.status.kind).toBe("stopped");
  });

  it("stops as refused, not removed, on a bare 4001 close, which is not authenticated", async () => {
    const fake = fakeSession();
    const connection = connect(async () => fake.session);
    await flush();
    fake.drop(4001, false);
    await flush();
    expect(connection.status).toEqual({ kind: "stopped", reason: "refused" });
  });

  it("stops as refused when a direct route answers 4001 during the handshake", async () => {
    const connection = connect(async () => {
      throw new SessionClosed(4001);
    });
    const stopped = expect(connection.session()).rejects.toEqual(new ConnectionStopped("refused"));
    await flush();
    await stopped;
  });

  it("stops without trying the other routes when the computer's key does not match", async () => {
    const tried: string[] = [];
    const connection = connect(async (route) => {
      tried.push(route);
      throw new NoiseError("decrypt");
    });
    await flush();
    expect(connection.status).toEqual({ kind: "stopped", reason: "untrusted" });
    expect(tried).toEqual(["ws://a/v1/e2e"]);
  });

  it("closes the session and dials no more when stopped", async () => {
    const fake = fakeSession();
    let dials = 0;
    const connection = connect(async () => {
      dials += 1;
      return fake.session;
    });
    await flush();
    connection.stop();
    await vi.advanceTimersByTimeAsync(OFFLINE_MAX_MS);
    expect(fake.shutdowns).toBe(1);
    expect(dials).toBe(1);
    expect(connection.status).toEqual({ kind: "stopped", reason: "stopped" });
  });

  it("closes a session that opens after stop", async () => {
    const fake = fakeSession();
    let open!: () => void;
    const connection = connect(() => new Promise((resolve) => (open = () => resolve(fake.session))));
    await flush();
    connection.stop();
    open();
    await flush();
    expect(fake.shutdowns).toBe(1);
    expect(connection.status.kind).toBe("stopped");
  });
});

describe("Connection on a relay", () => {
  const RELAY = "wss://relay.example.com/v1/phone";
  const DIRECT = "ws://192.168.1.20:8799/v1/e2e";
  let statuses: ConnectionStatus[];
  beforeEach(() => {
    vi.useFakeTimers();
    statuses = [];
  });
  afterEach(() => vi.useRealTimers());

  /** The relay opens; the direct route answers once `directUp` is true. */
  function onRelay(options: { directUp?: () => boolean; directError?: () => Error } = {}) {
    const dialed: string[] = [];
    const relay: FakeSession[] = [];
    const direct: FakeSession[] = [];
    const connection = new Connection({
      routes: [RELAY, DIRECT],
      isRelay: (route) => route === RELAY,
      random: middle,
      onStatus: (status) => statuses.push(status),
      dial: async (route) => {
        dialed.push(route);
        if (route === DIRECT && !(options.directUp?.() ?? false)) throw options.directError?.() ?? new Error("unreachable");
        const fake = fakeSession();
        (route === RELAY ? relay : direct).push(fake);
        return fake.session;
      },
    });
    connection.start();
    return { connection, dialed, relay, direct };
  }

  it("moves to a direct route that opens later, and closes the relay session once its requests are done", async () => {
    let up = false;
    const { connection, dialed, relay, direct } = onRelay({ directUp: () => up });
    await flush();
    expect(connection.status).toMatchObject({ kind: "open", route: RELAY });
    expect(dialed).toEqual([RELAY]);
    relay[0]!.streams = 1;
    up = true;
    await vi.advanceTimersByTimeAsync(DIRECT_PROBE_MS[0]);
    expect(connection.status).toMatchObject({ kind: "open", route: DIRECT, session: direct[0]!.session });
    expect(await connection.session()).toBe(direct[0]!.session);
    // A request still runs on the relay session: it stays open until that ends.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(relay[0]!.shutdowns).toBe(0);
    relay[0]!.streams = 0;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(relay[0]!.shutdowns).toBe(1);
    // Its close is the old session's, not the open one's.
    await flush();
    expect(connection.status).toMatchObject({ kind: "open", route: DIRECT });
    connection.stop();
  });

  it("closes the relay session after a minute even while a request still runs on it", async () => {
    let up = false;
    const { connection, relay } = onRelay({ directUp: () => up });
    await flush();
    relay[0]!.streams = 1;
    up = true;
    await vi.advanceTimersByTimeAsync(DIRECT_PROBE_MS[0]);
    await vi.advanceTimersByTimeAsync(RELAY_RETIRE_MAX_MS - 1_000);
    expect(relay[0]!.shutdowns).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(relay[0]!.shutdowns).toBe(1);
    connection.stop();
  });

  it("keeps the relay when no direct route answers, and looks again at 1, 3 and 9 minutes", async () => {
    const { connection, dialed } = onRelay();
    await flush();
    const directTries = () => dialed.filter((route) => route === DIRECT).length;
    await vi.advanceTimersByTimeAsync(DIRECT_PROBE_MS[0]);
    expect(directTries()).toBe(1);
    await vi.advanceTimersByTimeAsync(DIRECT_PROBE_MS[1] - DIRECT_PROBE_MS[0]);
    expect(directTries()).toBe(2);
    await vi.advanceTimersByTimeAsync(DIRECT_PROBE_MS[2] - DIRECT_PROBE_MS[1]);
    expect(directTries()).toBe(3);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(directTries()).toBe(3);
    expect(connection.status).toMatchObject({ kind: "open", route: RELAY });
    connection.stop();
  });

  it("looks for a direct route a second after a network change or a return to the foreground", async () => {
    for (const event of ["networkChanged", "resume"] as const) {
      let up = false;
      const { connection, dialed } = onRelay({ directUp: () => up });
      await flush();
      up = true;
      connection[event]();
      connection[event]();
      await vi.advanceTimersByTimeAsync(DIRECT_PROBE_AFTER_NETWORK_MS);
      expect(connection.status).toMatchObject({ kind: "open", route: DIRECT });
      expect(dialed.filter((route) => route === DIRECT)).toHaveLength(1);
      connection.stop();
    }
  });

  it("stays on the relay when a direct route refuses the phone or shows another key: anyone on the network can answer one", async () => {
    for (const error of [new SessionClosed(4001), new NoiseError("decrypt")]) {
      const { connection, relay } = onRelay({ directError: () => error });
      await flush();
      await vi.advanceTimersByTimeAsync(DIRECT_PROBE_MS[0]);
      expect(connection.status).toMatchObject({ kind: "open", route: RELAY });
      expect(relay[0]!.shutdowns).toBe(0);
      connection.stop();
    }
  });

  it("after a move, redials the relay first when the direct session drops", async () => {
    let up = false;
    const { connection, dialed, direct } = onRelay({ directUp: () => up });
    await flush();
    up = true;
    await vi.advanceTimersByTimeAsync(DIRECT_PROBE_MS[0]);
    expect(connection.status).toMatchObject({ kind: "open", route: DIRECT });
    up = false;
    dialed.length = 0;
    direct[0]!.drop(1006);
    await flush();
    expect(dialed[0]).toBe(RELAY);
    expect(connection.status).toMatchObject({ kind: "open", route: RELAY });
    connection.stop();
  });

  it("closes both sessions when stopped right after a move", async () => {
    let up = false;
    const { connection, relay, direct } = onRelay({ directUp: () => up });
    await flush();
    relay[0]!.streams = 1;
    up = true;
    await vi.advanceTimersByTimeAsync(DIRECT_PROBE_MS[0]);
    connection.stop();
    expect(relay[0]!.shutdowns).toBe(1);
    expect(direct[0]!.shutdowns).toBe(1);
  });

  it("does not look for a direct route while it is on one", async () => {
    const dialed: string[] = [];
    const connection = new Connection({
      routes: [DIRECT, RELAY],
      isRelay: (route) => route === RELAY,
      dial: async (route) => {
        dialed.push(route);
        return fakeSession().session;
      },
    });
    connection.start();
    await flush();
    await vi.advanceTimersByTimeAsync(DIRECT_PROBE_MS[2] + 1_000);
    expect(dialed).toEqual([DIRECT]);
    connection.stop();
  });
});
