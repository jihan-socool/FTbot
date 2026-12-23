#!/usr/bin/env bash
# Builds, checks, switches and rolls back the FTbot relay on one Linux host (docs/own-relay.md).
#
#   relay.sh build [COMMIT]                 image ftbot-relay:sha-COMMIT from relay/ at COMMIT, and its release directory
#   relay.sh deploy IMAGE [--config FILE]   check IMAGE with FILE (default: the live relay.env), then switch to both
#   relay.sh rollback                       switch back to the previous image and the settings it ran with
#   relay.sh status                         what runs, what ran before, and whether they match and answer (0) or not (1)
#   relay.sh restart                        restart the relay (Caddy keeps its connections and certificate)
#
# Under $FTBOT_RELAY_ROOT (default /opt/ftbot-relay):
#   repo/                 a clone of the FTbot repository, used only to build from
#   releases/<commit>/    compose.yaml, Caddyfile and release.json of each built commit; never edited
#   current               a link to the running release
#   live/                 .env, relay.env (both 0600) and an optional compose.override.yaml: the host's own settings
#   state/                current and previous (image, image ID, settings revision), the settings each ran with, history
# A failed check changes nothing. A switch that Compose cannot start, or whose relay does not stay healthy, is undone,
# settings included, and exits 1. Exit 3 means undoing it failed too, so no healthy relay is running.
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
field() { sed -n "s/^$2=//p" "$STATE/$1"; } # record (current, previous, candidate), name
image_id() { docker image inspect -f '{{.Id}}' "$1" 2>/dev/null; }
log_history() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*" >> "$STATE/history"; }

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
  ! curl -fsS --max-time 2 "http://127.0.0.1:$CHECK_PORT/healthz" >/dev/null 2>&1 ||
    fail "something already answers on 127.0.0.1:$CHECK_PORT, so the check would ask it instead (docker ps: an omb-relay-check-… left by an interrupted run?); nothing was changed"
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
  while ((SECONDS < deadline)) && [[ $(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null) == true ]]; do
    if answer=$(curl -fsS --max-time 2 "http://127.0.0.1:$CHECK_PORT/healthz" 2>/dev/null) && [[ $answer == *'"ok":true'* ]]; then
      say "checked $image with settings $(revision "$config"): it answers"
      return 0
    fi
    sleep 1
  done
  docker logs --tail 20 "$name" 2>&1 | sed 's/^/  relay: /' >&2 || true
  fail "$image with settings $(revision "$config") did not answer on 127.0.0.1:$CHECK_PORT; nothing was changed")

# By its Compose labels, so it is found whatever the current link points at.
container_of() { docker ps -q --filter status=running --filter label=com.docker.compose.project=omb-relay --filter "label=com.docker.compose.service=$1" | head -n 1; }
relay_container() { container_of relay; }

# Waits until the running relay is healthy, then for $STEADY_S seconds of health with no restart.
steady() {
  local id status restarts first="" healthy_at="" deadline=$((SECONDS + HEALTHY_WITHIN_S + STEADY_S))
  while ((SECONDS < deadline)); do
    id=$(relay_container || true)
    if [[ -n $id ]]; then
      read -r status restarts < <(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.RestartCount}}' "$id")
      [[ -z $first ]] && first=$restarts
      if [[ $restarts != "$first" || $(docker inspect -f '{{.State.Running}}' "$id") != true ]]; then return 1; fi
      if [[ $status == healthy ]] && curl -fsS --max-time 2 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
        [[ -z $healthy_at ]] && healthy_at=$SECONDS
        ((SECONDS - healthy_at >= STEADY_S)) && return 0
      else
        healthy_at=""
        ((SECONDS > deadline - STEADY_S)) && return 1
      fi
    fi
    sleep 1
  done
  return 1
}

# Everything that does not match a record, one line each; nothing when the running relay and the live files all do.
differences() {
  local image id config container running
  image=$(field "$1" IMAGE) id=$(field "$1" IMAGE_ID) config=$(field "$1" CONFIG)
  container=$(relay_container || true)
  if [[ -z $container ]]; then
    say "no relay is running"
  else
    running=$(docker inspect -f '{{.Image}}' "$container")
    [[ $running == "$id" ]] || say "the running relay's image $running does not match $id"
  fi
  # The relay can answer on this host while nothing passes phones on to it.
  [[ $(services) == relay || -n $(container_of caddy || true) ]] || say "Caddy is not running, so nothing reaches the relay from outside"
  [[ $(live_value RELAY_IMAGE) == "$image" ]] || say "RELAY_IMAGE in $LIVE/.env does not match $image"
  [[ $(revision "$LIVE/relay.env") == "$config" ]] || say "$LIVE/relay.env does not match settings $config"
  [[ $(readlink "$ROOT/current") == "$RELEASES/$(commit_of "$image")" ]] || say "$ROOT/current does not match $image"
}

