#!/bin/sh
# Patefona TV switch. Runs on the Mac (via ssh to VPS2) or directly on VPS2.
#   tvswitch.sh hls|yt|both|off [--yt-id VIDEO_ID] [--yt-channel UC...] [--force]
#   tvswitch.sh status
#   tvswitch.sh base https://tv.patefona.com     (after DNS + TLS are done)
# Prints the JSON the site must use and saves it to app/tv/tv.json (Mac side).
# The same JSON is live at <hls base>/tv/tv.json.
set -eu
HOST="${TV_SSH_HOST:?set TV_SSH_HOST to the SSH target for the TV origin}"
HERE=$(cd "$(dirname "$0")" && pwd)
CTL=/srv/patefona-tv/bin/tvctl.py

usage() { sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
[ $# -ge 1 ] || usage
for a in "$@"; do  # args go through ssh: allow only plain tokens
  case "$a" in *[!A-Za-z0-9_.:/-]*) echo "tvswitch: bad argument: $a" >&2; exit 2 ;; esac
done

if [ -x "$CTL" ]; then run() { "$CTL" "$@"; }; else run() { ssh "$HOST" "$CTL" "$@"; }; fi

case "$1" in
  hls|yt|both|off) json=$(run set "$@") ;;
  base) json=$(run "$@") ;;
  status) run status; exit 0 ;;
  *) usage ;;
esac
printf '%s\n' "$json"
[ -x "$CTL" ] || printf '%s\n' "$json" > "$HERE/tv.json"
