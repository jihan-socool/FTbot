// What the Message Center shows, read from the records every time: no count here is kept anywhere else.
import type { SQLInputValue } from "node:sqlite";

import {
  INBOUND_KINDS, INBOUND_LIMITS, INBOUND_STATES, type InboundAccount, type InboundAnalysis, type InboundBar, type InboundConversation, type InboundConversationDetail,
  type InboundConversationList, type InboundEvent, type InboundKind, type InboundMessage, type InboundOverview, type InboundOwner, type InboundSentiment, type InboundState, type InboundTopic,
  type InboundVideo, type InboundWork,
} from "../../shared/inbound-events.ts";
import type { InboundStore, Row } from "./store.ts";

/** Every conversation with where it stands. */
const CONVERSATIONS = `
WITH stands AS (
  SELECT c.*, json_extract(a.record, '$.name') AS account_name, a.account_id, a.source,
    CASE WHEN c.state = 'open' AND c.taken_by IS NOT NULL THEN 'following' ELSE c.state END AS stand,
    (SELECT MAX(seq) FROM inbound_events e WHERE e.conversation = c.id) AS last_seq,
    (SELECT COUNT(*) FROM inbound_events e WHERE e.conversation = c.id) AS message_count,
    (SELECT COUNT(*) FROM inbound_events e WHERE e.conversation = c.id AND e.state = 'waiting') AS waiting,
    (SELECT out FROM inbound_batches b WHERE b.conversation = c.id AND b.state = 'active') AS out,
    (SELECT b.state FROM inbound_batches b WHERE b.conversation = c.id ORDER BY b.created_at DESC, b.rowid DESC LIMIT 1) AS last_batch
  FROM inbound_conversations c JOIN inbound_accounts a ON a.id = c.account
)`;
/** Every message with what was decided about it. */
const MESSAGES = `${CONVERSATIONS}, sorted AS (
  SELECT e.*, s.account, s.account_name, s.sender_name, s.video_id, s.stand,
    CASE WHEN b.topic IS NOT NULL THEN 'done' WHEN b.state = 'failed' THEN 'failed'
      WHEN b.state = 'active' OR (e.state = 'waiting' AND s.taken_by IS NULL) THEN 'pending' ELSE 'none' END AS analysis,
    b.topic, b.sentiment
  FROM inbound_events e JOIN stands s ON s.id = e.conversation LEFT JOIN inbound_batches b ON b.run_id = e.run_id
)`;

