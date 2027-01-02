// Signing in to TikTok from the Message Center, in the real app and server and in headless Chromium: the code, an expired
// one, a new one, cancelling, a refusal, TikTok's extra checks, connecting, signing in again with the wrong and the right
// account, and the advanced form, in English and Chinese, dark and light, wide and narrow. The phone and TikTok are played
// by server/testing/fake-relttk-driver.ts: its codes lead nowhere, and no TikTok account is touched.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import { browserEngineEncryptionKey, browserRestoreKey } from "../server/browser-engine.ts";
import { encryptBrowserState } from "../server/browser-sites.ts";
import type { StandInSeen, StandInStep } from "../server/testing/fake-relttk-driver.ts";
import { launchVerificationServer } from "./control-omb.ts";
import { fixtureApi, mountPreview, type MountedPreview } from "./testing/preview-fixture.ts";

const SHOP = { userId: "7000000000000000100", username: "shop.test", name: "Test shop" }, OUTLET = { userId: "7000000000000000200", username: "outlet.test", name: "Outlet" };
// Only a test server, which this key makes it, uses the stand-in; another one would ask the real TikTok for a code.
const fixture = await launchVerificationServer({ ...process.env, OMB_TEST_INTERNAL_CAPABILITY_KEY: randomBytes(32).toString("base64url"), OMB_TEST_RELTTK_DRIVER: fileURLToPath(new URL("../server/testing/fake-relttk-driver.ts", import.meta.url)) },
  // An engine is installed but never run: the bots' browsers are read from the saved state written below.
  undefined, undefined, { binaryPath: process.execPath, executablePath: process.execPath });
