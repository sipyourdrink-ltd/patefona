"""Audit a redacted GP04 audio HLS observation offline. No provider requests.

python3 ops/streams/hls_report.py receipt.json --usd-per-gb 0.01

One serial test session, one row per HTTP attempt including failures. Use
source "simulation" or "bunny-staging" for the same synthetic tone. Starting
at tune-in, ms records first non-silent decoded PCM for a successful segment,
otherwise request completion. peak is the absolute signed 16-bit PCM peak.
cors means access was verified for the intended browser origin. first and
last are inclusive media sequence numbers. Probe bytes 0..N-1 on a segment
also decoded in full. Exercise an edge retry and direct-origin recovery on
separate interrupted segments. Decode through a fresh sequence beyond the
initial edge playlist. Status 0 means transport failure with no response.
For a simulated HTTP 200 cutoff, bytes counts only the received prefix and
declared_bytes records Content-Length. Only the complete retry has a peak.
For Bunny staging, record the collector's startup read and 32-byte range,
the HTTP 503 and edge retry at the end of the initial window, and the HTTP
503 and direct-origin recovery on the first segment beyond that window.
The staging receipt follows the collector's request, time and body limits.

Example (illustrative numbers only):
{"source":"simulation","requests":[
 {"ms":10,"via":"edge","kind":"playlist","status":200,"bytes":200,"cors":true,"first":1,"last":2},
 {"ms":20,"via":"edge","kind":"range","status":206,"bytes":32,"cors":true,"seq":1,"content_range":"bytes 0-31/64000"},
 {"ms":120,"via":"edge","kind":"segment","status":200,"bytes":64000,"cors":true,"seq":1,"peak":3400},
 {"ms":4100,"via":"edge","kind":"segment","status":0,"bytes":0,"seq":2},
 {"ms":4300,"via":"edge","kind":"segment","status":200,"bytes":64000,"cors":true,"seq":2,"peak":3421},
 {"ms":8000,"via":"edge","kind":"playlist","status":200,"bytes":201,"cors":true,"first":2,"last":3},
 {"ms":8100,"via":"edge","kind":"segment","status":503,"bytes":82,"seq":3},
 {"ms":8250,"via":"origin","kind":"segment","status":200,"bytes":64000,"cors":true,"seq":3,"peak":3410}
]}

This checks submitted observations, not the identity of the zone or origin,
balancer failover, uninterrupted listening, a service-level target or a bill.
Cost covers edge response body bytes at the supplied USD rate per decimal GB,
excluding account minimums, headers, taxes and origin charges.
"""
import argparse
from collections import Counter
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import sys


MEDIA_LIMIT = 1024 * 1024
PLAYLIST_LIMIT = 32 * 1024
REQUEST_LIMIT = 15
DURATION_LIMIT_MS = 60_000


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "duplicate JSON field")
    return obj


def number(row, name, minimum=0):
    value = row.get(name)
    require(type(value) is int and value >= minimum, f"invalid {name}")
    return value


def check_staging(requests):
    """Verify the request order emitted by the collector in Bunny staging."""
    require(len(requests) >= 8, "missing staging attempts")
    initial, startup, probe, retry_fault, retry, *refreshes, origin_fault, recovered = requests
    attempts = (initial, startup, probe, retry_fault, retry, origin_fault, recovered)
    expected = (
        ("edge", "playlist", 200),
        ("edge", "segment", 200),
        ("edge", "range", 206),
        ("edge", "segment", 503),
        ("edge", "segment", 200),
        ("edge", "segment", 503),
        ("origin", "segment", 200),
    )
    require(tuple((row["via"], row["kind"], row["status"]) for row in attempts) == expected,
            "expected staging edge 503 and retry followed by edge 503 and direct-origin recovery")
    require(all(row["via"] == "edge" and row["kind"] == "playlist" for row in refreshes),
            "expected edge playlist refreshes between recovery steps")
    # The collector waits min(target duration, 2) seconds before each poll.
    previous_ms = retry["ms"]
    for row in refreshes:
        require(row["ms"] - previous_ms >= 1000, "staging playlist refresh occurred too early")
        previous_ms = row["ms"]
    initial_end = initial["last"]
    require(startup["seq"] == probe["seq"] == initial_end - 1 and probe["bytes"] == 32,
            "expected the startup segment and its 32-byte range")
    require(retry_fault["seq"] == retry["seq"] == initial_end
            and origin_fault["seq"] == recovered["seq"] == initial_end + 1,
            "staging recovery must use the last initial segment and the next segment")
    require(all(row["last"] == initial_end for row in refreshes[:-1])
            and refreshes[-1]["last"] > initial_end,
            "expected direct-origin recovery after the first advancing playlist")


