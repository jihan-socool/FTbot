import { describe, expect, it } from "vitest";
import { pairedRedirect } from "./paired";
import { ftbotBotLook, ftbotColorKey, ftbotMascotBody } from "./rpc";

describe("a paired phone's screens", () => {
  it("keeps the chats, routines, bot settings and the computer's browser", () => {
    for (const screen of ["/", "/thread", "/group-thread", "/search", "/routine", "/bot-settings", "/new-bot", "/browser", "/image", "/sign-in"])
      expect(pairedRedirect(screen)).toBeNull();
  });

  it("keeps the conversations and shared files behind the home tabs, and neither Rakazo's board nor its collections", () => {
    for (const screen of ["/chats", "/material", "/library", "/customer", "/inquiry-sources", "/follow-ups", "/workspace"]) expect(pairedRedirect(screen)).toBeNull();
    for (const screen of ["/board", "/collections"]) expect(pairedRedirect(screen)).toBe("/");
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

describe("a bot's shape on the computer", () => {
  it("names the computer's mascot body for a phone shape", () => {
    expect(ftbotMascotBody("#2A92FE::shape_0")).toBe("hexagon");
    expect(ftbotMascotBody("#2A92FE::shape_1")).toBe("shield");
    expect(ftbotMascotBody("#2A92FE::shape_6")).toBe("drop");
    expect(ftbotMascotBody("#2A92FE")).toBeUndefined();
  });

  it("shows the computer's mascot body as the matching phone shape", () => {
    expect(ftbotBotLook({ color: "blue", mascotBody: "shield" })).toBe("#377FE6::shape_1");
    expect(ftbotBotLook({ color: "blue", mascotBody: "diamond" })).toBe("#377FE6::shape_1");
    expect(ftbotBotLook({ color: "green", mascotBody: "cursor" })).toBe("#009957");
    expect(ftbotBotLook({ color: "green" })).toBe("#009957");
  });

  it("keeps every phone shape on a round trip", () => {
    for (let index = 0; index < 8; index++)
      expect(ftbotBotLook({ color: "blue", mascotBody: ftbotMascotBody(`#377FE6::shape_${index}`) })).toBe(`#377FE6::shape_${index}`);
  });
});
