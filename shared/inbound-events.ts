// The Message Center: what outside accounts receive, and what became of it (server/inbound).

/** Where the messages come from. "simulated" exists only on test servers and contacts nothing; "relttk" reads a TikTok
 * account through ReLttk on this computer. */
export const INBOUND_SOURCES = ["simulated", "relttk"] as const;
export type InboundSourceId = (typeof INBOUND_SOURCES)[number];

export const INBOUND_KINDS = ["direct_message", "comment"] as const;
export type InboundKind = (typeof INBOUND_KINDS)[number];

export const INBOUND_LIMITS = { id: 200, name: 120, text: 10_000, videos: 10, summary: 500, draft: 4_000, note: 2_000, query: 200, page: 50 } as const;

/** What a message is about, as the main bot sorted it. */
export const INBOUND_TOPICS = ["quote", "sample", "customization", "shipping", "after-sales", "quality", "praise", "spam", "other"] as const;
export type InboundTopic = (typeof INBOUND_TOPICS)[number];
export const INBOUND_SENTIMENTS = ["positive", "neutral", "negative"] as const;
export type InboundSentiment = (typeof INBOUND_SENTIMENTS)[number];

interface InboundEventBase {
  source: InboundSourceId;
  /** The account that received it. Every id is a string: TikTok's exceed what a JavaScript number holds exactly. */
  accountId: string;
  eventId: string;
  senderId: string;
  senderName?: string;
  text: string;
  /** When it was sent, in ms. */
  at: number;
}
export type InboundEvent =
  | (InboundEventBase & { type: "direct_message"; conversationId: string })
  | (InboundEventBase & { type: "comment"; videoId: string; /** What the source calls a video nobody chose by hand. */ videoTitle?: string });

/** What became of one event: "self" was written by the account itself, "off" is of a kind this account does not collect.
 * Neither is kept. */
export type InboundReceipt = { outcome: "accepted" | "duplicate" | "self" | "off"; key: string };

export interface InboundVideo { id: string; title: string }

/** How ReLttk is reached: FTbot runs it with a login of its own or the one in a bot's browser (`browser` is that bot's id),
 * or the owner runs one and gave its port and session. */
export type RelttkAccess = { managed: true; username: string; browser?: string } | { managed?: undefined; port: number; session: string };
/** A bots' browser that is signed in to TikTok: the bot it is asked for by, and the names of all that use it. */
export interface TikTokBrowser { bot: string; names: string[] }

export interface InboundAccount {
  id: string;
  source: InboundSourceId;
  accountId: string;
  /** What people call it. */
  name: string;
  collect: Record<InboundKind, boolean>;
  /** The videos whose comments count. */
  videos: InboundVideo[];
  /** Comments on every video the account has, and on each it posts later, count instead. Only for an account FTbot signed in to. */
  allVideos?: boolean;
  relttk?: RelttkAccess;
  state: "running" | "paused";
  createdAt: number;
  updatedAt: number;
}

/** What the source says about its connection to the account. */
export interface InboundConnection {
  state: "off" | "connecting" | "connected" | "login_required" | "retrying";
  detail?: string;
  /** How many videos an account with `allVideos` was last seen to have. */
  videos?: number;
  /** The last time everything the source can read had been read. */
  lastSyncAt?: number;
  retryAt?: number;
  /** Stretches in which messages may have been missed and could not be read back, newest first. */
  gaps: InboundGap[];
}
export interface InboundGap { from: number; to: number; why: string }

/** One way TikTok offers to check that it is really the account's owner; `to` is the masked number or address. */
export interface TikTokLoginMethod { kind: "sms" | "email" | "password"; to: string; limited: boolean }
/** "download": what ReLttk runs on could not be fetched. "unsupported": nothing of it runs on this computer. "no-code":
 * TikTok gave no code to scan. "refused": TikTok did not complete the sign-in. "verification": the extra check failed.
 * "other-account": another account than the one to sign in to again was used; `username` is that one. "no-account":
 * signed in, but TikTok did not say to which account. "signed-out": the bot's browser has no TikTok login, or one TikTok
 * ended. "browser": the bot's browser could not be read. "stopped": ReLttk ended. */
export const TIKTOK_LOGIN_FAILURES = ["download", "unsupported", "no-code", "refused", "verification", "other-account", "no-account", "signed-out", "browser", "stopped", "unexpected"] as const;
export type TikTokLoginFailure = (typeof TIKTOK_LOGIN_FAILURES)[number];

/** Where a sign-in by TikTok's code, or with a bot's browser, stands (/api/inbound/tiktok-login). `qr` is what the code to scan holds. A "connected"
 * one names the account it belongs to, which was here before when `known`. */
export type TikTokLoginStep =
  | { state: "preparing"; fetching: boolean }
  | { state: "scan"; qr: string }
  | { state: "confirm" }
  | { state: "verify"; ask: "method"; methods: TikTokLoginMethod[] }
  | { state: "verify"; ask: "code"; to: string }
  | { state: "verify"; ask: "password" }
  | { state: "checking" }
  | { state: "connected"; account: string; name: string; username: string; known: boolean }
  | { state: "expired" }
  | { state: "failed"; why: TikTokLoginFailure; username?: string };
