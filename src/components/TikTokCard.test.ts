// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { loadLocale, setLocale } from "@/lib/i18n";
import type { TikTokCard as Card, TikTokPlanView } from "../../shared/tiktok";

const fixture = vi.hoisted(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  class ApiError extends Error { body: unknown; constructor(body: unknown) { super("refused"); this.body = body; } }
  return { api: vi.fn(), ApiError };
});
vi.mock("@/state/store", () => ({ api: fixture.api, ApiError: fixture.ApiError }));

import { TikTokCard } from "./TikTokCard";

const at = Date.UTC(2026, 11, 27, 9);
const asking: Card = {
  recommendationId: "rec-1", phase: "asking", goal: "views", account: "Fixture Studio", runDays: 2, rationale: "It holds people longer than usual.",
  post: { id: "1", url: "https://www.tiktok.com/@fixture_studio/video/1", title: "Behind the scenes", publishedAt: at, durationSec: 20 }, observedAt: at,
  counts: { views: 9000, likes: 720, comments: null, shares: 90 }, evidence: [{ metric: "completionRate", value: 0.48, baseline: 0.31, ratio: 1.55, sample: 10 }],
  ask: { currency: "USD", minimum: "40", precision: 2 },
};
const plan: TikTokPlanView = {
  proposalId: "7b0f8a52-6a43-4a5e-9a3e-0f7f3c1f2a11", revision: 2, digest: "abc", expiresAt: at, action: "launch", advertiser: { id: "700", name: "Fixture Ads" }, identity: { name: "Fixture Studio" },
  objective: "VIDEO_VIEWS", optimization: "ENGAGED_VIEW", bid: "lowest-cost", markets: ["US"], ages: ["AGE_25_34", "AGE_55_100"], startsAt: at, endsAt: at + 172_800_000, timeZone: "UTC", total: { currency: "USD", amount: "50" },
};
let host: HTMLDivElement;
let root: Root;
const draw = (card: Card) => act(async () => { root.render(createElement(TikTokCard, { card })); });
const button = (name: string) => [...host.querySelectorAll("button")].find((one) => one.textContent === name);
const press = (name: string) => act(async () => { button(name)!.click(); });
const sent = () => fixture.api.mock.calls.map(([path, init]) => [path, init.body ? JSON.parse(init.body) : undefined]);

beforeEach(() => { fixture.api.mockReset().mockResolvedValue({}); setLocale("en"); host = document.body.appendChild(document.createElement("div")); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); setLocale("en"); });

it("asks with an empty amount, and says what TikTok did not report instead of a zero", async () => {
  await draw(asking);
  const field = host.querySelector<HTMLInputElement>("[data-tiktok-amount]")!;
  expect(field.value).toBe("");
  expect(button("Review plan")!.disabled).toBe(true);
  expect(host.textContent).toContain("Not reported comments");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "50");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Review plan");
  expect(sent()).toEqual([["/api/tiktok/cards/rec-1/amount", { amount: "50" }]]);
});

it("names the total on the button and confirms the stored plan by its own terms", async () => {
  await draw({ ...asking, phase: "review", plan });
  expect(host.textContent).toContain("55+");
  await press("Promote this video · USD 50 total");
  expect(sent()).toEqual([["/api/tiktok/cards/rec-1/confirm", { proposalId: plan.proposalId, revision: 2, digest: "abc" }]]);
  await press("Edit");
  await press("Cancel");
  expect(sent().slice(1).map(([path]) => path)).toEqual(["/api/tiktok/cards/rec-1/edit", "/api/tiktok/cards/rec-1/cancel"]);
});

it("shows a finding without an amount field while money cannot be asked for", async () => {
  const { ask: _, ...finding } = asking;
  await draw({ ...finding, phase: "finding", blocker: "business-not-connected" });
  expect(host.querySelector("[data-tiktok-amount]")).toBeNull();
  expect(host.textContent).toContain("connect TikTok for Business in Plugins");
});

it("says a lost answer is being checked, offers no second launch, and shows a refusal in words", async () => {
  await draw({ ...asking, phase: "unresolved", launch: { total: plan.total, endsAt: plan.endsAt, reserved: plan.total, live: "unknown", campaignId: "c-1" } });
  expect(host.textContent).toContain("never sends the same step twice");
  expect(host.querySelector("[data-tiktok-confirm]")).toBeNull();
  fixture.api.mockRejectedValueOnce(new fixture.ApiError({ error: "x", errorKey: "serverError.tiktok.unreachable" }));
  await press("Check again");
  expect(host.querySelector('[role="alert"]')!.textContent).toBe("TikTok could not be reached. Try again in a minute.");
});

it("says why a promotion did not start, and that nothing was spent", async () => {
  await draw({ ...asking, phase: "stopped", launch: { total: plan.total, endsAt: plan.endsAt, live: "no", campaignId: "c-1" } });
  expect(host.textContent).toContain("is switched off, and nothing was spent");
  expect(button("Check again")).toBeUndefined();
});

it("reads in Chinese", async () => {
  await loadLocale("zh");
  setLocale("zh");
  await draw({ ...asking, phase: "review", plan });
  expect(button("推广这个视频 · 共 USD 50")).toBeTruthy();
});
