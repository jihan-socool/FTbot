// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { InboundAccountView, InboundConversationDetail, InboundOverview } from "../../../shared/inbound-events";

const fixture = vi.hoisted(() => ({ dispatch: vi.fn(), api: vi.fn(), state: {} as Record<string, unknown> }));
vi.mock("@/state/store-select", () => ({ useStoreSelector: (selector: (state: unknown) => unknown) => selector(fixture.state), useStoreDispatch: () => fixture.dispatch }));
vi.mock("@/state/api", async (original) => ({ ...await original<typeof import("@/state/api")>(), api: fixture.api }));
vi.mock("../crm/crm-changes", () => ({ useCrmChanges: () => {} }));

import { useMessageBell } from "@/lib/inbound";
import { publishLiveFrame } from "@/lib/live-events";
import { CustomerView } from "../crm/CustomerView";
import { videoIdFrom } from "./ChannelSettings";
import { MessagesPage } from "./MessagesPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const account: InboundAccountView = {
  id: "a1", source: "relttk", accountId: "7000000000000000001", name: "Shop US", app: "TikTok", collect: { direct_message: true, comment: true }, videos: [{ id: "7300000000000000001", title: "Cap video" }],
  state: "running", createdAt: 1, updatedAt: 1, connection: { state: "connected", lastSyncAt: 1_000, gaps: [] }, today: { direct_message: 2, comment: 1 }, lastAt: 1_000,
};
const conversation = (id: string, name: string, text: string, more: Partial<InboundConversationDetail> = {}): InboundConversationDetail => ({
  id, account: { id: "a1", name: "Shop US", accountId: account.accountId, source: "relttk" }, kind: "direct_message", sender: { id: `s-${id}`, name }, video: null, state: "open", work: "draft", owner: { kind: "main" },
  summary: "Wants 500 units", topic: "quote", sentiment: "neutral", latest: { text, at: 1_000 }, messages: 1, unseen: true, customer: null, error: "", notes: [],
  originals: [{ key: `k-${id}`, conversationId: id, kind: "direct_message", accountName: "Shop US", senderName: name, video: null, text, sentAt: 1_000, receivedAt: 1_001, analysis: "done", topic: "quote", sentiment: "neutral", state: "open" }],
  draft: { text: "Yes. Which colour?", at: 2_000, late: false },
  steps: [{ id: "1", at: 1_100, kind: "woken", by: "Boss" }, { id: "2", at: 1_200, kind: "assigned", by: "Sales" }, { id: "3", at: 1_300, kind: "returned", by: "Sales" }, { id: "4", at: 1_400, kind: "decided", by: "Boss", detail: "review" }], ...more,
});

let kept: InboundConversationDetail[], firstPage: string[], morePages: boolean, overview: Partial<InboundOverview>, asked: [string, string, unknown][];
let root: Root;
const customer = { id: "c1", number: 1, name: "Emily", status: "lead", stage: null, email: "", phone: "", country: "", channel: "TikTok", notes: "", tags: [], openPayments: 0, lastContactAt: null, latestNote: null, createdBy: { kind: "person", name: "" }, createdAt: 1, updatedAt: 1 };
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
const button = (text: string) => [...document.querySelectorAll("button")].find((one) => one.textContent === text)!;
const click = (element: HTMLElement) => act(async () => { element.click(); });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const posts = () => asked.filter(([method]) => method !== "GET").map(([method, path, body]) => [method, path.replace("/api/inbound", ""), body]);

async function show(element: Parameters<Root["render"]>[0]) {
  await act(async () => { root.render(element); publishLiveFrame({ kind: "inbound" }); });
  await settle();
}

beforeEach(() => {
  kept = [conversation("new", "Ann", "Can I order 500 units?"), conversation("older", "Ben", "It leaks", { unseen: true })];
  firstPage = ["new"];
  morePages = false;
  overview = {};
  asked = [];
  fixture.state = { config: {}, openRecord: null };
  fixture.dispatch.mockReset();
  fixture.api.mockReset().mockImplementation(async (path: string, init: { method?: string; body?: string } = {}) => {
    asked.push([init.method ?? "GET", path, init.body ? JSON.parse(init.body) : undefined]);
    const url = new URL(path, "http://x"), [, , , part, id, what] = url.pathname.split("/");
    if (url.pathname.startsWith("/api/crm/")) return { customer, chat: { messages: [], total: 0, olderCursor: null }, payments: [], notes: [], reports: [] };
    if (part === undefined) {
      const unseen = kept.filter((one) => one.unseen);
      return { accounts: [account], today: { direct_message: 2, comment: 1 }, states: { open: 2, following: 0, resolved: 0, archived: 0 }, unseen: { count: unseen.length, latest: unseen[0]?.id ?? null }, waiting: 0, hold: null, owners: [{ kind: "main" }], ...overview };
    }
    if (part === "analysis") {
      return { total: 3, topics: [{ value: "quote", count: 1 }, { value: "pending", count: 1 }, { value: "failed", count: 1 }], states: [{ value: "open", count: 3 }], sentiments: [], videos: [], messages: kept[0]!.originals, matching: 1 };
    }
    if (part === "conversations" && !id && url.searchParams.has("before")) return { conversations: kept.filter((one) => !firstPage.includes(one.id)), total: kept.length, nextCursor: null };
    if (part === "conversations" && !id) return { conversations: kept.filter((one) => url.searchParams.has("customer") ? one.customer?.id === url.searchParams.get("customer") : firstPage.includes(one.id)), total: kept.length, nextCursor: morePages ? "1" : null };
    if (part === "conversations") {
      const at = kept.findIndex((one) => one.id === id);
      if (what === "seen") kept[at] = { ...kept[at]!, unseen: false };
      if (what === "take") kept[at] = { ...kept[at]!, owner: { kind: "person", name: "" }, state: "following", work: "person" };
      return kept[at];
    }
    return {};
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ""; });

it("lights the bell while a message is unseen, and opens the latest one", async () => {
  let bell!: NonNullable<ReturnType<typeof useMessageBell>>;
  const Bell = () => { bell = useMessageBell()!; return null; };
  await show(createElement(Bell));
  expect(bell).toMatchObject({ lit: true, label: "Message Center, new messages" });
  bell.open();
  expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "showMessages", open: "new" });
  kept = kept.map((one) => ({ ...one, unseen: false }));
  await show(createElement(Bell));
  expect(bell).toMatchObject({ lit: false, label: "Message Center" });
  bell.open();
  expect(fixture.dispatch).toHaveBeenLastCalledWith({ type: "showMessages" });
});

