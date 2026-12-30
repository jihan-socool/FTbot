import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";

import { INBOUND_LIMITS, INBOUND_STATES, type InboundAccountView, type InboundConversation, type InboundConversationList, type InboundKind, type InboundOverview, type InboundState } from "../../../shared/inbound-events";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useInbound } from "@/lib/inbound";
import { api } from "@/state/api";
import { Choice } from "../Choice";
import { FIELD } from "../crm/crm-labels";
import { Select } from "../Select";
import { ConversationActions, ConversationCustomer, ConversationDraft, ConversationHistory, ConversationNotes, ConversationOriginals, Part, useConversation } from "./ConversationParts";
import { CONNECTION_LABEL, HOLD_LABEL, KIND_LABEL, ownerName, SENTIMENT_LABEL, standing, STATE_LABEL, TOPIC_LABEL, videoName, when } from "./message-labels";

const HEADING = "text-[17px] font-semibold tracking-[-0.01em] text-ink";
interface Filters { account: string; owner: string; kind: InboundKind | "all"; state: InboundState | ""; text: string }
const NO_FILTERS: Filters = { account: "", owner: "", kind: "all", state: "", text: "" };

export function AllMessages({ overview, reveal, onChannels }: { overview: InboundOverview; reveal: { id: string } | null; onChannels: () => void }) {
  const [filters, setFilters] = useState(NO_FILTERS);
  const filter = (change: Partial<Filters>) => setFilters((now) => ({ ...now, ...change }));
  useEffect(() => { if (reveal) setFilters(NO_FILTERS); }, [reveal]);
  const conversations = INBOUND_STATES.reduce((sum, state) => sum + overview.states[state], 0);
  if (!overview.accounts.length && !conversations) {
    return (
      <div className="py-16 text-center">
        <p className="text-[13px] text-ink-secondary">{t("messages.empty.noAccount")}</p>
        <button type="button" className="ui-button mt-4" onClick={onChannels}>{t("messages.tab.channels")}</button>
      </div>
    );
  }
  return (
    <>
      <Figures overview={overview} state={filters.state} onState={(state) => filter({ state: filters.state === state ? "" : state })} />
      {overview.accounts.length > 0 && <Accounts accounts={overview.accounts} chosen={filters.account} onChoose={(account) => filter({ account: filters.account === account ? "" : account })} />}
      <Records overview={overview} filters={filters} onFilter={filter} onClear={() => setFilters(NO_FILTERS)} reveal={reveal} />
    </>
  );
}

