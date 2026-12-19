#!/usr/bin/env bash
# One-command redeploy of the Patefona station to the VPS: site + radio schedule/catalog/library + AI mixer code, then restart playout.
#   app/deploy/sync.sh [--no-restart] [--dry-run] [--data-only-site] [--site-only] [--prune-site] [--allow-icecast-restart]
# --data-only-site ships the repo-tracked site/data + site/jingles files additively (no --delete), e.g. while a UI
# change is still in progress locally. --site-only ships the page code and the same data files but skips radio.
# --prune-site is the only way to delete anything under site/; it still excludes the host-owned set below.
# Host-owned site/data (catalog.json, showcase*, schedule/, credits, book-music, author-pd-meta) is NEVER deleted:
# those files are generated/kept on the host and an rsync --delete against the near-empty public tree wiped them
# on 2026-12-08 (schedule/index.json, pinned showcase catalogues). Keep the excludes below in sync with that set.
# Host: SSH target in ${PATEFONA_SSH:?} (user `deploy`), dir /srv/patefona, compose project `patefona`.
# Ships no credentials: the Icecast passwords are generated on the host (/srv/patefona/secrets, 0600) and the
# mixer's API keys live only in /srv/patefona/mixer-secrets/mixer.env (0600, created on the host).
# A lock dir (/tmp/patefona-sync.lock) stops two syncs from running at once.
# Every run prints a deploy receipt (one JSON line: UTC time, git SHA + dirty flag, flags, services that will be restarted,
# whether Icecast will be). A real run appends it to app/.deploy-receipts/deploys.jsonl (git-ignored; PATEFONA_RECEIPT_LOG
# overrides) and to /srv/patefona/receipts/deploys.jsonl on the host over the same ssh target. --dry-run only prints it.
# Restarting Icecast (icecast.xml.template or icecast_entry.py changed) drops every listener: a real run needs
# --allow-icecast-restart, or a typed "yes" on a terminal, and otherwise aborts before anything is changed.
# First-time bootstrap (dirs, edge fragment patefona.caddy, DNS) is a separate, recorded step.
set -euo pipefail
APP="$(cd "$(dirname "$0")/.." && pwd)"
HOST="${PATEFONA_SSH:?set PATEFONA_SSH to the SSH target for the radio host}"
DEST=/srv/patefona
RESTART=1; DRY=(); SITE_UI=1; SITE_ONLY=0; PRUNE_SITE=0; NOREST=0; ALLOW_ICECAST=0
FLAGS=("$@")
for a in "$@"; do case "$a" in
  --no-restart) RESTART=0; NOREST=1 ;;
  --allow-icecast-restart) ALLOW_ICECAST=1 ;;
  --dry-run) DRY=(--dry-run); RESTART=0 ;;
  --data-only-site) SITE_UI=0 ;;
  --site-only) SITE_ONLY=1 ;;
  --prune-site) PRUNE_SITE=1 ;;
  *) echo "usage: $0 [--no-restart] [--dry-run] [--data-only-site] [--site-only] [--prune-site] [--allow-icecast-restart]" >&2; exit 2 ;;
esac; done
# Host-owned site/data: generated on the host or restored from backups; --delete must never touch them.
# /idents/ is a dev symlink into the private tree and the host keeps its own ident films — never replace it.
HOST_OWNED=(
  --exclude=/data/catalog.json
  --exclude=/data/catalog-kids.json
  --exclude=/data/showcase.json
  --exclude=/data/showcase-*.json
  --exclude=/data/schedule/
  --exclude=/data/author-pd-meta.json
  --exclude=/data/book-music-cc0.json
  --exclude=/data/book-music-cc0.csv
  --exclude=/data/radio-credits.json
  --exclude=/data/radio-credits-titles-*.json
  --exclude=/data/idents-g05-*.json
  --exclude=/idents
  --exclude=/idents/
)
R=(rsync -rltz --delete --chmod=D755,F644 --exclude .DS_Store --exclude __pycache__ ${DRY[@]+"${DRY[@]}"})
P=(rsync -rltz --chmod=D755,F644 ${DRY[@]+"${DRY[@]}"})
# macOS ships openrsync (no GNU --chmod=D755,F644); prefer a real rsync 3.x when it is installed
if ! rsync --chmod=D755,F644 --version >/dev/null 2>&1; then
  RSYNC_BIN=""
  for c in /opt/homebrew/bin/rsync /usr/local/bin/rsync; do
    if [ -x "$c" ] && "$c" --chmod=D755,F644 --version >/dev/null 2>&1; then RSYNC_BIN="$c"; break; fi
  done
  [ -n "$RSYNC_BIN" ] || { echo "refusing: no rsync with GNU --chmod support (install rsync via homebrew)" >&2; exit 1; }
  R=("$RSYNC_BIN" "${R[@]:1}"); P=("$RSYNC_BIN" "${P[@]:1}")
