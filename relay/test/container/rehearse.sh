#!/usr/bin/env bash
# The relay as a host runs it, on a CI runner: relay/deploy/relay.sh builds this commit from a clean relay/ export and
# deploys it behind the bundled Caddy, with a throwaway CA's certificate for relay.test; then the protocol checks
# (test/container.test.ts), with OMB_RELAY_SERVER_E2E=1 the FTbot server and the reference phone
# (server/own-relay.e2e.test.ts), and a rehearsal of what goes wrong: a failed image, failed settings, a relay that
# fails after the switch, `compose up` failing in a first deployment, an upgrade and a rollback, and a recovery that
# fails too; between them an upgrade and a rollback that work. Then a host moves from the last Node relay to this one and
# back, and the program runs under systemd without Docker. Needs Docker with Compose v2, sudo, and ports 80, 443, 8080, 18080 and 18081 free.
set -euo pipefail

REPO_DIR=$(git rev-parse --show-toplevel)
COMMIT=$(git -C "$REPO_DIR" rev-parse HEAD)
WORK=$(mktemp -d "${RUNNER_TEMP:-/tmp}/relay-rehearsal.XXXXXX")
export FTBOT_RELAY_ROOT=$WORK/opt
LIVE=$FTBOT_RELAY_ROOT/live
RELAY_SH=$REPO_DIR/relay/deploy/relay.sh
SUMMARY=${GITHUB_STEP_SUMMARY:-/dev/null}
GOOD=ftbot-relay:sha-$COMMIT
# The last commit whose relay/Dockerfile builds the Node relay.
NODE_COMMIT=4230a33fe516bcf237b43bbf50ce22d0fd954d0a

# The script uses the names a real deployment has, and removes them at the end. A host that has any of them already runs a
# relay, or kept something of one, so nothing is touched there.
in_use() {
  local path containers volumes
  for path in /opt/ftbot-relay /etc/ftbot-relay /etc/systemd/system/ftbot-relay.service /usr/local/bin/ftbot-relay; do
    [[ ! -e $path && ! -L $path ]] || echo "$path"
  done
  containers=$(docker ps -aq --filter label=com.docker.compose.project=omb-relay) || return 1
  volumes=$(docker volume ls -q --filter label=com.docker.compose.project=omb-relay) || return 1
  [[ -z $containers ]] || echo "container ${containers//$'\n'/, }"
  [[ -z $volumes ]] || echo "volume ${volumes//$'\n'/, }"
}
FOUND=$(in_use) || { echo "rehearse.sh: Docker did not say what runs here, so nothing was started" >&2; exit 1; }
[[ -z $FOUND ]] || { printf 'rehearse.sh: this host already has a relay, so nothing was started or removed:\n%s\n' "$FOUND" >&2; exit 1; }

