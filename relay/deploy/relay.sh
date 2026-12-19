#!/usr/bin/env bash
# Builds, checks, switches and rolls back the FTbot relay on one Linux host (docs/own-relay.md).
#
#   relay.sh build [COMMIT]                 image ftbot-relay:sha-COMMIT from relay/ at COMMIT, and its release directory
#   relay.sh deploy IMAGE [--config FILE]   check IMAGE with FILE (default: the live relay.env), then switch to both
#   relay.sh rollback                       switch back to the previous image and the settings it ran with
#   relay.sh status                         what runs, what ran before, and whether it answers
#   relay.sh restart                        restart the relay (Caddy keeps its connections and certificate)
#
# Under $FTBOT_RELAY_ROOT (default /opt/ftbot-relay):
#   repo/                 a clone of the FTbot repository, used only to build from
#   releases/<commit>/    compose.yaml, Caddyfile and release.json of each built commit; never edited
#   current               a link to the running release
#   live/                 .env, relay.env (both 0600) and an optional compose.override.yaml: the host's own settings
#   state/                current and previous (image, image ID, settings revision), the settings each ran with, history
# A failed check changes nothing. A switch whose relay does not stay healthy is undone, settings included.
set -euo pipefail
umask 077

ROOT=${FTBOT_RELAY_ROOT:-/opt/ftbot-relay}
REPO=$ROOT/repo
RELEASES=$ROOT/releases
LIVE=$ROOT/live
STATE=$ROOT/state
CHECK_PORT=${RELAY_CHECK_PORT:-18080}
# How long a switched relay must answer, with no restart, before the switch counts.
STEADY_S=${RELAY_STEADY_S:-20}
HEALTHY_WITHIN_S=${RELAY_HEALTHY_WITHIN_S:-90}

say() { printf '%s\n' "$*"; }
fail() { printf 'relay.sh: %s\n' "$*" >&2; exit 1; }

valid_image() { [[ $1 =~ ^ftbot-relay:sha-[0-9a-f]{40}$ ]]; }
commit_of() { printf '%s' "${1#ftbot-relay:sha-}"; }
revision() { sha256sum "$1" | cut -c1-12; }
live_value() { sed -n "s/^$1=//p" "$LIVE/.env" | tail -n 1; }

compose() { # release_dir, then compose arguments
  local release=$1; shift
  local files=(-f "$release/compose.yaml")
  [[ -f $LIVE/compose.override.yaml ]] && files+=(-f "$LIVE/compose.override.yaml")
  docker compose --project-directory "$release" "${files[@]}" --env-file "$LIVE/.env" "$@"
}

services() { [[ $(live_value RELAY_PROXY) == external ]] && echo relay || echo "relay caddy"; }

require_live() {
  [[ -f $LIVE/.env && -f $LIVE/relay.env ]] || fail "$LIVE/.env and $LIVE/relay.env are needed first (see relay/deploy/*.example)"
  local mode
  for file in "$LIVE/.env" "$LIVE/relay.env"; do
    mode=$(stat -c %a "$file")
    [[ $mode == 600 ]] || fail "$file must be mode 0600 (it is $mode): chmod 600 $file"
  done
  [[ $(live_value RELAY_ENV_FILE) == "$LIVE/relay.env" ]] || fail "$LIVE/.env must say RELAY_ENV_FILE=$LIVE/relay.env"
}

build() (
  local commit=${1:-HEAD}
  [[ -d $REPO/.git ]] || fail "no repository at $REPO: git clone https://github.com/jihan-socool/FTbot.git $REPO"
  commit=$(git -C "$REPO" rev-parse --verify "$commit^{commit}") || fail "no commit $1 in $REPO (git -C $REPO fetch first)"
  local image="ftbot-relay:sha-$commit" context
  context=$(mktemp -d)
  trap 'rm -rf "$context"' EXIT
  # Only what is committed under relay/ at that commit: no live settings, no untracked files. Readable by everyone,
  # since the image's files keep these modes and the relay runs as an unprivileged user that must read, never write, them.
  (umask 022 && git -C "$REPO" archive "$commit" relay | tar -x -C "$context")
  docker build --label "org.opencontainers.image.revision=$commit" --label org.opencontainers.image.title=ftbot-relay \
    -t "$image" "$context/relay"
  local release=$RELEASES/$commit
  if [[ ! -d $release ]]; then
    mkdir -p "$release.tmp"
    cp "$context/relay/deploy/compose.yaml" "$context/relay/deploy/Caddyfile" "$release.tmp/"
    mv "$release.tmp" "$release"
  fi
  local id platform
  id=$(docker image inspect -f '{{.Id}}' "$image")
  platform=$(docker image inspect -f '{{.Os}}/{{.Architecture}}' "$image")
  printf '{"commit":"%s","image":"%s","imageId":"%s","platform":"%s","builtAt":"%s"}\n' \
    "$commit" "$image" "$id" "$platform" "$(date -u +%FT%TZ)" > "$release/release.json"
  chmod 644 "$release/release.json" "$release/compose.yaml" "$release/Caddyfile"
  say "built $image ($id, $platform)")

