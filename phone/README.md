# FTbot for iPhone

This directory is FTbot's iPhone app. It is the only mobile client that gets new work. It pairs with FTbot on a Mac by
QR code and then talks to that Mac over FTbot's end-to-end encrypted connection: directly on the same Wi-Fi or
Tailscale, or from anywhere through a relay ([docs/own-relay.md](../docs/own-relay.md)). It needs no account and no
server other than your Mac.

`apps/mobile/` at the repository root is the earlier iPhone app. It is frozen: CI refuses pull requests that change it
unless they carry the `legacy-mobile-fix` label, which is meant only for a fix that phones still on its TestFlight builds
need. It stays in the repository until those phones have moved to this app.

The app is built on the [Rakazo](https://github.com/elie222/rakazo) mobile app (Apache-2.0, see [NOTICE](NOTICE)).
`apps/mobile/lib/ftbot/` connects Rakazo's screens to FTbot: it answers the screens' requests from the paired Mac and
keeps the phone off screens that only a Rakazo server could fill.

## Layout

| Path | What it is |
| --- | --- |
| `apps/mobile/` | The Expo app: screens (`app/`), components, and `lib/` |
| `apps/mobile/lib/ftbot/` | Pairing, the encrypted connection, and the adapter from the app's requests to the Mac's API |
| `apps/mobile/lib/ftbot/core/` | The encrypted transport (Noise, yamux, HTTP over a stream). It has no React Native imports and is tested in Node |
| `apps/mobile/modules/ftbot-socket/` | The native WebSocket the transport uses |
| `packages/` | Shared packages from Rakazo: contracts, core logic, chat UI, translations, design tokens |

`phone/` is its own pnpm workspace with its own lockfile. It imports nothing from outside `phone/`, and the root
workspace does not install it.

## Develop

You need Node.js 24, and Xcode with CocoaPods for anything that runs on iOS.

```bash
cd phone
pnpm install
pnpm typecheck
pnpm test
```

CI runs the same `typecheck` and `test` for every change under `phone/` (the "iPhone app typecheck + tests" job).

To check the app against a real FTbot server, start an isolated fixture from the repository root (see
[docs/verification/README.md](../docs/verification/README.md)), then run the adapter test against it:

```bash
node --experimental-strip-types scripts/control-omb.ts launch    # in the repository root; prints a URL
cd phone && FTBOT_FIXTURE_URL=http://127.0.0.1:PORT pnpm exec vitest run apps/mobile/lib/ftbot/fixture.test.ts
```

## Run it on a simulator or your iPhone

```bash
cd phone/apps/mobile
pnpm exec expo prebuild --platform ios   # writes ios/ from app.json and app.config.ts; ios/ is not committed
pnpm exec expo run:ios                    # builds and opens the simulator
pnpm exec expo run:ios --device           # or runs on a connected iPhone
```

`ios/` is generated. Change `app.json`, `app.config.ts`, a config plugin in `plugins/` or a module in `modules/`, then
run `prebuild` again, rather than editing the Xcode project.

On the Mac, open FTbot, choose **Settings → Phone & devices → Pair a phone**, and scan the QR code with the app.

## Package for TestFlight and the App Store

The release is built and uploaded from Xcode on a Mac; nothing in the build needs an Expo or Rakazo account.

1. Set the version. In `apps/mobile/app.json`, raise `expo.version` for a new release, or raise
   `expo.ios.buildNumber` for another build of the same version. App Store Connect refuses a build number it already
   has for that version.
2. Generate the project: `pnpm exec expo prebuild --platform ios --clean` in `phone/apps/mobile`.
3. Open `ios/FTbot.xcworkspace`, select the **FTbot** scheme and **Any iOS Device**, and choose the team under
   **Signing & Capabilities** for every target: FTbot, AgentNotifications, RakazoWidgets and expo-sharing-extension.
4. Choose **Product → Archive**, then **Distribute App → App Store Connect → Upload**.

The app keeps the earlier iPhone app's bundle ID, `com.ftbot.mobile`, and reads its pairing from the same Keychain item,
so a phone updating from that app's TestFlight builds stays paired. Its extensions share the app group
`group.com.ftbot.mobile`, which the earlier app did not have: register it for the team before the first upload. To sign it as your
own app instead, set `FTBOT_IOS_BUNDLE_ID` (the share extension's app group follows it) and `FTBOT_APPLE_TEAM_ID`
before `prebuild`.

Crash reports go to Sentry only when the build sets `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT`. A build
without them reports nothing.

### Before a release

- Run the app on a device against a paired Mac, both on the same Wi-Fi and through the relay with Wi-Fi off.
- The earlier app had a Face ID lock. This app does not read that setting yet, so a phone that had the lock on opens
  unlocked after the update.
- The RakazoWidgets target (home-screen widgets and a Live Activity) and the Siri shortcuts in `apps/mobile/ios-intents/`
  still come from Rakazo. Check them on a device before relying on them.

## Licenses

`phone/` is Apache-2.0 ([LICENSE](LICENSE)). [NOTICE](NOTICE) names the Rakazo commit it adapts and keeps Rakazo's
own notices. Keep both with any copy of this directory.
