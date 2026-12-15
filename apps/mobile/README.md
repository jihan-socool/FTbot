# FTbot for iPhone (legacy, frozen)

> **Frozen.** FTbot's iPhone app is now [`phone/apps/mobile`](../../phone/README.md); make new changes there. This app
> stays only for phones still on its TestFlight builds. CI refuses pull requests that change this directory unless they
> carry the `legacy-mobile-fix` label, which is for a fix those phones need.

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
| Moving from the relay to a direct route (`src/core/connection.ts`): on the relay, the direct routes are tried 1, 3 and 9 minutes after it opened, a second after a network change or a return to the foreground; the first that opens takes over, and the relay session closes once its requests are done (at most a minute). A direct route that refuses or shows another key leaves the relay alone. The relay stays first for the next connection, since it works from any network | Done, tested with fake timers and through the real relay |
| An event stream that resumes after a drop with `Last-Event-ID` (`src/core/follow.ts`) | Done |
| The native WebSocket (`modules/ftbot-socket`): `URLSessionWebSocketTask`, no `Origin` header, one text frame for the relay hello | Done; builds with Xcode |
| Pairing (`src/app/pair.tsx`, `src/lib/client.ts` `pairWithLink`): scan the QR code, open an `ftbot://pair` link from the Camera app, or paste it; the pairing kept in the Keychain | Done |
| Bots (`src/app/(tabs)/index.tsx`): who is working, who needs you, unread | Done |
| Chat (`src/app/chat/[botId].tsx`): the bot's current conversation, live, older pages, Markdown, approvals and questions answered in place, the composer | Done |
| Needs you (`src/app/(tabs)/inbox.tsx`): every open approval and question in one list, with a badge on its tab | Done |
| Face ID lock, connection banner (countdown, "Computer is off", why it stopped), Settings and unpairing | Done |
| The computer's models (`src/lib/models.ts`, `src/app/model.tsx`): the chat shows the model it runs on; tap it to pick another of the computer's engines and models, for this chat or as the bot's model. The chat still runs on the computer with its own sign-ins and keys; the phone only chooses | Done; the requests are tested against a real FTbot through the relay (`server/own-relay.e2e.test.ts`) |
| The view's logic (`src/lib/model.ts`): event frames applied to bots and threads, card answers as the desktop sends them | Done, tested in Node |

`src/core` has no React Native imports, so it runs and is tested in Node.

## What the app screens should use

- Call `Connection.networkChanged()` when iOS reports a new network path, `resume()` when the app returns to the
  foreground, and `retryNow()` from a "Try again" button.
- Show the reconnect countdown only while the status is `waiting`, from its `retryAt`. Show "Computer is off" while
  `offline` is true, not an error.
- On `stopped` with `removed`, delete the pairing and offer to pair again. On `refused`, offer to pair again but keep
  the pairing until a new one works: anyone on the Wi-Fi can fake that close. On `untrusted`, do not retry: the key
  in the QR code does not match the computer.

## Not yet

- A read-only, encrypted copy of the bots and recent chats for when the Mac is off.
- `Connection.networkChanged()` on an iOS network change (it needs a network-path module); the app does call
  `resume()` when it returns to the foreground, which also looks for a direct route while on the relay.
- The model list for a phone paired for chat only: the computer lets only a phone paired as the owner's read its
  engines (Settings → Devices → Add a device → Phone). A chat-only phone sees no model line.
- Attachments, images, widgets and live screens: the chat says to open them on the computer. Cards that need more than
  a choice (a reviewed skill, a routine, an MCP change, a question set) and password or sign-in requests are shown, and
  answered on the computer.
- Per-feature gating on what the computer says it supports.
- Notifications with Allow and Deny on the lock screen, a Live Activity for a long task, the share sheet.

## Run the app

You need Xcode, CocoaPods and Node.js 24.

```bash
cd apps/mobile
npm install
npx expo prebuild --platform ios     # makes ios/ from app.json; ios/ is not committed
npx expo run:ios                     # builds and opens it in the Simulator
```

`ios/` is generated, so change `app.json` or the module in `modules/` rather than the Xcode project. To run on your own
iPhone, open `ios/FTbot.xcworkspace`, pick your team under Signing, and run.

## Where the design comes from

The app combines what two other agent apps do well on a phone, written for FTbot's own protocol. No code was copied:
OpenBot is under the PolyForm Noncommercial license, which does not fit FTbot's Apache 2.0, and Rakazo's components
depend on its own packages throughout.

- From OpenBot's app: pairing by scanning the computer's QR code, a Face ID app lock, native iOS chrome (native
  tabs, stack headers, SF Symbols) with app content drawn inside it, and chat text at 16 on a 22-point line.
- From Rakazo's app (Apache 2.0): one place for everything that waits on you, approvals as full-width 44-point
  choices with Deny apart, and a computer that is off shown as a state rather than an error.

## Test it

You need Node.js 24.

```bash
cd apps/mobile
npm install
npm test            # the wire-spec vectors, the pairing link, the app's model and client, live sessions against FTbot's interop server
npm run typecheck
```

The tests read `companion/src/e2e/vectors/v1.json` and start `companion/src/e2e/interop-server.ts` from this
repository. `test/relay.test.ts` also starts the real relay, so run `pnpm install` in `relay/` once; without it those
tests are skipped. Nothing needs a Mac or a phone.

This folder is not part of the desktop app's pnpm workspace, so the desktop install and its checks are unchanged.
