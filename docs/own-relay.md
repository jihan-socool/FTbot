# Phones through a relay of your own

Your iPhone and your Mac are rarely on the same Wi-Fi. A relay is a small server on the internet that both of them
dial out to, so the phone reaches the Mac from anywhere with no open port on the Mac, no VPN and no account.
Everything between the phone and the Mac stays end-to-end encrypted: the relay passes sealed bytes it cannot read.

FTbot uses a relay you run yourself. Your Mac signs its own short-lived relay passes with a key that never leaves
it, and the relay is given only the public half of that key, so no account service is involved and nobody else's
computer can use your relay.

When the iPhone is on the Mac's network after all (home Wi-Fi, or Tailscale), the app moves to the direct route by
itself: it looks for one a few times after connecting through the relay, and each time you open the app. The relay
then carries nothing until you leave.

```text
 iPhone ──wss──►  relay.example.com  ◄──wss── Mac (FTbot)
                  (Caddy :443 → relay)
        └──────── end-to-end encrypted ────────┘
```

## What you need

- **A Linux server** with a public IP address, x86-64 or ARM64. One CPU and 1 GB of memory carry a few phones; a host
  with 4 cores, 8 GB and 100 Mbit/s has room to spare. These steps use Ubuntu 24.04. A server outside mainland China
  avoids the ICP filing that ports 80 and 443 need there.
- **On the server:** Docker Engine with Compose v2 (`docker compose version`), systemd's journald (the relay logs
  there), and a clock kept in time (`timedatectl` says *System clock synchronized: yes*). The Mac's relay passes last
  12 hours and are renewed every hour; a clock that is hours off refuses them.
- **A domain name** you can add a DNS record to, such as `relay.example.com`.
- **TCP 443 open** to the internet, in the provider's firewall or security group as well as on the server. **TCP 80**
  only for the bundled Caddy, which needs it to get and renew the certificate and to redirect to HTTPS. The relay itself
  listens on `127.0.0.1:8080` only: never open 8080.
- **On the Mac:** this repository checked out, Node.js 22.18 or newer (`node -v`), and an FTbot desktop app built
  from this repository on or after December 2026 (older builds have no relay of your own; see step 4).
- **On the iPhone:** the FTbot app built from `phone/apps/mobile` (see step 5).

Replace `relay.example.com` below with your own hostname throughout.

## 1. Point the domain at the server

At your DNS provider, add an `A` record: name `relay` (or whatever you chose), value the server's public IPv4
address. Add an `AAAA` record too if the server has IPv6. Check it from any computer:

```sh
dig +short relay.example.com
```

It should print the server's address. DNS can take a few minutes to update.

## 2. Make the Mac's relay key

FTbot has no relay set up until you set one: there is no built-in address. In the desktop app, open **Settings → Phone
& devices → Relay**. **Key for the relay server** shows the line for step 3 with a **Copy** button, before you enter an
address, so the relay can hold the key before the Mac switches to it. You save the address in step 4.

Or, without the desktop app, on the Mac in Terminal, in this repository's folder (FTbot is not on npm, and this needs nothing installed):

```sh
git checkout main && git pull
node server/cli-own-relay.ts use relay.example.com
```

It prints a line that starts with `RELAY_TOKEN_KEYS=`. Keep it for step 3. It is the public half of your Mac's key,
so it is safe to copy to the server. The private half stays in `~/.ftbot/own-relay-key.json` on the Mac.

You can give up to 4 hostnames. Together they must fit in the pairing QR code, so FTbot refuses a list that is too
long.

`node server/cli-own-relay.ts status` prints the line again. `node server/cli-own-relay.ts off` stops using the
relay; the key stays, so turning it back on keeps your paired phones. With the headless server, `ftbot relay use`,
`status` and `off` do the same.

## 3. Install the relay on the server

Everything lives under `/opt/ftbot-relay`, and `relay.sh` (in `relay/deploy/`) does the building and switching:

