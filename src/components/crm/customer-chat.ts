// The lines a customer's conversation is drawn from.
import type { CrmMessage, CrmMessagePage } from "../../../shared/crm";
import type { CrmReport, CrmReportKind } from "../../../shared/crm-reports";

/** What of the conversation has been read so far, oldest first. */
export interface ReadChat extends CrmMessagePage {
  /** Whether a stretch before the latest one was read too. */
  older: boolean;
}

const inOrder = (messages: CrmMessage[]) => messages.sort((a, b) => a.at - b.at);

/** Takes the latest stretch in again after a change, keeping what was read before it. A stretch that no longer meets what
 * was read replaces it, so no gap is drawn as if nothing were missing. */
export function withLatest(read: ReadChat | null, latest: CrmMessagePage): ReadChat {
  if (!read?.messages.length) return { ...latest, older: false };
  const fresh = new Map(latest.messages.map((message) => [message.id, message]));
  const known = new Set(read.messages.map((message) => message.id));
  if (latest.olderCursor && !latest.messages.some((message) => known.has(message.id))) return { ...latest, older: false };
  return {
    messages: inOrder([...read.messages.map((message) => fresh.get(message.id) ?? message), ...latest.messages.filter((message) => !known.has(message.id))]),
    olderCursor: read.older ? read.olderCursor : latest.olderCursor,
    older: read.older,
  };
}

export function withOlder(read: ReadChat, before: CrmMessagePage): ReadChat {
  const known = new Set(read.messages.map((message) => message.id));
  return { messages: inOrder([...before.messages.filter((message) => !known.has(message.id)), ...read.messages]), olderCursor: before.olderCursor, older: true };
}

export interface ChatLine {
  id: string;
  from: CrmMessage["from"];
  text: string;
  at: number;
  app: string;
  /** Who wrote or recorded it for us; empty on the customer's own lines. */
  writer: string;
  /** Set on the customer's words an inquiry or order quotes, when the message itself was never recorded. */
  quotedIn: CrmReportKind | null;
}

const plain = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** The messages read, with the customer's words that only an inquiry or order holds in their place among them. */
export function chatLines({ messages, olderCursor }: CrmMessagePage, reports: readonly CrmReport[]): ChatLine[] {
  const said = messages.filter((message) => message.from === "customer").map((message) => plain(message.text));
  const from = olderCursor ? messages[0]?.at ?? 0 : 0;
  const quotes = reports.filter((report) => report.said && report.at >= from && !said.some((text) => text.includes(plain(report.said))));
  return [
    ...messages.map((message): ChatLine => ({ ...message, writer: message.from === "us" ? message.by.name : "", quotedIn: null })),
    ...quotes.map((report): ChatLine => ({ id: report.id, from: "customer", text: report.said, at: report.at, app: report.app, writer: "", quotedIn: report.kind })),
  ].sort((a, b) => a.at - b.at);
}
