// A stand-in for server/inbound/relttk/driver.py, run by a test server in its place (OMB_TEST_RELTTK_DRIVER). It speaks the
// same lines on stdin and stdout, serves the same few reads, and contacts nothing. A test plays TikTok and the phone through
// POST /control on its port, which <state>/stand-in.json names; GET /control says what it was asked.
//   node --experimental-strip-types fake-relttk-driver.ts <state>
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { WebSocketServer, type WebSocket } from "ws";

export type StandInStep =
  | { step: Record<string, unknown> }
  /** The phone accepted, signed in to this account. */
  | { accept: { userId: string; username: string; name: string } }
  /** TikTok ended this account's login. */
  | { end: string }
  | { message: { session: string; id: string; text: string } }
  /** Someone commented on this video, which every account here has. */
  | { comment: { video: string; id: string; text: string } };
export interface StandInSeen { login: { id: string; expect: string } | null; codes: number; answers: string[]; cancelled: number; run: string[]; forgotten: string[]; /** Accounts signed out at TikTok. */ signedOut: string[]; /** Each login taken from a browser: the sites and names of its cookies. */ browsers: string[][]; requests: string[] }

const state = process.argv[2]!, sessions = join(state, "session");
const seen: StandInSeen = { login: null, codes: 0, answers: [], cancelled: 0, run: [], forgotten: [], signedOut: [], browsers: [], requests: [] };
const ended = new Set<string>(), sockets = new Set<WebSocket>(), chats = new Map<string, Record<string, unknown>[]>(), comments: { video: string; id: string; text: string; at: number }[] = [];
let token = "";

const say = (what: string, more: object = {}) => process.stdout.write(`${JSON.stringify({ say: what, ...more })}\n`);
const step = (more: object) => { if (seen.login) say("login", { id: seen.login.id, ...more }); };
/** What a browser's login says in this stand-in: `<user id>.<which>`. One TikTok ended is refused. */
const ends = new Set<string>();
function browserLogin(id: string, expect: string, cookies: { name: string; value: string; domain: string }[]): void {
  seen.browsers.push(cookies.map(({ name, domain }) => `${domain} ${name}`));
  const login = cookies.find(({ name }) => name === "sessionid")?.value, userId = login?.split(".")[0] ?? "";
  const answer = (more: object) => { say("login", { id, ...more }); };
  answer({ state: "checking" });
  if (!login || ends.has(login)) return answer({ state: "failed", why: "signed-out" });
  if (expect && expect !== userId) return answer({ state: "failed", why: "other-account", username: `user${userId}` });
  writeFileSync(file(userId), JSON.stringify({ sessionid: login, _browser: true }), { mode: 0o600 });
  ended.delete(userId);
  answer({ state: "done", userId, username: `user${userId}`, name: "Browser shop" });
  tellAll();
}
const over = (more: object) => { step(more); seen.login = null; };
const file = (user: string) => join(sessions, `${user}.json`);
const running = () => seen.run.filter((user) => existsSync(file(user)));
const status = (user: string) => ({ session: user, user_id: user, connected: !ended.has(user), needs_login: ended.has(user) });
const push = (event: string, session: string, data: object) => { for (const socket of sockets) socket.send(JSON.stringify({ event, session, data })); };
const tellAll = () => { for (const user of running()) push("status", user, status(user)); };

function control(what: StandInStep): void {
  if ("step" in what) return what.step.state === "failed" ? over(what.step) : step(what.step);
  if ("end" in what) {
    ended.add(what.end);
    if (existsSync(file(what.end))) ends.add((JSON.parse(readFileSync(file(what.end), "utf8")) as { sessionid: string }).sessionid);
    return tellAll();
  }
  if ("message" in what) {
    const { session, id, text } = what.message, conv_id = `0:1:${[session, "200"].sort().join(":")}`;
    const message = { server_id: id, conv_id, sender_id: "200", is_group: false, own: false, kind: "text", text, time: Date.now() };
    chats.set(session, [...chats.get(session) ?? [], message]);
    return push("message", session, message);
  }
  if ("comment" in what) { comments.push({ ...what.comment, at: Date.now() }); return; }
  const { accept } = what;
  if (seen.login?.expect && seen.login.expect !== accept.userId) return over({ state: "failed", why: "other-account", username: accept.username });
  writeFileSync(file(accept.userId), JSON.stringify({ sessionid: `stand-in-login-${accept.userId}` }), { mode: 0o600 });
  ended.delete(accept.userId);
  over({ state: "done", ...accept });
  tellAll();
}

