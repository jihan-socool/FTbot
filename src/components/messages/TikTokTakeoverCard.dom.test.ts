// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { TikTokTakeoverOffer } from "../../../shared/tiktok-takeover";

const fixture = vi.hoisted(() => ({ api: vi.fn(), dispatch: vi.fn() }));
vi.mock("@/state/store-select", () => ({ useStoreSelector: (selector: (state: unknown) => unknown) => selector({ config: {} }), useStoreDispatch: () => fixture.dispatch }));
vi.mock("@/state/api", async (original) => ({ ...await original<typeof import("@/state/api")>(), api: fixture.api }));

import { ApiError } from "@/state/api";
import { TikTokTakeoverCard } from "./TikTokTakeoverCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
const show = (offer: Partial<TikTokTakeoverOffer> = {}) => act(async () => { root.render(createElement(TikTokTakeoverCard, { threadId: "t", messageId: "m", offer: { kind: "tiktokTakeover", signedIn: "browser", name: "Juno", ...offer } })); });
const page = () => document.body.textContent!;
const press = (text: string) => act(async () => { [...document.querySelectorAll("button")].find((one) => one.textContent === text)!.click(); });
beforeEach(() => { fixture.api.mockReset().mockResolvedValue({ ok: true }); fixture.dispatch.mockReset(); root = createRoot(document.body.appendChild(document.createElement("div"))); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ""; });

it("asks, saying what it does and what it risks, and sends the answer", async () => {
  await show();
  expect(page()).toContain("Juno's browser is signed in to TikTok. Want me to take over");
  for (const part of ["Nothing is sent. Each new one uses AI.", "an unofficial program"]) expect(page()).toContain(part);
  await press("Take over");
  await press("Not now");
  expect(fixture.api.mock.calls).toEqual([true, false].map((yes) => ["/api/inbound/offer", { method: "POST", body: JSON.stringify({ threadId: "t", messageId: "m", yes }) }]));
});

it("follows the connection, says why it failed and offers it again, and leads to what comes in", async () => {
  await show({ answer: "working" });
  expect(page()).toContain("Connecting…");
  expect(document.querySelectorAll("button")).toHaveLength(0);
  await show({ problem: "signed-out" });
  expect(page()).toContain("no longer signed in to TikTok");
  fixture.api.mockRejectedValueOnce(new ApiError("This offer is gone.", 404, { error: "This offer is gone." }));
  await press("Try again");
  expect(page()).toContain("This offer is gone.");
  await show({ answer: "notNow" });
  expect([page().includes("in Message Center under Channels"), document.querySelectorAll("button").length]).toEqual([true, 0]);
  await show({ answer: "done" });
  await press("Open Message Center");
  expect(fixture.dispatch).toHaveBeenCalledWith({ type: "showMessages" });
});
