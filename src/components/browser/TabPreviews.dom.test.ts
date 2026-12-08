// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetched = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/page-visible", () => ({ usePageVisible: () => true }));
vi.mock("@/lib/relay-server", () => ({
  serverFetch: async (path: string) => {
    fetched.push(path);
    return new Response(new Blob(["jpeg"], { type: "image/jpeg" }), { status: 200 });
  },
}));

const { TabPreviews } = await import("./TabPreviews");

let host: HTMLDivElement;
let root: Root;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  fetched.length = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  URL.createObjectURL = vi.fn(() => "blob:picture");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

const tabs = [
  { tabId: "t1", title: "Shop", url: "https://shop.example/orders", active: true },
  { tabId: "t2", title: "", url: "https://www.tiktok.com/", active: false },
];

describe("tab previews", () => {
  it("shows a picture of each tab, taken in this conversation's browser", async () => {
    flushSync(() => root.render(createElement(TabPreviews, { botId: "scout", tabs, scope: { threadId: "th-1" }, ready: true, onOpen: vi.fn(), onClose: vi.fn(), onNew: vi.fn() })));
    await settle();
    await settle();
    expect(fetched.sort()).toEqual([
      "/api/bots/scout/browser/tabs/t1/preview?threadId=th-1",
      "/api/bots/scout/browser/tabs/t2/preview?threadId=th-1",
    ]);
    expect(host.querySelectorAll("[data-tab-preview] img")).toHaveLength(2);
    expect(host.textContent).toContain("www.tiktok.com");
  });

  it("opens, closes and adds tabs, and takes no picture while the browser is not ready", async () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const onNew = vi.fn();
    flushSync(() => root.render(createElement(TabPreviews, { botId: "scout", tabs, scope: {}, ready: false, onOpen, onClose, onNew })));
    await settle();
    expect(fetched).toEqual([]);
    flushSync(() => root.render(createElement(TabPreviews, { botId: "scout", tabs, scope: {}, ready: true, onOpen, onClose, onNew })));
    const card = host.querySelector("[data-tab-preview='t2']")!;
    flushSync(() => card.querySelectorAll("button")[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    flushSync(() => card.querySelectorAll("button")[1]!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const buttons = host.querySelectorAll("button");
    flushSync(() => buttons[buttons.length - 1]!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onOpen).toHaveBeenCalledWith("t2");
    expect(onClose).toHaveBeenCalledWith("t2");
    expect(onNew).toHaveBeenCalledOnce();
  });
});