| Path | What it is |
| --- | --- |
| `repo/` | a clone of this repository, used only to build from |
| `releases/<commit>/` | `compose.yaml`, `Caddyfile` and `release.json` of each build; never edited |
| `current` | a link to the release that runs |
| `live/.env`, `live/relay.env` | this host's settings, mode 0600, outside Git, every image and every release |
| `state/` | what runs now and what ran before (image, image ID, settings revision), the settings each ran with, a history |

The image holds one program, `ftbot-relay`, and nothing else: no Node.js, no shell. Building it
on the server takes Docker and Git, not Go.

The relay runs only an image `relay.sh build` made from one commit, `ftbot-relay:sha-<commit>`: never `latest`, the
repository's root `Dockerfile`, `ghcr.io/jihan-socool/ftbot` or the original project's images. A build is made from a
clean export of `relay/` at that commit, so nothing untracked or secret is in it.

Log in to the server as root (or prefix the commands with `sudo`). Install Docker, check the clock, and open the
firewall:

```sh
curl -fsSL https://get.docker.com | sh
docker compose version            # v2.x
timedatectl | grep synchronized   # yes
ufw allow 22/tcp && ufw allow 443/tcp && ufw allow 80/tcp && ufw --force enable   # 80: only with the bundled Caddy
```

Get the repository and build the relay from the commit you reviewed:

```sh
mkdir -p /opt/ftbot-relay && cd /opt/ftbot-relay
git clone https://github.com/jihan-socool/FTbot.git repo
git -C repo checkout --detach <commit>          # or leave it on main's newest commit
repo/relay/deploy/relay.sh build                 # prints: built ftbot-relay:sha-<commit> (sha256:…, linux/amd64)
```

Write this host's settings, with the `RELAY_TOKEN_KEYS` line from step 2:

```sh
mkdir -p live && chmod 700 live
cp repo/relay/deploy/.env.example live/.env
cp repo/relay/deploy/relay.env.example live/relay.env
chmod 600 live/.env live/relay.env
nano live/.env        # RELAY_DOMAIN=relay.example.com, and RELAY_PROXY (below)
nano live/relay.env   # replace the RELAY_TOKEN_KEYS line with the one from step 2
```

### Choose how HTTPS reaches the relay

Pick one. Both keep the relay on `127.0.0.1:8080`, pass WebSocket upgrades with their `omb-relay.v1` subprotocol, keep
connections open for hours, and answer `/metrics` with 404.

**A. The bundled Caddy, on a host of its own** (`RELAY_PROXY=bundled` in `live/.env`). Caddy takes ports 80 and 443,
gets the certificate for `RELAY_DOMAIN` by itself and renews it. Nothing else on the host may use 80 or 443.

**B. A reverse proxy the host already runs** (`RELAY_PROXY=external`). `relay.sh` starts only the relay (and stops the
bundled Caddy if it ran before). Your proxy keeps its own certificate and ports. It must connect from `127.0.0.1`,
the only address whose `X-Forwarded-For` the relay believes, and put the client's address last in that header. For
nginx:

```nginx
server {
    listen 443 ssl;
    server_name relay.example.com;
    # ssl_certificate and ssl_certificate_key as for your other sites
    location = /metrics { return 404; }
    location ^~ /metrics/ { return 404; }
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_read_timeout 1h;
        proxy_send_timeout 1h;
        proxy_buffering off;
    }
}
```

With another Caddy: `respond /metrics* 404`, then `reverse_proxy 127.0.0.1:8080 { stream_close_delay 5m }` in the
site's block, as in `relay/deploy/Caddyfile`.

### Start it

```sh
repo/relay/deploy/relay.sh deploy ftbot-relay:sha-<commit>
```

It first starts the image with your settings on `127.0.0.1:18080`, beside the relay that runs (if any), and asks it
`/healthz`. Only
when it answers does it switch, and the switch counts once the relay has stayed healthy for 20 seconds. Then check it.
With the bundled Caddy the first answer can take a minute while Caddy gets the certificate:

```sh
repo/relay/deploy/relay.sh status
#   current: ftbot-relay:sha-<commit> (sha256:…) settings <revision>, since …
#   local /healthz: {"ok":true,"node":"relay1"}
curl https://relay.example.com/healthz          # from any computer: {"ok":true,"node":"relay1"}
curl -s -o /dev/null -w '%{http_code}\n' https://relay.example.com/metrics   # 404
```

