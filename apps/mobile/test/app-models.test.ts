import { describe, expect, it } from "vitest";

import { choose, engineChoices, modelChangeRequest, modelLabel, sameModel, threadModel, type WireInstance } from "../src/lib/models.ts";
import type { WireBot } from "../src/lib/model.ts";

const claude: WireInstance = {
  instanceId: "claudeAgent",
  driverKind: "claudeAgent",
  displayName: "Claude",
  access: "subscription",
  snapshot: { state: "available", authenticated: true },
  models: { default: "sonnet", options: [{ id: "sonnet", label: "Sonnet 4.5" }, { id: "opus", label: "Opus 4.8", effortLevels: ["low", "high", "max"] }] },
  capabilities: { effortLevels: ["low", "medium", "high"] },
};
const codex: WireInstance = {
  instanceId: "codex",
  driverKind: "codex",
  displayName: "",
  snapshot: { state: "available" },
  models: { default: "gpt-5.5", options: [{ id: "gpt-5.5", label: "GPT-5.5" }] },
};
const signedOut: WireInstance = { ...codex, instanceId: "codex-2", snapshot: { state: "available", authenticated: false } };
const missing: WireInstance = { ...codex, instanceId: "gemini", snapshot: { state: "unavailable", reason: "Not installed" } };
const empty: WireInstance = { ...codex, instanceId: "ollama", models: { default: "", options: [] } };

const bot = {
  id: "scout",
  threadId: "t1",
  modelSelection: { instanceId: "claudeAgent", model: "sonnet" },
  tasks: [{ threadId: "t1" }, { threadId: "t2", modelSelection: { instanceId: "codex", model: "gpt-5.5" } }],
} as unknown as WireBot;

describe("the computer's models on the phone", () => {
  it("offers only engines that can run a chat now, each with its models", () => {
    expect(engineChoices([claude, codex, signedOut, missing, empty])).toEqual([
      { instanceId: "claudeAgent", name: "Claude", access: "subscription", models: claude.models.options },
      { instanceId: "codex", name: "codex", models: codex.models.options },
    ]);
  });

  it("reads a conversation's own model, else its bot's", () => {
    expect(threadModel(bot, "t2")).toEqual({ instanceId: "codex", model: "gpt-5.5" });
    expect(threadModel(bot, "t1")).toEqual({ instanceId: "claudeAgent", model: "sonnet" });
    expect(threadModel(bot, undefined)).toEqual({ instanceId: "claudeAgent", model: "sonnet" });
  });

  it("names a model by its engine and label, and by its id when the list lacks it", () => {
    expect(modelLabel([claude, codex], { instanceId: "claudeAgent", model: "opus" })).toBe("Claude · Opus 4.8");
    expect(modelLabel([claude], { instanceId: "claudeAgent", model: "haiku" })).toBe("Claude · haiku");
    expect(modelLabel(null, { instanceId: "claudeAgent", model: "opus" })).toBe("opus");
  });

  it("keeps the effort only where the new model takes it", () => {
    const current = { instanceId: "claudeAgent", model: "sonnet", effort: "high" as const };
    expect(choose(claude, claude.models.options[1]!, current)).toEqual({ instanceId: "claudeAgent", model: "opus", effort: "high" });
    expect(choose(claude, claude.models.options[1]!, { ...current, effort: "medium" })).toEqual({ instanceId: "claudeAgent", model: "opus" });
    expect(choose(claude, claude.models.options[0]!, { ...current, effort: "medium" })).toEqual({ instanceId: "claudeAgent", model: "sonnet", effort: "medium" });
    expect(choose(codex, codex.models.options[0]!, current)).toEqual({ instanceId: "codex", model: "gpt-5.5" });
    expect(sameModel(current, { instanceId: "claudeAgent", model: "sonnet" })).toBe(true);
  });

  it("changes the conversation's model as the desktop does, and the bot's only when asked", () => {
    const selection = { instanceId: "codex", model: "gpt-5.5" };
    expect(modelChangeRequest("scout", "t 1", selection, false)).toEqual({ method: "PATCH", path: "/api/bots/scout/tasks/t%201", json: { modelSelection: selection } });
    expect(modelChangeRequest("scout", "t1", selection, true).json).toEqual({ modelSelection: selection, updateBotDefault: true });
  });
});
