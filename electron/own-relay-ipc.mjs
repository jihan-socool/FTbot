// The Settings side of the relay of this computer's own: what `ftbot relay use`, `status` and `off` do, for the renderer.
// The renderer gets the public relay.env line, never the key. A change applies at the next relay grant, which priming
// asks for now, so the running connection moves without a restart. Turning off also closes what runs through the relay.
import { normalizeOwnRelayHosts, ownRelayKey, ownRelayServerSetting, readOwnRelayHosts, readOwnRelaySettings, removeOwnRelayHosts, writeOwnRelayHosts } from "./own-relay.mjs";
import { checkRelayCandidate, relayTestReport } from "./relay-check.mjs";

const problemOf = (error) => (["hostname", "count", "qr"].includes(error?.problem) ? error.problem : "hostname");
const hostsOf = (value) => (Array.isArray(value) ? value.map(String) : []);

/** The handlers for each `companion:relay-*` channel. `e2e` returns the running end-to-end service, or null. */
export function ownRelayHandlers({ dataDir, e2e, state, check = checkRelayCandidate, report = relayTestReport }) {
  const view = () => ({ ...readOwnRelaySettings(dataDir()), serverSetting: ownRelayServerSetting(dataDir()) });
  const changed = async () => {
    await e2e()?.prime().catch(() => {});
    return view();
  };
  return {
    "companion:relay-test": () => report({ e2e: e2e(), ownHosts: () => readOwnRelayHosts(dataDir()), state }),
    "companion:relay-settings": () => view(),
    // Checks addresses not saved yet; it changes nothing, whatever it finds.
    "companion:relay-check": async (_event, hosts) => {
      let checked;
      try {
        checked = normalizeOwnRelayHosts(hostsOf(hosts));
      } catch (error) {
        return { invalid: problemOf(error) };
      }
      const key = ownRelayKey(dataDir());
      return { hosts: await Promise.all(checked.map((host) => check(host, key))) };
    },
    "companion:relay-save": async (_event, hosts) => {
      try {
        writeOwnRelayHosts(dataDir(), hostsOf(hosts));
      } catch (error) {
        return { ...view(), invalid: problemOf(error) };
      }
      return changed();
    },
    "companion:relay-off": async () => {
      removeOwnRelayHosts(dataDir());
      await e2e()?.relayOff().catch(() => {});
      return view();
    },
  };
}
