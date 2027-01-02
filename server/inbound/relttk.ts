// TikTok through ReLttk (github.com/Linkmail16/ReLttk-TikTok-Client-Bot, reviewed at f8c83fa2610855063b9bcc0de356d547a81ccb8b):
// an unofficial client that runs beside FTbot, started by it (relttk-process.ts) or by the owner. Its API token controls the
// whole account, so this file is the only one that uses it, only towards this computer, and only to read: the event stream
// and the GET requests in `get` below.
//
// The stream drops events without a word when its queue is full or either connection breaks, so it is never trusted alone:
// after each connect, and now and then in between, recent chats are read back, and what can't be is reported as a gap.
import WebSocket from "ws";

import type { InboundAccount, InboundConnection, InboundEvent, InboundGap } from "../../shared/inbound-events.ts";
import { RelttkPartsError } from "./relttk-parts.ts";
import type { RelttkEndpoint, RelttkProcess } from "./relttk-process.ts";
import type { InboundSource, InboundSourceContext } from "./source.ts";

const HOST = "127.0.0.1";
/** ReLttk's own ceilings for one request. */
const COMMENTS_LIMIT = 200;
const VIDEOS_LIMIT = 1_000;
const HISTORY_PAGE = 50;
const HISTORY_PAGES = 4;
const DELIVERED_KEPT = 2_000;
const COMMENTS_KEPT = 5_000;
/** How far TikTok's clock and this computer's may disagree, and how late something may turn up. */
const OVERLAP_MS = 5 * 60_000;
const NOT_WRITTEN = new Set(["system", "command", "hidden", "recalled", "call", "group_event"]);

export interface RelttkTiming { retryMs: number; retryMaxMs: number; checkMs: number; reconcileMs: number; /** How soon a read that failed is tried again; for comments twice as long each time, up to `commentsMaxMs`. */ againMs: number; commentsMs: number; commentsMaxMs: number; silentMs: number; requestMs: number }
export const RELTTK_TIMING: RelttkTiming = {
  retryMs: 2_000, retryMaxMs: 60_000, checkMs: 30_000, reconcileMs: 10 * 60_000, againMs: 60_000, commentsMs: 10 * 60_000, commentsMaxMs: 15 * 60_000,
  // The stream pings every 30 s.
  silentMs: 75_000, requestMs: 60_000,
};

export interface RelttkSourceDeps {
  token(account: string): string | null;
  process: Pick<RelttkProcess, "hold">;
  /** Takes up the login the account's bot browser has now, when that is another than before. */
  renew?(account: InboundAccount): void;
  timing?: RelttkTiming;
  now?: () => number;
}

interface Status { session: string; user_id: string; connected: boolean; needs_login: boolean; running?: boolean }
interface Message { server_id: string; conv_id: string; sender_id: string; is_group: boolean; own: boolean; kind: string; text: string; comment_text?: string; time: number }
interface Conversation { conv_id: string; name?: string; last_time?: number; unread?: number }
interface Comment { id: string; uid: string; text: string; nickname?: string; username?: string; time: number; replies?: number }
interface SeenComments { since: number; polledAt: number; replies: Record<string, number> }
interface OwnVideo { id: string; title: string; comments: number }
/** `counts`: how many comments each video had when they were last read. */
interface OwnVideos { since: number; counts: Record<string, number> }

class RelttkError extends Error {}

export function relttkSource(deps: RelttkSourceDeps): InboundSource {
  const timing = deps.timing ?? RELTTK_TIMING, now = deps.now ?? Date.now;
  return {
    label: "TikTok",
    refusal(account, tokenGiven) {
      if (!account.relttk || account.relttk.managed) return "Say which ReLttk session to read: its port and session name.";
      if (!/^\d+$/.test(account.accountId)) return "Use the account's numeric TikTok id. ReLttk shows it as user_id.";
      if (account.videos.some((video) => !/^\d+$/.test(video.id))) return "A video is chosen by the number in its address.";
      return tokenGiven || deps.token(account.id) ? null : "ReLttk's API token is needed once.";
    },
    start: (context) => watch(context, accessTo(context.account, deps), timing, now),
  };
}

