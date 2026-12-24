import type { ReactNode } from "react";

import type { CrmCustomerDetail } from "../../../shared/crm";
import type { CrmReport } from "../../../shared/crm-reports";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { businessMoney, crmDay, KIND_LABEL, REPORT_STAGE_LABEL, STAGE_LABEL, STATUS_LABEL } from "./crm-labels";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="mb-2 text-[12px] font-medium leading-4 text-ink-tertiary">{title}</h2>
      {children}
    </section>
  );
}

/** What the customer asked for or ordered: the goods, how many, for how much, and how far it is. */
function Need({ report }: { report: CrmReport }) {
  const over = report.stage === "lost" || report.stage === "cancelled";
  return (
    <li data-crm-need={report.kind} className="px-3 py-2.5">
      <span className="flex items-start gap-2">
        <span dir="auto" className={cn("min-w-0 flex-1 text-[13px] font-medium leading-[18px] [overflow-wrap:anywhere]", over ? "text-ink-secondary" : "text-ink")}>{report.what}</span>
        <span className="ui-chip shrink-0">{t(REPORT_STAGE_LABEL[report.stage])}</span>
      </span>
      <span className="mt-1 block text-[12px] leading-4 text-ink-secondary">
        {[report.quantity && t("business.quantity", { quantity: report.quantity }), report.amount !== null && report.currency && businessMoney(report.amount, report.currency)].filter(Boolean).join(" · ")}
      </span>
      <span className="mt-0.5 block text-[12px] leading-4 text-ink-tertiary">{[t(KIND_LABEL[report.kind]), report.app, crmDay(report.at)].filter(Boolean).join(" · ")}</span>
    </li>
  );
}

/** Everything kept about the customer, to read: what they want first, then who they are, what they paid and what was noted. */
export function CustomerAbout({ detail: { customer, payments, notes, reports } }: { detail: CrmCustomerDetail }) {
  const facts = [
    [t("crm.field.status"), t(STATUS_LABEL[customer.status])],
    [t("crm.field.stage"), customer.stage && t(STAGE_LABEL[customer.stage])],
    [t("crm.field.lastContact"), customer.lastContactAt && crmDay(customer.lastContactAt)],
    [t("crm.field.phone"), customer.phone],
    [t("crm.field.email"), customer.email],
    [t("crm.field.country"), customer.country],
    [t("crm.field.channel"), customer.channel],
    [t("crm.field.tags"), customer.tags.join(", ")],
    [t("crm.field.notes"), customer.notes],
  ].filter((fact): fact is [string, string] => Boolean(fact[1]));
  return (
    <aside aria-label={t("crm.about")} className="flex shrink-0 flex-col gap-6 border-hairline p-4 @max-2xl:border-t @2xl:w-80 @2xl:overflow-y-auto @2xl:border-s">
      <Section title={t("crm.needs")}>
        {reports.length === 0 ? <p className="text-[13px] leading-[18px] text-ink-secondary">{t("crm.needs.empty")}</p> : (
          <ul className="divide-y divide-hairline rounded-xl border border-hairline">{reports.map((report) => <Need key={report.id} report={report} />)}</ul>
        )}
      </Section>
      <Section title={t("crm.about")}>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-[13px] leading-[18px]">
          {facts.map(([name, value]) => (
            <div key={name} className="contents">
              <dt className="text-ink-secondary">{name}</dt>
              <dd dir="auto" className="whitespace-pre-wrap text-end text-ink [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      </Section>
      {payments.length > 0 && (
        <Section title={t("crm.payments")}>
          <ul className="flex flex-col gap-2 text-[13px] leading-[18px]">
            {payments.map((one) => (
              <li key={one.id} className="flex items-baseline gap-3">
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="block text-ink [overflow-wrap:anywhere]">{one.label}</span>
                  <span className={cn("block text-[12px] leading-4", one.paidAt === null ? "text-warning" : "text-ink-tertiary")}>
                    {one.paidAt !== null ? `${t("crm.paid")} · ${crmDay(one.paidAt)}` : one.dueOn ? t("crm.due", { date: one.dueOn }) : t("crm.notPaid")}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums text-ink">{businessMoney(one.amount, one.currency)}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {notes.length > 0 && (
        <Section title={t("crm.history")}>
          <ul className="flex flex-col gap-3 text-[13px] leading-[18px]">
            {notes.map((one) => (
              <li key={one.id}>
                <span dir="auto" className="block whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{one.text}</span>
                <span className="mt-0.5 block text-[12px] leading-4 text-ink-tertiary">{crmDay(one.at)} · {one.by.kind === "bot" ? t("crm.byBot", { name: one.by.name }) : one.by.name || t("crm.byYou")}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </aside>
  );
}
