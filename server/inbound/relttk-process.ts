// The one ReLttk FTbot runs itself, for every account signed in to here (relttk/driver.py). It starts when an account is
// read or someone signs in, and stops a while after the last of them is done. Its port is the system's choice and its
// token a new one each time, kept in memory only, so nothing of either is ever stored, shown or set up by hand.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { z } from "zod";

import type { SiteCookie } from "../browser-sites.ts";
import { RelttkPartsError } from "./relttk-parts.ts";

export interface RelttkEndpoint { port: number; token: string }
export interface RelttkLaunch { command: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string }

const text = z.string().max(500);
const loginEvent = z.discriminatedUnion("state", [
  z.object({ state: z.literal("scan"), qr: z.string().url().startsWith("https://").max(2_000) }),
  z.object({ state: z.literal("confirm") }),
  z.object({ state: z.literal("checking") }),
  z.object({ state: z.literal("verify"), ask: z.enum(["method", "code", "password"]), to: text.default(""),
    methods: z.array(z.object({ kind: z.enum(["sms", "email", "password"]), to: text, limited: z.boolean() })).default([]) }),
  z.object({ state: z.literal("failed"), why: z.string().max(40), username: text.optional() }),
  z.object({ state: z.literal("done"), userId: z.string().regex(/^\d{1,30}$/), username: text, name: text }),
]);
const driverEvent = z.discriminatedUnion("say", [
  z.object({ say: z.literal("ready"), port: z.number().int().min(1).max(65_535) }),
  z.object({ say: z.literal("login"), id: z.string() }).passthrough(),
  z.object({ say: z.literal("forgotten"), id: z.string() }),
]);
/** "fetching": what ReLttk runs on is being downloaded, which happens once. */
export type RelttkLoginEvent = z.output<typeof loginEvent> | { state: "fetching" };

interface Running { fetching: boolean; child: Promise<ChildProcessWithoutNullStreams>; ready: Promise<RelttkEndpoint>; stop(): void }

