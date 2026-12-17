#!/bin/bash
# Checks a FTbot DMG on a Mac without touching the FTbot installed there: mounts it read-only, inspects and verifies the
# app's signature, copies the app to a fresh directory, then opens, quits and reopens that copy with its own home,
# data directory, Electron profile and mock keychain, and finally drives its server, browser engine and Companion
# (packaged-live.mjs). Only processes whose command line carries this run's own directory are ever stopped.
#
#   app-check.sh <FTbot.dmg> <evidence-dir> <fixture-page.html>
set -uo pipefail
dmg=$1 out=$2 page=$3
here=$(cd "$(dirname "$0")" && pwd -P)
mkdir -p "$out"
root=$(mktemp -d /tmp/ftbot-verify-app.XXXXXX) && root=$(cd "$root" && pwd -P)
mnt="$root/mnt" install="$root/install" home="$root/home"
mkdir -p "$mnt" "$install" "$home"
app="$install/FTbot.app"
failures=0
pass() { echo "PASS $*"; echo "PASS $*" >> "$out/summary.txt"; }
fail() { echo "FAIL $*"; echo "FAIL $*" >> "$out/summary.txt"; echo "::error::$*"; failures=$((failures + 1)); }
ours() { pgrep -f "$install/FTbot.app" || true; }
installed() { pgrep -f "/Applications/FTbot.app/Contents" | sort | tr '\n' ' '; }
cleanup() {
  pids=$(ours); if [ -n "$pids" ]; then kill -9 $pids 2>/dev/null || true; fi
  hdiutil detach "$mnt" -quiet 2>/dev/null || true
  rm -rf "$root"
}
trap cleanup EXIT

before_installed=$(installed)
echo "FTbot processes from /Applications before: ${before_installed:-none}" | tee -a "$out/summary.txt"
# Report only: headless Chrome mains on agent-browser throwaway profiles whose parent is gone, e.g. left by an earlier check.
ps -A -o pid=,ppid=,command= | awk '$2 == 1 && /agent-browser-chrome-/ && !/--type=/ {print $1, $3}' > "$out/orphaned-browsers-before.txt" || true
echo "orphaned agent-browser Chrome processes before: $(wc -l < "$out/orphaned-browsers-before.txt" | tr -d ' ')" | tee -a "$out/summary.txt"

# ---- The DMG and the app inside it.
shasum -a 256 "$dmg" | tee "$out/dmg.sha256"
hdiutil imageinfo "$dmg" | grep -E "^(Format|Checksum Type):|Format Description" | tee "$out/dmg-imageinfo.txt" || true
if hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$mnt" "$dmg" > "$out/attach.txt"; then pass "DMG mounts read-only"; else fail "DMG mounts read-only"; exit 1; fi
mount | grep -F "$mnt" | tee -a "$out/attach.txt"
mount | grep -F "$mnt" | grep -q "read-only" && pass "mount is read-only" || fail "mount is read-only"
src="$mnt/FTbot.app"
test -d "$src" && pass "DMG holds FTbot.app" || { fail "DMG holds FTbot.app"; ls -la "$mnt"; exit 1; }

if codesign --verify --deep --strict --verbose=2 "$src" > "$out/codesign-verify.txt" 2>&1; then pass "codesign --verify --deep --strict"; else fail "codesign --verify --deep --strict"; fi
cat "$out/codesign-verify.txt"
codesign -dvvv "$src" > "$out/codesign-details.txt" 2>&1
grep -E "^(Identifier|Format|Authority|TeamIdentifier|Timestamp|Signed Time|Runtime Version|CodeDirectory)" "$out/codesign-details.txt" | tee "$out/signing.txt"
codesign -d -r- "$src" 2>&1 | grep designated | tee -a "$out/signing.txt"
codesign -d --entitlements :- "$src" > "$out/entitlements.plist" 2>/dev/null || true
# Gatekeeper's verdict and any stapled notarization ticket, reported as they are; neither is inferred from the signature.
spctl --assess --type execute -vv "$src" > "$out/gatekeeper.txt" 2>&1; echo "spctl exit $?" >> "$out/gatekeeper.txt"
xcrun stapler validate "$src" > "$out/stapler-app.txt" 2>&1; echo "stapler exit $?" >> "$out/stapler-app.txt"
xcrun stapler validate "$dmg" > "$out/stapler-dmg.txt" 2>&1; echo "stapler exit $?" >> "$out/stapler-dmg.txt"
cat "$out/gatekeeper.txt" "$out/stapler-app.txt" "$out/stapler-dmg.txt"

plist="$src/Contents/Info.plist"
bundle_id=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$plist")
version=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$plist")
build=$(/usr/libexec/PlistBuddy -c "Print :CFBundleVersion" "$plist")
echo "bundle=$bundle_id version=$version build=$build" | tee "$out/info.txt"
[ "$bundle_id" = "com.ftbot.app" ] && pass "bundle id com.ftbot.app" || fail "bundle id is $bundle_id"
archs=$(lipo -archs "$src/Contents/MacOS/FTbot")
echo "main executable archs: $archs" | tee -a "$out/info.txt"
[ "$archs" = "arm64" ] && pass "main executable is arm64 only" || fail "main executable archs: $archs"
res="$src/Contents/Resources"
for part in server/index.js companion/index.js browser-engine/manifest.json; do
  test -f "$res/$part" && pass "bundled $part" || fail "missing $part"