Logs: `journalctl -t omb-relay -f` for the relay and `journalctl -t omb-relay-caddy -f` for Caddy. They are JSON lines
of events (connects, closes, limits), never payloads, tokens, keys, pairing links or addresses.

When the Mac connects (step 4), the relay's log shows a host joining and FTbot shows the relay as connected. A Mac
whose key is not in `relay.env` is refused with close code 4401, and `relay_token_rejected_total` counts it.

## 4. Turn on Anywhere in FTbot on the Mac

1. Install an FTbot desktop app built from this repository on or after December 2026. On GitHub, open
   **Actions → Build FTbot for Mac → Run workflow** on `main`. When it finishes, download the `FTbot-mac-arm64`
   artifact, open the DMG and drag FTbot to Applications. The app is not notarized: the first time, right-click it
   and choose **Open**.
2. If you set up the relay with `cli-own-relay.ts` in step 2, quit FTbot and open it again, so it reads it.
3. Open **Settings → Phone & devices**. If no phone is paired yet, choose **How your phone reaches this computer**
   to open the list. Turn on **Anywhere, through FTbot**. The app still uses the name FTbot in this label.
4. In the same list, open **Relay**. In **Relay address**, enter your domain, such as `relay.example.com`, and choose
   **Check**. Each of the four checks then shows its own result:
   - **Reachable**: this Mac opened a TLS connection on port 443, and how long the handshake took. This is not the
     time a message takes from the phone to the Mac.
   - **Relay health**: the address answered `/healthz` as a relay, with its node name.
   - **Accepts this computer**: the relay accepted a token signed with this Mac's key. The check uses a throwaway
     host id, so it never replaces the Mac's own relay connection.
   - **Phone session**: *Not verified* until the address is saved and a phone connects through it.

   **Save** is available only once the first three pass. A failed check saves nothing and leaves the working
   settings as they were. After saving, **Test connection** checks the saved address again; **Accepts this
   computer** and **Phone session** then come from the Mac's live relay connection, and a phone on Wi-Fi or
   Tailscale shows as *not through the relay*.

   **Turn off relay** stops using it at once: a phone connected through the relay is disconnected and can't come back
   through it, also after FTbot is opened again. Phones still reach the Mac on the same Wi-Fi or over Tailscale, they
   stay paired, and no other relay is used. FTbot keeps the addresses it used before the last change, all of them in
   their order, and **Use … again** puts them back in the field, to check and save. The
   address is in the pairing QR code, so after changing it, pair each phone again to reach the Mac away from Wi-Fi.
5. Choose **Pair a phone**. Under the QR code, the relay row (labelled **FTbot Relay**) should say
   **from anywhere**. If it says *not available right now*, see the table below.

## 5. Pair the iPhone

Build and install the iPhone app from `phone/apps/mobile` as [its README](../phone/README.md) says (Xcode, then
**Run** on your iPhone). Open it and scan the QR code from step 4. Phones paired before you set up the relay need to be
paired again once.

To check, turn off Wi-Fi on the iPhone and open the app: the bots should load, and the account screen should show the
paired Mac.

## Keep it running

All of these run on the server, in `/opt/ftbot-relay`.

**Status.** `repo/relay/deploy/relay.sh status` names the image and settings revision that run, the ones before them,
the containers and the relay's own `/healthz`.

**Upgrade.** Build the new commit, then deploy it. The relay that runs keeps running until the new one has answered:

```sh
git -C repo fetch && git -C repo checkout --detach <new commit>
repo/relay/deploy/relay.sh build
repo/relay/deploy/relay.sh deploy ftbot-relay:sha-<new commit>
```

**Change settings** (a new Mac key, a metrics token). Edit a copy, never the live file, and deploy the running image
with it. A copy the relay refuses changes nothing:

