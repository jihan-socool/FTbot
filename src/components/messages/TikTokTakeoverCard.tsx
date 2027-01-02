import { useState } from "react";
import { CircleCheck, Loader2 } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/api";
import { useStoreDispatch } from "@/state/store-select";
import type { TikTokTakeoverOffer } from "../../../shared/tiktok-takeover";
import { ASK_PRIMARY_BUTTON, ASK_QUIET_BUTTON } from "../AskCard";
import { crmProblem } from "../crm/crm-labels";
import { loginFailure } from "./TikTokLoginDialog";

/** The main bot's offer to look after a TikTok account someone just signed in to. */
export function TikTokTakeoverCard({ threadId, messageId, offer }: { threadId?: string; messageId: string; offer: TikTokTakeoverOffer }) {
  const dispatch = useStoreDispatch();
  const [sending, setSending] = useState(false), [error, setError] = useState("");
  const working = offer.answer === "working", problem = error || (offer.problem ? loginFailure(offer.problem) : "");
  const answer = async (yes: boolean) => {
    setSending(true);
    setError("");
    try { await api("/api/inbound/offer", { method: "POST", body: JSON.stringify({ threadId, messageId, yes }) }); } catch (cause) { setError(crmProblem(cause)); }
    setSending(false);
  };
  return (
    <div data-tiktok-takeover={offer.answer ?? "open"} className="max-w-[600px] text-[15px] leading-relaxed text-ink">
      <p dir="auto">{t(offer.signedIn === "account" ? "messages.takeover.account" : "messages.takeover.browser", { name: offer.name })}</p>
      {offer.answer === "done" ? (
        <>
          <p role="status" className="mt-1 flex items-center gap-1.5 text-[13px] text-ink-secondary"><CircleCheck size={14} aria-hidden="true" className="shrink-0 text-success" />{t("messages.takeover.done")}</p>
          <button type="button" className={cn(ASK_PRIMARY_BUTTON, "mt-2")} onClick={() => dispatch({ type: "showMessages" })}>{t("messages.takeover.open")}</button>
        </>
      ) : offer.answer === "notNow" ? <p className="mt-1 text-[13px] text-ink-secondary">{t("messages.takeover.declined")}</p> : (
        <>
          <p className="mt-1 text-[13px] text-ink-secondary">{t("messages.takeover.what")}</p>
          <p className="mt-1 text-[12px] leading-4 text-ink-tertiary">{t("messages.takeover.risk")}</p>
          {working ? <p role="status" className="mt-2 flex items-center gap-2 text-[13px] text-ink-secondary"><Loader2 size={14} aria-hidden="true" className="motion-safe:animate-spin" />{t("messages.takeover.working")}</p> : (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button type="button" className={ASK_PRIMARY_BUTTON} disabled={sending || !threadId} onClick={() => void answer(true)}>{t(problem ? "common.tryAgain" : "messages.takeover.yes")}</button>
              <button type="button" className={cn(ASK_QUIET_BUTTON, "my-0")} disabled={sending || !threadId} onClick={() => void answer(false)}>{t("chat.helperSuggestion.notNow")}</button>
            </div>
          )}
        </>
      )}
      {problem && !working && <p role="alert" className="mt-1 text-[12px] text-danger">{problem}</p>}
    </div>
  );
}
