import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";

import { crmCurrencyDigits } from "../../../shared/crm";
import { CRM_REPORT_KINDS, type CrmBusiness, type CrmMoney, type CrmPeriod, type CrmPeriodFigures, type CrmReport, type CrmReportKind, type CrmReportList, type CrmReportStage } from "../../../shared/crm-reports";
import { cn } from "@/lib/cn";
import { intlLocale, t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { api } from "@/state/api";
import { openThread } from "@/state/store";
import { useStoreRef } from "@/state/store-ref";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { useShowThreads } from "@/lib/thread-preferences";
import { BotAvatar } from "../Avatar";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageActions, ToolPageHeader } from "../ToolPageShell";
import { useCrmChanges } from "./crm-changes";

const PERIOD_LABEL: Record<CrmPeriod, LocaleKey> = { month: "business.period.month", week: "business.period.week", quarter: "business.period.quarter" };
const KIND_LABEL: Record<CrmReportKind, LocaleKey> = { inquiry: "business.kind.inquiry", order: "business.kind.order", spend: "business.kind.spend" };
const STAGE_LABEL: Record<CrmReportStage, LocaleKey> = {
  open: "business.stage.open", quoted: "business.stage.quoted", ordered: "business.stage.ordered", lost: "business.stage.lost",
  confirmed: "business.stage.confirmed", cancelled: "business.stage.cancelled", spent: "business.kind.spend",
};

export function businessMoney(minor: number, currency: string): string {
  const digits = crmCurrencyDigits(currency);
  return new Intl.NumberFormat(intlLocale(), { style: "currency", currency, minimumFractionDigits: minor % 10 ** digits ? digits : 0 }).format(minor / 10 ** digits);
}

/** Null when there is nothing to compare with. */
export function businessChange(now: number | null, before: number | null): number | null {
  return now === null || !before ? null : (now - before) / before;
}

/** Spend for each inquiry, or null when spend is in more than one currency and no single figure would be true. */
export function costPerInquiry(figures: Pick<CrmPeriodFigures, "inquiries" | "money">): { amount: number; currency: string } | null {
  const spent = figures.money.filter((one) => one.spend);
  return figures.inquiries && spent.length === 1 ? { amount: Math.round(spent[0]!.spend! / figures.inquiries), currency: spent[0]!.currency } : null;
}

