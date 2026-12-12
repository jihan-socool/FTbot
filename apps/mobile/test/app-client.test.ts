// The app's client (src/lib/client.ts) against FTbot's own computer side, with Node's WebSocket standing in for the
// app's native one: requests and the event stream over the kept-open connection, and a refused pairing.
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { webSocketFactory } from "../src/core/dial.ts";
import { ApiError, errorText, FtbotClient, pairWithLink } from "../src/lib/client.ts";
import type { Pairing } from "../src/lib/pairing-store.ts";

const SERVER = fileURLToPath(new URL("../../../companion/src/e2e/interop-server.ts", import.meta.url));

interface Ready {
  direct: string;
  k: string;
  deviceToken: string;
}

let child: ChildProcess;
let ready: Ready;
const clients: FtbotClient[] = [];

beforeAll(async () => {
  child = spawn(process.execPath, [SERVER, "--port", "0"], { stdio: ["pipe", "pipe", "ignore"] });
  ready = await new Promise<Ready>((resolve, reject) => {
    let out = "";
    child.stdout!.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      const line = out.split("\n").find((candidate) => candidate.startsWith("{"));
      if (line && out.includes("\n")) resolve(JSON.parse(line) as Ready);
    });
    child.once("exit", (code) => reject(new Error(`interop server exited ${code}`)));
  });
});

afterAll(() => {
  for (const client of clients) client.stop();
  child?.kill("SIGTERM");
});

function client(routes = [ready.direct], token = ready.deviceToken): FtbotClient {
  const pairing: Pairing = { name: "Test", transportKey: ready.k, hostId: null, token, routes, pairedAt: 0 };
  const made = new FtbotClient(pairing, webSocketFactory());
  clients.push(made);
  made.start();
  return made;
}

describe("the app client", () => {
  it("answers JSON over the encrypted session, after a dead route", async () => {
    const dead = "ws://127.0.0.1:9/v1/e2e";
    await expect(client([dead, ready.direct]).api("GET", "/api/health")).resolves.toEqual({ ok: true });
  });

  it("turns an error status into an ApiError", async () => {
    const error = await client().api("GET", "/api/missing").catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBeGreaterThanOrEqual(400);
  });

  it("reads an event stream", async () => {
    const made = client();
    await made.api("GET", "/api/health");
    const session = await made.connection.session();
    const { openEvents } = await import("../src/core/http.ts");
    const stream = await openEvents(session, "/sse?events=3&size=10&gapMs=5", { token: ready.deviceToken });
    const seen: string[] = [];
    for await (const event of stream.events) {
      seen.push(event.event);
      if (event.event === "end") break;
    }
    stream.close();
    expect(seen.filter((name) => name === "message")).toHaveLength(3);
  });

  it("turns a refused event stream into an ApiError with the computer's reason", async () => {
    const error = await client().stream("/api/missing").catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBeGreaterThanOrEqual(400);
    expect((error as ApiError).message).not.toBe("");
  });

  it("reports a refused pairing code without hanging", async () => {
    const outcome = await pairWithLink("ftbot://pair?nonsense=1", "Test iPhone", webSocketFactory());
    expect(outcome.outcome).toBe("reject");
  });
});

describe("the computer's refusals in words", () => {
  it("asks for a newer computer when it has no such route", () => {
    expect(errorText(404, JSON.stringify({ error: "no route: GET /api/browser-sites" }))).toMatch(/newer FTbot on the computer/);
  });

  it("says where to allow browser control", () => {
    expect(errorText(403, JSON.stringify({ error: "browser control is off for this device — open Remote access" }))).toMatch(/Allow browser control/);
  });

  it("keeps the computer's own reason otherwise", () => {
    expect(errorText(404, JSON.stringify({ error: "no such bot" }))).toBe("no such bot");
    expect(errorText(500, "")).toBe("The computer answered 500.");
  });
});
