# The Message Center: a message from outside wakes the main bot

The Message Center (消息中心, the bell under Business) watches outside accounts. Each direct message or comment is kept,
then starts a run of the workspace's main bot, which alone decides whether to deal with it, set it aside or give it to a
teammate with `coordinate_bots` (`reply: "resume"`), and records that with `message_decision`. Nothing is ever sent to
the sender: a run ends in a summary and, where an answer is due, a draft. It is off until the owner adds an account and
starts it, it works only while FTbot runs and the computer is awake, and it does not exist on a Cloud.

`/api/inbound` (admin scope): `GET ?since=` gives the accounts with their connection, today's counts, what is unseen and
what waits and why; `GET …/conversations` and `…/conversations/:id` the records, `GET …/analysis` the counts behind the
charts. `PUT …/accounts` adds an account, paused; `POST …/accounts/:id/start` and `…/pause`, `PATCH` and `DELETE`
change it. `POST …/conversations/:id/take`, `give-back`, `resolve`, `reopen`, `archive`, `retry`, `notes`, `convert`,
`link`, `unlink` and `seen` are a person's part. Simulated accounts, and the route that hands them a message, exist only
on a test server and need its capability header.

- **The queue is the one webhooks use** (`server/routines.ts`). A message is kept in `inbound.db` first, so a restart, a
  paused bot or a full queue delays it. Its row is also the duplicate check, by workspace, source, account, type and
  event id, and is never removed, even with the account.
- **Waiting, never rerouting.** With no main bot, a paused one, an AI that is signed out or can't be confined, or a spent
  usage cap, messages wait and the overview's `hold` and one notification say why.
- **Conversations stay apart.** One per DM conversation, and one per person and video for comments. Each has one run at a
  time; what arrives meanwhile starts the next. At most three runs are unfinished at once.
- **A person comes first.** Taking a conversation over, settling it or handing it back makes everything begun before out
  of date: a queued run is called off, the main bot can hand nothing more on, and a draft that still arrives is shown as
  late and changes nothing. A new message opens a settled conversation again; if a person still has it, they are notified
  and no bot is woken.
- **Customers stay as they were.** A conversation belongs to no customer until a person links one or makes one from it.
  Then its messages, and later ones, are in that customer's history once. Status, stage, payments and notes are untouched.
- **A restore starts nothing.** A full backup takes `inbound.db` whole. Restored, every account is paused and unfinished
  messages read as failed until a person tries them again (`server/inbound/restore.ts`).
- **A stranger's words carry no authority.** They sit in the untrusted event block. The conversation and every hand-off
  are marked `inbound` for good (`server/host/outside-lineage.ts`): Ask level whatever the bot's own, no shell, no reads
  outside its folder, and only the tools, routes and prompt parts `server/inbound/fence.ts` lists. Bots on a linked My Cloud run
  at their own level, so nothing is handed to them.

## TikTok through ReLttk

