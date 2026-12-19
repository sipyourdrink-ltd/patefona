#!/usr/bin/env bash
# Deploy receipt and Icecast gate of app/deploy/sync.sh, with fake ssh/rsync/docker on PATH: no network, no host.
#   bash tests/test_sync_receipt.sh        (also run by tests/test_sync_receipt.py, so pytest and CI cover it)
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
PASS=0; FAIL=0
ok()   { PASS=$((PASS + 1)); echo "ok   - $1"; }
bad()  { FAIL=$((FAIL + 1)); echo "FAIL - $1"; }
check() { if "${@:2}"; then ok "$1"; else bad "$1"; fi; }
json() { python3 -I -c 'import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1], {"d": d}))' "$1"; }

# fake tools: log every call, never touch the network
mkdir -p "$WORK/bin"
cat > "$WORK/bin/rsync" <<'EOF'
#!/usr/bin/env bash
case " $* " in *" --version "*) exit 0 ;; esac
echo "$*" >> "$FAKE_DIR/rsync.log"
case " $* " in *" -i "*) [ -z "${FAKE_CHANGED:-}" ] || printf '%s\n' "$FAKE_CHANGED" ;; esac
exit 0
EOF
cat > "$WORK/bin/ssh" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/ssh.log"
case "$*" in *"test -s"*) [ "${FAKE_MIXER:-1}" = 1 ] || exit 1 ;; esac
case "$*" in *"cat >>"*) cat >> "$FAKE_DIR/ssh-upload.log" ;; esac
exit 0
EOF
cat > "$WORK/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/docker.log"
EOF
chmod +x "$WORK/bin/"*

# a throwaway repo laid out like the real one, so git SHA and dirty flag are real
TREE="$WORK/tree"
mkdir -p "$TREE/app/deploy" "$TREE/app/site" "$TREE/app/radio/library" "$TREE/app/radio/data/schedule" "$TREE/app/radio/jingles" \
         "$TREE/app/rotator" "$TREE/app/mixer" "$TREE/app/prompts/mixer"
cp "$ROOT/app/deploy/sync.sh" "$TREE/app/deploy/sync.sh"
echo 'mixerApi: null' > "$TREE/app/site/config.js"
for f in radio/station.json radio/playout.py radio/aircheck.py radio/icecast.xml.template radio/data/catalog.json rotator/rotator.py rotator/station.json deploy/icecast_entry.py; do
  echo "$f" > "$TREE/app/$f"
done
printf '.deploy-receipts/\n' > "$TREE/app/.gitignore"
git -C "$TREE" init -q
git -C "$TREE" add -A
git -C "$TREE" -c user.name=t -c user.email=t@example.invalid commit -q -m init
HEAD_SHA="$(git -C "$TREE" rev-parse HEAD)"

CASE=0
# run_sync <rsync -i output> <stdin source> <sync.sh args...>; sets OUT, ERR, RC and the logs under $FAKE_DIR
run_sync() {
  local changed="$1" input="$2"; shift 2
  CASE=$((CASE + 1)); FAKE_DIR="$WORK/case$CASE"; mkdir -p "$FAKE_DIR"; : > "$FAKE_DIR/rsync.log"; : > "$FAKE_DIR/ssh.log"; : > "$FAKE_DIR/docker.log"
  rm -f "$TREE/app/.deploy-receipts/deploys.jsonl"
  OUT="$(FAKE_DIR="$FAKE_DIR" FAKE_CHANGED="$changed" PATH="$WORK/bin:$PATH" PATEFONA_SSH=fake-host PATEFONA_SYNC_LOCK="$FAKE_DIR/lock" \
         bash "$TREE/app/deploy/sync.sh" "$@" < "$input" 2> "$FAKE_DIR/stderr")"; RC=$?
  ERR="$(cat "$FAKE_DIR/stderr")"
  RECEIPT="$(printf '%s\n' "$OUT" | sed -n 's/^deploy receipt: //p')"
}
ICE='>f.st...... icecast.xml.template'

