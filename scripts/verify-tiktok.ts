// The real Apps setup, chat card, routes, OAuth and MCP client against a stand-in TikTok, in headless Chromium: setup,
// the question, a refused amount, review, edit, cancel, launch, results, pause, and a lost answer looked up afterwards, in English and
// Chinese, dark and light, wide and narrow. No TikTok account, post or ad is touched.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import { launchVerificationServer } from "./control-omb.ts";
import { fixtureApi, mountPreview, type MountedPreview } from "./testing/preview-fixture.ts";
import { fixturePosts, startFakeTikTok, STRONG_POST } from "../server/testing/fake-tiktok.ts";

const tiktok = await startFakeTikTok();
const posts = fixturePosts(Date.now()).map((post) => (post.item_id === STRONG_POST ? { ...post, caption: "Behind the scenes at the studio" } : post));
tiktok.state.posts = posts;
const owner = randomBytes(32).toString("base64url");
const realFetch = globalThis.fetch;
// The launcher names its starter bot as the app's own window would.
globalThis.fetch = (input, init = {}) => realFetch(input, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), "x-ftbot-desktop-owner": owner } });
const fixture = await launchVerificationServer({ ...process.env, OMB_TEST_DESKTOP_OWNER_TOKEN: owner, OMB_TIKTOK_MCP_URL: tiktok.url,
  FAKE_CLAUDE_TEXT_SCRIPT: fileURLToPath(new URL("../server/testing/fake-tiktok-analyst.ts", import.meta.url)) }).finally(() => { globalThis.fetch = realFetch; });
