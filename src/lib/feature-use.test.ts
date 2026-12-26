import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Action } from "@/state/store";
import { featureOfAction } from "./feature-use";

const CLOSED = { settingsOpen: false, computerOpen: false, activityOpen: false, inspectorOpen: false, pluginsOpen: false, notificationsOpen: false, shortcutsOpen: false };

describe("the feature an action uses", () => {
  it("counts opening a panel, never closing it or opening it again", () => {
    expect(featureOfAction({ type: "toggleComputer" }, CLOSED)).toBe("computerPanel");
    expect(featureOfAction({ type: "toggleComputer", open: true }, CLOSED)).toBe("computerPanel");
    expect(featureOfAction({ type: "toggleComputer", open: true }, { ...CLOSED, computerOpen: true })).toBeNull();
    expect(featureOfAction({ type: "toggleComputer" }, { ...CLOSED, computerOpen: true })).toBeNull();
    expect(featureOfAction({ type: "toggleComputer", open: false }, CLOSED)).toBeNull();
  });

  it("tells connected apps from MCP servers, which share a window", () => {
    expect(featureOfAction({ type: "togglePlugins", open: true, surface: "apps" }, CLOSED)).toBe("apps");
    expect(featureOfAction({ type: "togglePlugins", open: true, surface: "mcp" }, { ...CLOSED, pluginsOpen: true })).toBe("mcpServers");
    expect(featureOfAction({ type: "togglePlugins", open: false }, { ...CLOSED, pluginsOpen: true })).toBeNull();
  });

  it("names what a person does, and nothing the server's news does", () => {
    expect(featureOfAction({ type: "showCrm" }, CLOSED)).toBe("customers");
    expect(featureOfAction({ type: "connected", value: true }, CLOSED)).toBeNull();
    expect(featureOfAction({ type: "showChat" } as Action, CLOSED)).toBeNull();
  });
});

describe("noteFeatureUse", () => {
  const fetched = vi.fn();
  let loaded: typeof import("./feature-use");
  const load = async (isActive: boolean | undefined, answer: () => Response) => {
    vi.resetModules();
    fetched.mockReset().mockImplementation(async () => answer());
    vi.stubGlobal("fetch", fetched);
    vi.stubGlobal("navigator", isActive === undefined ? {} : { userActivation: { isActive } });
    return (loaded = await import("./feature-use")).noteFeatureUse;
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it("sends the feature's name alone, while the person's click is being answered", async () => {
    const note = await load(true, () => Response.json({ on: true }));
    note("files");
    await settle();
    note("files");
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(fetched.mock.calls[0]).toEqual(["/api/feature-use", expect.objectContaining({ method: "POST", body: '{"feature":"files"}' })]);
  });

  it("sends nothing for what the app does by itself", async () => {
    for (const active of [false, undefined]) {
      (await load(active, () => Response.json({ on: true })))("computerPanel");
      expect(fetched).not.toHaveBeenCalled();
    }
  });

  it("sends nothing for what the app does right after a person's click on something else", async () => {
    const note = await load(true, () => Response.json({ on: true }));
    expect(() => loaded.withoutCounting(() => { note("computerPanel"); throw new Error("stopped"); })).toThrow("stopped");
    expect(fetched).not.toHaveBeenCalled();
    note("files");
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("asks once where the counting is off or the server is older", async () => {
    for (const answer of [() => Response.json({ on: false }), () => Response.json({}, { status: 404 })]) {
      const note = await load(true, answer);
      note("files");
      await settle();
      note("files");
      expect(fetched).toHaveBeenCalledTimes(1);
    }
  });
});
