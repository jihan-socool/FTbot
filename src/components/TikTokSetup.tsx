import { Check, Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { openExternalLink } from "@/lib/app-links";
import { reserveConnectionPage } from "@/lib/connector-oauth";
import { t } from "@/lib/i18n";
import { completeMcpSignIn, mcpSignInLink, runMcpSignIn, type McpSignInStatus } from "@/lib/mcp-sign-in";
import { serverErrorText } from "@/lib/server-error";
import { ageText, countryText, GOAL, TIKTOK_API, whenText } from "@/lib/tiktok";
import type { LocaleKey } from "@/locales";
import { useStoreSelector } from "@/state/store-select";
import { api, ApiError } from "@/state/store";
import { TIKTOK_AGES, TIKTOK_EVERY_HOURS, TIKTOK_GOALS, TIKTOK_MAX_RUN_DAYS, type TikTokConnection, type TikTokConnectionState, type TikTokSettings, type TikTokStatus } from "../../shared/tiktok";
import { Select } from "./Select";
import { SettingsDialog } from "./settings/SettingsDialog";
import { SETTINGS_INPUT, SettingsLook, SettingRow, SettingsField, SettingsGroup, SettingsRows, StatusDot, Switch } from "./SettingsPrimitives";

const BUTTON = "ui-button ui-button-md";
/** Countries to offer; TikTok itself says for each ad account which of them its ads can reach. */
const COUNTRIES = ["AE", "AR", "AT", "AU", "BE", "BG", "BR", "CA", "CH", "CL", "CO", "CZ", "DE", "DK", "EC", "EG", "ES", "FI", "FR", "GB", "GR", "HU", "ID", "IE", "IL", "IT", "JP", "KR", "KW", "MX", "MY", "NL", "NO", "NZ", "PE", "PH", "PL", "PT", "QA", "RO", "SA", "SE", "SG", "TH", "TR", "TW", "UA", "US", "VN", "ZA"];
const STATE: Record<TikTokConnectionState, LocaleKey> = { "not-connected": "tiktok.state.notConnected", "needs-sign-in": "tiktok.state.signInAgain", connected: "apps.connected" };
const TROUBLE: Record<NonNullable<TikTokStatus["scan"]["trouble"]>, LocaleKey> = {
  "social-sign-in": "tiktok.trouble.signIn", "social-unreachable": "tiktok.trouble.unreachable", "no-main-bot": "tiktok.trouble.noMainBot", "analysis-failed": "tiktok.trouble.analysis",
};
const errorText = (cause: unknown): string => serverErrorText(cause instanceof ApiError ? cause.body : undefined, t("tiktok.error"));
type Change = (work: () => Promise<TikTokStatus>) => Promise<void>;
const post = (path: string, body?: unknown) => api<TikTokStatus>(`${TIKTOK_API}/${path}`, { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

/** The sign-in of one of the two connections, with its own waiting line and paste-back field. */
function Connection({ which, state, busy, change, subtitle }: { which: TikTokConnection; state: TikTokConnectionState; busy: boolean; change: Change; subtitle: string }) {
  const [flow, setFlow] = useState<McpSignInStatus | null>(null);
  const [callbackUrl, setCallbackUrl] = useState("");
  const running = useRef<{ controller: AbortController; complete?: (result: McpSignInStatus) => void } | null>(null);
  useEffect(() => () => running.current?.controller.abort(), []);
  const base = `${TIKTOK_API}/${which}/sign-in`;

  const connect = () => change(async () => {
    // Reserve the tab during the click, before a request uses up the browser's user activation.
    const page = reserveConnectionPage();
    const controller = new AbortController();
    running.current = { controller };
    try {
      const result = await runMcpSignIn(which, {
        api, base, signal: controller.signal, open: async (url) => { await page.open(url); },
        onStarted: (started, complete) => { if (running.current) running.current.complete = complete; setFlow(started); },
      });
      if (result.phase !== "succeeded" && result.phase !== "cancelled") throw new Error(result.message);
      return await (which === "business" && result.phase === "succeeded" ? post("check") : api<TikTokStatus>(TIKTOK_API));
    } finally {
      page.cancel();
      running.current = null;
      setFlow(null);
      setCallbackUrl("");
    }
  });
  const paste = async () => {
    if (flow?.flowId) running.current?.complete?.(await completeMcpSignIn(which, flow.flowId, callbackUrl, api, base));
  };
  const link = mcpSignInLink(flow?.authorizationUrl);

  return (
    <SettingRow title={t(which === "social" ? "tiktok.social" : "tiktok.business")} subtitle={subtitle}
      message={flow ? (
        <span role="status" className="flex flex-col gap-2">
          <span className="flex flex-wrap items-center gap-2"><Loader2 aria-hidden="true" size={12} className="animate-spin" />{t("tiktok.finishInBrowser")}
            {link && <button type="button" onClick={() => void openExternalLink(link)} className="text-accent-text hover:underline">{t("mcp.auth.openAgain")}</button>}</span>
          {flow.pasteBack && (
            <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); void paste().catch(() => undefined); }}>
              <span>{t("mcp.auth.pasteBackHint")}</span>
              <input value={callbackUrl} onChange={(event) => setCallbackUrl(event.target.value)} aria-label={t("mcp.auth.callbackUrl")} autoComplete="off" spellCheck={false} className={SETTINGS_INPUT} />
              <button type="submit" disabled={!callbackUrl.trim()} className={`${BUTTON} self-start`}>{t("mcp.auth.complete")}</button>
            </form>
          )}
        </span>
      ) : <><StatusDot tone={state === "connected" ? "success" : state === "needs-sign-in" ? "warning" : null} />{t(STATE[state])}</>}>
      {flow
        ? <button type="button" onClick={() => running.current?.controller.abort()} className={BUTTON}>{t("common.cancel")}</button>
        : state === "connected"
          ? <button type="button" disabled={busy} onClick={() => void change(() => post(`${which}/sign-out`))} className={BUTTON}>{t("connectors.disconnect")}</button>
          : <button type="button" disabled={busy} onClick={() => void connect()} className={BUTTON}>{t(state === "needs-sign-in" ? "connectors.action.reconnect" : "connectors.action.connect")}</button>}
    </SettingRow>
  );
}