it("has no bell on a Team Cloud", async () => {
  fixture.state = { config: { team: { id: "t" } } };
  let bell: unknown = "unset";
  await show(createElement(() => { bell = useMessageBell(); return null; }));
  expect(bell).toBeNull();
});

it("reveals an item beyond the first page, and marks only that one seen", async () => {
  fixture.state = { config: {}, openRecord: { id: "older" } };
  await show(createElement(MessagesPage));
  expect($("[data-messages-today]")!.textContent).toBe("3");
  const detail = $('[data-message-detail="older"]')!;
  expect(detail.querySelector("blockquote")!.textContent).toBe("It leaks");
  expect(detail.textContent).toContain("Wants 500 units");
  expect(detail.textContent).toContain("Yes. Which colour?Private message · not sent");
  expect([...detail.querySelectorAll("[data-message-history] li span")].map((line) => line.textContent)).toEqual(["Boss was woken", "Assigned to Sales", "Sales returned the work", "Boss recorded a decision"]);
  expect(posts()).toEqual([["POST", "/conversations/older/seen", {}]]);
  expect(kept.map((one) => one.unseen)).toEqual([true, false]);
});

it("keeps the pages already read, and the message open on one of them, when something changes", async () => {
  morePages = true;
  await show(createElement(MessagesPage));
  await click(button("Show more"));
  await settle();
  await click($('[data-message-record="older"] > button')!);
  await settle();
  await act(async () => { publishLiveFrame({ kind: "inbound" }); });
  await settle();
  expect($('[data-message-detail="older"]')!.textContent).toContain("Wants 500 units");
  expect([...document.querySelectorAll("[data-message-record]")].map((row) => row.getAttribute("data-message-record"))).toEqual(["new", "older"]);
});

it("filters the records on the server, and a person can take one over", async () => {
  await show(createElement(MessagesPage));
  await click($('[data-messages-state="following"]')!);
  await settle();
  expect(asked.some(([, path]) => path.endsWith("/conversations?state=following"))).toBe(true);
  await click(button("Clear filters"));
  await settle();
  await click($('[data-message-record="new"] > button')!);
  await click(button("Take over"));
  expect(posts()).toContainEqual(["POST", "/conversations/new/take", {}]);
  expect(button("Return to main bot")).toBeTruthy();
});

it("says why messages wait", async () => {
  overview = { waiting: 2, hold: { code: "no-main-bot", text: "x" } };
  await show(createElement(MessagesPage));
  expect(document.body.textContent).toContain("Messages waiting: 2. There is no main bot to wake.");
});

it("draws what is unsorted and what failed, and a bar shows the messages behind it", async () => {
  await show(createElement(MessagesPage));
  await click(button("Private messages"));
  await settle();
  expect([...document.querySelectorAll<HTMLElement>("[data-analysis-bar]")].map((bar) => bar.textContent)).toEqual(["Bulk quote1", "Not sorted yet1", "Sorting failed1", "To handle3"]);
  await click($('[data-analysis-bar="topic:quote"]')!);
  await settle();
  expect(asked.at(-1)![1]).toMatch(/kind=direct_message&since=\d+&by=topic&value=quote$/);
  expect($('[data-analysis-bar="topic:quote"]')!.getAttribute("aria-pressed")).toBe("true");
  await click($("[data-analysis-originals] button")!);
  await settle();
  expect($('[data-message-detail="new"]')).not.toBeNull();
});

it("pauses an account, switches comments off by themselves, and offers email only as planned", async () => {
  await show(createElement(MessagesPage));
  await click(button("Channels"));
  await click(button("Pause"));
  await click($('[role="switch"][aria-label="Comments"]')!);
  expect(posts()).toEqual([["POST", "/accounts/a1/pause", {}], ["PATCH", "/accounts/a1", { collect: { direct_message: true, comment: false } }]]);
  const more = $('section[aria-label="Other channels"]')!;
  expect(more.textContent).toContain("EmailPlanned");
  expect(more.querySelectorAll("button, input")).toHaveLength(0);
});

it("reads a video's number from its link, and refuses a short link that has none", () => {
  expect(videoIdFrom("https://www.tiktok.com/@shop/video/7300000000000000001?lang=en")).toBe("7300000000000000001");
  expect(videoIdFrom(" 7300000000000000001 ")).toBe("7300000000000000001");
  expect(videoIdFrom("https://vm.tiktok.com/ZM8abc/")).toBeNull();
});

it("puts the conversation's workflow on its customer's page", async () => {
  kept[0] = { ...kept[0]!, customer: { id: "c1", number: 1, name: "Emily" } };
  await show(createElement(CustomerView, { id: "c1", onClosed: () => {} }));
  expect($("[data-customer-conversation]")!.dataset.customerConversation).toBe("new");
  expect(document.body.textContent).toContain("Yes. Which colour?");
  await click(button("Take over"));
  expect($("[data-customer-conversation]")!.textContent).toContain("Owner: You");
});
