import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Contact, Trash2 } from "lucide-react";

import { CRM_LIMITS, CRM_STAGES, CRM_STATUSES, crmAmountText, type CrmCustomerDetail, type CrmList, type CrmStage, type CrmStatus } from "../../../shared/crm";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { api, ApiError } from "@/state/api";
import { useStoreDispatch } from "@/state/store-select";
import { Select } from "../Select";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageHeader } from "../ToolPageShell";
import { useCrmChanges } from "./crm-changes";

const FIELD = "h-9 w-full rounded-lg border border-hairline bg-control px-3 text-[14px] text-ink outline-none focus:border-accent";
const STATUS_LABEL: Record<CrmStatus, LocaleKey> = { lead: "crm.status.lead", customer: "crm.status.customer", former: "crm.status.former" };
const STAGE_LABEL: Record<CrmStage, LocaleKey> = {
  "to-reply": "crm.stage.toReply", "to-quote": "crm.stage.toQuote", "to-sample": "crm.stage.toSample", "followed-up": "crm.stage.followedUp",
};
const day = (at: number) => new Date(at).toLocaleDateString();
const problem = (error: unknown) => (error instanceof ApiError && typeof error.body?.error === "string" ? error.body.error : t("crm.saveFailed"));

/** A time as `datetime-local` writes it, in this computer's zone. */
const localTime = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** The shop's customers: who they are, their tags, notes and payments, kept by the person and their bots. */
export function CrmPage() {
  const dispatch = useStoreDispatch();
  const back = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<CrmStatus | "">("");
  const [list, setList] = useState<CrmList | null>(null);
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (status) params.set("status", status);
    try {
      setList(await api<CrmList>(`/api/crm/customers?${params}`));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [query, status]);
  useEffect(() => { const timer = setTimeout(() => void load(), 200); return () => clearTimeout(timer); }, [load]);
  useCrmChanges(load);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);

  const [name, setName] = useState("");
  const [addError, setAddError] = useState("");
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      const { customer } = await api<{ customer: { id: string } }>("/api/crm/customers", { method: "POST", body: JSON.stringify({ name: name.trim() }) });
      setName("");
      setAddError("");
      setOpenId(customer.id);
      void load();
    } catch (error) {
      setAddError(problem(error));
    }
  };

  return (
    <ToolPage label={t("crm.title")}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })} backRef={back}>
        <h1 className={TOOL_PAGE_TITLE}>{t("crm.title")}</h1>
      </ToolPageHeader>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6" data-crm-customers={list ? list.customers.length : "loading"}>
          <div className="mb-3 flex flex-wrap gap-2">
            <input className={`${FIELD} max-w-xs`} type="search" value={query} maxLength={CRM_LIMITS.query} placeholder={t("crm.search")} aria-label={t("crm.search")} onChange={(e) => setQuery(e.target.value)} />
            <Select value={status} aria-label={t("crm.field.status")} onChange={(e) => setStatus(e.target.value as CrmStatus | "")}>
              <option value="">{t("crm.status.all")}</option>
              {CRM_STATUSES.map((one) => <option key={one} value={one}>{t(STATUS_LABEL[one])}</option>)}
            </Select>
            <form className="ml-auto flex gap-2" onSubmit={(e) => void add(e)}>
              <input className={`${FIELD} w-56`} value={name} maxLength={CRM_LIMITS.name} placeholder={t("crm.newName")} aria-label={t("crm.newName")} onChange={(e) => setName(e.target.value)} />
              <button type="submit" className="ui-button ui-button-primary" disabled={!name.trim()}>{t("crm.add")}</button>
            </form>
          </div>
          {addError && <p role="alert" className="mb-2 text-[13px] text-danger">{addError}</p>}
          {failed && !list ? (
            <section role="alert" className="px-6 py-16 text-center">
              <p className="text-[14px] text-ink-secondary">{t("crm.loadFailed")}</p>
              <button type="button" className="ui-button mt-4" onClick={() => void load()}>{t("common.tryAgain")}</button>
            </section>
          ) : list && list.customers.length === 0 ? (
            <section className="px-6 py-16 text-center">
              <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-accent/10 text-accent"><Contact size={22} /></div>
              <h2 className="text-[17px] font-semibold text-ink">{t(query || status ? "crm.noMatch" : "crm.empty.title")}</h2>
              {!query && !status && <p className="mx-auto mt-2 max-w-sm text-[14px] leading-relaxed text-ink-secondary">{t("crm.empty.body")}</p>}
            </section>
          ) : list ? (
            <ul aria-label={t("crm.title")} className="divide-y divide-hairline rounded-xl border border-hairline">
              {list.customers.map((customer) => (
                <li key={customer.id}>
                  <button type="button" aria-current={customer.id === openId || undefined} onClick={() => setOpenId(customer.id)}
                    className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 text-left hover:bg-raised-hover aria-[current]:bg-accent/10">
                    <span className="w-10 shrink-0 text-[12px] text-ink-tertiary">#{customer.number}</span>
                    <span className="min-w-36 flex-1">
                      <span className="block truncate text-[14px] font-medium text-ink">{customer.name}</span>
                      <span className="block truncate text-[12px] text-ink-secondary">{[customer.country, customer.channel, customer.lastContactAt && t("crm.contacted", { date: day(customer.lastContactAt) }), ...customer.tags.map((tag) => `#${tag}`)].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
                      {customer.openPayments > 0 && <span className="ui-pill">{t("crm.unpaid", { count: customer.openPayments })}</span>}
                      {customer.stage && <span className="ui-pill">{t(STAGE_LABEL[customer.stage])}</span>}
                      <span className="ui-chip">{t(STATUS_LABEL[customer.status])}</span>
                    </span>
                  </button>
                </li>
              ))}
              {list.more && <li className="px-4 py-2 text-[12px] text-ink-tertiary">{t("crm.more")}</li>}
            </ul>
          ) : null}
        </div>
        {openId && <CustomerPanel key={openId} id={openId} onChanged={() => void load()} onClosed={() => { setOpenId(null); void load(); }} />}
      </div>
    </ToolPage>
  );
}

