import { router } from "expo-router";
import { beforeEach, expect, it, vi } from "vitest";
import type { PairedBot } from "../ftbot/roster";

const draft = vi.hoisted(() => ({ text: "", bindings: [] as unknown[] }));
vi.mock("../composer/composer-draft", () => ({
  composerDraftScope: (...scope: unknown[]) => ({ scope }),
  readComposerDraft: () => ({ ...draft }),
  writeComposerDraft: (_scope: unknown, text: string, bindings: unknown[]) => Object.assign(draft, { text, bindings }),
}));

import { useMainChat } from "./use-main-chat";

const main = { id: "b1", name: "FTbot", threadId: "t1" } as PairedBot;

beforeEach(() => Object.assign(draft, { text: "", bindings: [] }));

it("adds to an existing draft once and keeps its mentions", () => {
  Object.assign(draft, { text: "Already here", bindings: ["mention"] });
  const chat = useMainChat(main, vi.fn());
  chat.draft("About the cap");
  chat.draft("About the cap", { leaving: true });
  expect(draft).toEqual({ text: "Already here About the cap", bindings: ["mention"] });
  const route = { pathname: "/thread", params: { botId: "b1", name: "FTbot", entry: "main" } };
  expect(router.push).toHaveBeenCalledExactlyOnceWith(route);
  expect(router.replace).toHaveBeenCalledExactlyOnceWith(route);
});

it("writes and opens nothing while the main bot is unknown", () => {
  const missing = vi.fn();
  const chat = useMainChat(null, missing);
  chat.open();
  chat.draft("About the cap");
  expect(missing).toHaveBeenCalledTimes(2);
  expect(draft.text).toBe("");
  expect(router.push).not.toHaveBeenCalled();
});