# Points an image name back at the image a record was made from, in case it was built again since.
pin_image() {
  local image id
  image=$(field "$1" IMAGE) id=$(field "$1" IMAGE_ID)
  [[ $(image_id "$image") == "$id" ]] || docker tag "$id" "$image"
}

# Points current, live/.env and live/relay.env at a record, starts it, and succeeds only once that image is healthy
# with those settings. Called where a failure is handled, so `set -e` is off in here: every step says `|| return 1`.
switch_to() {
  local image config different
  image=$(field "$1" IMAGE) config=$(field "$1" CONFIG)
  pin_image "$1" || return 1
  install -m 600 "$STATE/configs/$config.env" "$LIVE/relay.env.new" || return 1
  mv "$LIVE/relay.env.new" "$LIVE/relay.env" || return 1
  { sed -e '/^RELAY_IMAGE=/d' "$LIVE/.env" && printf 'RELAY_IMAGE=%s\n' "$image"; } > "$LIVE/.env.new" || return 1
  mv "$LIVE/.env.new" "$LIVE/.env" || return 1
  ln -sfn "$RELEASES/$(commit_of "$image")" "$ROOT/current.new" || return 1
  mv -T "$ROOT/current.new" "$ROOT/current" || return 1
  # shellcheck disable=SC2046
  compose "$ROOT/current" up -d --remove-orphans $(services) || return 1
  if [[ $(services) == relay ]]; then compose "$ROOT/current" rm -sf caddy >/dev/null 2>&1 || true; fi
  if ! steady; then
    compose "$ROOT/current" logs --no-color --tail 20 relay 2>&1 | sed 's/^/  /' >&2
    return 1
  fi
  different=$(differences "$1")
  [[ -z $different ]] || { say "$different" >&2; return 1; }
}

