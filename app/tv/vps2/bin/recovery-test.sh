#!/bin/sh
# Patefona TV: crash-recovery check. Kills the HLS ffmpeg, then the supervisor; both must come back.
set -u
age() { echo $(( $(date +%s) - $(stat -c %Y /srv/patefona-tv/www/tv/live.m3u8) )); }
P=$(pgrep -f "ffmpeg.*hls.progress")
echo "== kill -9 hls ffmpeg pid=$P"
kill -9 "$P"
sleep 8
journalctl -u patefona-tv --since "-10s" --no-pager -o cat | tail -n 3
echo "m3u8 age: $(age)s"
M=$(systemctl show -p MainPID --value patefona-tv)
echo "== kill -9 supervisor pid=$M (systemd Restart=always)"
kill -9 "$M"
sleep 12
systemctl show -p NRestarts -p ActiveState -p MainPID patefona-tv
pgrep -af "ffmpeg.*progress" | cut -c1-100
echo "m3u8 age: $(age)s"
tail -n 6 /srv/patefona-tv/www/tv/live.m3u8
