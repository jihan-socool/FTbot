import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hostTimeout } from "../../testing/host-timeout.ts";
import type { CdpPage } from "./page.ts";
import { FixtureServer } from "./testing/fixtures.ts";
import { CHROME, startChrome, type RunningChrome } from "./testing/real-chrome.ts";

const suite = CHROME ? describe : describe.skip;

const PAGE = `<!doctype html><meta charset="utf-8"><title>shop</title>
<button id="buy" aria-label="Buy now" style="position:absolute;left:20px;top:20px;width:120px;height:40px" onclick="this.dataset.hit='yes'">Buy</button>
<input type="password" style="position:absolute;left:20px;top:100px;width:120px;height:30px">
<select id="size" style="position:absolute;left:20px;top:160px;width:120px;height:30px"><option>S</option><option>M</option></select>
<iframe id="inner" srcdoc="<button onclick='parent.document.body.dataset.inner=1' style='width:100%;height:100%'>Inner</button>" style="position:absolute;left:200px;top:20px;width:160px;height:80px;border:0"></iframe>
<div id="list" style="position:absolute;left:400px;top:20px;width:100px;height:60px;overflow:auto"><div style="height:600px">rows</div></div>
<div id="rtl" dir="rtl" style="position:absolute;left:400px;top:100px;width:100px;height:40px;overflow:auto"><div style="width:600px;height:10px"></div></div>`;

const HIT = "document.querySelector('#buy').dataset.hit ?? null";

async function click(page: CdpPage, x: number, y: number): Promise<void> {
  await page.session.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await page.session.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await page.session.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  expect(check()).toBe(true);
}

suite("element notes on real Chrome", () => {
  let fx: FixtureServer;
  let run: RunningChrome;
  let page: CdpPage;

  beforeAll(async () => {
    fx = await FixtureServer.start();
    run = await startChrome("notes");
    page = await run.browser.waitForPage();
  }, hostTimeout(180_000));

  afterAll(async () => {
    await run?.close();
    await fx?.close();
  });

  it("picks the clicked element without the page acting on it, skips a password field, and stops on Escape", async () => {
    await page.navigate(fx.page("/shop", PAGE));
    await page.notes.start();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await click(page, 60, 40);
    await until(() => page.notes.view().notes.length === 1);
    expect(page.notes.view().notes[0]).toMatchObject({ selector: "button#buy", label: 'button "Buy now"', text: "Buy" });
    expect(await page.evaluate(HIT)).toBeNull();

    await click(page, 60, 115);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(page.notes.view().notes).toHaveLength(1);

    await click(page, 60, 175);
    await until(() => page.notes.view().notes.length === 2);
    expect(page.notes.view().notes[1]).toMatchObject({ selector: "select#size", label: "select", text: "" });
    await click(page, 280, 60);
    await until(() => page.notes.view().notes.length === 3);
    expect(page.notes.view().notes[2]).toMatchObject({ selector: "iframe#inner", label: "iframe" });
    expect(await page.evaluate("document.body.dataset.inner ?? null")).toBeNull();
    await page.session.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 450, y: 50, deltaX: 0, deltaY: 120 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await page.evaluate("document.querySelector('#list').scrollTop")).toBeGreaterThan(0);
    await page.session.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 450, y: 120, deltaX: -120, deltaY: 0 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await page.evaluate("document.querySelector('#rtl').scrollLeft")).toBeLessThan(0);

    await page.navigate(fx.page("/next", PAGE));
    await new Promise((resolve) => setTimeout(resolve, 300));
    await click(page, 60, 40);
    await until(() => page.notes.view().notes.length === 4);
    expect(page.notes.view().notes[3]!.url).toBe(fx.url("/next"));

    await page.keyboard.press("Escape");
    await until(() => !page.notes.view().picking);
    await click(page, 60, 40);
    expect(await page.evaluate(HIT)).toBe("yes");
  }, hostTimeout(60_000));
});
