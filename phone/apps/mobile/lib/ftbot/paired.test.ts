import { describe, expect, it } from "vitest";
import { pairedRedirect } from "./paired";
import { ftbotColorKey } from "./rpc";

describe("a paired phone's screens", () => {
  it("keeps the chats, routines, bot settings and the computer's browser", () => {
    for (const screen of ["/", "/thread", "/group-thread", "/search", "/routine", "/bot-settings", "/new-bot", "/browser", "/image", "/sign-in"])
      expect(pairedRedirect(screen)).toBeNull();
  });

  it("keeps Account and the computer's settings", () => {
    for (const screen of ["/account", "/general", "/computer-usage", "/computer-memory", "/pair"])
      expect(pairedRedirect(screen)).toBeNull();
  });

  it("opens the pairing screen for the server picker", () => {
    expect(pairedRedirect("/server")).toBe("/pair");
  });

  it("goes home from screens only a Rakazo server has, and from the computer's models", () => {
    for (const screen of ["/integrations", "/computer-models", "/pages", "/billing", "/models", "/group-settings", "/mail"])
      expect(pairedRedirect(screen)).toBe("/");
  });
});

describe("a new bot's color on the computer", () => {
  it("names the computer's palette key for a picked color, shape or not", () => {
    expect(ftbotColorKey("#2A92FE")).toBe("blue");
    expect(ftbotColorKey("#2A92FE::shape_3")).toBe("blue");
    expect(ftbotColorKey("#8B5CF6")).toBe("purple");
    expect(ftbotColorKey("#FF5EB1::shape_0")).toBe("pink");
  });

  it("leaves a color the computer lacks to the computer", () => {
    expect(ftbotColorKey("#A27952")).toBeUndefined();
    expect(ftbotColorKey("#123456")).toBeUndefined();
    expect(ftbotColorKey(undefined)).toBeUndefined();
  });
});
