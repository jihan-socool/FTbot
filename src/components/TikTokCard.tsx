import { ArrowUpRight, Loader2, TrendingUp } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { openExternalLink } from "@/lib/app-links";
import { t } from "@/lib/i18n";
import { serverErrorText } from "@/lib/server-error";
import { ageText, BLOCKER, countryText, countText, evidenceText, GOAL, listText, moneyText, PHASE, PROBLEM, TIKTOK_API, whenText } from "@/lib/tiktok";
import { api, ApiError } from "@/state/store";
import type { LocaleKey } from "@/locales";
import type { TikTokAction, TikTokCard as Card, TikTokPlanView, TikTokReportView } from "../../shared/tiktok";
import { SidebarPopoverMenu } from "./SidebarPopoverMenu";

const FIELD = "h-8 w-full min-w-0 rounded-lg bg-inset px-2.5 text-[13px] tabular-nums text-ink placeholder:text-ink-tertiary focus:outline-none focus:ring-1 focus:ring-focus";
const BUTTON = "ui-button ui-button-md";
const PRIMARY = "ui-button ui-button-md ui-button-primary";
const SNOOZE: ReadonlyArray<[number, LocaleKey]> = [[3, "tiktok.snooze.hours"], [24, "tiktok.snooze.tomorrow"], [72, "tiktok.snooze.days"]];
const CONFIRM: Record<TikTokAction, LocaleKey> = { launch: "tiktok.confirm.launch", pause: "tiktok.confirm.pause", resume: "tiktok.confirm.resume", budget: "tiktok.confirm.budget" };
const PLAN_TITLE: Record<TikTokAction, LocaleKey> = { launch: "tiktok.plan.launch", pause: "tiktok.plan.pause", resume: "tiktok.plan.resume", budget: "tiktok.plan.budget" };

type Press = (action: string, body?: unknown) => Promise<boolean>;

