# CI job selection

Every PR still runs the workflow, its `static` job and the `CI` gate: locale
validation, lint, the announcements file's check
(`scripts/check-announcements.mjs`, which installs download from main within
the hour, so it fails on any invalid edit), the CI-selection tests, the
verification-documentation checks and the source guards always run. Selection never skips the entire
workflow. The source guards are the tests that only read the source (the
vocabulary and locale checks, the size and route ratchets, and the like): they
take seconds, and they run in `static` as well as in the shards, so a change
that breaks one fails before the run asks for its runners.

`scripts/ci-scope.mjs` sorts a pull request's changed files (a local
merge-base diff, rename detection off, so a moved file selects its old path
too) into areas, and runs only the jobs some area can affect:

| Area | Paths | What runs |
| --- | --- | --- |
| docs | `*.md` at the root, everything under `docs/` and `apps/docs/`, `.github/FUNDING.yml` | lint, the docs tests (the three vitest files that read the docs) on Linux |
| locales | `src/locales/*.json` except `en.json`, `src/locales/*.test.ts` | the build, the locale tests: every `src/` test and `scripts/generate-locale.test.mjs` in two Linux shards, with the Electron node tests |
| web | the rest of `src/`, `public/`, the root `*-preview.html` pages | the build, the eight Linux shards, the renderer smoke |
| script tests | `scripts/**/*.test.*` | the Linux shards, the renderer smoke, browser identity |
| server | `server/`, `shared/`, `enterprise/`, `companion/`, `evals/`, `skills/`, `deploy/`, the composio broker, the Dockerfile, and the renderer files the server or a smoke loads | the build, Linux shards, behavior evals, packaged server, open-source edition, the macOS smokes, renderer smoke, browser identity, browser driver |
| desktop | the rest of `electron/`, `build/`, `electron-builder.yml`, `index.html` | the same as server |
| control plane | `cloudflare/control-plane/` | the control-plane job |
| announcements | `announcements/`: the cards file, its JSON Schema and pictures | nothing beyond `static`, which validates them |
| everything | anything else: `.github/` workflows, `package.json`, the lockfile and workspace, tsconfig, vite and vitest config, `third_party/`, `scripts/` code, unknown paths | every job |

`static` also validates `server/model-manifest/model-manifest.json` with `scripts/check-model-manifest.mjs`: installs
download that file from main within hours of a change, so it is checked on every event and fails on any invalid edit.

The build is the `build` job: typecheck, Electron syntax check and UI build,
about three minutes, beside the shards rather than ahead of them. Several areas
run the union of their jobs. Why the mapping is what it is:

- The server imports a few renderer files (`SRC_OUTSIDE_RENDERER`), and the
  renderer imports Electron modules, so a server or desktop change can affect
  the renderer smoke, and those renderer files count as server.
  `scripts/ci-scope.test.ts` holds the list equal to the import graph.
- The macOS smokes run the packaged server inside Electron (approval modes,
  app frames, phone relay, login handoff), so a server change runs them.
- A renderer change runs no macOS shard: the renderer's tests read
  the platform from the desktop bridge, never the host. The full lane still
  runs it.
- English (`en.json`) is the text every test reads, so it is web. Other
  catalogs are read only by `src/` tests, the locale generator's test and an
  Electron node test; `scripts/ci-scope.test.ts` fails if another test starts
  reading them, or the docs, without being listed.

## Lanes: pull requests, main and the full lane

Only pull requests use the areas. Every other event runs one of two fixed
sets (`laneOf` in `scripts/ci-scope.mjs`):

| Event | Lane | What runs |
| --- | --- | --- |
| `pull_request` | its areas | the table above, with Linux shards |
| `push` to main, `merge_group` | main | static (lint and the CI checks), the build, the eight Linux shards with the Electron node tests, the macOS smokes job, behavior evals, the Linux packaged server smoke, the open-source edition, the control plane, the renderer smoke and Linux browser identity; the relay job too when the change can reach it |
| `schedule` (nightly, 21:17 UTC), `workflow_dispatch` (manual runs) | full | every job on Linux and macOS: also the macOS shards, macOS browser identity, the browser driver on both |

