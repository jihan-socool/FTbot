import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CircleCheck, Loader2, Smartphone, TriangleAlert, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";

import type { InboundAccountView, TikTokLogin, TikTokLoginAnswer, TikTokLoginFailure, TikTokLoginMethod } from "../../../shared/inbound-events";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { loadInbound, useInbound } from "@/lib/inbound";
import type { LocaleKey } from "@/locales";
import { api, ApiError } from "@/state/api";
import { crmProblem, FIELD } from "../crm/crm-labels";

const PATH = "/api/inbound/tiktok-login";
const METHOD: Record<TikTokLoginMethod["kind"], LocaleKey> = { sms: "messages.login.method.sms", email: "messages.login.method.email", password: "messages.login.method.password" };
const FAILURE: Record<TikTokLoginFailure, LocaleKey> = {
  download: "messages.login.failed.download", unsupported: "messages.login.failed.unsupported", "no-code": "messages.login.failed.noCode", refused: "messages.login.failed.refused",
  verification: "messages.login.failed.verification", "other-account": "messages.login.failed.otherAccount", "no-account": "messages.login.failed.noAccount", stopped: "messages.login.failed.stopped", unexpected: "messages.login.failed.unexpected",
};

/** One sign-in on the server for as long as this is open; `restart` ends it and begins another. */
function useTikTokLogin(account: string | undefined) {
  const { revision } = useInbound();
  const [attempt, setAttempt] = useState(0), [login, setLogin] = useState<TikTokLogin | null>(null), [problem, setProblem] = useState("");
  const id = login?.id;

  useEffect(() => {
    let open = true, mine: string | null = null;
    const end = () => { if (mine) void api(`${PATH}/${mine}`, { method: "DELETE" }).catch(() => {}); };
    api<TikTokLogin>(PATH, { method: "POST", body: JSON.stringify(account ? { account } : {}) }).then((begun) => {
      mine = begun.id;
      if (open) setLogin(begun); else end();
    }, (error) => { if (open) setProblem(crmProblem(error)); });
    return () => { open = false; end(); };
  }, [account, attempt]);

  useEffect(() => {
    if (!id) return;
    let latest = true;
    api<TikTokLogin>(`${PATH}/${id}`).then(
      (next) => { if (latest) setLogin((now) => (now?.id === id ? next : now)); },
      (error) => { if (latest && error instanceof ApiError && error.status === 404) setLogin((now) => (now?.id === id ? { id, state: "expired" } : now)); },
    );
    return () => { latest = false; };
  }, [id, revision]);

  return {
    login, problem,
    restart() { setLogin(null); setProblem(""); setAttempt((count) => count + 1); },
    async answer(given: TikTokLoginAnswer) {
      try { setLogin(await api<TikTokLogin>(`${PATH}/${id}/answer`, { method: "POST", body: JSON.stringify(given) })); } catch (error) { setProblem(crmProblem(error)); }
    },
  };
}

