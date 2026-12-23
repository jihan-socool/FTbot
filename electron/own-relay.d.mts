// Types for own-relay.mjs as the headless server uses it (server/phone-relay.ts, server/cli.ts). Keep in step with the implementation.
import type { KeyObject } from "node:crypto";
import type { RelayGrant } from "./relay-token.mjs";

export declare const OWN_RELAY_FILE: string;
export declare const OWN_RELAY_KEY_FILE: string;
export declare const OWN_RELAY_KID: string;
export declare const MAX_OWN_RELAY_HOSTS: number;
export declare const OWN_RELAY_TOKEN_TTL_S: number;
export declare const OWN_RELAY_REFRESH_AFTER_S: number;
export declare const RELAY_HOST: RegExp;

export interface OwnRelayKey {
  privateKey: KeyObject;
  hostId: Buffer;
}

export declare function readOwnRelayHosts(dataDir: string): string[];
export declare function normalizeOwnRelayHosts(hosts: readonly string[]): string[];
export declare function writeOwnRelayHosts(dataDir: string, hosts: readonly string[]): string[];
export declare function removeOwnRelayHosts(dataDir: string): void;
export interface OwnRelaySettings { mode: "unset" | "custom" | "off"; hosts: string[]; previous: string[] }
export declare function readOwnRelaySettings(dataDir: string): OwnRelaySettings;
export declare function mintOwnRelayProbe(key: OwnRelayKey, nowMs?: number): string;
export declare function ownRelayKey(dataDir: string): OwnRelayKey;
export declare function ownRelayTokenKeys(key: OwnRelayKey): string;
export declare function ownRelayServerSetting(dataDir: string): string;
export declare function mintOwnRelayGrant(key: OwnRelayKey, hosts: readonly string[], nowMs?: number, lifetimeS?: number): RelayGrant;
export declare function ownRelayGrant(dataDir: string, nowMs?: number): RelayGrant | null;
