import { t } from "@lingui/core/macro";
import { attachmentBlocks, type FtbotAttachment, splitAttachments } from "./attachments";
import type { MessageBlock, Run, ThreadMessage } from "@rakazo/contracts";

export const OWNER_ID = "ftbot-owner";

/** The fields of the computer's `OptionCardData` (packages/phone-protocol) this app reads. */
export type FtbotCard = {
  title: string;
  subtitle: string;
  options: string[];
  answered?: string;
  answeredText?: string;
  dismissed?: boolean;
  expired?: boolean;
  stopped?: boolean;
  requestId?: string;
  tool?: string;
  autoApplied?: boolean;
  questionRequest?: { questions: Array<{ question: string; multiSelect?: boolean }> };
} & Partial<Record<(typeof COMPUTER_ONLY)[number], unknown>>;

/** Cards whose answer carries more than a choice (a reviewed skill, a routine, a server change): only the computer's
 * own screen decides them. */
const COMPUTER_ONLY = [
  "skillRequest",
  "routineRequest",
  "mcpRequest",
  "teamSetupRequest",
  "webhookRequest",
  "appTriggerRequest",
  "profileRequest",
  "modelRequest",
] as const;

/** The fields of the computer's `WireMessage` (packages/phone-protocol) this app reads. */
export type FtbotMessage = {
  id: string;
  role: "bot" | "user";
  kind: string;
  text?: string;
  at: number;
  /** The message this one follows; null for the first. Absent on rows stored before branches. */
  parentId?: string | null;
  card?: FtbotCard;
  helperIntro?: unknown;
  secret?: { label: string; provided?: boolean; savedAt?: number; dismissed?: boolean; superseded?: boolean; stopped?: boolean };
  from?: { botId: string; name: string; color: string };
  signIn?: { site?: string; done?: boolean; cancelled?: boolean; expired?: boolean; stopped?: boolean; savedLogin?: unknown };
  attachments?: Array<{ kind: string; path: string; name?: string; mime?: string }>;
};

const ANSWER_PREAMBLE = "The user answered your questions.";
const JSON_ANSWERS_HEADER = "Answers (JSON):\n";

export const cardRunId = (messageId: string) => `card-${messageId}`;
export const turnRunId = (threadId: string) => `turn-${threadId}`;

export function cardOpen(card: FtbotCard | undefined): card is FtbotCard {
  return Boolean(
    card && !card.answered && !card.dismissed && !card.expired && !card.stopped && !card.autoApplied,
  );
}

const computerOnly = (card: FtbotCard) => COMPUTER_ONLY.some((field) => card[field] !== undefined && card[field] !== null);

export function cardAnswerable(card: FtbotCard | undefined): boolean {
  if (!cardOpen(card) || computerOnly(card)) return false;
  const questions = card.questionRequest?.questions;
  if (!questions) return card.options.length > 0;
  return questions.length === 1 && !questions[0]!.multiSelect;
}

/** A bot's own chat or a channel of several bots. */
export type FtbotChat = { kind: "bot" | "group"; id: string };

export const speakerOf = (chat: FtbotChat, message: FtbotMessage): string | undefined =>
  message.from?.botId ?? (chat.kind === "bot" ? chat.id : undefined);

export const chatCardAnswerable = (chat: FtbotChat, card: FtbotCard | undefined): boolean =>
  card !== undefined && cardAnswerable(card) && (chat.kind === "bot" || Boolean(card.requestId));

const REFUSALS = new Set(["Deny", "Cancel"]);

/** Message order for Rakazo's numeric `seq`: the computer orders by time and names messages by id. */
export class MessageSeqs {
  private readonly seqs = new Map<string, number>();
  private readonly ids = new Map<number, string>();

  seqOf(message: FtbotMessage): number {
    const known = this.seqs.get(message.id);
    if (known !== undefined) return known;
    let seq = Math.max(0, Math.floor(message.at));
    while (this.ids.has(seq)) seq += 1;
    this.seqs.set(message.id, seq);
    this.ids.set(seq, message.id);
    return seq;
  }

  /** The newest known message at or before `seq`: a window around it continues what is loaded. */
  idUpTo(seq: number): string | undefined {
    let best: number | undefined;
    for (const known of this.ids.keys()) if (known <= seq && (best === undefined || known > best)) best = known;
    return best === undefined ? undefined : this.ids.get(best);
  }

  idOf(seq: number): string | undefined {
    return this.ids.get(seq);
  }
}

function handoffText(message: FtbotMessage): string | null {
  const { secret, signIn } = message;
  if (secret && !(secret.provided || secret.savedAt || secret.dismissed || secret.superseded || secret.stopped)) {
    const label = secret.label;
    return t`Wants a password or key: ${label}. Answer it on the computer.`;
  }
  if (signIn && !(signIn.done || signIn.cancelled || signIn.expired || signIn.stopped || signIn.savedLogin)) {
    const site = signIn.site ?? "";
    return t`Wants you to sign in to ${site}. Sign in on the computer.`;
  }
  return null;
}

/** What a person picked, without the question-and-answer wrapping the bot receives. */
function shownAnswer(answer: string): string {
  if (!answer.startsWith(`${ANSWER_PREAMBLE}\n\n`)) return answer;
  const body = answer.slice(ANSWER_PREAMBLE.length + 2);
  if (body.startsWith(JSON_ANSWERS_HEADER)) {
    try {
      const pairs = JSON.parse(body.slice(JSON_ANSWERS_HEADER.length)) as [string, string][];
      return pairs.map(([, picked]) => picked).join("\n");
    } catch {
      return body;
    }
  }
  const picked = [...body.matchAll(/^A: (.*)$/gm)].map((match) => match[1]);
  return picked.length ? picked.join("\n") : body;
}