# Starts IMAGE with the settings file on 127.0.0.1:$CHECK_PORT, beside the running relay, and asks /healthz.
check() (
  local image=$1 config=$2
  valid_image "$image" || fail "an image is named ftbot-relay:sha-<40-character commit>, as relay.sh build names it: $image"
  docker image inspect "$image" >/dev/null 2>&1 || fail "no image $image here: relay.sh build $(commit_of "$image")"
  local release
  release=$RELEASES/$(commit_of "$image")
  [[ -f $release/compose.yaml ]] || fail "no release directory $release: relay.sh build $(commit_of "$image")"
  [[ -f $config ]] || fail "no settings file $config"
  local env_file name="omb-relay-check-$$"
  env_file=$(mktemp)
  trap 'rm -f "$env_file"; docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
  sed -e '/^RELAY_IMAGE=/d' -e '/^RELAY_ENV_FILE=/d' "$LIVE/.env" > "$env_file"
  printf 'RELAY_IMAGE=%s\nRELAY_ENV_FILE=%s\n' "$image" "$config" >> "$env_file"
  docker compose -p omb-relay-check --project-directory "$release" -f "$release/compose.yaml" --env-file "$env_file" \
    config --quiet || fail "compose.yaml of $(commit_of "$image") does not accept these settings"
  docker compose -p omb-relay-check --project-directory "$release" -f "$release/compose.yaml" --env-file "$env_file" \
    run -d --no-deps --name "$name" -e RELAY_PORT="$CHECK_PORT" relay >/dev/null
  local deadline=$((SECONDS + 15)) answer
  while ((SECONDS < deadline)); do
    if answer=$(curl -fsS --max-time 2 "http://127.0.0.1:$CHECK_PORT/healthz" 2>/dev/null) && [[ $answer == *'"ok":true'* ]]; then
      say "checked $image with settings $(revision "$config"): it answers"
      return 0
    fi
    [[ $(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null) == true ]] || break
    sleep 1
  done
  docker logs --tail 20 "$name" 2>&1 | sed 's/^/  relay: /' >&2 || true
  fail "$image with settings $(revision "$config") did not answer on 127.0.0.1:$CHECK_PORT; nothing was changed")

# Waits until the running relay is healthy, then for $STEADY_S seconds of health with no restart.
steady() {
  local id status restarts first="" healthy_at=0 deadline=$((SECONDS + HEALTHY_WITHIN_S + STEADY_S))
  while ((SECONDS < deadline)); do
    id=$(compose "$ROOT/current" ps -q relay 2>/dev/null || true)
    if [[ -n $id ]]; then
      read -r status restarts < <(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.RestartCount}}' "$id")
      [[ -z $first ]] && first=$restarts
      if [[ $restarts != "$first" || $(docker inspect -f '{{.State.Running}}' "$id") != true ]]; then return 1; fi
      if [[ $status == healthy ]] && curl -fsS --max-time 2 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
        ((healthy_at == 0)) && healthy_at=$SECONDS
        ((SECONDS - healthy_at >= STEADY_S)) && return 0
      else
        healthy_at=0
        ((SECONDS > deadline - STEADY_S)) && return 1
      fi
    fi
    sleep 2
  done
  return 1
}

# Points current, live/.env and live/relay.env at a deployment record (state/<name>), and starts it.
switch_to() {
  local record=$1 image config release
  image=$(sed -n 's/^IMAGE=//p' "$record")
  config=$(sed -n 's/^CONFIG=//p' "$record")
  release=$RELEASES/$(commit_of "$image")
  install -m 600 "$STATE/configs/$config.env" "$LIVE/relay.env.new"
  mv "$LIVE/relay.env.new" "$LIVE/relay.env"
  sed -e '/^RELAY_IMAGE=/d' "$LIVE/.env" > "$LIVE/.env.new"
  printf 'RELAY_IMAGE=%s\n' "$image" >> "$LIVE/.env.new"
  chmod 600 "$LIVE/.env.new" && mv "$LIVE/.env.new" "$LIVE/.env"
  ln -sfn "$release" "$ROOT/current.new" && mv -T "$ROOT/current.new" "$ROOT/current"
  # shellcheck disable=SC2046
  compose "$ROOT/current" up -d --remove-orphans $(services)
  if [[ $(services) == relay ]]; then compose "$ROOT/current" rm -sf caddy >/dev/null 2>&1 || true; fi
}

