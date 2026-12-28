# The inbound listener: a stranger's message wakes the main bot

A listener watches one outside account. Each direct message or comment it receives starts a run of the workspace's
main bot, which alone decides whether to deal with it, dismiss it or give it to a teammate with `coordinate_bots`
(`reply: "resume"`). It never replies to the sender: a run ends in a summary and, where one is due, a draft. The
feature is off until the owner saves a listener and starts it, and it does not exist on a Cloud.

`/api/inbound-listener` (admin scope): `GET` the listener, its connection, what waits and why, and recent events with
their runs; `PUT {source, accountId, accountName?, instructions}` binds it, paused, to the main bot of that moment;
`POST …/start`, `POST …/pause`, `DELETE`. With the source `simulated`, `POST …/events` hands in an event.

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

## Automated checks

```sh
pnpm exec vitest run server/inbound server/host/outside-lineage.test.ts
OMB_TEST_PORTS=21900-21999 pnpm exec vitest run server/inbound-listener.e2e.test.ts
```

The e2e test starts a real server with the scripted engine and the default main bot, set to Full access. A DM asking
for 500 units makes one main-bot run, one Sales assignment, a draft and the resumed summary; the same DM after a
restart makes nothing; a comment is settled with no assignment; a message that claims authority is refused every route
outside the fence; a message for a paused main bot survives a restart and starts once it is resumed.

**What it does not prove:** the scripted engine follows a script, so nothing here shows how well a real model decides.
