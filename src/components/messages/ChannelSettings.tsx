import { useState, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";

import { INBOUND_LIMITS, type InboundAccountView, type InboundVideo } from "../../../shared/inbound-events";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { loadInbound } from "@/lib/inbound";
import { api } from "@/state/api";
import { crmProblem, FIELD } from "../crm/crm-labels";
import { Switch } from "../SettingsPrimitives";
import { CONNECTION_LABEL, videoName, when } from "./message-labels";
import { TikTokLoginDialog } from "./TikTokLoginDialog";

const HEADING = "mb-2 text-[17px] font-semibold tracking-[-0.01em] text-ink";
const SMALL = "ui-button ui-button-sm";
/** The number at the end of a video's address, or the number itself. */
export const videoIdFrom = (address: string): string | null => /(?:^|\/video\/)(\d{5,30})(?:[/?#]|$)/.exec(address.trim())?.[1] ?? null;

export function ChannelSettings({ accounts }: { accounts: InboundAccountView[] }) {
  const [signingIn, setSigningIn] = useState<"code" | "browser" | null>(null), [advanced, setAdvanced] = useState(false);
  return (
    <>
      <section aria-label={t("messages.channels.accounts")}>
        <h2 className={HEADING}>{t("messages.channels.accounts")}</h2>
        {accounts.length > 0 && <ul className="flex flex-col gap-3">{accounts.map((account) => <Account key={account.id} account={account} />)}</ul>}
        {accounts.length === 0 && <p className="mb-3 text-[13px] text-ink-secondary">{t("messages.channels.none")}</p>}
        <div className={cn("flex flex-wrap items-center gap-2", accounts.length > 0 && "mt-3")}>
          <button type="button" className="ui-button ui-button-primary" onClick={() => setSigningIn("code")}>{t("messages.login.title")}</button>
          <button type="button" className="ui-button" onClick={() => setSigningIn("browser")}>{t("messages.browser.title")}</button>
          <button type="button" className="ui-button" aria-expanded={advanced} aria-controls="channel-advanced" onClick={() => setAdvanced(!advanced)}>
            {t("messages.channels.advanced")}<ChevronDown size={14} aria-hidden="true" className={cn("transition-transform duration-150 motion-reduce:transition-none", advanced && "rotate-180")} />
          </button>
        </div>
        <div id="channel-advanced" hidden={!advanced}>{advanced && <AddAccount onDone={() => setAdvanced(false)} />}</div>
        {signingIn && <TikTokLoginDialog fromBrowser={signingIn === "browser"} onClose={() => setSigningIn(null)} />}
        <p className="mt-3 text-[12px] leading-4 text-ink-tertiary">{t("messages.channels.whileRunning")}</p>
      </section>
      <section aria-label={t("messages.channels.after")}>
        <h2 className={HEADING}>{t("messages.channels.after")}</h2>
        <ol className="flex list-decimal flex-col gap-1 ps-5 text-[13px] leading-[18px] text-ink-secondary">
          <li>{t("messages.channels.after.wake")}</li>
          <li>{t("messages.channels.after.decide")}</li>
          <li>{t("messages.channels.after.review")}</li>
        </ol>
      </section>
      <section aria-label={t("messages.channels.more")}>
        <h2 className={HEADING}>{t("messages.channels.more")}</h2>
        <div className="flex items-center gap-3 rounded-xl border border-hairline px-4 py-3 text-[13px]">
          <span className="min-w-0 flex-1 text-ink-secondary">{t("messages.channels.email")}</span>
          <span className="ui-chip">{t("messages.channels.planned")}</span>
        </div>
      </section>
    </>
  );
}

function Setting({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-1.5 text-[13px]">
      <span className="min-w-0 flex-1 text-ink">{label}{hint && <span className="block text-[12px] text-ink-tertiary">{hint}</span>}</span>
      {children}
    </div>
  );
}

function Account({ account }: { account: InboundAccountView }) {
  const { connection, collect, relttk } = account, running = account.state === "running", signedOut = running && connection.state === "login_required";
  const [problem, setProblem] = useState(""), [busy, setBusy] = useState(false), [removing, setRemoving] = useState(false), [signingIn, setSigningIn] = useState(false);
  const change = async (path: string, method: string, body: object = {}) => {
    setBusy(true);
    try {
      await api(`/api/inbound/accounts/${account.id}${path}`, { method, body: JSON.stringify(body) });
      setProblem("");
      void loadInbound();
      return true;
    } catch (error) {
      setProblem(crmProblem(error));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="rounded-xl border border-hairline px-4 py-3" data-channel-account={account.id}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-40 flex-1">
          <span dir="auto" className="block truncate text-[13px] font-medium text-ink">{account.name}</span>
          <span className="block truncate text-[12px] text-ink-tertiary">{account.app} · {relttk?.managed && relttk.username ? <bdi>@{relttk.username}</bdi> : account.accountId}{account.browserBot && <> · <bdi>{t("messages.browser.of", { name: account.browserBot })}</bdi></>}</span>
        </span>
        {signedOut && relttk && <button type="button" className={cn(SMALL, "ui-button-primary")} onClick={() => setSigningIn(true)}>{t("messages.login.againButton")}</button>}
        <button type="button" className={cn(SMALL, !running && "ui-button-primary")} disabled={busy} onClick={() => void change(running ? "/pause" : "/start", "POST")}>{t(running ? "messages.channels.pause" : "messages.channels.start")}</button>
        <button type="button" className={SMALL} disabled={busy} aria-expanded={removing} onClick={() => setRemoving(!removing)}>{t("messages.channels.remove")}</button>
      </div>
      {signingIn && <TikTokLoginDialog again={account} fromBrowser={Boolean(account.browserBot)} onClose={() => setSigningIn(false)} />}
      {removing && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-ink-secondary">{t(account.browserBot === undefined ? "messages.channels.removeKeeps" : "messages.browser.removeKeeps")}
          <button type="button" className={cn(SMALL, "!text-danger")} disabled={busy} onClick={() => void change("", "DELETE")}>{t("messages.channels.remove")}</button>
        </p>
      )}
      {problem && <p role="alert" className="mt-2 text-[12px] text-danger">{problem}</p>}
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[12px] leading-4">
        <dt className="text-ink-tertiary">{t("messages.channels.connection")}</dt>
        <dd className={running && ["retrying", "login_required"].includes(connection.state) ? "text-warning" : "text-ink-secondary"}>
          {running ? t(CONNECTION_LABEL[connection.state]) : t("messages.channels.pausedKeeps")}
          {signedOut && account.browserBot && <span className="block text-ink-tertiary">{t("messages.browser.signInThere", { name: account.browserBot })}</span>}
          {connection.detail && !(signedOut && relttk?.managed) && <span dir="auto" className="block text-ink-tertiary">{connection.detail}</span>}
        </dd>
        <dt className="text-ink-tertiary">{t("messages.channels.lastSync")}</dt>
        <dd className="text-ink-secondary">{connection.lastSyncAt ? when(connection.lastSyncAt) : t("messages.never")}</dd>
        <dt className="text-ink-tertiary">{t("messages.channels.gaps")}</dt>
        <dd className={connection.gaps.length ? "text-warning" : "text-ink-secondary"}>
          {connection.gaps.length === 0 ? t("messages.channels.noGaps") : <ul>{connection.gaps.slice(0, 3).map((gap) => <li key={`${gap.from}-${gap.why}`}>{when(gap.from)} – {when(gap.to)}<span dir="auto" className="block text-ink-tertiary">{gap.why}</span></li>)}</ul>}
        </dd>
      </dl>
      <div className="mt-2 border-t border-hairline pt-2">
        <Setting label={t("messages.channels.collectDms")}><Switch checked={collect.direct_message} disabled={busy} aria-label={t("messages.channels.collectDms")} onClick={() => void change("", "PATCH", { collect: { ...collect, direct_message: !collect.direct_message } })} /></Setting>
        <Setting label={t("messages.channels.collectComments")} hint={t(account.allVideos ? "messages.channels.commentsAllHint" : "messages.channels.commentsHint")}><Switch checked={collect.comment} disabled={busy} aria-label={t("messages.channels.collectComments")} onClick={() => void change("", "PATCH", { collect: { ...collect, comment: !collect.comment } })} /></Setting>
        {collect.comment && relttk?.managed && (
          <Setting label={t("messages.channels.allVideos")} hint={account.allVideos && connection.videos !== undefined ? t("messages.channels.allVideosNow", { count: connection.videos }) : t("messages.channels.allVideosHint")}>
            <Switch checked={account.allVideos === true} disabled={busy} aria-label={t("messages.channels.allVideos")} onClick={() => void change("", "PATCH", { allVideos: !account.allVideos })} />
          </Setting>
        )}
        {collect.comment && !account.allVideos && <Videos videos={account.videos} busy={busy} onChange={(videos) => change("", "PATCH", { videos })} />}
      </div>
    </li>
  );
}

function Videos({ videos, busy, onChange }: { videos: InboundVideo[]; busy: boolean; onChange: (videos: InboundVideo[]) => Promise<boolean> | void }) {
  const [address, setAddress] = useState(""), [title, setTitle] = useState("");
  const id = videoIdFrom(address), known = videos.some((video) => video.id === id);
  const add = async () => {
    if (!id || known) return;
    if (await onChange([...videos, { id, title: title.trim() }]) === false) return;
    setAddress(""); setTitle("");
  };
  return (
    <div className="mt-1">
      {videos.length === 0 && <p className="text-[12px] text-ink-tertiary">{t("messages.channels.noVideos")}</p>}
      <ul className="flex flex-wrap gap-2">
        {videos.map((video) => (
          <li key={video.id} className="ui-chip flex items-center gap-1" title={video.id}>
            <span dir="auto" className="max-w-52 truncate">{videoName(video)}</span>
            <button type="button" disabled={busy} aria-label={t("messages.channels.removeVideo", { name: videoName(video) })} className="text-ink-tertiary hover:text-ink" onClick={() => void onChange(videos.filter((one) => one.id !== video.id))}><X size={12} /></button>
          </li>
        ))}
      </ul>
      {videos.length < INBOUND_LIMITS.videos && (
        <div className="mt-2 flex flex-wrap gap-2">
          <input className={cn(FIELD, "min-w-48 flex-[2]")} value={address} placeholder={t("messages.channels.videoAddress")} aria-label={t("messages.channels.videoAddress")} aria-invalid={Boolean(address.trim()) && !id} onChange={(event) => setAddress(event.target.value)} />
          <input dir="auto" className={cn(FIELD, "min-w-32 flex-1")} value={title} maxLength={INBOUND_LIMITS.name} placeholder={t("messages.channels.videoTitle")} aria-label={t("messages.channels.videoTitle")} onChange={(event) => setTitle(event.target.value)} />
          <button type="button" className="ui-button ui-button-lg" disabled={busy || !id || known} onClick={() => void add()}>{t("crm.add")}</button>
        </div>
      )}
      {address.trim() && !id && <p role="alert" className="mt-1 text-[12px] text-danger">{t("messages.channels.videoWrong")}</p>}
    </div>
  );
}

function Field({ label, hint, ...input }: { label: string; hint?: string } & ComponentProps<"input">) {
  return (
    <label className="block text-[12px] text-ink-secondary">{label}
      <input {...input} className={cn(FIELD, "mt-1")} />
      {hint && <span className="mt-1 block text-ink-tertiary">{hint}</span>}
    </label>
  );
}

/** Reads an account through a ReLttk the owner already runs and signed in to on this computer; added paused. */
function AddAccount({ onDone }: { onDone: () => void }) {
  const [problem, setProblem] = useState(""), [busy, setBusy] = useState(false);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const field = (name: string) => String(new FormData(event.currentTarget).get(name) ?? "").trim();
    const input = { source: "relttk", name: field("name"), accountId: field("accountId"), token: field("token"), relttk: { port: Number(field("port")), session: field("session") } };
    setBusy(true);
    try {
      await api("/api/inbound/accounts", { method: "PUT", body: JSON.stringify(input) });
      void loadInbound();
      onDone();
    } catch (error) {
      setProblem(crmProblem(error));
      setBusy(false);
    }
  };
  return (
    <form className="mt-3 flex flex-col gap-3 rounded-xl border border-hairline p-4" onSubmit={(event) => void save(event)}>
      <h3 className="text-[13px] font-medium text-ink">{t("messages.channels.byHand")}</h3>
      <p className="text-[13px] leading-[18px] text-ink-secondary">{t("messages.channels.risk")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="name" required maxLength={INBOUND_LIMITS.name} label={t("messages.channels.field.name")} />
        <Field name="accountId" required inputMode="numeric" pattern="\d+" label={t("messages.channels.field.id")} hint={t("messages.channels.field.idHint")} />
        <Field name="session" required label={t("messages.channels.field.session")} />
        <Field name="port" required type="number" min={1} max={65535} defaultValue={3102} label={t("messages.channels.field.port")} />
        <Field name="token" required type="password" autoComplete="off" label={t("messages.channels.field.token")} hint={t("messages.channels.field.tokenHint")} />
      </div>
      {problem && <p role="alert" className="text-[12px] text-danger">{problem}</p>}
      <div className="flex gap-2">
        <button type="submit" className="ui-button ui-button-primary" disabled={busy}>{t("messages.channels.addPaused")}</button>
        <button type="button" className="ui-button" onClick={onDone}>{t("common.cancel")}</button>
      </div>
    </form>
  );
}
