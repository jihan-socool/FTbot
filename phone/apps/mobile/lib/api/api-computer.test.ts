import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../settings/ai-consent", () => ({ promptAiConsent: vi.fn(), promptPageRevisionConsent: vi.fn() }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../notifications/live-notifications.js", () => ({
  resumeLiveNotifications: vi.fn(async () => undefined),
  stopLiveNotifications: vi.fn(async () => undefined),
}));
vi.mock("./network-cache.js", () => ({ clearNetworkCache: vi.fn() }));
vi.mock("../ftbot/computer", () => ({
  currentComputer: () => ({ pairing: { name: "Mac" } }),
  loadComputer: async () => null,
  explainStop: (error: unknown) => error,
}));
const signals = vi.hoisted(() => [] as AbortSignal[]);
vi.mock("../ftbot/rpc", () => ({
  ftbotRpc: (_client: unknown, _procedure: string, _body: unknown, signal: AbortSignal) => {
    signals.push(signal);
    return new Promise(() => {});
  },
}));

import { rpc } from "./api.js";

afterEach(() => {
  signals.length = 0;
});

describe("requests to the paired computer", () => {
  it("stop when they time out", async () => {
    await expect(rpc("threads/markRead", { botId: "b1" }, { timeoutMs: 5 })).rejects.toThrow("Could not reach the server");
    expect(signals[0]?.aborted).toBe(true);
  });

  it("stop when the caller cancels", async () => {
    const abort = new AbortController();
    const call = rpc("threads/markRead", { botId: "b1" }, { signal: abort.signal, timeoutMs: null });
    abort.abort(new Error("left the chat"));
    await expect(call).rejects.toThrow("left the chat");
    expect(signals[0]?.aborted).toBe(true);
  });
});
