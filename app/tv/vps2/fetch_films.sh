#!/bin/sh
# Download three public-domain films from Wikimedia Commons into /srv/tvtest/src (VPS2).
set -eu
cd /srv/tvtest/src
UA="patefona-research/0.1"
get() { [ -s "$1" ] || curl -sS -L --retry 3 -A "$UA" -o "$1" "$2"; ls -la "$1"; }
get train1903.webm "https://upload.wikimedia.org/wikipedia/commons/$(python3 -c 'import hashlib;n="The_Great_Train_Robbery_(1903).webm";h=hashlib.md5(n.encode()).hexdigest();print(h[0]+"/"+h[:2])')/The_Great_Train_Robbery_%281903%29.webm"
get moon1902.webm "https://upload.wikimedia.org/wikipedia/commons/6/6c/Le_Voyage_dans_la_lune_%28black_and_white%2C_1902%29.webm"
get market1906.webm "https://upload.wikimedia.org/wikipedia/commons/$(python3 -c 'import hashlib;n="A_Trip_Down_Market_Street_(Library_of_Congress_Print).webm";h=hashlib.md5(n.encode()).hexdigest();print(h[0]+"/"+h[:2])')/A_Trip_Down_Market_Street_%28Library_of_Congress_Print%29.webm"
for f in *.webm; do ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate -show_entries format=duration -of compact "$f" | head -2; done
