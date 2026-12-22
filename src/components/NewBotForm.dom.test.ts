// @vitest-environment happy-dom
// New bot on this computer, through the real store and the real form, against a server that only writes down what it is
// asked: nothing is written before Create bot, and Create bot makes one bot however often it is pressed.
import { createElement, type Dispatch } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { BOT_ROLES } from "@/lib/bot-roles";
import { StoreProvider, useStore, type Action } from "@/state/store";
import { NewBotFormHost } from "./NewBotFormHost";
import { NewBotDialog } from "./lazy-screens";

interface Sent { method: string; path: string; body: Record<string, unknown> | undefined }
let host: HTMLDivElement;
let root: Root;
let sent: Sent[];
let dispatch: Dispatch<Action>;
let release: (() => void) | undefined;

const engine = { instanceId: "claude", displayName: "Claude", driverKind: "claudeAgent", status: "ready", models: [{ id: "sonnet", name: "Sonnet" }], approvalModes: ["ask", "auto"] };
const defaults = { defaults: { profile: { approvalMode: "ask" }, memory: {}, skills: [], routines: [] }, modelSelection: { instanceId: "claude", model: "sonnet" }, suggestedName: "Scout" };
const writes = () => sent.filter((request) => request.method !== "GET");
const creates = () => writes().filter((request) => request.path === "/api/bots");
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((candidate) => candidate.textContent?.trim() === name)!;
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

async function open(action: Action = { type: "newBot" }) {
  dispatch(action);
  await vi.waitFor(() => expect(button("Create bot")?.disabled).toBe(false));
}
/** A native button: Enter while it has the focus presses it, and goes on pressing it while the key is held. */
const enter = (target: HTMLButtonElement, repeat: boolean) => {
  target.focus();
  if (target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, repeat })) && !target.disabled) target.click();
};

beforeEach(async () => {
  setLocale("en");
  sent = [];
  release = undefined;
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input instanceof Request ? input.url : input), "http://localhost").pathname;
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    sent.push({ method, path, body });
    if (path === "/api/bot-defaults") return json(defaults);
    if (path === "/api/bot-presets") return json({ presets: [] });
    if (path === "/api/instances") return json({ instances: [engine] });
    const bot = { id: "made", threadId: "made-main", messages: [], modelSelection: defaults.modelSelection, color: "green", ...body };
    if (path === "/api/bots" && method === "POST") {
      await new Promise<void>((resolve) => { release = resolve; });
      return json({ bot });
    }
    if (path === "/api/bots/made") return json({ bot });
    return json({});
  }));
  await NewBotDialog.preload();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  function Capture() { dispatch = useStore().dispatch; return null; }
  flushSync(() => root.render(createElement(StoreProvider, null, createElement(Capture), createElement(NewBotFormHost))));
  await settle();
  sent = [];
});
afterEach(() => {
  release?.();
  flushSync(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("New bot on this computer", () => {
  it("opens the form before anything is written, and Cancel, Close and Escape make nothing", async () => {
    for (const leave of [
      () => button("Cancel").click(),
      () => dialog()!.querySelector<HTMLButtonElement>("[aria-label=Close]")!.click(),
      () => dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })),
    ]) {
      await open();
      expect(writes()).toEqual([]);
      leave();
      await vi.waitFor(() => expect(dialog()).toBeNull());
      await settle();
      expect(writes()).toEqual([]);
    }
  });

  it.each([
    ["a double click", () => { button("Create bot").click(); button("Create bot").click(); }],
    ["Enter pressed and held", () => { const create = button("Create bot"); for (let press = 0; press < 5; press++) enter(create, press > 0); }],
  ])("makes one bot from %s, with the role and permissions chosen", async (_name, submit) => {
    await open({ type: "newBot", section: "Ops" });
    const role = BOT_ROLES[0]!;
    const select = [...dialog()!.querySelectorAll("select")].find((candidate) => [...candidate.options].some((option) => option.value === role.id))!;
    select.value = role.id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect([...dialog()!.querySelectorAll("input")].some((input) => input.value === role.name)).toBe(true));
    button("Permissions").click();
    await vi.waitFor(() => expect(dialog()!.querySelector("[aria-haspopup=menu]")).not.toBeNull());
    dialog()!.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!.click();
    await vi.waitFor(() => expect(dialog()!.querySelectorAll("[role=menuitemradio]").length).toBeGreaterThan(1));
    const mode = [...dialog()!.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((option) => option.getAttribute("aria-checked") === "false" && !option.disabled)!;
    mode.click();
    await settle();
    expect(writes()).toEqual([]);

    submit();
    await vi.waitFor(() => expect(creates()).toHaveLength(1));
    submit();
    dispatch({ type: "newBot" });
    await settle();
    release!();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await settle();
    expect(creates()).toHaveLength(1);
    expect(creates()[0]!.body).toMatchObject({ name: role.name, title: role.title, section: "Ops" });
    const saved = writes().filter((request) => request.path === "/api/bots/made" && request.method === "PATCH");
    expect(saved[0]!.body).toMatchObject({ soul: role.soul, approvalMode: "auto" });
  });
});
