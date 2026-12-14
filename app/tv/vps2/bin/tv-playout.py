#!/usr/bin/env python3
"""Patefona TV playout supervisor (VPS2, patefona-tv.service).

One ffmpeg per enabled output, each `-re -f concat -c copy` over the ready segments:
  hls -> /srv/patefona-tv/www/tv/live.m3u8 (served by nginx at /tv/)
  yt  -> RTMP to YouTube; only when /etc/patefona-tv/yt.env exists (root, 0600) with YT_STREAM_KEY
Outputs are independent: one failing/restarting never touches the other.
Which outputs run is read every second from /etc/patefona-tv/state.json (written by tvctl.py / tvswitch.sh).
SIGHUP restarts the yt output (re-reads yt.env). SIGTERM stops everything.
"""
import json
import os
import re
import signal
import subprocess
import threading
import time

BASE = "/srv/patefona-tv"
CONF = os.environ.get("PATEFONA_TV_CONF", "/etc/patefona-tv")
STATE = os.path.join(CONF, "state.json")
YT_ENV = os.path.join(CONF, "yt.env")
PLAYLIST = os.path.join(BASE, "playlist.json")
SEG = os.path.join(BASE, "segments")
RUN = os.path.join(BASE, "run")
HLS_DIR = os.path.join(BASE, "www", "tv")
LIST_SECONDS = 6 * 3600          # one ffmpeg run = ~6 h of air, then a fresh list (picks up new segments)
STALL_SECONDS = 30               # no ffmpeg progress for this long -> kill + restart
OUTPUTS = ("hls", "yt")


def log(msg):
    print(msg, flush=True)