/** Signs in to a TikTok account by its code: to `again`, or to whichever account scans it. */
export function TikTokLoginDialog({ again, onClose }: { again?: InboundAccountView; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useModalDialog(ref, onClose);
  const { login, problem, restart, answer } = useTikTokLogin(again?.id);
  const step = problem ? "problem" : login ? (login.state === "verify" ? `verify-${login.ask}` : login.state) : "preparing";
  useEffect(() => { if (!ref.current?.contains(document.activeElement)) ref.current?.focus(); }, [step]);

  return createPortal(
    <div className="ui-scrim fixed inset-0 z-[60] flex items-center justify-center p-4 motion-reduce:animate-none">
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="tiktok-login-title" tabIndex={-1} data-tiktok-login={step} className="ui-modal flex max-h-full w-full max-w-[400px] flex-col overflow-y-auto p-5 outline-none">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 id="tiktok-login-title" className="text-[17px] font-semibold tracking-[-0.01em] text-ink">{t(again ? "messages.login.again" : "messages.login.title")}</h2>
            {again && <p dir="auto" className="truncate text-[13px] text-ink-secondary">{again.name}</p>}
          </div>
          <button type="button" className="ui-icon-button -me-1 -mt-1" aria-label={t("common.close")} onClick={onClose}><X size={16} /></button>
        </div>
        <div className="mt-4 flex min-h-[352px] flex-col">
          <Step login={login} problem={problem} again={again} restart={restart} answer={answer} onClose={onClose} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

interface StepProps { login: TikTokLogin | null; problem: string; again?: InboundAccountView; restart: () => void; answer: (given: TikTokLoginAnswer) => Promise<void>; onClose: () => void }

function Step({ login, problem, again, restart, answer, onClose }: StepProps) {
  if (problem) return <Failed text={problem} onRetry={restart} onClose={onClose} />;
  if (!login || login.state === "preparing") {
    return <Notice icon={<Spinner />} title={t("messages.login.preparing")} text={login?.fetching ? t("messages.login.fetching") : undefined}><Cancel onClose={onClose} /></Notice>;
  }
  switch (login.state) {
    case "scan": case "expired": return <Code qr={login.state === "scan" ? login.qr : null} restart={restart} onClose={onClose} />;
    case "confirm": return <Notice icon={<Smartphone size={28} />} title={t("messages.login.confirm")} text={t("messages.login.confirmHow")}><Cancel onClose={onClose} /></Notice>;
    case "checking": return <Notice icon={<Spinner />} title={t("messages.login.checking")}><Cancel onClose={onClose} /></Notice>;
    case "verify": return <Verify key={login.ask} login={login} answer={answer} onClose={onClose} />;
    case "connected": return <Connected login={login} onClose={onClose} />;
    case "failed": return <Failed text={t(FAILURE[login.why], { name: login.username || "?", account: again?.name ?? "" })} onRetry={login.why === "unsupported" ? undefined : restart} onClose={onClose} />;
  }
}

const Spinner = () => <Loader2 size={28} className="motion-safe:animate-spin" />;
const Cancel = ({ onClose }: { onClose: () => void }) => <button type="button" className="ui-button" onClick={onClose}>{t("common.cancel")}</button>;
const Actions = ({ children }: { children: ReactNode }) => <div className="mt-auto flex flex-wrap justify-end gap-2 pt-5">{children}</div>;

function Notice({ icon, title, text, children }: { icon: ReactNode; title: string; text?: string; children: ReactNode }) {
  return (
    <>
      <div role="status" className="my-auto flex flex-col items-center gap-3 px-4 text-center">
        <span aria-hidden="true" className="text-ink-secondary">{icon}</span>
        <p dir="auto" className="text-[15px] font-medium text-ink">{title}</p>
        {text && <p className="text-[13px] leading-[18px] text-ink-secondary">{text}</p>}
      </div>
      <Actions>{children}</Actions>
    </>
  );
}

function Failed({ text, onRetry, onClose }: { text: string; onRetry?: () => void; onClose: () => void }) {
  return (
    <Notice icon={<TriangleAlert size={28} className="text-warning" />} title={t("messages.login.failed")} text={text}>
      <Cancel onClose={onClose} />
      {onRetry && <button type="button" className="ui-button ui-button-primary" onClick={onRetry}>{t("common.tryAgain")}</button>}
    </Notice>
  );
}

function Code({ qr, restart, onClose }: { qr: string | null; restart: () => void; onClose: () => void }) {
  return (
    <>
      {qr ? (
        <div role="img" aria-label={t("messages.login.codeLabel")} className="self-center rounded-2xl bg-white p-3">
          <QRCodeSVG value={qr} size={192} level="M" marginSize={1} bgColor="#ffffff" fgColor="#111111" />
        </div>
      ) : (
        <div className="flex size-[216px] items-center justify-center self-center rounded-2xl border border-hairline">
          <button type="button" className="ui-button ui-button-primary" onClick={restart}>{t("messages.login.newCode")}</button>
        </div>
      )}
      <p role="status" className="mt-4 text-center text-[15px] font-medium text-ink">{t(qr ? "messages.login.scan" : "messages.login.expired")}</p>
      <p className="mt-1 text-center text-[13px] leading-[18px] text-ink-secondary">{t(qr ? "messages.login.scanHow" : "messages.login.expiredHow")}</p>
      <p className="mt-4 border-t border-hairline pt-3 text-[12px] leading-4 text-ink-tertiary">{t("messages.login.risk")}</p>
      <Actions>
        {qr && <button type="button" className="ui-button" onClick={restart}>{t("messages.login.newCode")}</button>}
        <Cancel onClose={onClose} />
      </Actions>
    </>
  );
}

function Verify({ login, answer, onClose }: { login: Extract<TikTokLogin, { state: "verify" }>; answer: StepProps["answer"]; onClose: () => void }) {
  const [value, setValue] = useState("");
  const heading = <p role="status" className="text-[15px] font-medium text-ink">{t("messages.login.verify")}</p>;
  if (login.ask === "method") {
    return (
      <>
        {heading}
        <p className="mt-1 text-[13px] leading-[18px] text-ink-secondary">{t("messages.login.verifyHow")}</p>
        <ul className="mt-4 flex flex-col gap-2">
          {login.methods.map((method, index) => (
            <li key={`${method.kind}-${method.to}`}>
              <button type="button" disabled={method.limited} className="flex w-full flex-col rounded-xl border border-hairline px-4 py-3 text-start text-[13px] text-ink enabled:hover:bg-ink/[0.05] disabled:opacity-50" onClick={() => void answer({ method: index })}>
                {t(METHOD[method.kind])}
                {(method.to || method.limited) && <span className="text-[12px] text-ink-tertiary">{method.limited ? t("messages.login.method.limited") : <bdi>{method.to}</bdi>}</span>}
              </button>
            </li>
          ))}
        </ul>
        <Actions><Cancel onClose={onClose} /></Actions>
      </>
    );
  }
  const code = login.ask === "code";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void answer(code ? { code: value } : { password: value });
  };
  return (
    <form className="flex flex-1 flex-col" onSubmit={submit}>
      {heading}
      <label className="mt-4 block text-[12px] text-ink-secondary">{code ? t("messages.login.code", { to: login.to }) : t("messages.login.password")}
        <input autoFocus required value={value} onChange={(event) => setValue(code ? event.target.value.replace(/\s/g, "") : event.target.value)} {...(code ? { inputMode: "numeric", autoComplete: "one-time-code", pattern: "[0-9A-Za-z]{4,10}" } : { type: "password", autoComplete: "off", maxLength: 200 })} className={cn(FIELD, "mt-1")} />
      </label>
      {code ? <button type="button" className="ui-button ui-button-sm mt-3 self-start" onClick={() => void answer({ resend: true })}>{t("messages.login.resend")}</button>
        : <p className="mt-2 text-[12px] leading-4 text-ink-tertiary">{t("messages.login.passwordHint")}</p>}
      <Actions>
        <Cancel onClose={onClose} />
        <button type="submit" className="ui-button ui-button-primary" disabled={!value}>{t("messages.login.continue")}</button>
      </Actions>
    </form>
  );
}

function Connected({ login, onClose }: { login: Extract<TikTokLogin, { state: "connected" }>; onClose: () => void }) {
  const { overview } = useInbound();
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const running = overview?.accounts.find((one) => one.id === login.account)?.state === "running";
  const start = async () => {
    setBusy(true);
    try {
      await api(`/api/inbound/accounts/${login.account}/start`, { method: "POST", body: "{}" });
      void loadInbound();
      onClose();
    } catch (error) {
      setProblem(crmProblem(error));
      setBusy(false);
    }
  };
  return (
    <>
      <div role="status" className="my-auto flex flex-col items-center gap-1 px-4 text-center">
        <CircleCheck aria-hidden="true" size={28} className="mb-2 text-success" />
        <p className="text-[15px] font-medium text-ink">{t("messages.login.connected")}</p>
        <p dir="auto" className="max-w-full truncate text-[13px] text-ink">{login.name}</p>
        {login.username && <p dir="ltr" className="max-w-full truncate text-[12px] text-ink-tertiary">@{login.username}</p>}
        <p className="mt-2 text-[13px] leading-[18px] text-ink-secondary">{t(running ? "messages.login.connectedRunning" : login.known ? "messages.login.connectedKnown" : "messages.login.connectedNew")}</p>
        {problem && <p role="alert" className="text-[12px] text-danger">{problem}</p>}
      </div>
      <Actions>
        <button type="button" className={cn("ui-button", running && "ui-button-primary")} onClick={onClose}>{t("common.done")}</button>
        {!running && <button type="button" className="ui-button ui-button-primary" disabled={busy} onClick={() => void start()}>{t("messages.channels.start")}</button>}
      </Actions>
    </>
  );
}
