import { t } from "@lingui/core/macro";
import { clearSessionToken, loadSessionToken, saveSessionToken } from "../api/session";
import { setPaired } from "./presence";
import { FtbotClient, pairWithLink } from "./client";
import { ConnectionStopped, type ConnectionStatus, type StopReason } from "./core/connection";
import type * as NativeSocket from "../../modules/ftbot-socket";
import { followComputer, resetLive } from "./live";
import { reconcilePairedSession } from "./paired-session";
import { clearLockEnabled, clearPairing, loadLockEnabled, loadPairing, type Pairing, savePairing } from "./pairing-store";

let client: FtbotClient | null = null;
let status: ConnectionStatus | null = null;
let loaded: Promise<FtbotClient | null> | undefined;
let checked = false;
let removedNotice: string | null = null;
let stopWatching: (() => void) | undefined;
const listeners = new Set<() => void>();

/** Loaded on first use: the native modules do not exist outside the app. */
import { forgetDesktopLooks } from "./desktop-looks";

const nativeSocket = (): typeof NativeSocket => require("../../modules/ftbot-socket");
const appState = (): typeof import("react-native").AppState => require("react-native").AppState;
const forgetAttachmentFiles = () => (require("./attachment-files") as typeof import("./attachment-files")).forgetAttachmentFiles();
const forgetAvatarPictures = () => (require("./avatar-pictures") as typeof import("./avatar-pictures")).forgetAvatarPictures();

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
      removedNotice = stopText("removed");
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

export async function restoreComputer(): Promise<void> {
  const pairing = await reconcilePairedSession({
    loadPairing,
    loadLockEnabled,
    forgetLockedPairing,
    loadSessionToken,
    saveSessionToken,
    clearSessionToken,
  });
  checked = true;
  if (pairing && !client) connect(pairing);
  else publish();
}

async function forgetLockedPairing(): Promise<void> {
  await clearPairing();
  await clearLockEnabled();
  removedNotice = t`The earlier FTbot app kept this pairing behind Face ID, which this app does not have. Pair again to continue.`;
}

export async function adoptPairing(pairing: Pairing): Promise<void> {
  forgetAttachmentFiles();
  forgetAvatarPictures();
  forgetDesktopLooks();
  await savePairing(pairing);
  connect(pairing);
}

export async function forgetComputer(): Promise<void> {
  stopClient();
  client = null;
  status = null;
  await clearPairing();
  forgetAttachmentFiles();
  forgetAvatarPictures();
  forgetDesktopLooks();
  publish();
}

export const pairComputer = (link: string, deviceName: string) =>
  pairWithLink(link, deviceName, nativeSocket().nativeSocketFactory);

export const currentComputer = () => client;

export function takeRemovedNotice(): string | null {
  const notice = removedNotice;
  removedNotice = null;
  return notice;
}
export const computerStatus = () => status;

export function subscribeComputer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function stopText(reason: StopReason): string {
  switch (reason) {
    case "refused":
      return t`The computer no longer accepts this iPhone. Pair again from Account.`;
    case "untrusted":
      return t`This is not the computer this iPhone paired with. Pair again from Account.`;
    case "removed":
      return t`The computer removed this iPhone. Pair again to reconnect.`;
    case "stopped":
      return t`Not connected to the computer.`;
  }
}

export function explainStop(error: unknown): unknown {
  if (!(error instanceof ConnectionStopped)) {
    const aborted = error instanceof Error && error.name === "AbortError";
    if (!client || aborted || status?.kind === "open") return error;
    const name = client.pairing.name;
    return new Error(t`Can't reach ${name}. Check that the computer is awake and FTbot is open; this iPhone keeps trying.`);
  }
  const explained = new ConnectionStopped(error.reason);
  explained.message = stopText(error.reason);
  return explained;
}