function Figures({ overview: { today, states, hold, waiting }, state, onState }: { overview: InboundOverview; state: InboundState | ""; onState: (state: InboundState) => void }) {
  return (
    <section aria-label={t("messages.today")}>
      <p className="text-[13px] text-ink-secondary">{t("messages.today")}</p>
      <p className="flex flex-wrap items-baseline gap-3">
        <span className="text-[32px] font-semibold leading-10 tracking-[-0.01em] tabular-nums text-ink" data-messages-today>{today.direct_message + today.comment}</span>
        <span className="text-[13px] tabular-nums text-ink-secondary">{t("messages.today.kinds", { dms: today.direct_message, comments: today.comment })}</span>
      </p>
      {hold && (
        <p role="status" className="mt-3 rounded-xl border border-hairline bg-panel px-3 py-2.5 text-[13px] leading-[18px] text-ink">
          {t("messages.waiting", { count: waiting })} {t(HOLD_LABEL[hold.code])}
          {["engine", "usage-cap", "queue"].includes(hold.code) && <span className="mt-0.5 block text-[12px] text-ink-secondary">{hold.text}</span>}
        </p>
      )}
      <h2 className="mt-4 text-[12px] font-medium text-ink-tertiary">{t("messages.conversations")}</h2>
      <div role="group" aria-label={t("messages.conversations")} className="-mx-2 mt-1 grid grid-cols-2 gap-x-2 gap-y-1 sm:grid-cols-4">
        {INBOUND_STATES.map((one) => (
          <button key={one} type="button" data-messages-state={one} aria-pressed={state === one} onClick={() => onState(one)} className={cn("rounded-lg px-2 py-1.5 text-start hover:bg-ink/[0.06]", state === one && "bg-raised")}>
            <span className="block text-[12px] text-ink-tertiary">{t(STATE_LABEL[one])}</span>
            <span className="block text-[17px] font-semibold tabular-nums text-ink">{states[one]}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function Accounts({ accounts, chosen, onChoose }: { accounts: InboundAccountView[]; chosen: string; onChoose: (id: string) => void }) {
  return (
    <section aria-label={t("messages.accounts")}>
      <h2 className={cn("mb-2", HEADING)}>{t("messages.accounts")}</h2>
      <ul className="divide-y divide-hairline rounded-xl border border-hairline">
        {accounts.map((account) => {
          const trouble = account.state === "running" && !["connected", "connecting"].includes(account.connection.state);
          return (
            <li key={account.id}>
              <button type="button" aria-pressed={chosen === account.id} onClick={() => onChoose(account.id)} className={cn("flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-start text-[13px] hover:bg-ink/[0.06]", chosen === account.id && "bg-raised")}>
                <span className="min-w-32 flex-1">
                  <span dir="auto" className="block truncate font-medium text-ink">{account.name}</span>
                  <span className={cn("block truncate text-[12px]", trouble ? "text-warning" : "text-ink-tertiary")}>{[account.app, t(account.state === "paused" ? "messages.paused" : CONNECTION_LABEL[account.connection.state])].join(" · ")}</span>
                </span>
                <span className="tabular-nums text-ink-secondary">{t("messages.today.kinds", { dms: account.today.direct_message, comments: account.today.comment })}</span>
                <span className="w-32 text-end text-[12px] text-ink-tertiary">{account.lastAt === null ? t("messages.never") : when(account.lastAt)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const joined = (first: InboundConversationList, more: InboundConversationList): InboundConversationList =>
  ({ ...more, conversations: [...first.conversations, ...more.conversations.filter((one) => !first.conversations.some((old) => old.id === one.id))] });

function Records({ overview, filters, onFilter, onClear, reveal }: { overview: InboundOverview; filters: Filters; onFilter: (change: Partial<Filters>) => void; onClear: () => void; reveal: { id: string } | null }) {
  const { revision } = useInbound();
  const [list, setList] = useState<InboundConversationList | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(reveal?.id ?? null);
  const [pinned, setPinned] = useState<InboundConversation | null>(null);
  useEffect(() => {
    if (!reveal) return;
    setOpen(reveal.id);
    // It may be older than the first page.
    api<InboundConversation>(`/api/inbound/conversations/${reveal.id}`).then(setPinned, () => setPinned(null));
  }, [reveal]);
  const { account, owner, kind, state, text } = filters;
  const read = useCallback((before?: string) => api<InboundConversationList>(`/api/inbound/conversations?${new URLSearchParams({
    ...(account ? { account } : {}), ...(owner ? { owner } : {}), ...(kind === "all" ? {} : { kind }), ...(state ? { state } : {}), ...(text.trim() ? { text: text.trim() } : {}), ...(before ? { before } : {}),
  })}`), [account, owner, kind, state, text]);
  const wanted = useRef(read);
  wanted.current = read;
  const loaded = useRef<{ read: typeof read; list: InboundConversationList | null }>({ read, list: null });
  if (loaded.current.read !== read) loaded.current = { read, list: null };
  const show = useCallback((next: InboundConversationList) => {
    loaded.current.list = next;
    setList(next);
  }, []);
  const load = useCallback(async () => {
    try {
      let next = await read();
      // A refresh keeps as many as were already on the page.
      while (wanted.current === read && next.nextCursor && next.conversations.length < (loaded.current.list?.conversations.length ?? 0)) next = joined(next, await read(next.nextCursor));
      if (wanted.current !== read) return;
      show(next);
      setFailed(false);
    } catch {
      if (wanted.current === read) setFailed(true);
    }
  }, [read, show]);
  useEffect(() => { const timer = setTimeout(() => void load(), text ? 200 : 0); return () => clearTimeout(timer); }, [load, text, revision]);
  const more = async () => {
    try {
      const next = await read(list!.nextCursor!);
      if (wanted.current === read) show(loaded.current.list ? joined(loaded.current.list, next) : next);
    } catch {
      setFailed(true);
    }
  };
  const filtered = Boolean(account || owner || kind !== "all" || state || text.trim());
  const rows = list && pinned && open === pinned.id && !filtered && !list.conversations.some((one) => one.id === pinned.id) ? [pinned, ...list.conversations] : list?.conversations;
  return (
    <section aria-label={t("messages.records")}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className={HEADING}>{t("messages.records")}</h2>
        <Choice label={t("messages.kind")} value={kind} onChange={(next) => onFilter({ kind: next })} options={[{ value: "all", label: t("messages.kind.all") }, { value: "direct_message", label: t(KIND_LABEL.direct_message) }, { value: "comment", label: t(KIND_LABEL.comment) }]} />
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        <input type="search" className={cn(FIELD, "min-w-40 flex-1")} value={text} maxLength={INBOUND_LIMITS.query} placeholder={t("messages.search")} aria-label={t("messages.search")} onChange={(event) => onFilter({ text: event.target.value })} />
        <Select size="sm" value={account} aria-label={t("messages.filter.account")} onChange={(event) => onFilter({ account: event.target.value })}>
          <option value="">{t("messages.filter.allAccounts")}</option>
          {overview.accounts.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
        </Select>
        <Select size="sm" value={owner} aria-label={t("messages.filter.owner")} onChange={(event) => onFilter({ owner: event.target.value })}>
          <option value="">{t("messages.filter.allOwners")}</option>
          <option value="main">{t("messages.owner.main")}</option>
          <option value="person">{t("messages.owner.person")}</option>
          {overview.owners.flatMap((one) => (one.kind === "bot" ? [<option key={one.id} value={one.id}>{ownerName(one)}</option>] : []))}
        </Select>
        {filtered && <button type="button" className="ui-button" onClick={onClear}>{t("messages.filter.clear")}</button>}
      </div>
      {failed && (
        <p role="alert" className="mb-2 flex items-center gap-3 text-[13px] text-danger">
          {t("messages.loadFailed")}
          <button type="button" className="ui-button ui-button-sm" onClick={() => void load()}>{t("common.tryAgain")}</button>
        </p>
      )}
      {rows?.length === 0 && <p className="py-8 text-center text-[13px] text-ink-secondary">{t(filtered ? "messages.empty.filtered" : "messages.empty.none")}</p>}
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-hairline rounded-xl border border-hairline" data-messages-records={list!.total}>
          {rows.map((one) => <Record key={one.id} conversation={one} open={open === one.id} revealed={reveal?.id === one.id ? reveal : null} onOpen={(next) => setOpen(next ? one.id : null)} />)}
        </ul>
      )}
      {list?.nextCursor && <button type="button" className="ui-button mt-3" onClick={() => void more()}>{t("business.more")}</button>}
    </section>
  );
}

function Record({ conversation: one, open, revealed, onOpen }: { conversation: InboundConversation; open: boolean; revealed: { id: string } | null; onOpen: (open: boolean) => void }) {
  const row = useRef<HTMLLIElement>(null), panel = `message-${one.id}`;
  useEffect(() => { if (revealed) row.current?.scrollIntoView({ block: "start" }); }, [revealed]);
  return (
    <li ref={row} data-message-record={one.id} className="scroll-mt-4">
      <button type="button" aria-expanded={open} aria-controls={panel} onClick={() => onOpen(!open)} className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-ink/[0.06]">
        <span className={cn("size-2 shrink-0 rounded-full", one.unseen && "bg-danger")}>{one.unseen && <span className="sr-only">{t("messages.unseen")}</span>}</span>
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate text-[13px] text-ink"><span className="font-medium">{one.sender.name}</span> · {one.latest.text}</span>
          <span className="block truncate text-[12px] text-ink-tertiary">{[t(KIND_LABEL[one.kind]), one.account.name, one.video && videoName(one.video), when(one.latest.at)].filter(Boolean).join(" · ")}</span>
        </span>
        <span className="ui-chip shrink-0">{standing(one)}</span>
        <ChevronRight size={12} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform duration-[120ms] motion-reduce:transition-none", open ? "rotate-90" : "rtl:-scale-x-100")} />
      </button>
      <div id={panel} hidden={!open} className="px-4 pb-4 ps-9">{open && <RecordDetail id={one.id} />}</div>
    </li>
  );
}

function RecordDetail({ id }: { id: string }) {
  const open = useConversation(id, true), { detail, failed, problem, load } = open;
  if (!detail) {
    return failed ? (
      <p role="alert" className="flex items-center gap-3 text-[13px] text-danger">{t("messages.loadFailed")}<button type="button" className="ui-button ui-button-sm" onClick={load}>{t("common.tryAgain")}</button></p>
    ) : <p role="status" className="text-[13px] text-ink-secondary">{t("messages.loading")}</p>;
  }
  const sorted = [detail.topic && t(TOPIC_LABEL[detail.topic]), detail.sentiment && t(SENTIMENT_LABEL[detail.sentiment]), t("messages.owner", { name: ownerName(detail.owner) })].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-4" data-message-detail={id}>
      <ConversationOriginals detail={detail} />
      <Part title={t("messages.decision")}>
        {detail.work === "failed" ? <p role="alert" className="text-[13px] leading-[18px] text-danger">{t("messages.failed")}{detail.error && <span dir="auto" className="block text-[12px] text-ink-secondary">{detail.error}</span>}</p>
          : <p dir="auto" className={cn("text-[13px] leading-[18px]", detail.summary ? "text-ink" : "text-ink-secondary")}>{detail.summary || t(detail.owner.kind === "person" ? "messages.decision.person" : "messages.decision.pending")}</p>}
        <p className="mt-0.5 text-[12px] leading-4 text-ink-tertiary">{sorted}</p>
      </Part>
      <ConversationDraft detail={detail} />
      <div className="flex flex-wrap gap-2"><ConversationActions open={open} /></div>
      {problem && <p role="alert" className="text-[12px] text-danger">{problem}</p>}
      <ConversationCustomer open={open} />
      <ConversationNotes open={open} />
      <ConversationHistory detail={detail} />
    </div>
  );
}
