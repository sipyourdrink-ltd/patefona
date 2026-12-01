#!/bin/sh
# Render one "1948" (KVN-49) test video for YouTube: PD film + PD/CC radio track, effects baked in.
# usage: render_yt.sh <film> <film_start_s> <track> <out.mp4>
set -eu
FILM=$1; SS=$2; TRACK=$3; OUT=$4
W=960; H=720
MASK=/srv/tvtest/scan960.png
[ -s "$MASK" ] || ffmpeg -hide_banner -loglevel error -y -f lavfi -i "color=white:s=${W}x${H},format=gray" \
  -vf "geq=lum='if(eq(mod(Y\,3)\,2)\,165\,255)'" -frames:v 1 "$MASK"
D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$TRACK")
D=$(python3 -c "print(round(float('$D'),2))")
FO=$(python3 -c "print(round($D-2,2))")
ffmpeg -hide_banner -loglevel error -y -ss "$SS" -i "$FILM" -i "$TRACK" -loop 1 -i "$MASK" -t "$D" \
  -filter_complex "\
[0:v]fps=25,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=gray,\
eq=contrast=1.2:brightness=0.02:gamma=1.08,lenscorrection=k1=0.06:k2=0.015[g];\
[2:v]format=gray[s];\
[g][s]blend=all_mode=multiply,format=yuv420p,gblur=sigma=0.8,noise=c0s=12:c0f=t,vignette=angle=PI/4.5,\
format=rgb24,colorchannelmixer=rr=0.88:gg=0.96:bb=1.06,format=yuv420p,\
fade=t=in:st=0:d=1.5,fade=t=out:st=${FO}:d=2[v];\
[1:a]aresample=176400,highpass=f=90,lowpass=f=7000,volume=-6dB,asoftclip=type=tanh,volume=5dB,aresample=48000,\
loudnorm=I=-14:TP=-1.5:LRA=11,afade=t=in:st=0:d=1,afade=t=out:st=${FO}:d=2[a]" \
  -map "[v]" -map "[a]" -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -r 25 \
  -c:a aac -b:a 192k -ar 48000 -movflags +faststart "$OUT"
# contact sheet: 6 frames across the video, to check for restorer logos before upload
ffmpeg -hide_banner -loglevel error -y -i "$OUT" \
  -vf "fps=6/${D},scale=320:240,tile=3x2" -frames:v 1 "${OUT%.mp4}-sheet.png"
ls -la "$OUT" "${OUT%.mp4}-sheet.png"