def evaluate(body: bytes, rate: Decimal):
    require(rate.is_finite() and rate > 0, "positive finite USD/GB required")
    data = json.loads(body, object_pairs_hook=unique)
    require(isinstance(data, dict) and set(data) == {"source", "requests"}
            and data["source"] in ("simulation", "bunny-staging")
            and isinstance(data["requests"], list), "invalid observation")
    requests = data["requests"]
    staging = data["source"] == "bunny-staging"
    counts, sizes = Counter(), Counter()
    partial_edge_bytes = 0
    windows, ranges, decoded = {}, [], {}
    last_ms = last_seq = pending = start = None
    initial_end = None
    recovery = {"edge": [], "origin": []}
    for row in requests:
        require(isinstance(row, dict), "invalid request")
        via, kind = row.get("via"), row.get("kind")
        require(via in ("edge", "origin") and kind in ("playlist", "segment", "range"), "invalid route")
        ms, size, status = (number(row, field) for field in ("ms", "bytes", "status"))
        require(last_ms is None or ms >= last_ms, "timestamps out of order")
        last_ms = ms
        key = f"{via}.{kind}"
        counts[key] += 1
        sizes[key] += size
        fields = {"ms", "via", "kind", "status", "bytes"}
        if pending is not None and "declared_bytes" in pending:
            expected = "edge" if pending["seq"] == initial_end else "origin"
            require(kind == "segment" and status == 200 and via == expected
                    and size == pending["declared_bytes"], "invalid recovery after short transfer")
        if kind == "playlist":
            require(set(row) == fields | {"first", "last", "cors"} and status == 200, "invalid playlist")
            first, last = number(row, "first"), number(row, "last")
            require(first <= last, "empty window")
            if via in windows:
                prev_first, prev_last = windows[via]
                require(prev_first <= first <= prev_last + 1 and last >= prev_last, "playlist gap or regression")
            if via == "edge" and initial_end is None:
                initial_end = last
            windows[via] = first, last
        else:
            seq = number(row, "seq")
            window = windows.get(via, windows.get("edge"))
            require(window is not None and window[0] <= seq <= window[1], "unadvertised segment")
            if kind == "range":
                require(via == "edge" and status == 206 and set(row) == fields | {"seq", "cors", "content_range"},
                        "invalid range probe")
                ranges.append((seq, size, row["content_range"]))
            else:
                require(last_seq is None or seq == last_seq + 1, "segment gap or duplicate")
                if pending is not None:
                    require(seq == pending["seq"], "retry changed segment")
                if "declared_bytes" in row:
                    require(set(row) == fields | {"seq", "cors", "declared_bytes"}
                            and data["source"] == "simulation" and via == "edge" and status == 200
                            and start is not None and pending is None and row["cors"] is True
                            and initial_end is not None and seq in (initial_end, initial_end + 1)
                            and 0 < size < number(row, "declared_bytes") <= MEDIA_LIMIT,
                            "invalid short transfer")
                    partial_edge_bytes += size
                    pending = row
                    continue
                if status == 0 or 500 <= status <= 599:
                    require(set(row) == fields | {"seq"} and via == "edge" and start is not None
                            and (status or size == 0), "invalid interruption")
                    pending = pending or row
                    continue
                require(set(row) == fields | {"seq", "cors", "peak"} and status == 200
                        and number(row, "peak", 1) <= 32768, "expected decoded non-silent segment")
                require(via == "edge" or pending is not None, "origin without edge failure")
                if pending is not None:
                    require(ms > pending["ms"], "missing recovery time")
                    recovery[via].append(ms - pending["ms"])
                    pending = None
                if start is None:
                    require(ms > 0, "missing startup time")
                    start = ms
                decoded[via, seq] = size
                last_seq = seq
        require(size > 0 and row.get("cors") is True, "missing body or CORS evidence")

    require(pending is None and all(recovery.values()), "missing reconnect or fallback")
    if staging or partial_edge_bytes:
        require(len(requests) <= REQUEST_LIMIT and last_ms <= DURATION_LIMIT_MS
                and all(r["bytes"] <= (PLAYLIST_LIMIT if r["kind"] == "playlist" else MEDIA_LIMIT)
                        for r in requests), "session exceeded capture limits")
    require(initial_end < last_seq <= windows["edge"][1], "missing decoded progress beyond initial edge playlist")
    require(ranges, "missing edge range probe")
    for seq, size, header in ranges:
        total = decoded.get(("edge", seq), 0)
        require(size < total and header == f"bytes 0-{size-1}/{total}", "range does not match decoded segment")
    if staging:
        check_staging(requests)
    edge = sum(v for k, v in sizes.items() if k.startswith("edge."))
    return {
        "source": data["source"], "result": "consistent_observations_only",
        "receipt_sha256": hashlib.sha256(body).hexdigest(),
        "startup_ms": start, "reconnect_ms": recovery["edge"], "direct_origin_ms": recovery["origin"],
        "requests": sum(counts.values()), "body_bytes": sum(sizes.values()),
        "partial_edge_bytes": partial_edge_bytes,
        "by_route": {k: {"requests": n, "body_bytes": sizes[k]} for k, n in counts.items()},
        "edge_body_bytes": edge, "usd_per_gb": str(rate),
        "estimated_edge_body_usd": str(Decimal(edge) * rate / 1_000_000_000),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("--usd-per-gb", required=True)
    args = parser.parse_args()
    try:
        result = evaluate(args.receipt.read_bytes(), Decimal(args.usd_per_gb))
    except (OSError, ValueError, ArithmeticError, RecursionError) as exc:
        print(f"Incomplete or invalid observation: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