record() { # image, settings revision -> a deployment record on stdout
  local image=$1 config=$2
  printf 'IMAGE=%s\nIMAGE_ID=%s\nCONFIG=%s\nAT=%s\n' "$image" "$(docker image inspect -f '{{.Id}}' "$image")" "$config" "$(date -u +%FT%TZ)"
}

deploy() {
  local image=$1 config=${2:-$LIVE/relay.env}
  require_live
  mkdir -p "$STATE/configs"
  check "$image" "$config"
  local rev
  rev=$(revision "$config")
  install -m 600 "$config" "$STATE/configs/$rev.env"
  record "$image" "$rev" > "$STATE/candidate"
  # The settings running now are kept before anything moves, so a failed switch can put them back.
  if [[ -f $STATE/current ]]; then
    local running
    running=$(revision "$LIVE/relay.env")
    [[ -f $STATE/configs/$running.env ]] || install -m 600 "$LIVE/relay.env" "$STATE/configs/$running.env"
  fi
  switch_to "$STATE/candidate"
  if steady; then
    [[ -f $STATE/current ]] && mv "$STATE/current" "$STATE/previous"
    mv "$STATE/candidate" "$STATE/current"
    printf '%s deployed %s settings %s\n' "$(date -u +%FT%TZ)" "$image" "$rev" >> "$STATE/history"
    say "running $image with settings $rev"
    return 0
  fi
  compose "$ROOT/current" logs --no-color --tail 20 relay 2>&1 | sed 's/^/  /' >&2 || true
  if [[ -f $STATE/current ]]; then
    say "the relay did not stay healthy on $image: putting back $(sed -n 's/^IMAGE=//p' "$STATE/current") and its settings" >&2
    switch_to "$STATE/current"
    steady || fail "the previous relay did not come back healthy either: relay.sh status"
    printf '%s refused %s settings %s, kept %s\n' "$(date -u +%FT%TZ)" "$image" "$rev" "$(sed -n 's/^IMAGE=//p' "$STATE/current")" >> "$STATE/history"
  fi
  rm -f "$STATE/candidate"
  fail "$image with settings $rev did not stay healthy"
}

rollback() {
  require_live
  [[ -f $STATE/previous ]] || fail "no earlier deployment to go back to"
  local image config
  image=$(sed -n 's/^IMAGE=//p' "$STATE/previous")
  config=$(sed -n 's/^CONFIG=//p' "$STATE/previous")
  check "$image" "$STATE/configs/$config.env"
  cp "$STATE/previous" "$STATE/candidate"
  switch_to "$STATE/candidate"
  steady || { switch_to "$STATE/current"; steady || true; rm -f "$STATE/candidate"; fail "$image did not stay healthy; kept the running relay"; }
  mv "$STATE/current" "$STATE/previous.new" && mv "$STATE/candidate" "$STATE/current" && mv "$STATE/previous.new" "$STATE/previous"
  printf '%s rolled back to %s settings %s\n' "$(date -u +%FT%TZ)" "$image" "$config" >> "$STATE/history"
  say "running $image with settings $config again"
}

status() {
  for name in current previous; do
    if [[ -f $STATE/$name ]]; then
      say "$name: $(sed -n 's/^IMAGE=//p' "$STATE/$name") ($(sed -n 's/^IMAGE_ID=//p' "$STATE/$name" | cut -c1-19)) settings $(sed -n 's/^CONFIG=//p' "$STATE/$name"), since $(sed -n 's/^AT=//p' "$STATE/$name")"
    else
      say "$name: none"
    fi
  done
  [[ -f $LIVE/relay.env ]] && say "live settings: $(revision "$LIVE/relay.env")"
  [[ -e $ROOT/current ]] && compose "$ROOT/current" ps
  say "local /healthz: $(curl -fsS --max-time 3 http://127.0.0.1:8080/healthz 2>&1 || echo 'no answer')"
}

case ${1:-} in
  build) build "${2:-HEAD}" ;;
  deploy)
    [[ -n ${2:-} ]] || fail "relay.sh deploy ftbot-relay:sha-<commit> [--config FILE]"
    if [[ ${3:-} == --config ]]; then deploy "$2" "${4:?--config needs a file}"; else deploy "$2"; fi ;;
  rollback) rollback ;;
  restart) require_live; compose "$ROOT/current" restart relay ;;
  status) status ;;
  *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