function Facts({ rows }: { rows: Array<[string, ReactNode] | false | undefined> }) {
  return (
    <dl className="grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-1 text-[12px] leading-[18px]">
      {rows.filter((row): row is [string, ReactNode] => Boolean(row)).map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-ink-secondary">{name}</dt>
          <dd dir="auto" className="min-w-0 break-words tabular-nums text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function AmountForm({ label, currency, hint, submit, busy, onAmount }: { label: string; currency: string; hint?: string; submit: string; busy: boolean; onAmount: (amount: string) => void }) {
  const [amount, setAmount] = useState("");
  const send = (event: FormEvent) => { event.preventDefault(); if (amount.trim()) onAmount(amount.trim()); };
  return (
    <form onSubmit={send} className="space-y-1.5">
      <label className="block space-y-1.5">
        <span className="text-[13px] font-medium text-ink">{label}</span>
        <span className="flex items-center gap-2">
          <span className="shrink-0 text-[13px] text-ink-secondary">{currency}</span>
          <input data-tiktok-amount type="text" inputMode="decimal" autoComplete="off" value={amount} disabled={busy} onChange={(event) => setAmount(event.target.value)} className={FIELD} />
          <button type="submit" disabled={busy || !amount.trim()} className={`${PRIMARY} shrink-0`}>{submit}</button>
        </span>
      </label>
      {hint && <p className="text-[12px] text-ink-secondary">{hint}</p>}
    </form>
  );
}

function PlanFacts({ card, plan }: { card: Card; plan: TikTokPlanView }) {
  if (plan.action !== "launch") {
    return <Facts rows={[
      [t("tiktok.fact.total"), plan.action === "budget" && plan.current ? t("tiktok.plan.totalChange", { from: moneyText(plan.current.total), to: moneyText(plan.total) }) : moneyText(plan.total)],
      [t("tiktok.fact.adAccount"), `${plan.advertiser.name} (${plan.advertiser.id})`],
      [t("tiktok.fact.ends"), whenText(plan.endsAt, plan.timeZone)],
    ]} />;
  }
  return <Facts rows={[
    [t("tiktok.fact.total"), moneyText(plan.total)],
    [t("tiktok.fact.runs"), t("tiktok.plan.runs", { from: whenText(plan.startsAt, plan.timeZone), to: whenText(plan.endsAt, plan.timeZone), zone: plan.timeZone })],
    [t("tiktok.fact.markets"), listText(plan.markets.map(countryText))],
    [t("tiktok.fact.ages"), plan.ages.map(ageText).join(", ")],
    [t("tiktok.fact.objective"), `${t(plan.optimization === "FOLLOWERS" ? "tiktok.objective.followers" : "tiktok.objective.focusedViews")}${plan.substitute ? ` ${t("tiktok.objective.substitute", { goal: t(GOAL[card.goal]) })}` : ""}`],
    [t("tiktok.fact.bidding"), t("tiktok.plan.lowestCost")],
    [t("tiktok.fact.postAs"), plan.identity.name],
    [t("tiktok.fact.adAccount"), `${plan.advertiser.name} (${plan.advertiser.id})`],
  ]} />;
}

function Review({ card, plan, busy, press }: { card: Card; plan: TikTokPlanView; busy: boolean; press: Press }) {
  return (
    <div className="space-y-2.5">
      <h4 className="text-[13px] font-medium text-ink">{t(PLAN_TITLE[plan.action])}</h4>
      <PlanFacts card={card} plan={plan} />
      <p className="text-[12px] text-ink-secondary">{t(plan.action === "launch" ? "tiktok.plan.note" : "tiktok.plan.changeNote", { until: whenText(plan.expiresAt) })}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" data-tiktok-confirm disabled={busy} onClick={() => void press("confirm", { proposalId: plan.proposalId, revision: plan.revision, digest: plan.digest })} className={PRIMARY}>
          {t(CONFIRM[plan.action], { amount: moneyText(plan.total) })}
        </button>
        {plan.action === "launch" && <button type="button" disabled={busy} onClick={() => void press("edit")} className={BUTTON}>{t("tiktok.edit")}</button>}
        <button type="button" disabled={busy} onClick={() => void press("cancel")} className={BUTTON}>{t("common.cancel")}</button>
      </div>
    </div>
  );
}

function Report({ report }: { report: TikTokReportView }) {
  const money = (amount: string | null) => (amount === null ? t("tiktok.notReported") : moneyText({ currency: report.currency, amount }));
  return (
    <div className="space-y-2.5">
      <div className="space-y-1">
        <h4 className="text-[13px] font-medium text-ink">{t("tiktok.report.paid", { at: whenText(report.at) })}</h4>
        <Facts rows={[
          [t("tiktok.fact.spent"), money(report.spend)],
          [t("tiktok.fact.paidViews"), countText(report.paid.views)],
          [t("tiktok.fact.focusedViews"), countText(report.paid.focusedViews)],
          [t("tiktok.fact.follows"), countText(report.paid.follows)],
          [t("tiktok.fact.interactions"), countText(report.paid.interactions)],
          [t(report.cost.kind === "follow" ? "tiktok.fact.costPerFollow" : "tiktok.fact.costPerView"), money(report.cost.amount)],
        ]} />
      </div>
      <div className="space-y-1">
        <h4 className="text-[13px] font-medium text-ink">{t("tiktok.report.post")}</h4>
        <Facts rows={[
          [t("tiktok.fact.views"), countText(report.post.views)], [t("tiktok.fact.likes"), countText(report.post.likes)],
          [t("tiktok.fact.comments"), countText(report.post.comments)], [t("tiktok.fact.shares"), countText(report.post.shares)],
        ]} />
        <p className="text-[12px] text-ink-secondary">{t("tiktok.report.postNote")}</p>
      </div>
    </div>
  );
}

function Promotion({ card, busy, press }: { card: Card; busy: boolean; press: Press }) {
  const [raising, setRaising] = useState(false);
  const { launch, phase } = card;
  if (!launch) return null;
  const changeable = phase === "running" || phase === "paused" || phase === "in-review";
  return (
    <div className="space-y-2.5">
      <Facts rows={[
        [t("tiktok.fact.total"), moneyText(launch.total)],
        [t("tiktok.fact.ends"), whenText(launch.endsAt)],
        Boolean(launch.reserved) && [t("tiktok.fact.held"), moneyText(launch.reserved!)],
        Boolean(launch.reason) && [t("tiktok.fact.reason"), launch.reason],
        Boolean(launch.campaignId) && [t("tiktok.fact.campaign"), launch.campaignId],
        Boolean(launch.adGroupId) && [t("tiktok.fact.adGroup"), launch.adGroupId],
        Boolean(launch.adId) && [t("tiktok.fact.ad"), launch.adId],
      ]} />
      {launch.live === "unknown" && <p className="text-[12px] text-warning">{t("tiktok.liveUnknown")}</p>}
      {card.report && <Report report={card.report} />}
      {raising && changeable && (
        <AmountForm label={t("tiktok.newTotal")} currency={launch.total.currency} submit={t("tiktok.reviewPlan")} busy={busy}
          onAmount={(amount) => void press("budget", { amount }).then((ok) => { if (ok) setRaising(false); })} />
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {launch.adId && phase !== "launching" && <button type="button" disabled={busy} onClick={() => void press("report")} className={BUTTON}>{t(card.report ? "tiktok.report.again" : "tiktok.report.get")}</button>}
        {(phase === "running" || phase === "in-review") && <button type="button" disabled={busy} onClick={() => void press("pause")} className={BUTTON}>{t("tiktok.pause")}</button>}
        {phase === "paused" && <button type="button" disabled={busy} onClick={() => void press("resume")} className={BUTTON}>{t("tiktok.resume")}</button>}
        {changeable && !raising && <button type="button" disabled={busy} onClick={() => setRaising(true)} className={BUTTON}>{t("tiktok.changeTotal")}</button>}
        {(phase === "unresolved" || phase === "in-review") && <button type="button" disabled={busy} onClick={() => void press("refresh")} className={BUTTON}>{t("tiktok.checkAgain")}</button>}
      </div>
    </div>
  );
}

/** One recommendation in the main bot's chat, from its question to its results. The server draws every state of it; a
 * press only asks for the next one. */
export function TikTokCard({ card }: { card: Card }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [reopened, setReopened] = useState(false);
  const { phase, post, problem } = card;

  const send = async (path: string, body?: unknown): Promise<boolean> => {
    setBusy(true);
    setError(undefined);
    try {
      await api(`${TIKTOK_API}/${path}`, { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return true;
    } catch (failure) {
      setError(serverErrorText(failure instanceof ApiError ? failure.body : undefined, t("tiktok.error")));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const press: Press = (action, body) => send(`cards/${card.recommendationId}/${action}`, body);

  const asking = phase === "asking" && card.ask;
  const open = phase === "finding" || phase === "asking";
  const dismissed = phase === "skipped" || phase === "expired";
  return (
    <section aria-label={t("tiktok.cardLabel", { status: t(PHASE[phase]) })} data-tiktok-phase={phase}
      className="w-full max-w-[560px] space-y-3 rounded-4xl border border-hairline/45 bg-card px-4 py-3.5">
      <header className="flex items-start gap-3">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-inset text-ink-secondary">
          {busy || phase === "launching" ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <TrendingUp aria-hidden="true" className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <h3 aria-live="polite" className="text-[14px] font-semibold text-ink">{t(PHASE[phase])}</h3>
          <button type="button" onClick={() => void openExternalLink(post.url).catch(() => setError(t("tiktok.error")))} className="flex max-w-full items-center gap-1 text-[13px] text-ink-secondary hover:text-ink hover:underline">
            <bdi dir="auto" className="min-w-0 truncate">{post.title}</bdi>
            <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
          </button>
          <p className="text-[12px] text-ink-secondary">{t("tiktok.postLine", { account: card.account, at: whenText(post.publishedAt), goal: t(GOAL[card.goal]) })}</p>
        </div>
      </header>

      {(open || phase === "review") && (
        <div className="space-y-1.5 text-[13px] leading-5 text-ink">
          <p dir="auto">{card.rationale}</p>
          <ul className="space-y-0.5 text-[12px] leading-[18px] tabular-nums text-ink-secondary">
            {card.evidence.map((one) => <li key={one.metric}>{evidenceText(one)}</li>)}
            <li>{t("tiktok.counts", { views: countText(card.counts.views), likes: countText(card.counts.likes), comments: countText(card.counts.comments), shares: countText(card.counts.shares), at: whenText(card.observedAt) })}</li>
          </ul>
        </div>
      )}
      {card.blocker && <p className="text-[12px] text-ink-secondary">{t(BLOCKER[card.blocker])}</p>}
      {phase === "snoozed" && card.snoozedUntil && <p className="text-[12px] text-ink-secondary">{t("tiktok.snoozedUntil", { at: whenText(card.snoozedUntil) })}</p>}
      {phase === "unresolved" && <p className="text-[12px] text-ink-secondary">{t("tiktok.unresolvedNote")}</p>}
      {phase === "stopped" && <p className="text-[12px] text-ink-secondary">{t("tiktok.stoppedNote")}</p>}
      {problem && <p role="alert" className="text-[12px] text-danger">{t(PROBLEM[problem.code], problem.params)}</p>}

      {asking && (
        <AmountForm label={t("tiktok.howMuch")} currency={asking.currency} submit={t("tiktok.reviewPlan")} busy={busy} onAmount={(amount) => void press("amount", { amount })}
            hint={`${t("tiktok.amountHint", { days: card.runDays, amount: `${asking.currency} ${asking.minimum}` })}${card.objective?.substitute ? ` ${t("tiktok.substituteHint", { goal: t(GOAL[card.goal]) })}` : ""}`} />
      )}
      {open && (
        <div className="flex flex-wrap items-center gap-1.5">
          {asking && <SidebarPopoverMenu placement="below" triggerClassName="shrink-0" ariaLabel={t("tiktok.remindLater")}
            items={SNOOZE.map(([hours, label]) => ({ key: String(hours), label: t(label), disabled: busy, onSelect: () => void press("snooze", { hours }) }))}
            renderTrigger={() => <span className={BUTTON}>{t("tiktok.remindLater")}</span>} />}
          <button type="button" disabled={busy} onClick={() => void press("skip")} className={BUTTON}>{t("tiktok.skip")}</button>
        </div>
      )}
      {phase === "review" && card.plan && <Review card={card} plan={card.plan} busy={busy} press={press} />}
      {phase !== "review" && <Promotion card={card} busy={busy} press={press} />}
      {dismissed && (reopened
        ? <p className="text-[12px] text-ink-secondary">{t("tiktok.reopened")}</p>
        : <button type="button" disabled={busy} onClick={() => void send("reopen", { id: post.id }).then(setReopened)} className={BUTTON}>{t("tiktok.reopen")}</button>)}
      {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
    </section>
  );
}
