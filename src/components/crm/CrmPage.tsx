import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Contact } from "lucide-react";

import { CRM_LIMITS, CRM_STATUSES, type CrmList, type CrmStatus } from "../../../shared/crm";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { Select } from "../Select";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageHeader } from "../ToolPageShell";
import { crmDay, crmProblem, FIELD, STAGE_LABEL, STATUS_LABEL } from "./crm-labels";
import { useCrmChanges } from "./crm-changes";
import { CustomerView } from "./CustomerView";

/** The shop's customers: who they are, their tags, notes and payments, kept by the person and their bots. */
export function CrmPage() {
  const dispatch = useStoreDispatch();
  const back = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<CrmStatus | "">("");
  const [list, setList] = useState<CrmList | null>(null);
  const [failed, setFailed] = useState(false);
  const asked = useStoreSelector((state) => state.openRecord ?? null);
  const [openId, setOpenId] = useState<string | null>(asked?.id ?? null);
  useEffect(() => { if (asked) setOpenId(asked.id); }, [asked]);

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
      setAddError(crmProblem(error));
    }
  };

    const rows = useRef<HTMLUListElement>(null);
  const closeCustomer = useCallback(() => { setOpenId(null); void load(); }, [load]);
  const shownBefore = useRef<string | null>(null);
  useEffect(() => {
    if (openId) shownBefore.current = openId;
    else if (shownBefore.current) (rows.current?.querySelector<HTMLElement>(`[data-crm-row="${shownBefore.current}"]`) ?? back.current)?.focus({ preventScroll: true });
  }, [openId]);

  return (
    <ToolPage label={t("crm.title")}>
      {openId && <CustomerView key={openId} id={openId} onClosed={closeCustomer} />}
      <div className={openId ? "hidden" : "contents"}>
        <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })} backRef={back}>
          <h1 className={TOOL_PAGE_TITLE}>{t("crm.title")}</h1>
        </ToolPageHeader>
        <div className="@container flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-4 sm:p-6" data-crm-customers={list ? list.customers.length : "loading"}>
          <div className="mb-3 flex flex-wrap gap-2">
            <input className={`${FIELD} min-w-0 flex-1 @xl:max-w-xs`} type="search" value={query} maxLength={CRM_LIMITS.query} placeholder={t("crm.search")} aria-label={t("crm.search")} onChange={(e) => setQuery(e.target.value)} />
            <Select size="sm" value={status} aria-label={t("crm.field.status")} onChange={(e) => setStatus(e.target.value as CrmStatus | "")}>
              <option value="">{t("crm.status.all")}</option>
              {CRM_STATUSES.map((one) => <option key={one} value={one}>{t(STATUS_LABEL[one])}</option>)}
            </Select>
            <form className="flex w-full gap-2 @xl:ms-auto @xl:w-60" onSubmit={(e) => void add(e)}>
              <input className={`${FIELD} min-w-0 flex-1`} value={name} maxLength={CRM_LIMITS.name} placeholder={t("crm.newName")} aria-label={t("crm.newName")} onChange={(e) => setName(e.target.value)} />
              <button type="submit" className="ui-button ui-button-lg ui-button-primary shrink-0 whitespace-nowrap" disabled={!name.trim()}>{t("crm.add")}</button>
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
            <ul ref={rows} aria-label={t("crm.title")} className="divide-y divide-hairline rounded-xl border border-hairline">
              {list.customers.map((customer) => (
                <li key={customer.id}>
                  <button type="button" data-crm-row={customer.id} onClick={() => setOpenId(customer.id)}
                    className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 text-left hover:bg-raised-hover">
                    <span className="w-10 shrink-0 text-[12px] text-ink-tertiary">#{customer.number}</span>
                    <span className="min-w-36 flex-1">
                      <span className="block truncate text-[14px] font-medium text-ink">{customer.name}</span>
                      <span className="block truncate text-[12px] text-ink-secondary">{[customer.country, customer.channel, customer.lastContactAt && t("crm.contacted", { date: crmDay(customer.lastContactAt) }), ...customer.tags.map((tag) => `#${tag}`)].filter(Boolean).join(" · ")}</span>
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
      </div>
    </ToolPage>
  );
}
