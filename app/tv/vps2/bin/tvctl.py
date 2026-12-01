#!/usr/bin/env python3
"""Patefona TV control (VPS2). Writes /etc/patefona-tv/state.json (read live by tv-playout.py)
and the site contract /srv/patefona-tv/www/tv/tv.json (served at /tv/tv.json). Prints tv.json.

  tvctl.py set hls|yt|both|off [--yt-id VIDEO_ID] [--yt-channel CHANNEL_ID] [--force]
  tvctl.py base https://tv.patefona.com      # public HLS base after DNS/TLS
  tvctl.py json | status
  tvctl.py reload-yt                         # after editing yt.env (restarts only the yt output)

Modes (VPS outputs -> site):
  hls  : push HLS only            -> site plays HLS
  yt   : push YouTube RTMP only   -> site embeds YouTube (needs yt.env + video/channel id)
  both : push HLS + YouTube       -> site embeds YouTube, falls back to HLS (HLS only if YT not armed)
  off  : push nothing             -> site shows "off air"
"""
import json
import os
import re
import subprocess
import sys
import time

CONF = os.environ.get("PATEFONA_TV_CONF", "/etc/patefona-tv")
STATE = os.path.join(CONF, "state.json")
YT_ENV = os.path.join(CONF, "yt.env")
TVJSON = "/srv/patefona-tv/www/tv/tv.json"
STATUS = "/srv/patefona-tv/run/status.json"
OUTPUTS = {"hls": ["hls"], "yt": ["yt"], "both": ["hls", "yt"], "off": []}
ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
DEFAULT_STATE = {"mode": "hls", "outputs": ["hls"], "yt_video_id": None, "yt_channel_id": None,
                 "public_base": "https://tv.patefona.com"}


def warn(msg):
    print("tvctl: " + msg, file=sys.stderr)


def load():
    try:
        with open(STATE) as f:
            st = json.load(f)
    except (OSError, ValueError):
        st = {}
    return {**DEFAULT_STATE, **st}


def save(path, obj, mode=0o644):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f, indent=1)
        f.write("\n")
    os.chmod(tmp, mode)
    os.replace(tmp, path)


def yt_armed():
    try:
        st = os.stat(YT_ENV)
    except FileNotFoundError:
        return False, "yt.env missing"
    if st.st_uid != 0 or st.st_mode & 0o077:
        return False, "yt.env must be root:root 0600"
    with open(YT_ENV) as f:
        if not re.search(r"^\s*YT_STREAM_KEY\s*=\s*\S+", f.read(), re.M):
            return False, "YT_STREAM_KEY not set in yt.env"
    return True, None


def site_json(st):
    outs = st["outputs"]
    armed, _ = yt_armed()
    has_yt_id = bool(st.get("yt_video_id") or st.get("yt_channel_id"))
    yt_ok = "yt" in outs and armed and has_yt_id
    hls_url = st["public_base"].rstrip("/") + "/tv/live.m3u8" if "hls" in outs else None
    if st["mode"] == "off":
        mode, fallback = "off", None
    elif yt_ok and st["mode"] in ("yt", "both"):
        mode, fallback = "yt", ("hls" if hls_url else None)
    elif hls_url:
        mode, fallback = "hls", None
    else:
        mode, fallback = "off", None
    return {"mode": mode, "hls": hls_url, "yt_video_id": st.get("yt_video_id"),
            "yt_channel_id": st.get("yt_channel_id"), "fallback": fallback,
            "outputs": outs, "updated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}


def publish(st):
    js = site_json(st)
    save(TVJSON, js)
    print(json.dumps(js, indent=1))


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    cmd, args = argv[0], argv[1:]
    st = load()
    if cmd == "set":
        if not args or args[0] not in OUTPUTS:
            warn("set hls|yt|both|off")
            return 2
        mode, rest, force = args[0], args[1:], False
        while rest:
            opt = rest.pop(0)
            if opt == "--force":
                force = True
            elif opt in ("--yt-id", "--yt-channel") and rest:
                val = rest.pop(0)
                if val in ("none", "null", ""):
                    val = None
                elif not ID_RE.match(val):
                    warn(f"bad id {val!r}")
                    return 2
                st["yt_video_id" if opt == "--yt-id" else "yt_channel_id"] = val
            else:
                warn(f"unknown option {opt}")
                return 2
        armed, why = yt_armed()
        if mode in ("yt", "both") and not armed:
            warn(f"YouTube output NOT armed ({why}); see README 'YouTube key'")
            if mode == "yt" and not force:
                warn("refusing 'yt' (site would show a dead embed). Use 'both' or --force")
                return 3
        if mode in ("yt", "both") and not (st.get("yt_video_id") or st.get("yt_channel_id")):
            warn("no --yt-id / --yt-channel known: site cannot embed YouTube yet")
            if mode == "yt" and not force:
                warn("refusing 'yt'. Pass --yt-id VIDEO_ID or --yt-channel UC...")
                return 3
        st["mode"], st["outputs"] = mode, OUTPUTS[mode]
        save(STATE, st)
        publish(st)
        return 0
    if cmd == "base":
        if not args or not re.match(r"^https?://[A-Za-z0-9.:-]+$", args[0]):
            warn("base http(s)://host[:port]")
            return 2
        st["public_base"] = args[0]
        save(STATE, st)
        publish(st)
        return 0
    if cmd == "json":
        publish(st)
        return 0
    if cmd == "reload-yt":
        return subprocess.run(["systemctl", "reload", "patefona-tv.service"]).returncode
    if cmd == "status":
        armed, why = yt_armed()
        try:
            with open(STATUS) as f:
                live = json.load(f)
        except (OSError, ValueError):
            live = None
        active = subprocess.run(["systemctl", "is-active", "patefona-tv.service"],
                                capture_output=True, text=True).stdout.strip()
        print(json.dumps({"service": active, "state": st, "yt_armed": armed, "yt_reason": why,
                          "playout": live, "site": site_json(st)}, indent=1))
        return 0
    warn(f"unknown command {cmd}")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