export function messageBlocks(
  message: FtbotMessage,
  chat: FtbotChat = { kind: "bot", id: "" },
  threadId?: string,
): MessageBlock[] {
  const card = message.card;
  if (card && cardOpen(card) && !chatCardAnswerable(chat, card))
    return [
      {
        kind: "text",
        text: card.questionRequest
          ? t`Has questions for you. Answer them on the computer.`
          : t`Waiting for your decision on the computer.`,
      },
    ];
  if (card) {
    const settled = !cardOpen(card);
    const question = card.questionRequest?.questions[0]?.question;
    const answer = card.answeredText ?? card.answered;
    return [
      {
        kind: "ask",
        text: question ?? card.title,
        ...(card.subtitle && card.subtitle !== question ? { detail: card.subtitle } : {}),
        status: settled ? "answered" : "pending",
        ...(answer ? { answer: shownAnswer(answer) } : {}),
        ...(card.expired ? { expired: true as const } : {}),
        ...(card.options.length ? { actions: card.options.map((label) => ({ id: label, label })) } : {}),
      },
    ];
  }
  const handoff = handoffText(message);
  if (handoff) return [{ kind: "text", text: handoff }];
  if (message.kind === "digest" || message.kind === "compaction" || message.kind === "activity") return [];
  const { text, attachments } = splitAttachments(message.text ?? "");
  const shared = (message.attachments ?? []).flatMap((item): FtbotAttachment[] =>
    (item.kind === "image" || item.kind === "file") && item.path
      ? [{ kind: item.kind, path: item.path, name: item.name || item.path.split(/[\\/]/).at(-1) || item.path, ...(item.mime ? { mime: item.mime } : {}) }]
      : [],
  );
  return [
    ...(text ? [{ kind: "text" as const, text }] : []),
    ...attachmentBlocks([...attachments, ...shared], threadId, message.id),
  ];
}

export function threadMessage(
  threadId: string,
  chat: FtbotChat,
  message: FtbotMessage,
  seqs: MessageSeqs,
): ThreadMessage | null {
  if (message.helperIntro) return null;
  const blocks = messageBlocks(message, chat, threadId);
  const botId = speakerOf(chat, message);
  if (!blocks.length) return null;
  return {
    id: message.id,
    threadId,
    seq: seqs.seqOf(message),
    role: message.role === "user" ? "user" : "bot",
    blocks,
    ...(message.role === "user" ? { author: { id: OWNER_ID, name: "" } } : botId ? { botId } : {}),
    ...(chatCardAnswerable(chat, message.card) ? { runId: cardRunId(message.id) } : {}),
    createdAt: new Date(message.at).toISOString(),
  };
}

export function syntheticRun(
  id: string,
  botId: string,
  threadId: string,
  status: "running" | "waiting_input",
  at: number,
): Run {
  const createdAt = new Date(at).toISOString();
  return {
    id,
    userId: OWNER_ID,
    botId,
    threadId,
    taskId: threadId,
    status,
    trigger: "user",
    routineId: null,
    modelProvider: null,
    modelId: null,
    error: null,
    startedAt: createdAt,
    completedAt: null,
    createdAt,
  };
}

export type CardRequest = { method: "POST" | "PATCH"; path: string; json: unknown };


function questionAnswer(questions: ReadonlyArray<{ question: string }>, answer: string): string {
  const question = questions[0]?.question;
  if (!question || !answer.trim()) return answer;
  if (/[\r\n]/.test(question) || /[\r\n]/.test(answer))
    return `${ANSWER_PREAMBLE}\n\n${JSON_ANSWERS_HEADER}${JSON.stringify([[question, answer.trim()]])}`;
  return `${ANSWER_PREAMBLE}\n\nQ: ${question}\nA: ${answer.trim()}`;
}

export const answerSendId = (messageId: string): string =>
  `answer-${messageId.replace(/[^A-Za-z0-9_-]/g, "_")}`.padEnd(16, "_").slice(0, 80);

/** The requests that answer a card as the FTbot desktop app does: a live provider ask goes to its thread's respond
 * route; any other card gets the answer as a message, then is marked answered, so a failed send leaves it open. */
export function cardAnswerRequests(
  botId: string,
  threadId: string,
  messageId: string,
  card: FtbotCard,
  answer: string,
  dismiss: boolean,
): CardRequest[] {
  const enc = encodeURIComponent;
  const cardPath = `/api/bots/${enc(botId)}/cards/${enc(messageId)}`;
  if (dismiss) return [{ method: "PATCH", path: cardPath, json: { dismissed: true, threadId } }];
  if (card.requestId) {
    const questions = card.questionRequest?.questions;
    const message = questions ? questionAnswer(questions, answer) : answer;
    const response = card.tool
      ? { behavior: REFUSALS.has(answer) ? "deny" : "allow" }
      : { behavior: "answer", message };
    return [
      { method: "POST", path: `/api/threads/${enc(threadId)}/respond`, json: { requestId: card.requestId, ...response } },
    ];
  }
  return [
    { method: "POST", path: `/api/bots/${enc(botId)}/messages`, json: { text: answer, threadId, sendId: answerSendId(messageId) } },
    { method: "PATCH", path: cardPath, json: { answered: answer, dismissed: true, threadId } },
  ];
}
