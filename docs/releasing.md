# Releasing

FTbot ships one desktop build: the Mac app for Apple silicon. A release is a version bump merged to `main`, then
**Build FTbot for Mac** run on `main` with `release` ticked. Nothing else in this repository publishes: the Docker,
npm and Connector workflows only build and check, and nothing mirrors a release anywhere.

## 1. Bump the version

On a branch of its own:

```sh
node scripts/bump-version.mjs patch     # or: minor, or an explicit X.Y.Z newer than package.json's
git status                              # package.json, the ratchet tests, the data-format record, the locale hashes
```

The script sets the version, lowers the ratchet tests to the tree (`scripts/tighten-ratchets.mjs`), records the data
formats this version writes and reads (`scripts/record-data-format.mjs`) and records the English hashes the
translations are checked against (`node scripts/generate-locale.mjs --record-hashes`). It commits nothing. Open the
change as a pull request and merge it once CI passes.

## 2. Build and publish the Mac app

**Actions → Build FTbot for Mac → Run workflow** on `main`:

| Input | Release run | Test build |
| --- | --- | --- |
| `release` | ticked | unticked |
| `install` | unticked (it replaces FTbot on the build Mac) | unticked |
| `check` | unticked | unticked |

The run builds on the self-hosted Mac, signs with the Developer ID certificate, checks the signature, the packaged
server and the bots' browser, and opens the app with a disposable profile. With `release` ticked, it also refuses a
build that is not signed with Developer ID, and then publishes the GitHub release `v<version>` in this repository
with the DMG, the updater zip, its blockmap and `latest-mac.yml`. It refuses a version that is already released.

Installed copies on Apple silicon read that release's `latest-mac.yml` (`app-update.yml` names `jihan-socool/FTbot`)
and update themselves. Before the first release there is nothing to update to, and the app says it is up to date.

The build is not notarized: `electron-builder.yml` has `notarize: false`, so Gatekeeper asks once before the first
open of a downloaded DMG. An update through the app is not affected.

## Data format and rollback

Each release records the data-folder formats it writes and reads: `scripts/bump-version.mjs` runs
`scripts/record-data-format.mjs`, which writes `server/data-format-released.json`. The next release's changes are
tested against that record, so a version never writes data the release before it cannot read
([CONTRIBUTING.md, "Changing how data is stored"](../CONTRIBUTING.md#changing-how-data-is-stored)). A version bump made
any other way needs the same command, or `server/data-format.test.ts` fails on the mismatched version.

## What is not released here

- **Windows and Linux desktop builds.** None are built. `package-linux.yml` stays as a manual check.
- **The self-hosted Linux server, its installers and its `stable` channel.** The deploy tests (`server-installer.yml`,
  `server-update-e2e.yml`, `podman-service.yml`) run only by hand and still start the original project's server images
  (`ghcr.io/milind-soni/openmausbot`), so they fail against FTbot's health checks until FTbot has server images of
  its own. `scripts/stable-channel.mjs` and `deploy/update.sh` keep reading the `stable.json` record those tests use.
- **The phone relay.** It is versioned and built on its own: see [Phones through a relay of your own](own-relay.md).
- **The iPhone app.** See [phone/README.md](../phone/README.md).

## Bundled browser gates

Desktop builds also stage a pinned engine and Chromium Headless Shell before packaging. Pre-signing checks validate
complete resources and upstream hashes; native browser smoke tests and macOS signature checks run on the packaged
output. See [browser packaging](browser-packaging.md) for update ownership, license provenance and Linux sandbox
constraints. Missing browser resources must fail the build, not ship an installer that downloads them on first use.

## Secrets

**Settings → Secrets and variables → Actions** holds `MAC_CERT_P12_BASE64` and `MAC_CERT_PASSWORD`: the Developer ID
Application certificate as a base64 `.p12` and its export password. `build-mac.yml` imports them into a keychain of its
own for the run and deletes that keychain afterwards. No other release secret is used.
