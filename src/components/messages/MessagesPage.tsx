import { useEffect, useRef, useState } from "react";

import { t } from "@/lib/i18n";
import { loadInbound, useInbound } from "@/lib/inbound";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { Choice } from "../Choice";
import { TOOL_PAGE_TITLE, ToolPage, ToolPageActions, ToolPageHeader } from "../ToolPageShell";
import { AllMessages } from "./AllMessages";
import { ChannelSettings } from "./ChannelSettings";
import { MessageAnalysis } from "./MessageAnalysis";

type Tab = "all" | "direct_message" | "comment" | "channels";

/** What outside accounts receive, in one place: the records, what they are about, and the accounts themselves. */
export function MessagesPage() {
  const dispatch = useStoreDispatch();
  const asked = useStoreSelector((state) => state.openRecord ?? null);
  const back = useRef<HTMLButtonElement>(null);
  const { overview, failed } = useInbound();
  const [tab, setTab] = useState<Tab>("all");
  const [reveal, setReveal] = useState<{ id: string } | null>(asked);
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (!asked) return;
    setTab("all");
    setReveal(asked);
  }, [asked]);
  const choose = (next: Tab) => { setTab(next); setReveal(null); };
  return (
    <ToolPage label={t("messages.title")}>
      <ToolPageHeader backLabel={t("automations.back")} onBack={() => dispatch({ type: "showChat" })} backRef={back}>
        <h1 className={TOOL_PAGE_TITLE}>{t("messages.title")}</h1>
        <ToolPageActions>
          <Choice<Tab> label={t("messages.title")} value={tab} onChange={choose} options={[
            { value: "all", label: t("messages.tab.all") }, { value: "direct_message", label: t("messages.tab.dm") },
            { value: "comment", label: t("messages.tab.comments") }, { value: "channels", label: t("messages.tab.channels") },
          ]} />
          <button type="button" className="ui-button" onClick={() => dispatch({ type: "showCrm" })}>{t("crm.title")}</button>
        </ToolPageActions>
      </ToolPageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto" data-messages={overview ? "ready" : failed ? "failed" : "loading"}>
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 p-4 sm:p-6">
          {failed && (
            <p role="alert" className="flex items-center gap-3 text-[13px] text-danger">
              {t("messages.loadFailed")}
              <button type="button" className="ui-button ui-button-sm" onClick={() => void loadInbound()}>{t("common.tryAgain")}</button>
            </p>
          )}
          {!overview && !failed && <p role="status" className="py-16 text-center text-[13px] text-ink-secondary">{t("messages.loading")}</p>}
          {overview && (tab === "channels" ? <ChannelSettings accounts={overview.accounts} />
            : tab === "all" ? <AllMessages overview={overview} reveal={reveal} onChannels={() => choose("channels")} />
            : <MessageAnalysis key={tab} kind={tab} accounts={overview.accounts} onOpen={(id) => { setTab("all"); setReveal({ id }); }} />)}
        </div>
      </div>
    </ToolPage>
  );
}