function CreatorRow({ status, busy, change }: { status: TikTokStatus; busy: boolean; change: Change }) {
  const [named, setNamed] = useState<{ id: string; name: string } | null>(null);
  const [failed, setFailed] = useState<string>();
  const chosen = status.settings.creator;
  useEffect(() => {
    if (chosen) return;
    let current = true;
    api<{ creator: { id: string; name: string } | null }>(`${TIKTOK_API}/creator`)
      .then(({ creator }) => { if (current) { setNamed(creator); setFailed(creator ? undefined : t("tiktok.creatorUnknown")); } })
      .catch((cause: unknown) => { if (current) setFailed(errorText(cause)); });
    return () => { current = false; };
  }, [chosen]);
  if (chosen) return <SettingRow title={t("tiktok.account")} subtitle={chosen.name}><Check aria-label={t("tiktok.confirmed")} size={16} className="text-success" /></SettingRow>;
  return (
    <SettingRow title={t("tiktok.account")} subtitle={named ? t("tiktok.accountIs", { name: named.name }) : failed ?? t("common.checking")}>
      {named && <button type="button" disabled={busy} onClick={() => void change(() => post("creator", { id: named.id }))} className={BUTTON}>{t("tiktok.useAccount")}</button>}
    </SettingRow>
  );
}

