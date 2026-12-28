// The inbound listener: one outside account whose incoming messages wake the main bot (server/inbound/listener.ts).

/** Where the messages come from. "simulated" takes them from POST /api/inbound-listener/events and contacts nothing;
 * "relttk" reads a TikTok account through a ReLttk the owner runs on this computer. */
export const INBOUND_SOURCES = ["simulated", "relttk"] as const;
export type InboundSourceId = (typeof INBOUND_SOURCES)[number];

export const INBOUND_LIMITS = { id: 200, name: 120, text: 10_000, instructions: 20_000 } as const;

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
  | (InboundEventBase & { type: "comment"; videoId: string });

/** What became of one event: "self" was written by the account itself and is dropped. */
export type InboundReceipt = { outcome: "accepted" | "duplicate" | "self"; key: string };

export interface InboundListener {
  id: string;
  source: InboundSourceId;
  accountId: string;
  /** The name people know the account by. */
  accountName?: string;
  /** The main bot when the listener was saved. Work waits rather than going to any other bot. */
  botId: string;
  /** The owner's own words: the only instructions a run follows. */
  instructions: string;
  /** Which ReLttk session on this computer to read, and the one video whose comments count. */
  relttk?: { port: number; session: string; videoId?: string };
  state: "running" | "paused";
  createdAt: number;
  updatedAt: number;
}

/** What the source says about its connection to the account. */
export interface InboundConnection {
  state: "off" | "connecting" | "connected" | "login_required" | "retrying";
  detail?: string;
  /** The last time everything the source can read had been read. */
  lastSyncAt?: number;
  retryAt?: number;
  /** Stretches in which messages may have been missed and could not be read back, newest first. */
  gaps: InboundGap[];
}
export interface InboundGap { from: number; to: number; why: string }

/** Why events wait instead of starting a run. */
export type InboundHoldCode = "no-main-bot" | "main-bot-changed" | "bot-paused" | "engine" | "usage-cap" | "busy" | "queue";
export interface InboundHold { code: InboundHoldCode; text: string }

export interface InboundEventRow {
  key: string;
  type: InboundEvent["type"];
  eventId: string;
  from: string;
  text: string;
  sentAt: number;
  receivedAt: number;
  /** "waiting" until a run holds it; "dropped" when its listener was removed first. */
  state: "waiting" | "started" | "dropped";
  run?: { id: string; status: string; threadId?: string; startedAt?: number; finishedAt?: number; output?: string; error?: string };
}

/** GET /api/inbound-listener. */
export interface InboundSnapshot {
  listener: InboundListener | null;
  connection: InboundConnection;
  waiting: number;
  /** Set while something keeps waiting events from starting. */
  hold?: InboundHold;
  counts: { accepted: number; duplicates: number; self: number };
  /** Newest first. */
  events: InboundEventRow[];
}
