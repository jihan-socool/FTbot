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
close the account: use a test account made for this. FTbot does not ship it, start it or depend on it.

`server/inbound/relttk.ts` makes `GET` requests and opens the event stream, both only to `127.0.0.1`. It cannot reply,
accept a request or mark a chat read. The API token, which controls the whole account, is kept in `relttk-token` (owner
only, never answered, logged or backed up). ReLttk itself keeps the account's login and its last 1,000 messages in its own
folder as plain files.

What it does not see:

- **Message requests.** A stranger's first DM waits in TikTok until someone accepts it there. The status says how many wait.
- **Some comments.** Up to ten chosen videos, read once a minute, at most 200 comments each and no replies. Comments that exist at the
  first read count as old. The status says when the limit is reached or replies were added.
- **Long breaks.** After every reconnect, and every ten minutes, private chats are read back, at most 200 messages each.
  What was older is listed under `connection.gaps`.

Try it with the fixture, never with the app you use. The fixture's engine is scripted, so this shows what reaches FTbot:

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

The same can be done in the window, under Message Center → Channels.

Stop ReLttk and the fixture with Ctrl-C. Sign the test account out of ReLttk in TikTok under Security, then delete the
pilot folder.

## Automated checks

```sh
pnpm exec vitest run server/inbound scripts/relttk.test.ts server/host/outside-lineage.test.ts src/components/messages
OMB_TEST_PORTS=21900-21999 pnpm exec vitest run server/message-center.e2e.test.ts
OMB_TEST_PORTS=22000-22099 pnpm exec vitest run server/message-center-relttk.e2e.test.ts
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

**What it does not prove:** the scripted engine follows a script, so nothing here shows how well a real model decides. The
stand-in answers as ReLttk's source does, not as TikTok does.
