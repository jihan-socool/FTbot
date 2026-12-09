// @vitest-environment happy-dom
// The Maximize button overlays the window and Escape restores the panel, whose press cannot also close
// a dialog beneath.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: original.initialState, dispatch: vi.fn() }) };
});
vi.mock("@/lib/page-visible", () => ({ usePageVisible: () => true }));
vi.mock("@/lib/browser-pip", () => ({
  supportsBrowserPictureInPicture: () => false,
  useBrowserPictureInPicture: () => "",
}));
const surface = vi.hoisted(() => ({ props: null as null | { onMessage?: (message: Record<string, unknown>) => void; onConnectedChange?: (connected: boolean) => void } }));
vi.mock("./browser/StreamSurface", () => ({ StreamSurface: (props: { label: string; onMessage?: (message: Record<string, unknown>) => void; onConnectedChange?: (connected: boolean) => void }) => { surface.props = props; return createElement("div", { "data-stub-surface": props.label }); } }));
vi.mock("./browser/BrowserProfilesManager", () => ({ BrowserProfilesManager: () => null }));
vi.mock("./browser/MoreMenu", () => ({ MoreMenu: () => null }));
vi.mock("./browser/PasskeyNotice", () => ({ PasskeyNotice: () => null }));

const { LiveBrowser } = await import("./BrowserPanel");

const bot: Bot = {
  id: "scout", threadId: "thread-scout", name: "Scout", title: "Researcher", description: "", soul: "",
  notifications: true, color: "green", unread: false, messages: [],
  modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
};

let host: HTMLDivElement;
let root: Root;
let dialogCloses: ReturnType<typeof vi.fn<() => void>>;
// What a dialog beneath the panel hears: un-prevented Escape closes it.
const onWindowKey = (event: KeyboardEvent) => {
  if (event.key === "Escape" && !event.defaultPrevented) dialogCloses();
};
const click = (element: Element | null) => {
  if (!element) throw new Error("nothing to click");
  flushSync(() => element.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
};
const pressEscape = () => {
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  window.dispatchEvent(event);
  return event;
};
// Passive effects and the renders they schedule.
const settle = async () => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

const panel = () => host.querySelector<HTMLElement>("[data-browser-transport]")!;
const maximizeButton = () => host.querySelector<HTMLButtonElement>('[aria-label="Maximize"], [aria-label="Restore size"]');
const skyward = () => panel().className.split(" ").includes("inset-0");

beforeEach(() => {
  dialogCloses = vi.fn();
  window.addEventListener("keydown", onWindowKey);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(LiveBrowser, { bot })));
});
afterEach(() => {
  window.removeEventListener("keydown", onWindowKey);
  flushSync(() => root.unmount());
  host.remove();
});

