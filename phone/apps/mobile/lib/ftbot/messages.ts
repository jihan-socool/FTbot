import { t } from "@lingui/core/macro";
import { attachmentBlocks, type FtbotAttachment, splitAttachments } from "./attachments";
import type { MessageBlock, Run, ThreadMessage, ToolQuestionField } from "@rakazo/contracts";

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
  questionRequest?: { questions: FormQuestion[] };
} & Partial<Record<(typeof COMPUTER_ONLY)[number], unknown>>;

type FormQuestion = {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options?: Array<{ label: string }>;
  custom?: false;
};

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
  attachments?: Array<{ kind: string; path: string; name?: string; mime?: string; fromTool?: boolean }>;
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
  return questions ? questions.length > 0 : card.options.length > 0;
}

/** Several questions, or one taking several picks: answered in a form rather than with one tap. */
export function formQuestions(card: FtbotCard): readonly FormQuestion[] | undefined {
  const questions = card.questionRequest?.questions;
  return questions && (questions.length > 1 || questions[0]?.multiSelect) ? questions : undefined;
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

function answerPairs(body: string): Array<[string, string]> | undefined {
  if (body.startsWith(JSON_ANSWERS_HEADER)) {
    try {
      return JSON.parse(body.slice(JSON_ANSWERS_HEADER.length)) as Array<[string, string]>;
    } catch {
      return undefined;
    }
  }
  const pairs = [...body.matchAll(/^Q: (.*)\nA: (.*)$/gm)].map((match): [string, string] => [match[1]!, match[2]!]);
  return pairs.length ? pairs : undefined;
}

/** What a person picked, without the question-and-answer wrapping the bot receives; beside each question when there were several. */
function shownAnswer(answer: string, several = false): string {
  if (!answer.startsWith(`${ANSWER_PREAMBLE}\n\n`)) return answer;
  const body = answer.slice(ANSWER_PREAMBLE.length + 2);
  const pairs = answerPairs(body);
  if (!pairs) return body;
  return pairs.map(([question, picked]) => (several ? `${question}：${picked}` : picked)).join("\n");
}

function settledTitle(questions: readonly FormQuestion[]): string {
  const headers = questions.flatMap((question) => (question.header ? [question.header] : []));
  return headers.length === questions.length ? headers.join(" · ") : t`Several questions`;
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
  const form = card && cardOpen(card) ? formQuestions(card) : undefined;
  if (form) return [questionForm(form)];
  if (card) {
    const settled = !cardOpen(card);
    const questions = card.questionRequest?.questions ?? [];
    const several = questions.length > 1;
    const question = questions[0]?.question;
    const answer = card.answeredText ?? card.answered;
    return [
      {
        kind: "ask",
        text: several ? settledTitle(questions) : (question ?? card.title),
        ...(!several && card.subtitle && card.subtitle !== question ? { detail: card.subtitle } : {}),
        status: settled ? "answered" : "pending",
        ...(answer ? { answer: shownAnswer(answer, several) } : {}),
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

/** A form is a `tool_question`, which the app answers only while its run is running. */
export const cardRunStatus = (card: FtbotCard): "running" | "waiting_input" =>
  formQuestions(card) ? "running" : "waiting_input";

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


const FORM_TEXT_MAX = 2000;

function questionForm(questions: readonly FormQuestion[]): MessageBlock {
  const fields = questions.flatMap((question, index): ToolQuestionField[] => {
    const options = question.options ?? [];
    const picks: ToolQuestionField[] = question.multiSelect
      ? options.map((option, pick) => ({ name: `${index}.${pick}`, label: option.label, required: false, type: "boolean" }))
      : options.length
        ? [
            {
              name: `${index}`,
              label: t`Pick one`,
              required: false,
              type: "choice",
              options: options.map((option) => ({ value: option.label, label: option.label })),
            },
          ]
        : [];
    const own: ToolQuestionField[] =
      question.custom === false && options.length
        ? []
        : [{ name: `${index}.other`, label: options.length ? t`Something else` : t`Your answer`, required: false, type: "text", maxLength: FORM_TEXT_MAX }];
    const [first, ...rest] = [...picks, ...own];
    const heading = question.header ? `${question.header}: ${question.question}` : question.question;
    return first ? [{ ...first, heading }, ...rest] : [];
  });
  return { kind: "tool_question", question: { source: "", message: "", fields }, status: "pending", expiresAt: "", publicKey: "" };
}

function answerText(pairs: ReadonlyArray<readonly [string, string]>): string {
  if (pairs.some((pair) => pair.some((value) => /[\r\n]/.test(value))))
    return `${ANSWER_PREAMBLE}\n\n${JSON_ANSWERS_HEADER}${JSON.stringify(pairs)}`;
  return `${ANSWER_PREAMBLE}\n\n${pairs.map(([question, answer]) => `Q: ${question}\nA: ${answer}`).join("\n\n")}`;
}

function questionAnswer(questions: ReadonlyArray<{ question: string }>, answer: string): string {
  const question = questions[0]?.question;
  if (!question || !answer.trim()) return answer;
  return answerText([[question, answer.trim()]]);
}

/** A form card's answer as the computer's own question card sends it: each question beside what was picked. */
export function formAnswer(card: FtbotCard, values: Readonly<Record<string, unknown>>): string {
  const pairs = (formQuestions(card) ?? []).map((question, index): [string, string] => {
    const options = question.options ?? [];
    const own = values[`${index}.other`];
    const typed = typeof own === "string" ? own.trim() : "";
    const chosen = values[`${index}`];
    const picked = question.multiSelect
      ? [...options.filter((_, pick) => values[`${index}.${pick}`] === true).map((option) => option.label), ...(typed ? [typed] : [])]
      : typed
        ? [typed]
        : typeof chosen === "string" && options.some((option) => option.label === chosen)
          ? [chosen]
          : [];
    return [question.question, picked.join(", ")];
  });
  if (!pairs.length || pairs.some(([, answer]) => !answer)) throw new Error(t`Answer every question.`);
  return answerText(pairs);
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
    const message = questions && !formQuestions(card) ? questionAnswer(questions, answer) : answer;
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