def read_json(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def write_json_atomic(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f, indent=1)
    os.replace(tmp, path)


def yt_config():
    """Return (url, key) or (None, reason). Fails closed on a world/group-readable env file."""
    try:
        st = os.stat(YT_ENV)
    except FileNotFoundError:
        return None, "yt.env missing"
    if st.st_uid != 0 or st.st_mode & 0o077:
        return None, "yt.env must be owned by root with mode 0600"
    env = {}
    with open(YT_ENV) as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    key = env.get("YT_STREAM_KEY", "")
    if not key:
        return None, "YT_STREAM_KEY empty"
    url = env.get("YT_RTMP_URL", "rtmp://a.rtmp.youtube.com/live2").rstrip("/")
    return (url, key), None


def ready_segments():
    """Playlist order, only items whose segment is rendered: [(id, title, duration, path)]."""
    items = read_json(PLAYLIST, {"items": []}).get("items", [])
    out = []
    for it in items:
        path = os.path.join(SEG, it["id"] + ".mp4")
        meta = read_json(os.path.join(SEG, it["id"] + ".json"), None)
        if meta and os.path.exists(path):
            out.append((it["id"], it.get("title", it["id"]), float(meta["duration"]), path))
    return out


class Output:
    def __init__(self, name):
        self.name = name
        self.proc = None
        self.next_start = 0.0
        self.backoff = 2
        self.started = 0.0
        self.seq = []            # [(id, title, duration, path)] in air order for the current run
        self.resume_id = read_json(os.path.join(RUN, name + ".resume.json"), {}).get("id")  # next run starts here
        self.next_resume = None
        self.built_ids = []
        self.pending_rebuild = None   # seq index on air when a playlist change was noticed
        self.restarts = 0
        self.secret = None
        self.last_now = None
        self.last_reason = None

    # ---- list + command ----
    def build_list(self):
        ready = ready_segments()
        if not ready:
            return None
        ids = [r[0] for r in ready]
        self.built_ids = ids
        self.pending_rebuild = None
        i = ids.index(self.resume_id) if self.resume_id in ids else 0
        seq, total = [], 0.0
        while total < LIST_SECONDS:
            seq.append(ready[i % len(ready)])
            total += ready[i % len(ready)][2]
            i += 1
        # end the run on a full item; next run continues with the following one
        self.next_resume = ready[i % len(ready)][0]
        path = os.path.join(RUN, self.name + ".ffconcat")
        with open(path + ".tmp", "w") as f:
            f.write("ffconcat version 1.0\n")
            for _id, _t, _d, p in seq:
                f.write("file '%s'\n" % p.replace("'", "'\\''"))
        os.replace(path + ".tmp", path)
        self.seq = seq
        return path

    def command(self, listfile):
        head = ["ffmpeg", "-hide_banner", "-nostdin", "-loglevel", "warning",
                "-progress", os.path.join(RUN, self.name + ".progress"), "-stats_period", "2",
                "-re", "-f", "concat", "-safe", "0", "-i", listfile]
        if self.name == "hls":
            hls_opts = [
                "-f", "hls", "-hls_time", "4", "-hls_list_size", "6", "-hls_delete_threshold", "2",
                "-hls_flags", "delete_segments+append_list+discont_start+temp_file+independent_segments",
                "-hls_segment_type", "mpegts",
            ]
            return head + [
                "-map", "0:v:0", "-map", "0:a:0", "-c", "copy", *hls_opts,
                "-hls_segment_filename", os.path.join(HLS_DIR, "live%07d.ts"),
                os.path.join(HLS_DIR, "live.m3u8"),
                "-map", "0:a:0", "-vn", "-c:a", "copy", *hls_opts,
                "-hls_segment_filename", os.path.join(HLS_DIR, "audio%07d.ts"),
                os.path.join(HLS_DIR, "audio.m3u8"),
            ]
        cfg, why = yt_config()
        if not cfg:
            raise RuntimeError(why)
        url, key = cfg
        self.secret = key
        return head + ["-map", "0:v:0", "-map", "0:a:0", "-c", "copy",
                       "-f", "flv", "-flvflags", "no_duration_filesize", "-rtmp_live", "live",
                       url + "/" + key]

    def redact(self, s):
        return s.replace(self.secret, "<key>") if self.secret else s

    # ---- lifecycle ----
    def start(self):
        listfile = self.build_list()
        if not listfile:
            self.fail_later("no rendered segments yet", 30)
            return
        try:
            cmd = self.command(listfile)
        except RuntimeError as e:
            self.fail_later(str(e), 30)
            return
        prog = os.path.join(RUN, self.name + ".progress")
        open(prog, "w").close()
        self.proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                     stderr=subprocess.PIPE, text=True, errors="replace")
        self.started = time.time()
        self.last_now = None
        threading.Thread(target=self._pump, args=(self.proc,), daemon=True).start()
        log(f"[{self.name}] start pid={self.proc.pid} items={len(self.seq)} first={self.seq[0][0]}")

    def _pump(self, proc):
        for line in proc.stderr:
            line = line.rstrip()
            if line:
                log(f"[{self.name}] ffmpeg: {self.redact(line)}")

    def fail_later(self, reason, delay):
        if reason != self.last_reason:
            log(f"[{self.name}] not started: {reason}; retry every {delay}s")
            self.last_reason = reason
        self.next_start = time.time() + delay

    def position(self):
        """(index in seq, item) currently on air, from wall-clock elapsed (-re => real time)."""
        el = time.time() - self.started
        acc = 0.0
        for idx, item in enumerate(self.seq):
            acc += item[2]
            if el < acc:
                return idx, item
        if not self.seq:
            return None, None
        return len(self.seq) - 1, self.seq[-1]

    def reap(self):
        rc = self.proc.poll()
        if rc is None:
            return
        ran = time.time() - self.started
        if rc == 0:
            self.resume_id = self.next_resume
            self.next_start = time.time()
            self.backoff = 2
            log(f"[{self.name}] list finished after {ran:.0f}s; next run starts at {self.resume_id}")
        else:
            _idx, item = self.position()
            self.resume_id = item[0] if item else None
            if ran > 60:
                self.backoff = 2
            self.next_start = time.time() + self.backoff
            log(f"[{self.name}] ffmpeg exited rc={rc} after {ran:.0f}s; restart in {self.backoff}s at {self.resume_id}")
            self.backoff = min(self.backoff * 2, 60)
        self.proc = None
        self.restarts += 1

    def watchdog(self):
        prog = os.path.join(RUN, self.name + ".progress")
        try:
            age = time.time() - os.path.getmtime(prog)
        except OSError:
            age = 0
        if time.time() - self.started > STALL_SECONDS and age > STALL_SECONDS:
            log(f"[{self.name}] stalled ({age:.0f}s without progress); killing")
            self.proc.kill()

    def maybe_rebuild(self, ready_ids):
        """Playlist/segments changed: restart at the next item boundary (items fade from/to black,
        so the ~1 s reconnect lands on black). Replays at most ~2 s of the new item's fade-in."""
        if ready_ids == self.built_ids or not self.seq:
            self.pending_rebuild = None
            return
        idx, item = self.position()
        if self.pending_rebuild is None:
            self.pending_rebuild = idx
            log(f"[{self.name}] playlist changed; switching at next item boundary")
            return
        into = (time.time() - self.started) - sum(d for _i, _t, d, _p in self.seq[:idx])
        if idx != self.pending_rebuild and into < 3:
            prev = self.seq[idx - 1][0] if idx > 0 else None
            nxt = ready_ids[(ready_ids.index(prev) + 1) % len(ready_ids)] if prev in ready_ids else item[0]
            self.stop(f"apply playlist change, continue with {nxt}")
            self.resume_id = nxt
            self.next_start = 0

    def stop(self, why):
        if not self.proc:
            return
        log(f"[{self.name}] stop: {why}")
        _idx, item = self.position()
        self.resume_id = item[0] if item else None
        self.proc.terminate()
        try:
            self.proc.wait(5)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()
        self.proc = None

    def status(self):
        st = {"running": bool(self.proc), "restarts": self.restarts}
        if self.proc:
            idx, item = self.position()
            st.update(pid=self.proc.pid, since=int(self.started), now=item[0] if item else None)
        elif self.last_reason:
            st["reason"] = self.last_reason
        return st


def clean_hls():
    for name in os.listdir(HLS_DIR):
        if (name.startswith("live") or name.startswith("audio")) and re.search(r"\.(ts|aac|m3u8|tmp)$", name):
            try:
                os.unlink(os.path.join(HLS_DIR, name))
            except OSError:
                pass


