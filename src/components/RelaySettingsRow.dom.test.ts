// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { CompanionState } from "@/lib/companion-types";
import type { CompanionAccountState } from "../types/ogb";
import type { PhoneSetupController } from "./PhoneSetupFlow";
import { RelaySettingsRow } from "./RelaySettingsRow";

const off = { on: false, since: null };
const on = { on: true, since: 1 };
const base: CompanionState = { enabled: true, keepAwake: false, port: 8810, devices: [], pairing: null,
  routes: { wifi: on, relay: on, tailscale: off, https: off } };

let host: HTMLDivElement;
let root: Root;
const q = (selector: string) => document.querySelector<HTMLElement>(selector);

beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  delete (globalThis as { ogb?: unknown }).ogb;
});

function controller(account: CompanionAccountState | null, act = vi.fn()): PhoneSetupController {
  return { account, busy: false, act } as unknown as PhoneSetupController;
}

function render(c: PhoneSetupController, state: CompanionState) {
  flushSync(() => root.render(createElement(RelaySettingsRow, { c, state })));
  flushSync(() => q("[data-settings-disclosure=\"relay\"] button")?.click());
}

it("is absent on a build whose bridge cannot test the relay", () => {
  (globalThis as { ogb?: unknown }).ogb = { companion: { state: vi.fn() } };
  flushSync(() => root.render(createElement(RelaySettingsRow, { c: controller(null), state: base })));
  expect(host.textContent).toBe("");
});

it("shows the person's own relay, where it stands, and each host the test reached", async () => {
  const connected: CompanionState = { ...base, e2e: { enabled: true, relay: "connected", node: "relay.example.com", relayProblem: null, descriptor: null } };
  const testRelay = vi.fn(async () => ({ own: true, state: connected, hosts: [
    { host: "relay.example.com", ok: true, ms: 37, problem: null },
    { host: "backup.example.com", ok: false, ms: null, problem: "dns" as const },
  ] }));
  (globalThis as { ogb?: unknown }).ogb = { companion: { state: vi.fn(), testRelay } };
  const act = vi.fn(async (call: (companion: unknown) => Promise<CompanionState>) => call({ testRelay }));
  render(controller({ available: true, status: "ready", ownRelay: ["relay.example.com", "backup.example.com"] }, act), connected);

  expect(q("[data-relay-headline]")?.textContent).toBe("Connected through relay.example.com");
  expect(q("[data-relay-own]")?.textContent).toContain("backup.example.com");
  expect(q("[data-relay-own]")?.textContent).toContain("ftbot relay use");

  (q("[data-relay-test]") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(q("[data-relay-test-result]")).not.toBeNull());
  expect(testRelay).toHaveBeenCalledTimes(1);
  expect(q('[data-relay-host="relay.example.com"]')?.textContent).toContain("Reached in 37 ms");
  expect(q('[data-relay-host="backup.example.com"]')?.dataset.result).toBe("dns");
  expect(q('[data-relay-host="backup.example.com"]')?.textContent).toContain("This address doesn't resolve.");
});

it("says what failed and what to try while the relay can't be reached", () => {
  (globalThis as { ogb?: unknown }).ogb = { companion: { state: vi.fn(), testRelay: vi.fn() } };
  const failing: CompanionState = { ...base, devices: [], e2e: { enabled: true, relay: "connecting", node: null, relayProblem: "unreachable", descriptor: null },
    relayToken: { state: "ready", code: null } };
  render(controller({ available: true, status: "ready" }), failing);
  expect(q("[data-relay-diagnosis]")?.dataset.relayDiagnosis).toBe("failed");
  expect(q("[data-relay-headline]")?.className).toContain("text-danger");
  expect(q("[data-relay-settings]")?.textContent).toContain("Relay server");
});

it("shows the own relay the test found even before the account state catches up", async () => {
  const testRelay = vi.fn(async () => ({ own: true, state: base, hosts: [{ host: "new.example.com", ok: true, ms: 5, problem: null }] }));
  (globalThis as { ogb?: unknown }).ogb = { companion: { state: vi.fn(), testRelay } };
  const act = vi.fn(async (call: (companion: unknown) => Promise<CompanionState>) => call({ testRelay }));
  render(controller({ available: true, status: "ready" }, act), base);
  expect(q("[data-relay-own]")).toBeNull();
  (q("[data-relay-test]") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(q("[data-relay-own]")?.textContent).toContain("new.example.com"));
});

it("says the test could not run when the bridge throws", async () => {
  const testRelay = vi.fn(async () => { throw new Error("boom"); });
  (globalThis as { ogb?: unknown }).ogb = { companion: { state: vi.fn(), testRelay } };
  const act = vi.fn(async (call: (companion: unknown) => Promise<CompanionState>) => call({ testRelay }).catch(() => null));
  render(controller(null, act), { ...base, routes: { ...base.routes!, relay: off } });
  expect(q("[data-relay-headline]")?.textContent).toBe("Off");
  (q("[data-relay-test]") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(q('[role="alert"]')?.textContent).toBe("The test couldn't run. Try again."));
});

it("shows the relay.env line for the person's own relay, and copies it", async () => {
  const line = `RELAY_TOKEN_KEYS='{"k1":"${"A".repeat(43)}"}'`;
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  (globalThis as { ogb?: unknown }).ogb = { companion: { state: vi.fn(), testRelay: vi.fn() } };
  render(controller({ available: true, status: "ready", ownRelay: ["ccodex.pro"], ownRelaySetting: line }), base);

  expect(q("[data-relay-key] code")?.textContent).toBe(line);
  (q("[data-relay-key-copy]") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(q("[data-relay-key] [role=status]")?.textContent).toBe("Copied"));
  expect(writeText).toHaveBeenCalledWith(line);
});

it("shows no relay key without a relay of the person's own", () => {
  (globalThis as { ogb?: unknown }).ogb = { companion: { state: vi.fn(), testRelay: vi.fn() } };
  render(controller({ available: true, status: "ready" }), base);
  expect(q("[data-relay-key]")).toBeNull();
});
