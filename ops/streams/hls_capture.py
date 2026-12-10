"""Capture one synthetic GP04 HLS session. Defaults to two loopback endpoints."""
import argparse
import array
import http.client
import json
import re
import signal
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlsplit

from .hls_report import require


ROOT = "/gp04/"
LIMIT = 1024 * 1024


def endpoints(edge, origin, staging):
    pair = [urlsplit(value) for value in (edge, origin)]
    for url in pair:
        require(url.hostname and url.scheme in ("http", "https") and url.path in ("", "/")
                and not (url.username is not None or url.password is not None or url.query or url.fragment),
                "supply base URLs without paths, credentials or queries")
        host = url.hostname.rstrip(".")
        if staging:
            require(url.scheme == "https" and host != "patefona.com" and not host.endswith(".patefona.com")
                    and host not in ("localhost", "127.0.0.1", "::1"), "expected isolated HTTPS staging hosts")
        else:
            require(host in ("127.0.0.1", "::1"), "simulation requires loopback IPs")
    if staging:
        require(pair[0].hostname.endswith(".b-cdn.net") and pair[0].hostname != pair[1].hostname,
                "supply the staging Bunny zone hostname and a distinct direct origin")
    require((pair[0].scheme, pair[0].hostname, pair[0].port or (443 if pair[0].scheme == "https" else 80))
            != (pair[1].scheme, pair[1].hostname, pair[1].port or (443 if pair[1].scheme == "https" else 80)),
            "edge and origin must be distinct endpoints")
    return pair


def pcm(body, elapsed):
    # Feed only the downloaded MPEG-TS to FFmpeg. Observe PCM as it emerges.
    with tempfile.TemporaryFile() as media:
        media.write(body)
        media.seek(0)
        decoder = subprocess.Popen(
            ["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-protocol_whitelist", "pipe",
             "-f", "mpegts", "-i", "pipe:0", "-map", "0:a:0", "-ac", "1", "-ar", "8000",
             "-f", "s16le", "pipe:1"], stdin=media, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        first, peak, carry = None, 0, b""
        try:
            while chunk := decoder.stdout.read1(4096):
                data = carry + chunk
                end = len(data) - len(data) % 2
                samples, carry = array.array("h", data[:end]), data[end:]
                if sys.byteorder != "little":
                    samples.byteswap()
                observed = max(map(abs, samples), default=0)
                if first is None and observed:
                    first = elapsed()
                peak = max(peak, observed)
            require(decoder.wait() == 0 and first is not None and not carry, "incomplete or silent audio")
        finally:
            decoder.kill()
            decoder.stdout.close()
            decoder.wait()
    return first, peak


def capture(edge, origin, browser_origin, staging):
    edge, origin = endpoints(edge, origin, staging)
    started = time.monotonic_ns()
    rows = []

    def elapsed():
        return (time.monotonic_ns() - started) // 1_000_000

    def request(via, kind, name, seq=None, fault=False):
        url = edge if via == "edge" else origin
        client = http.client.HTTPSConnection if url.scheme == "https" else http.client.HTTPConnection
        conn = client(url.hostname, url.port, timeout=5)
        headers = {"Origin": browser_origin, "Accept-Encoding": "identity"}
        if kind == "range":
            headers["Range"] = "bytes=0-31"
        try:
            conn.request("GET", ROOT + name + ("?gp04_fault=503" if fault else ""), headers=headers)
            response = conn.getresponse()
            limit = 32768 if kind == "playlist" else LIMIT
            body = response.read(limit + 1)
            require(len(body) <= limit, "response exceeded byte limit")
            length = response.getheader("Content-Length")
            require(length is None or int(length) == len(body), "truncated HTTP response")
            row = dict(ms=elapsed(), via=via, kind=kind, status=response.status, bytes=len(body))
            rows.append(row)
            if seq is not None:
                row["seq"] = seq
            if fault:
                require(500 <= response.status <= 599, "staging fault query did not yield HTTP 5xx")
            else:
                require(response.status == (206 if kind == "range" else 200), f"unexpected HTTP {response.status}")
                row["cors"] = response.getheader("Access-Control-Allow-Origin") in ("*", browser_origin)
                require(row["cors"], "missing CORS for supplied browser origin")
                if kind == "range":
                    row["content_range"] = response.getheader("Content-Range")
                if kind == "segment":
                    row["ms"], row["peak"] = pcm(body, elapsed)
            return row, body
        finally:
            conn.close()

    def playlist():
        row, body = request("edge", "playlist", "live.m3u8")
        lines = body.decode("utf-8-sig").splitlines()
        names = [s for s in lines if s and not s.startswith("#")]
        require(lines[:1] == ["#EXTM3U"] and "#EXT-X-ENDLIST" not in lines
                and len(names) == sum(s.startswith("#EXTINF:") for s in lines)
                and names and all(re.fullmatch(r"[a-zA-Z0-9_-]+\.ts", name) for name in names),
                "expected live media playlist with relative MPEG-TS filenames")
        def tag(name):
            values = [s.removeprefix(name) for s in lines if s.startswith(name)]
            require(len(values) == 1 and values[0].isascii() and values[0].isdigit(), "invalid playlist tag")
            return int(values[0])
        first, target = tag("#EXT-X-MEDIA-SEQUENCE:"), tag("#EXT-X-TARGETDURATION:")
        require(1 <= target <= 10, "target duration outside 1..10 seconds")
        row.update(first=first, last=first + len(names) - 1)
        return first, names, target

    first, names, target = playlist()
    require(len(names) >= 2, "wait for two segments before starting")
    last = first + len(names) - 1
    partial, sample = request("edge", "range", names[-2], last - 1)
    _, full = request("edge", "segment", names[-2], last - 1)
    require(len(sample) == 32 and sample == full[:32] and len(full) > len(sample)
            and partial["content_range"] == f"bytes 0-31/{len(full)}", "range does not match full segment")
    request("edge", "segment", names[-1], last, fault=True)
    request("edge", "segment", names[-1], last)
    for _ in range(8):
        time.sleep(min(target, 2))
        first, names, target = playlist()
        require(first <= last + 1, "fresh sequence fell outside the playlist window")
        if first + len(names) > last + 1:
            name = names[last + 1 - first]
            request("edge", "segment", name, last + 1, fault=True)
            request("origin", "segment", name, last + 1)
            return {"source": "bunny-staging" if staging else "simulation", "requests": rows}
    raise ValueError("live playlist did not advance within eight refreshes")


def deadline(*_):
    raise TimeoutError("session exceeded 60 seconds")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("edge", help="base URL of the synthetic edge")
    parser.add_argument("origin", help="base URL of the direct synthetic origin")
    parser.add_argument("--browser-origin", required=True, help="Origin sent on HTTP requests")
    parser.add_argument("--bunny-staging", action="store_true", help="use an isolated HTTPS Bunny pull zone")
    args = parser.parse_args()
    try:
        browser = urlsplit(args.browser_origin)
        require(browser.scheme in ("http", "https") and browser.hostname and browser.path == ""
                and browser.username is None and browser.password is None and not (browser.query or browser.fragment),
                "browser origin requires a scheme and authority only")
        signal.signal(signal.SIGALRM, deadline)
        signal.alarm(60)
        result = capture(args.edge, args.origin, args.browser_origin, args.bunny_staging)
        print(json.dumps(result, indent=2))
    except (OSError, ValueError, http.client.HTTPException) as exc:
        print(f"Incomplete capture: {exc}", file=sys.stderr)
        return 2
    finally:
        signal.alarm(0)
    return 0


if __name__ == "__main__":
    sys.exit(main())
