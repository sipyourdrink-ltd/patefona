#!/bin/sh
# Runs ON VPS2 as root, from the unpacked staging dir (deploy.sh copies it to /srv/patefona-tv/stage).
# Idempotent. Never touches yt.env or other nginx sites; never overwrites state.json / playlist.json.
set -eu
S=$(cd "$(dirname "$0")" && pwd)
B=/srv/patefona-tv
install -d -m 755 $B $B/bin $B/logos $B/segments $B/run $B/www $B/www/tv
install -d -m 755 /etc/patefona-tv
install -m 755 "$S"/bin/render_segment.sh "$S"/bin/tv-render.py "$S"/bin/tv-playout.py "$S"/bin/tvctl.py "$S"/bin/rtmp-selftest.sh \
  "$S"/bin/recovery-test.sh "$S"/bin/cpu-sample.sh "$S"/bin/tune-look.sh "$S"/bin/find_offset.py $B/bin/
for lg in "$S"/logos/*.png; do [ ! -f "$lg" ] || install -m 644 "$lg" $B/logos/; done
[ -s $B/playlist.json ] || install -m 644 "$S"/playlist.json $B/playlist.json
[ "${1:-}" = "--playlist" ] && install -m 644 "$S"/playlist.json $B/playlist.json
install -m 644 "$S"/systemd/patefona-tv.service "$S"/systemd/patefona-tv-render.service "$S"/systemd/patefona-tv-render.timer /etc/systemd/system/
NS=/etc/nginx/snippets/patefona-tv-locations.conf; NC=/etc/nginx/sites-available/patefona-tv.conf
for f in $NS $NC; do [ ! -e $f ] || cp -p $f $f.prev; done
install -m 644 "$S"/nginx/patefona-tv-locations.conf $NS
install -m 644 "$S"/nginx/patefona-tv.conf $NC
ln -sf $NC /etc/nginx/sites-enabled/patefona-tv.conf
if ! nginx -t; then  # never leave a broken config behind (certbot's deploy hook reloads nginx)
  for f in $NS $NC; do [ ! -e $f.prev ] || mv $f.prev $f; done
  echo "nginx -t failed; previous patefona-tv nginx config restored" >&2; exit 1
fi
systemctl reload nginx
[ -s /etc/patefona-tv/state.json ] || $B/bin/tvctl.py set hls >/dev/null
systemctl daemon-reload
systemctl enable --now patefona-tv-render.timer patefona-tv.service
systemctl restart patefona-tv.service
systemctl --no-pager --lines=0 status patefona-tv.service patefona-tv-render.timer | grep -E 'Loaded|Active'
