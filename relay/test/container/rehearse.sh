#!/usr/bin/env bash
# The relay as a host runs it, on a CI runner: relay/deploy/relay.sh builds this commit from a clean relay/ export and
# deploys it behind the bundled Caddy, with a throwaway CA's certificate for relay.test; then the protocol checks
# (test/container.test.ts), with OMB_RELAY_SERVER_E2E=1 the FTbot server and the reference phone
# (server/own-relay.e2e.test.ts), and a rehearsal of a failed image, failed settings, a relay that fails after the
# switch and a rollback. Needs Docker with Compose v2, sudo for /etc/hosts, and ports 80, 443, 8080 and 18080 free.
set -euo pipefail

REPO_DIR=$(git rev-parse --show-toplevel)
COMMIT=$(git -C "$REPO_DIR" rev-parse HEAD)
WORK=$(mktemp -d "${RUNNER_TEMP:-/tmp}/relay-rehearsal.XXXXXX")
export FTBOT_RELAY_ROOT=$WORK/opt
LIVE=$FTBOT_RELAY_ROOT/live
RELAY_SH=$REPO_DIR/relay/deploy/relay.sh
SUMMARY=${GITHUB_STEP_SUMMARY:-/dev/null}
GOOD=ftbot-relay:sha-$COMMIT

step() { printf '\n== %s\n' "$*"; }
pass() { printf 'PASS %s\n' "$*"; printf '| %s | pass |\n' "$*" >> "$SUMMARY"; }
fail() { printf 'FAIL %s\n' "$*" >&2; printf '| %s | **fail** |\n' "$*" >> "$SUMMARY"; exit 1; }
field() { sed -n "s/^$2=//p" "$FTBOT_RELAY_ROOT/state/$1"; }
revision() { sha256sum "$1" | cut -c1-12; }
answers() { grep -q '"ok":true' <<< "$(curl -fsS --max-time 3 http://127.0.0.1:8080/healthz)"; }
check_that() { # description, then a command that must succeed
  local what=$1; shift
  if "$@"; then pass "$what"; else fail "$what"; fi
}
b64u_public() { openssl pkey -in "$1" -pubout -outform DER | tail -c 32 | base64 -w0 | tr '+/' '-_' | tr -d '='; }

cleanup() {
  [[ -e $FTBOT_RELAY_ROOT/current ]] && docker compose -p omb-relay --project-directory "$FTBOT_RELAY_ROOT/current" \
    -f "$FTBOT_RELAY_ROOT/current/compose.yaml" -f "$LIVE/compose.override.yaml" --env-file "$LIVE/.env" down -v >/dev/null 2>&1 || true
}
trap cleanup EXIT

printf '| Relay rehearsal on %s | |\n| --- | --- |\n' "$(uname -m)" >> "$SUMMARY"

step "A clone to build from, a throwaway CA for relay.test, and the host's settings"
mkdir -p "$FTBOT_RELAY_ROOT" "$LIVE" "$WORK/tls" "$WORK/keys"
git clone --quiet --no-local "$REPO_DIR" "$FTBOT_RELAY_ROOT/repo"
git -C "$FTBOT_RELAY_ROOT/repo" checkout --quiet --detach "$COMMIT"
grep -q '^127.0.0.1 relay.test$' /etc/hosts || echo '127.0.0.1 relay.test' | sudo tee -a /etc/hosts >/dev/null
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 -subj '/CN=FTbot relay rehearsal CA' \
  -keyout "$WORK/tls/ca.key" -out "$WORK/tls/ca.crt" 2>/dev/null
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj '/CN=relay.test' \
  -keyout "$WORK/tls/relay.key" -out "$WORK/tls/relay.csr" 2>/dev/null
openssl x509 -req -in "$WORK/tls/relay.csr" -CA "$WORK/tls/ca.crt" -CAkey "$WORK/tls/ca.key" -CAcreateserial -days 2 \
  -extfile <(printf 'subjectAltName=DNS:relay.test\nextendedKeyUsage=serverAuth\n') -out "$WORK/tls/relay.crt" 2>/dev/null
chmod 644 "$WORK/tls/relay.key"
# Caddy as shipped, given the test certificate instead of asking a CA on the internet for one.
# shellcheck disable=SC2016
sed 's/^{\$RELAY_DOMAIN} {$/{$RELAY_DOMAIN} {\n\ttls \/tls\/relay.crt \/tls\/relay.key/' "$REPO_DIR/relay/deploy/Caddyfile" > "$WORK/Caddyfile"
grep -q 'tls /tls/relay.crt' "$WORK/Caddyfile" || fail "the shipped Caddyfile no longer has the site block the rehearsal adds TLS to"
cat > "$LIVE/compose.override.yaml" <<EOF
services:
  caddy:
    volumes:
      - $WORK/Caddyfile:/etc/caddy/Caddyfile:ro
      - $WORK/tls:/tls:ro
