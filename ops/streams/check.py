"""Short, read-only receiver samples. No live request without an explicit --live."""
from __future__ import annotations

import argparse
import array
import datetime
import http.client
import math
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass

SITE = "https://patefona.com"
TV = "https://tv.patefona.com/tv/"
RADIO = [f"{SITE}/radio{region}{mode}.mp3" for region in ("", "-eu", "-world", "-kids")
         for mode in ("", "-warm")]
AUDIO, VIDEO, AM = TV + "audio.m3u8", TV + "live.m3u8", SITE + "/tv/am/master.m3u8"
COMBINED = SITE + "/patefona-streams.m3u"
# The advertised M3U includes the geo pair rather than the explicit EU pair.
PLAYLIST = set(RADIO[:2] + RADIO[4:] + [AUDIO, VIDEO])


class Invalid(Exception):
    """A response was observed and failed the contract."""


class Unknown(Exception):
    """The runner could not establish a result."""


def require(ok, reason):
    if not ok:
        raise Invalid(reason)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def fetch(url: str, limit: int, *, radio=False) -> bytes:
    # Never give a remote playlist to FFmpeg. Resolve only station-hosted TV media.
    deadline = time.monotonic() + 14
    request = urllib.request.Request(url, headers={"User-Agent": "Patefona-receiver-check/1",
                                                  "Cache-Control": "no-cache", "Accept-Encoding": "identity"})
    if url.startswith(TV):
        request.add_header("Origin", SITE)
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=7) as response:
        require(response.status == 200, "expected HTTP 200")
        if url.startswith(TV):
            require(response.headers.get("Access-Control-Allow-Origin") in ("*", SITE), "TV CORS missing")
        if radio:
            require(response.headers.get_content_type() in {"audio/mpeg", "audio/mp3"}, "not MP3 content type")
        data = bytearray()
        cap = limit if radio else limit + 1
        while len(data) < cap:
            if time.monotonic() >= deadline:
                raise Unknown("read deadline")
            chunk = response.read1(min(65536, cap - len(data)))
            if not chunk:
                break
            data.extend(chunk)
    if len(data) > limit:
        raise Unknown("sample exceeded byte limit")
    require(data, "empty response")
    return bytes(data)


def playlist(url: str) -> str:
    value = fetch(url, 128 * 1024).decode("utf-8-sig").strip()
    require(value.splitlines()[:1] == ["#EXTM3U"], "missing EXTM3U")
    return value


def combined():
    value = playlist(COMBINED)
    entries = [line for line in value.splitlines() if line and not line.startswith("#")]
    require(len(entries) == len(PLAYLIST) and set(entries) == PLAYLIST, "missing, duplicate or wrong streams")
    return "8 distinct advertised addresses"


def resolve(base: str, name: str) -> str:
    url = urllib.parse.urljoin(base, name)
    parts = urllib.parse.urlsplit(url)
    require(parts.scheme == "https" and parts.netloc in {"tv.patefona.com", "patefona.com"}
            and parts.path.startswith("/tv/") and not parts.fragment, "unexpected TV media destination")
    return url


def attrs(tag: str):
    return {key: value.strip('"') for key, value in
            re.findall(r'([A-Z0-9-]+)=("[^"]*"|[^,]*)', tag)}


def master_tracks(url: str, text: str) -> dict[str, str]:
    lines = text.splitlines()
    media = [attrs(line) for line in lines if line.startswith("#EXT-X-MEDIA:")]
    tracks = {}
    group = None
    for label in ("Clean", "AM 1926"):
        rows = [m for m in media if m.get("TYPE") == "AUDIO" and m.get("NAME") == label]
        require(len(rows) == 1 and rows[0].get("URI"), "missing or ambiguous " + label)
        item = rows[0]
        require(item.get("GROUP-ID") and (group is None or item["GROUP-ID"] == group),
                "audio group mismatch")
        group = item["GROUP-ID"]
        tracks[label] = resolve(url, item["URI"])
    require(len(set(tracks.values())) == 2, "same audio rendition URL")
    for i, line in enumerate(lines[:-1]):
        if line.startswith("#EXT-X-STREAM-INF:") and attrs(line).get("AUDIO") == group:
            require(lines[i + 1] and not lines[i + 1].startswith("#"), "missing video URL")
            tracks["picture"] = resolve(url, lines[i + 1])
            return tracks
    raise Invalid("no video paired with the audio group")


@dataclass(frozen=True)
class Snapshot:
    sequence: int
    segment: str
    init: str | None
    target: int


