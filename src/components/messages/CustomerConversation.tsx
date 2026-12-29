import { useEffect, useState } from "react";

import type { InboundConversation, InboundConversationList } from "../../../shared/inbound-events";
import { t } from "@/lib/i18n";
import { useInbound, useInboundHere } from "@/lib/inbound";
import { api } from "@/state/api";
import { useStoreDispatch } from "@/state/store-select";
import { Select } from "../Select";
import { ConversationHistory, ConversationNotes, Part, useConversation, type OpenConversation } from "./ConversationParts";
import { KIND_LABEL, ownerName, standing, videoName } from "./message-labels";

export interface CustomerConversations { all: InboundConversation[]; open: OpenConversation; choose(id: string): void }

/** The customer's conversations from the Message Center, and the one being worked on: the newest unless another is chosen. */
export function useCustomerConversations(customer: string): CustomerConversations {
  const here = useInboundHere(), { revision } = useInbound(here);
  const [all, setAll] = useState<InboundConversation[]>([]), [chosen, choose] = useState<string | null>(null);
  useEffect(() => {
    if (!here) return;
    let current = true;
    api<Partial<InboundConversationList>>(`/api/inbound/conversations?customer=${customer}`).then(({ conversations = [] }) => { if (current) setAll(conversations); }, () => {});
    return () => { current = false; };
  }, [here, customer, revision]);
  const id = (all.find((one) => one.id === chosen) ?? all[0])?.id ?? null;
  return { all, open: useConversation(id, true), choose };
}

const nameOf = (one: InboundConversation) => [t(KIND_LABEL[one.kind]), one.video ? videoName(one.video) : one.account.name].join(" · ");

export function CustomerConversation({ conversations: { all, open, choose } }: { conversations: CustomerConversations }) {
  const dispatch = useStoreDispatch(), { detail, problem } = open;
  if (!detail) return null;
  return (
    <div className="flex flex-col gap-4" data-customer-conversation={detail.id}>
      <Part title={t("messages.conversation")}>
        {all.length > 1 ? (
          <Select size="sm" value={detail.id} aria-label={t("messages.conversation")} onChange={(event) => choose(event.target.value)}>
            {all.map((one) => <option key={one.id} value={one.id}>{nameOf(one)}</option>)}
          </Select>
        ) : <p className="text-[13px] leading-[18px] text-ink">{nameOf(detail)}</p>}
        <p className="mt-1 text-[12px] leading-4 text-ink-secondary">{standing(detail)} · {t("messages.owner", { name: ownerName(detail.owner) })}</p>
        {detail.summary && <p dir="auto" className="mt-2 text-[13px] leading-[18px] text-ink">{detail.summary}</p>}
        {problem && <p role="alert" className="mt-2 text-[12px] text-danger">{problem}</p>}
        <button type="button" className="ui-button ui-button-sm mt-2" onClick={() => dispatch({ type: "showMessages", open: detail.id })}>{t("messages.openInCenter")}</button>
      </Part>
      <ConversationNotes open={open} />
      <ConversationHistory detail={detail} />
    </div>
  );
}
