// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FeatureUseReport } from "../../../shared/feature-use";
import { setLocale } from "@/lib/i18n";

const server = vi.hoisted(() => ({ report: null as unknown, saved: [] as unknown[], down: false }));
vi.mock("@/lib/feature-use", () => ({
  readFeatureUse: async () => { if (server.down) throw new Error("down"); return server.report; },
  saveFeatureUse: async (change: object) => { if (server.down) throw new Error("down"); server.saved.push(change); return server.report = { ...server.report as object, ...change }; },
}));
vi.mock("@/lib/use-feature", () => ({ useFeature: () => true }));

import { SettingsLook } from "../SettingsPrimitives";
import { FeatureUse } from "./FeatureUse";
import { fullContext } from "./settings-index";
import { SettingsShellContext, type SettingsShell } from "./settings-shell";

const ON: FeatureUseReport = {
  here: true, on: true, person: { files: { count: 1, lastAt: 1 }, call: { count: 4, lastAt: 2 }, "settings.ai": { count: 2, lastAt: 3 } },
  bots: { browser: { count: 9, failed: 2, lastAt: 4 } },
};
let root: Root;
let page: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setLocale("en");
  server.saved = [];
  server.down = false;
  page = document.body.appendChild(document.createElement("div"));
  root = createRoot(page);
});
afterEach(async () => { await act(async () => root.unmount()); page.remove(); vi.unstubAllGlobals(); });

const show = async (report: FeatureUseReport) => {
  server.report = report;
  const shell = { ctx: fullContext(), place: { name: "This computer" }, page: "features", anchor: null, go: () => {} } as unknown as SettingsShell;
  await act(async () => root.render(createElement(SettingsShellContext.Provider, { value: shell },
    createElement(SettingsLook.Provider, { value: true }, createElement(FeatureUse)))));
};
const rows = (block: string) => [...page.querySelectorAll(`[data-settings-block="${block}"] [data-setting-row]`)].map((row) => row.textContent ?? "");
const press = (name: string) => act(async () => [...page.querySelectorAll("button")].find((button) => button.textContent === name)!.click());

describe("Feature use on Settings → Features", () => {
  it("is not there where the server does not count", async () => {
    await show({ here: false, on: false });
    expect(page.textContent).toBe("");
  });

  it("shows only its switch while it is off, and turns on", async () => {
    await show({ here: true, on: false, person: {}, bots: {} });
    expect(rows("feature-unused")).toEqual([]);
    await act(async () => page.querySelector<HTMLElement>('[data-feature-switch="featureUse"]')!.click());
    expect(server.saved).toEqual([{ on: true }]);
    expect(rows("feature-unused").length).toBeGreaterThan(0);
  });

  it("lists what the person used, most used first, apart from what they never used", async () => {
    await show(ON);
    expect(rows("feature-used").map((row) => row.match(/^(Voice call|AI|Files)/)?.[0])).toEqual(["Voice call", "AI", "Files"]);
    expect(rows("feature-used")[0]).toContain("4 times");
    expect(rows("feature-used")[2]).toContain("1 time ·");
    expect(rows("feature-unused").some((row) => row.startsWith("Voice call"))).toBe(false);
    expect(rows("feature-unused").some((row) => row.startsWith("Send a message"))).toBe(true);
  });

  it("shows the bots' abilities with their failures", async () => {
    await show(ON);
    await press("Your bots");
    expect(rows("feature-used")).toHaveLength(1);
    expect(rows("feature-used")[0]).toMatch(/^Browser9 times · 2 failed/);
    expect(rows("feature-unused")).toHaveLength(14);
  });

  it("clears the person's counts, and undoes it", async () => {
    await show(ON);
    await press("Clear");
    expect(rows("feature-used")).toEqual([]);
    await press("Undo");
    expect(server.saved).toEqual([{ person: {} }, { person: ON.person }]);
    expect(rows("feature-used")).toHaveLength(3);
  });

  it("keeps Undo until the counts are back", async () => {
    await show(ON);
    await press("Clear");
    server.down = true;
    await press("Undo");
    expect(page.querySelector('[role="alert"]')).not.toBeNull();
    server.down = false;
    await press("Undo");
    expect(rows("feature-used")).toHaveLength(3);
  });

  it("offers to try again when it could not be read", async () => {
    server.down = true;
    await show(ON);
    expect(page.textContent).toContain("Try again");
    server.down = false;
    await press("Try again");
    expect(rows("feature-used")).toHaveLength(3);
  });
});