The main lane runs Linux and one macOS job. The macOS shards and every smoke
that needs a second macOS runner wait for the night. A change that breaks only
macOS shows up in the nightly run, or in a manual run of CI on the commit.

The relay job runs on main and in a merge group only when the change can reach
the relay (`mainScope` in `scripts/ci-scope.mjs`): `relay/`, the vectors it
shares (`companion/src/e2e/vectors/`), or a path no area names, such as a
workflow or the root `package.json`. A diff that cannot be read counts as one
that can. A renderer-only or server-only push leaves it out, so the relay's
image is not built for it. Pull requests select it by area like every other
job, so a relay-only pull request runs the relay job alone, on GitHub's Linux
runners.

The relay a host runs is the Go program in `relay/go`. `relay/src` is the Node
relay it replaced, kept for one release to compare with. The tests in
`relay/test` that drive a running relay run against both (`RELAY_BIN` names the
program, `pnpm test:program` runs them), and the rehearsal upgrades a host from
the last Node image and rolls it back. On x64 `relay/load/compare.ts` measures
both and fails when the Go relay does not halve the memory of one session,
delivers less than 95% of the Node relay's throughput, uses over 110% of its CPU
or p99 with 100 sessions, or when the receiving end misses a message or gets one
out of its turn. `.github/workflows/relay-soak.yml` runs the longer checks: an
hour of slow readers, replaced hosts and cut sessions, and five-minute trials.
Start it from the Actions tab or with the label `relay-soak` on a pull request.

- A push to main is scoped by its own commits (`before..after`): docs only
  (root Markdown, Markdown under `docs/`, `.github/FUNDING.yml`), or a
  `package.json` change that only bumps `"version"` (`scripts/bump-version.mjs`), skips
  the runtime jobs. It does so only when the commit before the push has a green
  CI run of its own. Main's waiting run is replaced by each push, so without
  that check a replaced run's code would never be tested. Every other push runs
  the main lane.
- A push whose commit already passed the `CI` gate in a merge group runs only
  the control-plane job. The merge queue lands
  its group's own commit, so the merge group's run tested exactly what the push
  brings; `ci-scope.mjs` reads that run's gate job, which can pass before the
  run's last job has finished.
- Merge groups run the main lane, and the relay job when their own diff
  (`base_sha..head_sha`) can reach the relay or cannot be read. Empty or
  unreadable push diffs, and a commit whose CI cannot be read, fall back to the
  main lane; a pull request whose diff cannot be read falls back to every job
  on every platform.

The single `CI` gate needs `static`, `build`, `vitest`, `behavior-evals`,
`packaged-server`, `electron-smokes` and `relay`. `static` outputs the selected job ids; the gate wants each required job to have passed
when it was selected and to have been skipped when it was not. Failures,
cancellations, a missing or malformed selection and unexpected runs or skips
fail the gate. Advisory jobs remain advisory. A new push to a PR cancels that
PR's older run (see Main and releases for every other group).

## Vitest shards

The slowest shard sets how long a PR and a release wait. Linux runs eight
shards, macOS five (the full lane only); `scripts/ci-scope.mjs`
builds the matrix.

**Files at once.** A Linux shard runs four files at a time (`VITEST_WORKERS`,
`OMB_VITEST_WORKERS` in `vite.config.ts`), one for each of the runner's vCPUs.
Most of a shard's time is waiting on real servers and fake engines: one file at
a time it took 16 minutes with the machine 70% idle, and four at a time 5.
macOS shards, and
every local run, still run one file at a time. So
that files side by side never share a port, each worker picks from its own
(`server/testing/worker-port.ts`); a test that picks a port some other way can
meet another file's. Files share the runner's CPU, so test and hook
timeouts double there (`server/testing/host-timeout.ts`).

**Which files run where.** Linux runs every file. Most e2e files drive
OMB's own logic through a real server and fake engines, which is the same on
every OS, so only Linux runs
them: the macOS shards set `OMB_VITEST_E2E=host`, and
`vite.config.ts` then leaves out every e2e file not listed in
`scripts/testing/host-e2e.ts`. The list keeps an e2e file on every host when
it has a test that never runs on Linux (Auto on the person's own desktop, the
built-in Mac voices) or depends on the OS (PowerShell and Windows process
trees, junctions, a running process's folder, Windows paths, Chrome behind the
egress gate). Every unit and API test file runs on every host. A new e2e file
with a test Linux skips fails `scripts/testing/host-e2e.test.ts` until it is
listed. The packaged-server, browser identity and browser
driver jobs are separate and unchanged.

