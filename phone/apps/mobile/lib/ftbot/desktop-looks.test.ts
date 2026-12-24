import { describe, expect, it } from "vitest";
import { EVERYDAY_BODY_IDS } from "./desktop-look/bot-body";
import { engineBody } from "./desktop-look/object-bodies";
import { renderAvatarSvg } from "./desktop-look/open-bot-avatar/render";
import { planetForColor } from "./desktop-look/planet-bodies";
import { desktopAccent, desktopLook, engineFill } from "./desktop-looks";

describe("a paired bot's look", () => {
  it("draws a bot on the default body as its colour's planet, and the main bot as Earth", () => {
    expect(desktopLook({ color: "red" }).body).toBe(planetForColor("red"));
    expect(desktopLook({ color: "red", mascotBody: "cursor" }).body).toBe(planetForColor("red"));
    expect(desktopLook({ color: "red", defaultBot: { person: "me" } }).body).toBe("planet-earth");
  });

  it("keeps the computer's shapes, objects, planets and festival bodies", () => {
    for (const body of ["hexagon", "star", "obj-mug", "planet-saturn", "pumpkin"])
      expect(desktopLook({ color: "blue", mascotBody: body }).body).toBe(body);
  });

  it("falls back to the default for a colour or body the phone does not know", () => {
    expect(desktopLook({ color: "beige", mascotBody: "cloud" })).toEqual({ color: "green", body: planetForColor("green") });
  });

  it("keeps a custom body colour and face colour", () => {
    const look = desktopLook({ color: "blue", mascotBody: "circle", mascotBodyColor: "#AABBCC", mascotFaceColor: "white" });
    expect(look).toMatchObject({ bodyColor: "#aabbcc", faceInk: "#ffffff" });
    expect(engineFill(look)).toBe("#aabbcc");
    expect(desktopAccent({ color: "blue", mascotBodyColor: "#AABBCC" })).toBe("#aabbcc");
    expect(desktopAccent({ color: "blue" })).toBe("#377FE6");
  });

  it("shows an uploaded picture only for a picture crop, with its zoom and focus", () => {
    const url = "/api/attachments/abc-123.png";
    expect(desktopLook({ avatarUrl: url, avatarCrop: "mascot" }).picture).toBeUndefined();
    expect(desktopLook({ avatarUrl: url }).picture).toBeUndefined();
    expect(desktopLook({ avatarUrl: url, avatarCrop: "rounded", avatarZoom: 2, avatarFocusX: 0.2 }).picture).toEqual({
      url,
      radius: 0.22,
      zoom: 2,
      focusX: 0.2,
      focusY: 0.5,
    });
    expect(desktopLook({ avatarUrl: "https://example.com/a.png", avatarCrop: "circle" }).picture).toBeUndefined();
  });

  it("draws every shape and object the picker offers", () => {
    for (const id of EVERYDAY_BODY_IDS) {
      const definition = engineBody(id);
      if (!definition) continue;
      const svg = renderAvatarSvg(definition, { color: "#377fe6", reducedMotion: true });
      expect(svg, id).toMatch(/^<svg [^>]*viewBox="0 0 100 100"/);
      expect(svg, id).toContain('fill="#377fe6"');
    }
  });
});