def write_m3u_files():
    """Static .m3u playlists for VLC, Sonos, cafes, and external players."""
    playlists = {
        "patefona-tv.m3u": (
            "#EXTM3U\n"
            "#EXTINF:-1,Patefona · EMPTY-V: 1948 (Video + Tube Audio)\n"
            "https://tv.patefona.com/tv/live.m3u8\n"
        ),
        "patefona-tv-audio.m3u": (
            "#EXTM3U\n"
            "#EXTINF:-1,Patefona · EMPTY-V: 1948 (Audio Only)\n"
            "https://tv.patefona.com/tv/audio.m3u8\n"
        ),
        "patefona-streams.m3u": (
            "#EXTM3U\n"
            "#EXTINF:-1,Patefona · Radio (Valve / Ламповый)\n"
            "https://patefona.com/radio-warm.mp3\n"
            "#EXTINF:-1,Patefona · Radio (Clean / Чистый)\n"
            "https://patefona.com/radio.mp3\n"
            "#EXTINF:-1,Patefona · Radio (World PD <=1925 — Cafes & Worldwide, Valve)\n"
            "https://patefona.com/radio-world-warm.mp3\n"
            "#EXTINF:-1,Patefona · Radio (World PD <=1925 — Cafes & Worldwide, Clean)\n"
            "https://patefona.com/radio-world.mp3\n"
            "#EXTINF:-1,Patefona · Music Box 0+ (Classical & Lullabies, Valve)\n"
            "https://patefona.com/radio-kids-warm.mp3\n"
            "#EXTINF:-1,Patefona · Music Box 0+ (Classical & Lullabies, Clean)\n"
            "https://patefona.com/radio-kids.mp3\n"
            "#EXTINF:-1,Patefona · EMPTY-V: 1948 (Audio Only AAC 128k)\n"
            "https://tv.patefona.com/tv/audio.m3u8\n"
            "#EXTINF:-1,Patefona · EMPTY-V: 1948 (Video 960x720 + Tube Audio)\n"
            "https://tv.patefona.com/tv/live.m3u8\n"
        ),
    }
    for fname, body in playlists.items():
        tmp = os.path.join(HLS_DIR, fname + ".tmp")
        with open(tmp, "w") as f:
            f.write(body)
        os.replace(tmp, os.path.join(HLS_DIR, fname))


def main():
    os.makedirs(RUN, exist_ok=True)
    os.makedirs(HLS_DIR, exist_ok=True)
    write_m3u_files()
    outs = {n: Output(n) for n in OUTPUTS}
    flags = {"stop": False, "hup": False}
    signal.signal(signal.SIGTERM, lambda *_: flags.update(stop=True))
    signal.signal(signal.SIGINT, lambda *_: flags.update(stop=True))
    signal.signal(signal.SIGHUP, lambda *_: flags.update(hup=True))
    log("patefona-tv playout supervisor up")
    last_status = last_scan = 0.0
    ready_ids = None
    while not flags["stop"]:
        if time.time() - last_scan > 10:
            last_scan = time.time()
            ready_ids = [r[0] for r in ready_segments()]
        state = read_json(STATE, {"outputs": ["hls"]})
        desired = set(state.get("outputs", [])) & set(OUTPUTS)
        if flags["hup"]:
            flags["hup"] = False
            outs["yt"].stop("SIGHUP (reload yt.env)")
            outs["yt"].next_start = 0
            outs["yt"].last_reason = None
        for name, o in outs.items():
            if o.proc:
                o.reap()
            if name in desired:
                if o.proc:
                    o.watchdog()
                    if ready_ids is not None:
                        o.maybe_rebuild(ready_ids)
                if not o.proc and time.time() >= o.next_start:
                    o.start()
            else:
                if o.proc:
                    o.stop("disabled in state.json")
                    if name == "hls":
                        clean_hls()
                elif name == "hls" and os.path.exists(os.path.join(HLS_DIR, "live.m3u8")):
                    clean_hls()
                o.last_reason = None
        if time.time() - last_status > 5:
            last_status = time.time()
            for n, o in outs.items():  # survive service restarts: resume at the item on air
                if o.proc:
                    _i, item = o.position()
                    if item and item[0] != getattr(o, "saved_resume", None):
                        o.saved_resume = item[0]
                        write_json_atomic(os.path.join(RUN, n + ".resume.json"), {"id": item[0]})
            st = {"updated": int(time.time()), "desired": sorted(desired),
                  "outputs": {n: o.status() for n, o in outs.items()}}
            write_json_atomic(os.path.join(RUN, "status.json"), st)
            h = outs["hls"]
            if h.proc:
                _i, item = h.position()
                if item and item[0] != h.last_now:
                    h.last_now = item[0]
                    write_json_atomic(os.path.join(HLS_DIR, "now.json"),
                                      {"id": item[0], "title": item[1], "duration": round(item[2], 1)})
        time.sleep(1)
    for o in outs.values():
        o.stop("supervisor shutdown")
    log("patefona-tv playout supervisor down")


if __name__ == "__main__":
    main()
