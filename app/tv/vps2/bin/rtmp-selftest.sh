#!/bin/sh
# Patefona TV: test the REAL yt code path of patefona-tv.service against a local RTMP sink.
# No YouTube involved. Refuses to run if a real /etc/patefona-tv/yt.env exists.
#  1. throwaway receiver: ffmpeg -listen 1 rtmp://127.0.0.1:1935/live/selftest (records 20 s)
#  2. temporary yt.env -> 127.0.0.1, mode both  => supervisor starts the yt output
#  3. receiver exits after 20 s => yt output fails and backs off; HLS must keep updating
#  4. cleanup: yt.env removed, previous mode restored
set -eu
B=/srv/patefona-tv; C=/etc/patefona-tv; R=$B/run
[ ! -e $C/yt.env ] || { echo "real yt.env present; refusing" >&2; exit 1; }
PREV=$(python3 -c "import json;print(json.load(open('$C/state.json'))['mode'])")
SINK=$R/rtmp-sink.flv
ffmpeg -hide_banner -nostdin -loglevel error -y -listen 1 -timeout 60 -f flv -i rtmp://127.0.0.1:1935/live/selftest \
  -t 20 -c copy "$SINK" > $R/rtmp-sink.log 2>&1 &
SPID=$!
sleep 1
umask 077
printf 'YT_RTMP_URL=rtmp://127.0.0.1:1935/live\nYT_STREAM_KEY=selftest\n' > $C/yt.env
umask 022
T0=$(date +%s)
$B/bin/tvctl.py set both > /dev/null
wait $SPID || true
echo "== sink: received file"
ffprobe -v error -show_entries stream=codec_name,width,height,sample_rate,channels:format=duration,size -of compact "$SINK"
sleep 8
echo "== supervisor log since test start"
journalctl -u patefona-tv --since "@$T0" --no-pager -o cat | grep -v '^$' | tail -n 12
echo "== HLS still live after yt failure (m3u8 age, s):"
echo $(( $(date +%s) - $(stat -c %Y $B/www/tv/live.m3u8) ))
echo "== ps (yt key must show as 'selftest' only, real keys would be visible to root only):"
ps -eo pid,pcpu,rss,args | grep '[f]fmpeg.*concat' | cut -c1-160
rm -f $C/yt.env
$B/bin/tvctl.py set "$PREV" > /dev/null
systemctl reload patefona-tv.service
sleep 2
echo "== cleanup: yt.env present? $( [ -e $C/yt.env ] && echo YES || echo no ), mode=$PREV"
