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

- **A small Linux server** with a public IP address: 1 CPU and 1 GB of memory is plenty. These steps use Ubuntu
  24.04. A server outside mainland China avoids the ICP filing that ports 80 and 443 need there.
- **A domain name** you can add a DNS record to, such as `relay.example.com`.
- **Ports 80 and 443 (TCP) open** to the internet on the server, in the provider's firewall or security group as well
  as on the server. Caddy uses 80 and 443 to get and renew the HTTPS certificate, and 443 carries the relay.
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

## 3. Start the relay on the server

Log in to the server (`ssh root@relay.example.com`, or your provider's user), then install Docker and open the
firewall:

```sh
curl -fsSL https://get.docker.com | sh
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
```

Get the relay and build it. Only the `relay/` folder is used:

```sh
git clone --depth 1 https://github.com/jihan-socool/FTbot.git
cd FTbot/relay
docker build -t ftbot-relay .
```

Give it your Mac's key, with the line from step 2, and start it:

```sh
cd deploy
cat > relay.env <<'EOF'
RELAY_NODE=relay1
RELAY_TOKEN_KEYS='{"k1":"…the value from step 2…"}'
EOF
RELAY_IMAGE=ftbot-relay RELAY_DOMAIN=relay.example.com docker compose up -d
```

Check it. The first answer can take a minute while Caddy gets the certificate:

```sh
docker compose ps                         # relay "healthy", caddy "running"
curl https://relay.example.com/healthz    # from any computer
```

Logs: `journalctl -t omb-relay -f` for the relay and `journalctl -t omb-relay-caddy -f` for Caddy.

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

- **Update the relay:** on the server, `cd FTbot && git pull && cd relay && docker build -t ftbot-relay .`, then
  `cd deploy && RELAY_IMAGE=ftbot-relay RELAY_DOMAIN=relay.example.com docker compose up -d`.
- **Restart it:** `docker compose restart` in `relay/deploy`. Docker starts it again after the server reboots.
- **The Mac must be on and awake** for the phone to reach it. In **Settings → Phone & devices**, **Keep this computer awake**
  stops the Mac sleeping while FTbot runs.

## If something is wrong

| What you see | What to do |
| --- | --- |
| `curl https://relay.example.com/healthz` fails | Check `dig +short relay.example.com` shows the server, ports 80 and 443 are open in the provider's firewall and in `ufw status`, and `journalctl -t omb-relay-caddy` for a certificate error. |
| The QR code's relay row says *not available right now* | Check that the `RELAY_TOKEN_KEYS` line in `relay.env` is exactly the one `node server/cli-own-relay.ts status` prints on this Mac, then `docker compose up -d` again. Quit and reopen FTbot. Check **Anywhere, through FTbot** is on. |
| **Test connection** says *This address doesn't resolve.* | The domain has no DNS record yet, or it has a typo. Check `dig +short relay.example.com`, and the domain in `node server/cli-own-relay.ts status`. If your Mac uses a proxy that answers every name with its own address (a "fake IP" mode), you see *The connection was refused* instead. |
| **Test connection** says *The connection was refused, or the network can't reach it.* or *No answer in 6 seconds.* | Check that ports 80 and 443 are open in the provider's firewall and in `ufw status`, and that `docker compose ps` in `relay/deploy` shows the relay and Caddy running. |
| **Test connection** says *The secure connection failed.* | Caddy has no certificate for the domain yet. Check `journalctl -t omb-relay-caddy` for a certificate error. |
| The QR code has no relay row, or Settings asks you to sign in for Anywhere | The desktop app is older than the relay of your own: install a new build (step 4). |
| The phone connects at home but not away | The phone was paired before the relay was set up: pair it again (step 5). |
| You moved FTbot to a new Mac | Run step 2 there, put its new `RELAY_TOKEN_KEYS` line in `relay.env`, run `docker compose up -d`, and pair the phone again. |
| You want to know the relay's limits | Each computer may carry up to 50 GB a day through the relay (`hostBytesPerDay` in `relay/src/config.ts`), far more than chats and approvals use. |
