# Relay settings in a packaged app

The **Build FTbot for Mac** workflow runs this after it opens the new build. To run it by hand on a Mac:

```sh
node --experimental-strip-types scripts/verify-packaged-relay-settings.ts --app release/mac-arm64/FTbot.app
```

It copies `electron/` out of the app's `app.asar` with the app's own binary (`ELECTRON_RUN_AS_NODE`) and drives the
relay handlers Settings calls (`electron/own-relay-ipc.mjs`). It uses a throwaway `HOME`, `OMB_DATA_DIR` and Electron
profile. Every relay hostname ends in `.invalid`. The checks reach two real relays (`relay/src/main.ts`) and a TLS
listener on 127.0.0.1 through injected connections. A name with no local relay fails as an unknown name does, without a DNS lookup. The installed FTbot, its profile and every relay on the internet are
left alone.

It checks:

- After the first open, there is no `own-relay.json`: a generic build sets up no relay.
- Settings reads *not set up*, and the `RELAY_TOKEN_KEYS` line is available before any address is saved.
- The renderer's view holds no private key, and `own-relay-key.json` is mode 0600.
- An address with a port is refused before anything is sent.
- A relay without this Mac's key: reached, healthy, key refused. A name that does not resolve fails at the DNS stage.
- The relay that holds the key: reached, healthy, key accepted.
- Checking saves nothing, and a refused save leaves the settings as they were.
- After a save and a restart, the address is kept.
- After two addresses, replacing one or changing their order remembers the whole list before, and Restore puts back
  exactly that list, also after a restart.
- Replacing the address remembers the one before. Turning the relay off, then restarting, keeps it off with no other
  relay filled in, and the previous address can be put back.
- An address an earlier build saved is kept after opening the new build: no default replaces it.

It does not click through the Settings window, take screenshots or pair a real phone. The Settings row's own behavior
is covered by `src/components/RelaySettingsRow.dom.test.ts`. What **Turn off relay** does to a connected phone is
covered by `companion/test/e2e/relay-off.test.ts`: the desktop's own handlers and messages, the real sidecar and relay
processes, and the reference phone.