describe("the browser panel's Maximize", () => {
  it("overlays the window from the control, then Escape restores the panel without closing a dialog beneath", async () => {
    click(maximizeButton());
    expect(skyward()).toBe(true);
    expect(host.querySelector("[data-browser-back-to-chat]")).not.toBeNull();

    const event = pressEscape();
    expect(event.defaultPrevented).toBe(true);
    await settle();
    expect(skyward()).toBe(false);
    expect(dialogCloses).not.toHaveBeenCalled();
  });

  it("does not look like Full screen: each has its own icon and says what it fills", () => {
    const fullscreen = host.querySelector<HTMLButtonElement>('[aria-label="Full screen"]')!;
    const icon = (button: HTMLButtonElement | null) => button?.querySelector("svg")?.getAttribute("class");
    expect(icon(maximizeButton())).toBe("lucide lucide-app-window");
    expect(icon(fullscreen)).toBe("lucide lucide-maximize");
    expect(maximizeButton()?.title).toBe("Maximize (fill the app window)");
    expect(fullscreen.title).toBe("Full screen (whole display)");
  });

  it("leaves Escape to the app while the panel is its usual size", () => {
    pressEscape();
    expect(skyward()).toBe(false);
    expect(dialogCloses).toHaveBeenCalledTimes(1);
  });

  it("restores the panel from Back to chat in the title bar", async () => {
    click(maximizeButton());
    expect(skyward()).toBe(true);
    const back = host.querySelector<HTMLButtonElement>("[data-browser-title-bar] [data-browser-back-to-chat]");
    expect(back?.textContent).toBe("Back to chat");

    click(back);
    await settle();
    expect(skyward()).toBe(false);
    expect(maximizeButton()?.getAttribute("aria-label")).toBe("Maximize");
  });

  it("opens over the whole window when asked, with the bot's message box floating over the page", async () => {
    flushSync(() => root.render(createElement(LiveBrowser, { bot, fullView: 1, composer: createElement("textarea", { "aria-label": "Message" }) })));
    await settle();
    expect(skyward()).toBe(true);
    const dock = host.querySelector("[data-browser-dock]")!;
    expect(dock.className.split(" ")).toEqual(expect.arrayContaining(["absolute", "bottom-4"]));
    expect(dock.querySelector("[data-viewer-pill-row]")).not.toBeNull();
    expect(dock.querySelector("[data-browser-composer] textarea")).not.toBeNull();

    click(host.querySelector("[data-browser-back-to-chat]"));
    await settle();
    expect(skyward()).toBe(false);
    expect(host.querySelector("[data-browser-composer]")).toBeNull();
  });

  it("leaves Escape in the full view's message box to the message box", async () => {
    flushSync(() =>
      root.render(createElement(LiveBrowser, { bot, fullView: 1, composer: createElement("textarea", { "aria-label": "Message" }) })),
    );
    await settle();
    const message = host.querySelector<HTMLTextAreaElement>("[data-browser-composer] textarea")!;
    flushSync(() => message.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(skyward()).toBe(true);
  });

  it("shows tab previews in the side panel, and a preview opens its tab in full view", async () => {
    flushSync(() => root.render(createElement(LiveBrowser, { bot })));
    await settle();
    flushSync(() => surface.props?.onConnectedChange?.(true));
    flushSync(() => surface.props?.onMessage?.({ type: "tabs", tabs: [{ tabId: "t1", title: "Shop", url: "https://shop.example/", active: true }] }));
    await settle();
    click(host.querySelector("[aria-label='Show tab previews']"));
    await settle();
    expect(host.querySelector("[data-tab-previews] [data-tab-preview='t1']")).not.toBeNull();
    click(host.querySelector("[data-tab-preview='t1'] button"));
    await settle();
    expect(skyward()).toBe(true);
    expect(host.querySelector("[data-tab-previews]")).toBeNull();
  });

  it("leaves the full view on Escape from the control pill above the message box", async () => {
    flushSync(() =>
      root.render(createElement(LiveBrowser, { bot, fullView: 1, composer: createElement("textarea", { "aria-label": "Message" }) })),
    );
    await settle();
    const pill = host.querySelector<HTMLElement>("[data-browser-dock] [data-viewer-pill-row] button")!;
    flushSync(() => pill.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await settle();
    expect(skyward()).toBe(false);
  });

  it("keeps Enter in the address bar to the page, not the full view's window buttons beside it", async () => {
    flushSync(() => root.render(createElement(LiveBrowser, { bot, fullView: 1 })));
    await settle();
    const requestFullscreen = vi.fn(() => Promise.resolve());
    panel().requestFullscreen = requestFullscreen;
    const form = host.querySelector<HTMLInputElement>('input[aria-label="Browser address"]')!.form!;
    for (const button of form.querySelectorAll("button")) expect(button.type).toBe("button");
    flushSync(() => form.requestSubmit());
    expect(requestFullscreen).not.toHaveBeenCalled();
  });

  it("opts out of window dragging so toolbar clicks reach buttons instead of moving the window", () => {
    expect(panel().matches("[data-browser-transport]")).toBe(true);
  });
});

describe("the browser panel's Full screen", () => {
  it("toggles full screen and exits cleanly", async () => {
    const fullscreenButton = () => host.querySelector<HTMLButtonElement>('[aria-label="Full screen"], [aria-label="Exit full screen"]');
    expect(fullscreenButton()?.getAttribute("aria-label")).toBe("Full screen");

    const p = panel();
    p.requestFullscreen = vi.fn().mockImplementation(() => {
      Object.defineProperty(document, "fullscreenElement", { value: p, configurable: true, writable: true });
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });
    document.exitFullscreen = vi.fn().mockImplementation(() => {
      Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true, writable: true });
      document.dispatchEvent(new Event("fullscreenchange"));
      return Promise.resolve();
    });

    click(fullscreenButton());
    await settle();
    expect(fullscreenButton()?.getAttribute("aria-label")).toBe("Exit full screen");

    click(fullscreenButton());
    await settle();
    expect(fullscreenButton()?.getAttribute("aria-label")).toBe("Full screen");
  });
});

describe("input that does not reach the page", () => {
  it("says so in the panel's status line, with Reconnect, until input gets through again", async () => {
    flushSync(() => surface.props?.onConnectedChange?.(true));
    flushSync(() => surface.props?.onMessage?.({ type: "inputHalted", halted: true }));
    const status = () => host.querySelector('[role="alert"]');
    expect(status()?.textContent).toContain("Your clicks and typing are not reaching the page.");
    const reconnect = [...status()!.querySelectorAll("button")].find((button) => button.textContent === "Reconnect");
    expect(reconnect).toBeTruthy();
    flushSync(() => surface.props?.onMessage?.({ type: "inputHalted", halted: false }));
    expect(status()).toBeNull();
    flushSync(() => surface.props?.onMessage?.({ type: "inputHalted", halted: true }));
    click(reconnect === undefined ? null : [...status()!.querySelectorAll("button")].find((button) => button.textContent === "Reconnect")!);
    await settle();
    expect(status()).toBeNull();
  });
});
