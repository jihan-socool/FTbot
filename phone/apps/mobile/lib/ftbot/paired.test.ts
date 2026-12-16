import { describe, expect, it } from "vitest";
import { accountRoute, pairedRedirect } from "./paired";

describe("a paired phone's screens", () => {
  it("keeps the chats, routines, bot settings and the computer's browser", () => {
    for (const screen of ["/", "/thread", "/group-thread", "/search", "/routine", "/bot-settings", "/browser", "/image"])
      expect(pairedRedirect(screen)).toBeNull();
  });

  it("opens the pairing screen for account settings", () => {
    expect(pairedRedirect("/account")).toBe("/pair");
  });

  it("opens Account straight on the pairing screen once paired", () => {
    expect(accountRoute(true)).toBe("/pair");
    expect(accountRoute(false)).toBe("/account");
  });

  it("goes home from screens only a Rakazo server has", () => {
    for (const screen of ["/integrations", "/new-bot", "/pages", "/billing", "/models", "/sign-in", "/mail"])
      expect(pairedRedirect(screen)).toBe("/");
  });
});