function CustomerPanel({ id, onChanged, onClosed }: { id: string; onChanged: () => void; onClosed: () => void }) {
  const [detail, setDetail] = useState<CrmCustomerDetail | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setDetail(await api<CrmCustomerDetail>(`/api/crm/customers/${id}`));
    } catch {
      onClosed();
    }
  }, [id, onClosed]);
  useEffect(() => { void load(); }, [load]);
  useCrmChanges(load);
  const send = async (path: string, method: string, body?: unknown) => {
    try {
      await api(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      setError("");
      await load();
      onChanged();
      return true;
    } catch (failure) {
      setError(problem(failure));
      return false;
    }
  };

  const [note, setNote] = useState("");
  const [payment, setPayment] = useState({ label: "", amount: "", currency: "USD", dueOn: "" });
  if (!detail) return <aside className="w-[380px] shrink-0 border-l border-hairline" aria-busy />;
  const { customer, payments, notes } = detail;
  const save = (patch: Record<string, unknown>) => void send(`/api/crm/customers/${id}`, "PATCH", patch);
  const text = (field: "name" | "email" | "phone" | "country" | "channel", max: number) => (
    <label className="block text-[12px] text-ink-secondary">{t(`crm.field.${field}`)}
      <input key={customer[field]} className={`${FIELD} mt-1`} defaultValue={customer[field]} maxLength={max}
        onBlur={(e) => { const value = e.target.value.trim(); if (value !== customer[field] && (field !== "name" || value)) save({ [field]: value }); }} />
    </label>
  );

  return (
    <aside aria-label={customer.name} className="flex w-[380px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-hairline p-4">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-[16px] font-semibold text-ink">#{customer.number} {customer.name}</h2>
        <button type="button" className="ui-icon-button" aria-label={t("crm.delete")} title={t("crm.delete")}
          onClick={() => { if (window.confirm(t("crm.deleteConfirm", { name: customer.name }))) void send(`/api/crm/customers/${id}`, "DELETE").then((ok) => ok && onClosed()); }}>
          <Trash2 size={16} />
        </button>
      </div>
      {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
      <label className="block text-[12px] text-ink-secondary">{t("crm.field.status")}
        <Select className="mt-1 w-full" value={customer.status} onChange={(e) => save({ status: e.target.value })}>
          {CRM_STATUSES.map((one) => <option key={one} value={one}>{t(STATUS_LABEL[one])}</option>)}
        </Select>
      </label>
      <label className="block text-[12px] text-ink-secondary">{t("crm.field.stage")}
        <Select className="mt-1 w-full" value={customer.stage ?? ""} onChange={(e) => save({ stage: e.target.value || null })}>
          <option value="">{t("crm.stage.none")}</option>
          {CRM_STAGES.map((one) => <option key={one} value={one}>{t(STAGE_LABEL[one])}</option>)}
        </Select>
      </label>
      <label className="block text-[12px] text-ink-secondary">{t("crm.field.lastContact")}
        <input key={customer.lastContactAt} type="datetime-local" className={`${FIELD} mt-1`} max={localTime(Date.now())}
          defaultValue={customer.lastContactAt === null ? "" : localTime(customer.lastContactAt)}
          onBlur={(e) => {
            const { value } = e.target;
            if (value === (customer.lastContactAt === null ? "" : localTime(customer.lastContactAt)) || e.target.validity.badInput) return;
            save({ lastContactAt: value ? new Date(value).getTime() : null });
          }} />
      </label>
      {text("name", CRM_LIMITS.name)}
      {text("email", CRM_LIMITS.field)}
      {text("phone", CRM_LIMITS.field)}
      {text("country", CRM_LIMITS.field)}
      {text("channel", CRM_LIMITS.field)}
      <label className="block text-[12px] text-ink-secondary">{t("crm.field.tags")}
        <input key={customer.tags.join("\n")} className={`${FIELD} mt-1`} defaultValue={customer.tags.join(", ")} placeholder={t("crm.tagsHint")}
          onBlur={(e) => { const tags = e.target.value.split(",").map((tag) => tag.trim()).filter(Boolean); if (tags.join(",") !== customer.tags.join(",")) save({ tags }); }} />
      </label>
      <label className="block text-[12px] text-ink-secondary">{t("crm.field.notes")}
        <textarea key={customer.notes} className={`${FIELD} mt-1 h-20 py-2`} defaultValue={customer.notes} maxLength={CRM_LIMITS.notes}
          onBlur={(e) => { if (e.target.value !== customer.notes) save({ notes: e.target.value }); }} />
      </label>

      <section aria-label={t("crm.payments")}>
        <h3 className="mb-2 text-[13px] font-semibold text-ink">{t("crm.payments")}</h3>
        <ul className="mb-2 flex flex-col gap-1">
          {payments.map((one) => (
            <li key={one.id} className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={one.paidAt !== null} aria-label={t("crm.paid")} onChange={(e) => void send(`/api/crm/payments/${one.id}`, "PATCH", { paid: e.target.checked })} />
              <span className="min-w-0 flex-1 truncate text-ink">{one.label}</span>
              <span className="text-ink-secondary">{crmAmountText(one.amount, one.currency)} {one.currency}</span>
              <span className="w-20 text-right text-[12px] text-ink-tertiary">{one.paidAt ? day(one.paidAt) : one.dueOn ?? ""}</span>
              <button type="button" className="ui-icon-button" aria-label={t("crm.deletePayment")} onClick={() => void send(`/api/crm/payments/${one.id}`, "DELETE")}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
        <form className="grid grid-cols-[1fr_80px_60px] gap-1" onSubmit={(e) => {
          e.preventDefault();
          void send(`/api/crm/customers/${id}/payments`, "POST", { ...payment, dueOn: payment.dueOn || null }).then((ok) => ok && setPayment({ ...payment, label: "", amount: "", dueOn: "" }));
        }}>
          <input className={FIELD} value={payment.label} maxLength={CRM_LIMITS.paymentLabel} placeholder={t("crm.paymentLabel")} aria-label={t("crm.paymentLabel")} onChange={(e) => setPayment({ ...payment, label: e.target.value })} />
          <input className={FIELD} value={payment.amount} inputMode="decimal" placeholder="0.00" aria-label={t("crm.amount")} onChange={(e) => setPayment({ ...payment, amount: e.target.value })} />
          <input className={FIELD} value={payment.currency} maxLength={3} aria-label={t("crm.currency")} onChange={(e) => setPayment({ ...payment, currency: e.target.value.toUpperCase() })} />
          <input className={`${FIELD} col-span-2`} type="date" value={payment.dueOn} aria-label={t("crm.dueOn")} onChange={(e) => setPayment({ ...payment, dueOn: e.target.value })} />
          <button type="submit" className="ui-button" disabled={!payment.label.trim() || !payment.amount.trim()}>{t("crm.add")}</button>
        </form>
      </section>

      <section aria-label={t("crm.history")}>
        <h3 className="mb-2 text-[13px] font-semibold text-ink">{t("crm.history")}</h3>
        <form className="mb-2 flex gap-1" onSubmit={(e) => { e.preventDefault(); if (note.trim()) void send(`/api/crm/customers/${id}/notes`, "POST", { text: note.trim() }).then((ok) => ok && setNote("")); }}>
          <input className={FIELD} value={note} maxLength={CRM_LIMITS.note} placeholder={t("crm.addNote")} aria-label={t("crm.addNote")} onChange={(e) => setNote(e.target.value)} />
          <button type="submit" className="ui-button" disabled={!note.trim()}>{t("crm.add")}</button>
        </form>
        <ul className="flex flex-col gap-2">
          {notes.map((one) => (
            <li key={one.id} className="text-[13px]">
              <span className="block text-[11px] text-ink-tertiary">{day(one.at)} · {one.by.kind === "bot" ? t("crm.byBot", { name: one.by.name }) : one.by.name || t("crm.byYou")}</span>
              <span className="whitespace-pre-wrap text-ink">{one.text}</span>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}
