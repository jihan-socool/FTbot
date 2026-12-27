// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../query/query";
import { useCrmFreshness, useCustomer } from "./crm-queries";

const state = vi.hoisted(() => ({ api: vi.fn(), listeners: new Set<() => void>(), foreground: true }));
vi.mock("../api/api", () => ({
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => "ftbot",
  isServerReachable: () => true,
  subscribeServerReachable: () => () => undefined,
}));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../platform/app-foreground", () => ({ useAppForeground: () => state.foreground }));
vi.mock("../ftbot/live", () => ({
  onCrmChanged: (listener: () => void) => {
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  },
}));
vi.mock("../ftbot/use-computer-query", () => ({
  askComputer: (read: (client: unknown, signal: AbortSignal) => unknown, signal: AbortSignal) => read({ api: state.api }, signal),
}));
vi.mock("./computer-link", () => ({ useComputerLink: () => ({ key: "mac-a", online: true }) }));

function Customer({ focused }: { focused: boolean }) {
  useCrmFreshness(focused);
  const read = useCustomer("c1");
  return <p>{read.state === "ready" ? read.data.customer.name : read.state}</p>;
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queryClient.clear();
  state.foreground = true;
  state.api.mockReset().mockResolvedValue({ customer: { name: "Before" } });
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const render = (focused: boolean) => act(async () => root.render(<Customer focused={focused} />));

/** The query library tells its readers in a timer of its own, so an answer shows some turns after it arrives. */
const shows = (text: string) =>
  vi.waitFor(async () => {
    await act(flush);
    expect(container.textContent).toBe(text);
  });

it("shows a customer's change while their screen is in front, and stops listening behind another", async () => {
  await render(true);
  await shows("Before");

  state.api.mockResolvedValue({ customer: { name: "After" } });
  await act(async () => {
    for (const listener of state.listeners) listener();
  });
  await shows("After");

  await render(false);
  expect(state.listeners.size).toBe(0);
});

it("reads again when the app returns to the foreground", async () => {
  await render(true);
  await shows("Before");
  state.foreground = false;
  await render(true);
  state.api.mockResolvedValue({ customer: { name: "After" } });
  state.foreground = true;
  await render(true);
  await shows("After");
});