const like = (text: string) => `%${text.trim().toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export interface ConversationQuery {
  account?: string;
  /** "main", "person" or a bot's id. */
  owner?: string;
  kind?: InboundKind;
  state?: InboundState;
  text?: string;
  customer?: string;
  /** Older than this place. */
  before?: number;
}
export interface AnalysisQuery {
  kind: InboundKind;
  since: number;
  account?: string;
  /** What one bar of a chart stands for. */
  pick?: { by: "topic" | "sentiment" | "state" | "video"; value: string };
}

export interface ViewDeps {
  store: InboundStore;
  botName(id: string): string | undefined;
  customer(id: string): { id: string; number: number; name: string } | null;
}

const ANALYSIS_MESSAGES = 100;

export function inboundViews({ store, botName, customer }: ViewDeps) {
  const videoOf = (account: string, id: unknown): InboundVideo | null => {
    if (typeof id !== "string") return null;
    const record = store.get("SELECT record FROM inbound_accounts WHERE id = ?", account);
    const known = record ? (JSON.parse(String(record.record)) as InboundAccount).videos.find((video) => video.id === id) : undefined;
    if (known?.title) return known;
    const said = store.get("SELECT e.event FROM inbound_events e JOIN inbound_conversations c ON c.id = e.conversation WHERE c.account = ? AND c.video_id = ? ORDER BY e.seq DESC LIMIT 1", account, id);
    return { id, title: (said ? (JSON.parse(String(said.event)) as { videoTitle?: string }).videoTitle : undefined) ?? "" };
  };

  function workOf(row: Row): InboundWork {
    const waiting = Number(row.waiting) > 0;
    if (row.taken_by !== null) return waiting ? "person" : "idle";
    if (row.state !== "open") return "idle";
    if (row.out !== null) return Number(row.out) > 0 ? "teammate" : "working";
    if (waiting) return "waiting";
    if (row.last_batch === "failed") return "failed";
    return row.draft ? "draft" : "idle";
  }
  const ownerOf = (row: Row): InboundOwner => row.taken_by !== null ? { kind: "person", name: String(row.taken_by) }
    : row.bot !== null ? { kind: "bot", id: String(row.bot), name: botName(String(row.bot)) ?? "" } : { kind: "main" };

  function conversationFrom(row: Row): InboundConversation {
    const latest = store.get("SELECT text, sent_at FROM inbound_events WHERE seq = ?", Number(row.last_seq))!;
    return {
      id: String(row.id), account: { id: String(row.account), name: String(row.account_name), accountId: String(row.account_id), source: row.source as InboundEvent["source"] },
      kind: row.kind as InboundKind, sender: { id: String(row.sender_id), name: String(row.sender_name) }, video: videoOf(String(row.account), row.video_id),
      state: row.stand as InboundState, work: workOf(row), owner: ownerOf(row), summary: String(row.summary),
      topic: row.topic as InboundTopic | null, sentiment: row.sentiment as InboundSentiment | null,
      latest: { text: String(latest.text), at: Number(latest.sent_at) }, messages: Number(row.message_count), unseen: Number(row.last_seq) > Number(row.seen_seq),
      customer: row.customer_id === null ? null : customer(String(row.customer_id)),
    };
  }
  const messageFrom = (row: Row): InboundMessage => ({
    key: String(row.key), conversationId: String(row.conversation), kind: row.kind as InboundKind, accountName: String(row.account_name), senderName: String(row.sender_name),
    video: videoOf(String(row.account), row.video_id), text: String(row.text), sentAt: Number(row.sent_at), receivedAt: Number(row.received_at),
    analysis: row.analysis as InboundMessage["analysis"], topic: row.topic as InboundTopic | null, sentiment: row.sentiment as InboundSentiment | null, state: row.stand as InboundState,
  });

  const kinds = (rows: Row[]): Record<InboundKind, number> =>
    Object.fromEntries(INBOUND_KINDS.map((kind) => [kind, Number(rows.find((row) => row.kind === kind)?.n ?? 0)])) as Record<InboundKind, number>;
  const received = (since: number, account?: string) => kinds(store.all(
    `SELECT e.kind, COUNT(*) AS n FROM inbound_events e JOIN inbound_conversations c ON c.id = e.conversation WHERE e.received_at >= ?${account ? " AND c.account = ?" : ""} GROUP BY e.kind`,
    since, ...(account ? [account] : [])));

  return {
    account: (account: InboundAccount, since: number) => {
      const last = store.get("SELECT MAX(e.received_at) AS at FROM inbound_events e JOIN inbound_conversations c ON c.id = e.conversation WHERE c.account = ?", account.id)!;
      return { today: received(since, account.id), lastAt: last.at === null ? null : Number(last.at) };
    },

    overview(since: number): Pick<InboundOverview, "today" | "states" | "unseen" | "waiting" | "owners"> {
      const states = store.all(`${CONVERSATIONS} SELECT stand, COUNT(*) AS n FROM stands GROUP BY stand`);
      const unseen = store.all(`${CONVERSATIONS} SELECT id FROM stands WHERE last_seq > seen_seq ORDER BY last_seq DESC`);
      const owners = store.all("SELECT DISTINCT taken_by, CASE WHEN taken_by IS NULL THEN bot END AS bot FROM inbound_conversations").map(ownerOf);
      const distinct = new Map(owners.map((owner) => [owner.kind === "bot" ? owner.id : owner.kind, owner]));
      return {
        today: received(since),
        states: Object.fromEntries(INBOUND_STATES.map((state) => [state, Number(states.find((row) => row.stand === state)?.n ?? 0)])) as Record<InboundState, number>,
        unseen: { count: unseen.length, latest: unseen[0] ? String(unseen[0].id) : null },
        waiting: Number(store.get("SELECT COUNT(*) AS n FROM inbound_events e JOIN inbound_conversations c ON c.id = e.conversation WHERE e.state = 'waiting' AND c.taken_by IS NULL")!.n),
        owners: [...distinct.values()],
      };
    },

    list(query: ConversationQuery): InboundConversationList {
      const where: string[] = [], values: SQLInputValue[] = [];
      const only = (sql: string, ...more: SQLInputValue[]) => { where.push(sql); values.push(...more); };
      if (query.account) only("account = ?", query.account);
      if (query.kind) only("kind = ?", query.kind);
      if (query.state) only("stand = ?", query.state);
      if (query.customer) only("customer_id = ?", query.customer);
      if (query.owner === "person") only("taken_by IS NOT NULL");
      else if (query.owner === "main") only("taken_by IS NULL AND bot IS NULL");
      else if (query.owner) only("taken_by IS NULL AND bot = ?", query.owner);
      if (query.text?.trim()) {
        const text = like(query.text);
        only(`(${["sender_name", "summary", "account_name", "account_id"].map((column) => `inbound_fold(${column}) LIKE ? ESCAPE '\\'`).join(" OR ")}
          OR EXISTS (SELECT 1 FROM inbound_events e WHERE e.conversation = stands.id AND inbound_fold(e.text) LIKE ? ESCAPE '\\'))`, text, text, text, text, text);
      }
      const total = Number(store.get(`${CONVERSATIONS} SELECT COUNT(*) AS n FROM stands${where.length ? ` WHERE ${where.join(" AND ")}` : ""}`, ...values)!.n);
      if (query.before) only("last_seq < ?", query.before);
      const rows = store.all(`${CONVERSATIONS} SELECT * FROM stands${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY last_seq DESC LIMIT ?`, ...values, INBOUND_LIMITS.page + 1);
      const shown = rows.slice(0, INBOUND_LIMITS.page);
      return { conversations: shown.map(conversationFrom), total, nextCursor: rows.length > shown.length ? String(shown.at(-1)!.last_seq) : null };
    },

    detail(id: string): InboundConversationDetail | null {
      const row = store.get(`${CONVERSATIONS} SELECT * FROM stands WHERE id = ?`, id);
      if (!row) return null;
      const last = store.lastBatch(id);
      const late = last?.state === "late" ? store.get("SELECT draft, decided_at FROM inbound_batches WHERE run_id = ?", last.runId) : undefined;
      return {
        ...conversationFrom(row),
        originals: store.all(`${MESSAGES} SELECT * FROM sorted WHERE conversation = ? ORDER BY sent_at, seq`, id).map(messageFrom),
        draft: late?.draft ? { text: String(late.draft), at: Number(late.decided_at), late: true } : row.draft ? { text: String(row.draft), at: Number(row.draft_at), late: false } : null,
        error: last?.state === "failed" ? last.error : "",
        steps: store.steps(id), notes: store.notes(id),
      };
    },

    analysis({ kind, since, account, pick }: AnalysisQuery): InboundAnalysis {
      const scope = `FROM sorted WHERE kind = ? AND received_at >= ?${account ? " AND account = ?" : ""}`;
      const values: SQLInputValue[] = [kind, since, ...(account ? [account] : [])];
      // A message nobody sorted counts under why it was not, never under a topic.
      const columns = { topic: "COALESCE(topic, analysis)", sentiment: "COALESCE(sentiment, analysis)", state: "stand", video: "video_id" } as const;
      const bars = (by: keyof typeof columns): InboundBar[] => store.all(`${MESSAGES} SELECT ${columns[by]} AS value, MIN(account) AS account, COUNT(*) AS n ${scope} GROUP BY value ORDER BY n DESC, value`, ...values)
        .map((row) => ({ value: String(row.value), count: Number(row.n), ...(by === "video" ? { label: videoOf(String(row.account), row.value)?.title ?? "" } : {}) }));
      const picked = pick ? ` AND ${columns[pick.by]} = ?` : "", chosen = pick ? [...values, pick.value] : values;
      const matching = Number(store.get(`${MESSAGES} SELECT COUNT(*) AS n ${scope}${picked}`, ...chosen)!.n);
      const comments = kind === "comment";
      return {
        total: pick ? Number(store.get(`${MESSAGES} SELECT COUNT(*) AS n ${scope}`, ...values)!.n) : matching,
        topics: bars("topic"), states: comments ? [] : bars("state"), sentiments: comments ? bars("sentiment") : [], videos: comments ? bars("video") : [],
        matching, messages: store.all(`${MESSAGES} SELECT * ${scope}${picked} ORDER BY received_at DESC, seq DESC LIMIT ${ANALYSIS_MESSAGES}`, ...chosen).map(messageFrom),
      };
    },
  };
}
export type InboundViews = ReturnType<typeof inboundViews>;
