// `ftbot relay use HOST… | status | off`: phones through a relay server of the person's own (docs/own-relay.md).
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import {
  ownRelayKey, ownRelayTokenKeys, readOwnRelayHosts, removeOwnRelayHosts, writeOwnRelayHosts,
} from "../electron/own-relay.mjs";

export interface RelayIo {
  log(line: string): void;
  error(line: string): void;
}

const consoleIo: RelayIo = { log: (line) => console.log(line), error: (line) => console.error(line) };

export const RELAY_USAGE = "relay needs one of: use HOST [HOST…], status, off";

/** `args` are the words after `relay`. 0 done, 1 no relay set up (status), 2 a usage or hostname error. */
export function runRelay(args: readonly string[], dataDir: string, io: RelayIo = consoleIo): number {
  const [action, ...hosts] = args;
  const keyLine = () => `RELAY_TOKEN_KEYS='${ownRelayTokenKeys(ownRelayKey(dataDir))}'`;
  if (action === "off" && hosts.length === 0) {
    removeOwnRelayHosts(dataDir);
    io.log("phones no longer use a relay of your own; the signing key stays, so turning it back on keeps paired phones");
    return 0;
  }
  if (action === "status" && hosts.length === 0) {
    const current = readOwnRelayHosts(dataDir);
    if (!current.length) {
      io.log("no relay of your own is set up; set one up with: ftbot relay use relay.example.com");
      return 1;
    }
    io.log(`relay: ${current.join(", ")}`);
    io.log(`relay server setting: ${keyLine()}`);
    return 0;
  }
  if (action !== "use") {
    io.error(RELAY_USAGE);
    return 2;
  }
  if (!hosts.length) {
    io.error("relay use needs your relay's hostname, such as relay.example.com");
    return 2;
  }
  let saved: string[];
  try {
    saved = writeOwnRelayHosts(dataDir, hosts);
  } catch (error) {
    io.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  io.log(`phones now reach this computer through ${saved.join(", ")}`);
  io.log("on the relay server, put this line in relay.env (the public half of this computer's key):");
  io.log(`  ${keyLine()}`);
  io.log("then turn on Anywhere for phones in the app, or restart ftbot serve --relay, and pair the phone again");
  return 0;
}

// FTbot is not on npm, and this needs nothing installed: `node server/cli-own-relay.ts use relay.example.com` from a
// checkout. The data folder is the desktop app's (electron/main.mjs desktopDataDir).
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = runRelay(process.argv.slice(2), process.env.OMB_DATA_DIR || join(homedir(), ".ftbot"));
}