```sh
install -m 600 live/relay.env /root/relay.env.next && nano /root/relay.env.next
repo/relay/deploy/relay.sh deploy "$(sed -n 's/^RELAY_IMAGE=//p' live/.env)" --config /root/relay.env.next
```

**If an upgrade fails.** A candidate that does not start, or does not answer `/healthz` on the side, is refused before
anything changes. One that answers there but does not stay healthy for 20 seconds after the switch is undone: the image
and the settings before it are put back. Either way `relay.sh` ends with an error, the history in `state/history` says
what happened, and the settings that worked stay in `state/configs/`.

**When a switch fails.** `deploy` and `rollback` undo a switch by themselves, whether Compose could not start it or the
relay did not stay healthy. The last line and the exit status say how it ended:

| Exit | What it says | What runs now |
| --- | --- | --- |
| 1 | `refused …; ftbot-relay:sha-… is running again and healthy` | the image and settings from before, checked again after they were put back |
| 1 | `refused …; the relay started before relay.sh, in …, is running again and healthy` | that earlier relay, started again from its own folder |
| 1 | `refused …; no relay is running` | nothing: it was the first deployment, and no relay ran before it. `live/` is as it was, so fix the cause and deploy again |
| 1 | `nothing was changed` | the relay from before, never touched |
| 3 | `RECOVERY FAILED` | no healthy relay. Read the lines above it, fix the cause, then deploy the image it names |

`relay.sh status` compares the running image, the live settings and the `current` link with the record, and exits 1 when
one does not match, the relay does not answer, or the bundled Caddy is not running.

**Roll back** to the image and settings that ran before the last switch:

```sh
repo/relay/deploy/relay.sh rollback
```

It keeps the image it replaces as the new "previous", so running it twice switches back again. Docker keeps both images:
remove an old one only after a newer one has run well (`docker image rm ftbot-relay:sha-<commit>`).

**Restart.** `repo/relay/deploy/relay.sh restart`. Docker also starts the relay again after a reboot or a crash. A restart
interrupts phones for a few seconds: the relay tells each Mac it is restarting and each phone to retry in a second,
then both come back by themselves. To check, during a restart run `journalctl -t omb-relay -f` (a `drain`, then a
`start` and hosts joining again) and keep the FTbot app open on the phone: it reconnects without a new pairing.

**Metrics.** Off unless `relay.env` sets `RELAY_METRICS_TOKEN` (at least 32 characters, e.g. `openssl rand -hex 24`).
They are only on the host, never through the proxy:

```sh
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8080/metrics
```

`relay_hosts_connected`, `relay_sessions_spliced`, `relay_sessions_total`, `relay_bytes_total`,
`relay_backpressure_pauses_total`, `relay_throttled_sessions_total`, `relay_host_budget_exceeded_total`,
`relay_pong_timeouts_total` (heartbeat timeouts), `relay_closes_total{code=…}` (disconnects by close code),
`relay_token_rejected_total` and `relay_refused_total` are the ones to watch.

**Limits** (the defaults; change them only once measurements call for it): each Mac may carry 50 GB a day through the
relay, counted per UTC day; a session that averages more than 50 Mbit/s over 30 minutes is held to 20 Mbit/s from then
on. Chats and approvals use a tiny part of that; the bots' browser view uses the most.

**The Mac must be on and awake** for the phone to reach it. In **Settings → Phone & devices**, **Keep this computer
awake** stops the Mac sleeping while FTbot runs.

**When to pair the phone again:** after the relay's hostname changes (the hostname is in the pairing QR code), after
FTbot moves to another Mac or gets a new relay key, and for a phone paired before the relay was set up. An upgrade, a
restart, a rollback or a new metrics token needs none.

### Coming from the Node relay

Until January 2027 the relay was a Node.js program. The one built now is a single Go program that takes the same
settings, speaks the same protocol and answers on the same port, so moving to it is the ordinary upgrade above: phones
stay paired and reconnect by themselves within a few seconds. `relay.sh rollback` goes back to the Node image, which
Docker keeps, with its own health check. A server that runs more than one relay is upgraded one whole relay at a time:
a Mac and its phone must meet on the same one.

