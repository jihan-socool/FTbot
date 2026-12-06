// The phone port through the real relay (relay/src/main.ts, which needs `pnpm install` in relay/) to FTbot's interop
// computer joined to it with a key of the test's own, as FTbot does with `ftbot relay use`.
import { spawn, type ChildProcess } from "node:child_process";
import { createPrivateKey, createPublicKey, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fromB64u } from "../src/core/bytes.ts";
import { Connection, type ConnectionStatus } from "../src/core/connection.ts";
import { dialRoute, isRelayRoute } from "../src/core/dial-route.ts";
import { RELAY_NOT_FOUND, webSocketFactory } from "../src/core/dial.ts";
import { request } from "../src/core/http.ts";
import { SessionClosed, type PhoneSession } from "../src/core/session.ts";

const RELAY_DIR = fileURLToPath(new URL("../../../relay/", import.meta.url));
const SERVER = fileURLToPath(new URL("../../../companion/src/e2e/interop-server.ts", import.meta.url));
const relayInstalled = existsSync(`${RELAY_DIR}node_modules/ws`);

interface Ready {
  direct: string;
  relayPhone: string;
  hostId: string;
  k: string;
  deviceToken: string;
}

const children: ChildProcess[] = [];
const open: PhoneSession[] = [];
let ready: Ready;

function firstJsonLine<T>(child: ChildProcess, accept: (line: Record<string, unknown>) => boolean, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    let out = "";
    let err = "";
    child.stderr!.on("data", (chunk: Buffer) => (err += chunk.toString()));
    child.stdout!.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      for (const line of out.split("\n")) {
        if (!line.startsWith("{")) continue;
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if (accept(parsed)) return resolve(parsed as T);
      }
    });
    child.once("exit", (code) => reject(new Error(`${what} exited ${code}: ${err}`)));
  });
}

beforeAll(async () => {
  if (!relayInstalled) return;
  const seed = randomBytes(32);
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  const { x } = createPublicKey(createPrivateKey({ key: der, format: "der", type: "pkcs8" })).export({ format: "jwk" });
  const relay = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/main.ts"], {
    cwd: RELAY_DIR,
    env: { PATH: process.env.PATH ?? "", RELAY_HOST: "127.0.0.1", RELAY_PORT: "0", RELAY_NODE: "relay1", RELAY_TOKEN_KEYS: JSON.stringify({ k1: x }) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(relay);
  const { port } = await firstJsonLine<{ port: number }>(relay, (line) => line.ev === "start", "relay");
  const server = spawn(process.execPath, [SERVER, "--port", "0", "--relay", `ws://127.0.0.1:${port}`, "--relay-key", seed.toString("base64url")], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  children.push(server);
  ready = await firstJsonLine<Ready>(server, (line) => line.ready === true, "interop server");
}, 30_000);

afterAll(() => {
  for (const session of open) session.shutdown();
  for (const child of children) child.kill("SIGTERM");
});

const computer = (token: string) => ({ transportKey: fromB64u(ready.k)!, hostId: fromB64u(ready.hostId)!, token });

describe.runIf(relayInstalled)("the phone port through a relay", () => {
  it("connects through the relay with the relay hello and talks to the computer", async () => {
    const session = await dialRoute(ready.relayPhone, computer(ready.deviceToken), webSocketFactory(), "ios/test");
    open.push(session);
    const reply = await request(session, { method: "GET", path: "/api/health" });
    expect(reply.status).toBe(200);
    expect(JSON.parse(new TextDecoder().decode(reply.body))).toEqual({ ok: true });
  });

  it("gets the same 4404 for a token the computer does not admit as for an offline computer", async () => {
    const error = await dialRoute(ready.relayPhone, computer("not-a-paired-token"), webSocketFactory(), "ios/test").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SessionClosed);
    expect((error as SessionClosed).code).toBe(RELAY_NOT_FOUND);
    const offline = { ...computer(ready.deviceToken), hostId: randomBytes(16) };
    const missing = await dialRoute(ready.relayPhone, offline, webSocketFactory(), "ios/test").catch((caught: unknown) => caught);
    expect((missing as SessionClosed).code).toBe(RELAY_NOT_FOUND);
  });

  it("starts on the relay and moves to the direct route once it answers, with requests working throughout", async () => {
    const routes: string[] = [];
    const connection = new Connection({
      routes: [ready.relayPhone, ready.direct],
      isRelay: isRelayRoute,
      dial: (route) => dialRoute(route, computer(ready.deviceToken), webSocketFactory(), "ios/test"),
      onStatus: (status: ConnectionStatus) => {
        if (status.kind === "open") routes.push(status.route);
      },
    });
    connection.start();
    try {
      const relayed = await connection.session();
      expect(routes).toEqual([ready.relayPhone]);
      expect((await request(relayed, { method: "GET", path: "/api/health" })).status).toBe(200);
      connection.networkChanged();
      const deadline = Date.now() + 10_000;
      while (routes.length < 2 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
      expect(routes).toEqual([ready.relayPhone, ready.direct]);
      const direct = await connection.session();
      expect(direct).not.toBe(relayed);
      expect((await request(direct, { method: "GET", path: "/api/health" })).status).toBe(200);
      // The relay session had no request running, so it closed at once.
      expect(await relayed.closed).toBe(1000);
    } finally {
      connection.stop();
    }
  });
});