**Balance.** Vitest's own `--shard` deals out equal numbers of files, and in
October 2026 that put three of the four slowest e2e files in one shard.
`scripts/testing/duration-sequencer.ts` deals the files out by recorded time
instead, slowest first, each to the shard with the least time so far. The
times are `scripts/testing/vitest-shard-weights.json`: for each platform
(`linux`, `win32`, `darwin`), each file's median seconds on that platform's
runners, for every file over five seconds and every e2e file. A file not in it
counts one second, or the median e2e time if it is an e2e file. Shard 1 of
each platform also runs the `node --test` suites after vitest, about two
minutes on the macOS and Windows runners, so the sequencer starts that shard
at those seconds (`NODE_TESTS_SECONDS`) and gives it that much less vitest.
Every file still runs exactly once, and each shard job logs a
`duration-sequencer:` line with its share.

Refresh the times from a few recent nightly or manual runs (they have all
three platforms) when shards drift apart:

```sh
node scripts/testing/update-shard-weights.mjs --run <run id> --run <run id> --run <run id>
```

To reproduce a failing Vitest job locally:

1. Use the checkout revision shown in that job's log and install its locked
   dependencies with `pnpm install --frozen-lockfile`. A PR's CI checkout may
   be a merge commit rather than the branch tip.
2. Use the same OS. Shard weights are platform-specific, so Windows shard 3
   and Linux shard 3 do not contain the same files.
3. Copy the expanded command from **Run tests**, including any file filters
   and the complete `--shard=n/count` fraction. Copy its `OMB_VITEST_E2E`,
   `OMB_VITEST_SUBSET` and `OMB_VITEST_WORKERS` environment values too. On Boat, the static job
   contains each shard's output in a `vitest (ubuntu-latest, ...)` lane's
   log group; the lane uses the same matrix values.

For example, a full Windows shard 3/8 uses PowerShell syntax:

```powershell
$env:OMB_VITEST_E2E = "host"
$env:OMB_VITEST_SUBSET = ""
$env:OMB_VITEST_WORKERS = "2"
pnpm exec vitest run --shard=3/8
```

The full Linux shard 3/8 uses a POSIX shell:

```sh
OMB_VITEST_E2E=all OMB_VITEST_SUBSET= OMB_VITEST_WORKERS=4 pnpm exec vitest run --shard=3/8
```

Docs and locale jobs select smaller file lists and have their own shard
counts. Keep their file filters: removing them changes the set the sequencer
divides, even with the same `--shard`. `OMB_VITEST_SUBSET` suppresses the CI
warning about missing weighted files; the command's file filters select the
tests. Copy the current job's list rather than assuming it is the full suite.

Deleting or renaming a test file in the weights fails
`scripts/testing/duration-sequencer.test.ts` until its entry is removed or
refreshed. A refresh moves some files to other shards; a failure that appears
only after one is a real ordering dependency between test files.

## macOS runners

The account runs at most five macOS jobs at a time, and a PR used to queue
seven (four Vitest shards, two smokes, the iOS job with its hour-long
simulator suite). With 25 open PRs the macOS jobs waited a median of six and a
half hours. Now:

- A PR, a push to main and a merge group run the Vitest shards on Ubuntu; the
  full lane adds five macOS shards, which run the host e2e files only. Only a
  couple of test blocks are macOS-only.
- Every PR's, push's and merge group's macOS checks are one job: the
  packaged-server smoke and the Electron smokes.
- `ci-stop-closed.yml` cancels a PR's CI run when the PR is merged or closed. PR runs share a group named by the PR number (`ci-pr-<n>`), never by `github.ref`: a merged PR's closed event reports the base branch as `github.ref`, which made every merge cancel main's CI (fixed Oct 3 2026).

## Windows

FTbot ships for macOS only, so CI runs no Windows job on any lane.

