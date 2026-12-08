import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertTriangle, Check, Loader2, Monitor, MousePointer2, RotateCw, Shield } from "lucide-react";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { macCuaPermissionMessage, missingMacCuaPermissions, type MacCuaPermission } from "@/lib/mac-cua-permissions";
import { NotNowButton } from "./NoticeCard";
import { SettingsLook } from "./SettingsPrimitives";
import { t } from "@/lib/i18n";

let hiddenUntilRelaunch = false;
const hiddenListeners = new Set<() => void>();
const subscribeHidden = (listener: () => void) => { hiddenListeners.add(listener); return () => { hiddenListeners.delete(listener); }; };
const readHidden = () => hiddenUntilRelaunch;

export function hideMacLocalControlUntilRelaunch() {
  hiddenUntilRelaunch = true;
  for (const listener of hiddenListeners) listener();
}

export async function openMacControlSettings(
  open: (pane: "accessibility" | "screen") => Promise<void> | undefined = (pane) => window.ogb?.permOpenSettings?.(pane),
) {
  await open("accessibility");
  if (hiddenUntilRelaunch) return;
  await open("screen");
}

export const MAC_PERMISSION_POLL_MS = 1_000;
const CONTROL_PERMISSIONS: readonly MacCuaPermission[] = ["accessibility", "screen"];
type ControlStatus = { accessibility: boolean; screen: boolean } | null;
export type MacPermissionRowState = "allowed" | "restart" | "missing";

/** `status` is what macOS says now (undefined before the first read, null without one); `driverMissing` is what the
 * computer-control driver found missing when it started in this process. */
export function macPermissionRowState(permission: MacCuaPermission, status: ControlStatus | undefined, driverMissing: readonly MacCuaPermission[]): MacPermissionRowState {
  const missingAtStart = driverMissing.includes(permission);
  const now = status?.[permission];
  if (now === true) return missingAtStart ? "restart" : "allowed";
  if (now === false || missingAtStart) return "missing";
  return "allowed";
}

