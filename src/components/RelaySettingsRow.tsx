import { useEffect, useState } from "react";
import { Check, Clock, Minus, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { productName } from "@/lib/brand";
import { diagnoseRemoteAccess } from "@/lib/remote-access-diagnosis";
import { candidatePassed, candidateStages, savedStages, type RelayStage } from "@/lib/relay-stages";
import type { CompanionState, OwnRelaySettings, RelayCandidateResult, RelayTestResult } from "@/lib/companion-types";
import { companionBridge, type PhoneSetupController } from "./PhoneSetupFlow";
import { remoteAccessFacts } from "./RemoteAccessCheck";
import { SETTINGS_INPUT, SettingsField, SettingsFoldRow } from "./SettingsPrimitives";

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[12px] font-medium leading-4 text-ink-secondary">{label}</span>
      <span className="text-[13px] leading-[18px] text-ink">{children}</span>
    </div>
  );
}

const STAGE_ICON = { ok: Check, failed: X, pending: Clock, unverified: Minus } as const;

function Stages({ host, stages, kind }: { host: string; stages: RelayStage[]; kind: "saved" | "candidate" }) {
  return (
    <div data-relay-host={host} data-relay-kind={kind} className="flex flex-col gap-1.5">
      <span className="break-all text-[13px] font-medium leading-[18px] text-ink">{host}</span>
      <ul className="flex flex-col gap-1.5">
        {stages.map((stage) => {
          const Icon = STAGE_ICON[stage.result];
          return (
            <li key={stage.id} data-relay-stage={stage.id} data-result={stage.result} className="flex items-start gap-2.5">
              <Icon size={14} aria-hidden="true" className={cn("mt-[3px] shrink-0",
                stage.result === "ok" ? "text-success" : stage.result === "failed" ? "text-danger" : "text-ink-tertiary")} />
              <span className="flex min-w-0 flex-col">
                <span className="text-[12px] font-medium leading-4 text-ink-secondary">{t(`relay.settings.stage.${stage.id}`)}</span>
                <span className="text-[12px] leading-4 text-ink">{stage.detail}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const parseHosts = (text: string) => text.split(/[\s,]+/).filter((host) => host.length > 0);
const sameHosts = (a: string[], b: string[]) => a.join(",") === b.join(",");

export function RelaySettingsRow({ c, state }: { c: PhoneSetupController; state: CompanionState }) {
  const bridge = companionBridge();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<OwnRelaySettings | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [candidate, setCandidate] = useState<{ text: string; result: RelayCandidateResult } | null>(null);
  const [busy, setBusy] = useState<"check" | "save" | "off" | "test" | null>(null);
  const [notice, setNotice] = useState<"saved" | "unchanged" | null>(null);
  const [result, setResult] = useState<RelayTestResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const editable = typeof bridge?.relaySettings === "function";
  useEffect(() => {
    if (open && editable) void companionBridge()?.relaySettings?.().then(setSettings, () => {});
  }, [open, editable]);
  if (!bridge?.testRelay) return null;

  const diagnosis = diagnoseRemoteAccess(remoteAccessFacts(c.account, state));
  const relayStep = diagnosis.steps.find((step) => step.id === "relay");
  const relayFailedFirst = diagnosis.steps.find((step) => step.result === "failed")?.id === "relay";
  const saved = settings?.hosts ?? (result?.own ? result.hosts.map((check) => check.host) : c.account?.ownRelay ?? []);
  const mode = settings?.mode ?? (saved.length > 0 ? "custom" : "unset");
  const setting = settings?.serverSetting ?? (saved.length > 0 ? c.account?.ownRelaySetting ?? null : null);
  const on = state.routes?.relay?.on === true && mode !== "off";
  const connected = on && state.e2e?.enabled === true && state.e2e.relay === "connected";
  const node = connected ? state.e2e?.node : null;
  const status = !on ? t("devices.route.off") : connected ? (node ? t("relay.settings.connectedVia", { node }) : t("relay.settings.connected")) : relayStep?.reason ?? "";
  const shown = saved.length > 0 ? saved : result?.hosts.map((check) => check.host) ?? [];

  const text = draft ?? saved.join(", ");
  const entered = parseHosts(text);
  const checked = candidate?.text === text ? candidate.result : null;
  const ready = checked !== null && "hosts" in checked && checked.hosts.length > 0 && checked.hosts.every(candidatePassed);
  const changing = draft !== null && !sameHosts(entered, saved);
  const previous = settings?.previous ?? [];

  const run = async (kind: "check" | "save" | "off" | "test", work: () => Promise<unknown>) => {
    setBusy(kind);
    setFailed(false);
    setNotice(null);
    try {
      await work();
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };
  const check = () => run("check", async () => setCandidate({ text, result: await bridge.checkRelay!(entered) }));
  // Saving and turning off go through the controller, which takes the companion state they lead to.
  const change = (kind: "save" | "off", call: () => Promise<OwnRelaySettings>) => run(kind, async () => {
    const next = await c.act(async (companion) => {
      const answer = await call();
      setSettings(answer);
      setNotice(answer.invalid ? "unchanged" : kind === "save" ? "saved" : null);
      if (!answer.invalid) {
        setDraft(null);
        setCandidate(null);
      }
      return companion.state();
    });
    if (!next) setFailed(true);
  });
  const test = () => run("test", async () => {
    const next = await c.act(async (companion) => {
      const answer = await companion.testRelay!();
      setResult(answer);
      return answer.state;
    });
    if (!next) setFailed(true);
  });
  const copySetting = async () => {
    if (!setting) return;
    const answer = await copyText(setting);
    if (answer !== "empty") setCopied(answer);
  };

  return (
    <SettingsFoldRow id="relay" title={t("relay.settings.title")} subtitle={t("relay.settings.subtitle")} open={open} onToggle={() => setOpen(!open)}
      value={<span data-relay-headline="" className={cn("max-w-[16rem] truncate", on && relayStep?.result === "failed" && "text-danger")}>{status}</span>}>
      <div className="flex flex-col gap-3 px-4 py-3" data-relay-settings="" data-relay-mode={mode}>
        <Line label={t("relay.settings.server")}>
          {saved.length > 0 ? (
            <span className="flex flex-col" data-relay-own="">{saved.map((host) => <span key={host} className="break-all">{host}</span>)}</span>
          ) : mode === "off" ? (
            <span data-relay-own-off="">{t("relay.settings.off")}</span>
          ) : editable ? t("relay.settings.unset") : t("relay.settings.default", { app: productName() })}
        </Line>
        {setting && (
          <Line label={t("relay.settings.key")}>
            <span className="flex flex-col gap-1.5" data-relay-key="">
              <code className="break-all font-mono text-[12px] leading-4">{setting}</code>
              <span className="text-[12px] leading-4 text-ink-secondary">{t("relay.settings.keyHint")}</span>
              <span className="flex items-center gap-2">
                <button type="button" className="ui-button" data-relay-key-copy="" onClick={() => void copySetting()}>{t("common.copy")}</button>
                <span role="status" className="text-[12px] leading-4 text-ink-secondary">
                  {copied === "copied" ? t("remote.diagnosis.copied") : copied === "failed" ? t("common.copyFailed") : ""}
                </span>
              </span>
            </span>
          </Line>
        )}
        {editable && (
          <div className="flex flex-col gap-2" data-relay-edit="">
            <SettingsField label={t("relay.settings.address")} hint={t("relay.settings.addressHint")}>
              <input type="text" value={text} placeholder="relay.example.com" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} dir="ltr"
                data-relay-address="" disabled={busy !== null} className={SETTINGS_INPUT}
                onChange={(event) => { setDraft(event.target.value); setNotice(null); }} />
            </SettingsField>
            {changing && <span data-relay-repair="" className="text-[12px] leading-4 text-ink-secondary">{t("relay.settings.repair")}</span>}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="ui-button" data-relay-check="" disabled={busy !== null || entered.length === 0} onClick={() => void check()}>
                {busy === "check" ? t("relay.settings.checking") : t("relay.settings.check")}
              </button>
              <button type="button" className="ui-button ui-button-primary" data-relay-save="" disabled={busy !== null || !ready}
                onClick={() => void change("save", () => bridge.saveRelay!(entered))}>{t("common.save")}</button>
              {mode === "custom" && (
                <button type="button" className="ui-button" data-relay-off="" disabled={busy !== null} onClick={() => void change("off", () => bridge.relayOff!())}>
                  {t("relay.settings.turnOff")}
                </button>
              )}
              {previous.length > 0 && !sameHosts(previous, entered) && (
                <button type="button" className="ui-button" data-relay-previous="" disabled={busy !== null}
                  onClick={() => { setDraft(previous.join(", ")); setCandidate(null); setNotice(null); }}>
                  {t("relay.settings.usePrevious", { host: previous.join(", ") })}
                </button>
              )}
            </div>
            {checked && "invalid" in checked && (
              <span role="alert" data-relay-invalid={checked.invalid} className="text-[12px] leading-4 text-danger">{t(`relay.settings.invalid.${checked.invalid}`)}</span>
            )}
            {checked && "hosts" in checked && (
              <div role="status" data-relay-candidate="" className="flex flex-col gap-3">
                {checked.hosts.map((host) => <Stages key={host.host} host={host.host} stages={candidateStages(host)} kind="candidate" />)}
                {!ready && <span className="text-[12px] leading-4 text-ink-secondary">{t("relay.settings.checkFirst")} {t("relay.settings.unchanged")}</span>}
              </div>
            )}
            {notice && (
              <span role="status" data-relay-notice={notice} className={cn("text-[12px] leading-4", notice === "unchanged" ? "text-danger" : "text-ink-secondary")}>
                {t(notice === "saved" ? "relay.settings.saved" : "relay.settings.unchanged")}
              </span>
            )}
          </div>
        )}
        <Line label={t("relay.settings.status")}><span data-relay-status="">{status}</span></Line>
        {on && relayStep && (
          <Line label={t("relay.settings.diagnosis")}>
            <span data-relay-diagnosis={relayStep.result}>{relayStep.reason}</span>
            {relayFailedFirst && diagnosis.next.length > 0 && (
              <ul className="mt-1 flex list-disc flex-col gap-1 ps-4 text-[12px] leading-4 text-ink-secondary">
                {diagnosis.next.map((line) => <li key={line}>{line}</li>)}
              </ul>
            )}
          </Line>
        )}
        {mode !== "off" && shown.length > 0 && (
          <div data-relay-test-result="" className="flex flex-col gap-3">
            {shown.map((host) => <Stages key={host} host={host} stages={savedStages(host, result?.hosts.find((check) => check.host === host), state)} kind="saved" />)}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="ui-button" data-relay-test="" disabled={busy !== null || c.busy || mode === "off"} onClick={() => void test()}>
            {busy === "test" ? t("relay.settings.testing") : t("relay.settings.test")}
          </button>
          {failed && <span role="alert" className="text-[12px] leading-4 text-danger">{t("relay.settings.testFailed")}</span>}
        </div>
      </div>
    </SettingsFoldRow>
  );
}
