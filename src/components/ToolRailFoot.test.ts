import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ account: null as { archived?: { count: number } } | null, remote: false, placeError: "" }));
vi.mock("@/state/store-select", () => ({
  useStoreSelector: (selector: (state: unknown) => unknown) => selector({ config: {}, bots: [{ id: "a" }, { id: "b", hidden: true }, { id: "c", hidden: true, movedTo: "x" }] }),
  useStoreDispatch: () => vi.fn(),
}));
vi.mock("./SidebarConnectApps", () => ({ SidebarConnectApps: () => createElement("i", { "data-part": "apps" }) }));
vi.mock("./UpdateIndicator", () => ({ UpdateIndicator: () => createElement("i", { "data-part": "update" }) }));
vi.mock("./SidebarFooter", () => ({ useSimplePlace: () => ({ error: fixture.placeError }), SidebarPlaceStatus: ({ place }: { place: { error: string } }) => createElement("p", { role: "alert" }, place.error) as ReactNode }));
vi.mock("./SidebarProfileMenu", () => ({
  useSimpleAccount: (place: unknown, owner: unknown, archived: { count: number } | undefined) => ({ place, owner, archived }),
  SidebarProfileMenu: ({ simple }: { simple: { archived?: { count: number } } }) => { fixture.account = simple; return createElement("i", { "data-part": "account" }); },
}));

import { ToolRailFoot } from "./ToolRailFoot";

const render = () => renderToStaticMarkup(createElement(ToolRailFoot));
beforeEach(() => {
  fixture.placeError = "";
  vi.stubGlobal("window", { ogb: undefined });
});

it("ends the rail with Connect apps, a waiting update, Settings and the account", () => {
  const html = render();
  const order = ['data-part="apps"', 'data-part="update"', 'aria-label="Settings"', 'data-part="account"'].map((marker) => html.indexOf(marker));
  expect(order[0]).toBeGreaterThan(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));
});

it("gives the account menu the archived bots, without those that moved away, and none on a remote client", () => {
  render();
  expect(fixture.account!.archived).toMatchObject({ count: 1 });
  vi.stubGlobal("window", { ogb: { remoteClient: { active: true } } });
  render();
  expect(fixture.account!.archived).toBeUndefined();
});

it("says why another place could not be opened", () => {
  expect(render()).not.toContain('role="alert"');
  fixture.placeError = "Couldn't open the list.";
  expect(render()).toContain("Couldn&#x27;t open the list.");
});