interface Access { session: string; endpoint(): Promise<RelttkEndpoint>; release(): void; /** Called each time ReLttk says the login is over or missing. */ renew(): void; /** What to say when that session is signed out, or unknown there. */ signedOut: string; unknown: string }

function accessTo(account: InboundAccount, { token, process, renew }: RelttkSourceDeps): Access {
  const access = account.relttk!;
  if (access.managed) {
    if (access.browser) {
      const why = "TikTok wants a new sign-in. Sign in again in the bot's browser, and reading goes on by itself.";
      return { session: account.accountId, ...process.hold(account.accountId), renew: () => renew?.(account), signedOut: why, unknown: why };
    }
    return { session: account.accountId, ...process.hold(account.accountId), renew() {}, signedOut: "TikTok wants a new sign-in. Sign in to this account again.", unknown: "This computer has no sign-in for this account. Sign in to it again." };
  }
  const { port, session } = access, given = token(account.id) ?? "";
  return { session, endpoint: async () => ({ port, token: given }), release() {}, renew() {}, signedOut: "TikTok wants a new sign-in. Scan the code ReLttk shows.", unknown: `ReLttk has no session named ${session}. Sign in there first.` };
}

function watch(context: InboundSourceContext, { session, endpoint, release, renew, signedOut, unknown }: Access, timing: RelttkTiming, now: () => number): () => void {
  const { account } = context, { collect } = account;
  const own = collect.comment && account.allVideos && account.relttk?.managed ? account.relttk.username : null, videos = collect.comment && own === null ? account.videos : [];
  const stopped = new AbortController();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const notes = new Map<string, string>();
  const names = new Map<string, string>();
  const delivered = new Set<string>();
  const synced = new Map<string, number>();
  const reads = [...(collect.direct_message ? ["chats"] : []), ...videos.map((video) => `comments:${video.id}`), ...(own === null ? [] : ["videos"])];
  let socket: WebSocket | null = null;
  let at: RelttkEndpoint = { port: 0, token: "" };
  let failures = 0, commentFailures = 0;
  /** The stream is up and ReLttk is connected to TikTok as this very account. */
  let live = false;
  let reconciling = false, polling = false;
  /** Read once more: TikTok can count a comment before it lists it. */
  let lately: OwnVideo[] = [];

  function later(name: string, ms: number, run: () => void): void {
    clearTimeout(timers.get(name));
    if (stopped.signal.aborted) return;
    const timer = setTimeout(run, ms);
    timer.unref?.();
    timers.set(name, timer);
  }

  let state: InboundConnection["state"] = "connecting", reason: string | undefined, retryAt: number | undefined;
  function report(gap?: InboundGap): void {
    const lastSyncAt = reads.length && reads.every((name) => synced.has(name)) ? Math.min(...reads.map((name) => synced.get(name)!)) : undefined;
    const detail = [reason, ...(live ? notes.values() : [])].filter(Boolean).join(" ");
    context.connection({ state, detail: detail || undefined, retryAt, ...(lastSyncAt ? { lastSyncAt } : {}), ...(gap ? { gap } : {}) });
  }
  function stand(next: InboundConnection["state"], why?: string, at?: number): void {
    [state, reason, retryAt] = [next, why, at];
    report();
  }
  function note(name: string, text: string | null): void {
    if (text) notes.set(name, text); else notes.delete(name);
    report();
  }

  async function get<T>(path: string, query: Record<string, string | number> = {}): Promise<T> {
    const url = new URL(path, `http://${HOST}:${at.port}`);
    for (const [name, value] of Object.entries({ session, ...query })) url.searchParams.set(name, String(value));
    const response = await fetch(url, { headers: { authorization: `Bearer ${at.token}` }, redirect: "error", signal: AbortSignal.any([stopped.signal, AbortSignal.timeout(timing.requestMs)]) });
    const body = await response.json().catch(() => null) as ({ ok?: boolean } & T) | null;
    // ReLttk's own error text can quote a chat, so only the status is kept.
    if (!response.ok || !body?.ok) throw new RelttkError(response.status === 401 ? "ReLttk refused the API token." : `ReLttk answered ${response.status}.`);
    return body;
  }
  const words = (error: unknown): string => (error instanceof RelttkError ? error.message : "ReLttk did not answer.");

  function eventOf(message: Message): InboundEvent | null {
    const { server_id: eventId, conv_id: conversationId, sender_id: senderId } = message;
    // A private chat's id names both people: "0:1:<one>:<other>".
    if (!collect.direct_message || message.is_group || message.own || NOT_WRITTEN.has(message.kind) || !conversationId?.startsWith("0:1:") || !conversationId.split(":").slice(2).includes(account.accountId)) return null;
    const senderName = names.get(conversationId);
    return { source: "relttk", accountId: account.accountId, type: "direct_message", eventId, conversationId, senderId, ...(senderName ? { senderName } : {}),
      text: message.text || message.comment_text || `[${message.kind}]`, at: message.time };
  }

  function deliver(event: InboundEvent): void {
    if (delivered.has(event.eventId)) return;
    context.accept(event);
    delivered.add(event.eventId);
    if (delivered.size > DELIVERED_KEPT) delivered.delete(delivered.values().next().value!);
  }

  function retry(why: string): void {
    const wait = Math.min(timing.retryMaxMs, timing.retryMs * 2 ** failures);
    failures += 1;
    stand("retrying", why, now() + wait);
    later("connect", wait, () => void connect());
  }

  async function connect(): Promise<void> {
    try { at = await endpoint(); } catch (error) {
      if (!stopped.signal.aborted) retry(error instanceof RelttkPartsError ? error.message : "ReLttk could not be started.");
      return;
    }
    if (stopped.signal.aborted) return;
    let refused = "";
    const mine = new WebSocket(`ws://${HOST}:${at.port}/api/events?events=message,status`, { headers: { authorization: `Bearer ${at.token}` }, handshakeTimeout: 10_000, perMessageDeflate: false, followRedirects: false });
    socket = mine;
    const alive = () => later("silent", timing.silentMs, () => mine.terminate());
    mine.on("open", () => { failures = 0; alive(); void check(); });
    mine.on("ping", alive);
    mine.on("message", (data) => {
      alive();
      let frame: { event?: string; session?: string; data?: unknown };
      try { frame = JSON.parse(String(data)); } catch { return; }
      if (frame.session !== session) return;
      if (frame.event === "status") onStatus(frame.data as Status);
      else if (frame.event === "message" && live) onMessage(frame.data as Message);
    });
    mine.on("unexpected-response", (_request, response) => { refused = response.statusCode === 401 ? "ReLttk refused the API token." : `ReLttk answered ${response.statusCode}.`; mine.terminate(); });
    mine.on("error", () => {});
    mine.on("close", () => {
      if (socket !== mine || stopped.signal.aborted) return;
      socket = null;
      live = false;
      clearTimeout(timers.get("silent"));
      retry(refused || "ReLttk is not running, or stopped answering.");
    });
  }

  /** The stream says nothing about a session that was never signed in or was stopped, so the list is asked too. */
  async function check(): Promise<void> {
    later("check", timing.checkMs, () => void check());
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    try {
      const { sessions } = await get<{ sessions: Status[] }>("/api/sessions");
      const status = sessions.find((entry) => entry.session === session);
      if (!status) { renew(); return offline("login_required", unknown); }
      if (status.running === false && !status.needs_login) return offline("retrying", `ReLttk's session ${session} is stopped.`);
      onStatus(status);
    } catch { /* the stream itself reports a ReLttk that went away */ }
  }

  function offline(next: "login_required" | "retrying", why: string): void {
    live = false;
    if (state !== next || reason !== why) stand(next, why);
  }

  function onStatus(status: Status): void {
    if (status.needs_login) { renew(); return offline("login_required", signedOut); }
    if (!status.connected) return offline("retrying", "ReLttk is connecting to TikTok.");
    if (String(status.user_id) !== account.accountId) return offline("login_required", "ReLttk is signed in to another account, so nothing is read.");
    if (live) return;
    live = true;
    stand("connected");
    void reconcile();
    void pollComments();
  }

  function onMessage(message: Message): void {
    const event = eventOf(message);
    // What can't be taken in now is read back by the next reconcile.
    try { if (event) deliver(event); } catch { later("reconcile", timing.retryMs, () => void reconcile()); }
  }

  async function reconcile(): Promise<void> {
    if (reconciling || !live || !collect.direct_message) return;
    reconciling = true;
    let next = timing.reconcileMs;
    try {
      const at = now();
      const first = context.recall<number>("chats-first") ?? at;
      context.remember("chats-first", first);
      const from = Math.max(first, (context.recall<number>("chats-since") ?? at) - OVERLAP_MS);
      const { conversations } = await get<{ conversations: Conversation[] }>("/api/conversations", { type: "private" });
      for (const chat of conversations) if (chat.name && chat.name !== chat.conv_id) names.set(chat.conv_id, chat.name);
      const events: InboundEvent[] = [];
      let unread = 0;
      for (const chat of conversations.filter((entry) => (entry.last_time ? entry.last_time >= from : entry.unread))) {
        try { events.push(...await readBack(chat.conv_id, from)); } catch (error) { if (stopped.signal.aborted) return; unread += 1; notes.set("chats", `${unread} chats could not be read back: ${words(error)}`); }
      }
      for (const event of events.sort((one, other) => one.at - other.at)) deliver(event);
      if (unread) next = timing.againMs;
      else { notes.delete("chats"); context.remember("chats-since", at); synced.set("chats", at); }
      const requests = (await get<{ conversations: Conversation[] }>("/api/conversations", { type: "requests" })).conversations.length;
      note("requests", requests ? `${requests} message requests wait in TikTok and are not read here. Accept one there to let its messages in.` : null);
    } catch (error) {
      if (stopped.signal.aborted) return;
      next = timing.againMs;
      note("chats", `Recent chats could not be read back: ${words(error)}`);
    } finally {
      reconciling = false;
      later("reconcile", next, () => void reconcile());
    }
  }

  async function readBack(conversationId: string, from: number): Promise<InboundEvent[]> {
    const events: InboundEvent[] = [];
    let cursor: number | string = 0, oldest = now();
    for (let page = 0; page < HISTORY_PAGES; page += 1) {
      const history: { messages: Message[]; next_cursor: number | string; has_more: boolean } = await get("/api/messages/history", { conv_id: conversationId, count: HISTORY_PAGE, cursor });
      for (const message of history.messages) {
        oldest = Math.min(oldest, message.time);
        const event = message.time >= from ? eventOf(message) : null;
        if (event) events.push(event);
      }
      if (!history.has_more || !history.next_cursor || history.next_cursor === cursor || oldest < from) return events;
      cursor = history.next_cursor;
    }
    report({ from, to: oldest, why: `One chat has more than ${HISTORY_PAGE * HISTORY_PAGES} messages since the last time it was read. The oldest were not read.` });
    return events;
  }

  async function pollComments(): Promise<void> {
    if (polling || !live || (own === null && !videos.length)) return;
    polling = true;
    let next = timing.commentsMs;
    try {
      for (const video of videos) await readComments(video.id);
      if (own !== null) await readOwnVideos(own);
      commentFailures = 0;
      note("comments", null);
    } catch (error) {
      if (stopped.signal.aborted) return;
      next = Math.min(timing.commentsMaxMs, timing.againMs * 2 ** (commentFailures += 1));
      note("comments", `The comments could not be read: ${words(error)}`);
    } finally {
      polling = false;
      later("comments", next, () => void pollComments());
    }
  }

  /** The list says how many comments each video has, so only videos where that changed cost a request of their own. */
  async function readOwnVideos(username: string): Promise<void> {
    const at = now(), before = context.recall<OwnVideos>("videos");
    const { videos: found } = await get<{ videos: OwnVideo[] }>(`/api/profiles/${encodeURIComponent(username)}/videos`, { count: VIDEOS_LIMIT });
    const { since, counts } = before ?? { since: at, counts: Object.fromEntries(found.map(({ id, comments }) => [id, comments])) };
    const changed = found.filter(({ id, comments }) => counts[id] !== comments), again = lately.filter(({ id }) => !changed.some((video) => video.id === id));
    lately = changed;
    for (const { id, title, comments } of [...changed, ...again]) {
      if (comments) await readComments(id, { since, title });
      counts[id] = comments;
      context.remember("videos", { since, counts } satisfies OwnVideos);
    }
    context.remember("videos", { since, counts } satisfies OwnVideos);
    context.connection({ videos: Object.keys(counts).length });
    synced.set("videos", at);
  }

  /** `own`: one of the account's own videos, whose comments count from `since` on however late it is first read. */
  async function readComments(videoId: string, own?: { since: number; title: string }): Promise<void> {
    const { comments } = await get<{ comments: Comment[] }>(`/api/items/${videoId}/comments`, { count: COMMENTS_LIMIT });
    const at = now(), key = `comments:${videoId}`, read = context.recall<SeenComments>(key), seen = read ?? (own ? { since: own.since, polledAt: at, replies: {} } : undefined);
    const known = new Map(Object.entries(seen?.replies ?? {}));
    if (read && comments.length >= COMMENTS_LIMIT && !comments.some((comment) => known.has(comment.id))) {
      report({ from: read.polledAt, to: at, why: `More than ${COMMENTS_LIMIT} new comments arrived between two reads of one video. Some were not read.` });
    }
    let replies = 0;
    for (const comment of [...comments].sort((one, other) => one.time - other.time)) {
      const before = known.get(comment.id), sent = comment.time * 1_000;
      // An old comment can enter the first 200 late: it is not new.
      if (seen && before === undefined && sent >= seen.since - OVERLAP_MS) {
        deliver({ source: "relttk", accountId: account.accountId, type: "comment", eventId: comment.id, videoId, senderId: comment.uid,
          ...(comment.nickname || comment.username ? { senderName: comment.nickname || comment.username } : {}), ...(own?.title ? { videoTitle: own.title } : {}), text: comment.text, at: sent });
      }
      replies += Math.max(0, (comment.replies ?? 0) - (before ?? (seen ? 0 : comment.replies ?? 0)));
      known.delete(comment.id);
      // The count from the first sight stays, so replies since then keep showing.
      known.set(comment.id, before ?? (seen ? 0 : comment.replies ?? 0));
    }
    while (known.size > COMMENTS_KEPT) known.delete(known.keys().next().value!);
    context.remember(key, { since: seen?.since ?? at, polledAt: at, replies: Object.fromEntries(known) } satisfies SeenComments);
    synced.set(key, at);
    if (own) return;
    note(`limit:${videoId}`, comments.length >= COMMENTS_LIMIT ? `Only ${COMMENTS_LIMIT} comments of video ${videoId} can be read, so new ones may never show.` : null);
    note(`replies:${videoId}`, replies ? `${replies} replies to comments of video ${videoId} were posted since the start. Replies are not read here.` : null);
  }

  stand("connecting");
  void connect();
  return () => {
    stopped.abort();
    release();
    for (const timer of timers.values()) clearTimeout(timer);
    socket?.terminate();
    socket = null;
  };
}