const appWindow = { "x-ftbot-desktop-owner": owner, origin: fixture.info.url };
const api = fixtureApi(fixture.info.url, { headers: appWindow });
let ui: MountedPreview | undefined;
let browser: { close(): Promise<void> } | undefined;
let failed: (() => Promise<unknown>) | undefined;
try {
  const [bot] = (await api("GET", "/api/bots")).bots;
  let consent = "";
  ui = await mountPreview(fixture, {
    entry: "/scripts/testing/tiktok-preview.tsx", route: "/__tiktok.html", title: "Isolated TikTok promotion", logLevel: "error",
    // The page is shown TikTok's https address; this script visits the stand-in's consent on the person's behalf.
    extraRoutes: [{ path: /^\/api\/tiktok\/(social|business)\/sign-in$/, method: "POST", handler: async (req, res, match) => {
      const answer = await fetch(`${fixture.info.url}/api/tiktok/${match![1]}/sign-in`, { method: "POST", headers: { cookie: req.headers.cookie ?? "" } });
      const body = await answer.json();
      if (body.auth?.authorizationUrl) { consent = body.auth.authorizationUrl; body.auth.authorizationUrl = `https://business-api.tiktok.com/authorize${new URL(consent).search}`; }
      res.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(body));
    } }],
  });
  const { chromium } = await import(process.env.OMB_VERIFY_PLAYWRIGHT || "playwright");
  browser = await chromium.launch({ headless: true, executablePath: process.env.OMB_VERIFY_BROWSER_CHROME || undefined, args: ["--no-sandbox"] });
  const context = await (browser as any).newContext({ viewport: { width: 1100, height: 900 } });
  context.setDefaultTimeout(15_000);
  const page: Page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => { window.open = () => ({ closed: false, opener: null, location: { replace() {} }, close() {} }) as unknown as Window; });
  const output = process.env.OMB_UI_EVIDENCE_DIR || "/tmp/omb-tiktok-evidence";
  mkdirSync(output, { recursive: true });
  const shot = async (name: string) => {
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${name} scrolls sideways`);
    await page.screenshot({ path: join(output, `${name}.png`) });
  };
  failed = () => page.screenshot({ path: join(output, "failed.png") });
  const show = (query: Record<string, string>) => page.goto(`${ui!.previewUrl}?${new URLSearchParams({ bot: bot.id, ...query })}`);
  const press = (name: string, scope: { getByRole: Page["getByRole"] } = page) => scope.getByRole("button", { name, exact: true }).click();

  // Vite compiles the app for the first page.
  await page.goto(`${ui.previewUrl}?view=apps`, { timeout: 90_000 });
  const { code } = await api("POST", "/api/auth/pairing", { scopes: ["admin", "client"] });
  assert.equal(await page.evaluate(async (pairing: string) => (await fetch("/api/auth/pair", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: pairing, cookie: true, label: "TikTok fixture" }) })).status, code), 200);
  await show({ view: "apps" });
  const tile = page.locator('[data-app-tile="tiktok"]');
  await tile.waitFor({ timeout: 60_000 });
  await tile.scrollIntoViewIfNeeded();
  await shot("01-apps-tile");
  await press("Set up", tile);
  const setup = page.getByRole("dialog", { name: "TikTok promotion" });
  await setup.waitFor();
  const watching = setup.getByRole("switch", { name: "Watch my posts" });
  assert.equal(await watching.isDisabled(), true);
  await shot("02-setup-start");
  const connect = async () => {
    await setup.getByRole("button", { name: "Connect", exact: true }).first().click();
    await setup.getByText("Finish signing in on TikTok's page.").waitFor();
    await fetch((await fetch(consent, { redirect: "manual" })).headers.get("location")!);
  };
  await connect();
  await press("Use this account", setup);
  await setup.getByRole("img", { name: "Confirmed" }).or(setup.getByLabel("Confirmed")).first().waitFor();
  const choose = (label: string, value: string) => setup.locator(`select[aria-label="${label}"]`).selectOption({ label: value }, { force: true });
  await choose("Add a country", "United States");
  await setup.getByRole("button", { name: "Remove United States" }).waitFor();
  await choose("Run for", "2 days");
  await watching.click();
  await setup.getByRole("button", { name: "Check now" }).waitFor();
  await connect();
  await setup.locator('select[aria-label="Ad account"]').waitFor({ state: "attached" });
  await choose("Ad account", "Fixture Ads");
  await setup.getByText(/Fixture Ads \(\d+\), USD/).waitFor();
  await press("Check now", setup);
  await setup.getByText(/a question is waiting in your main bot's chat/).waitFor();
  await shot("03-setup-ready");

  const card = page.locator("[data-tiktok-phase]").last();
  const phase = (name: string) => page.locator(`[data-tiktok-phase="${name}"]`).last().waitFor();
  const amount = async (text: string) => { await card.locator("[data-tiktok-amount]").fill(text); await press("Review plan", card); };
  await show({ view: "chat" });
  await phase("asking");
  assert.equal(await card.locator("[data-tiktok-amount]").inputValue(), "");
  await shot("04-asking");
  await amount("10");
  await card.getByRole("alert").getByText(/TikTok takes at least USD 40/).waitFor();
  await shot("05-amount-too-low");
  await amount("50");
  await phase("review");
  await shot("06-review");
  await press("Edit", card);
  await phase("asking");
  assert.equal(await card.locator("[data-tiktok-amount]").inputValue(), "");
  await amount("60");
  await phase("review");
  await press("Cancel", card);
  await phase("skipped");
  assert.deepEqual(tiktok.mutations(), [], "Nothing is written to TikTok before a confirmation");
  await shot("07-cancelled");
  await press("Allow asking again", card);
  await api("POST", "/api/tiktok/scan");
  await phase("asking");
  await amount("50");
  await phase("review");
  await press("Promote this video · USD 50 total", card);
  await page.locator('[data-tiktok-phase="running"], [data-tiktok-phase="in-review"]').last().waitFor();
  await press("Get results", card);
  await card.getByText("USD 12.50").waitFor();
  await shot("08-running-results");
  await press("Pause", card);
  await phase("review");
  await shot("09-pause-needs-confirmation");
  await press("Pause this promotion", card);
  await phase("paused");

  // A second video whose campaign TikTok makes but never answers for, while its reads are down as well.
  tiktok.state.posts = [{ ...posts.find((post) => post.item_id === STRONG_POST)!, item_id: "7300000000000000012", caption: "Studio tour" }, ...posts];
  await api("POST", "/api/tiktok/scan");
  await card.getByText("Studio tour").waitFor();
  await amount("50");
  await phase("review");
  tiktok.state.faults.set("campaign_create", "lost");
  tiktok.state.faults.set("campaign_get", "down");
  await press("Promote this video · USD 50 total", card);
  await phase("unresolved");
  await shot("10-answer-lost");
  await press("Check again", card);
  await card.getByText("TikTok could not be reached. Try again in a minute.").waitFor();
  await press("Check again", card);
  await phase("stopped");
  await shot("11-found-switched-off");
  assert.equal(tiktok.mutations().filter((name) => name === "campaign_create").length, 2, "A lost answer sends no second create");
  assert.deepEqual(tiktok.state.campaigns.map((campaign) => campaign.operation_status), ["DISABLE", "DISABLE"]);

  tiktok.state.posts = [{ ...posts.find((post) => post.item_id === STRONG_POST)!, item_id: "7300000000000000013", caption: "工作室一日" }, ...tiktok.state.posts];
  await api("POST", "/api/tiktok/scan");
  await show({ view: "chat", lang: "zh", skin: "daylight" });
  await phase("asking");
  await shot("12-asking-zh-light");
  await card.locator("[data-tiktok-amount]").fill("50");
  await card.locator("form button[type=submit]").click();
  await phase("review");
  await shot("13-review-zh-light");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("14-review-zh-narrow");
  await show({ view: "chat" });
  await phase("review");
  await shot("15-review-en-narrow");
  await show({ view: "apps", lang: "zh", skin: "daylight" });
  await tile.getByRole("button").click();
  await page.waitForTimeout(600);
  await shot("16-setup-zh-narrow");

  const html = await page.content();
  for (const secret of tiktok.issued) assert.equal(html.includes(secret), false, "The page never holds a token");
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, evidence: output, liveTikTokAccountTested: false }));
} catch (error) {
  await failed?.().catch(() => undefined);
  throw error;
} finally {
  await browser?.close(); await ui?.close(); await fixture.close(); await tiktok.close();
}
