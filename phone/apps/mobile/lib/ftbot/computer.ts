import { clearSessionToken } from "../api/session";
import { setPaired } from "./presence";
import { FtbotClient, pairWithLink } from "./client";
import type { ConnectionStatus } from "./core/connection";
import type * as NativeSocket from "../../modules/ftbot-socket";
import { followComputer, resetLive } from "./live";
import { clearPairing, loadPairing, type Pairing, savePairing } from "./pairing-store";

let client: FtbotClient | null = null;
let status: ConnectionStatus | null = null;
let loaded: Promise<FtbotClient | null> | undefined;
let checked = false;
let stopWatching: (() => void) | undefined;
const listeners = new Set<() => void>();

/** Loaded on first use: the native modules do not exist outside the app. */
const nativeSocket = (): typeof NativeSocket => require("../../modules/ftbot-socket");
const appState = (): typeof import("react-native").AppState => require("react-native").AppState;
const forgetAttachmentFiles = () => (require("./attachment-files") as typeof import("./attachment-files")).forgetAttachmentFiles();

function publish() {
  setPaired(client !== null);
  for (const listener of listeners) listener();
}

function watchDevice(current: FtbotClient) {
  let path: string | null = null;
  const network = nativeSocket().watchNetwork((next) => {
    const key = `${next.online}:${next.wifi}:${next.cellular}`;
    const changed = path !== null && path !== key;
    path = key;
    if (changed && next.online) current.connection.networkChanged();
  });
  const foreground = appState().addEventListener("change", (state) => {
    if (state === "active") current.connection.resume();
  });
  return () => {
    network();
    foreground.remove();
  };
}

let stopFollowing: (() => void) | undefined;

function stopClient() {
  stopFollowing?.();
  stopFollowing = undefined;
  stopWatching?.();
  stopWatching = undefined;
  client?.stop();
  resetLive();
}

function connect(pairing: Pairing): FtbotClient {
  stopClient();
  const next = new FtbotClient(pairing, nativeSocket().nativeSocketFactory, (changed) => {
    if (client !== next) return;
    status = changed;
    publish();
    if (changed.kind === "stopped" && changed.reason === "removed") {
      void forgetComputer().then(() => clearSessionToken());
    }
  });
  client = next;
  status = null;
  stopWatching = watchDevice(next);
  next.start();
  stopFollowing = followComputer(next);
  publish();
  return next;
}

export function loadComputer(): Promise<FtbotClient | null> {
  if (client || checked) return Promise.resolve(client);
  loaded ??= loadPairing()
    .then((pairing) => {
      checked = true;
      return pairing && !client ? connect(pairing) : client;
    })
    .catch(() => null)
    .finally(() => {
      loaded = undefined;
    });
  return loaded;
}

export async function adoptPairing(pairing: Pairing): Promise<void> {
  forgetAttachmentFiles();
  await savePairing(pairing);
  connect(pairing);
}

export async function forgetComputer(): Promise<void> {
  stopClient();
  client = null;
  status = null;
  await clearPairing();
  forgetAttachmentFiles();
  publish();
}

export const pairComputer = (link: string, deviceName: string) =>
  pairWithLink(link, deviceName, nativeSocket().nativeSocketFactory);

export const currentComputer = () => client;
export const computerStatus = () => status;

export function subscribeComputer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
