import { useLingui } from "@lingui/react/macro";
import { useSyncExternalStore } from "react";
import { computerStatus, currentComputer, subscribeComputer } from "../ftbot/computer";
import { computerKey } from "../ftbot/pairing-store";

export function useComputerLink() {
  const { t } = useLingui();
  const status = useSyncExternalStore(subscribeComputer, computerStatus, computerStatus);
  const pairing = currentComputer()?.pairing;
  const online = status?.kind === "open";
  const unreachable = status?.kind === "stopped" || (status?.kind === "waiting" && status.offline);
  return {
    name: pairing?.name ?? "",
    key: pairing ? computerKey(pairing) : null,
    online,
    label: online ? t`Connected` : unreachable ? t`Offline` : t`Connecting…`,
  };
}
