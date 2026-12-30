// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), api: vi.fn() }));
vi.mock("@/state/store-select", async (original) => ({ ...await original<typeof import("@/state/store-select")>(), useStoreDispatch: () => fixture.dispatch, useStoreSelector: (selector: (state: unknown) => unknown) => selector({ config: {} }) }));
vi.mock("@/state/api", async (original) => ({ ...await original<typeof import("@/state/api")>(), api: fixture.api }));
vi.mock("./crm-changes", () => ({ useCrmChanges: () => {} }));

import { CrmPage } from "./CrmPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const by = { kind: "bot", name: "Nova" };
const customer = { id: "c1", number: 1, name: "Emily", status: "lead", stage: null, email: "", phone: "", country: "", channel: "WhatsApp", notes: "", tags: [], openPayments: 0, lastContactAt: null, latestNote: null, createdBy: by, createdAt: 1, updatedAt: 1 };
const message = (id: string, from: string, text: string, at: number) => ({ id, from, text, at, app: "WhatsApp", by });
let chat: { messages: unknown[]; total: number; olderCursor: string | null };
const payments = [{ id: "p1", customerId: "c1", label: "Deposit", amount: 5_000, currency: "USD", dueOn: "2026-01-31", paidAt: null, createdBy: by, createdAt: 1 }];
const reports = [{ id: "r1", kind: "order", stage: "confirmed", customer: { id: "c1", name: "Emily" }, what: "Navy caps, embroidered", said: "Yes, in 7 days?", quantity: "200", amount: 96_000, currency: "USD", at: 3_000, app: "WhatsApp", ref: "x", inquiryId: null, bot: { id: "b", name: "Nova" }, threadId: "t", excluded: false, createdAt: 1, updatedAt: 1 }];
let root: Root;
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 230)));
const click = (element: HTMLElement) => act(async () => { element.click(); });

beforeEach(async () => {
  chat = { messages: [message("m1", "customer", "Do you ship to Spain?", 1_000), message("m2", "us", "Yes, in 7 days.", 2_000)], total: 2, olderCursor: null };
  fixture.dispatch.mockReset();
  fixture.api.mockReset().mockImplementation(async (path: string) => path.includes("/messages?") ? { messages: [message("m0", "customer", "Hi", 500)], total: 3, olderCursor: null }
    : path.startsWith("/api/crm/customers?") ? { customers: [customer], tags: [], more: false, nextCursor: null } : { customer, chat, payments, notes: [], reports });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => { root.render(createElement(CrmPage)); });
  await settle();
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ""; });

it("opens a customer in place of the list, and Back or Escape returns to the row it was opened from", async () => {
  for (const leave of [() => click($('[data-crm-customer] [aria-label="Back to customers"]')!), () => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); })]) {
    await click($('[data-crm-row="c1"]')!);
    expect($('[data-crm-customer="c1"] h1')!.textContent).toContain("Emily");
    expect(document.activeElement!.getAttribute("aria-label")).toBe("Back to customers");
    expect($("[data-crm-customers]")!.closest(".hidden")).not.toBeNull();
    await leave();
    expect($("[data-crm-customer]")).toBeNull();
    expect(document.activeElement).toBe($('[data-crm-row="c1"]'));
  }
  expect(fixture.dispatch, "neither leaves for the chats").not.toHaveBeenCalled();
});

it("draws the conversation as bubbles, the customer's and ours, and reads earlier ones on request", async () => {
  chat.olderCursor = "1000.1";
  await click($('[data-crm-row="c1"]')!);
  const lines = () => [...document.querySelectorAll<HTMLElement>("[data-crm-line]")].map((line) => [line.dataset.crmLine, line.querySelector("p")!.textContent]);
  expect(lines()).toEqual([["customer", "Do you ship to Spain?"], ["us", "Yes, in 7 days."], ["customer", "Yes, in 7 days?"]]);
  await click([...document.querySelectorAll("button")].find((button) => button.textContent === "Earlier messages")!);
  expect(fixture.api).toHaveBeenCalledWith("/api/crm/customers/c1/messages?before=1000.1");
  expect(lines()[0]).toEqual(["customer", "Hi"]);
  expect([...document.querySelectorAll("button")].some((button) => button.textContent === "Earlier messages")).toBe(false);
});

it("shows what they want and who they are to read, with nothing to edit", async () => {
  await click($('[data-crm-row="c1"]')!);
  const about = $("aside")!;
  expect(about.querySelector("[data-crm-need]")!.textContent).toMatch(/Navy caps, embroidered.*Confirmed.*Quantity 200 · \$960.*Order · WhatsApp/);
  expect(about.textContent).toContain("Unpaid, due 2026-01-31");
  expect(about.textContent, "a field nobody filled is left out").not.toContain("Email");
  expect(about.querySelectorAll("input, select, textarea, button")).toHaveLength(0);
});

it("says how messages get there while there are none", async () => {
  reports.length = 0;
  chat = { messages: [], total: 0, olderCursor: null };
  await click($('[data-crm-row="c1"]')!);
  expect($("[data-crm-chat]")!.textContent).toContain("No messages yet");
});
