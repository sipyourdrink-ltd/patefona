#!/usr/bin/env python3
"""Patefona TV offline render queue (VPS2).

Reads /srv/patefona-tv/playlist.json and renders every item that has no segment yet into
/srv/patefona-tv/segments/<id>.mp4 (+ <id>.json metadata, <id>-sheet.png contact sheet).
One render at a time (flock), nice 19 + ionice idle, skips the run when MemAvailable is low.
A failed item gets <id>.failed (with the log tail) and is skipped until that file is removed.

Run by patefona-tv-render.timer; safe to run by hand: tv-render.py [--dry-run]
"""
import fcntl
import json
import os
import subprocess
import sys
import time
import zlib

BASE = "/srv/patefona-tv"
PLAYLIST = os.path.join(BASE, "playlist.json")
SEG = os.path.join(BASE, "segments")
RUN = os.path.join(BASE, "run")
BIN = os.path.join(BASE, "bin")
MIN_AVAIL_MB = int(os.environ.get("PATEFONA_TV_MIN_AVAIL_MB", "500"))
# Bump when render_segment.sh's look changes: fx segments with another look are re-rendered and replaced
# atomically (playout keeps airing the old file until the new one lands).
LOOK = "1948-lift1-bug1"  # deep-shadow lift + KVN-49 corner bug (Variant A + 1-in-7 Variant B)
EXPECT = {"h264": (960, 720), "aac": (48000, 2)}


def item_look(item):
    """An optional explicit revision invalidates a prepared clip's cached segment."""
    if item.get("source") != "prerendered":
        return LOOK
    revision = item.get("render_revision")
    if revision is None:
        return "baked"
    if not isinstance(revision, str) or not revision.strip():
        raise ValueError("prerendered render_revision must be a non-empty string")
    return "baked:" + revision


def log(msg):
    print(time.strftime("%Y-%m-%dT%H:%M:%S"), msg, flush=True)


def mem_available_mb():
    with open("/proc/meminfo") as f:
        for line in f:
            if line.startswith("MemAvailable:"):
                return int(line.split()[1]) // 1024
    return 0


def probe(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries",
         "stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels:format=duration,bit_rate",
         "-of", "json", path], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def validate(info):
    v = [s for s in info["streams"] if s["codec_type"] == "video"]
    a = [s for s in info["streams"] if s["codec_type"] == "audio"]
    if len(v) != 1 or len(a) != 1:
        return "need exactly 1 video + 1 audio stream"
    v, a = v[0], a[0]
    if v["codec_name"] != "h264" or (v["width"], v["height"]) != EXPECT["h264"] or v["r_frame_rate"] != "25/1":
        return f"bad video {v}"
    if a["codec_name"] != "aac" or (int(a["sample_rate"]), a["channels"]) != EXPECT["aac"]:
        return f"bad audio {a}"
    if float(info["format"]["duration"]) < 10:
        return "too short"
    return None


def render(item):
    iid = item["id"]
    out = os.path.join(SEG, iid + ".mp4")
    part = os.path.join(SEG, "." + iid + ".part.mp4")
    logf = os.path.join(RUN, f"render-{iid}.log")
    nice = ["nice", "-n", "19", "ionice", "-c", "3"]
    if item.get("source") == "prerendered":
        cmd = nice + ["sh", os.path.join(BIN, "render_segment.sh"), "copy", item["video"], part]
    else:
        cmd = nice + ["sh", os.path.join(BIN, "render_segment.sh"), "fx",
                      item["film"], str(item.get("film_ss", 0)), item["track"], part]
    log(f"render {iid}: start ({item.get('source', 'fx')})")
    use_bug_b = iid.startswith(("ssc-", "ident-ssc-")) or (zlib.crc32(iid.encode()) % 7 == 0)
    env = {
        **os.environ,
        "BUG_PNG": f"{BASE}/logos/corner-bug-{'b' if use_bug_b else 'a'}-960x720.png",
    }
    t0 = time.time()
    with open(logf, "w") as lf:
        rc = subprocess.run(cmd, env=env, stdout=lf, stderr=subprocess.STDOUT).returncode
    took = time.time() - t0
    err = None
    if rc != 0:
        err = f"ffmpeg rc={rc}"
    else:
        try:
            info = probe(part)
            err = validate(info)
        except Exception as e:  # noqa: BLE001
            err = f"probe failed: {e}"
    if err:
        tail = open(logf).read()[-2000:]
        with open(os.path.join(SEG, iid + ".failed"), "w") as f:
            f.write(f"{err}\n{tail}\n")
        if os.path.exists(part):
            os.unlink(part)
        log(f"render {iid}: FAILED {err}")
        return False
    dur = float(info["format"]["duration"])
    meta = {"id": iid, "title": item.get("title", iid), "duration": dur,
            "look": item_look(item),
            "bit_rate": int(info["format"].get("bit_rate", 0)), "render_s": round(took, 1),
            "speed_x": round(dur / took, 2) if took else None,
            "rendered": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "item": item}
    os.replace(part, out)
    with open(os.path.join(SEG, iid + ".json"), "w") as f:
        json.dump(meta, f, indent=1)
    # contact sheet: 6 frames, check for restorer logos before it goes on air
    subprocess.run(nice + ["ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-i", out,
                           "-vf", f"fps=6/{dur:.2f},scale=320:240,tile=3x2", "-frames:v", "1",
                           os.path.join(SEG, iid + "-sheet.png")])
    log(f"render {iid}: ok {dur:.1f}s in {took:.0f}s (x{meta['speed_x']}), {meta['bit_rate']//1000} kb/s")
    return True


def main():
    dry = "--dry-run" in sys.argv
    os.makedirs(SEG, exist_ok=True)
    os.makedirs(RUN, exist_ok=True)
    lock = open(os.path.join(RUN, "render.lock"), "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        log("another render is running; exit")
        return 0
    items = json.load(open(PLAYLIST))["items"]
    def state(i):
        if os.path.exists(os.path.join(SEG, i["id"] + ".failed")):
            return "failed"
        if not os.path.exists(os.path.join(SEG, i["id"] + ".mp4")):
            return "missing"
        want = item_look(i)
        try:
            have = json.load(open(os.path.join(SEG, i["id"] + ".json"))).get("look")
        except (OSError, ValueError):
            have = None
        return "ok" if have == want else "stale"
    st = {i["id"]: state(i) for i in items}
    # fill the air first (missing), then refresh segments rendered with an older look (stale)
    todo = [i for i in items if st[i["id"]] == "missing"] + [i for i in items if st[i["id"]] == "stale"]
    log(f"queue: {len(todo)} to render of {len(items)} "
        f"(missing {list(st.values()).count('missing')}, stale look {list(st.values()).count('stale')})")
    for item in todo:
        if dry:
            log(f"would render {item['id']}")
            continue
        avail = mem_available_mb()
        if avail < MIN_AVAIL_MB:
            log(f"MemAvailable {avail} MB < {MIN_AVAIL_MB} MB; stop, retry on next timer tick")
            return 0
        render(item)
    return 0


if __name__ == "__main__":
    sys.exit(main())
