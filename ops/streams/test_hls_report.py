"""The CLI example is a simulation. No fixtures from the station are needed."""
from decimal import Decimal
import hashlib
import json
import sys

import pytest

from ops.streams import hls_report as report


EXAMPLE = report.__doc__.split("Example (illustrative numbers only):\n")[1].split("\n\n")[0].encode()
RATE = Decimal("0.01")


def test_request_totals_include_failures_and_exclude_direct_egress_from_cdn_estimate():
    result = report.evaluate(EXAMPLE, RATE)
    assert result["result"] == "consistent_observations_only"
    assert result["source"] == "simulation"
    assert result["receipt_sha256"] == hashlib.sha256(EXAMPLE).hexdigest()
    assert result["requests"] == 8 and result["body_bytes"] == 192515
    assert result["by_route"]["edge.segment"] == {"requests": 4, "body_bytes": 128082}
    assert result["edge_body_bytes"] == 128515
    assert result["estimated_edge_body_usd"] == "0.00000128515"
    assert result["startup_ms"] == 120
    assert result["reconnect_ms"] == [200]
    assert result["direct_origin_ms"] == [150]


@pytest.mark.parametrize("index,change", [
    (0, {"first": 2}), (0, {"cors": False}), (0, {"last": 3}), (1, {"content_range": "bytes 0-31/70000"}),
    (1, {"status": 200}), (2, {"status": 404}), (2, {"peak": 0}), (2, {"peak": True}),
    (3, {"bytes": 1}), (3, {"status": 403}), (4, {"seq": 1}), (4, {"peak": 32769}),
    (4, {"ms": 4100}), (4, {"bytes": -1}), (4, {"via": "origin"}), (5, {"first": 4, "last": 6}),
    (5, {"last": 2}), (5, {"ms": 1}), (6, {"via": "origin"}), (7, {"via": "edge"}),
    (7, {"seq": 4}), (7, {"peak": 0}), (7, {"cors": "true"}), (7, {"extra": 1}),
])
def test_reject_invalid_observations(index, change):
    data = json.loads(EXAMPLE)
    data["requests"][index].update(change)
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(data).encode(), RATE)


@pytest.mark.parametrize("index,change", [
    (3, {"status": 0}), (3, {"status": 503}), (3, {"via": "origin"}), (3, {"cors": False}),
    (3, {"bytes": 0}), (3, {"bytes": 64000}), (3, {"declared_bytes": True}), (3, {"peak": 1}),
    (4, {"bytes": 63999}), (4, {"seq": 3}), (4, {"via": "origin"}),
])
def test_reject_invalid_short_transfers_and_recoveries(index, change):
    data = json.loads(EXAMPLE)
    data["requests"][3].update(status=200, bytes=188, declared_bytes=64000, cors=True)
    data["requests"][index].update(change)
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(data).encode(), RATE)


def test_loopback_cutoff_cannot_replace_staging_fault():
    data = json.loads(EXAMPLE)
    data["requests"][3].update(status=200, bytes=188, declared_bytes=64000, cors=True)
    assert report.evaluate(json.dumps(data).encode(), RATE)["partial_edge_bytes"] == 188
    data["source"] = "bunny-staging"
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(data).encode(), RATE)


@pytest.mark.parametrize("violation", ["attempts", "duration", "playlist", "media", "delayed"])
def test_short_transfer_requires_a_bounded_session_and_immediate_recovery(violation):
    data = json.loads(EXAMPLE)
    rows = data["requests"]
    rows[3].update(status=200, bytes=188, declared_bytes=64000, cors=True)
    if violation == "attempts":
        rows[:0] = [rows[0]] * 8
    elif violation == "duration":
        rows[-1]["ms"] = 60001
    elif violation == "playlist":
        rows[0]["bytes"] = 32769
    elif violation == "media":
        rows[-1]["bytes"] = 1048577
    else:
        rows.insert(4, dict(rows[0], ms=4200))
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(data).encode(), RATE)


@pytest.mark.parametrize("index", range(8))
def test_reject_partial_observations(index):
    data = json.loads(EXAMPLE)
    del data["requests"][index]
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(data).encode(), RATE)


@pytest.mark.parametrize("rate", ["NaN", "Infinity", "-1", "0"])
def test_rate_must_be_explicit_and_positive(rate):
    with pytest.raises(ValueError):
        report.evaluate(EXAMPLE, Decimal(rate))


def test_no_ambiguous_or_unverified_approval():
    with pytest.raises(ValueError, match="duplicate"):
        report.evaluate(b'{"source":"bunny-staging",' + EXAMPLE[1:], RATE)
    with pytest.raises(ValueError):
        report.evaluate(EXAMPLE.replace(b'simulation', b'production'), RATE)


