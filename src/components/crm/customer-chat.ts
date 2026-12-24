import type { CrmMessage, CrmMessagePage } from "../../../shared/crm";
import type { CrmReport, CrmReportKind } from "../../../shared/crm-reports";

export interface ReadChat extends CrmMessagePage {
  older: boolean;
}

const unread = ({ total, messages }: CrmMessagePage) => total - messages.length;
const inOrder = (messages: CrmMessage[]) => messages.sort((a, b) => a.at - b.at);

export function withLatest(read: ReadChat | null, latest: CrmMessagePage): ReadChat {
  const startOver: ReadChat = { ...latest, older: false };
  if (!read?.messages.length) return startOver;
  const fresh = new Map(latest.messages.map((message) => [message.id, message]));
  const known = new Set(read.messages.map((message) => message.id));
  if (latest.olderCursor && !latest.messages.some((message) => known.has(message.id))) return startOver;
  const merged: ReadChat = {
    messages: inOrder([...read.messages.map((message) => fresh.get(message.id) ?? message), ...latest.messages.filter((message) => !known.has(message.id))]),
    total: latest.total,
    olderCursor: read.older ? read.olderCursor : latest.olderCursor,
    older: read.older,
  };
  const historyArrived = read.older && unread(merged) !== unread(read);
  return historyArrived ? startOver : merged;
}

export function withOlder(read: ReadChat, before: CrmMessagePage): ReadChat {
  const known = new Set(read.messages.map((message) => message.id));
  return { messages: inOrder([...before.messages.filter((message) => !known.has(message.id)), ...read.messages]), total: before.total, olderCursor: before.olderCursor, older: true };
}

export interface ChatLine {
  id: string;
  from: CrmMessage["from"];
  text: string;
  at: number;
  app: string;
  writer: string;
  quotedIn: CrmReportKind | null;
}

const SAME_MESSAGE_MS = 86_400_000;
const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

export function chatLines({ messages, olderCursor }: Pick<CrmMessagePage, "messages" | "olderCursor">, reports: readonly CrmReport[]): ChatLine[] {
  const recorded = (report: CrmReport) => messages.some((message) => message.from === "customer" && plain(message.app) === plain(report.app)
    && Math.abs(message.at - report.at) < SAME_MESSAGE_MS && plain(message.text).includes(plain(report.said)));
  const from = olderCursor ? messages[0]?.at ?? 0 : 0;
  const quotes = reports.filter((report) => report.said && report.at >= from && !recorded(report));
  return [
    ...messages.map((message): ChatLine => ({ ...message, writer: message.from === "us" ? message.by.name : "", quotedIn: null })),
    ...quotes.map((report): ChatLine => ({ id: report.id, from: "customer", text: report.said, at: report.at, app: report.app, writer: "", quotedIn: report.kind })),
  ].sort((a, b) => a.at - b.at);
}
