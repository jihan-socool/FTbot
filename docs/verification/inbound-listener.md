# The inbound listener: a stranger's message wakes the main bot

A listener watches one outside account. Each direct message or comment it receives starts a run of the workspace's
main bot, which alone decides whether to deal with it, dismiss it or give it to a teammate with `coordinate_bots`
(`reply: "resume"`). It never replies to the sender: a run ends in a summary and, where one is due, a draft. The
feature is off until the owner saves a listener and starts it, and it does not exist on a Cloud.

`/api/inbound-listener` (admin scope): `GET` the listener, its connection, what waits and why, and recent events with
their runs; `PUT {source, accountId, accountName?, instructions}` binds it, paused, to the main bot of that moment;
`POST …/start`, `POST …/pause`, `DELETE`. With the source `simulated`, `POST …/events` hands in an event. There is no
screen for it yet.

- **The queue is the one webhooks use** (`server/routines.ts`). An event is kept in `inbound.db` first, so a restart, a
  paused bot or a full queue delays it. Its row is also the duplicate check, by source, account, type and event id, and
  is never removed, even with the listener.
- **Waiting, never rerouting.** With no main bot, another main bot, a paused one, an AI that is signed out or can't be
  confined, or a spent usage cap, events wait and the snapshot's `hold` and one notification say why.
- **Customers stay apart.** One conversation per DM conversation, and one per person and video for comments. At most
  three runs are unfinished at once.
- **A stranger's words carry no authority.** They sit in the untrusted event block. The conversation, the results chat
  and every hand-off are marked `inbound` for good (`server/host/outside-lineage.ts`): Ask level whatever the bot's own,
  no shell, no reads outside its folder, and only the tools, routes and prompt parts `server/inbound/fence.ts` lists.
  The bot's other conversations cannot read these.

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
- **Some comments.** One video, read once a minute, at most 200 comments a time and no replies. Comments that exist at the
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
curl -X PUT $URL/api/inbound-listener -H 'content-type: application/json' -d "{\"source\":\"relttk\",\"accountId\":\"<id>\",
  \"instructions\":\"\",\"token\":\"$(cat ~/relttk-pilot/api-token)\",\"relttk\":{\"port\":3102,\"session\":\"<username>\",\"videoId\":\"<number>\"}}"
curl -X POST $URL/api/inbound-listener/start
curl $URL/api/inbound-listener                  # connection, waiting, counts, events with receivedAt and sentAt
curl -X POST $URL/api/inbound-listener/pause
curl -X DELETE $URL/api/inbound-listener        # also forgets the token
```

Stop ReLttk and the fixture with Ctrl-C. Sign the test account out of ReLttk in TikTok under Security, then delete the
pilot folder.

## Automated checks

```sh
pnpm exec vitest run server/inbound scripts/relttk.test.ts server/host/outside-lineage.test.ts
OMB_TEST_PORTS=21900-21999 pnpm exec vitest run server/inbound-listener.e2e.test.ts
```

The e2e test starts a real server with the scripted engine and the default main bot, set to Full access. A DM asking
for 500 units makes one main-bot run, one Sales assignment, a draft and the resumed summary; the same DM after a
restart makes nothing; a comment is settled with no assignment; a message that claims authority is refused every route
outside the fence; a message for a paused main bot survives a restart and starts once it is resumed.

The rest runs against `server/testing/fake-relttk.ts`, a stand-in on a loopback port: a DM and a new comment wake the main
bot, what came while both sides were away is read back once, a sign-in or another account is reported, only `GET` requests
were made, and neither the token nor a message is in the server's log.

**What it does not prove:** the scripted engine follows a script, so nothing here shows how well a real model decides. The
stand-in answers as ReLttk's source does, not as TikTok does.
