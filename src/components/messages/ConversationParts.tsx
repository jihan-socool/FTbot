import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import type { CrmList } from "../../../shared/crm";
import { INBOUND_LIMITS, type InboundConversationDetail } from "../../../shared/inbound-events";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useInbound } from "@/lib/inbound";
import { api } from "@/state/api";
import { useStoreDispatch } from "@/state/store-select";
import { crmProblem, FIELD } from "../crm/crm-labels";
import { KIND_LABEL, stepText, when } from "./message-labels";

export interface OpenConversation {
  detail: InboundConversationDetail | null;
  failed: boolean;
  /** Why the last thing asked for did not happen. */
  problem: string;
  busy: boolean;
  load(): void;
  act(what: string, body?: object): Promise<boolean>;
}

/** One conversation, read again whenever the Message Center changes. `watched`: it is on screen, so its messages count as seen. */
export function useConversation(id: string | null, watched: boolean): OpenConversation {
  const { revision } = useInbound();
  const [detail, setDetail] = useState<InboundConversationDetail | null>(null);
  const [failed, setFailed] = useState(false), [problem, setProblem] = useState(""), [busy, setBusy] = useState(false);
  const wanted = useRef(id);
  wanted.current = id;
  const load = useCallback(async () => {
    if (!id) return;
    try {
      const next = await api<InboundConversationDetail>(`/api/inbound/conversations/${id}`);
      if (wanted.current === id) { setDetail(next); setFailed(false); }
    } catch {
      if (wanted.current === id) setFailed(true);
    }
  }, [id]);
  useEffect(() => { void load(); }, [load, revision]);
  const act = useCallback(async (what: string, body: object = {}) => {
    setBusy(true);
    try {
      const next = await api<InboundConversationDetail>(`/api/inbound/conversations/${id}/${what}`, { method: "POST", body: JSON.stringify(body) });
      if (wanted.current === id) { setDetail(next); setProblem(""); }
      return true;
    } catch (error) {
      setProblem(crmProblem(error));
      return false;
    } finally {
      setBusy(false);
    }
  }, [id]);
  const unseen = watched && detail?.id === id && detail.unseen;
  useEffect(() => {
    if (!unseen) return;
    const see = () => { if (!document.hidden) void api(`/api/inbound/conversations/${id}/seen`, { method: "POST", body: "{}" }).catch(() => {}); };
    see();
    document.addEventListener("visibilitychange", see);
    return () => document.removeEventListener("visibilitychange", see);
  }, [unseen, id, detail?.messages]);
  return { detail: detail?.id === id ? detail : null, failed, problem, busy, load: () => void load(), act };
}

export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-1.5 text-[12px] font-medium leading-4 text-ink-tertiary">{title}</h3>
      {children}
    </section>
  );
}

const SMALL = "ui-button ui-button-sm";

/** Who has it and how it ends: a person's part of the workflow. */
export function ConversationActions({ open: { detail, busy, act } }: { open: OpenConversation }) {
  if (!detail) return null;
  const does = (what: string, label: string) => <button type="button" className={SMALL} disabled={busy} onClick={() => void act(what)}>{label}</button>;
  const settled = detail.state === "resolved" || detail.state === "archived";
  return (
    <>
      {detail.work === "failed" && does("retry", t("common.tryAgain"))}
      {detail.owner.kind === "person" ? does("give-back", t("messages.act.giveBack")) : does("take", t("messages.act.take"))}
      {settled ? does("reopen", t("messages.act.reopen")) : does("resolve", t("messages.act.resolve"))}
      {detail.state === "open" && does("archive", t("messages.act.archive"))}
    </>
  );
}

export function ConversationDraft({ detail }: { detail: InboundConversationDetail }) {
  if (!detail.draft) return null;
  return (
    <Part title={t(detail.draft.late ? "messages.draft.late" : "messages.draft")}>
      <p dir="auto" className={cn("whitespace-pre-wrap rounded-xl border border-hairline bg-panel px-3 py-2.5 text-[13px] leading-[18px] [overflow-wrap:anywhere]", detail.draft.late ? "text-ink-secondary" : "text-ink")}>{detail.draft.text}</p>
      <p className="mt-1 text-[12px] leading-4 text-ink-tertiary">{t(detail.kind === "comment" ? "messages.draft.public" : "messages.draft.private")}{detail.draft.late && ` · ${t("messages.draft.lateWhy")}`}</p>
    </Part>
  );
}

