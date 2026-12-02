# FTbot for iPhone

An iPhone app that pairs with FTbot on your Mac by QR code and then shows your bots, lets you chat with them and
answer their approvals and questions. It reaches the Mac from any network through a relay of your own
([docs/own-relay.md](../../docs/own-relay.md)), and directly on the same Wi-Fi or Tailscale. The connection is end to
end encrypted either way: the relay passes bytes it cannot read.

## Status

| Part | Status |
| --- | --- |
| Encryption and handshake (`src/core/noise.ts`, `credentials.ts`) | Done, matches FTbot's wire-spec vectors byte for byte |
| Encrypted streams (`src/core/yamux.ts`, `session.ts`, `dial.ts`) | Done, tested against FTbot's own computer side |
| HTTP and the event stream over a stream (`src/core/http.ts`) | Done, tested against FTbot's own computer side |
| Reading the pairing QR link (`src/core/pairing.ts`) | Done |
| Staying connected (`src/core/connection.ts`): routes in order with the last good one first, a growing jittered wait that starts over only after a session stayed open 30 s, a slower wait while the computer is off, an immediate try after a network change, a stop when this phone was removed | Done, tested with fake timers |
| The relay route (`src/core/dial.ts`, `dial-route.ts`, `pairing.ts` `phoneRoutes`): the relay hello, then the same encrypted session; the relay is tried first, then the direct routes | Done, tested through the real relay |
| An event stream that resumes after a drop with `Last-Event-ID` (`src/core/follow.ts`) | Done |
| The Expo app, the native WebSocket module, the screens | Next; needs Xcode on a Mac |

`src/core` has no React Native imports, so it runs and is tested in Node.

## What the app screens should use

- Call `Connection.networkChanged()` when iOS reports a new network path, `resume()` when the app returns to the
  foreground, and `retryNow()` from a "Try again" button.
- Show the reconnect countdown only while the status is `waiting`, from its `retryAt`. Show "Computer is off" while
  `offline` is true, not an error.
- On `stopped` with `removed`, delete the pairing and offer to pair again. On `refused`, offer to pair again but keep
  the pairing until a new one works: anyone on the Wi-Fi can fake that close. On `untrusted`, do not retry: the key
  in the QR code does not match the computer.

## Next, on a Mac

These need Xcode or a phone, so they are not in `src/core` yet:

- The native WebSocket module that sends no `Origin` header and can send one text frame (`sendText`, the relay
  hello), and a development build (not Expo Go).
- An app lock with Face ID, and a read-only, encrypted copy of the bots and recent chats for when the Mac is off.
  Removing the pairing deletes the copy.
- One inbox for approvals, bot questions and sign-in or captcha requests. Load a long approval again when the
  connection is back. Disable a button that cannot work, and say why.
- Per-feature gating on what the computer says it supports, so an older FTbot on the Mac hides what it cannot do.
- Later: notifications with Allow and Deny on the lock screen, removed when the item is answered on the Mac; a Live
  Activity for a long bot task; the share sheet to send a photo or link to a bot.

## Test the core

You need Node.js 24.

```bash
cd apps/mobile
npm install
npm test            # the wire-spec vectors, the pairing link, and live sessions against FTbot's interop server
npm run typecheck
```

The tests read `companion/src/e2e/vectors/v1.json` and start `companion/src/e2e/interop-server.ts` from this
repository. `test/relay.test.ts` also starts the real relay, so run `pnpm install` in `relay/` once; without it those
tests are skipped. Nothing needs a Mac or a phone.

This folder is not part of the desktop app's pnpm workspace, so the desktop install and its checks are unchanged.
