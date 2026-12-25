import { crmCurrencyDigits, type CrmStage, type CrmStatus } from "../../../shared/crm";
import type { CrmReportKind, CrmReportStage } from "../../../shared/crm-reports";
import { intlLocale, t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { ApiError } from "@/state/api";

export const FIELD = "h-9 w-full rounded-lg border border-hairline bg-control px-3 text-[14px] text-ink outline-none focus:border-accent";
export const STATUS_LABEL: Record<CrmStatus, LocaleKey> = { lead: "crm.status.lead", customer: "crm.status.customer", former: "crm.status.former" };
export const STAGE_LABEL: Record<CrmStage, LocaleKey> = {
  "to-reply": "crm.stage.toReply", "to-quote": "crm.stage.toQuote", "to-sample": "crm.stage.toSample", "followed-up": "crm.stage.followedUp",
};
export const KIND_LABEL: Record<CrmReportKind, LocaleKey> = { inquiry: "business.kind.inquiry", order: "business.kind.order", spend: "business.kind.spend" };
export const REPORT_STAGE_LABEL: Record<CrmReportStage, LocaleKey> = {
  open: "business.stage.open", quoted: "business.stage.quoted", ordered: "business.stage.ordered", lost: "business.stage.lost",
  confirmed: "business.stage.confirmed", cancelled: "business.stage.cancelled", spent: "business.kind.spend",
};

export const crmDay = (at: number) => new Date(at).toLocaleDateString();
export const crmProblem = (error: unknown) => (error instanceof ApiError && typeof error.body?.error === "string" ? error.body.error : t("crm.saveFailed"));

export function businessMoney(minor: number, currency: string): string {
  const digits = crmCurrencyDigits(currency);
  return new Intl.NumberFormat(intlLocale(), { style: "currency", currency, minimumFractionDigits: minor % 10 ** digits ? digits : 0 }).format(minor / 10 ** digits);
}
