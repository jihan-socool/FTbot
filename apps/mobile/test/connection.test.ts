import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Connection, ConnectionStopped, FAST_RETRY_MS, OFFLINE_FIRST_MS, OFFLINE_MAX_MS, STABLE_SESSION_MS, retryDelay, type ConnectionStatus } from "../src/core/connection.ts";
import { NoiseError } from "../src/core/noise.ts";
import { SessionClosed, type PhoneSession } from "../src/core/session.ts";

interface FakeSession {
  session: PhoneSession;
  drop(code?: number, removed?: boolean): void;
  shutdowns: number;
}

function fakeSession(): FakeSession {
  let settle!: (code: number) => void;
  const state = { removed: false, shutdowns: 0 };
  const closed = new Promise<number>((resolve) => (settle = resolve));
  const session = {
    closed,
    get removed() {
      return state.removed;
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
