import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hostTimeout } from "../../testing/host-timeout.ts";
import type { CdpPage } from "./page.ts";
import { FixtureServer } from "./testing/fixtures.ts";
import { CHROME, startChrome, type RunningChrome } from "./testing/real-chrome.ts";

const suite = CHROME ? describe : describe.skip;

const PAGE = `<!doctype html><meta charset="utf-8"><title>shop</title>
<button id="buy" aria-label="Buy now" style="position:absolute;left:20px;top:20px;width:120px;height:40px" onclick="this.dataset.hit='yes'">Buy</button>
<input type="password" style="position:absolute;left:20px;top:100px;width:120px;height:30px">`;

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

    await page.navigate(fx.page("/next", PAGE));
    await new Promise((resolve) => setTimeout(resolve, 300));
    await click(page, 60, 40);
    await until(() => page.notes.view().notes.length === 2);
    expect(page.notes.view().notes[1]!.url).toBe(fx.url("/next"));

    await page.keyboard.press("Escape");
    await until(() => !page.notes.view().picking);
    await click(page, 60, 40);
    expect(await page.evaluate(HIT)).toBe("yes");
  }, hostTimeout(60_000));
});