const api = fixtureApi(fixture.info.url);
function signInBrowser(bot: string, login: string): void {
  const session = `bot-${bot}`, directory = join(fixture.info.dataDir, ".agent-browser", "sessions");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${browserRestoreKey(session)}-${session}.json.enc`), encryptBrowserState(JSON.stringify({ cookies: [{ name: "sessionid", value: login, domain: ".tiktok.com", path: "/" }], origins: [] }), browserEngineEncryptionKey(fixture.info.dataDir)));
}
async function standIn(what?: StandInStep): Promise<StandInSeen> {
  const { port } = JSON.parse(readFileSync(join(fixture.info.dataDir, "relttk", "state", "stand-in.json"), "utf8")) as { port: number };
  return await (await fetch(`http://127.0.0.1:${port}/control`, what ? { method: "POST", body: JSON.stringify(what) } : {})).json() as StandInSeen;
}
let ui: MountedPreview | undefined;
let browser: { close(): Promise<void> } | undefined;
let failed: (() => Promise<unknown>) | undefined;
try {
  ui = await mountPreview(fixture, { entry: "/scripts/testing/threads-preview.tsx", route: "/__tiktok-login.html", title: "Isolated TikTok sign-in", logLevel: "error" });
  const { chromium } = await import(process.env.OMB_VERIFY_PLAYWRIGHT || "playwright");
  browser = await chromium.launch({ headless: true, executablePath: process.env.OMB_VERIFY_BROWSER_CHROME || undefined, args: ["--no-sandbox"] });
  const context = await (browser as any).newContext({ viewport: { width: 1180, height: 820 } });
  context.setDefaultTimeout(15_000);
  const page: Page = await context.newPage();
  const errors: string[] = [], heard: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => { if (response.url().includes("/api/inbound")) void response.text().then((text) => heard.push(text), () => {}); });
  const output = process.env.OMB_UI_EVIDENCE_DIR || "/tmp/omb-tiktok-login-evidence";
  mkdirSync(output, { recursive: true });
  const shot = async (name: string) => {
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${name} scrolls sideways`);
    await page.screenshot({ path: join(output, `${name}.png`) });
  };
  failed = () => page.screenshot({ path: join(output, "failed.png") });
  const dialog = page.getByRole("dialog");
  const press = (name: string, scope: { getByRole: Page["getByRole"] } = page) => scope.getByRole("button", { name, exact: true }).click();
  const reaches = (step: string) => page.locator(`[data-tiktok-login="${step}"]`).waitFor();
  const openChannels = async (title = "Message Center", tab = "Channels") => {
    await page.getByRole("button", { name: title }).first().click();
    await page.getByRole("group", { name: title }).getByRole("button", { name: tab, exact: true }).click();
  };
  const look = async (language: string, skin: string, size: { width: number; height: number }) => {
    await page.setViewportSize(size);
    await page.evaluate(([lang, choice]) => { localStorage.setItem("omb-language", lang!); localStorage.setItem("omb-skin", choice!); }, [language, skin]);
    await page.reload();
  };

  // Vite compiles the app for the first page.
  await page.goto(ui.previewUrl, { timeout: 90_000 });
  await openChannels();
  await shot("01-channels-empty");
  await press("Sign in with TikTok");
  await reaches("scan");
  await shot("02-scan");
  await standIn({ step: { state: "failed", why: "expired" } });
  await reaches("expired");
  await shot("03-expired");
  await press("New code", dialog);
  await reaches("scan");
  await press("Cancel", dialog);
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual((await api("GET", "/api/inbound")).accounts, [], "A cancelled sign-in adds nothing");

  await press("Sign in with TikTok");
  await reaches("scan");
  await standIn({ step: { state: "failed", why: "refused" } });
  await reaches("failed");
  await shot("04-failed");
  await press("Try again", dialog);
  await reaches("scan");
  await standIn({ step: { state: "confirm" } });
  await reaches("confirm");
  await shot("05-confirm-on-phone");
  await standIn({ step: { state: "verify", ask: "method", methods: [{ kind: "sms", to: "+1 *** *** 12", limited: false }, { kind: "email", to: "s***@example.com", limited: true }, { kind: "password", to: "", limited: false }] } });
  await reaches("verify-method");
  await shot("06-verify-method");
  await dialog.getByRole("button", { name: /Code by text message/ }).click();
  await reaches("checking");
  await standIn({ step: { state: "verify", ask: "code", to: "+1 *** *** 12" } });
  await reaches("verify-code");
  await dialog.getByLabel(/Code sent to/).fill("123456");
  await shot("07-verify-code");
  await press("Continue", dialog);
  await reaches("checking");
  await standIn({ accept: SHOP });
  await reaches("connected");
  await shot("08-connected");
  await press("Take over", dialog);
  const shop = page.locator("[data-channel-account]").filter({ hasText: "@shop.test" });
  await shop.getByText("Connected", { exact: true }).waitFor();
  await shot("09-account-collecting");

  await standIn({ end: SHOP.userId });
  await shop.getByText("Needs a new sign-in").waitFor();
  await shot("10-signed-out-by-tiktok");
  await press("Sign in again", shop);
  await reaches("scan");
  await standIn({ accept: OUTLET });
  await reaches("failed");
  await shot("11-another-account-scanned");
  await press("Try again", dialog);
  await reaches("scan");
  await standIn({ accept: SHOP });
  await reaches("connected");
  await shot("12-signed-in-again");
  await press("Done", dialog);
  await shop.getByText("Connected", { exact: true }).waitFor();

  await press("Sign in with TikTok");
  await reaches("scan");
  await standIn({ accept: SHOP });
  await reaches("connected");
  await press("Done", dialog);
  assert.equal(await page.locator("[data-channel-account]").count(), 1, "An account that signs in twice is one account");
  await press("Advanced settings");
  await page.getByLabel("ReLttk port").scrollIntoViewIfNeeded();
  await shot("13-advanced-settings");

  const [bot] = (await api("GET", "/api/bots")).bots as Array<{ id: string; name: string }>;
  const SECOND = "7000000000000000300", reader = page.locator("[data-channel-account]").filter({ hasText: `@user${SECOND}` });
  await press("Use a bot's browser");
  await dialog.getByText("No bot's browser is signed in to TikTok").waitFor();
  await shot("14-no-browser-signed-in");
  signInBrowser(bot!.id, `${SECOND}.first`);
  await press("Try again", dialog);
  await dialog.getByRole("button", { name: bot!.name, exact: true }).waitFor();
  await shot("15-choose-browser");
  await press(bot!.name, dialog);
  await reaches("connected");
  await press("Take over", dialog);
  await reader.getByText("Connected", { exact: true }).waitFor();
  await standIn({ end: SECOND });
  await reader.getByText("Needs a new sign-in").waitFor();
  await reader.scrollIntoViewIfNeeded();
  await shot("16-browser-signed-out");
  signInBrowser(bot!.id, `${SECOND}.second`);
  await reader.getByText("Connected", { exact: true }).waitFor({ timeout: 60_000 });
  await reader.getByText("1 found. The ones you post later are added by themselves.").waitFor({ timeout: 60_000 });
  await shot("17-goes-on-with-all-videos");

  await look("zh", "daylight", { width: 1180, height: 820 });
  await openChannels("消息中心", "渠道设置");
  await shot("18-channels-zh-light");
  await press("使用 TikTok 登录");
  await reaches("scan");
  await shot("19-scan-zh-light");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("20-scan-zh-narrow");
  await standIn({ accept: OUTLET });
  await reaches("connected");
  await shot("21-connected-zh-narrow");
  await press("完成", dialog);
  await shot("22-accounts-zh-narrow");
  await press("使用 Bot 的浏览器");
  await dialog.getByRole("button", { name: bot!.name, exact: true }).waitFor();
  await shot("23-choose-browser-zh-narrow");
  await press("取消", dialog);

  await look("zh", "daylight", { width: 1180, height: 820 });
  const offer = page.locator('[data-tiktok-takeover="open"]');
  await offer.waitFor();
  assert.equal(await page.locator('[data-tiktok-takeover="done"]').count(), 2, "An account taken over in the sign-in needs no answer");
  await offer.scrollIntoViewIfNeeded();
  await shot("24-offer-in-chat-zh");
  await offer.getByRole("button", { name: "接管", exact: true }).click();
  await offer.waitFor({ state: "detached" });
  await shot("25-taken-over-zh");
  assert.equal((await api("GET", "/api/inbound")).accounts.every((one: { state: string; allVideos?: boolean }) => one.state === "running" && one.allVideos), true);

  const said = heard.join("\n"), html = await page.content();
  for (const secret of ["stand-in-login-", `${SECOND}.`, "sessionid", '"token"', '"port"']) for (const place of [said, html]) assert.equal(place.includes(secret), false, `${secret} reached the page`);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ passed: true, evidence: output, realTikTokAccountTested: false }));
} catch (error) {
  await failed?.().catch(() => undefined);
  throw error;
} finally {
  await browser?.close(); await ui?.close(); await fixture.close();
}
