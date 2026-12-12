import { useState } from "react";
import { Check, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { productName } from "@/lib/brand";
import { diagnoseRemoteAccess } from "@/lib/remote-access-diagnosis";
import type { CompanionState, RelayHostCheck, RelayTestResult } from "@/lib/companion-types";
import { companionBridge, type PhoneSetupController } from "./PhoneSetupFlow";
import { remoteAccessFacts } from "./RemoteAccessCheck";
import { SettingsFoldRow } from "./SettingsPrimitives";

function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[12px] font-medium leading-4 text-ink-secondary">{label}</span>
      <span className="text-[13px] leading-[18px] text-ink">{children}</span>
    </div>
  );
}

function HostResult({ check }: { check: RelayHostCheck }) {
  const Icon = check.ok ? Check : X;
  return (
    <li data-relay-host={check.host} data-result={check.ok ? "ok" : check.problem ?? "failed"} className="flex items-start gap-2.5">
      <Icon size={14} aria-hidden="true" className={cn("mt-[3px] shrink-0", check.ok ? "text-success" : "text-danger")} />
      <span className="flex min-w-0 flex-col">
        <span className="break-all text-[13px] leading-[18px] text-ink">{check.host}</span>
        <span className="text-[12px] leading-4 text-ink-secondary">
          {check.ok ? t("relay.settings.reached", { ms: String(check.ms ?? 0) }) : t(`relay.settings.problem.${check.problem ?? "failed"}`)}
        </span>
      </span>
    </li>
  );
}

export function RelaySettingsRow({ c, state }: { c: PhoneSetupController; state: CompanionState }) {
  const [open, setOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<RelayTestResult | null>(null);
  const [testFailed, setTestFailed] = useState(false);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  if (!companionBridge()?.testRelay) return null;

  const diagnosis = diagnoseRemoteAccess(remoteAccessFacts(c.account, state));
  const relayStep = diagnosis.steps.find((step) => step.id === "relay");
  const relayFailedFirst = diagnosis.steps.find((step) => step.result === "failed")?.id === "relay";
  const own = result ? (result.own ? result.hosts.map((check) => check.host) : []) : c.account?.ownRelay ?? [];
  const setting = own.length > 0 ? c.account?.ownRelaySetting ?? null : null;
  const on = state.routes?.relay?.on === true;
  const connected = on && state.e2e?.enabled === true && state.e2e.relay === "connected";
  const node = connected ? state.e2e?.node : null;
  const status = !on ? t("devices.route.off") : connected ? (node ? t("relay.settings.connectedVia", { node }) : t("relay.settings.connected")) : relayStep?.reason ?? "";

  const test = async () => {
    setTesting(true);
    setTestFailed(false);
    const next = await c.act(async (companion) => {
      const answer = await companion.testRelay!();
      setResult(answer);
      return answer.state;
    });
    if (!next) setTestFailed(true);
    setTesting(false);
  };

  const copySetting = async () => {
    if (!setting) return;
    const answer = await copyText(setting);
    if (answer !== "empty") setCopied(answer);
  };

  return (
    <SettingsFoldRow id="relay" title={t("relay.settings.title")} subtitle={t("relay.settings.subtitle")} open={open} onToggle={() => setOpen(!open)}
      value={<span data-relay-headline="" className={cn("max-w-[16rem] truncate", on && relayStep?.result === "failed" && "text-danger")}>{status}</span>}>
      <div className="flex flex-col gap-3 px-4 py-3" data-relay-settings="">
        <Line label={t("relay.settings.server")}>
          {own.length > 0 ? (
            <span className="flex flex-col" data-relay-own="">
              {own.map((host) => <span key={host} className="break-all">{host}</span>)}
              <span className="text-[12px] leading-4 text-ink-secondary">{t("relay.settings.own", { command: "ftbot relay use" })}</span>
            </span>
          ) : t("relay.settings.default", { app: productName() })}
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
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="ui-button" data-relay-test="" disabled={testing || c.busy} onClick={() => void test()}>
            {testing ? t("relay.settings.testing") : t("relay.settings.test")}
          </button>
          {testFailed && <span role="alert" className="text-[12px] leading-4 text-danger">{t("relay.settings.testFailed")}</span>}
        </div>
        {result && (
          <div role="status" data-relay-test-result="">
            {result.hosts.length === 0 ? (
              <span className="text-[12px] leading-4 text-ink-secondary">{t("relay.settings.noHosts")}</span>
            ) : (
              <ul className="flex flex-col gap-2">{result.hosts.map((check) => <HostResult key={check.host} check={check} />)}</ul>
            )}
          </div>
        )}
      </div>
    </SettingsFoldRow>
  );
}