fi

LOCK="${PATEFONA_SYNC_LOCK:-/tmp/patefona-sync.lock}"
# the lock is a symlink whose target is the owner pid (ln -s is atomic)
if ! ln -s "$$" "$LOCK" 2>/dev/null; then
  pid=$(readlink "$LOCK" 2>/dev/null || true)
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then echo "refusing: another sync.sh is running (pid $pid)" >&2; exit 1; fi
  unlink "$LOCK"; ln -s "$$" "$LOCK"   # stale lock from a dead run
fi
trap 'unlink "$LOCK"' EXIT

# the mixer may be on only via the same-origin path (or the localhost dev URL); a key-looking string never ships
grep -qE 'mixerApi: (null|local \? "http://127\.0\.0\.1:8787/api/mix" : "/api/mix")' "$APP/site/config.js" \
  || { echo "refusing: site/config.js mixerApi is neither null nor the same-origin /api/mix" >&2; exit 1; }
# key shape: sk-or-v1- + 64 hex (any sk-or-<ver>- + >=32 chars caught); code naming the bare prefix and short test fakes pass
KEY='sk-or-[a-z0-9]+-[A-Za-z0-9]{32,}'
if grep -rIlE "$KEY|MIXER_LLM_API_KEY" "$APP/site" "$APP/radio/station.json" "$APP/radio/playout.py" "$APP/radio/data/catalog.json" >/dev/null 2>&1 \
   || grep -rIlE "$KEY" "$APP/mixer" "$APP/prompts" "$APP/deploy" >/dev/null 2>&1; then
  echo "refusing: key-looking string in the shipped tree" >&2; exit 1
fi