`relay_event_loop_lag_p99_seconds` and `relay_event_loop_lag_max_seconds` keep their names and now say how late a timer
ran in the Go program. `process_heap_used_bytes` is the Go heap.

### Without Docker

The same program runs under systemd, behind a reverse proxy the host already has (step 3, B). There is no installer yet,
and `relay.sh` does not manage it: you check, switch and roll back by hand.

1. On GitHub, open the newest **CI** run on `main` that ran the relay's checks and download `ftbot-relay-linux-x64` or
   `ftbot-relay-linux-arm64`. GitHub keeps it for 14 days. Copy its files to the server and, in that folder, check them:
   `sha256sum -c SHA256SUMS`.
2. Install the program, the unit and the settings (the same `relay.env` as in step 3):

   ```sh
   install -m 755 ftbot-relay /usr/local/bin/ftbot-relay
   install -m 644 ftbot-relay.service /etc/systemd/system/ftbot-relay.service
   install -D -m 600 relay.env /etc/ftbot-relay/relay.env
   systemctl daemon-reload && systemctl enable --now ftbot-relay
   curl http://127.0.0.1:8080/healthz
   ```

To upgrade, keep the old program (`cp /usr/local/bin/ftbot-relay /usr/local/bin/ftbot-relay.previous`), install the new
one and run `systemctl restart ftbot-relay`. To go back, install the previous one the same way. Logs:
`journalctl -u ftbot-relay -f`.

### Coming from the earlier layout

A relay started with `docker compose up -d` in `relay/deploy/` of a clone keeps running as it is. To move it under
`relay.sh`, set it up as in step 3 with the same `RELAY_DOMAIN` and your existing `relay.env`, then deploy: the Compose
project is still `omb-relay`, so the new containers replace the old ones and Caddy keeps its certificate. If that first
deployment fails, `relay.sh` starts the earlier relay again from its own folder, so keep the clone and its `.env` and
`relay.env` until the new one runs.

## If something is wrong

| What you see | What to do |
| --- | --- |
| `curl https://relay.example.com/healthz` fails | Check `dig +short relay.example.com` shows the server, port 443 (and 80 for the bundled Caddy) is open in the provider's firewall and in `ufw status`, `relay.sh status` shows the relay healthy, and `journalctl -t omb-relay-caddy` for a certificate error. |
| The QR code's relay row says *not available right now* | Check that the `RELAY_TOKEN_KEYS` line in `live/relay.env` is exactly the one `node server/cli-own-relay.ts status` prints on this Mac; if not, deploy the corrected settings (Keep it running, Change settings). Quit and reopen FTbot. Check **Anywhere, through FTbot** is on. |
| **Test connection** says *This address doesn't resolve.* | The domain has no DNS record yet, or it has a typo. Check `dig +short relay.example.com`, and the domain in `node server/cli-own-relay.ts status`. If your Mac uses a proxy that answers every name with its own address (a "fake IP" mode), you see *The connection was refused* instead. |
| **Test connection** says *The connection was refused, or the network can't reach it.* or *No answer in 6 seconds.* | Check that port 443 is open in the provider's firewall and in `ufw status`, and that `relay.sh status` shows the relay (and the bundled Caddy) running. |
| **Test connection** says *The secure connection failed.* | Caddy has no certificate for the domain yet. Check `journalctl -t omb-relay-caddy` for a certificate error. |
| The QR code has no relay row, or Settings asks you to sign in for Anywhere | The desktop app is older than the relay of your own: install a new build (step 4). |
| The phone connects at home but not away | The phone was paired before the relay was set up: pair it again (step 5). |
| You moved FTbot to a new Mac | Run step 2 there, deploy its new `RELAY_TOKEN_KEYS` line (Keep it running, Change settings), and pair the phone again. |
| You want to know the relay's limits | See Keep it running, Limits (`relay/go/config.go`). |
| `relay.sh deploy` says the candidate did not answer | Nothing was changed. `relay.sh` printed the candidate's last log lines: usually a malformed `RELAY_TOKEN_KEYS` or a `RELAY_METRICS_TOKEN` shorter than 32 characters. |