## Browser driver (S4)

`browser driver S4 (<os>)` runs the omb-cdp conformance suites
(`server/browser/cdp/s4-*.e2e.test.ts`) against real Chrome: snapshots across
out-of-process frames and closed shadow roots, every action, dialogs,
downloads, popups and tabs, both evaluation worlds, waiting, the calibrated
identity against the headed browser and across page, worker, service worker,
frame and request headers, Chrome exiting after its controller is killed, and
the latency targets. Each suite records every CDP command its browsers were
sent and fails on `Runtime.enable`, `Runtime.addBinding`, `Console.*`,
`Debugger.*`, `Profiler.*` or an evaluation in the page's own world that the
test did not ask for. The unit tests in the vitest shards hold the same rule
without a browser: the method guard refuses those methods and no driver
source names them.

The same job runs the new browser's suites on that Chrome:
`server/browser/checklist.e2e.test.ts` (the design's checklist items the
browser service owns: tools and refs, sign-ins kept across a restart of the
browser, erase and temporary profiles, uploads, downloads, dialogs, popups,
HTTP sign-in, a person's hold, restart and idle close) and
`server/browser/viewers/viewers.e2e.test.ts` (the page filling the viewer
at the screen's device scale, resizes, presets, acknowledged frames, a
scroll ending on a sharp frame, and the phone's v1 live view against its
golden from agent-browser), `server/browser/passkey-wall.e2e.test.ts` (a
sign-in shaped like Google's that stops at a passkey or a security key: the
bot's notice, the request ending at once as unavailable, Try another way, the
options and a code, and no passkey registered) and
`server/browser/viewers/stream-v2.e2e.test.ts`
(the panel's WebSocket stream through its routes: a 1600x1000 panel getting a
1600x1000 page and 3200x2000 frames on a 2x screen, the page's file picker
answered by an upload, a dropdown list drawn by the viewer, a download served
to it, the page's cursor and copied text).

- The job uses the runner's installed Google Chrome (`OMB_CDP_E2E=1`) on the
  same platforms as the vitest shards: Linux on PRs, Linux and macOS in the
  full lane. Pushes to main and merge groups leave it
  out. Linux runs
  under Xvfb so the headed-identity case has a display.
- On Linux it then builds the server image's `runtime` stage and runs the
  suites inside it as a non-root user against the image's Chrome for
  Testing, with `OMB_BROWSER_SANDBOX=0` because the image has no setuid
  sandbox helper yet.
- It is advisory, outside the `CI` gate, until it has run green for a while.
- The latency targets hold wherever Chrome itself can meet them. The suite
  also times Chrome alone in the same run (the same binary started bare and
  showing a page; a frame and the same mouse events with none of the driver's
  checks), and where Chrome alone is slower, as on GitHub's macOS VM (0.7-1.5
  s to start, 60-75 ms to click, against 0.3 s and 33 ms on a Mac), the driver
  may add only its budget to that.
- On macOS the job locks the runner's Google Chrome app before the suites and
  fails if its version changed: the image's Chrome is older than Google's
  release, and the GoogleUpdater it starts swaps the new version into the app
  about a minute and a half after Chrome first runs, in the middle of the
  suites.
- Locally: `OMB_CDP_CHROME=<chrome executable> pnpm exec vitest run
  server/browser/cdp/s4- server/browser/checklist.e2e server/browser/passkey-wall.e2e
  server/browser/viewers/viewers.e2e server/browser/viewers/stream-v2.e2e` (or
  `OMB_CDP_E2E=1` for the installed Google Chrome). Without either the suites
  skip. `OMB_CDP_TEST_TMP` moves the throwaway profiles.
- `pnpm bench:browser-stream` measures the panel's stream on the installed
  Google Chrome with this computer's display: frame and page sizes, input to
  photon, frame rate, bytes and CPU. It is not part of CI.

## Main and releases

Main's pushes keep one CI run going and one waiting. Each merge replaces the
waiting run, and the running one always finishes, so a burst of merges costs
two runs instead of one per merge (fifteen queued behind each other in October
2026, with the release waiting behind them). Every other run has a group no
push can join, so nothing a merge does cancels it: a merge group is named by
its own ref, and the nightly run and each manual run by their event and branch.

The Mac app is released by **Build FTbot for Mac** with `release` ticked
([Releasing](releasing.md)). That workflow does not look for a CI run itself:
run it on a `main` commit whose `CI` check passed, after the nightly or a
manual run of CI if the change can affect macOS only.

## Required check

`CI` is the one check that sums up a run: it passes only when every job the
run selected passed and every job it left out was skipped. In this repository
nothing requires it yet: `main` has no branch protection and no ruleset, so a
red `CI` does not block the merge button. To make it required, the owner adds
a ruleset (or branch protection) on `main` with **Require status checks to
pass** and the single check `CI` (source: GitHub Actions). Renaming the `gate`
job then needs that rule updated first, or every PR waits forever.

## Merge queue

Two PRs that were each green have broken main together. A merge queue tests
each PR on top of what lands before it: GitHub builds a merge group (the PR
squashed onto main and the groups ahead of it), CI runs the main lane on it as
a `merge_group` event, and the group's commit lands only when its `CI` check
passes. The workflow is ready: the `merge_group` trigger, a concurrency group
per merge group, the main lane, and the same `CI` check name.

GitHub offers the queue only to repositories an organization owns ("Pull
request merge queues are available in any public repository owned by an
organization", GitHub's docs, October 2026). `jihan-socool/FTbot` is owned by
a user account, so the rule below appears only after the repository moves to
an organization. The move changes the repository the desktop updater reads
(`app-update.yml`), so it is the owner's decision. Then:

**Settings → Rules → Rulesets → `main-ci-gate` → Edit** (it targets the
default branch):

1. Keep **Require status checks to pass** with the one check `CI` (source:
   GitHub Actions). The same rule applies to the PR before it can join the
   queue and to the merge group in it. **Require branches to be up to date
   before merging** stays off: the queue brings each PR up to date itself.
2. Add **Require merge queue** with:
   - **Merge method:** Squash.
   - **Build concurrency:** 3. Each group's run is 17 jobs, one of them on
     macOS; an organization on the Team plan runs 60 jobs and 5 macOS jobs at
     once, shared with every PR's run.
   - **Minimum group size:** 1, **maximum group size:** 5, **wait time to meet
     the minimum group size:** 0 minutes, so a PR alone starts at once.
   - **Require all queue entries to pass required checks** (Only merge
     non-failing pull requests): on. Every PR's own group must pass, not only
     the last of the PRs merged together, so every commit the queue lands on
     main was tested.
   - **Status check timeout:** 60 minutes (a main-lane run takes about 25).
3. Save. PRs then show **Merge when ready** instead of the merge button;
   `gh pr merge --squash` adds a PR to the queue, or turns on auto-merge when
   its checks have not passed yet.

The same rule through the API, keeping the ruleset's existing check:

```sh
gh api -X PUT repos/<org>/FTbot/rulesets/<main-ci-gate id> --input - <<'JSON'
{"rules": [
  {"type": "required_status_checks", "parameters": {"required_status_checks": [{"context": "CI", "integration_id": 15368}],
    "strict_required_status_checks_policy": false, "do_not_enforce_on_create": false}},
  {"type": "merge_queue", "parameters": {"merge_method": "SQUASH", "max_entries_to_build": 3, "min_entries_to_merge": 1,
    "max_entries_to_merge": 5, "min_entries_to_merge_wait_minutes": 0, "grouping_strategy": "ALLGREEN",
    "check_response_timeout_minutes": 60}}
]}
JSON
```

`ci-stop-closed.yml` only cancels a closed PR's own group (`ci-pr-<n>`), so it
never touches a merge group's run. The push that lands a group's commit runs
only the control-plane job, because the merge group already tested that exact
commit. To turn the queue off, remove the **Require
merge queue** rule; nothing in the workflow needs to change.

While the repository stays user-owned, the one setting that stops two green PRs
from landing red together is **Require branches to be up to date before
merging** on the same ruleset: a PR merges only after CI passed on it with
main's newest commit in it. Every merge then makes the other open PRs update
their branch and run CI again before they can merge, so it trades merge
throughput for that guarantee.
