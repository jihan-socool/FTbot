import { describe, expect, it } from "vitest";

import { LIVE_START, click, controllerOf, key, liveEvent, pagePoint, pageSize, scroll, webAddress } from "../src/lib/browser-live.ts";

const event = (name: string, data: unknown) => ({ id: null, event: name, data: JSON.stringify(data) });

describe("watching a bot's browser", () => {
  it("follows the view's events: ready, frames, address, tabs, errors", () => {
    let state = liveEvent(LIVE_START, event("ready", { viewerId: "v1" }));
    state = liveEvent(state, event("frame", { seq: 3, data: "AAAA", format: "jpeg", metadata: { deviceWidth: 1280, deviceHeight: 800 } }));
    state = liveEvent(state, event("url", { url: "https://www.tiktok.com/" }));
    state = liveEvent(state, event("tabs", { tabs: [{ tabId: "t1", title: "TikTok", url: "https://www.tiktok.com/", active: true }, { bad: true }] }));
    expect(state).toMatchObject({ viewerId: "v1", url: "https://www.tiktok.com/", frame: { seq: 3, uri: "data:image/jpeg;base64,AAAA", width: 1280, height: 800 } });
    expect(state.tabs.map((tab) => tab.tabId)).toEqual(["t1"]);
    expect(liveEvent(state, event("frame", { seq: 4, data: "BBBB", metadata: {} })).frame?.seq).toBe(3);
    expect(liveEvent(state, { id: null, event: "frame", data: "not json" })).toBe(state);
    expect(liveEvent(state, event("error", { retryable: false, message: "browser control is off" })).error).toEqual({ message: "browser control is off", retryable: false });
  });

  it("sizes the page by the picture when the window is taller than the page", () => {
    const sof = (width: number, height: number) =>
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 0, 0]).toString("base64");
    expect(pageSize(sof(1280, 577), 1280, 720)).toEqual({ width: 1280, height: 577 });
    expect(pageSize(sof(640, 400), 1280, 800)).toEqual({ width: 1280, height: 800 });
    expect(pageSize("AAAA", 1280, 800)).toEqual({ width: 1280, height: 800 });
    const state = liveEvent(LIVE_START, event("frame", { seq: 1, data: sof(1280, 577), metadata: { deviceWidth: 1280, deviceHeight: 720 } }));
    expect(state.frame).toMatchObject({ width: 1280, height: 577 });
  });

  it("names who holds the browser", () => {
    expect(controllerOf({ held: true, owned: true, controlling: true })).toBe("you");
    expect(controllerOf({ held: true, owned: true, controlling: false })).toBe("someone");
    expect(controllerOf({ held: true, owned: false, controlling: false })).toBe("bot");
    expect(controllerOf({ held: false })).toBe("nobody");
  });

  it("turns a touch on the picture into a point on the page", () => {
    const shown = { width: 390, height: 243.75 };
    const frame = { width: 1280, height: 800 };
    expect(pagePoint({ x: 195, y: 121.875 }, shown, frame)).toEqual({ x: 640, y: 400 });
    expect(pagePoint({ x: 500, y: -10 }, shown, frame)).toEqual({ x: 1280, y: 0 });
  });

  it("sends a click, a scroll and keys as the actions the computer accepts", () => {
    expect(click({ x: 10, y: 20 }).events.map((item) => item.eventType)).toEqual(["mouseMoved", "mousePressed", "mouseReleased"]);
    expect(scroll({ x: 1, y: 2 }, 0, 99_999)).toMatchObject({ eventType: "mouseWheel", deltaX: 0, deltaY: 10_000 });
    expect(key("Enter").events).toEqual([
      { type: "input_keyboard", eventType: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
      { type: "input_keyboard", eventType: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
    ]);
  });

  it("reads a typed address as a web page, and refuses anything else", () => {
    expect(webAddress("tiktok.com/@shop")).toBe("https://tiktok.com/@shop");
    expect(webAddress("http://example.com")).toBe("http://example.com/");
    expect(webAddress("javascript:alert(1)")).toBeNull();
    expect(webAddress("hello")).toBeNull();
  });
});
