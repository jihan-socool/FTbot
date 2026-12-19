import { productName } from "./brand";
import type { CompanionState, RelayCandidateCheck, RelayHealth, RelayHostCheck } from "./companion-types";
import { t } from "./i18n";

/** The four things a working relay needs, checked apart, in order: this computer reaches the address (a TLS handshake),
 * the address answers as a relay (/healthz), the relay accepts this computer's key, and a phone has an encrypted
 * session through it. "unverified" is no evidence either way, never a pass. */
export type RelayStageId = "reach" | "relay" | "key" | "phone";
export type RelayStageResult = "ok" | "failed" | "pending" | "unverified";
export interface RelayStage {
  id: RelayStageId;
  result: RelayStageResult;
  detail: string;
}

const skipped = (id: RelayStageId): RelayStage => ({ id, result: "unverified", detail: t("relay.settings.skipped") });

function reachStage(check: RelayHostCheck | undefined): RelayStage {
  if (!check) return { id: "reach", result: "unverified", detail: t("relay.settings.notVerified") };
  return check.ok
    ? { id: "reach", result: "ok", detail: t("relay.settings.handshake", { ms: String(check.ms ?? 0) }) }
    : { id: "reach", result: "failed", detail: t(`relay.settings.problem.${check.problem ?? "failed"}`) };
}

function healthStage(health: RelayHealth | null | undefined): RelayStage {
  if (!health) return skipped("relay");
  if (health.ok) return { id: "relay", result: "ok", detail: t("relay.settings.health.ok", { node: health.node ?? "" }) };
  return { id: "relay", result: "failed", detail: t(`relay.settings.health.${health.problem ?? "unreachable"}`, { app: productName() }) };
}

/** An address not saved yet. Only its own probe counts: what the running connection does says nothing about it. */
export function candidateStages(check: RelayCandidateCheck): RelayStage[] {
  const key: RelayStage = !check.key
    ? skipped("key")
    : check.key.ok
      ? { id: "key", result: "ok", detail: t("relay.settings.accept.ok") }
      : { id: "key", result: "failed", detail: t(`relay.settings.accept.${check.key.problem ?? "failed"}`) };
  return [
    reachStage(check.reach),
    check.reach.ok ? healthStage(check.relay) : skipped("relay"),
    key,
    { id: "phone", result: "unverified", detail: t("relay.settings.phone.afterSave") },
  ];
}

export const candidatePassed = (check: RelayCandidateCheck) => check.reach.ok && check.relay?.ok === true && check.key?.ok === true;

/** A saved address. Whether the relay accepted this computer, and whether a phone is on it, come from the one live
 * connection, and count for `host` only when that connection is to `host`. */
export function savedStages(host: string, check: RelayHostCheck | undefined, state: CompanionState): RelayStage[] {
  const e2e = state.e2e?.enabled ? state.e2e : null;
  const live = e2e?.relay === "connected" && e2e.node === host;
  const key: RelayStage = live
    ? { id: "key", result: "ok", detail: t("relay.settings.accept.ok") }
    : e2e?.relayProblem === "token_refused"
      ? { id: "key", result: "failed", detail: t("relay.settings.accept.refused") }
      : e2e?.relay === "connecting"
        ? { id: "key", result: "pending", detail: t("relay.settings.accept.connecting") }
        : { id: "key", result: "unverified", detail: t("relay.settings.notVerified") };
  const connected = new Set(state.connectedDeviceIds ?? []);
  const phones = state.devices.filter((device) => connected.has(device.id));
  const phone: RelayStage = live && phones.some((device) => device.route === "relay")
    ? { id: "phone", result: "ok", detail: t("relay.settings.phone.relay") }
    : phones.some((device) => device.route === "wifi" || device.route === "tailscale")
      ? { id: "phone", result: "unverified", detail: t("relay.settings.phone.local") }
      : { id: "phone", result: "unverified", detail: t("relay.settings.phone.none") };
  return [reachStage(check), check?.ok ? healthStage(check.relay) : check ? skipped("relay") : { id: "relay", result: "unverified", detail: t("relay.settings.notVerified") }, key, phone];
}
