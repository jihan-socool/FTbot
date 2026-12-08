// @vitest-environment happy-dom
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  localComputer: { available: false, message: "Accessibility and Screen Recording required; grant access in System Settings and restart FTbot" } as DesktopCapabilities["localComputer"],
}));
vi.mock("./DesktopCapabilities", () => ({
  useDesktopCapabilities: () => ({ capabilities: { host: { platform: "darwin" }, localComputer: fixture.localComputer }, ready: true }),
}));

const { MacLocalControl, MAC_PERMISSION_POLL_MS } = await import("./MacLocalControl");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let status = { accessibility: false, screen: false };
const ogb = {
  platform: "darwin",
  permControlStatus: vi.fn(async () => status),
  permOpenSettings: vi.fn(async () => {}),
  relaunch: vi.fn(async () => true),
  localControl: { retry: vi.fn(async () => {}) },
};

beforeEach(() => {
  vi.useFakeTimers();
  status = { accessibility: false, screen: false };
  Object.assign(window, { ogb });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const row = (permission: string) => host.querySelector<HTMLElement>(`[data-permission="${permission}"]`)!;
const tick = async (ms = MAC_PERMISSION_POLL_MS) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe("Mac control permissions", () => {
  it("checks every second, and asks for a restart once a permission the driver missed is on", async () => {
    await act(async () => root.render(createElement(MacLocalControl)));
    await tick(0);
    expect(row("accessibility").dataset.state).toBe("missing");
    expect(row("screen").dataset.state).toBe("missing");
    expect(host.textContent).not.toContain("Restart MausBot to finish");
    const reads = ogb.permControlStatus.mock.calls.length;

    status = { accessibility: true, screen: false };
    await tick();
    expect(ogb.permControlStatus.mock.calls.length).toBe(reads + 1);
    expect(row("accessibility").dataset.state).toBe("restart");
    expect(row("screen").dataset.state).toBe("missing");
    expect(ogb.localControl.retry).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("Restart MausBot to finish");

    const relaunch = [...host.querySelectorAll("button")].find((button) => button.textContent === "Relaunch MausBot")!;
    await act(async () => relaunch.click());
    expect(ogb.relaunch).toHaveBeenCalledTimes(1);
  });

  it("opens the pane of one permission, and says Screen Recording needs a restart after that", async () => {
    await act(async () => root.render(createElement(MacLocalControl)));
    await tick(0);
    await act(async () => row("screen").querySelector("button")!.click());
    expect(ogb.permOpenSettings.mock.calls).toEqual([["screen"]]);
    expect(row("screen").textContent).toContain("macOS applies it after MausBot restarts");
    expect(host.textContent).toContain("Restart MausBot to finish");
  });

  it("stops checking once gone", async () => {
    await act(async () => root.render(createElement(MacLocalControl)));
    await tick(0);
    act(() => root.unmount());
    const reads = ogb.permControlStatus.mock.calls.length;
    await tick(MAC_PERMISSION_POLL_MS * 3);
    expect(ogb.permControlStatus.mock.calls.length).toBe(reads);
    root = createRoot(host);
  });
});
