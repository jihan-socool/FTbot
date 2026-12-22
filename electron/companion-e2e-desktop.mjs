import { companionState, postCompanionMessage, setCompanionE2EHooks } from "./companion.mjs";
import { COMPANION_INSTALLATION_CREDENTIAL_FIELD, resolveCompanionControlPlaneURL } from "./companion-account-service.mjs";
import { createCompanionE2E } from "./companion-e2e.mjs";
export { deviceCounts } from "./companion-e2e.mjs";
import { createControlPlaneClient } from "./control-plane-client.mjs";
import { ownRelayGrant, readOwnRelaySettings } from "./own-relay.mjs";

const signedOut = () => Promise.reject(Object.assign(new Error("signed out"), { code: "signed_out" }));

/** The desktop app's end-to-end connection, wired to its sidecar, its account and the power monitor. The relay is the
 * person's own when `dataDir` holds one (see own-relay.mjs); otherwise it is dark in a development build unless
 * OMB_CONTROL_PLANE_URL names a control plane. One turned off stays off: no other relay takes its place. */
export function createDesktopCompanionE2E({ isPackaged, appVersion, dataDir, readCredentials, updateCredentials, powerMonitor, log, onState }) {
  let client = null;
  try {
    const baseURL = resolveCompanionControlPlaneURL({ isPackaged });
    client = baseURL ? createControlPlaneClient({ baseURL }) : null;
  } catch {
    client = null;
  }
  const relayTurnedOff = () => Boolean(dataDir) && readOwnRelaySettings(dataDir()).mode === "off";
  const e2e = createCompanionE2E({
    relayTurnedOff,
    readCredentials,
    updateCredentials,
    fetchGrant: async (devices) => {
      const own = dataDir ? ownRelayGrant(dataDir()) : null;
      if (own) return own;
      if (relayTurnedOff()) return signedOut();
      const credential = readCredentials()?.[COMPANION_INSTALLATION_CREDENTIAL_FIELD];
      return client && credential ? client.relayToken(credential, { appVersion, devices }) : signedOut();
    },
    companionState,
    post: postCompanionMessage,
    log,
    onState,
  });
  setCompanionE2EHooks({ initialMessage: () => e2e.message(), tokenRejected: e2e.tokenRejected, changed: () => void e2e.reconcile() });
  powerMonitor?.on("resume", () => e2e.resumed());
  return e2e;
}