# --- plan and receipt: decided and recorded before anything on the host is touched ---
jstr() { local s=${1//\\/\\\\}; s=${s//\"/\\\"}; s=${s//$'\n'/\\n}; s=${s//$'\t'/\\t}; printf '"%s"' "$s"; }
jarr() { local o="" i; for i in "$@"; do o+="${o:+,}$(jstr "$i")"; done; printf '[%s]' "$o"; }
if SHA=$(git -C "$APP" rev-parse HEAD 2>/dev/null); then
  DIRTY=false
  if [ -n "$(git -C "$APP" status --porcelain -- "$APP" 2>/dev/null)" ]; then DIRTY=true; fi
else SHA=unknown; DIRTY=true; fi
# what the full sync will report as changed, from rsync's own dry run (same arguments as the real itemized calls below)
PLAN=""
if [ "$SITE_ONLY" = 0 ]; then
  PLAN=$("${P[@]}" --dry-run -i "$APP/radio/station.json" "$APP/radio/playout.py" "$APP/radio/aircheck.py" "$APP/radio/icecast.xml.template" "$HOST:$DEST/radio/")
  PLAN+=$'\n'$("${R[@]}" --dry-run -i --exclude patefona.caddy --exclude mixer.env --exclude 'sync.sh.*' "$APP/deploy/" "$HOST:$DEST/deploy/")
fi
ICECAST=0; WEB=0
if printf '%s\n' "$PLAN" | grep -qE '^[<>c].* (icecast\.xml\.template|icecast_entry\.py)$'; then ICECAST=1; fi
if printf '%s\n' "$PLAN" | grep -qE '^[<>c].* nginx\.conf$'; then WEB=1; fi
SVC=(); UP=()
if [ "$SITE_ONLY" = 1 ]; then UP=(web scheduler)
else
  UP=(icecast web playout playout-world playout-kids aircheck scheduler)
  [ "$WEB" = 0 ] || SVC+=(web)
  [ "$ICECAST" = 0 ] || SVC+=(icecast)
  if [ "$NOREST" = 0 ] || [ "$ICECAST" = 1 ]; then   # an Icecast restart forces the encoders to restart, as below
    SVC+=(playout playout-world playout-kids aircheck)
    # mixer: restarted only when its env file exists on the host (checked read-only; assumed in a dry run)
    if [ "${#DRY[@]}" -gt 0 ] || ssh "$HOST" "test -s $DEST/mixer-secrets/mixer.env"; then SVC+=(mixer); UP+=(mixer); fi
  fi
fi
if [ "$ICECAST" = 1 ]; then
  echo "!!! WARNING: Icecast WILL BE RESTARTED - ALL LISTENER CONNECTIONS WILL DROP (icecast.xml.template or icecast_entry.py changed) !!!" >&2
  if [ "${#DRY[@]}" -gt 0 ]; then :   # a dry run changes nothing; the receipt below records icecast_restart=true
  elif [ "$ALLOW_ICECAST" = 1 ]; then echo "--allow-icecast-restart given: continuing" >&2
  elif [ -t 0 ]; then
    read -r -p "Type 'yes' to restart Icecast and drop every listener: " ANS || ANS=""
    if [ "$ANS" = yes ]; then ALLOW_ICECAST=1; else echo "aborted: Icecast restart not confirmed, nothing was changed" >&2; exit 1; fi
  else echo "refusing: Icecast restart needs --allow-icecast-restart (or a terminal to confirm); nothing was changed" >&2; exit 1; fi
fi
IS_DRY=false; [ "${#DRY[@]}" -eq 0 ] || IS_DRY=true
IS_ICE=false; [ "$ICECAST" = 0 ] || IS_ICE=true
IS_OK=false; if [ "$ICECAST" = 1 ] && [ "$ALLOW_ICECAST" = 1 ]; then IS_OK=true; fi
RECEIPT=$(printf '{"ts":%s,"event":"deploy","dry_run":%s,"sha":%s,"dirty":%s,"operator":%s,"host":%s,"flags":%s,"services_restarted":%s,"icecast_restart":%s,"icecast_restart_approved":%s,"compose_up":%s}' \
  "$(jstr "$(date -u +%Y-%m-%dT%H:%M:%SZ)")" "$IS_DRY" "$(jstr "$SHA")" "$DIRTY" \
  "$(jstr "$(id -un 2>/dev/null || echo unknown)")" "$(jstr "$HOST")" "$(jarr ${FLAGS[@]+"${FLAGS[@]}"})" "$(jarr ${SVC[@]+"${SVC[@]}"})" \
  "$IS_ICE" "$IS_OK" "$(jarr ${UP[@]+"${UP[@]}"})")
echo "deploy receipt: $RECEIPT"
if [ "${#DRY[@]}" -eq 0 ]; then
  RLOG="${PATEFONA_RECEIPT_LOG:-$APP/.deploy-receipts/deploys.jsonl}"
  { mkdir -p "$(dirname "$RLOG")" && printf '%s\n' "$RECEIPT" >> "$RLOG"; } || echo "warning: could not write local receipt $RLOG" >&2
  printf '%s\n' "$RECEIPT" | ssh "$HOST" "mkdir -p $DEST/receipts && cat >> $DEST/receipts/deploys.jsonl" \
    || echo "warning: could not upload the receipt to $HOST:$DEST/receipts/deploys.jsonl (local copy: $RLOG)" >&2
fi

# the scheduler appends schedule days on the host: keep it from writing while the local build lands
[ "${#DRY[@]}" -gt 0 ] || ssh "$HOST" "cd $DEST/deploy && docker compose stop scheduler" || true
# site/ is additive by default: the host keeps historical content-addressed bundles, tavrem/, press/, and
# generated data that the public tree does not carry. A 2026-12-08 --delete wiped those; deletion is now
# opt-in via --prune-site, which still excludes the host-owned set above.
SITE_SYNC=("${P[@]}" "${HOST_OWNED[@]}")
if [ "$PRUNE_SITE" = 1 ]; then SITE_SYNC=("${R[@]}" "${HOST_OWNED[@]}"); fi
if [ "$SITE_UI" = 1 ]; then
  "${SITE_SYNC[@]}" --exclude 'test_*.mjs' --exclude 'tools/' "$APP/site/" "$HOST:$DEST/site/"
else
  # Transfer the directory itself so /data/... exclusions stay anchored at the site root.
  "${SITE_SYNC[@]}" "$APP/site/data" "$HOST:$DEST/site/"
  [ -d "$APP/site/jingles" ] && "${P[@]}" "$APP/site/jingles/" "$HOST:$DEST/site/jingles/"
fi
if [ "$SITE_ONLY" = 1 ]; then
  if [ "${#DRY[@]}" -gt 0 ]; then echo "dry run: site only, nothing started or restarted"; exit 0; fi
  ssh "$HOST" "cd $DEST/deploy && docker compose up -d web scheduler"
  echo "synced (site only). verify: curl -sI https://patefona.com"
  exit 0
fi
# radio tree is mandatory for a full sync: a missing library used to abort mid-run after the scheduler was stopped
[ -d "$APP/radio/library" ] || { echo "refusing: $APP/radio/library is missing (use --site-only for a UI/data-only deploy)" >&2; exit 1; }
# radio, in the order a running playout can live with: new files first (no --delete), then the catalog and
# code that name them, then the schedule that plays them, and only then drop files nothing refers to any more
"${P[@]}" "$APP/radio/library/" "$HOST:$DEST/radio/library/"
"${P[@]}" "$APP/radio/data/catalog.json" "$HOST:$DEST/radio/data/catalog.json"
[ -f "$APP/radio/data/catalog-kids.json" ] && "${P[@]}" "$APP/radio/data/catalog-kids.json" "$HOST:$DEST/radio/data/catalog-kids.json"
[ -f "$APP/radio/data/jingles-audio.json" ] && "${P[@]}" "$APP/radio/data/jingles-audio.json" "$HOST:$DEST/radio/data/jingles-audio.json"
# time marks (bells on :00 / :30, clock tick): station.json names their manifest, the rotator refuses without it
"${P[@]}" "$APP/radio/jingles/" "$HOST:$DEST/radio/jingles/"
# offline declicked audio: additive (${P[@]} without --delete) so host-only library78/ restorations survive syncs
if [ -d "$APP/radio/restored/files" ]; then
  [ "${#DRY[@]}" -gt 0 ] || ssh "$HOST" "mkdir -p $DEST/radio/restored/files"
  "${P[@]}" "$APP/radio/restored/files/" "$HOST:$DEST/radio/restored/files/"
  [ -f "$APP/radio/restored/restore.json" ] && "${P[@]}" "$APP/radio/restored/restore.json" "$HOST:$DEST/radio/restored/restore.json"
fi
[ -f "$APP/radio/station-kids.json" ] && "${P[@]}" "$APP/radio/station-kids.json" "$APP/radio/kids.py" "$HOST:$DEST/radio/"
# -i lists what changed: single-file bind mounts (nginx.conf) and icecast's config are read only at start
CHANGED=$("${P[@]}" -i "$APP/radio/station.json" "$APP/radio/playout.py" "$APP/radio/aircheck.py" "$APP/radio/icecast.xml.template" "$HOST:$DEST/radio/")
"${R[@]}" "$APP/radio/data/schedule/" "$HOST:$DEST/radio/data/schedule/"
if [ -d "$APP/radio/data/schedule-world" ]; then
  [ "${#DRY[@]}" -gt 0 ] || ssh "$HOST" "mkdir -p $DEST/radio/data/schedule-world"
  "${R[@]}" "$APP/radio/data/schedule-world/" "$HOST:$DEST/radio/data/schedule-world/"
fi
if [ -d "$APP/radio/data/schedule-kids" ]; then
  [ "${#DRY[@]}" -gt 0 ] || ssh "$HOST" "mkdir -p $DEST/radio/data/schedule-kids"
  "${R[@]}" "$APP/radio/data/schedule-kids/" "$HOST:$DEST/radio/data/schedule-kids/"
fi
"${R[@]}" "$APP/radio/library/" "$HOST:$DEST/radio/library/"
# the rotator, for the scheduler container that keeps both schedules ahead (deploy/schedule_keeper.py)
[ "${#DRY[@]}" -gt 0 ] || ssh "$HOST" "mkdir -p $DEST/rotator"
"${P[@]}" "$APP/rotator/rotator.py" "$APP/rotator/station.json" "$HOST:$DEST/rotator/"
CHANGED+=$'\n'$("${R[@]}" -i --exclude patefona.caddy --exclude mixer.env --exclude 'sync.sh.*' "$APP/deploy/" "$HOST:$DEST/deploy/")
printf '%s\n' "$CHANGED" | grep -E '^[<>c]' || true
[ "${#DRY[@]}" -gt 0 ] || ssh "$HOST" "mkdir -p $DEST/mixer-app/mixer $DEST/mixer-app/prompts/mixer $DEST/mixer-data"
# mixer: python sources (no tests, no cache, no eval) + the system prompt
"${R[@]}" --include='limits.py' --include='mcp_server.py' --include='mixer.py' --include='llm_client.py' --include='subscribe.py' --include='server.py' --exclude='*' "$APP/mixer/" "$HOST:$DEST/mixer-app/mixer/"
"${R[@]}" "$APP/prompts/mixer/" "$HOST:$DEST/mixer-app/prompts/mixer/"
if [ "${#DRY[@]}" -gt 0 ]; then echo "dry run: nothing started or restarted"; exit 0; fi

ssh "$HOST" "mkdir -p $DEST/archive && cd $DEST/deploy && docker compose up -d --build icecast web && docker compose up -d playout playout-world playout-kids aircheck scheduler"
if printf '%s\n' "$CHANGED" | grep -qE '^[<>c].* nginx\.conf$'; then ssh "$HOST" "cd $DEST/deploy && docker compose restart web"; fi
if printf '%s\n' "$CHANGED" | grep -qE '^[<>c].* (icecast\.xml\.template|icecast_entry\.py)$'; then
  if [ "$ALLOW_ICECAST" = 1 ]; then
    ssh "$HOST" "cd $DEST/deploy && docker compose restart icecast"; RESTART=1   # the encoder lost its server
  else echo "refusing to restart Icecast: it was not approved when the plan was made (files changed during the run); restart it by hand" >&2; fi
fi
if [ "$RESTART" = 1 ]; then ssh "$HOST" "cd $DEST/deploy && docker compose restart playout playout-world playout-kids aircheck"; fi
# (scheduler: stopped for the sync, started again by the `up -d` above)
if ssh "$HOST" "test -s $DEST/mixer-secrets/mixer.env"; then
  ssh "$HOST" "cd $DEST/deploy && docker compose up -d mixer"
  if [ "$RESTART" = 1 ]; then ssh "$HOST" "cd $DEST/deploy && docker compose restart mixer"; fi
else
  echo "mixer not started: create /srv/patefona/mixer-secrets/mixer.env (0600) on the host first" >&2
fi
ssh "$HOST" "cd $DEST/deploy && docker compose ps"
echo "synced. verify: curl -sI https://patefona.com ; curl -s --max-time 5 https://patefona.com/radio.mp3 | head -c 4096 | file -"
