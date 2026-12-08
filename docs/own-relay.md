# Phones through a relay of your own

Your iPhone and your Mac are rarely on the same Wi-Fi. A relay is a small server on the internet that both of them
dial out to, so the phone reaches the Mac from anywhere with no open port, VPN or account. Everything between the
phone and the Mac stays end-to-end encrypted: the relay passes sealed bytes it cannot read.

FTbot uses a relay you run yourself. Your Mac signs its own short-lived relay passes with a key that never leaves
it, and the relay is given only the public half of that key, so no account service is involved and nobody else's
computer can use your relay.

When the iPhone is on the Mac's network after all (home Wi-Fi, or Tailscale), the app moves to the direct route by
itself: it looks for one a few times after connecting through the relay, and each time you open the app. The relay
then carries nothing until you leave.

## What you need

- A small Linux server with Docker and a public IP address (1 CPU and 1 GB of memory is plenty).
- A domain name, with a DNS `A` record such as `relay.example.com` pointing at the server.
- Ports 80 and 443 open on the server. Caddy uses them to get and renew the HTTPS certificate.

## 1. Point your Mac at the relay

On the Mac, in Terminal:

```sh
npx ftbot relay use relay.example.com
```

It prints one line that starts with `RELAY_TOKEN_KEYS=`. Keep it for step 2. It is the public half of your Mac's key;
it is safe to copy to the server. The private half stays in `~/.ftbot/own-relay-key.json` on the Mac.

You can give up to 4 hostnames. Together they must fit in the pairing QR code, so FTbot refuses a list that is too
long.

`npx ftbot relay status` prints the line again. `npx ftbot relay off` stops using the relay; the key stays, so
turning it back on keeps your paired phones.

## 2. Start the relay on the server

Copy this repository's `relay/` folder to the server, then:

```sh
cd relay
docker build -t ftbot-relay .
cd deploy
cat > relay.env <<'EOF'
RELAY_NODE=relay1
RELAY_TOKEN_KEYS='{"k1":"…the value from step 1…"}'
EOF
RELAY_IMAGE=ftbot-relay RELAY_DOMAIN=relay.example.com docker compose up -d
```

Check it with `curl https://relay.example.com/healthz`.

## 3. Pair the phone

In FTbot on the Mac, open the phone settings, choose **Anywhere** and show the pairing code. The code now names your
relay, and the phone connects through it from any network. Phones paired before you set up the relay need to be
paired again once.

With the headless server instead of the app: `ftbot serve --relay`, then `ftbot pair --phone`.

## If something is wrong

- **The Mac never connects to the relay:** check that the `RELAY_TOKEN_KEYS` line on the server is exactly the one
  `ftbot relay status` prints on this Mac, and that `https://relay.example.com/healthz` answers.
- **You moved FTbot to a new Mac:** run `ftbot relay use` there, put its new `RELAY_TOKEN_KEYS` line in `relay.env`,
  restart the relay with `docker compose up -d`, and pair the phone again.
- **The relay limits:** each computer may carry up to 50 GB a day through the relay (`hostBytesPerDay` in
  `relay/src/config.ts`), far more than chats and approvals use.