@pytest.fixture
def staging_observation():
    return {"source": "bunny-staging", "requests": [
        dict(ms=10, via="edge", kind="playlist", status=200, bytes=200, cors=True, first=1, last=2),
        dict(ms=120, via="edge", kind="segment", status=200, bytes=64000, cors=True, seq=1, peak=3400),
        dict(ms=130, via="edge", kind="range", status=206, bytes=32, cors=True, seq=1,
             content_range="bytes 0-31/64000"),
        dict(ms=4100, via="edge", kind="segment", status=503, bytes=60, seq=2),
        dict(ms=4300, via="edge", kind="segment", status=200, bytes=64000, cors=True, seq=2, peak=3421),
        dict(ms=8000, via="edge", kind="playlist", status=200, bytes=201, cors=True, first=2, last=3),
        dict(ms=8100, via="edge", kind="segment", status=503, bytes=82, seq=3),
        dict(ms=8250, via="origin", kind="segment", status=200, bytes=64000, cors=True, seq=3, peak=3410),
    ]}


def test_staging_reports_the_bounded_collector_observation(staging_observation):
    result = report.evaluate(json.dumps(staging_observation).encode(), RATE)
    assert result["result"] == "consistent_observations_only"
    assert result["requests"] == 8
    assert result["body_bytes"] == 192575
    assert result["startup_ms"] == 120
    assert result["reconnect_ms"] == [200]
    assert result["direct_origin_ms"] == [150]


@pytest.mark.parametrize("status", [0, 502, 504])
@pytest.mark.parametrize("index", [3, 6])
def test_staging_requires_503_on_both_fault_attempts(staging_observation, index, status):
    staging_observation["requests"][index].update(status=status, bytes=0 if status == 0 else 60)
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(staging_observation).encode(), RATE)


def test_staging_requires_edge_retry_before_origin_fallback(staging_observation):
    rows = staging_observation["requests"]
    rows[4]["via"] = "origin"
    rows[7]["via"] = "edge"
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(staging_observation).encode(), RATE)


@pytest.mark.parametrize("interleaving", ["playlist", "third fault"])
def test_staging_requires_immediate_recovery(staging_observation, interleaving):
    rows = staging_observation["requests"]
    row = rows[0] if interleaving == "playlist" else rows[3]
    rows.insert(4, dict(row, ms=4200))
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(staging_observation).encode(), RATE)


def test_staging_requires_the_collectors_32_byte_range(staging_observation):
    staging_observation["requests"][2].update(bytes=31, content_range="bytes 0-30/64000")
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(staging_observation).encode(), RATE)


@pytest.mark.parametrize("ms", [5299, 7001, 8000])
def test_staging_requires_a_second_before_each_playlist_poll(staging_observation, ms):
    rows = staging_observation["requests"]
    rows.insert(5, dict(rows[0], ms=ms))
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(staging_observation).encode(), RATE)


def test_staging_checks_only_the_first_playlist_with_a_fresh_segment(staging_observation):
    rows = staging_observation["requests"]
    rows.insert(5, dict(rows[5], ms=7000))
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(staging_observation).encode(), RATE)


@pytest.mark.parametrize("violation", ["attempts", "duration", "playlist", "media", "error body"])
def test_staging_rejects_observations_beyond_capture_limits(staging_observation, violation):
    rows = staging_observation["requests"]
    if violation == "attempts":
        rows[5:5] = [dict(rows[0], ms=5300 + i * 1000) for i in range(8)]
        for i, row in enumerate(rows[-3:]):
            row["ms"] = 13300 + i * 100
    elif violation == "duration":
        rows[-1]["ms"] = 60001
    elif violation == "playlist":
        rows[0]["bytes"] = report.PLAYLIST_LIMIT + 1
    elif violation == "media":
        rows[-1]["bytes"] = report.MEDIA_LIMIT + 1
    else:
        rows[3]["bytes"] = report.MEDIA_LIMIT + 1
    with pytest.raises(ValueError):
        report.evaluate(json.dumps(staging_observation).encode(), RATE)


def test_staging_accepts_the_capture_limits(staging_observation):
    rows = staging_observation["requests"]
    rows[0]["bytes"] = report.PLAYLIST_LIMIT
    rows[3]["bytes"] = report.MEDIA_LIMIT
    rows[5:5] = [dict(rows[0], ms=5300 + i * 1000) for i in range(7)]
    rows[-3]["ms"] = 12300
    rows[-2]["ms"] = 12400
    rows[-1].update(ms=60000, bytes=report.MEDIA_LIMIT)
    result = report.evaluate(json.dumps(staging_observation).encode(), RATE)
    assert result["requests"] == 15


def test_cli_reports_measured_inputs_only(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["hls_report.py", "test.json", "--usd-per-gb", "0.06"])
    monkeypatch.setattr(report.Path, "read_bytes", lambda _: EXAMPLE)
    assert report.main() == 0
    output = json.loads(capsys.readouterr().out)
    assert output["source"] == "simulation"
    assert output["estimated_edge_body_usd"] == "0.0000077109"


def test_cli_invalid_json_and_invalid_price_fail_closed(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["hls_report.py", __file__, "--usd-per-gb", "0.01"])
    assert report.main() == 2
    monkeypatch.setattr(sys, "argv", ["hls_report.py", __file__, "--usd-per-gb", "not-a-price"])
    assert report.main() == 2
    assert not capsys.readouterr().out