export type TikTokLogin = { id: string } & TikTokLoginStep;
/** What a "verify" step is answered with: the place of a method in its list, a code or its being sent again, a password. */
export type TikTokLoginAnswer = { method: number } | { code: string } | { resend: true } | { password: string };

/** Why messages wait instead of waking the main bot. */
export type InboundHoldCode = "no-main-bot" | "bot-paused" | "engine" | "usage-cap" | "busy" | "queue";
export interface InboundHold { code: InboundHoldCode; text: string }

/** Where a conversation stands: with the bots, with a person, dealt with, or set aside as needing nothing. */
export const INBOUND_STATES = ["open", "following", "resolved", "archived"] as const;
export type InboundState = (typeof INBOUND_STATES)[number];

/** What is being done about its latest messages: "waiting" for the main bot, "working", "teammate" while another bot has
 * it, "draft" once one waits for review, "failed", "person" while they wait for whoever took it over, "idle" otherwise. */
export type InboundWork = "waiting" | "working" | "teammate" | "draft" | "failed" | "person" | "idle";

export type InboundOwner = { kind: "main" } | { kind: "bot"; id: string; name: string } | { kind: "person"; name: string };

export interface InboundConversation {
  id: string;
  account: { id: string; name: string; accountId: string; source: InboundSourceId };
  kind: InboundKind;
  sender: { id: string; name: string };
  video: InboundVideo | null;
  state: InboundState;
  work: InboundWork;
  owner: InboundOwner;
  summary: string;
  topic: InboundTopic | null;
  sentiment: InboundSentiment | null;
  latest: { text: string; at: number };
  messages: number;
  unseen: boolean;
  customer: { id: string; number: number; name: string } | null;
}

export type InboundAnalysisState = "done" | "pending" | "failed" | "none";

export interface InboundMessage {
  key: string;
  conversationId: string;
  kind: InboundKind;
  accountName: string;
  senderName: string;
  video: InboundVideo | null;
  text: string;
  sentAt: number;
  receivedAt: number;
  /** "none": a person dealt with it, so no bot sorted it. */
  analysis: InboundAnalysisState;
  topic: InboundTopic | null;
  sentiment: InboundSentiment | null;
  state: InboundState;
}

/** One line of what happened to a conversation, oldest first. `run` and `assignment` are the records behind it. */
export interface InboundStep {
  id: string;
  at: number;
  kind: "woken" | "assigned" | "returned" | "decided" | "late" | "failed" | "took" | "gave-back" | "resolved" | "reopened" | "archived" | "linked" | "converted" | "unlinked";
  /** The person, or the bot, by name; empty for the owner of this computer. */
  by: string;
  run?: string;
  assignment?: string;
  detail?: string;
}

export interface InboundNote { id: string; text: string; by: string; at: number }

export interface InboundConversationDetail extends InboundConversation {
  originals: InboundMessage[];
  /** What the main bot last wrote for a person to review; `late` when they had taken over before it came. */
  draft: { text: string; at: number; late: boolean } | null;
  /** What stopped its last run; empty when the main bot ended without a decision. */
  error: string;
  steps: InboundStep[];
  notes: InboundNote[];
}

export interface InboundAccountView extends InboundAccount {
  /** The app, as people know it. */
  app: string;
  /** The bot whose browser this account's login comes from; empty once that bot is gone. */
  browserBot?: string;
  connection: InboundConnection;
  today: Record<InboundKind, number>;
  lastAt: number | null;
}

/** GET /api/inbound. `since` is the start of the reader's day. */
export interface InboundOverview {
  accounts: InboundAccountView[];
  today: Record<InboundKind, number>;
  states: Record<InboundState, number>;
  /** Conversations with a message nobody opened, and the one with the latest. */
  unseen: { count: number; latest: string | null };
  waiting: number;
  hold: InboundHold | null;
  /** Everyone who has a conversation now, for the owner filter. */
  owners: InboundOwner[];
}

/** GET /api/inbound/conversations. */
export interface InboundConversationList { conversations: InboundConversation[]; total: number; nextCursor: string | null }

export interface InboundBar { value: string; label?: string; count: number }
/** GET /api/inbound/analysis: the messages of one kind received since a time, counted from their records. */
export interface InboundAnalysis {
  total: number;
  topics: InboundBar[];
  states: InboundBar[];
  sentiments: InboundBar[];
  videos: InboundBar[];
  messages: InboundMessage[];
  /** How many match what is chosen; `messages` holds the newest of them. */
  matching: number;
}

/** What the main bot records about the messages it was woken for (message_decision). */
export interface InboundDecision {
  action: "review" | "archive";
  summary: string;
  topic: InboundTopic;
  sentiment: InboundSentiment;
  draft?: string;
}