done
node -e 'const m=require(process.argv[1]);console.log(JSON.stringify({target:m.target,engine:m.engine,chrome:m.chrome}))' "$res/browser-engine/manifest.json" | tee "$out/browser-engine.json"
grep -q '"target":"darwin-arm64"' "$out/browser-engine.json" && pass "browser engine target darwin-arm64" || fail "browser engine target"
for exe in $(node -e 'const m=require(process.argv[1]);console.log(m.engine.executable, m.chrome.executable)' "$res/browser-engine/manifest.json"); do
  file "$res/browser-engine/$exe" | tee -a "$out/info.txt" | grep -q "arm64" && pass "browser engine $exe is arm64" || fail "browser engine $exe arch"
done
machos=0 non_arm=""
while IFS= read -r -d '' f; do
  archs_of=$(lipo -archs "$f" 2>/dev/null) || continue
  machos=$((machos + 1))
  case " $archs_of " in *" arm64 "*) ;; *) non_arm="$non_arm$f ($archs_of)"$'\n' ;; esac
done < <(find "$src/Contents" -type f \( -perm -u+x -o -name '*.dylib' -o -name '*.node' -o -name '*.so' \) -print0)
[ -z "$non_arm" ] && pass "all $machos Mach-O files in the bundle include arm64" || { fail "Mach-O files without arm64"; printf '%s' "$non_arm" | head -20; }

if ditto "$src" "$app"; then pass "app copied to a disposable directory"; else fail "copy app"; exit 1; fi
hdiutil detach "$mnt" -quiet && pass "DMG ejected"

# ---- Open, quit, reopen: the copy must answer from its own process, not from another FTbot on this Mac.
open_app() {
  local n=$1 log="$out/launch-$1.log"
  HOME="$home" OMB_DATA_DIR="$home/.ftbot" "$app/Contents/MacOS/FTbot" --user-data-dir="$home/user-data" --use-mock-keychain > "$log" 2>&1 &
  main=$!
  answered="" answered_pid=""
  for second in $(seq 1 180); do
    pids=$(ours | tr '\n' ',' | sed 's/,$//')
    if [ -n "$pids" ]; then
      for port in $(lsof -nP -a -p "$pids" -iTCP -sTCP:LISTEN -Fn 2>/dev/null | sed -n 's/^n.*:\([0-9]*\)$/\1/p' | sort -u); do
        health=$(curl -fsS --max-time 2 "http://127.0.0.1:$port/api/health" 2>/dev/null || true)
        if echo "$health" | grep -q '"app":"ftbot"'; then
          answered=$port
          answered_pid=$(echo "$health" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).pid))')
          echo "$health" > "$out/health-$n.json"
          break 2
        fi
      done
    fi
    kill -0 "$main" 2>/dev/null || { fail "launch $n: FTbot quit right after it opened"; tail -n 60 "$log"; return 1; }
    sleep 1
  done
  [ -n "$answered" ] || { fail "launch $n: no listener of this copy answered /api/health in 180s"; tail -n 60 "$log"; return 1; }
  owner=$(ps -o command= -p "$answered_pid" 2>/dev/null || true)
  case "$owner" in
    *"$install/FTbot.app"*) pass "launch $n: this copy's own process (pid $answered_pid) answers on port $answered after ~${second}s" ;;
    *) fail "launch $n: health on port $answered came from pid $answered_pid, not this copy: $owner"; return 1 ;;
  esac
  curl -fsS --max-time 5 "http://127.0.0.1:$answered/" > "$out/ui-$n.html" && grep -qi "<html" "$out/ui-$n.html" \
    && pass "launch $n: its window page loads from port $answered" || fail "launch $n: window page did not load"
  # For the installer: whether a loopback reader can tell that bots are working (informational).
  curl -sS --max-time 5 -o "$out/bots-$n.json" -w "GET /api/bots on the copy: HTTP %{http_code}\n" "http://127.0.0.1:$answered/api/bots" | tee -a "$out/summary.txt" || true
  grep -q '"version":"'"$version"'"' "$out/health-$n.json" && pass "launch $n: health reports version $version" || fail "launch $n: health version"
}
quit_app() {
  local n=$1
  kill -TERM "$main" 2>/dev/null || true
  for second in $(seq 1 60); do [ -z "$(ours)" ] && break; sleep 1; done
  if [ -z "$(ours)" ]; then pass "quit $n: every process of this copy exited within ~${second}s of SIGTERM"
  else fail "quit $n: processes left after 60s: $(ours | tr '\n' ' ')"; kill -9 $(ours) 2>/dev/null || true; fi
}

open_app 1 && quit_app 1
ls "$home/.ftbot" > "$out/data-after-launch-1.txt" 2>&1 && [ -s "$out/data-after-launch-1.txt" ] && pass "first launch wrote its data directory" || fail "no data directory after first launch"
open_app 2 && quit_app 2

after_installed=$(installed)
echo "FTbot processes from /Applications after: ${after_installed:-none}" | tee -a "$out/summary.txt"
[ "$before_installed" = "$after_installed" ] && pass "the installed FTbot's processes are unchanged" || fail "installed FTbot processes changed: '$before_installed' -> '$after_installed'"

# ---- The copy's server, browser engine and Companion, run by the app's own Electron as Node.
if node "$here/packaged-live.mjs" --resources "$app/Contents/Resources" --runtime "$app/Contents/MacOS/FTbot" --electron --page "$page" --out "$out"; then
  pass "packaged live checks"
else
  fail "packaged live checks"
fi

after_live=$(installed)
[ "$before_installed" = "$after_live" ] && pass "the installed FTbot's processes are still unchanged" || fail "installed FTbot processes changed during live checks"
echo "failures: $failures" | tee -a "$out/summary.txt"
exit $((failures > 0))