const when = (at: number) => new Date(at).toLocaleString(intlLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** What the person's bots brought in: the figures of a period, and every inquiry, order and spend as its bot submitted it. */
export function BusinessPage() {
  const allBots = useStoreSelector((state) => state.bots);
  const dispatch = useStoreDispatch();
  const back = useRef<HTMLButtonElement>(null);
  const [business, setBusiness] = useState<CrmBusiness | null>(null);
  const [failed, setFailed] = useState(false);
  const [period, setPeriod] = useState<CrmPeriod>("month");
  const [currency, setCurrency] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setBusiness(await api<CrmBusiness>("/api/crm/business"));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useCrmChanges(load);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);

  const figures = business?.periods.find((one) => one.period === period);
  const money = figures?.money.find((one) => one.currency === currency) ?? figures?.money[0];
  return (
    <ToolPage label={t("business.title")}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })} backRef={back}>
        <h1 className={TOOL_PAGE_TITLE}>{t("business.title")}</h1>
        <ToolPageActions>
          {(figures?.money.length ?? 0) > 1 && (
            <Choice label={t("business.currency")} value={money!.currency} onChange={setCurrency} options={figures!.money.map((one) => ({ value: one.currency, label: one.currency }))} />
          )}
          <Choice label={t("business.period")} value={period} onChange={setPeriod} options={(["month", "week", "quarter"] as const).map((value) => ({ value, label: t(PERIOD_LABEL[value]) }))} />
          <button type="button" className="ui-button" onClick={() => dispatch({ type: "showCrm" })}>{t("crm.title")}</button>
        </ToolPageActions>
      </ToolPageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto" data-business={business ? "ready" : failed ? "failed" : "loading"}>
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 p-4 sm:p-6">
          {failed && (
            <p role="alert" className="flex items-center gap-3 text-[13px] text-danger">
              {t("business.loadFailed")}
              <button type="button" className="ui-button ui-button-sm" onClick={() => void load()}>{t("common.tryAgain")}</button>
            </p>
          )}
          {business && figures && (business.updatedAt === null ? (
            <p className="py-16 text-center text-[13px] text-ink-secondary">{t("business.empty")}</p>
          ) : (
            <>
              <Figures figures={figures} money={money} />
              {figures.bots.length > 0 && (
                <section aria-label={t("business.bots")}>
                  <h2 className="mb-2 text-[17px] font-semibold tracking-[-0.01em] text-ink">{t("business.bots")}</h2>
                  <ul className="divide-y divide-hairline rounded-xl border border-hairline">
                    {figures.bots.map((one) => {
                      const bot = allBots.find((candidate) => candidate.id === one.id);
                      return (
                        <li key={one.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                          {bot ? <BotAvatar bot={bot} state="idle" size={24} animated={false} /> : <span className="size-6 shrink-0" />}
                          <span className="min-w-0 flex-1 truncate font-medium text-ink">{bot?.name ?? one.name}</span>
                          <span className="tabular-nums text-ink-secondary">{([["inquiry", one.inquiries], ["order", one.orders], ["spend", one.spends]] as const).filter(([, count]) => count > 0).map(([kind, count]) => `${t(KIND_LABEL[kind])} ${count}`).join(" · ")}</span>
                          <span className="w-28 text-end text-[12px] text-ink-tertiary">{when(one.lastAt)}</span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
              <Submissions />
            </>
          ))}
        </div>
      </div>
    </ToolPage>
  );
}

function Choice<V extends string>({ label, value, options, onChange }: { label: string; value: V; options: readonly { value: V; label: string }[]; onChange: (value: V) => void }) {
  return (
    <div role="group" aria-label={label} className="flex items-center rounded-lg border border-hairline/50 bg-panel p-0.5">
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}
          className={cn("rounded-md px-3 py-1 text-[13px] font-medium", value === option.value ? "bg-raised text-ink" : "text-ink-secondary hover:text-ink")}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Figures({ figures, money }: { figures: CrmPeriodFigures; money: CrmMoney | undefined }) {
  const none = t("business.none");
  const change = money ? businessChange(money.ordered, money.previousOrdered) : null;
  const cost = costPerInquiry(figures);
  const amount = (minor: number | null | undefined) => (money && minor !== null && minor !== undefined ? businessMoney(minor, money.currency) : none);
  const small = [
    { label: t("business.orders"), value: money && money.ordered !== null ? String(money.orders) : none },
    { label: t("business.received"), value: amount(money?.received) },
    { label: t("business.inquiries"), value: figures.inquiries === null ? none : String(figures.inquiries) },
    { label: t("business.spend"), value: amount(money?.spend) },
    { label: t("business.costPerInquiry"), value: cost ? businessMoney(cost.amount, cost.currency) : none },
  ];
  const top = Math.max(1, ...(money?.series.map((one) => one.ordered) ?? []));
  return (
    <section aria-label={t(PERIOD_LABEL[figures.period])}>
      <p className="text-[13px] text-ink-secondary">{t("business.ordered")}</p>
      <p className="flex flex-wrap items-baseline gap-3">
        <span className="text-[32px] font-semibold leading-10 tracking-[-0.01em] tabular-nums text-ink" data-business-ordered>{amount(money?.ordered)}</span>
        {change !== null && (
          <span className="text-[13px] text-ink-secondary">
            {t("business.change", { change: new Intl.NumberFormat(intlLocale(), { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 }).format(change) })}
          </span>
        )}
      </p>
      {money && money.series.length > 0 && (
        <div aria-hidden="true" className="mt-4 flex h-28 items-end gap-px border-b border-hairline">
          {money.series.map((one) => (
            <span key={one.date} title={`${one.date} · ${businessMoney(one.ordered, money.currency)}`} className="flex h-full min-w-0 flex-1 items-end">
              <span className="w-full rounded-t-sm bg-ink/70" style={{ height: `${(one.ordered / top) * 100}%` }} />
            </span>
          ))}
        </div>
      )}
      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-5">
        {small.map((one) => (
          <div key={one.label}>
            <dt className="text-[12px] text-ink-tertiary">{one.label}</dt>
            <dd className="text-[17px] font-semibold tabular-nums text-ink">{one.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Submissions() {
  const [kind, setKind] = useState<CrmReportKind | "all">("all");
  const [list, setList] = useState<CrmReportList | null>(null);
  const [failed, setFailed] = useState(false);
  const read = useCallback((cursor?: string) => {
    const params = new URLSearchParams({ ...(kind === "all" ? {} : { kind }), ...(cursor ? { cursor } : {}) });
    return api<CrmReportList>(`/api/crm/reports?${params}`);
  }, [kind]);
  const wanted = useRef(read);
  wanted.current = read;
  const load = useCallback(async () => {
    try {
      const next = await read();
      if (wanted.current !== read) return;
      setList(next);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [read]);
  useEffect(() => { void load(); }, [load]);
  useCrmChanges(load);
  const more = async () => {
    try {
      const next = await read(list!.nextCursor!);
      if (wanted.current === read) setList((now) => (now ? { ...next, reports: [...now.reports, ...next.reports.filter((one) => !now.reports.some((old) => old.id === one.id))] } : next));
    } catch {
      setFailed(true);
    }
  };
  return (
    <section aria-label={t("business.submissions")}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">{t("business.submissions")}</h2>
        <Choice label={t("business.kind")} value={kind} onChange={setKind} options={[{ value: "all", label: t("business.kind.all") }, ...CRM_REPORT_KINDS.map((value) => ({ value, label: t(KIND_LABEL[value]) }))]} />
      </div>
      {failed && (
        <p role="alert" className="mb-2 flex items-center gap-3 text-[13px] text-danger">
          {t("business.loadFailed")}
          <button type="button" className="ui-button ui-button-sm" onClick={() => void load()}>{t("common.tryAgain")}</button>
        </p>
      )}
      {list?.reports.length === 0 && <p className="py-8 text-center text-[13px] text-ink-secondary">{t("business.emptyKind")}</p>}
      {list && list.reports.length > 0 && (
        <ul className="divide-y divide-hairline rounded-xl border border-hairline" data-business-submissions={list.reports.length}>
          {list.reports.map((report) => <Submission key={report.id} report={report} onChanged={load} />)}
        </ul>
      )}
      {list?.nextCursor && <button type="button" className="ui-button mt-3" onClick={() => void more()}>{t("business.more")}</button>}
    </section>
  );
}

function Submission({ report, onChanged }: { report: CrmReport; onChanged: () => void }) {
  const bot = useStoreSelector((state) => state.bots.find((one) => one.id === report.bot.id));
  const store = useStoreRef();
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const off = report.excluded || report.stage === "cancelled";
  const panel = `submission-${report.id}`;
  const exclude = async () => {
    try {
      await api(`/api/crm/reports/${report.id}`, { method: "PATCH", body: JSON.stringify({ excluded: !report.excluded }) });
      setError(false);
      onChanged();
    } catch {
      setError(true);
    }
  };
  return (
    <li>
      <button type="button" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-ink/[0.06]">
        {bot ? <BotAvatar bot={bot} state="idle" size={24} animated={false} /> : <span className="size-6 shrink-0" />}
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block truncate text-[13px] font-medium text-ink">{[report.customer?.name, report.what].filter(Boolean).join(" · ")}</span>
          <span className="block truncate text-[12px] text-ink-tertiary">{[t(KIND_LABEL[report.kind]), bot?.name ?? report.bot.name, report.app, when(report.at)].filter(Boolean).join(" · ")}</span>
        </span>
        {report.amount !== null && report.currency && <span className={cn("shrink-0 text-[13px] tabular-nums", off ? "text-ink-tertiary line-through" : "text-ink")}>{businessMoney(report.amount, report.currency)}</span>}
        {(report.excluded || report.kind !== "spend") && <span className="ui-chip shrink-0">{t(report.excluded ? "business.excluded" : STAGE_LABEL[report.stage])}</span>}
        <ChevronRight size={12} aria-hidden="true" className={cn("shrink-0 text-ink-tertiary transition-transform duration-[120ms] motion-reduce:transition-none", open ? "rotate-90" : "rtl:-scale-x-100")} />
      </button>
      <div id={panel} hidden={!open} className="px-4 pb-3 ps-[52px] text-[13px]">
        {report.said && <blockquote dir="auto" className="whitespace-pre-wrap border-s-2 border-hairline ps-3 text-ink">{report.said}</blockquote>}
        <p className="mt-2 text-[12px] text-ink-tertiary">{[report.quantity && t("business.quantity", { quantity: report.quantity }), t("business.ref", { ref: report.ref })].filter(Boolean).join(" · ")}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className="ui-button ui-button-sm" onClick={() => openThread(dispatch, { botId: report.bot.id, threadId: report.threadId }, store.state(), showThreads)}>{t("business.openConversation")}</button>
          <button type="button" className="ui-button ui-button-sm" onClick={() => void exclude()}>{t(report.excluded ? "business.include" : "business.exclude")}</button>
        </div>
        {error && <p role="alert" className="mt-2 text-[12px] text-danger">{t("crm.saveFailed")}</p>}
      </div>
    </li>
  );
}