# A relay started by hand with `docker compose up` in a clone (docs/own-relay.md, Coming from the earlier layout) has no
# record here. What Compose needs to start it again is on its container, which the first switch replaces.
note_earlier() {
  local container label=com.docker.compose.project
  container=$(relay_container || true)
  [[ -n $container ]] || return 0
  docker inspect -f "DIR={{index .Config.Labels \"$label.working_dir\"}}
FILES={{index .Config.Labels \"$label.config_files\"}}
ENV={{index .Config.Labels \"$label.environment_file\"}}
IMAGE_ID={{.Image}}" "$container" > "$STATE/before/earlier"
}

start_earlier() {
  local dir files env file args=()
  dir=$(field before/earlier DIR) files=$(field before/earlier FILES) env=$(field before/earlier ENV)
  while IFS= read -r file; do args+=(-f "$file"); done < <(tr ',' '\n' <<< "$files")
  [[ -z $env ]] || while IFS= read -r file; do args+=(--env-file "$file"); done < <(tr ',' '\n' <<< "$env")
  docker compose --project-directory "$dir" "${args[@]}" up -d || return 1
  steady && [[ $(docker inspect -f '{{.Image}}' "$(relay_container)") == "$(field before/earlier IMAGE_ID)" ]]
}

# After a refused switch: puts back what state/current names, or for a first deployment the host's own files and the
# relay started by hand before it, if there was one. It always exits: 1 when that worked, 3 when it did not.
undo() {
  local refused back
  refused="$(field candidate IMAGE) with settings $(field candidate CONFIG)"
  if [[ -f $STATE/current ]]; then
    back="$(field current IMAGE) with settings $(field current CONFIG)"
    say "$refused did not start and stay healthy: putting back $back" >&2
    if switch_to current; then
      rm -f "$STATE/candidate"
      log_history "refused $refused, kept $back"
      fail "refused $refused; $back is running again and healthy"
    fi
    rm -f "$STATE/candidate"
    log_history "refused $refused, recovery failed for $back"
    say "relay.sh: RECOVERY FAILED: refused $refused, and $back did not come back. $(differences current | paste -sd ';')" >&2
    say "relay.sh: phones cannot use this relay now. See relay.sh status and the lines above, then: relay.sh deploy $(field current IMAGE)" >&2
    exit 3
  fi
  say "$refused did not start and stay healthy: stopping this first deployment" >&2
  # Without -v: Caddy's certificate stays for the next try.
  compose "$ROOT/current" down >&2 || true
  mv "$STATE/before/.env" "$LIVE/.env" && mv "$STATE/before/relay.env" "$LIVE/relay.env"
  rm -f "$ROOT/current" "$STATE/candidate"
  if [[ -f $STATE/before/earlier ]]; then
    back="the relay started before relay.sh, in $(field before/earlier DIR),"
    if start_earlier; then
      rm -rf "$STATE/before"
      log_history "refused $refused, kept the relay started before relay.sh"
      fail "refused $refused; $back is running again and healthy"
    fi
    log_history "refused $refused, recovery failed for the relay started before relay.sh"
    say "relay.sh: RECOVERY FAILED: refused $refused, and $back did not come back. See the lines above, then run docker compose up -d there" >&2
    exit 3
  fi
  rm -rf "$STATE/before"
  if [[ -n $(relay_container || true) ]]; then
    log_history "refused $refused, could not stop it"
    say "relay.sh: RECOVERY FAILED: refused $refused, and its container could not be stopped: docker ps" >&2
    exit 3
  fi
  log_history "refused $refused, nothing deployed"
  fail "refused $refused; no relay is running, and $LIVE is as it was"
}

record() { # image, settings revision -> a deployment record on stdout
  printf 'IMAGE=%s\nIMAGE_ID=%s\nCONFIG=%s\nAT=%s\n' "$1" "$(image_id "$1")" "$2" "$(date -u +%FT%TZ)"
}

deploy() {
  local image=$1 config=${2:-$LIVE/relay.env}
  require_live
  mkdir -p "$STATE/configs"
  check "$image" "$config"
  local rev running
  rev=$(revision "$config")
  install -m 600 "$config" "$STATE/configs/$rev.env"
  record "$image" "$rev" > "$STATE/candidate"
  # The host's own files are kept before anything moves: settings edited in place since the last deployment stay under
  # state/configs, and a first deployment that fails puts both files back.
  running=$(revision "$LIVE/relay.env")
  [[ -f $STATE/configs/$running.env ]] || install -m 600 "$LIVE/relay.env" "$STATE/configs/$running.env"
  if [[ ! -f $STATE/current ]]; then
    rm -rf "$STATE/before" && mkdir -p "$STATE/before"
    cp -p "$LIVE/.env" "$LIVE/relay.env" "$STATE/before/"
    note_earlier
  fi
  switch_to candidate || undo
  rm -rf "$STATE/before"
  # Deploying what is already current again, after a repair, keeps the one before it to roll back to.
  if [[ -f $STATE/current && "$(field current IMAGE_ID) $(field current CONFIG)" != "$(field candidate IMAGE_ID) $rev" ]]; then
    mv "$STATE/current" "$STATE/previous"
  fi
  mv "$STATE/candidate" "$STATE/current"
  log_history "deployed $image settings $rev"
  say "running $image with settings $rev"
}

rollback() {
  require_live
  [[ -f $STATE/previous ]] || fail "no earlier deployment to go back to"
  local image config
  image=$(field previous IMAGE)
  config=$(field previous CONFIG)
  pin_image previous || fail "the image of the earlier deployment is gone: $image ($(field previous IMAGE_ID)); nothing was changed"
  check "$image" "$STATE/configs/$config.env"
  cp "$STATE/previous" "$STATE/candidate"
  switch_to candidate || undo
  mv "$STATE/current" "$STATE/previous.new" && mv "$STATE/candidate" "$STATE/current" && mv "$STATE/previous.new" "$STATE/previous"
  log_history "rolled back to $image settings $config"
  say "running $image with settings $config again"
}

status() {
  local name container different="" health
  for name in current previous; do
    if [[ -f $STATE/$name ]]; then
      say "$name: $(field "$name" IMAGE) ($(field "$name" IMAGE_ID | cut -c1-19)) settings $(field "$name" CONFIG), since $(field "$name" AT)"
    else
      say "$name: none"
    fi
  done
  container=$(relay_container || true)
  if [[ -n $container ]]; then say "running: $(docker inspect -f '{{.Config.Image}} ({{.Image}})' "$container")"; else say "running: nothing"; fi
  [[ -f $LIVE/relay.env ]] && say "live settings: $(revision "$LIVE/relay.env")"
  [[ -f $STATE/candidate ]] && say "a switch to $(field candidate IMAGE) was interrupted: deploy the image you want again"
  [[ -e $ROOT/current ]] && compose "$ROOT/current" ps
  health=$(curl -fsS --max-time 3 http://127.0.0.1:8080/healthz 2>&1) || health="no answer"
  say "local /healthz: $health"
  if [[ -f $STATE/current ]]; then different=$(differences current); elif [[ -n $container ]]; then different="the running relay was not deployed by relay.sh"; fi
  [[ -z $different ]] || { say "$different"; return 1; }
  [[ ! -f $STATE/current || $health != "no answer" ]]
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