EOF

# The "Mac": the protocol checks' own key, and with the server check the FTbot data folder that
# `cli-own-relay.ts use relay.test` sets up, whose public key line goes in relay.env as a person copies it.
openssl genpkey -algorithm ed25519 -out "$WORK/keys/k9.pem"
keys="\"k9\":\"$(b64u_public "$WORK/keys/k9.pem")\""
if [[ ${OMB_RELAY_SERVER_E2E:-} == 1 ]]; then
  line=$(cd "$REPO_DIR" && OMB_DATA_DIR="$WORK/mac" node server/cli-own-relay.ts use relay.test | grep -o "RELAY_TOKEN_KEYS='.*'")
  # shellcheck disable=SC2016
  mac=$(printf '%s' "${line#RELAY_TOKEN_KEYS=}" | tr -d "'" | node -e 'const k = JSON.parse(require("fs").readFileSync(0, "utf8")); process.stdout.write(Object.entries(k).map(([id, v]) => `"${id}":"${v}"`).join(","))')
  keys="$mac,$keys"
fi
METRICS_TOKEN=$(openssl rand -hex 24)
printf 'RELAY_NODE=relay1\nRELAY_TOKEN_KEYS='"'"'{%s}'"'"'\nRELAY_METRICS_TOKEN=%s\n' "$keys" "$METRICS_TOKEN" > "$LIVE/relay.env"
printf 'RELAY_IMAGE=%s\nRELAY_DOMAIN=relay.test\nRELAY_ENV_FILE=%s\nRELAY_PROXY=bundled\n' "$GOOD" "$LIVE/relay.env" > "$LIVE/.env"
chmod 600 "$LIVE/relay.env" "$LIVE/.env"
FIRST_CONFIG=$(revision "$LIVE/relay.env")

