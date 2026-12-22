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
/** A stage's result and what it says, for `host` in the saved list or, with "candidate", the address being checked. */
const stage = (host: string, id: string, kind = "saved") => {
  const item = q(`[data-relay-kind="${kind}"][data-relay-host="${host}"] [data-relay-stage="${id}"]`);
  return item ? [item.dataset.result, item.querySelector("span > span:last-child")?.textContent] : null;
};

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
  // Before a test, reaching it is not verified; the live connection already shows the relay took this computer.
  expect(stage("relay.example.com", "reach")).toEqual(["unverified", "Not verified"]);
  expect(stage("relay.example.com", "key")?.[0]).toBe("ok");
  expect(stage("backup.example.com", "key")?.[0]).toBe("unverified");

  (q("[data-relay-test]") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(stage("relay.example.com", "reach")?.[0]).toBe("ok"));
  expect(testRelay).toHaveBeenCalledTimes(1);
  expect(stage("relay.example.com", "reach")?.[1]).toBe("TLS handshake in 37 ms");
  expect(stage("backup.example.com", "reach")).toEqual(["failed", "This address doesn't resolve."]);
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
  const testRelay = vi.fn(async () => ({ own: true, state: base, hosts: [{ host: "new.example.com", ok: true, ms: 5, problem: null, relay: { ok: true, node: "relay1", problem: null } }] }));
  (globalThis as { ogb?: unknown }).ogb = { companion: { state: vi.fn(), testRelay } };
  const act = vi.fn(async (call: (companion: unknown) => Promise<CompanionState>) => call({ testRelay }));
  render(controller({ available: true, status: "ready" }, act), base);
  expect(q("[data-relay-own]")).toBeNull();
  (q("[data-relay-test]") as HTMLButtonElement).click();
  await vi.waitFor(() => expect(q("[data-relay-own]")?.textContent).toContain("new.example.com"));
  expect(stage("new.example.com", "relay")).toEqual(["ok", "Answers as relay1"]);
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
  render(controller({ available: true, status: "ready", ownRelay: ["relay.example.com"], ownRelaySetting: line }), base);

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

const LINE = `RELAY_TOKEN_KEYS='{"k1":"${"B".repeat(43)}"}'`;
const reached = (host: string, ms = 21) => ({ host, ok: true, ms, problem: null });
const healthy = { ok: true, node: "relay1", problem: null } as const;
const passed = (host: string) => ({ host, reach: reached(host), relay: healthy, key: { ok: true, problem: null } });

/** A bridge with the relay settings: saving and turning off change `saved` as the app's main process does. */
function settingsBridge(initial: { mode: "unset" | "custom" | "off"; hosts: string[]; previous: string[] }, checks: Record<string, unknown> = {}) {
  let saved = { ...initial, serverSetting: LINE };
  const companion = {
    state: vi.fn(async () => base),
    testRelay: vi.fn(async () => ({ own: saved.hosts.length > 0, state: base, hosts: saved.hosts.map((host) => ({ ...reached(host), relay: healthy })) })),
    relaySettings: vi.fn(async () => saved),
    checkRelay: vi.fn(async (hosts: string[]) => {
      if (hosts.some((host) => host.includes(":"))) return { invalid: "hostname" };
      return { hosts: hosts.map((host) => checks[host] ?? passed(host)) };
    }),
    saveRelay: vi.fn(async (hosts: string[]) => {
      saved = { mode: "custom", hosts, previous: saved.hosts.length > 0 && saved.hosts.join() !== hosts.join() ? saved.hosts : saved.previous, serverSetting: LINE };
      return saved;
    }),
    relayOff: vi.fn(async () => {
      saved = { mode: "off", hosts: [], previous: saved.hosts.length > 0 ? saved.hosts : saved.previous, serverSetting: LINE };
      return saved;
    }),
  };
  (globalThis as { ogb?: unknown }).ogb = { companion };
  const act = vi.fn(async (call: (bridge: unknown) => Promise<CompanionState>) => call(companion));
  return { companion, c: controller({ available: true, status: "ready" }, act) };
}

