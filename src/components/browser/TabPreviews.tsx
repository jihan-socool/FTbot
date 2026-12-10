import { Globe, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { BACKGROUND_HEADER, cloudAsleep } from "@/lib/cloud-power";
import { t } from "@/lib/i18n";
import { usePageVisible } from "@/lib/page-visible";
import { serverFetch } from "@/lib/relay-server";
import { withBrowserScope } from "@/lib/team-browser";
import type { BrowserTab } from "./ChromeRow";

export const PREVIEW_REFRESH_MS = 5000;

function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

function usePreview(botId: string, tabId: string, scope: Readonly<Record<string, string>>, live: boolean): string | null {
  const [picture, setPicture] = useState<string | null>(null);
  const scopeKey = JSON.stringify(scope);
  useEffect(() => {
    if (!live) return;
    let stopped = false;
    let shown: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const take = async (refresh: boolean) => {
      const path = withBrowserScope(`/api/bots/${encodeURIComponent(botId)}/browser/tabs/${encodeURIComponent(tabId)}/preview`, JSON.parse(scopeKey) as Record<string, string>);
      const blob = refresh && cloudAsleep() ? null
        : await serverFetch(path, refresh ? { headers: { [BACKGROUND_HEADER]: "1" } } : undefined).then((response) => (response.ok ? response.blob() : null), () => null);
      if (blob && !stopped) {
        if (shown) URL.revokeObjectURL(shown);
        shown = URL.createObjectURL(blob);
        setPicture(shown);
      }
      if (!stopped) timer = setTimeout(() => void take(true), PREVIEW_REFRESH_MS);
    };
    void take(false);
    return () => {
      stopped = true;
      clearTimeout(timer);
      if (shown) URL.revokeObjectURL(shown);
    };
  }, [botId, tabId, scopeKey, live]);
  return live ? picture : null;
}

function PreviewCard({ botId, tab, scope, live, ready, onOpen, onClose }: {
  botId: string;
  tab: BrowserTab;
  scope: Readonly<Record<string, string>>;
  live: boolean;
  ready: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const picture = usePreview(botId, tab.tabId, scope, live);
  const title = tab.title || t("browser.panel.newTab");
  return (
    <div data-tab-preview={tab.tabId} className={`group relative flex flex-col overflow-hidden rounded-xl border bg-card text-left ${tab.active ? "border-accent/60" : "border-hairline/50"}`}>
      <button type="button" disabled={!ready} onClick={onOpen} title={tab.url} aria-label={t("browser.previews.open", { title })} className="flex flex-col text-left disabled:cursor-default">
        <div className="flex aspect-[16/10] w-full items-center justify-center overflow-hidden bg-inset">
          {picture ? <img src={picture} alt="" draggable={false} className="h-full w-full object-cover object-top" /> : <Globe size={22} className="text-ink-tertiary" aria-hidden="true" />}
        </div>
        <div className="flex min-w-0 flex-col gap-0.5 px-2.5 py-2">
          <span className="truncate text-[12px] font-medium text-ink">{title}</span>
          <span className="truncate text-[11px] text-ink-tertiary">{hostOf(tab.url)}</span>
        </div>
      </button>
      <button type="button" disabled={!ready} onClick={onClose} aria-label={t("browser.panel.closeTab", { title })} className="absolute right-1.5 top-1.5 rounded-md bg-card/90 p-1 text-ink-secondary opacity-0 shadow-sm hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 touch:opacity-100 disabled:hidden">
        <X size={12} />
      </button>
    </div>
  );
}

export function TabPreviews({ botId, tabs, scope, ready, onOpen, onClose, onNew }: {
  botId: string;
  tabs: readonly BrowserTab[];
  scope: Readonly<Record<string, string>>;
  ready: boolean;
  onOpen: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onNew: () => void;
}) {
  const visible = usePageVisible();
  return (
    <div data-tab-previews="" role="region" aria-label={t("browser.previews.label")} className="absolute inset-0 z-30 overflow-y-auto bg-card p-3">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
        {tabs.map((tab) => (
          <PreviewCard key={tab.tabId} botId={botId} tab={tab} scope={scope} live={visible && ready} ready={ready} onOpen={() => onOpen(tab.tabId)} onClose={() => onClose(tab.tabId)} />
        ))}
        <button type="button" disabled={!ready} onClick={onNew} className="flex aspect-[16/10] items-center justify-center gap-1.5 rounded-xl border border-dashed border-hairline/70 text-[12px] text-ink-secondary hover:bg-inset disabled:opacity-40">
          <Plus size={14} aria-hidden="true" />{t("browser.panel.newTab")}
        </button>
      </div>
    </div>
  );
}
