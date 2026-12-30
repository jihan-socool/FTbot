# TikTok promotion

[TikTok promotion](../tiktok-promotion.md) is checked against
`server/testing/fake-tiktok.ts`, a loopback stand-in for TikTok's OAuth, its Social
MCP server and both Business endpoints. It refuses any argument its schema does not
name. It can lose an answer, refuse a call or be down.

`OMB_TIKTOK_MCP_URL` points a fixture at the stand-in. The fixture launcher passes
on loopback addresses only.

## Isolated checks

```sh
pnpm exec vitest run server/tiktok server/tiktok.e2e.test.ts src/components/TikTokCard.test.ts src/components/PluginsPanel.navigation.test.ts
```

- `server/tiktok/service.test.ts`: what a scan may ask, whom, and what an amount
  does. Analysis, review, edit, cancel and refused confirmations write nothing to
  TikTok. An incomplete ad list blocks the scan, the review and the confirmation.
- `server/tiktok/launcher.test.ts`: the exact calls of a confirmed launch, and lost,
  refused and mismatched steps. A higher total is checked against the balance before
  the review and at the confirmation, and two videos cannot take the same money.
- `server/tiktok.e2e.test.ts`: a real server with the fake engine. It covers both
  sign-ins, the routine, an amount typed in the chat, two videos waiting for one
  amount, and confirmations refused for a local program, a paired token sent as a
  bearer or a cookie, and changed terms. Two presses at once make one campaign or one
  new total. Each refusal is compared by TikTok's write count and the money held. No
  token appears in an answer, a prompt, the log or a data file other than
  `tiktok-oauth.json`.

## Screenshots

```sh
OMB_VERIFY_PLAYWRIGHT=/path/to/playwright/index.mjs OMB_VERIFY_BROWSER_CHROME=/path/to/chrome node --experimental-strip-types scripts/verify-tiktok.ts
```

This drives the real setup and chat in headless Chromium: setup, an amount that is
too low, review, edit, cancel, launch, results, pause, and a lost answer that is
looked up. It repeats the question, the review and setup in Chinese, in the light
theme and at 390 px. Screenshots default to `/tmp/omb-tiktok-evidence`; override
with `OMB_UI_EVIDENCE_DIR`.

## Live acceptance (a TikTok account owner)

None of the above reaches TikTok. Steps 1 to 4 spend nothing.

1. Connect TikTok Social. Check that setup names your account, then press
   **Check now** and compare a post's numbers with TikTok.
2. Connect TikTok for Business. If setup says a tool is missing, note which one and
   use the other connection.
3. Enter an amount and compare every line of the review card with TikTok Ads
   Manager. Press **Cancel**.
4. Compare the balance in Ads Manager with step 3: an amount above it must be refused.
   On an account that pays on credit, FTbot refuses nothing here.
5. Only if you want to spend the money: confirm the smallest total. Check in Ads
   Manager that there is one campaign with the reviewed total and end time. Then
   pause it from the card.
