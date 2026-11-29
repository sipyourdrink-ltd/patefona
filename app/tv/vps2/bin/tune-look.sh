#!/bin/sh
# Patefona TV: A/B the look on one film frame. usage: tune-look.sh <film> <t_s> <outdir>
# Writes <variant>.png and prints luma stats (signalstats: YLOW=10th pct, YAVG, YHIGH=90th pct).
set -eu
FILM=$1; T=$2; O=$3
mkdir -p "$O"
R=/srv/patefona-tv/bin/render_segment.sh
OLD_EQ=eq=contrast=1.2:brightness=0.02:gamma=1.08
v() {  # name eq curves scan
  LOOK_EQ=$2 LOOK_CURVES=$3 SCAN_DARK=$4 nice -n 10 "$R" frame "$FILM" "$T" "$O/$1.png"
  printf '%-4s ' "$1"
  ffprobe -v error -f lavfi -i "movie=$O/$1.png,signalstats" -show_entries frame_tags=lavfi.signalstats.YMIN,lavfi.signalstats.YLOW,lavfi.signalstats.YAVG,lavfi.signalstats.YHIGH,lavfi.signalstats.YMAX -of csv=p=0
}
v old  "$OLD_EQ" "" 165
v sugA "eq=contrast=1.12:brightness=0.03:gamma=1.18" "" 165
v sugC "$OLD_EQ" "curves=all='0/0.04 0.25/0.31 0.5/0.55 1/0.97',format=gray" 165
v lift "$OLD_EQ" "curves=all='0/0.035 0.2/0.235 0.5/0.52 1/1',format=gray" 165
v lif2 "$OLD_EQ" "curves=all='0/0.03 0.15/0.18 0.4/0.42 1/1',format=gray" 172
v scan "$OLD_EQ" "" 180
v mid  "$OLD_EQ" "curves=all='0/0.045 0.2/0.25 0.5/0.53 1/1',format=gray" 165
