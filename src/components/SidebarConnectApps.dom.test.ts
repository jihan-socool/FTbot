// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ services: {} as Record<string, { connected: boolean }>, dispatch: vi.fn() }));

vi.mock("@/state/store-select", () => ({
  useStoreSelector: (selector: (state: unknown) => unknown) => selector({ pluginsOpen: false }),
  useStoreDispatch: () => fixture.dispatch,
}));
vi.mock("@/lib/connected-apps", () => ({ preloadConnectedApps: async () => ({ services: fixture.services, authoritative: true }) }));

import { SidebarConnectApps } from "./SidebarConnectApps";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function named(services: Record<string, { connected: boolean }>) {
  fixture.services = services;
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => { root.render(createElement(SidebarConnectApps)); });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const button = document.querySelector<HTMLButtonElement>('[data-sidebar-nav="apps"]')!;
  button.click();
  const seen = [button.getAttribute("aria-label"), button.title, button.dataset.tour];
  act(() => root.unmount());
  document.body.innerHTML = "";
  return seen;
}

it("asks to connect apps until one is connected, then is simply the way into Apps", async () => {
  expect(await named({})).toEqual(["Connect apps", "Connect apps", "nav-apps"]);
  expect(await named({ github: { connected: false } }), "an app that is only listed is not connected").toEqual(["Connect apps", "Connect apps", "nav-apps"]);
  expect(await named({ github: { connected: true } })).toEqual(["Apps", "Apps", "nav-apps"]);
  expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "togglePlugins", open: true });
});
