import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock("@/state/store-select", async (original) => ({
  ...await original<typeof import("@/state/store-select")>(),
  useStoreSelector: (selector: (state: unknown) => unknown) => selector(fixture.state),
  useStoreDispatch: () => vi.fn(),
}));
vi.mock("@/lib/cloud-files", () => ({ useCloudFilesReady: () => false }));
vi.mock("@/lib/use-feature", () => ({ useFeature: () => false }));

import { useToolItems } from "./SidebarProfileMenu";

function places(config: Record<string, unknown>, phone?: boolean): string[] {
  fixture.state = { activeView: "chat", config };
  let keys: string[] = [];
  function Capture() { keys = useToolItems()({ automationsNeedYou: false, phone }).map((item) => item.key); return null; }
  renderToStaticMarkup(createElement(Capture));
  return keys;
}

describe("the places Simple mode offers", () => {
  it("leads with Business, the Message Center and Customers on a computer, and has none of them at phone width or on a Team Cloud", () => {
    expect(places({}).slice(0, 3)).toEqual(["business", "messages", "crm"]);
    for (const keys of [places({}, true), places({ team: { id: "t" } })]) {
      expect(keys).toContain("automations");
      expect(keys).not.toContain("business");
      expect(keys).not.toContain("messages");
      expect(keys).not.toContain("crm");
    }
  });
});