step() { printf '\n== %s\n' "$*"; }
pass() { printf 'PASS %s\n' "$*"; printf '| %s | pass |\n' "$*" >> "$SUMMARY"; }
fail() {
  local container
  printf 'FAIL %s\n' "$*" >&2; printf '| %s | **fail** |\n' "$*" >> "$SUMMARY"
  for container in $(docker ps -aq --filter label=com.docker.compose.project=omb-relay); do
    docker ps -a --filter "id=$container" --format '--- {{.Names}} {{.Image}}: {{.Status}}' >&2
    docker logs --tail 20 "$container" >&2 || true
  done
  echo '--- who holds the ports' >&2
  sudo ss -tanp '( sport = :80 or sport = :443 or sport = :8080 or sport = :18080 )' >&2 || true
  exit 1
}
field() { sed -n "s/^$2=//p" "$FTBOT_RELAY_ROOT/state/$1"; }
revision() { sha256sum "$1" | cut -c1-12; }
answers() { grep -q '"ok":true' <<< "$(curl -fsS --max-time 3 http://127.0.0.1:8080/healthz)"; }
check_that() { # description, then a command that must succeed
  local what=$1; shift
  if "$@"; then pass "$what"; else fail "$what"; fi
}
# What runs, the live settings, the link, the records and `status` all say IMAGE with settings CONFIG, nothing is left
# of a refused switch, and the relay answers on this host with those settings' metrics token.
agrees() { # image, settings revision
  local container id token
  container=$(docker ps -q --filter label=com.docker.compose.project=omb-relay --filter label=com.docker.compose.service=relay)
  id=$(docker image inspect -f '{{.Id}}' "$1")
  token=$(sed -n 's/^RELAY_METRICS_TOKEN=//p' "$LIVE/relay.env")
  [[ $(docker inspect -f '{{.Image}}' "$container") == "$id" ]] || { echo "running image: $(docker inspect -f '{{.Image}}' "$container"), not $id"; return 1; }
  [[ $(field current IMAGE) == "$1" && $(field current IMAGE_ID) == "$id" && $(field current CONFIG) == "$2" ]] || { cat "$FTBOT_RELAY_ROOT/state/current"; return 1; }
  [[ $(revision "$LIVE/relay.env") == "$2" ]] || { echo "live/relay.env is $(revision "$LIVE/relay.env")"; return 1; }
  grep -qx "RELAY_IMAGE=$1" "$LIVE/.env" || { grep RELAY_IMAGE "$LIVE/.env"; return 1; }
  [[ $(readlink "$FTBOT_RELAY_ROOT/current") == "$FTBOT_RELAY_ROOT/releases/${1#ftbot-relay:sha-}" ]] || { readlink "$FTBOT_RELAY_ROOT/current"; return 1; }
  [[ ! -e $FTBOT_RELAY_ROOT/state/candidate ]] || { echo "state/candidate is still there"; return 1; }
  curl -fsS --max-time 3 -H "Authorization: Bearer $token" http://127.0.0.1:8080/metrics >/dev/null || { echo "the running relay has other settings"; return 1; }
  "$RELAY_SH" status > "$WORK/status" || { cat "$WORK/status"; return 1; }
  grep -q "^current: $1 " "$WORK/status" && grep -q "^running: $1 " "$WORK/status"
}
# relay.sh with these arguments must exit with this status, and say this.
refuses() { # exit status, words, then relay.sh arguments
  local want=$1 words=$2 got=0; shift 2
  "$RELAY_SH" "$@" > "$WORK/refused" 2>&1 || got=$?
  sed 's/^/  /' "$WORK/refused"
  [[ $got == "$want" ]] || { echo "exit $got, not $want"; return 1; }
  grep -q "$words" "$WORK/refused"
}
# `compose up` of this release fails with a real error after Compose has replaced the relay: its Caddy asks for a device
# the host does not have. relay.sh's own check starts only the relay, so it passes.
break_release() { sed -i.whole 's|^  caddy:$|  caddy:\n    devices: ["/dev/ftbot-rehearsal-none:/dev/none"]|' "$FTBOT_RELAY_ROOT/releases/${1#ftbot-relay:sha-}/compose.yaml"; }
mend_release() { mv "$FTBOT_RELAY_ROOT/releases/${1#ftbot-relay:sha-}/compose.yaml.whole" "$FTBOT_RELAY_ROOT/releases/${1#ftbot-relay:sha-}/compose.yaml"; }
b64u_public() { openssl pkey -in "$1" -pubout -outform DER | tail -c 32 | base64 -w0 | tr '+/' '-_' | tr -d '='; }

