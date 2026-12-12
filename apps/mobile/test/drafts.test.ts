import { describe, expect, it, vi } from "vitest";

vi.mock("expo-secure-store", () => ({ AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0, getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
const { withDraft } = await import("../src/lib/draft-store.ts");

describe("saved drafts", () => {
  it("drops a draft once its text is empty, so a sent message leaves nothing behind", () => {
    expect(withDraft({ "b1:t1": "half typed" }, "b1:t1", "")).toEqual({});
  });

  it("keeps the newest drafts when there are too many", () => {
    let drafts: Record<string, string> = {};
    for (let i = 0; i < 45; i++) drafts = withDraft(drafts, `b:${i}`, "x");
    drafts = withDraft(drafts, "b:5", "again");
    expect(Object.keys(drafts)).toHaveLength(40);
    expect(drafts["b:4"]).toBeUndefined();
    expect(Object.keys(drafts).at(-1)).toBe("b:5");
  });
});