def snapshot(url: str, body: str) -> Snapshot:
    require("#EXT-X-ENDLIST" not in body, "live playlist ended")
    require("#EXT-X-KEY:" not in body, "unexpected encrypted media")
    lines = [s.strip() for s in body.splitlines() if s.strip()]
    segments = [s for s in lines if not s.startswith("#")]
    require(segments and len(segments) == body.count("#EXTINF:"), "incomplete media playlist")
    seq = re.search(r"(?m)^#EXT-X-MEDIA-SEQUENCE:(\d+)", body)
    target = re.search(r"(?m)^#EXT-X-TARGETDURATION:(\d+)", body)
    require(target and int(target[1]) > 0, "invalid target duration")
    init = [attrs(s).get("URI") for s in lines if s.startswith("#EXT-X-MAP:")]
    return Snapshot((int(seq[1]) if seq else 0) + len(segments) - 1,
                    resolve(url, segments[-1]), resolve(url, init[-1]) if init and init[-1] else None,
                    int(target[1]))


def ffmpeg(data: bytes, *options: str, mp3=False) -> bytes:
    result = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-threads", "1",
                             "-protocol_whitelist", "pipe", "-format_whitelist", "mp3" if mp3 else "mpegts,mov,aac",
                             "-i", "pipe:0", *options, "pipe:1"], input=data,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10)
    require(result.returncode == 0, "FFmpeg could not decode requested media")
    return result.stdout


def audio(data: bytes, mp3=False) -> str:
    raw = ffmpeg(data, "-map", "0:a:0", "-t", "3", "-ac", "1", "-ar", "8000", "-f", "s16le", mp3=mp3)
    samples = array.array("h", raw)
    if sys.byteorder != "little":
        samples.byteswap()
    require(len(samples) >= 4000, "less than 0.5 s decoded audio")
    rms = math.sqrt(sum(x*x for x in samples) / len(samples)) / 32768
    if rms == 0:
        raise Unknown("digital silence in this short sample")
    return f"{len(samples)/8000:.2f}s PCM, RMS {20*math.log10(rms):.1f} dBFS"


def video(data: bytes) -> str:
    rows = ffmpeg(data, "-map", "0:v:0", "-frames:v", "8", "-fps_mode", "passthrough",
                  "-vf", "scale=64:48", "-f", "framecrc").splitlines()
    pts = [int(line.split(b",")[2]) for line in rows if line and not line.startswith(b"#")]
    require(len(pts) >= 3 and pts[-1] > pts[0], "no advancing decoded video timestamps")
    return f"{len(pts)} frames with advancing PTS"


def hls(url: str) -> str:
    body = playlist(url)
    if url == AM:
        paths = master_tracks(url, body)
    else:
        paths = {"audio" if url == AUDIO else "picture+audio": url}
    before, observations = {}, []
    recheck_at = 0.0
    for name, path in paths.items():
        sample = snapshot(path, playlist(path) if url == AM else body)
        if sample.target > 15:
            raise Unknown("target duration exceeds the observation window")
        recheck_at = max(recheck_at, time.monotonic() + 2 * sample.target + 1)
        before[path] = sample
        data = fetch(sample.init, 512 * 1024) if sample.init else b""
        data += fetch(sample.segment, 8 * 1024 * 1024)
        if "picture" in name:
            observations.append(video(data))
        if name != "picture":
            observations.append(name + " " + audio(data))
    # A nonempty frozen playlist may still contain perfectly decodable footage.
    time.sleep(max(0, recheck_at - time.monotonic()))
    for path, sample in before.items():
        later = snapshot(path, playlist(path))
        require(later.sequence > sample.sequence, "playlist did not advance within two target durations")
    return ", ".join(observations) + ", playlist advanced"


def observe(check):
    try:
        return "PASS", check()
    except Invalid as exc:
        return "FAIL", str(exc)
    except Unknown as exc:
        return "UNKNOWN", str(exc)
    except urllib.error.HTTPError as exc:
        return ("UNKNOWN" if exc.code in (403, 429, 451) else "FAIL"), f"HTTP {exc.code}"
    except (OSError, http.client.HTTPException, subprocess.TimeoutExpired) as exc:
        return "UNKNOWN", type(exc).__name__
    except (UnicodeError, ValueError):
        return "FAIL", "malformed response"


def report(line: str):
    print(line, flush=True)
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a", encoding="utf8") as fp:
            print(line, file=fp)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--live", action="store_true", required=True, help="contact the public station")
    parser.parse_args()
    report("## Public receiver samples\n\nUTC | Endpoint | Status | Evidence\n---|---|---|---")
    failures = set()
    for url in [COMBINED, *RADIO, AUDIO, VIDEO, AM]:
        now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
        if url == COMBINED:
            result, note = observe(combined)
        elif url in RADIO:
            result, note = observe(lambda: audio(fetch(url, 65536, radio=True), mp3=True))
        else:
            result, note = observe(lambda: hls(url))
        if result != "PASS":
            failures.add(result)
        report(f"{now} | {url} | {result} | {note}")
    report("\nShort samples from this runner only. Silence, network restrictions and timeouts are inconclusive. "
           "No claims about sustained availability, regional selection elsewhere, speakers or physical devices.")
    return 1 if "FAIL" in failures else 2 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
