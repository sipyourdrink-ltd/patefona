#!/bin/sh
# Patefona TV: render ONE stream-ready segment (VPS2, /srv/patefona-tv/bin).
#
#   render_segment.sh fx    <film> <film_start_s> <track> <out.mp4> [max_s]   full "1948 TV" chain
#   render_segment.sh copy  <prerendered.mp4> <out.mp4>                       effects already baked: re-encode only
#   render_segment.sh frame <film> <t_s> <out.png>                            one frame through the look (tuning)
#
# Look = render_yt.sh chain (corner bug, scanlines, lens curve, blur, grain, vignette, cool tint, band-limited audio,
# loudnorm -14) with gentle deep-shadow lift + KVN-49 corner bug.
# Override for A/B via env:
#   LOOK_EQ, LOOK_CURVES (empty = off), SCAN_DARK (scanline mask darkness, 255 = none), BUG_PNG (empty = off)
# 1948 original: LOOK_EQ=eq=contrast=1.2:brightness=0.02:gamma=1.08 LOOK_CURVES= SCAN_DARK=165
#
# Output contract (every segment identical, so playout can concat with -c copy):
#   H.264 High@4.0, 960x720, 25 fps CFR, yuv420p, ~2.3 Mbps (maxrate 2.5M, bufsize 5M),
#   closed GOP 50 (keyframe every 2 s, no scenecut), no B-frames; AAC-LC 128k 48 kHz stereo; mp4 +faststart.
# Run it under nice/ionice (tv-render.py does that). Writes only <out>.
set -eu
W=960; H=720
LOOK_EQ=${LOOK_EQ-eq=contrast=1.2:brightness=0.02:gamma=1.08}
LOOK_CURVES=${LOOK_CURVES-curves=all='0/0.045 0.2/0.25 0.5/0.53 1/1',format=gray}
SCAN_DARK=${SCAN_DARK-165}
BUG_PNG=${BUG_PNG-/srv/patefona-tv/logos/corner-bug-a-960x720.png}
LOOK=$LOOK_EQ; [ -z "$LOOK_CURVES" ] || LOOK="$LOOK,$LOOK_CURVES"
ENC_V="-c:v libx264 -preset medium -profile:v high -level:v 4.0 -pix_fmt yuv420p -r 25 -fps_mode cfr \
 -b:v 2300k -maxrate 2500k -bufsize 5000k -g 50 -keyint_min 50 -sc_threshold 0 -bf 0 \
 -x264-params open-gop=0:rc-lookahead=25 -threads 2"
ENC_A="-c:a aac -b:a 128k -ar 48000 -ac 2"
MUX="-movflags +faststart -video_track_timescale 12800 -f mp4"
MASK=/srv/patefona-tv/scan960-$SCAN_DARK.png
[ -s "$MASK" ] || ffmpeg -hide_banner -nostdin -loglevel error -y -f lavfi -i "color=white:s=${W}x${H},format=gray" \
  -vf "geq=lum='if(eq(mod(Y\,3)\,2)\,$SCAN_DARK\,255)'" -frames:v 1 "$MASK"

# vchain <mask_idx> [bug_idx]: composite corner bug BEFORE grayscale/lens/scanlines so it bends with the CRT tube
vchain() {
  if [ -n "${2:-}" ]; then
    echo "[0:v]fps=25,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1[fit];\
[fit][$2:v]overlay=0:0:format=auto,format=gray,$LOOK,lenscorrection=k1=0.06:k2=0.015[g];\
[$1:v]format=gray[s];\
[g][s]blend=all_mode=multiply,format=yuv420p,gblur=sigma=0.8,noise=c0s=12:c0f=t,vignette=angle=PI/4.5,\
format=rgb24,colorchannelmixer=rr=0.88:gg=0.96:bb=1.06,format=yuv420p"
  else
    echo "[0:v]fps=25,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=gray,\
$LOOK,lenscorrection=k1=0.06:k2=0.015[g];\
[$1:v]format=gray[s];\
[g][s]blend=all_mode=multiply,format=yuv420p,gblur=sigma=0.8,noise=c0s=12:c0f=t,vignette=angle=PI/4.5,\
format=rgb24,colorchannelmixer=rr=0.88:gg=0.96:bb=1.06,format=yuv420p"
  fi
}

mode=$1; shift
case "$mode" in
copy)
  IN=$1; OUT=$2
  # shellcheck disable=SC2086
  ffmpeg -hide_banner -nostdin -loglevel error -y -i "$IN" -map 0:v:0 -map 0:a:0 \
    -vf "scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25" \
    $ENC_V $ENC_A $MUX "$OUT"
  ;;
frame)
  FILM=$1; T=$2; OUT=$3
  if [ -n "$BUG_PNG" ] && [ -s "$BUG_PNG" ]; then
    ffmpeg -hide_banner -nostdin -loglevel error -y -ss "$T" -i "$FILM" -loop 1 -i "$MASK" -loop 1 -i "$BUG_PNG" \
      -filter_complex "$(vchain 1 2)[v]" -map "[v]" -frames:v 1 "$OUT"
  else
    ffmpeg -hide_banner -nostdin -loglevel error -y -ss "$T" -i "$FILM" -loop 1 -i "$MASK" \
      -filter_complex "$(vchain 1)[v]" -map "[v]" -frames:v 1 "$OUT"
  fi
  ;;
fx)
  FILM=$1; SS=$2; TRACK=$3; OUT=$4; MAX=${5:-}
  D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$TRACK")
  D=$(python3 -c "d=float('$D'); m='$MAX'; print(round(min(d, float(m)) if m else d, 2))")
  FO=$(python3 -c "print(round($D-2,2))")
  if [ -n "$BUG_PNG" ] && [ -s "$BUG_PNG" ]; then
    # shellcheck disable=SC2086
    ffmpeg -hide_banner -nostdin -loglevel error -y -ss "$SS" -i "$FILM" -i "$TRACK" -loop 1 -i "$MASK" -loop 1 -i "$BUG_PNG" -t "$D" \
      -filter_complex "$(vchain 2 3),fade=t=in:st=0:d=1.5,fade=t=out:st=${FO}:d=2[v];\
[1:a]aresample=176400,highpass=f=90,lowpass=f=7000,volume=-6dB,asoftclip=type=tanh,volume=5dB,aresample=48000,\
loudnorm=I=-14:TP=-1.5:LRA=11,afade=t=in:st=0:d=1,afade=t=out:st=${FO}:d=2[a]" \
      -map "[v]" -map "[a]" $ENC_V $ENC_A $MUX "$OUT"
  else
    # shellcheck disable=SC2086
    ffmpeg -hide_banner -nostdin -loglevel error -y -ss "$SS" -i "$FILM" -i "$TRACK" -loop 1 -i "$MASK" -t "$D" \
      -filter_complex "$(vchain 2),fade=t=in:st=0:d=1.5,fade=t=out:st=${FO}:d=2[v];\
[1:a]aresample=176400,highpass=f=90,lowpass=f=7000,volume=-6dB,asoftclip=type=tanh,volume=5dB,aresample=48000,\
loudnorm=I=-14:TP=-1.5:LRA=11,afade=t=in:st=0:d=1,afade=t=out:st=${FO}:d=2[a]" \
      -map "[v]" -map "[a]" $ENC_V $ENC_A $MUX "$OUT"
  fi
  ;;
*) echo "usage: $0 fx <film> <ss> <track> <out.mp4> [max_s] | copy <in.mp4> <out.mp4> | frame <film> <t> <out.png>" >&2; exit 2 ;;
esac
