// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MAUS_STATES } from "@/lib/mascot";
import { PLANET_BODIES, PLANET_BODY_IDS } from "../../shared/planet-bodies";
import { BotAvatar, MausAvatar } from "./Avatar";
import { THINKING_POSES, planetMood, planetParts, planetTint, restingPose, type PlanetFrame } from "./planet-face";

const frame = (overrides: Partial<PlanetFrame> = {}): PlanetFrame => ({
  pose: restingPose(PLANET_BODIES["planet-earth"], "idle"),
  spin: 0,
  look: { x: 0, y: 0 },
  blinking: false,
  time: 0,
  bob: 0,
  ...overrides,
});

describe("planet faces", () => {
  it("gives every mascot state a face, and runs the thinking faces for work", () => {
    for (const id of PLANET_BODY_IDS) for (const state of MAUS_STATES) expect(planetMood(PLANET_BODIES[id], state).kind).toBeTypeOf("string");
    expect(planetMood(PLANET_BODIES["planet-mars"], "writing")).toEqual({ kind: "thinking" });
    expect(restingPose(PLANET_BODIES["planet-mars"], "thinking")).toEqual(THINKING_POSES[0]);
  });

  it("keeps each planet's own resting look, and shuts its eyes asleep", () => {
    const mars = restingPose(PLANET_BODIES["planet-mars"], "idle");
    expect(mars.furrowAlpha).toBe(1);
    expect(restingPose(PLANET_BODIES["planet-jupiter"], "idle").sweatAlpha).toBe(1);
    const asleep = planetParts(PLANET_BODIES["planet-earth"], frame({ pose: restingPose(PLANET_BODIES["planet-earth"], "sleeping") }));
    expect(asleep.eye0!.opacity).toBe("0");
    expect(asleep.lid0!.opacity).toBe("1");
  });

  it("turns the surface: a feature on the near side goes round to the far side", () => {
    const earth = PLANET_BODIES["planet-earth"];
    const lon = earth.features[0]!.lon;
    expect(planetParts(earth, frame({ spin: -lon })).f0!.opacity).toBe("1");
    expect(planetParts(earth, frame({ spin: Math.PI - lon })).f0!.opacity).toBe("0");
  });

  it("closes the eyes for a blink", () => {
    const parts = planetParts(PLANET_BODIES["planet-moon"], frame({ pose: restingPose(PLANET_BODIES["planet-moon"], "idle"), blinking: true }));
    expect(parts.eye1!.opacity).toBe("0");
    expect(parts.lid1!.opacity).toBe("1");
  });
});

describe("a planet body", () => {
  it.each(PLANET_BODY_IDS)("draws %s, labelled, with pupils only where the planet has them", (id) => {
    const html = renderToStaticMarkup(createElement(MausAvatar, { bodyId: id, color: "green", animated: false, label: "Orbit", size: 48 }));
    expect(html).toContain(`data-planet-body="${id}"`);
    expect(html).toContain('aria-label="Orbit"');
    expect(html.includes('data-part="pupil0"')).toBe(PLANET_BODIES[id].pupils);
    expect(html.includes("#E8D09B")).toBe(PLANET_BODIES[id].ring);
  });

  it("dresses a bot on the default cursor in its colour's planet", () => {
    const html = renderToStaticMarkup(createElement(BotAvatar, { bot: { name: "Sol", color: "orange", mascotBody: "cursor" }, animated: false }));
    expect(html).toContain('data-planet-body="planet-jupiter"');
  });

  it("dresses the main bot in Earth whatever its colour", () => {
    const html = renderToStaticMarkup(createElement(BotAvatar, { bot: { name: "Main", color: "red", mascotBody: "cursor", defaultBot: { person: "" } }, animated: false }));
    expect(html).toContain('data-planet-body="planet-earth"');
  });

  it("keeps a bot's own chosen body", () => {
    const html = renderToStaticMarkup(createElement(BotAvatar, { bot: { name: "Pump", color: "orange", mascotBody: "pumpkin" }, animated: false }));
    expect(html).toContain('data-carved-body="pumpkin"');
  });

  it("mounts and unmounts cleanly while it works", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    flushSync(() => root.render(createElement(MausAvatar, { bodyId: "planet-saturn", color: "yellow", state: "working", size: 64 })));
    expect(host.querySelector("[data-planet-body='planet-saturn']")).not.toBeNull();
    flushSync(() => root.unmount());
    expect(host.childElementCount).toBe(0);
  });
});

describe("a planet the caller animates", () => {
  it("turns while its bot works even with a pinned face", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    flushSync(() => root.render(createElement(MausAvatar, { bodyId: "planet-earth", color: "green", state: "happy", animated: true, size: 96 })));
    const land = () => host.querySelector("[data-part='f0']")!.getAttribute("cx");
    const before = land();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(land()).not.toBe(before);
    flushSync(() => root.unmount());
  });
});

describe("a planet in a custom colour", () => {
  it("tells black, grey and white apart by brightness", () => {
    const earth = PLANET_BODIES["planet-earth"];
    const [black, grey, white] = ["#000000", "#808080", "#ffffff"].map((hex) => planetTint(earth, hex).brightness);
    expect(black).toBeLessThan(grey!);
    expect(grey).toBeLessThan(white!);
    expect(planetTint(earth, "#808080").saturate).toBe(0);
  });

  it("turns its surface to the bot's colour and leaves the face alone", () => {
    const html = renderToStaticMarkup(createElement(BotAvatar, { bot: { name: "Rose", color: "green", mascotBody: "cursor", mascotBodyColor: "#d94b52" }, animated: false }));
    expect(html).toContain('data-planet-body="planet-earth"');
    expect(html).toMatch(/<feColorMatrix type="hueRotate" values="-?\d+"/);
    expect(html).not.toMatch(/data-part="eye0"[^>]*filter=/);
    expect(renderToStaticMarkup(createElement(MausAvatar, { bodyId: "planet-earth", color: "green", animated: false }))).not.toContain("feColorMatrix");
  });
});