function AdAccountRows({ status, busy, change }: { status: TikTokStatus; busy: boolean; change: Change }) {
  const [found, setFound] = useState<Array<{ id: string; name: string }> | null>(null);
  const [typed, setTyped] = useState("");
  const chosen = status.settings.advertiser;
  useEffect(() => {
    let current = true;
    api<{ advertisers: Array<{ id: string; name: string }> }>(`${TIKTOK_API}/advertisers`)
      .then(({ advertisers }) => { if (current) setFound(advertisers); }).catch(() => { if (current) setFound([]); });
    return () => { current = false; };
  }, []);
  const choose = (id: string) => void change(() => post("advertiser", { id }));
  const listed = found ?? [];
  return (
    <>
      <SettingRow title={t("tiktok.fact.adAccount")} subtitle={chosen ? `${chosen.name} (${chosen.id}), ${chosen.currency}` : found === null ? t("common.checking") : t("tiktok.chooseAdAccount")}>
        {listed.length > 0 && (
          <Select aria-label={t("tiktok.fact.adAccount")} value={listed.some((one) => one.id === chosen?.id) ? chosen!.id : ""} disabled={busy} onChange={(event) => event.target.value && choose(event.target.value)}>
            <option value="">{t("tiktok.choose")}</option>
            {listed.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
          </Select>
        )}
      </SettingRow>
      {found !== null && !listed.length && (
        <form className="flex items-end gap-2 px-4 py-3" onSubmit={(event) => { event.preventDefault(); choose(typed.trim()); }}>
          <div className="min-w-0 flex-1"><SettingsField label={t("tiktok.adAccountId")}>
            <input value={typed} onChange={(event) => setTyped(event.target.value)} inputMode="numeric" autoComplete="off" className={SETTINGS_INPUT} />
          </SettingsField></div>
          <button type="submit" disabled={busy || !typed.trim()} className={BUTTON}>{t("tiktok.use")}</button>
        </form>
      )}
    </>
  );
}

function Choices({ settings, busy, save }: { settings: TikTokSettings; busy: boolean; save: (patch: Partial<TikTokSettings>) => void }) {
  const bots = useStoreSelector((state) => state.bots);
  const zones = Intl.supportedValuesOf("timeZone");
  return (
    <SettingsGroup label={t("tiktok.choices")} description={t("tiktok.choicesNote")}>
      <SettingsRows>
        <SettingRow title={t("tiktok.goal")}>
          <Select aria-label={t("tiktok.goal")} value={settings.goal} disabled={busy} onChange={(event) => save({ goal: event.target.value as TikTokSettings["goal"] })}>
            {TIKTOK_GOALS.map((goal) => <option key={goal} value={goal}>{t(GOAL[goal])}</option>)}
          </Select>
        </SettingRow>
        <SettingRow title={t("tiktok.fact.markets")} message={settings.markets.length ? (
          <span className="flex flex-wrap gap-1.5">{settings.markets.map((code) => (
            <button key={code} type="button" disabled={busy || settings.markets.length === 1} title={t("tiktok.removeMarket", { market: countryText(code) })} aria-label={t("tiktok.removeMarket", { market: countryText(code) })}
              onClick={() => save({ markets: settings.markets.filter((one) => one !== code) })} className="ui-chip">{countryText(code)}{settings.markets.length > 1 && " ×"}</button>
          ))}</span>
        ) : t("tiktok.noMarket")}>
          <Select aria-label={t("tiktok.addMarket")} value="" disabled={busy || settings.markets.length >= 20} onChange={(event) => event.target.value && save({ markets: [...settings.markets, event.target.value] })}>
            <option value="">{t("tiktok.addMarket")}</option>
            {COUNTRIES.filter((code) => !settings.markets.includes(code)).map((code) => ({ code, name: countryText(code) })).sort((a, b) => a.name.localeCompare(b.name)).map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
          </Select>
        </SettingRow>
        <SettingRow title={t("tiktok.fact.ages")} message={(
          <span className="flex flex-wrap gap-x-3 gap-y-1.5">{TIKTOK_AGES.map((age) => {
            const on = settings.ages.includes(age);
            return <label key={age} className="flex items-center gap-1.5 text-ink"><input type="checkbox" checked={on} disabled={busy || (on && settings.ages.length === 1)}
              onChange={() => save({ ages: TIKTOK_AGES.filter((one) => (one === age ? !on : settings.ages.includes(one))) })} />{ageText(age)}</label>;
          })}</span>
        )}>{null}</SettingRow>
        <SettingRow title={t("tiktok.runLength")}>
          <Select aria-label={t("tiktok.runLength")} value={settings.runDays} disabled={busy} onChange={(event) => save({ runDays: Number(event.target.value) })}>
            {Array.from({ length: TIKTOK_MAX_RUN_DAYS }, (_, index) => index + 1).map((days) => <option key={days} value={days}>{t(days === 1 ? "tiktok.day" : "tiktok.days", { count: days })}</option>)}
          </Select>
        </SettingRow>
        <SettingRow title={t("tiktok.checkEvery")}>
          <Select aria-label={t("tiktok.checkEvery")} value={settings.everyHours} disabled={busy} onChange={(event) => save({ everyHours: Number(event.target.value) })}>
            {TIKTOK_EVERY_HOURS.map((hours) => <option key={hours} value={hours}>{t(hours === 1 ? "tiktok.hour" : "tiktok.hours", { count: hours })}</option>)}
          </Select>
        </SettingRow>
        <SettingRow title={t("tiktok.timeZone")}>
          <Select aria-label={t("tiktok.timeZone")} value={settings.timeZone} disabled={busy} onChange={(event) => save({ timeZone: event.target.value })}>
            {[...new Set([settings.timeZone, ...zones])].map((zone) => <option key={zone} value={zone}>{zone}</option>)}
          </Select>
        </SettingRow>
        <SettingRow title={t("tiktok.analyst")} subtitle={t("tiktok.analystNote")}>
          <Select aria-label={t("tiktok.analyst")} value={settings.analystBotId ?? ""} disabled={busy}
            onChange={(event) => save({ analystBotId: (event.target.value || null) as string | undefined })}>
            <option value="">{t("tiktok.mainBot")}</option>
            {bots.filter((bot) => !bot.hidden).map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
          </Select>
        </SettingRow>
      </SettingsRows>
    </SettingsGroup>
  );
}

function Setup({ status, change, busy, error, onClose }: { status: TikTokStatus; change: Change; busy: boolean; error?: string; onClose: () => void }) {
  const { settings, social, business, scan, mainBot } = status;
  const save = (patch: Partial<TikTokSettings>) => void change(() => api<TikTokStatus>(`${TIKTOK_API}/settings`, { method: "PATCH", body: JSON.stringify(patch) }));
  const ready = social.state === "connected" && settings.creator && settings.markets.length > 0 && mainBot;
  const standing = scan.trouble ? t(TROUBLE[scan.trouble]) : scan.at ? t(scan.outcome === "asked" ? "tiktok.scan.asked" : "tiktok.scan.quiet", { at: whenText(scan.at) }) : t("tiktok.scan.none");
  return (
    <SettingsDialog title={t("tiktok.title")} onClose={onClose}>
      <SettingsLook.Provider value={true}>
        <div className="flex flex-col gap-4">
          <p className="text-[13px] leading-[18px] text-ink-secondary">{t("tiktok.intro")}</p>
          {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
          <SettingsRows>
            <Connection which="social" state={social.state} busy={busy} change={change} subtitle={t("tiktok.socialNote")} />
            {social.state === "connected" && <CreatorRow status={status} busy={busy} change={change} />}
          </SettingsRows>
          <Choices settings={settings} busy={busy} save={save} />
          <SettingsRows>
            <SettingRow title={t("tiktok.watch")} subtitle={mainBot ? t("tiktok.watchNote", { bot: mainBot.name }) : t("tiktok.trouble.noMainBot")}
              message={<span role="status" className={scan.trouble && settings.on ? "text-warning" : undefined}>{ready ? standing : t("tiktok.watchNeeds")}{settings.on && scan.nextAt ? ` ${t("tiktok.scan.next", { at: whenText(scan.nextAt) })}` : ""}</span>}>
              {settings.on && <button type="button" disabled={busy} onClick={() => void change(() => post("scan"))} className={BUTTON}>{t("tiktok.checkNow")}</button>}
              <Switch aria-label={t("tiktok.watch")} checked={settings.on} disabled={busy || (!ready && !settings.on)} onClick={() => save({ on: !settings.on })} />
            </SettingRow>
          </SettingsRows>
          <SettingsRows>
            <Connection key={business.endpoint} which="business" state={business.state} busy={busy} change={change} subtitle={t("tiktok.businessNote")} />
            {business.missingTools?.length ? (
              <SettingRow title={t("tiktok.toolsMissing")} subtitle={t(business.endpoint === "layer" ? "tiktok.toolsMissingOther" : "tiktok.toolsMissingBoth", { tools: business.missingTools.join(", ") })}>
                <button type="button" disabled={busy} onClick={() => void change(() => post("endpoint", { endpoint: business.endpoint === "layer" ? "flat" : "layer" }))} className={BUTTON}>{t("tiktok.useOther")}</button>
              </SettingRow>
            ) : null}
            {business.state === "connected" && <AdAccountRows status={status} busy={busy} change={change} />}
          </SettingsRows>
          {status.dismissed.length > 0 && (
            <SettingsGroup label={t("tiktok.dismissed")}>
              <SettingsRows>{status.dismissed.map((one) => (
                <SettingRow key={one.postId} title={one.title}><button type="button" disabled={busy} onClick={() => void change(() => post("reopen", { id: one.postId }))} className={BUTTON}>{t("tiktok.reopen")}</button></SettingRow>
              ))}</SettingsRows>
            </SettingsGroup>
          )}
        </div>
      </SettingsLook.Provider>
    </SettingsDialog>
  );
}

/** The TikTok promotion card in Apps, and its setup. `onConnection`: true once a TikTok account is connected, null until
 * the server answers. It hides on a server that does not offer it. */
export function TikTokTile({ refreshKey = 0, onConnection }: { refreshKey?: number; onConnection?: (connected: boolean | null) => void }) {
  const [status, setStatus] = useState<TikTokStatus | null>(null);
  const [failed, setFailed] = useState<"hidden" | "retry" | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const load = useCallback(() => api<TikTokStatus>(TIKTOK_API).then((next) => { setStatus(next); setFailed(null); })
    .catch((cause: unknown) => setFailed(cause instanceof ApiError && (cause.status === 403 || cause.status === 404) ? "hidden" : "retry")), []);
  useEffect(() => { void load(); }, [load, refreshKey, open]);
  const connected = status ? status.social.state === "connected" : null;
  useEffect(() => { onConnection?.(connected); }, [connected, onConnection]);

  const change: Change = async (work) => {
    setBusy(true);
    setError(undefined);
    try {
      setStatus(await work());
    } catch (cause) {
      setError(errorText(cause));
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (failed === "hidden") return null;
  const description = status?.settings.on ? t("tiktok.tile.on", { name: status.settings.creator?.name ?? "" }) : t("tiktok.description");
  return (
    <div data-app-tile="tiktok" className="flex min-w-0 flex-col rounded-xl px-2 py-2 transition-colors hover:bg-raised/40">
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-inset text-[13px] font-semibold text-ink">TT</span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[14px] font-semibold leading-5 text-ink">{t("tiktok.title")}</span>
            {connected && <Check size={13} strokeWidth={2.5} className="shrink-0 text-success" aria-label={t("apps.connected")} />}
          </div>
          <p className="truncate text-[13px] leading-[18px] text-ink-secondary" title={description}>{description}</p>
        </div>
        {failed === "retry"
          ? <button type="button" onClick={() => void load()} className={`${BUTTON} ui-button-pill shrink-0`}>{t("connectors.action.retry")}</button>
          : <button type="button" disabled={!status} onClick={() => setOpen(true)} className={`${BUTTON} ui-button-pill shrink-0`}>{t(connected ? "tiktok.manage" : "tiktok.setUp")}</button>}
      </div>
      {open && status && <Setup status={status} change={change} busy={busy} {...(error ? { error } : {})} onClose={() => { setOpen(false); setError(undefined); }} />}
    </div>
  );
}
