// A stand-in for ReLttk's local API (server/inbound/relttk.ts), answering in the shapes of its apiserver.py. It contacts
// nothing and keeps every request, so a test can show that only reads were made.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

export const FAKE_RELTTK_TOKEN = "fake-relttk-token";

export interface FakeComment { id: string; uid: string; text: string; nickname: string; username: string; time: number; replies: number; /** The one video it is on; without it, on every video. */ video?: string }
export interface FakeVideo { id: string; title: string; comments: number }
type Message = Record<string, unknown> & { conv_id: string; server_id: string; time: number };

export async function startFakeRelttk(account: string, session = "shop", at = 0) {
  const requests: string[] = [];
  const status = { session, user_id: account, connected: true, needs_login: false };
  const chats = new Map<string, Message[]>();
  const comments: FakeComment[] = [], videos: FakeVideo[] = [];
  const sockets = new Set<WebSocket>();
  let signedIn = true, failing = false, requestCount = 0;

  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://fake"), json = (code: number, body: object) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: code < 400, ...body })); };
    requests.push(`${req.method} ${url.pathname}`);
    if (req.headers.authorization !== `Bearer ${FAKE_RELTTK_TOKEN}`) return json(401, { error: "missing or wrong token" });
    if (failing && url.pathname !== "/api/sessions") return json(502, { error: "secret chat text TikTok quoted" });
    if (url.pathname === "/api/sessions") return json(200, { sessions: signedIn ? [{ running: true, ...status }] : [] });
    if (url.pathname === "/api/conversations") {
      const waiting = url.searchParams.get("type") === "requests";
      return json(200, { conversations: waiting ? Array.from({ length: requestCount }, (_, n) => ({ conv_id: `r${n}` }))
        : [...chats].map(([conv_id, messages]) => ({ conv_id, name: "Minh", is_group: false, last_time: messages.at(-1)!.time, unread: 1 })) });
    }
    if (url.pathname === "/api/messages/history") {
      const newest = [...chats.get(url.searchParams.get("conv_id")!) ?? []].reverse(), from = Number(url.searchParams.get("cursor")), count = Number(url.searchParams.get("count"));
      return json(200, { messages: newest.slice(from, from + count), next_cursor: from + count, has_more: newest.length > from + count });
    }
    const item = /^\/api\/items\/(\d+)\/comments$/.exec(url.pathname)?.[1];
    if (item) return json(200, { comments: comments.filter(({ video }) => !video || video === item).slice(0, Math.min(200, Number(url.searchParams.get("count")))) });
    if (/^\/api\/profiles\/[^/]+\/videos$/.test(url.pathname)) return json(200, { videos: videos.slice(0, Number(url.searchParams.get("count"))) });
    json(404, { error: "Not Found" });
  });
  const stream = new WebSocketServer({ noServer: true });
  const say = (event: string, data: object) => { for (const socket of sockets) socket.send(JSON.stringify({ event, session, data })); };
  server.on("upgrade", (req, socket, head) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.headers.authorization !== `Bearer ${FAKE_RELTTK_TOKEN}`) { socket.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n"); return; }
    stream.handleUpgrade(req, socket, head, (client) => {
      sockets.add(client);
      client.on("close", () => sockets.delete(client));
      if (signedIn) client.send(JSON.stringify({ event: "status", session, data: status }));
    });
  });
  const listen = (port: number) => new Promise<void>((resolve) => { server.listen(port, "127.0.0.1", resolve); });
  await listen(at);
  const port = (server.address() as AddressInfo).port;
  const down = async () => { for (const socket of sockets) socket.terminate(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); };

  return {
    port, requests, comments, videos, close: down, down,
    up: () => listen(port),
    status(change: Partial<typeof status>) { Object.assign(status, change); say("status", status); },
    signedIn(on: boolean) { signedIn = on; },
    failing(on: boolean) { failing = on; },
    waitingRequests(count: number) { requestCount = count; },
    /** A message from `from`; `pushed: false` when the stream loses it, as after a break. */
    message(id: string, text: string, { from = "200", pushed = true, ...more }: { from?: string; pushed?: boolean } & Record<string, unknown> = {}) {
      const message: Message = { server_id: id, conv_id: `0:1:${[account, from].sort().join(":")}`, sender_id: from, is_group: false, own: from === account, kind: "text", text, time: Date.now(), ...more };
      chats.set(message.conv_id, [...chats.get(message.conv_id) ?? [], message]);
      if (pushed) say("message", message);
    },
    comment(id: string, text: string, more: Partial<FakeComment> = {}) {
      comments.unshift({ id, uid: "300", text, nickname: "Lan", username: "lan", time: Math.floor(Date.now() / 1_000), replies: 0, ...more });
    },
  };
}
export type FakeRelttk = Awaited<ReturnType<typeof startFakeRelttk>>;