async function bodyOf(req: IncomingMessage): Promise<StandInStep> {
  let body = "";
  for await (const chunk of req) body += chunk;
  return JSON.parse(body) as StandInStep;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url!, "http://stand-in"), json = (code: number, body: object) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: code < 400, ...body })); };
  if (url.pathname === "/control") {
    if (req.method === "POST") control(await bodyOf(req));
    return json(200, seen);
  }
  seen.requests.push(`${req.method} ${url.pathname}`);
  if (req.headers.authorization !== `Bearer ${token}`) return json(401, {});
  const messages = chats.get(url.searchParams.get("session") ?? "") ?? [];
  if (url.pathname === "/api/sessions") {
    const users = readdirSync(sessions).map((name) => name.slice(0, -5));
    return json(200, { sessions: users.map((user) => ({ running: running().includes(user), ...(running().includes(user) ? status(user) : { session: user, user_id: "", connected: false, needs_login: false }) })) });
  }
  if (url.pathname === "/api/conversations") return json(200, { conversations: url.searchParams.get("type") === "requests" || !messages.length ? [] : [{ conv_id: messages[0]!.conv_id, name: "Minh", last_time: messages.at(-1)!.time }] });
  if (url.pathname === "/api/messages/history") return json(200, { messages: [...messages].reverse(), next_cursor: 0, has_more: false });
  const on = /^\/api\/items\/(\d+)\/comments$/.exec(url.pathname)?.[1];
  if (on) return json(200, { comments: comments.filter(({ video }) => video === on).map(({ id, text, at }) => ({ id, uid: "300", nickname: "Lan", text, time: Math.floor(at / 1_000), replies: 0 })) });
  if (/^\/api\/profiles\/[^/]+\/videos$/.test(url.pathname)) return json(200, { videos: [...new Set(["7300000000000000001", ...comments.map(({ video }) => video)])].map((id) => ({ id, title: `Video ${id.slice(-1)}`, comments: comments.filter(({ video }) => video === id).length })) });
  json(404, {});
});
const stream = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  if (req.headers.authorization !== `Bearer ${token}`) { socket.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n"); return; }
  stream.handleUpgrade(req, socket, head, (client) => { sockets.add(client); client.on("close", () => sockets.delete(client)); tellAll(); });
});

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const command = JSON.parse(line) as { token?: string; do?: string; id?: string; expect?: string; text?: string; session?: string; run?: string[]; browser?: { name: string; value: string; domain: string }[] };
  if (command.token) {
    token = command.token;
    return void server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      writeFileSync(join(state, "stand-in.json"), JSON.stringify({ port }));
      say("ready", { port });
    });
  }
  if (command.do === "sessions") { seen.run = command.run!; tellAll(); }
  if (command.do === "login" && command.browser) browserLogin(command.id!, command.expect!, command.browser);
  else if (command.do === "login") {
    seen.login = { id: command.id!, expect: command.expect! };
    step({ state: "scan", qr: `https://www.tiktok.com/login/qr?stand-in=${seen.codes += 1}` });
  }
  if (command.do === "answer") seen.answers.push(command.text!);
  if (command.do === "cancel" && seen.login?.id === command.id) { seen.cancelled += 1; seen.login = null; }
  if (command.do === "forget") {
    if (existsSync(file(command.session!)) && !(JSON.parse(readFileSync(file(command.session!), "utf8")) as { _browser?: boolean })._browser) seen.signedOut.push(command.session!);
    rmSync(file(command.session!), { force: true }); seen.forgotten.push(command.session!); say("forgotten", { id: command.id });
  }
});
lines.on("close", () => process.exit(0));
