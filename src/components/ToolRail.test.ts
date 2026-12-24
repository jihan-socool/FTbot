import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), state: {} as Record<string, unknown>, capabilities: {} as Record<string, unknown>, needYou: false }));
vi.mock("@/state/store-select", () => ({
  useStoreSelector: (selector: (state: unknown) => unknown) => selector(fixture.state),
  useStoreDispatch: () => fixture.dispatch,
}));
vi.mock("./DesktopCapabilities", async (original) => ({
  ...await original<typeof import("./DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: fixture.capabilities }),
}));
vi.mock("./SidebarInboxRow", () => ({ SidebarInboxRow: ({ look }: { look: string }) => createElement("i", { "data-inbox": look }) }));
vi.mock("./ToolRailFoot", () => ({ ToolRailFoot: () => createElement("i", { "data-foot": "" }) }));
vi.mock("./SidebarFooterNav", () => ({ useAutomationsNeedYou: () => fixture.needYou }));
vi.mock("./SidebarProfileMenu", () => ({
  useToolItems: () => (extra: { automationsNeedYou: boolean }) => [
    { key: "business", label: "Business", icon: null, active: fixture.state.activeView === "business", onSelect: () => fixture.dispatch({ type: "showBusiness" }) },
    { key: "automations", label: "Automations", icon: null, active: false, attention: extra.automationsNeedYou, onSelect: () => {} },
  ],
}));

import { ToolRail } from "./ToolRail";

type Props = { children?: ReactNode; [key: string]: unknown };
const nodes = (value: ReactNode): ReactElement<Props>[] => Children.toArray(value).flatMap((child) =>
  isValidElement<Props>(child) ? [child, ...nodes(child.props.children)] : []);
function render() {
  let tree!: ReactNode;
  function Capture() { tree = ToolRail(); return tree; }
  const html = renderToStaticMarkup(createElement(Capture));
  return { html, item: (key: string) => nodes(tree).find((node) => node.props["data-tool-rail-item"] === key)! };
}

beforeEach(() => {
  fixture.dispatch.mockReset();
  fixture.state = { activeView: "chat", bots: [], groups: [], pendingQueued: {} };
  fixture.capabilities = { windowChrome: "native" };
  fixture.needYou = false;
});

describe("the icon rail of Simple mode", () => {
  it("leads with the chats, names every icon, and marks the page on screen", () => {
    const { html, item } = render();
    expect([...html.matchAll(/data-tool-rail-item="([^"]+)" aria-label="([^"]+)" title="([^"]+)"/g)].map((match) => match.slice(1))).toEqual([
      ["chats", "Chats", "Chats"], ["business", "Business", "Business"], ["automations", "Automations", "Automations"],
    ]);
    expect(item("chats").props["aria-current"]).toBe("page");
    fixture.state = { ...fixture.state, activeView: "business" };
    expect(render().item("chats").props["aria-current"]).toBeUndefined();
    expect(render().item("business").props["aria-current"]).toBe("page");
  });

  it("has the Inbox right after the chats, and its foot last", () => {
    const { html } = render();
    const order = ['data-tool-rail-item="chats"', 'data-inbox="rail"', 'data-tool-rail-item="business"', "data-foot"].map((marker) => html.indexOf(marker));
    expect(order[0]).toBeGreaterThan(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("lets every click through the bar that drags the window, the Inbox's too", () => {
    fixture.capabilities = { windowChrome: "mac-inset", windowFrame: true };
    // app-region counts only on an element that draws a box, so the wrapper can't be `display: contents`.
    expect(render().html).toMatch(/<div class="shrink-0 empty:hidden" style="-webkit-app-region:no-drag"><i data-inbox="rail">/);
  });

  it("opens a page and goes back to the chats", () => {
    const { item } = render();
    (item("business").props.onClick as () => void)();
    (item("chats").props.onClick as () => void)();
    expect(fixture.dispatch.mock.calls).toEqual([[{ type: "showBusiness" }], [{ type: "showChat" }]]);
  });

  it("marks automations that need the person", () => {
    expect(render().html).not.toContain("data-tool-rail-attention");
    fixture.needYou = true;
    expect(render().html).toContain("data-tool-rail-attention");
  });

  it("is hidden at phone width, and keeps clear of the Mac window buttons when the window draws no frame", () => {
    expect(render().html).toContain("max-md:hidden");
    fixture.capabilities = { windowChrome: "mac-inset", windowFrame: false };
    expect(render().html).toMatch(/class="[^"]*\bpt-12\b/);
    fixture.capabilities = { windowChrome: "mac-inset", windowFrame: true };
    expect(render().html).toMatch(/class="[^"]*\bbg-frame\b/);
  });
});
