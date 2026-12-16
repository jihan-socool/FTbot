import { describe, expect, it } from "vitest";
import { pairedRedirect } from "./paired";

describe("a paired phone's screens", () => {
  it("keeps the chats, routines, bot settings and the computer's browser", () => {
    for (const screen of ["/", "/thread", "/group-thread", "/search", "/routine", "/bot-settings", "/browser", "/image"])
      expect(pairedRedirect(screen)).toBeNull();
  });

  it("keeps Account and the computer's settings", () => {
    for (const screen of ["/account", "/general", "/computer-models", "/computer-usage", "/computer-memory", "/pair"])
      expect(pairedRedirect(screen)).toBeNull();
  });

  it("goes home from screens only a Rakazo server has", () => {
    for (const screen of ["/integrations", "/new-bot", "/pages", "/billing", "/models", "/sign-in", "/mail"])
      expect(pairedRedirect(screen)).toBe("/");
  });
});
