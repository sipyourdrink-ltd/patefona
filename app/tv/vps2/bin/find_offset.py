#!/usr/bin/env python3
"""Find the film start offset (-ss) used for an already rendered 1948 video.
usage: find_offset.py <rendered.mp4> <film> [fps=5]
Compares a centre crop (grey, 32x24, normalised) of rendered frames at fixed times with the film
sampled at <fps>; prints the best offset and its mean correlation. stdlib only."""
import subprocess
import sys
from array import array
from math import sqrt

W, H = 32, 24
CHAIN = ("scale=960:720:force_original_aspect_ratio=decrease,pad=960:720:(ow-iw)/2:(oh-ih)/2,"
         "crop=576:432,scale=%d:%d,format=gray" % (W, H))
TIMES = [20, 45, 70, 95, 120, 150]


def frames(args):
    raw = subprocess.run(["nice", "-n", "19", "ffmpeg", "-v", "error", "-threads", "2"] + args +
                         ["-f", "rawvideo", "-pix_fmt", "gray", "-"], capture_output=True, check=True).stdout
    n = W * H
    return [norm(raw[i:i + n]) for i in range(0, len(raw) - n + 1, n)]


def norm(b):
    a = array("d", array("B", b))  # array("d", bytes) would reinterpret raw bytes as doubles
    m = sum(a) / len(a)
    a = array("d", (x - m for x in a))
    s = sqrt(sum(x * x for x in a)) or 1.0
    return array("d", (x / s for x in a))


def corr(a, b):
    return sum(x * y for x, y in zip(a, b))


def main():
    rendered, film = sys.argv[1], sys.argv[2]
    fps = float(sys.argv[3]) if len(sys.argv) > 3 else 5.0
    tgt = []
    for t in TIMES:
        f = frames(["-ss", str(t), "-i", rendered, "-frames:v", "1", "-vf", CHAIN])
        if f:
            tgt.append((t, f[0]))
    src = frames(["-i", film, "-vf", "fps=%g,%s" % (fps, CHAIN)])
    best = (-2.0, None)
    for k in range(len(src)):
        ss = k / fps
        sc, n = 0.0, 0
        for t, f in tgt:
            j = round((ss + t) * fps)
            if j >= len(src):
                break
            sc += corr(f, src[j])
            n += 1
        if n == len(tgt):
            sc /= n
            if sc > best[0]:
                best = (sc, ss)
    print("best_ss=%.2f corr=%.3f frames=%d" % (best[1], best[0], len(src)))


if __name__ == "__main__":
    main()
