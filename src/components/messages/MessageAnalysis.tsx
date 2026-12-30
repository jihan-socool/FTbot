import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";

import type { InboundAccountView, InboundAnalysis, InboundBar, InboundKind, InboundMessage, InboundSentiment, InboundState, InboundTopic } from "../../../shared/inbound-events";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { startOfDay, useInbound } from "@/lib/inbound";
import { api } from "@/state/api";
import { Choice } from "../Choice";
import { Select } from "../Select";
import { SENTIMENT_LABEL, STATE_LABEL, TOPIC_LABEL, UNSORTED_LABEL, videoName, when } from "./message-labels";

type By = "topic" | "sentiment" | "state" | "video";
type Pick = { by: By; value: string };

function barLabel(by: By, bar: InboundBar): string {
  if (bar.value in UNSORTED_LABEL) return t(UNSORTED_LABEL[bar.value as keyof typeof UNSORTED_LABEL]);
  switch (by) {
    case "topic": return t(TOPIC_LABEL[bar.value as InboundTopic]);
    case "sentiment": return t(SENTIMENT_LABEL[bar.value as InboundSentiment]);
    case "state": return t(STATE_LABEL[bar.value as InboundState]);
    case "video": return videoName({ id: bar.value, title: bar.label ?? "" });
  }
}

/** What the private messages, or the comments, are about, counted from their records; a bar shows the messages behind it. */
export function MessageAnalysis({ kind, accounts, onOpen }: { kind: InboundKind; accounts: InboundAccountView[]; onOpen: (conversation: string) => void }) {
  const { revision } = useInbound();
  const [days, setDays] = useState<"1" | "7">("1"), [account, setAccount] = useState("");
  const [pick, setPick] = useState<Pick | null>(null);
  const [analysis, setAnalysis] = useState<InboundAnalysis | null>(null), [failed, setFailed] = useState(false);
  const read = useCallback(() => api<InboundAnalysis>(`/api/inbound/analysis?${new URLSearchParams({
    kind, since: String(startOfDay(Number(days) - 1)), ...(account ? { account } : {}), ...pick,
  })}`), [kind, days, account, pick]);
  const wanted = useRef(read);
  wanted.current = read;
  const load = useCallback(async () => {
    try {
      const next = await read();
      if (wanted.current !== read) return;
      setAnalysis(next);
      setFailed(false);
    } catch {
      if (wanted.current === read) setFailed(true);
    }
  }, [read]);
  useEffect(() => { void load(); }, [load, revision]);
  const bars = (by: By, title: string, rows: InboundBar[]) => <Bars key={by} title={title} by={by} rows={rows} total={analysis!.total} pick={pick} onPick={setPick} />;
  const originals = useRef<HTMLElement>(null);
  useEffect(() => { if (pick) originals.current?.scrollIntoView({ block: "nearest" }); }, [pick]);
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[13px] text-ink-secondary">{t(kind === "comment" ? "messages.analysis.comments" : "messages.analysis.dms")}</p>
          <p className="text-[32px] font-semibold leading-10 tracking-[-0.01em] tabular-nums text-ink" data-analysis-total>{analysis?.total ?? "–"}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select size="sm" value={account} aria-label={t("messages.filter.account")} onChange={(event) => setAccount(event.target.value)}>
            <option value="">{t("messages.filter.allAccounts")}</option>
            {accounts.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
          </Select>
          <Choice label={t("business.period")} value={days} onChange={setDays} options={[{ value: "1", label: t("messages.period.today") }, { value: "7", label: t("business.period.week") }]} />
        </div>
      </div>
      {failed && (
        <p role="alert" className="flex items-center gap-3 text-[13px] text-danger">
          {t("messages.loadFailed")}
          <button type="button" className="ui-button ui-button-sm" onClick={() => void load()}>{t("common.tryAgain")}</button>
        </p>
      )}
      {analysis?.total === 0 && <p className="py-8 text-center text-[13px] text-ink-secondary">{t("messages.empty.none")}</p>}
      {analysis && analysis.total > 0 && (
        <>
          <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
            {kind === "comment" ? [bars("topic", t("messages.group.commentTopic"), analysis.topics), bars("sentiment", t("messages.group.sentiment"), analysis.sentiments), bars("video", t("messages.group.video"), analysis.videos)]
              : [bars("topic", t("messages.group.intent"), analysis.topics), bars("state", t("messages.group.state"), analysis.states)]}
          </div>
          <section ref={originals} aria-label={t("messages.originals")}>
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">{pick ? `${barLabel(pick.by, { ...pick, count: 0, label: analysis.videos.find((one) => one.value === pick.value)?.label })} · ${analysis.matching}` : t("messages.originals")}</h2>
              {pick && <button type="button" className="ui-button ui-button-sm" onClick={() => setPick(null)}>{t("messages.filter.clear")}</button>}
            </div>
            <ul className="divide-y divide-hairline rounded-xl border border-hairline" data-analysis-originals={analysis.matching}>
              {analysis.messages.map((message) => <Original key={message.key} message={message} onOpen={onOpen} />)}
            </ul>
            {analysis.matching > analysis.messages.length && <p className="mt-2 text-[12px] text-ink-tertiary">{t("messages.originals.newest", { count: analysis.messages.length })}</p>}
          </section>
        </>
      )}
    </>
  );
}

function Bars({ title, by, rows, total, pick, onPick }: { title: string; by: By; rows: InboundBar[]; total: number; pick: Pick | null; onPick: (pick: Pick | null) => void }) {
  return (
    <section aria-label={title}>
      <h2 className="mb-1 text-[13px] font-medium text-ink">{title}</h2>
      <ul className="-mx-2">
        {rows.map((bar) => {
          const on = pick?.by === by && pick.value === bar.value;
          return (
            <li key={bar.value}>
              <button type="button" data-analysis-bar={`${by}:${bar.value}`} aria-pressed={on} onClick={() => onPick(on ? null : { by, value: bar.value })} className={cn("block w-full rounded-lg px-2 py-1.5 text-start text-[13px] hover:bg-ink/[0.06]", on && "bg-raised")}>
                <span className="flex items-baseline gap-3">
                  <span dir="auto" className="min-w-0 flex-1 truncate text-ink">{barLabel(by, bar)}</span>
                  <span className="tabular-nums text-ink-secondary">{bar.count}</span>
                </span>
                <span aria-hidden="true" className="mt-1 block h-1.5 rounded-full bg-ink/[0.06]"><span className={cn("block h-full rounded-full", bar.value in UNSORTED_LABEL ? "bg-ink/25" : "bg-ink/70")} style={{ width: `${(bar.count / total) * 100}%` }} /></span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Original({ message, onOpen }: { message: InboundMessage; onOpen: (conversation: string) => void }) {
  return (
    <li>
      <button type="button" onClick={() => onOpen(message.conversationId)} className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-ink/[0.06]">
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block text-[13px] leading-[18px] text-ink [overflow-wrap:anywhere]">{message.text}</span>
          <span className="block truncate text-[12px] text-ink-tertiary">{[message.senderName, message.accountName, message.video && videoName(message.video), when(message.sentAt)].filter(Boolean).join(" · ")}</span>
        </span>
        <span className="ui-chip shrink-0">{message.analysis === "done" && message.topic ? t(TOPIC_LABEL[message.topic]) : t(UNSORTED_LABEL[message.analysis === "done" ? "none" : message.analysis])}</span>
        <ChevronRight size={12} aria-hidden="true" className="shrink-0 text-ink-tertiary rtl:-scale-x-100" />
      </button>
    </li>
  );
}
