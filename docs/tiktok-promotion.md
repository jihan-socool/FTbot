# TikTok promotion

FTbot reads the numbers of your recent TikTok posts. When one is worth promoting,
your main bot asks you, in your private chat with it, how much to spend. You enter
the amount, review the plan and confirm it. Only then does FTbot create a Spark Ad
on the existing post.

FTbot never publishes, comments, picks a budget, or pauses an ad by itself.

## Set it up

1. Open Apps → Social → TikTok promotion → **Set up**.
2. Connect **TikTok Social** and confirm the account that TikTok names.
3. Choose the goal, countries, ages, run length and how often to check.
4. Turn on **Watch my posts**.
5. To run promotions, connect **TikTok for Business** and choose the ad account
   that pays.

With TikTok Social alone, FTbot points out strong posts and asks for no money.

The check is an ordinary routine of the main bot, *TikTok promotion check*. Pause
or run it in Automations like any other. It starts no bot turn: it reads TikTok and
asks the bot's AI for one plain answer.

## What counts as worth promoting

Code computes every number. The AI only chooses PROMOTE, WATCH or SKIP for posts
that already pass these defaults. They are FTbot's, not TikTok's.

| Default | Value | Why |
|---|---|---|
| Posts looked at | last 7 days | Older posts rarely gain from a push |
| Youngest post | 3 hours | Earlier numbers swing too much |
| Fewest views | 200 | Below this, a rate means little |
| Comparable posts | 5 or more | A usual value needs a sample |
| Beats the usual | 1.2 times, on the goal's own signal and a second one | One signal can be luck |
| Age of the numbers | 6 hours at most | Money is asked for on fresh evidence |

An AI answer that cites numbers it was not given, names an amount or a link, or
does not parse counts as WATCH. A caption is passed to the AI as data.

An unanswered question closes after 48 hours. A post you skip or cancel is not
asked about again until you choose **Allow asking again**.

## Who can approve

| Step | Accepted from |
|---|---|
| Enter an amount | The card, or a reply in the main bot's private chat |
| Confirm a launch, pause, resume or new total | The FTbot desktop window only |

- Only the person who turned the feature on can answer. A desktop window and a
  remote sign-in with an email are two different people to FTbot.
- A confirmation names the stored plan, its revision and its digest. The server
  refuses it after 25 minutes, after an edit, or when the rights, ad account or
  post have changed.
- A chat message, a routine, a bot with Full access and a local program cannot
  confirm. Neither can any paired session: a phone, a script, a browser, or a
  desktop app connected to a remote server. A server cannot tell a browser's cookie
  from the same token sent by a program.
- An FTbot server without the desktop app can therefore analyse posts and prepare a
  plan, but not launch one.
- A running promotion can still be paused or changed after TikTok Social is
  disconnected or another ad account is chosen. It needs TikTok for Business.
- Bots get no TikTok tool. Tokens stay in `tiktok-oauth.json` on the server.
- FTbot never applies for the right to promote a post. Grant it in TikTok.

**Limit:** a bot that controls the screen could press the button as a person does.
FTbot refuses a confirmation while a bot's turn is using the screen.

The feature is off on team and hosted servers.

## How a launch works

1. The confirmed total is held against the ad account before the first write.
2. The campaign, ad group and ad are created switched off.
3. FTbot reads them back and compares them with the plan.
4. The ad, the ad group and then the campaign are switched on.

If an answer from TikTok is lost, FTbot writes nothing more. It reads TikTok until
it knows what happened, for up to 10 minutes, and keeps the money held meanwhile.
A launch that was cut off is not carried on. What was made stays switched off and
its IDs are on the card.

## Goals

| Goal | TikTok objective | Pays for |
|---|---|---|
| More views | `VIDEO_VIEWS` | Focused views |
| More followers | `ENGAGEMENT` | New followers |
| More interactions | `VIDEO_VIEWS` | Focused views, because TikTok has no direct match |

The card and the plan say when a goal is stood in for.

## Not checked against live TikTok

The integration follows TikTok's public documentation and was tested against a
stand-in. These points depend on TikTok and need a real account:

- the discovery tools of the layered Business endpoint. When a needed tool is
  missing, setup names it and offers TikTok's flat endpoint, which signs in
  separately;
- the argument and field names of the Social tools, `identity_video_info_get` and
  `bc_asset_get`;
- the `engaged_view` report metric, `secondary_status` values and whether
  `ad_create` honours a creative's `operation_status`;
- which countries and currencies each ad account supports, and the consent pages.

To check your own account, follow
[the live steps](verification/tiktok-promotion.md#live-acceptance-a-tiktok-account-owner).
