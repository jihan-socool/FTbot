import { useCallback, useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";

import type { CrmCustomerDetail } from "../../../shared/crm";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { ConversationActions, ConversationDraft } from "../messages/ConversationParts";
import { CustomerConversation, useCustomerConversations } from "../messages/CustomerConversation";
import { TOOL_PAGE_TITLE, ToolPageActions, ToolPageHeader } from "../ToolPageShell";
import { crmProblem } from "./crm-labels";
import { useCrmChanges } from "./crm-changes";
import { CustomerAbout } from "./CustomerAbout";
import { CustomerChat } from "./CustomerChat";

export function CustomerView({ id, onClosed }: { id: string; onClosed: () => void }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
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

  const conversations = useCustomerConversations(id);
  const conversation = conversations.open.detail;

  const customer = detail?.customer;
  const remove = async () => {
    if (!customer || !window.confirm(t("crm.deleteConfirm", { name: customer.name }))) return;
    try {
      await api(`/api/crm/customers/${id}`, { method: "DELETE" });
      onClosed();
    } catch (failure) {
      setError(crmProblem(failure));
    }
  };
  return (
    <div data-crm-customer={id} className="flex min-h-0 flex-1 flex-col" onKeyDown={(event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClosed();
    }}>
      <ToolPageHeader backLabel={t("crm.back")} onBack={onClosed} backRef={back}>
        <h1 className={cn(TOOL_PAGE_TITLE, "min-w-0 flex-1 truncate")} title={customer?.name}>{customer && <>{customer.name} <span className="font-normal text-ink-tertiary">#{customer.number}</span></>}</h1>
        {customer && <ToolPageActions>
          <ConversationActions open={conversations.open} />
          <button type="button" className="ui-icon-button" aria-label={t("crm.delete")} title={t("crm.delete")} onClick={() => void remove()}>
            <Trash2 size={16} />
          </button>
        </ToolPageActions>}
      </ToolPageHeader>
      {error && <p role="alert" className="px-4 pt-3 text-[13px] text-danger">{error}</p>}
      {detail && <div className="@container flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col @max-2xl:overflow-y-auto @2xl:flex-row">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col @max-2xl:h-[60vh] @max-2xl:flex-none">
            <CustomerChat detail={detail} />
            {conversation?.draft && <div className="max-h-48 shrink-0 overflow-y-auto border-t border-hairline px-4 py-3 @2xl:px-6"><ConversationDraft detail={conversation} /></div>}
          </div>
          <CustomerAbout detail={detail}><CustomerConversation conversations={conversations} /></CustomerAbout>
        </div>
      </div>}
    </div>
  );
}