function useMacControlPermissions(active: boolean): ControlStatus | undefined {
  const [status, setStatus] = useState<ControlStatus | undefined>(undefined);
  useEffect(() => {
    const read = window.ogb?.permControlStatus;
    if (!active || !read) return;
    let live = true;
    let reading = false;
    const poll = () => {
      if (reading || document.visibilityState === "hidden") return;
      reading = true;
      void read().then((next) => {
        if (live) setStatus((prev) => (prev && next && prev.accessibility === next.accessibility && prev.screen === next.screen ? prev : next));
      }, () => {}).finally(() => { reading = false; });
    };
    poll();
    const timer = setInterval(poll, MAC_PERMISSION_POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [active]);
  return status;
}

function MacPermissionRows({ status, driverMissing, onGranted }: {
  status: ControlStatus | undefined;
  driverMissing: readonly MacCuaPermission[];
  onGranted: () => void;
}) {
  const [opened, setOpened] = useState<Partial<Record<MacCuaPermission, boolean>>>({});
  const [relaunching, setRelaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previous = useRef(status);
  const rows = CONTROL_PERMISSIONS.map((permission) => ({ permission, state: macPermissionRowState(permission, status, driverMissing) }));
  const screenMaybeOn = opened.screen === true && rows.some((row) => row.permission === "screen" && row.state === "missing");
  const needsRestart = rows.some((row) => row.state === "restart") || screenMaybeOn;

  useEffect(() => {
    const before = previous.current;
    previous.current = status;
    if (before && status && CONTROL_PERMISSIONS.some((permission) => !before[permission] && status[permission])) onGranted();
  }, [status, onGranted]);

  const open = async (permission: MacCuaPermission) => {
    setError(null);
    setOpened((prev) => ({ ...prev, [permission]: true }));
    try {
      await window.ogb?.permOpenSettings?.(permission);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const relaunch = async () => {
    setRelaunching(true);
    setError(null);
    try {
      await window.ogb?.relaunch?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setRelaunching(false);
    }
  };

  return (
    <div data-mac-permissions="" className="flex w-full flex-col gap-2">
      <ul className="flex flex-col divide-y divide-ink/10 overflow-hidden rounded-lg border border-ink/10">
        {rows.map(({ permission, state }) => {
          const Icon = permission === "screen" ? Monitor : MousePointer2;
          const title = t(permission === "screen" ? "computer.mac.permission.screenTitle" : "computer.mac.permission.accessibilityTitle");
          const detail = permission === "screen" && screenMaybeOn
            ? t("computer.mac.permission.screenRestartHint")
            : t(permission === "screen" ? "computer.mac.permission.screenDetail" : "computer.mac.permission.accessibilityDetail");
          return (
            <li key={permission} data-permission={permission} data-state={state} className="flex items-center gap-3 px-3 py-2">
              <Icon size={16} aria-hidden="true" className="shrink-0 text-ink-secondary" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium leading-5 text-ink">{title}</div>
                <p className="text-[12px] leading-4 text-ink-secondary">{detail}</p>
              </div>
              {state === "allowed" && (
                <span className="inline-flex shrink-0 items-center gap-1 text-[12px] text-success">
                  <Check size={13} aria-hidden="true" />{t("computer.mac.permission.allowed")}
                </span>
              )}
              {state === "restart" && (
                <span className="inline-flex shrink-0 items-center gap-1 text-[12px] text-warning">
                  <RotateCw size={13} aria-hidden="true" />{t("computer.mac.permission.restartRow")}
                </span>
              )}
              {state === "missing" && (
                <button
                  type="button"
                  onClick={() => void open(permission)}
                  aria-label={t("computer.mac.permission.allowLabel", { permission: title })}
                  className="ui-button ui-button-sm ui-button-primary shrink-0 rounded-full"
                >
                  {t("computer.mac.permission.allow")}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {needsRestart && (
        <div role="status" className="flex items-start gap-3 rounded-lg border border-warning/25 bg-warning/10 px-3 py-2">
          <RotateCw size={15} aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium leading-5 text-ink">{t("computer.mac.permission.restartTitle")}</div>
            <p className="text-[12px] leading-4 text-ink-secondary">{t("computer.mac.permission.restartDetail")}</p>
          </div>
          <button type="button" onClick={() => void relaunch()} disabled={relaunching} className="ui-button ui-button-sm ui-button-primary shrink-0 rounded-full">
            {t("computer.mac.permission.relaunch")}
          </button>
        </div>
      )}
      {error && <p role="alert" className="text-[12px] leading-4 text-danger">{error}</p>}
    </div>
  );
}

export function MacLocalControl() {
  const { capabilities } = useDesktopCapabilities();
  const hidden = useSyncExternalStore(subscribeHidden, readHidden, readHidden);
  const reason = capabilities.localComputer.available ? null : capabilities.localComputer.message;
  const driverMissing = missingMacCuaPermissions(reason);
  const permissionMessage = macCuaPermissionMessage(driverMissing);
  const [pending, setPending] = useState(false);
  const [awaitingGrant, setAwaitingGrant] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settings = useContext(SettingsLook);

  const retry = useCallback(async () => {
    setPending(true);
    setError(null);
    try {
      await window.ogb?.localControl?.retry();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPending(false);
    }
  }, []);
  const retryOnGrant = useCallback(() => void retry(), [retry]);
  const onThisMac = capabilities.host.platform === "darwin"
    && capabilities.localComputer.reasonCode !== "remote-server"
    && capabilities.localComputer.reasonCode !== "macos-version-unsupported";
  const status = useMacControlPermissions(onThisMac && !capabilities.localComputer.available && !hidden);
  const showRows = permissionMessage !== null || (status != null && (!status.accessibility || !status.screen));
  const rows = showRows ? <MacPermissionRows status={status} driverMissing={driverMissing} onGranted={retryOnGrant} /> : null;

  const openSettings = async () => {
    setError(null);
    setAwaitingGrant(true);
    try {
      await openMacControlSettings();
    } catch (reason) {
      setAwaitingGrant(false);
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  useEffect(() => {
    if (!awaitingGrant || hidden) return;
    let used = false;
    const onFocus = () => {
      if (used) return;
      if (document.visibilityState !== "visible") return;
      used = true;
      setAwaitingGrant(false);
      void retry();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [awaitingGrant, hidden]);

  if (!onThisMac || capabilities.localComputer.available || hidden) return null;

  if (settings) {
    // In Settings: an ordinary row. A 16 px warning mark, the title, its reason, and one primary; Retry and Not now quiet.
    return (
      <section data-mac-control="" className="flex items-start gap-3">
        <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-warning" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="text-[14px] leading-5 text-ink">{t("computer.mac.allowTitle")}</div>
          <p className="text-[12px] leading-4 text-ink-secondary">{permissionMessage ?? t("computer.mac.permission.generic")}</p>
          {error && <p role="alert" className="text-[12px] leading-4 text-danger">{error}</p>}
          {rows && <div className="mt-1">{rows}</div>}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {!rows && (
              <button type="button" onClick={() => void openSettings()} disabled={pending} className="ui-button ui-button-md ui-button-primary rounded-full">
                {t("computer.mac.openSystemSettings")}
              </button>
            )}
            <button type="button" onClick={() => void retry()} disabled={pending} className="settings-quiet cursor-pointer">{t("commandAllowlist.retry")}</button>
            {!pending && <button type="button" onClick={hideMacLocalControlUntilRelaunch} className="settings-quiet cursor-pointer">{t("phone.intro.notNow")}</button>}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="mt-4 rounded-xl border border-warning/25 bg-warning/10 p-4">
      <div className="flex items-start gap-3">
        <Shield size={16} className="mt-0.5 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-ink">{t("computer.mac.allowTitle")}</div>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-secondary">
            {permissionMessage ?? t("computer.mac.permission.generic")}
          </p>
          {reason && <details className="mt-2 text-[12px] text-ink-secondary"><summary className="cursor-pointer">{t("computer.mac.permission.driverDetail")}</summary><p className="mt-1 break-words">{reason}</p></details>}
          {error && (
            <div className="mt-2 flex gap-1.5 text-[12px] text-danger">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {rows && <div className="mt-3">{rows}</div>}
          <div className="mt-3 flex flex-wrap gap-2">
            {!rows && (
              <button
                type="button"
                onClick={() => void openSettings()}
                disabled={pending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-white hover:brightness-110 disabled:opacity-50"
              >
                {t("computer.mac.openSystemSettings")}
              </button>
            )}
            <button
              type="button"
              onClick={() => void retry()}
              disabled={pending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline/50 px-3 py-1.5 text-[13px] font-medium text-ink hover:bg-raised disabled:opacity-50"
            >
              {pending && <Loader2 size={13} className="animate-spin" />}
              {t("commandAllowlist.retry")}
            </button>
            {!pending && <NotNowButton onClick={hideMacLocalControlUntilRelaunch} />}
          </div>
        </div>
      </div>
    </section>
  );
}
