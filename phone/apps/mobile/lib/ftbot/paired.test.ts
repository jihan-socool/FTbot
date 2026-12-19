import { describe, expect, it } from "vitest";
import { pairedRedirect } from "./paired";
import { desktopBotSettings } from "./rpc";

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

describe("a new bot's look on the computer", () => {
  it("sends the computer's own colour and body", () => {
    expect(desktopBotSettings({ color: "blue", mascotBody: "obj-mug" })).toEqual({ color: "blue", mascotBody: "obj-mug" });
    expect(desktopBotSettings({ color: "teal", mascotBody: "planet-mars" })).toEqual({ color: "teal", mascotBody: "planet-mars" });
  });

  it("leaves a colour or body the computer lacks to the computer", () => {
    expect(desktopBotSettings({ color: "#2A92FE::shape_0", mascotBody: "cloud" })).toEqual({});
    expect(desktopBotSettings({})).toEqual({});
  });
});
