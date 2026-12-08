// @vitest-environment happy-dom
import { createElement, type ComponentProps } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChromeRow } from "./ChromeRow";

let host: HTMLDivElement;
let root: Root;
const click = (element: Element | null | undefined) => flushSync(() => element!.dispatchEvent(new MouseEvent("click", { bubbles: true })));

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

const tabs = [
  { tabId: "t1", title: "Orders", url: "https://shop.example/orders", active: true },
  { tabId: "t2", title: "TikTok", url: "https://www.tiktok.com/", active: false },
];

function render(onCommand: ComponentProps<typeof ChromeRow>["onCommand"], shown = tabs) {
  flushSync(() => root.render(createElement(ChromeRow, {
    botName: "Scout", tabs: shown, nav: { url: "https://shop.example/orders", loading: false, canGoBack: false, canGoForward: false },
    connected: true, control: null, takeStatus: "", commandsReady: true, profileName: "Work", fullscreen: false, maximized: false, menu: null,
    onCommand, onAddress: vi.fn(), onTake: vi.fn(), onHandBack: vi.fn(), onFullscreen: vi.fn(), onMaximize: vi.fn(), onProfiles: vi.fn(),
  })));
}

describe("the tab menu", () => {
  it("switches to any tab, also when the strip has no room for it", () => {
    const onCommand = vi.fn();
    render(onCommand);
    const items = host.querySelectorAll("[data-browser-tab-menu] [role='menuitemradio']");
    expect([...items].map((item) => item.textContent)).toEqual(["Orders", "TikTok"]);
    click(items[1]);
    expect(onCommand).toHaveBeenCalledWith({ type: "tabSelect", tabId: "t2" });
  });

  it("reopens a tab the person closed, at its address", () => {
    const onCommand = vi.fn();
    render(onCommand);
    click(host.querySelector("[aria-label='Close TikTok']"));
    expect(onCommand).toHaveBeenCalledWith({ type: "tabClose", tabId: "t2" });
    render(onCommand, [tabs[0]!]);
    const reopen = host.querySelector("[data-browser-tab-menu] [role='menuitem']");
    expect(reopen?.textContent).toBe("TikTok");
    click(reopen);
    expect(onCommand).toHaveBeenLastCalledWith({ type: "tabNew", url: "https://www.tiktok.com/" });
    expect(host.querySelector("[data-browser-tab-menu]")).toBeNull();
  });

  it("keeps the menu inside the panel", () => {
    render(vi.fn());
    const menu = host.querySelector("[data-browser-tab-menu] [role='menu']");
    expect(menu?.className).toContain("max-w-[calc(100%-1rem)]");
    expect(host.querySelector("[data-browser-tab-menu]")?.className).not.toContain("relative");
  });
});
