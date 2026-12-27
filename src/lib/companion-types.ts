import type { PairingE2EDescriptor } from "../../shared/pairing-link";
import type { CompanionEndpoint } from "./companion-pairing";

export interface PhoneDevice {
  id: string;
  name: string;
  createdAt: number;
  lastSeenAt: number;
  cloudDesktopAccess: boolean;
  /** Absent (older sidecars) means no browser access. */
  browserControlAccess?: boolean;
  /** Absent (older sidecars) means no customer list. */
  customerAccess?: boolean;
  /** "local": Wi-Fi and Tailscale only. Absent on older sidecars. */
  routes?: "any" | "local";
  /** Its first end-to-end session; a device without one is on the old, unencrypted connection. */
  e2eAt?: number;
  /** Its best live encrypted route right now. */
  route?: "wifi" | "tailscale" | "relay" | null;
}

/** Same Wi-Fi, Anywhere through FTbot, Tailscale, and the HTTPS address. */
export type CompanionRoute = "wifi" | "relay" | "tailscale" | "https";

export interface TailnetShareState {
  on: boolean;
  /** The address another computer opens; null while nothing answers there. */
  origin: string | null;
  /** Tailscale's own certificate fronts it; otherwise it is plain http inside WireGuard. */
  https: boolean;
  /** Why nothing answers: "not-listening", or the state Tailscale reported. */
  problem: string | null;
}

export interface CompanionState {
  enabled: boolean;
  keepAwake: boolean;
  port: number;
  devices: PhoneDevice[];
  connectedDeviceIds?: string[];
  pairing: { code: string; token: string; expiresAt: number } | null;
  addresses?: string[];
  tailscale?: string;
  tailnetName?: string;
  /** Each way into this computer and whether the person turned it on. Absent on older builds. */
  routes?: Record<CompanionRoute, { on: boolean; since: number | null; name?: string | null; computers?: boolean }>;
  /** Routes the update kept on that the person has not been told about yet. */
  notices?: CompanionRoute[];
  /** Why Tailscale could not be turned on or checked just now. */
  tailscaleProblem?: "not-installed" | "no-cli" | "not-running" | "needs-permission" | "needs-approval" | "signed-out";
  /** This computer's own server on the tailnet, for the person's other computers. Absent on older builds. */
  tailnetShare?: TailnetShareState;
  lan?: string | null;
  hosts?: string[];
  endpoints?: CompanionEndpoint[];
  secretPublicKey?: string;
  discovery?: { advertising: boolean; name: string };
  /** Windows has that network down as Public, where its firewall drops a phone's connection. */
  publicNetwork?: string;
  /** The end-to-end connection; absent or `enabled: false` until this computer serves it. */
  e2e?: {
    enabled: boolean;
    relay: "connected" | "connecting" | "off";
    node: string | null;
    /** Why the relay connection is not up; null once the relay acknowledged this computer. Absent on older builds. */
    relayProblem?: "no_answer" | "token_refused" | "busy" | "unreachable" | "replaced" | null;
    descriptor: PairingE2EDescriptor | null;
  };
  /** The relay access token's state and last failure code (never the token). Absent on older builds. */
  relayToken?: { state: "off" | "fetching" | "ready" | "failed" | "waiting"; code: "unavailable" | "sign_in" | "busy" | "unreachable" | "failed" | null } | null;
  error?: string;
}

export type RelayCheckProblem = "dns" | "refused" | "timeout" | "tls" | "failed";

/** One relay hostname as the connection test found it: a TLS handshake on port 443, nothing sent. */
export interface RelayHostCheck {
  host: string;
  ok: boolean;
  ms: number | null;
  problem: RelayCheckProblem | null;
  /** For a host reached: its /healthz answer. Absent on older builds. */
  relay?: RelayHealth | null;
}

/** What the relay answered at GET /healthz. Absent on an app build before the relay settings. */
export interface RelayHealth {
  ok: boolean;
  node: string | null;
  problem: "unhealthy" | "not_relay" | "unreachable" | null;
}

/** Why an address cannot be saved: not a plain hostname, not 1 to 4 of them, or too long for the pairing QR code. */
export type RelayAddressProblem = "hostname" | "count" | "qr";

/** An address checked before it is saved, a stage at a time. A stage after one that failed is null. */
export interface RelayCandidateCheck {
  host: string;
  reach: RelayHostCheck;
  relay: RelayHealth | null;
  /** Whether the relay accepted a token signed with this computer's key ("refused": it does not hold the public key). */
  key: { ok: boolean; problem: "refused" | "failed" | null } | null;
}

export type RelayCandidateResult = { hosts: RelayCandidateCheck[] } | { invalid: RelayAddressProblem };

/** The relay of this computer's own as saved. "unset": never set up; "off": turned off by the person. */
export interface OwnRelaySettings {
  mode: "unset" | "custom" | "off";
  hosts: string[];
  /** The addresses before the last change, to put back. */
  previous: string[];
  /** The relay.env line holding this computer's public key, `RELAY_TOKEN_KEYS='…'`. */
  serverSetting: string;
  /** Set when a save was refused; the saved settings are unchanged. */
  invalid?: RelayAddressProblem;
}

export interface RelayTestResult {
  /** The hostnames are the person's own relay (`ftbot relay use`). */
  own: boolean;
  hosts: RelayHostCheck[];
  state: CompanionState;
}

export type CompanionBridge = {
  state: () => Promise<CompanionState>;
  /** Turns on `routes` (Same Wi-Fi and the relay when omitted) and starts the phone link. */
  start: (routes?: CompanionRoute[]) => Promise<CompanionState>;
  stop: () => Promise<CompanionState>;
  keepAwake: (enabled: boolean) => Promise<CompanionState>;
  /** Check again: asks Tailscale for this computer's name while its route is on; starts nothing. */
  refreshTailscale: () => Promise<CompanionState>;
  /** Asks for relay access again and checks each relay hostname. Absent on an app build before the relay settings. */
  testRelay?: () => Promise<RelayTestResult>;
  /** The rest of the relay settings are absent on an app build before they could be changed in Settings. */
  relaySettings?: () => Promise<OwnRelaySettings>;
  checkRelay?: (hosts: string[]) => Promise<RelayCandidateResult>;
  saveRelay?: (hosts: string[]) => Promise<OwnRelaySettings>;
  relayOff?: () => Promise<OwnRelaySettings>;
  /** The rest are absent on an app build before per-route switches. */
  setTailscale?: (on: boolean) => Promise<CompanionState>;
  /** Whether the person's other computers may open this one over Tailscale. */
  setTailscaleComputers?: (on: boolean) => Promise<CompanionState>;
  setRoute?: (route: CompanionRoute, on: boolean) => Promise<CompanionState>;
  dismissNotice?: (route: CompanionRoute) => Promise<CompanionState>;
  pairing: (open: boolean, expectedToken?: string) => Promise<CompanionState>;
  cloudDesktop: (deviceId: string, allowed: boolean) => Promise<CompanionState>;
  browserControl: (deviceId: string, allowed: boolean) => Promise<CompanionState>;
  /** Absent in older desktop apps. */
  customers?: (deviceId: string, allowed: boolean) => Promise<CompanionState>;
  revoke: (deviceId: string) => Promise<CompanionState>;
  /** Absent on an app build before the encrypted connection. */
  renewPairing?: () => Promise<CompanionState>;
  routes?: (deviceId: string, routes: "any" | "local") => Promise<CompanionState>;
};