The source `relttk` reads a TikTok account through [ReLttk](https://github.com/Linkmail16/ReLttk-TikTok-Client-Bot), an
unofficial client. It signs requests the way TikTok's website does, without TikTok's permission, so TikTok may restrict or
close the account: use a test account made for this.

**Signing in.** Message Center → Channels → **Sign in with TikTok** shows TikTok's code; the phone scans and approves it,
and the account is added, paused. `POST …/tiktok-login` (`{account}` to sign in again to one already there)
begins it, `GET` and `DELETE …/tiktok-login/:id` follow and cancel it, and `POST …/tiktok-login/:id/answer` passes on
what TikTok asks to verify. Only one sign-in is open at a time. The pinned ReLttk has no sign-in over HTTP, so FTbot runs
its own small program, `server/inbound/relttk/driver.py`, which calls ReLttk's own QR flow and reports each step.

- **Nothing to install.** The first sign-in downloads Python, the reviewed ReLttk revision and its packages, each checked
  against a hash in `server/inbound/relttk-parts.ts` or `server/inbound/relttk/requirements.lock`, into `relttk/` in the
  data folder (about 200 MB there). `AUTO_ACCEPT_REQUESTS` is off, and plugins and the module that reads browser logins
  are not fetched.
- **One process for every account** (`server/inbound/relttk-process.ts`). It starts with the first sign-in or collecting
  account, listens on a loopback port the system picks, ends when FTbot does, and a minute after nothing needs it.
- **What stays out of sight.** Its key is new at every start and is passed on stdin, never on disk. It serves the six
  reads FTbot makes and nothing else. TikTok logins stay in `relttk/state/session/`, owner only on macOS and Linux. They are never
  answered, logged or backed up, so a restored workspace needs a new sign-in.
- **The same account twice** is one account: it keeps its name, videos and messages. One added by hand changes over to
  the sign-in and its token is deleted. Removing an account signs it out at TikTok and deletes its login and the
  messages ReLttk kept.

**With a bot's browser.** Message Center → Channels → **Use a bot's browser** reads an account with the TikTok login a bot's
built-in browser already has, so nothing is scanned. `GET …/tiktok-browsers` lists the browsers that have one, and
`POST …/tiktok-login` with `{browser: <bot id>}` connects it, paused.

- **Only TikTok's cookies** leave the browser's saved state (`siteCookies` in `server/browser-sites.ts`), and only for the ReLttk
  on this computer, which keeps them as it keeps a login of its own. The browser is read running or closed, never started.
- **Signed in again, it goes on.** When TikTok ends the login, FTbot looks in that browser every 30 seconds and takes up a new one
  by itself. One TikTok refused is not tried twice, and another account's is not taken.
- **It stays the browser's.** Removing the account deletes ReLttk's copy and does not sign out at TikTok. Signing out in the
  browser ends collecting too, and TikTok may end both because ReLttk uses the login as well.
- **Not every browser.** Temporary browsers, My Chrome and the new browser engine (`browserEngine.engine: "chrome"`) keep no
  sign-ins FTbot can read here, so they are not listed.

Checking for messages uses no model, however an account is signed in: the main bot runs only once a new message was kept.

**The offer.** When an account is new, the main bot asks in its own chat whether to take it over, with **Take over** and
**Not now** (`server/inbound/takeover.ts`). The sign-in window has the same button. Taking over starts private messages and the
comments on every video; it drafts and never sends. `POST …/offer` answers the card and
`POST …/accounts/:id/take-over` does the same for an account.

- **Also after a sign-in in a bot's browser.** While such a browser connects to tiktok.com, and for ten minutes after, FTbot
  looks every 20 seconds whether it is signed in. No other browser is looked at. Nothing goes to ReLttk before the offer is taken up.
- **Once for each account,** kept in `inbound-offers.json`. After Not now it is never offered again; Channels still has it all.

**All videos.** An account FTbot signed in to can watch every video it has, up to 1,000, in place of chosen ones
(`PATCH …/accounts/:id` with `{allVideos: true}`). TikTok's list of videos says how many comments each has, and only videos
where that number changed have their comments read. It looks every ten minutes.
Comments from before it was turned on count as old. A comment that comes while another is deleted shows with the next one.

**By hand.** Under Advanced settings an account can still be read through a ReLttk the owner runs, by port, session name
and API token. That token, which controls the whole account, is kept in `relttk-token` (owner only, never answered,
logged or backed up).

`server/inbound/relttk.ts` reads both kinds with `GET` requests and the event stream, only on `127.0.0.1`. It cannot
reply, accept a request or mark a chat read. ReLttk keeps the account's last 1,000 messages in its own folder as plain files.

What it does not see:

- **Message requests.** A stranger's first DM waits in TikTok until someone accepts it there. The status says how many wait.
- **Some comments.** Up to ten chosen videos, read every ten minutes, at most 200 comments each and no replies. TikTok sorts them, so on a busy video a new one may never show. Comments that exist at the
  first read count as old. The status says when the limit is reached or replies were added.
- **Long breaks.** After every reconnect, and every ten minutes, private chats are read back, at most 200 messages each.
  What was older is listed under `connection.gaps`.

Try it with the fixture, never with the app you use, and with a test account. The fixture's engine is scripted, so this
shows what reaches FTbot. `FAKE_CLAUDE_VERSION=2.1.284 node --experimental-strip-types scripts/control-omb.ts ui launch`
opens the app's page on one; sign in there by the code. To read through a ReLttk run by hand instead:

```sh
node --experimental-strip-types scripts/relttk.ts setup ~/relttk-pilot
node --experimental-strip-types scripts/relttk.ts run ~/relttk-pilot        # terminal 1: scan the code with the test account
FAKE_CLAUDE_VERSION=2.1.284 node --experimental-strip-types scripts/control-omb.ts launch   # terminal 2: prints the URL
```

`setup` fetches the reviewed revision, turns off `AUTO_ACCEPT_REQUESTS` and removes every plugin and the module that reads
browser logins; `run` refuses a folder that differs. ReLttk's line `connected as: … [<id>]` ends with the account id, and
its session is named after the username. In a third terminal, with `URL` from the fixture:

```sh
curl -X PUT $URL/api/inbound/accounts -H 'content-type: application/json' -d "{\"source\":\"relttk\",\"accountId\":\"<id>\",
  \"name\":\"Test account\",\"token\":\"$(cat ~/relttk-pilot/api-token)\",\"relttk\":{\"port\":3102,\"session\":\"<username>\"},
  \"videos\":[{\"id\":\"<number>\",\"title\":\"Test video\"}]}"      # answers with the account's id
curl -X POST $URL/api/inbound/accounts/<account>/start
curl $URL/api/inbound                                   # connection, last sync, gaps, what waits
curl $URL/api/inbound/conversations                     # one conversation has every message's sentAt and receivedAt
curl -X POST $URL/api/inbound/accounts/<account>/pause
curl -X DELETE $URL/api/inbound/accounts/<account>      # also forgets the token
```

The same can be done in the window, under Message Center → Channels → Advanced settings.

Stop ReLttk and the fixture with Ctrl-C. Sign the test account out of ReLttk in TikTok under Security, then delete the
pilot folder.

## Automated checks

```sh
pnpm exec vitest run server/inbound scripts/relttk.test.ts server/host/outside-lineage.test.ts src/components/messages
OMB_TEST_PORTS=21900-21999 pnpm exec vitest run server/message-center.e2e.test.ts
OMB_TEST_PORTS=22000-22099 pnpm exec vitest run server/message-center-relttk.e2e.test.ts
OMB_TEST_PORTS=22100-22199 pnpm exec vitest run server/message-center-login.e2e.test.ts
OMB_TEST_PORTS=22200-22299 pnpm exec vitest run server/message-center-browser.e2e.test.ts
OMB_TEST_RELTTK_PARTS=~/relttk-parts pnpm exec vitest run server/inbound/relttk-driver.test.ts   # downloads the parts there once
node --experimental-strip-types scripts/verify-tiktok-login.ts   # screenshots in OMB_UI_EVIDENCE_DIR; its codes lead nowhere
```

The first e2e test starts a real server with the scripted engine and the default main bot, set to Full access. A DM asking
for 500 units makes one main-bot run, one Sales assignment and the draft Sales sent back; the same DM after a restart
makes nothing, and the same id on another account is its own message. A casual comment makes no customer, a negative one is
found from the analysis, a message that claims authority is refused every route outside the fence, a person takes a
conversation over while Support still works on it, a settled one opens again, and messages wait while the main bot is
paused or missing.

The second runs against `server/testing/fake-relttk.ts`, a stand-in on a loopback port: a DM and a new comment wake the
main bot, what came while both sides were away is read back once, only `GET` requests were made, and neither the token nor
a message is in the server's log.

Sign-in has three. `server/message-center-login.e2e.test.ts` runs a real FTbot server against a stand-in for the driver:
success, an expired code, a new one, cancelling, a refusal, TikTok's extra checks, the same account again, another account,
a login TikTok ended, a restart and a change over from by hand. `server/inbound/relttk-driver.test.ts` runs the driver and the
real pinned ReLttk against a stand-in for TikTok's network; without `OMB_TEST_RELTTK_PARTS` it is skipped, as in CI.
`scripts/verify-tiktok-login.ts` goes through the same steps in the real app.

`server/inbound/takeover.test.ts` and `src/components/messages/TikTokTakeoverCard.dom.test.ts` cover the offer.
`server/message-center-browser.e2e.test.ts` connects with a closed browser's saved state: no other site's cookies reach the
stand-in, checks with nothing new start no run, a message starts one, a new login in the browser is taken up without a click,
and removing the account signs nothing out.

**What it does not prove:** no check scans a code with a phone or signs in to a real account; do that by hand with a test
account before relying on a new ReLttk revision. The scripted engine follows a script, so nothing here shows how well a real model decides. The
stand-in answers as ReLttk's source does, not as TikTok does.