UNIT_INSTALLED=
cleanup() {
  if [[ -n $UNIT_INSTALLED ]]; then
    sudo systemctl stop ftbot-relay 2>/dev/null || true
    sudo rm -f /etc/systemd/system/ftbot-relay.service /etc/ftbot-relay/relay.env /usr/local/bin/ftbot-relay
    sudo rmdir /etc/ftbot-relay 2>/dev/null || true
    sudo systemctl daemon-reload || true
  fi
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
# Caddy as shipped, given the test certificate instead of asking a CA on the internet for one, and only relay.test's
# address: GitHub's Ubuntu 24.04 runners can have an outbound-proxy of their own on 127.0.0.2:443.
# shellcheck disable=SC2016
sed 's/^{\$RELAY_DOMAIN} {$/{$RELAY_DOMAIN} {\n\tbind 127.0.0.1\n\ttls \/tls\/relay.crt \/tls\/relay.key/' "$REPO_DIR/relay/deploy/Caddyfile" > "$WORK/Caddyfile"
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
HOLDS=$(docker create "$GOOD")
docker export "$HOLDS" | tar -tv > "$WORK/image"
docker cp "$HOLDS:/ftbot-relay" "$WORK/ftbot-relay"
docker rm "$HOLDS" >/dev/null
# Docker adds its own mount points to every container's root.
[[ $(grep -vE ' (\.dockerenv|(dev|etc|proc|sys)(/.*)?( -> .*)?)$' "$WORK/image" | awk '{print $1, $2, $NF}') == "-rwxr-xr-x 0/0 ftbot-relay" ]] \
  || { cat "$WORK/image"; fail "the image holds only the relay, which its user cannot change"; }
pass "built $GOOD ($(sed -n 's/.*"imageId":"\([^"]*\)".*"platform":"\([^"]*\)".*/\1, \2/p' "$FTBOT_RELAY_ROOT/releases/$COMMIT/release.json"))"
live_private() { [[ $(stat -c %a "$LIVE/relay.env") == 600 && $(stat -c %a "$LIVE/.env") == 600 ]]; }
check_that "live settings are 0600, outside the release directories" live_private

step "A first deployment that Compose cannot start leaves nothing active, and a retry works"
break_release "$GOOD"
sum_live() { cat "$LIVE/.env" "$LIVE/relay.env" | sha256sum; }
LIVE_BEFORE=$(sum_live)
check_that "refused a first deployment whose compose up failed" refuses 1 "no relay is running" deploy "$GOOD"
nothing_active() {
  local path
  for path in current state/current state/previous state/candidate; do [[ ! -e $FTBOT_RELAY_ROOT/$path && ! -L $FTBOT_RELAY_ROOT/$path ]] || { echo "$path is there"; return 1; }; done
  [[ $(sum_live) == "$LIVE_BEFORE" && -z $(docker ps -q --filter label=com.docker.compose.project=omb-relay) ]] && ! answers && "$RELAY_SH" status > "$WORK/status" && grep -qx "running: nothing" "$WORK/status"
}
check_that "nothing active is left: no release link, record or container, and the host's settings are as they were" nothing_active

step "A first deployment over a relay started by hand, as docs/own-relay.md once said, puts that relay back"
EARLIER=$WORK/earlier
mkdir "$EARLIER"
cp "$REPO_DIR/relay/deploy/compose.yaml" "$REPO_DIR/relay/deploy/Caddyfile" "$EARLIER/"
cp "$LIVE/relay.env" "$LIVE/compose.override.yaml" "$EARLIER/"
printf 'RELAY_IMAGE=%s\nRELAY_DOMAIN=relay.test\n' "$GOOD" > "$EARLIER/.env"
through_caddy() { grep -q '"node":"relay1"' <<< "$(curl -fsS --cacert "$WORK/tls/ca.crt" https://relay.test/healthz)"; }
(cd "$EARLIER" && docker compose up -d) > "$WORK/earlier.log" 2>&1 || { cat "$WORK/earlier.log"; fail "docker compose up, by hand"; }
for _ in $(seq 30); do through_caddy 2>/dev/null && break; sleep 1; done
earlier_runs() {
  local container
  container=$(docker ps -q --filter status=running --filter label=com.docker.compose.project=omb-relay --filter label=com.docker.compose.service=relay)
  [[ $(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$container") == "$EARLIER" ]] && through_caddy \
    && [[ ! -L $FTBOT_RELAY_ROOT/current && ! -e $FTBOT_RELAY_ROOT/state/current && $(sum_live) == "$LIVE_BEFORE" ]]
}
check_that "a relay started by hand serves through Caddy" earlier_runs
check_that "refused a first deployment over it whose compose up failed" refuses 1 "started before relay.sh.*is running again and healthy" deploy "$GOOD"
check_that "the relay started by hand is back, serving through Caddy, and nothing else is active" earlier_runs
mend_release "$GOOD"

step "First deploy, behind Caddy"
"$RELAY_SH" deploy "$GOOD"
[[ $(field current IMAGE) == "$GOOD" ]] || fail "state names the deployed image"
check_that "deployed and healthy, in place of the relay started by hand: $GOOD, settings $FIRST_CONFIG" answers
check_that "https://relay.test/healthz through Caddy with the test CA" through_caddy
check_that "image, settings, link, records and status agree on $GOOD" agrees "$GOOD" "$FIRST_CONFIG"
redirects() { [[ $(curl -s -o /dev/null -w '%{http_code}' http://relay.test/healthz) =~ ^30[178]$ ]]; }
check_that "port 80 redirects to HTTPS" redirects

step "The relay protocol through Caddy (test/container.test.ts)"
protocol_checks() { # the command that restarts the relay, relay.sh restart when there is none
  (cd "$REPO_DIR/relay" && RELAY_CONTAINER_URL=wss://relay.test RELAY_CONTAINER_KID=k9 RELAY_CONTAINER_KEY="$WORK/keys/k9.pem" \
  RELAY_CONTAINER_METRICS_TOKEN="$METRICS_TOKEN" RELAY_CONTAINER_RESTART="${1:-$RELAY_SH restart}" NODE_EXTRA_CA_CERTS="$WORK/tls/ca.crt" \
  node --disable-warning=ExperimentalWarning --test test/container.test.ts)
}
protocol_checks || fail "protocol checks through Caddy"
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
printf 'FROM %s\nCMD ["no-such-command"]\n' "$GOOD" | docker build -q -t "$BROKEN" - >/dev/null
cp -R "$FTBOT_RELAY_ROOT/releases/$COMMIT" "$FTBOT_RELAY_ROOT/releases/${BROKEN#ftbot-relay:sha-}"
if "$RELAY_SH" deploy "$BROKEN"; then fail "a candidate that exits at once was deployed"; fi
unchanged() { agrees "$GOOD" "$FIRST_CONFIG" && through_caddy; }
check_that "refused a candidate that exits: still $GOOD, settings $FIRST_CONFIG, healthy" unchanged

step "Candidate settings the relay refuses are refused, and the live settings stay"
printf 'RELAY_NODE=relay1\nRELAY_TOKEN_KEYS={"k1":"not-a-key"}\n' > "$WORK/bad.env" && chmod 600 "$WORK/bad.env"
if "$RELAY_SH" deploy "$GOOD" --config "$WORK/bad.env"; then fail "settings with a malformed key were deployed"; fi
check_that "refused malformed settings: live settings still $FIRST_CONFIG" unchanged

step "A candidate that passes the check but fails after the switch is undone, settings included"
env_steady_40() { RELAY_STEADY_S=40 "$@"; }
LATE=ftbot-relay:sha-$(printf 'c%.0s' {1..40})
CADDY=$(sed -n 's/^    image: \(caddy:.*\)$/\1/p' "$REPO_DIR/relay/deploy/compose.yaml")
printf 'FROM %s\nCOPY --from=%s /ftbot-relay /ftbot-relay\nENTRYPOINT ["sh", "-c", "/ftbot-relay & sleep 25; exit 1"]\nCMD []\n' "$CADDY" "$GOOD" \
  | docker build -q -t "$LATE" - >/dev/null
cp -R "$FTBOT_RELAY_ROOT/releases/$COMMIT" "$FTBOT_RELAY_ROOT/releases/${LATE#ftbot-relay:sha-}"
sed 's/^RELAY_METRICS_TOKEN=.*/RELAY_METRICS_TOKEN='"$(openssl rand -hex 24)"'/' "$LIVE/relay.env" > "$WORK/late.env" && chmod 600 "$WORK/late.env"
check_that "refused a relay that stops 25 s after the switch" env_steady_40 refuses 1 "is running again and healthy" deploy "$LATE" --config "$WORK/late.env"
check_that "undid a switch that failed after the check: back on $GOOD with settings $FIRST_CONFIG" unchanged

step "An upgrade with new settings, then a rollback to the image and settings before it"
NEXT=ftbot-relay:sha-$(printf 'd%.0s' {1..40})
docker tag "$GOOD" "$NEXT"
cp -R "$FTBOT_RELAY_ROOT/releases/$COMMIT" "$FTBOT_RELAY_ROOT/releases/${NEXT#ftbot-relay:sha-}"
sed 's/^RELAY_METRICS_TOKEN=.*/RELAY_METRICS_TOKEN='"$(openssl rand -hex 24)"'/' "$LIVE/relay.env" > "$WORK/next.env" && chmod 600 "$WORK/next.env"
NEXT_CONFIG=$(revision "$WORK/next.env")
break_release "$NEXT"
check_that "refused an upgrade whose compose up failed after it replaced the relay" refuses 1 "is running again and healthy" deploy "$NEXT" --config "$WORK/next.env"
check_that "the relay before it is back, serving through Caddy: $GOOD, settings $FIRST_CONFIG" unchanged
mend_release "$NEXT"
"$RELAY_SH" deploy "$NEXT" --config "$WORK/next.env"
upgraded() { agrees "$NEXT" "$NEXT_CONFIG" && [[ $(field previous IMAGE) == "$GOOD" ]] && through_caddy; }
check_that "upgraded to $NEXT with settings $NEXT_CONFIG; previous is $GOOD" upgraded
break_release "$GOOD"
check_that "refused a rollback whose compose up failed" refuses 1 "is running again and healthy" rollback
check_that "still on $NEXT with settings $NEXT_CONFIG, with $GOOD to roll back to" upgraded
break_release "$NEXT"
check_that "a rollback that fails, and whose recovery fails, says so and exits 3" refuses 3 "RECOVERY FAILED" rollback
no_claim() { ! grep -q "and healthy" "$WORK/refused" && ! "$RELAY_SH" status; }
check_that "it never says a relay is healthy, and status exits 1" no_claim
mend_release "$NEXT"
"$RELAY_SH" deploy "$NEXT"
check_that "with the cause gone, deploying $NEXT again recovers, and $GOOD is still there to roll back to" upgraded
mend_release "$GOOD"
"$RELAY_SH" rollback
rolled_back() { agrees "$GOOD" "$FIRST_CONFIG" && [[ $(field previous IMAGE) == "$NEXT" ]] && through_caddy; }
check_that "rolled back to $GOOD with its settings $FIRST_CONFIG" rolled_back
protocol_checks || fail "protocol checks after the failures, the recovery and the rollback"
pass "phone and host sessions through Caddy still work after the failures, the recovery and the rollback"
step "A host that runs the last Node relay moves to this one and back, and its phones stay paired"
git -C "$FTBOT_RELAY_ROOT/repo" fetch --quiet --depth 1 https://github.com/jihan-socool/FTbot.git "$NODE_COMMIT"
NODE=ftbot-relay:sha-$NODE_COMMIT
"$RELAY_SH" build "$NODE_COMMIT"
"$RELAY_SH" deploy "$NODE"
running_node() { docker exec "$(docker ps -q --filter label=com.docker.compose.project=omb-relay --filter label=com.docker.compose.service=relay)" /nodejs/bin/node --version; }
on_node() { agrees "$NODE" "$FIRST_CONFIG" && through_caddy && running_node; }
on_go() { agrees "$GOOD" "$FIRST_CONFIG" && through_caddy && ! running_node 2>/dev/null; }
check_that "the last Node relay runs: $NODE" on_node
crosses() { # description, relay.sh arguments
  local what=$1 how="RELAY_STEADY_S=5 $RELAY_SH $2"
  if [[ ${OMB_RELAY_SERVER_E2E:-} == 1 ]]; then
    (cd "$REPO_DIR" && OMB_OWN_RELAY_E2E_URL=wss://relay.test OMB_OWN_RELAY_E2E_DATA_DIR="$WORK/mac" OMB_OWN_RELAY_E2E_RESTART="$how" \
      NODE_EXTRA_CA_CERTS="$WORK/tls/ca.crt" pnpm exec vitest run server/own-relay.e2e.test.ts -t "connects to the relay again by itself") || fail "$what: the FTbot server and a phone paired before it"
    pass "$what: the FTbot server came back by itself, and the phone paired before it reached it without pairing again"
  else
    protocol_checks "$how" || fail "$what: protocol checks across it"
    pass "$what: hosts heard restarting, phones 4503, and the host came back"
  fi
}
crosses "upgrade from Node to Go" "deploy $GOOD"
check_that "the Go relay runs in its place, with the Node relay to roll back to" on_go
protocol_checks || fail "protocol checks after the upgrade from Node"
crosses "rollback from Go to Node" rollback
check_that "the Node relay is back with its image, settings and health check" on_node
protocol_checks || fail "protocol checks after the rollback to Node"
"$RELAY_SH" deploy "$GOOD"
check_that "and forward again" on_go

"$RELAY_SH" status
no_values() { [[ $(stat -c %a "$LIVE/relay.env") == 600 ]] && ! grep -rq "$METRICS_TOKEN" "$FTBOT_RELAY_ROOT/state/history"; }
check_that "settings stay 0600, and the history names revisions, never values" no_values

step "The same program under systemd, without Docker"
UNIT_PORT=18081
UNIT_INSTALLED=1
sudo install -D -m 755 "$WORK/ftbot-relay" /usr/local/bin/ftbot-relay
sudo install -D -m 600 "$LIVE/relay.env" /etc/ftbot-relay/relay.env
echo "RELAY_PORT=$UNIT_PORT" | sudo tee -a /etc/ftbot-relay/relay.env >/dev/null
sudo install -m 644 "$REPO_DIR/relay/deploy/ftbot-relay.service" /etc/systemd/system/ftbot-relay.service
sudo systemd-analyze verify /etc/systemd/system/ftbot-relay.service || fail "systemd accepts the unit"
sudo systemctl daemon-reload
sudo systemctl start ftbot-relay
unit_answers() { for _ in $(seq 20); do grep -q '"ok":true' <<< "$(curl -fsS --max-time 1 "http://127.0.0.1:$UNIT_PORT/healthz" 2>/dev/null)" && return; sleep 0.5; done; sudo journalctl -u ftbot-relay --no-pager -n 20; return 1; }
unit_pid() { systemctl show -p MainPID --value ftbot-relay; }
check_that "the unit starts the relay with the same settings file" unit_answers
unprivileged() { [[ $(ps -o uid= -p "$(unit_pid)" | tr -d ' ') != 0 ]]; }
check_that "it does not run as root" unprivileged
FIRST_PID=$(unit_pid)
sudo kill -KILL "$FIRST_PID"
sleep 2
comes_back() { unit_answers && [[ $(unit_pid) != "$FIRST_PID" ]]; }
check_that "systemd starts it again after it is killed" comes_back
stops_in_time() { local from=$SECONDS; sudo systemctl stop ftbot-relay && ((SECONDS - from <= 6)) && [[ $(systemctl show -p Result --value ftbot-relay) == success ]]; }
check_that "it stops by itself within its 5 s" stops_in_time