export function ConversationNotes({ open: { detail, busy, act } }: { open: OpenConversation }) {
  const [text, setText] = useState("");
  if (!detail) return null;
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() && await act("notes", { text: text.trim() })) setText("");
  };
  return (
    <Part title={t("messages.notes")}>
      {detail.notes.length > 0 && (
        <ul className="mb-2 flex flex-col gap-2 text-[13px] leading-[18px]">
          {detail.notes.map((note) => (
            <li key={note.id}>
              <span dir="auto" className="block whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{note.text}</span>
              <span className="block text-[12px] leading-4 text-ink-tertiary">{when(note.at)} · {note.by || t("crm.byYou")}</span>
            </li>
          ))}
        </ul>
      )}
      <form className="flex gap-2" onSubmit={(event) => void add(event)}>
        <input dir="auto" className={cn(FIELD, "min-w-0 flex-1")} value={text} maxLength={INBOUND_LIMITS.note} placeholder={t("messages.notes.add")} aria-label={t("messages.notes.add")} onChange={(event) => setText(event.target.value)} />
        <button type="submit" className="ui-button ui-button-lg shrink-0" disabled={busy || !text.trim()}>{t("messages.notes.save")}</button>
      </form>
    </Part>
  );
}

export function ConversationHistory({ detail }: { detail: InboundConversationDetail }) {
  if (!detail.steps.length) return null;
  return (
    <Part title={t("messages.history")}>
      <ol className="flex flex-col gap-1 text-[12px] leading-4" data-message-history>
        {detail.steps.map((step) => (
          <li key={step.id} className="flex gap-3">
            <span className="min-w-0 flex-1 text-ink-secondary">{stepText(step)}</span>
            <time className="shrink-0 tabular-nums text-ink-tertiary">{when(step.at)}</time>
          </li>
        ))}
      </ol>
    </Part>
  );
}

/** Which customer it belongs to, or the two ways to give it one. */
export function ConversationCustomer({ open: { detail, busy, act } }: { open: OpenConversation }) {
  const dispatch = useStoreDispatch();
  const [searching, setSearching] = useState(false), [query, setQuery] = useState("");
  const [found, setFound] = useState<CrmList["customers"] | null>(null);
  useEffect(() => {
    if (!searching) return;
    const timer = setTimeout(() => {
      api<CrmList>(`/api/crm/customers?${new URLSearchParams(query.trim() ? { q: query.trim() } : {})}`).then((list) => setFound(list.customers.slice(0, 6)), () => setFound(null));
    }, 200);
    return () => clearTimeout(timer);
  }, [searching, query]);
  if (!detail) return null;
  const { customer } = detail;
  return (
    <Part title={t("messages.customer")}>
      {customer ? (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-ink">{customer.name} <span className="text-ink-tertiary">#{customer.number}</span></span>
          <button type="button" className={SMALL} onClick={() => dispatch({ type: "showCrm", open: customer.id })}>{t("messages.customer.open")}</button>
          <button type="button" className={SMALL} disabled={busy} onClick={() => void act("unlink")}>{t("messages.customer.unlink")}</button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span className="text-ink-secondary">{t("messages.customer.none")}</span>
            <button type="button" className={SMALL} disabled={busy} onClick={() => void act("convert")}>{t("messages.customer.convert")}</button>
            <button type="button" className={SMALL} aria-expanded={searching} onClick={() => setSearching(!searching)}>{t("messages.customer.link")}</button>
          </div>
          {searching && (
            <div className="mt-2 max-w-sm">
              <input type="search" className={FIELD} value={query} placeholder={t("crm.search")} aria-label={t("crm.search")} onChange={(event) => setQuery(event.target.value)} />
              {found?.length === 0 && <p className="mt-2 text-[12px] text-ink-secondary">{t("crm.noMatch")}</p>}
              {found && found.length > 0 && (
                <ul className="mt-2 divide-y divide-hairline rounded-xl border border-hairline">
                  {found.map((one) => (
                    <li key={one.id}>
                      <button type="button" disabled={busy} className="flex w-full items-center gap-2 px-3 py-2 text-start text-[13px] text-ink hover:bg-ink/[0.06]" onClick={() => void act("link", { customerId: one.id }).then((done) => { if (done) setSearching(false); })}>
                        <span dir="auto" className="min-w-0 flex-1 truncate">{one.name}</span>
                        <span className="text-[12px] text-ink-tertiary">{[one.channel, `#${one.number}`].filter(Boolean).join(" · ")}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </Part>
  );
}

export function ConversationOriginals({ detail }: { detail: InboundConversationDetail }) {
  return (
    <Part title={t("messages.original")}>
      <ol className="flex flex-col gap-2">
        {detail.originals.map((one) => (
          <li key={one.key}>
            <blockquote dir="auto" className="whitespace-pre-wrap border-s-2 border-hairline ps-3 text-[13px] leading-[18px] text-ink [overflow-wrap:anywhere]">{one.text}</blockquote>
            <p className="mt-0.5 ps-3.5 text-[12px] leading-4 text-ink-tertiary">{[t(KIND_LABEL[one.kind]), when(one.sentAt)].join(" · ")}</p>
          </li>
        ))}
      </ol>
    </Part>
  );
}