step "Build $GOOD from relay/ at $COMMIT"
"$RELAY_SH" build "$COMMIT"
[[ $(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$GOOD") == "$COMMIT" ]] || fail "the image names its commit"
docker run --rm --entrypoint /nodejs/bin/node "$GOOD" -e 'const fs = require("fs"); for (const f of ["deploy", "test", "load", ".env", "relay.env"]) if (fs.existsSync(`/app/${f}`)) { console.error(f); process.exit(1); }' \
  || fail "the image holds only the relay's code"
docker run --rm --entrypoint /nodejs/bin/node "$GOOD" -e 'const fs = require("fs"); fs.readFileSync("/app/src/main.ts"); try { fs.writeFileSync("/app/src/main.ts", ""); process.exit(1); } catch {}' \
  || fail "the relay's user reads its code and cannot change it"
pass "built $GOOD ($(sed -n 's/.*"imageId":"\([^"]*\)".*"platform":"\([^"]*\)".*/\1, \2/p' "$FTBOT_RELAY_ROOT/releases/$COMMIT/release.json"))"
live_private() { [[ $(stat -c %a "$LIVE/relay.env") == 600 && $(stat -c %a "$LIVE/.env") == 600 ]]; }
check_that "live settings are 0600, outside the release directories" live_private

step "First deploy, behind Caddy"
"$RELAY_SH" deploy "$GOOD"
[[ $(field current IMAGE) == "$GOOD" ]] || fail "state names the deployed image"
check_that "deployed and healthy: $GOOD, settings $FIRST_CONFIG" answers
through_caddy() { grep -q '"node":"relay1"' <<< "$(curl -fsS --cacert "$WORK/tls/ca.crt" https://relay.test/healthz)"; }
check_that "https://relay.test/healthz through Caddy with the test CA" through_caddy
redirects() { [[ $(curl -s -o /dev/null -w '%{http_code}' http://relay.test/healthz) =~ ^30[178]$ ]]; }
check_that "port 80 redirects to HTTPS" redirects

step "The relay protocol through Caddy (test/container.test.ts)"
(cd "$REPO_DIR/relay" && RELAY_CONTAINER_URL=wss://relay.test RELAY_CONTAINER_KID=k9 RELAY_CONTAINER_KEY="$WORK/keys/k9.pem" \
  RELAY_CONTAINER_METRICS_TOKEN="$METRICS_TOKEN" RELAY_CONTAINER_RESTART="$RELAY_SH restart" NODE_EXTRA_CA_CERTS="$WORK/tls/ca.crt" \
  node --disable-warning=ExperimentalWarning --test test/container.test.ts) || fail "protocol checks through Caddy"
pass "health, private metrics, omb-relay.v1 vectors, admission, binary both ways, wrong key 4401, revoked 4404, restart"

if [[ ${OMB_RELAY_SERVER_E2E:-} == 1 ]]; then
  step "The FTbot server and the reference phone through the container (server/own-relay.e2e.test.ts)"
  (cd "$REPO_DIR" && OMB_OWN_RELAY_E2E_URL=wss://relay.test OMB_OWN_RELAY_E2E_DATA_DIR="$WORK/mac" \
    OMB_OWN_RELAY_E2E_RESTART="$RELAY_SH restart" NODE_EXTRA_CA_CERTS="$WORK/tls/ca.crt" \
    pnpm exec vitest run server/own-relay.e2e.test.ts) || fail "the FTbot server through the container"
  pass "FTbot server registered with its own key; reference phone paired, reconnected and chatted; server reconnected after a relay restart"
fi

step "A candidate image that does not start is refused, and nothing changes"
BROKEN=ftbot-relay:sha-$(printf 'b%.0s' {1..40})
printf 'FROM %s\nCMD ["-e", "process.exit(3)"]\n' "$GOOD" | docker build -q -t "$BROKEN" - >/dev/null
cp -R "$FTBOT_RELAY_ROOT/releases/$COMMIT" "$FTBOT_RELAY_ROOT/releases/${BROKEN#ftbot-relay:sha-}"
if "$RELAY_SH" deploy "$BROKEN"; then fail "a candidate that exits at once was deployed"; fi
unchanged() { [[ $(field current IMAGE) == "$GOOD" && $(revision "$LIVE/relay.env") == "$FIRST_CONFIG" ]] && grep -q "^RELAY_IMAGE=$GOOD$" "$LIVE/.env" && answers; }
check_that "refused a candidate that exits: still $GOOD, settings $FIRST_CONFIG, healthy" unchanged

step "Candidate settings the relay refuses are refused, and the live settings stay"
printf 'RELAY_NODE=relay1\nRELAY_TOKEN_KEYS={"k1":"not-a-key"}\n' > "$WORK/bad.env" && chmod 600 "$WORK/bad.env"
if "$RELAY_SH" deploy "$GOOD" --config "$WORK/bad.env"; then fail "settings with a malformed key were deployed"; fi
check_that "refused malformed settings: live settings still $FIRST_CONFIG" unchanged

step "A candidate that passes the check but fails after the switch is undone, settings included"
LATE=ftbot-relay:sha-$(printf 'c%.0s' {1..40})
printf 'FROM %s\nCMD ["--disable-warning=ExperimentalWarning", "-e", "import(\\"/app/src/main.ts\\"); setTimeout(() => process.exit(1), 25000);"]\n' "$GOOD" \
  | docker build -q -t "$LATE" - >/dev/null
cp -R "$FTBOT_RELAY_ROOT/releases/$COMMIT" "$FTBOT_RELAY_ROOT/releases/${LATE#ftbot-relay:sha-}"
sed 's/^RELAY_METRICS_TOKEN=.*/RELAY_METRICS_TOKEN='"$(openssl rand -hex 24)"'/' "$LIVE/relay.env" > "$WORK/late.env" && chmod 600 "$WORK/late.env"
if RELAY_STEADY_S=40 "$RELAY_SH" deploy "$LATE" --config "$WORK/late.env"; then fail "a relay that stops after 25 s was kept"; fi
check_that "undid a switch that failed after the check: back on $GOOD with settings $FIRST_CONFIG" unchanged

step "An upgrade with new settings, then a rollback to the image and settings before it"
NEXT=ftbot-relay:sha-$(printf 'd%.0s' {1..40})
docker tag "$GOOD" "$NEXT"
cp -R "$FTBOT_RELAY_ROOT/releases/$COMMIT" "$FTBOT_RELAY_ROOT/releases/${NEXT#ftbot-relay:sha-}"
sed 's/^RELAY_METRICS_TOKEN=.*/RELAY_METRICS_TOKEN='"$(openssl rand -hex 24)"'/' "$LIVE/relay.env" > "$WORK/next.env" && chmod 600 "$WORK/next.env"
NEXT_CONFIG=$(revision "$WORK/next.env")
"$RELAY_SH" deploy "$NEXT" --config "$WORK/next.env"
upgraded() { [[ $(field current IMAGE) == "$NEXT" && $(field previous IMAGE) == "$GOOD" && $(revision "$LIVE/relay.env") == "$NEXT_CONFIG" ]] && answers; }
check_that "upgraded to $NEXT with settings $NEXT_CONFIG; previous is $GOOD" upgraded
"$RELAY_SH" rollback
rolled_back() { [[ $(field current IMAGE) == "$GOOD" && $(field previous IMAGE) == "$NEXT" && $(revision "$LIVE/relay.env") == "$FIRST_CONFIG" ]] && answers; }
check_that "rolled back to $GOOD with its settings $FIRST_CONFIG" rolled_back
"$RELAY_SH" status
no_values() { [[ $(stat -c %a "$LIVE/relay.env") == 600 ]] && ! grep -rq "$METRICS_TOKEN" "$FTBOT_RELAY_ROOT/state/history"; }
check_that "settings stay 0600, and the history names revisions, never values" no_values