# 1. dry run: receipt only, valid JSON, UTC time, real SHA, no ssh at all, no transfer
run_sync "" /dev/null --dry-run
check "dry-run exits 0" test "$RC" -eq 0
check "dry-run receipt is valid JSON" test "$(json 'd["event"]' <<< "$RECEIPT")" = deploy
check "dry-run receipt time is ISO 8601 UTC with Z" bash -c 'printf %s "$1" | python3 -I -c "import json,re,sys; d=json.load(sys.stdin); sys.exit(0 if re.fullmatch(r\"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\", d[\"ts\"]) else 1)"' _ "$RECEIPT"
check "receipt carries the tree SHA" test "$(json 'd["sha"]' <<< "$RECEIPT")" = "$HEAD_SHA"
check "clean tree is dirty=false" test "$(json 'd["dirty"]' <<< "$RECEIPT")" = False
check "dry-run flagged dry_run=true" test "$(json 'd["dry_run"]' <<< "$RECEIPT")" = True
check "dry-run opens no ssh connection" test ! -s "$FAKE_DIR/ssh.log"
check "dry-run writes no local log" test ! -e "$TREE/app/.deploy-receipts/deploys.jsonl"
echo changed >> "$TREE/app/site/config.js"
run_sync "" /dev/null --dry-run
check "uncommitted change is dirty=true" test "$(json 'd["dirty"]' <<< "$RECEIPT")" = True
git -C "$TREE" checkout -q -- app/site/config.js

# 2. --no-restart, nothing Icecast-related changed: empty restart list, receipt logged locally and uploaded over ssh
run_sync "" /dev/null --no-restart
check "--no-restart run exits 0" test "$RC" -eq 0
check "--no-restart: empty services_restarted" test "$(json 'd["services_restarted"]' <<< "$RECEIPT")" = "[]"
check "--no-restart: icecast_restart=false" test "$(json 'd["icecast_restart"]' <<< "$RECEIPT")" = False
check "--no-restart: flags recorded" test "$(json 'd["flags"]' <<< "$RECEIPT")" = "['--no-restart']"
check "--no-restart: no compose restart issued" bash -c '! grep -q "compose restart" "$1"' _ "$FAKE_DIR/ssh.log"
check "local log holds exactly the printed receipt" test -n "$RECEIPT" -a "$(cat "$TREE/app/.deploy-receipts/deploys.jsonl")" = "$RECEIPT"
check "receipt uploaded through the existing ssh target" test -n "$RECEIPT" -a "$(cat "$FAKE_DIR/ssh-upload.log")" = "$RECEIPT"
check "upload goes next to the deployment" grep -q 'fake-host mkdir -p /srv/patefona/receipts && cat >> /srv/patefona/receipts/deploys.jsonl' "$FAKE_DIR/ssh.log"

# 3. Icecast would restart, no flag, no terminal: abort non-zero, loud warning, no transfer, no receipt, nothing changed
run_sync "$ICE" /dev/null
check "icecast without flag aborts non-zero" test "$RC" -ne 0
check "icecast warning names the listener drop" grep -q 'ALL LISTENER CONNECTIONS WILL DROP' <<< "$ERR"
check "no real rsync transfer (only --dry-run planning calls)" bash -c '! grep -v -e "--dry-run" "$1" | grep -q .' _ "$FAKE_DIR/rsync.log"
check "no docker/compose command on the host" bash -c '! grep -q "docker compose" "$1"' _ "$FAKE_DIR/ssh.log"
check "no receipt written or uploaded on abort" test ! -e "$TREE/app/.deploy-receipts/deploys.jsonl" -a ! -s "$FAKE_DIR/ssh-upload.log"

# 4. same change with --allow-icecast-restart: proceeds, receipt says so, icecast and encoders restarted
run_sync "$ICE" /dev/null --allow-icecast-restart
check "--allow-icecast-restart exits 0" test "$RC" -eq 0
check "receipt: icecast_restart=true and approved" test "$(json 'd["icecast_restart"], d["icecast_restart_approved"]' <<< "$RECEIPT")" = "(True, True)"
check "receipt lists icecast then the encoders" test "$(json '",".join(d["services_restarted"])' <<< "$RECEIPT")" = "icecast,playout,playout-world,playout-kids,aircheck,mixer"
check "icecast restart actually issued" grep -q 'docker compose restart icecast' "$FAKE_DIR/ssh.log"
check "receipt is uploaded before the first compose command" test "$(grep -n 'cat >>' "$FAKE_DIR/ssh.log" | head -1 | cut -d: -f1)" -lt "$(grep -n 'docker compose' "$FAKE_DIR/ssh.log" | head -1 | cut -d: -f1)"

# 5. plain full run: encoders and mixer restart, Icecast does not
run_sync "" /dev/null
check "plain run exits 0" test "$RC" -eq 0
check "plain run lists encoders and mixer, not icecast" test "$(json '",".join(d["services_restarted"])' <<< "$RECEIPT")" = "playout,playout-world,playout-kids,aircheck,mixer"

# 6. --site-only restarts nothing
run_sync "" /dev/null --site-only
check "--site-only exits 0 with empty restart list" test "$RC" -eq 0 -a "$(json 'd["services_restarted"]' <<< "$RECEIPT")" = "[]"

echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