function settled<T>() {
  let resolve!: (value: T) => void, reject!: (why: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const IDLE_MS = 60_000, STOP_MS = 5_000, FORGET_MS = 20_000;

export interface RelttkProcessDeps {
  /** How to start it; `fetching` is called when that first takes a download. */
  launch(fetching: () => void): Promise<RelttkLaunch>;
  idleMs?: number;
}
export type RelttkProcess = ReturnType<typeof createRelttkProcess>;

export function createRelttkProcess({ launch, idleMs = IDLE_MS }: RelttkProcessDeps) {
  const held = new Map<string, number>();
  const logins = new Map<string, (event: RelttkLoginEvent) => void>();
  const forgets = new Map<string, { done: Promise<void>; finish(): void }>();
  let running: Running | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let told = false;

  function settle(): void {
    clearTimeout(idle);
    if (!running || held.size || logins.size || forgets.size) return;
    idle = setTimeout(() => running?.stop(), idleMs);
    idle.unref?.();
  }

  function heard(line: string, ready: (port: number) => void): void {
    let event: z.output<typeof driverEvent>;
    try { event = driverEvent.parse(JSON.parse(line)); } catch { return; }
    if (event.say === "ready") ready(event.port);
    else if (event.say === "forgotten") forgets.get(event.id)?.finish();
    else {
      const parsed = loginEvent.safeParse(event);
      logins.get(event.id)?.(parsed.success ? parsed.data : { state: "failed", why: "unexpected" });
    }
  }

  function start(): Running {
    if (running) return running;
    const token = randomBytes(32).toString("base64url"), ready = settled<RelttkEndpoint>();
    let stopped = false;
    const gone = (why: string) => {
      if (running === mine) running = null;
      ready.reject(new Error("ReLttk could not be started, or stopped."));
      if (running) return;
      for (const say of logins.values()) say({ state: "failed", why });
      for (const { finish } of forgets.values()) finish();
    };
    const mine: Running = {
      fetching: false,
      ready: ready.promise,
      child: launch(() => { mine.fetching = true; for (const say of logins.values()) say({ state: "fetching" }); }).then((how) => {
        if (stopped) throw new Error("Stopped.");
        mine.fetching = false;
        const child = spawn(how.command, how.args, { cwd: how.cwd, env: how.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
        child.stdin.on("error", () => {});
        // What it says there can quote a message or a login, so it is read and dropped.
        child.stderr.resume();
        createInterface({ input: child.stdout }).on("line", (line) => heard(line, (port) => ready.resolve({ port, token })));
        child.once("error", () => gone("stopped"));
        child.once("exit", () => gone("stopped"));
        child.stdin.write(`${JSON.stringify({ token })}\n`);
        return child;
      }),
      stop() {
        stopped = true;
        if (running === mine) running = null;
        void mine.child.then((child) => {
          child.stdin.end();
          const kill = setTimeout(() => child.kill("SIGKILL"), STOP_MS);
          kill.unref?.();
          child.once("exit", () => clearTimeout(kill));
        }, () => {});
        gone("stopped");
      },
    };
    running = mine;
    ready.promise.catch(() => {});
    mine.child.catch((error: unknown) => {
      if (error instanceof RelttkPartsError) ready.reject(error);
      gone(error instanceof RelttkPartsError ? error.why : "stopped");
    });
    tell();
    return mine;
  }

  function send(command: object): void {
    start().child.then((child) => { if (child.stdin.writable) child.stdin.write(`${JSON.stringify(command)}\n`); }, () => {});
  }

  /** Once for everything that changes together: an account connecting anew lets its login go and takes it up again. */
  function tell(): void {
    if (told) return;
    told = true;
    queueMicrotask(() => { told = false; if (running) send({ do: "sessions", run: [...held.keys()] }); });
  }

  return {
    /** Keeps the account this login belongs to connected until released. */
    hold(session: string): { endpoint(): Promise<RelttkEndpoint>; release(): void } {
      held.set(session, (held.get(session) ?? 0) + 1);
      tell();
      settle();
      let on = true;
      return {
        endpoint: () => start().ready,
        release() {
          if (!on) return;
          on = false;
          const left = held.get(session)! - 1;
          if (left) held.set(session, left); else held.delete(session);
          tell();
          settle();
        },
      };
    },

    /** One code from TikTok or, with `browser`, the login these cookies of a bot's browser hold. `hear` hears each step, the last
     * being "done" or "failed", and nothing once it is cancelled. */
    login(expect: string, hear: (event: RelttkLoginEvent) => void, browser?: readonly SiteCookie[]): { answer(text: string): void; cancel(): void } {
      const id = randomUUID();
      const end = () => { logins.delete(id); settle(); };
      logins.set(id, (event) => {
        if (event.state === "done" || event.state === "failed") end();
        hear(event);
      });
      if (start().fetching) hear({ state: "fetching" });
      // Someone who removed an account and signs in again must not have that removal take the new login.
      void Promise.allSettled([...forgets.values()].map(({ done }) => done)).then(() => { if (logins.has(id)) send({ do: "login", id, expect, ...(browser ? { browser } : {}) }); });
      return {
        answer: (text) => send({ do: "answer", id, text }),
        cancel() {
          if (!logins.has(id)) return;
          send({ do: "cancel", id });
          end();
        },
      };
    },

    /** Signs out of TikTok, unless the login is a bot's browser's, and removes what ReLttk kept of the account. Resolves once that
     * is done or can't be. */
    forget(session: string): Promise<void> {
      const id = randomUUID(), { promise, resolve } = settled<void>();
      const timer = setTimeout(() => forgets.get(id)?.finish(), FORGET_MS);
      timer.unref?.();
      forgets.set(id, { done: promise, finish: () => { clearTimeout(timer); forgets.delete(id); resolve(); settle(); } });
      send({ do: "forget", id, session });
      return promise;
    },

    stop(): void { running?.stop(); },
  };
}
