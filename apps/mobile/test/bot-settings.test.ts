import { describe, expect, it } from "vitest";

import { approvalLabel, readMemory, readSkills, saveMemory, saveProfile, textProblem, type Api } from "../src/lib/bot-settings.ts";

function fakeApi(reply: unknown) {
  const calls: { method: string; path: string; json?: unknown }[] = [];
  const api: Api = async <T>(method: string, path: string, json?: unknown) => {
    calls.push({ method, path, ...(json === undefined ? {} : { json }) });
    return reply as T;
  };
  return { api, calls };
}

describe("bot settings requests", () => {
  it("saves profile fields through the profile route a paired phone may use", async () => {
    const { api, calls } = fakeApi({ bot: {} });
    await saveProfile(api, "b/1", { soul: "Reply in English", notifications: false });
    expect(calls).toEqual([{ method: "PATCH", path: "/api/bots/b%2F1/profile", json: { soul: "Reply in English", notifications: false } }]);
  });

  it("writes memory only over the version that was read", async () => {
    const { api, calls } = fakeApi({ text: "new", hash: "h2" });
    expect(await saveMemory(api, "b1", "new", "h1")).toEqual({ text: "new", hash: "h2" });
    expect(calls[0]).toEqual({ method: "PUT", path: "/api/bots/b1/memory/file", json: { path: "MEMORY.md", text: "new", expectedHash: "h1" } });
  });

  it("reads an empty memory as empty text", async () => {
    const { api } = fakeApi({});
    expect(await readMemory(api, "b1")).toEqual({ text: "", hash: "" });
  });

  it("lists skills by name", async () => {
    const { api } = fakeApi({ skills: [{ name: "tiktok", description: "", enabled: true }, { name: "email", description: "", enabled: false }] });
    expect((await readSkills(api, "b1")).map((skill) => skill.name)).toEqual(["email", "tiktok"]);
  });
});

describe("textProblem", () => {
  it("follows the computer's profile rules", () => {
    expect(textProblem("name", "  ")).toBe("Name can't be empty");
    expect(textProblem("name", "Shop\nbot")).toBe("Name must fit on one line");
    expect(textProblem("title", "x".repeat(201))).toMatch(/longer than 200/);
    expect(textProblem("soul", "字".repeat(8001))).toBe("Instructions are too long");
    expect(textProblem("soul", "字".repeat(8000))).toBeNull();
    expect(textProblem("memory", "")).toBeNull();
  });
});

describe("approvalLabel", () => {
  it("falls back to autoApprove for bots without a mode", () => {
    expect(approvalLabel(undefined, true)).toBe("Auto");
    expect(approvalLabel(undefined, undefined)).toBe("Ask every time");
    expect(approvalLabel("full", false)).toBe("Full access");
  });
});