function type(value: string) {
  const input = q("[data-relay-address]") as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  flushSync(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const button = (name: string) => q(`[data-relay-${name}]`) as HTMLButtonElement;

it("on first use sets nothing up, and shows the relay.env line before any address is saved", async () => {
  const { companion, c } = settingsBridge({ mode: "unset", hosts: [], previous: [] });
  render(c, base);
  await vi.waitFor(() => expect(q("[data-relay-key] code")?.textContent).toBe(LINE));
  expect(q("[data-relay-settings]")?.dataset.relayMode).toBe("unset");
  expect(q("[data-relay-settings]")?.textContent).toContain("Not set up.");
  expect((q("[data-relay-address]") as HTMLInputElement).value).toBe("");
  expect((q("[data-relay-address]") as HTMLInputElement).placeholder).toBe("relay.example.com");
  expect(button("save").disabled).toBe(true);
  expect(button("check").disabled).toBe(true);
  expect(q("[data-relay-off]")).toBeNull();
  expect(companion.saveRelay).not.toHaveBeenCalled();
});

it("refuses an address that is not a plain hostname, and saves nothing", async () => {
  const { companion, c } = settingsBridge({ mode: "unset", hosts: [], previous: [] });
  render(c, base);
  await vi.waitFor(() => expect(q("[data-relay-key]")).not.toBeNull());
  type("relay.example.com:443");
  button("check").click();
  await vi.waitFor(() => expect(q("[data-relay-invalid]")?.dataset.relayInvalid).toBe("hostname"));
  expect(q('[role="alert"]')?.textContent).toContain("Enter a hostname only");
  expect(button("save").disabled).toBe(true);
  expect(companion.saveRelay).not.toHaveBeenCalled();
});

it.each([
  ["a name that does not resolve", { host: "new.example.com", reach: { host: "new.example.com", ok: false, ms: null, problem: "dns" }, relay: null, key: null },
    { reach: "failed", relay: "unverified", key: "unverified" }, "This address doesn't resolve."],
  ["a certificate that fails", { host: "new.example.com", reach: { host: "new.example.com", ok: false, ms: null, problem: "tls" }, relay: null, key: null },
    { reach: "failed", relay: "unverified", key: "unverified" }, "Check the relay's certificate."],
  ["HTTPS that is not a relay", { host: "new.example.com", reach: reached("new.example.com"), relay: { ok: false, node: null, problem: "not_relay" }, key: null },
    { reach: "ok", relay: "failed", key: "unverified" }, "not as an FTbot relay"],
  ["a relay that is not healthy", { host: "new.example.com", reach: reached("new.example.com"), relay: { ok: false, node: "relay1", problem: "unhealthy" }, key: null },
    { reach: "ok", relay: "failed", key: "unverified" }, "It may be restarting."],
  ["a relay without this computer's key", { host: "new.example.com", reach: reached("new.example.com"), relay: healthy, key: { ok: false, problem: "refused" } },
    { reach: "ok", relay: "ok", key: "failed" }, "refused this computer's key"],
])("checks %s stage by stage, and keeps the working relay", async (_name, check, results, says) => {
  const live: CompanionState = { ...base, e2e: { enabled: true, relay: "connected", node: "relay.example.com", relayProblem: null, descriptor: null } };
  const { companion, c } = settingsBridge({ mode: "custom", hosts: ["relay.example.com"], previous: [] }, { "new.example.com": check });
  render(c, live);
  await vi.waitFor(() => expect((q("[data-relay-address]") as HTMLInputElement).value).toBe("relay.example.com"));
  type("new.example.com");
  expect(q("[data-relay-repair]")?.textContent).toContain("pair each phone again");
  button("check").click();
  await vi.waitFor(() => expect(q("[data-relay-candidate]")).not.toBeNull());
  for (const [id, result] of Object.entries(results)) expect(stage("new.example.com", id, "candidate")?.[0], id).toBe(result);
  // What the live connection to the saved relay does is never shown as the new address's result.
  expect(stage("new.example.com", "phone", "candidate")?.[0]).toBe("unverified");
  expect(q("[data-relay-candidate]")?.textContent).toContain(says);
  expect(q("[data-relay-candidate]")?.textContent).toContain("Your current relay settings are unchanged.");
  expect(button("save").disabled).toBe(true);
  expect(companion.saveRelay).not.toHaveBeenCalled();
  expect(q("[data-relay-own]")?.textContent).toBe("relay.example.com");
  expect(stage("relay.example.com", "key")?.[0]).toBe("ok");
});

it("saves an address only once it passed, and remembers the one it replaced", async () => {
  const { companion, c } = settingsBridge({ mode: "custom", hosts: ["old.example.com"], previous: [] });
  render(c, base);
  await vi.waitFor(() => expect((q("[data-relay-address]") as HTMLInputElement).value).toBe("old.example.com"));
  type("new.example.com, backup.example.com");
  button("check").click();
  await vi.waitFor(() => expect(button("save").disabled).toBe(false));
  expect(companion.checkRelay).toHaveBeenCalledWith(["new.example.com", "backup.example.com"]);
  expect(stage("new.example.com", "reach", "candidate")).toEqual(["ok", "TLS handshake in 21 ms"]);
  expect(stage("backup.example.com", "key", "candidate")?.[0]).toBe("ok");
  // Changing the text after the check asks for a new check.
  type("new.example.com");
  expect(button("save").disabled).toBe(true);
  type("new.example.com, backup.example.com");
  button("check").click();
  await vi.waitFor(() => expect(companion.checkRelay).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(button("save").disabled).toBe(false));
  button("save").click();
  await vi.waitFor(() => expect(q('[data-relay-notice="saved"]')).not.toBeNull());
  expect(companion.saveRelay).toHaveBeenCalledWith(["new.example.com", "backup.example.com"]);
  expect(q("[data-relay-own]")?.textContent).toBe("new.example.combackup.example.com");
  expect(q("[data-relay-previous]")?.textContent).toBe("Use old.example.com again");
});

it("turns the relay off without another relay, and puts the earlier address back to check and save", async () => {
  const { companion, c } = settingsBridge({ mode: "custom", hosts: ["relay.example.com"], previous: [] });
  const live: CompanionState = { ...base, e2e: { enabled: true, relay: "connected", node: "relay.example.com", relayProblem: null, descriptor: null } };
  render(c, live);
  await vi.waitFor(() => expect(q("[data-relay-off]")).not.toBeNull());
  button("off").click();
  await vi.waitFor(() => expect(q("[data-relay-settings]")?.dataset.relayMode).toBe("off"));
  expect(companion.relayOff).toHaveBeenCalledTimes(1);
  expect(q("[data-relay-own-off]")?.textContent).toContain("no other relay is used");
  expect(q("[data-relay-headline]")?.textContent).toBe("Off");
  expect(button("test").disabled).toBe(true);
  expect(q("[data-relay-test-result]")).toBeNull();

  button("previous").click();
  await vi.waitFor(() => expect((q("[data-relay-address]") as HTMLInputElement).value).toBe("relay.example.com"));
  expect(button("save").disabled).toBe(true);
  button("check").click();
  await vi.waitFor(() => expect(button("save").disabled).toBe(false));
  button("save").click();
  await vi.waitFor(() => expect(q("[data-relay-settings]")?.dataset.relayMode).toBe("custom"));
  expect(companion.saveRelay).toHaveBeenLastCalledWith(["relay.example.com"]);
});

it("offers the whole list before the last change, also when it shares addresses with the one in use", async () => {
  for (const hosts of [["a.example.com", "c.example.com"], ["b.example.com", "a.example.com"]]) {
    const { companion, c } = settingsBridge({ mode: "custom", hosts, previous: ["a.example.com", "b.example.com"] });
    render(c, base);
    await vi.waitFor(() => expect(q("[data-relay-previous]")?.textContent).toBe("Use a.example.com, b.example.com again"));
    button("previous").click();
    await vi.waitFor(() => expect((q("[data-relay-address]") as HTMLInputElement).value).toBe("a.example.com, b.example.com"));
    button("check").click();
    await vi.waitFor(() => expect(button("save").disabled).toBe(false));
    button("save").click();
    await vi.waitFor(() => expect(companion.saveRelay).toHaveBeenLastCalledWith(["a.example.com", "b.example.com"]));
    flushSync(() => root.unmount());
    root = createRoot(host);
  }
});

it("reads the saved relay's key and phone stages from the live connection, for that host only", async () => {
  const { c } = settingsBridge({ mode: "custom", hosts: ["relay.example.com", "backup.example.com"], previous: [] });
  const phone = { id: "p1", name: "iPhone", createdAt: 1, lastSeenAt: 1, cloudDesktopAccess: false };
  const view = async (state: CompanionState) => {
    render(c, state);
    await vi.waitFor(() => expect(q('[data-relay-kind="saved"][data-relay-host="backup.example.com"]')).not.toBeNull());
  };
  const e2e = (relay: "connected" | "connecting", relayProblem: "token_refused" | null = null) =>
    ({ enabled: true, relay, node: relay === "connected" ? "relay.example.com" : null, relayProblem, descriptor: null });

  await view({ ...base, e2e: e2e("connected"), devices: [{ ...phone, route: "relay" }], connectedDeviceIds: ["p1"] });
  expect(stage("relay.example.com", "key")?.[0]).toBe("ok");
  expect(stage("relay.example.com", "phone")).toEqual(["ok", "A phone has an encrypted session through the relay."]);
  expect(stage("backup.example.com", "key")?.[0]).toBe("unverified");
  expect(stage("backup.example.com", "phone")?.[0]).toBe("unverified");
  flushSync(() => root.unmount());
  root = createRoot(host);

  await view({ ...base, e2e: e2e("connected"), devices: [{ ...phone, route: "wifi" }], connectedDeviceIds: ["p1"] });
  expect(stage("relay.example.com", "phone")).toEqual(["unverified", "Not verified: a phone is connected on Wi-Fi or Tailscale, not through the relay."]);
  flushSync(() => root.unmount());
  root = createRoot(host);

  await view({ ...base, e2e: e2e("connecting", "token_refused") });
  expect(stage("relay.example.com", "key")?.[0]).toBe("failed");
  expect(stage("relay.example.com", "phone")).toEqual(["unverified", "Not verified: no phone is connected."]);
  flushSync(() => root.unmount());
  root = createRoot(host);

  await view({ ...base, e2e: e2e("connecting") });
  expect(stage("relay.example.com", "key")).toEqual(["pending", "Connecting…"]);
});
