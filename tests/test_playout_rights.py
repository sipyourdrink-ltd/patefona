"""Local rendering and receipt regressions; no Icecast, network, real catalog or keys."""
from __future__ import annotations

import copy
import hashlib
import importlib.util
import json
import math
import os
import shutil
import subprocess
import sys
from array import array
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "app/radio"), str(ROOT / "app/deploy"), str(ROOT / "app/rotator")]
import playout as p
import attest_day as attest
import asrun_backfill as backfill

EPOCH = 1577836800.0
DATE = "2020-01-01"


@pytest.fixture(autouse=True)
def isolate_playout_process_state(monkeypatch):
    # main() normally owns a process; these tests call it in pytest's process.
    # Restore its module paths/cache so later jingle tests see their own station.
    for name in ("RADIO", "STATION", "SCHEDULE", "CATALOG", "NOWPLAYING", "_MASTERED_CACHE"):
        monkeypatch.setattr(p, name, getattr(p, name))
    monkeypatch.setattr(p, "_META_GEN", list(p._META_GEN))


def test_public_icy_preserves_book_and_cc_attribution_after_long_unicode_title():
    credit = "ассоциация / association · CC BY-SA 4.0 · A1 · Fredamas"
    catalog = {
        "videos": {"credit": {"title": "Музыка🎹" * 220 + ".ogg",
                              "association": True, "title_suffix": credit}},
        "scenes": [{"vid": "credit", "book": "Книга"}],
    }
    title = p.title_of({"k": "music", "ref": "credit"}, catalog)
    assert title.endswith(" · Книга · " + credit)
    assert len(title) == 1000
    assert len(("StreamTitle='" + title + "';").encode("utf-8")) < 4080


def test_public_kids_fallback_keeps_music_box_label():
    title = p.title_of({"k": "jingle", "ref": "ident"},
                       {"station_mode": "kids", "videos": {}, "scenes": []})
    assert title == "Patefona · Music Box 0+"


def item(ref="tone", t=0, d=2, **kw):
    return {"i": 0, "k": "music", "ref": ref, "t": EPOCH + t, "d": d,
            "p": "test", "h": "a" * 64, **kw}


def video(**kw):
    return {"title": "Forbidden original", "src": "library/tone.wav", "playable": True,
            "rights_scope": "world", "dur": 10, "lufs": -16, **kw}


def json_write(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj), encoding="utf-8")


def station(tmp_path, items, videos):
    root = tmp_path / "radio"
    (root / "library").mkdir(parents=True)
    (root / "mastered").mkdir()
    (root / "restored/files").mkdir(parents=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
                    "sine=frequency=1000:duration=10", "-ac", "2", str(root / "library/tone.wav")], check=True)
    # A valid alternate audio file must not bypass a held catalog row.
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(root / "library/tone.wav"),
                    str(root / "mastered/tone.flac")], check=True)
    json_write(root / "station.json", {"station": "test-radio", "tz": "UTC", "jingles": "none.json",
                                      "dsp": {"warm": False}})
    json_write(root / "data/catalog.json", {"videos": videos, "scenes": []})
    json_write(root / "data/schedule/index.json", {"days": [{"date": DATE, "end": EPOCH + 30}]})
    json_write(root / f"data/schedule/{DATE}.json", {"date": DATE, "items": items})
    return root


class Output:
    def __init__(self):
        self.data = bytearray()
    def write(self, b):
        self.data.extend(b)
        return len(b)
    def close(self):
        pass
    def fileno(self):
        return 0


def run_player(monkeypatch, root, *, scope="world", seconds=None, offset=0, before_decode=None, live=False):
    """Use real decoder FFmpeg and capture its actual mixed PCM at the encoder input."""
    output = Output()
    commands, nowplaying, icy = [], [], []
    real_popen = subprocess.Popen
    class Encoder:
        stdin = output
        def wait(self):
            return 0
    def popen(cmd, *args, **kw):
        commands.append(cmd)
        if "pipe:0" in cmd:
            return Encoder()
        return real_popen(cmd, *args, **kw)
    original_np = p.write_nowplaying
    def np(data, **kw):
        nowplaying.append(copy.deepcopy(data))
        original_np(data, **kw)
        if before_decode:
            before_decode(len(nowplaying), data)
    monkeypatch.setattr(p.subprocess, "Popen", popen)
    monkeypatch.setattr(p, "enlarge_pipe", lambda *_: None)
    monkeypatch.setattr(p.signal, "signal", lambda *_: None)
    monkeypatch.setattr(p, "write_nowplaying", np)
    monkeypatch.setattr(p, "push_metadata", lambda cfg, title: icy.append(title))
    args = ["--root", str(root), "--mount", f"/radio-{scope}.mp3", "--at",
            datetime.fromtimestamp(EPOCH + offset, timezone.utc).isoformat()]
    if seconds is not None:
        args += ["--seconds", str(seconds)]
    if live:
        fake_secret = root / "fake-icecast.json"
        json_write(fake_secret, {"host": "unused", "port": 8000, "source_password": "test-only",
                                "password": "test-only", "mount": "/radio-eu.mp3"})
        monkeypatch.setattr(p, "SECRETS", fake_secret)
        monkeypatch.setattr(p, "now_ts", lambda: EPOCH + offset)
        args += ["--icecast"]
    else:
        args += ["--to-file", str(root / "unused.mp3")]
    p.main(args)
    logs = root / f"data/schedule/asrun-{scope}-{DATE}.jsonl"
    rows = [json.loads(x) for x in logs.read_text().splitlines()] if logs.exists() else []
    return bytes(output.data), rows, nowplaying, commands, icy


def amplitude(pcm, frequency=1000):
    a = array("f", pcm)
    if sys.byteorder != "little":
        a.byteswap()
    a = a[::2]
    return 2 * math.hypot(sum(v * math.sin(2*math.pi*frequency*i/p.RATE) for i, v in enumerate(a)),
                          sum(v * math.cos(2*math.pi*frequency*i/p.RATE) for i, v in enumerate(a))) / len(a)


@pytest.mark.parametrize("scope,change,reason", [
    ("world", {"rights_scope": "eu"}, "rights_scope"),
    ("kids", {"rights_scope": "eu"}, "rights_scope"),
    ("eu", {"hold": True}, "hold"),
    ("world", {"hold": "review-ticket"}, "hold"),
    ("eu", {"tombstone": True}, "tombstone"),
    ("eu", {"playable": False}, "not_playable"),
    ("eu", {"rights_scope": "review"}, "unreviewed_rights"),
    ("world", {"rights_scope": None}, "unreviewed_rights"),
])
def test_gate_precedes_every_file_lookup(monkeypatch, scope, change, reason):
    cat = {"videos": {"tone": video(**change)}}
    it, original = item(), item()
    monkeypatch.setattr(p, "music_src", mock.Mock(side_effect=AssertionError("forbidden file lookup")))
    rendered, src = p.render_item(it, cat, scope)
    cmd = p.decoder_cmd(it, 0, 2, cat, {}, scope=scope)
    assert rendered["replacement_reason"] == reason and src is None
    assert "anoisesrc" in cmd[cmd.index("-i") + 1]
    assert it == original


def test_actual_mounts_not_log_label_or_schedule_guess(monkeypatch):
    monkeypatch.delenv("PATEFONA_ASRUN_SCOPE", raising=False)
    assert p.playback_scope(["/radio.mp3", "/radio-warm.mp3"], Path("schedule-world")) == "eu"
    assert p.playback_scope(["/radio-world.mp3", "/radio-world-warm.mp3"], Path("schedule")) == "world"
    assert p.playback_scope(["/radio-kids.mp3"], Path("schedule")) == "kids"
    assert p.playback_scope([], Path("schedule")) == "eu"
    assert p.playback_scope([], Path("schedule-world")) == "world"
    for mounts, scope in [(["/radio-world.mp3"], "eu"), (["/radio-world.mp3", "/radio-eu-warm.mp3"], None),
                          (["/radio-surprise.mp3"], None)]:
        with pytest.raises(ValueError):
            p.playback_scope(mounts, Path("schedule"), scope)
    monkeypatch.setenv("PATEFONA_ASRUN_SCOPE", "eu")
    with pytest.raises(ValueError):
        p.playback_scope(["/radio-world.mp3"], Path("schedule"))


@pytest.mark.parametrize("scope,rights,held,expected", [
    ("world", "eu", False, "lost"), ("world", "world", False, "music"),
    ("eu", "eu", False, "music"), ("eu", "world", False, "music"),
    ("kids", "world", False, "music"), ("eu", "world", True, "lost"),
])
def test_real_bytes_join_offset_and_mastered_cannot_bypass(monkeypatch, tmp_path, scope, rights, held, expected):
    it = item(d=3)
    root = station(tmp_path, [it], {"tone": video(rights_scope=rights, hold=held)})
    before = (root / f"data/schedule/{DATE}.json").read_bytes()
    pcm, rows, np, cmds, _ = run_player(monkeypatch, root, scope=scope, seconds=1.75, offset=.25)
    assert len(pcm) == round(1.75*p.RATE)*p.BPS
    assert (root / f"data/schedule/{DATE}.json").read_bytes() == before
    assert rows[0]["kind"] == np[-1]["k"] == expected
    assert rows[0]["scheduled_ref"] == np[-1]["scheduled_ref"] == "tone"
    assert rows[0]["schedule_h"] == np[-1]["h"] == it["h"]
    assert rows[0]["ts_end"] - rows[0]["ts_start"] == 1.75
    inputs = [c[c.index("-i")+1] for c in cmds if "-i" in c and "pipe:0" not in c]
    if expected == "lost":
        assert all("library/" not in x and "mastered/" not in x and "restored/" not in x for x in inputs)
        assert all("anoisesrc" in x for x in inputs)
        assert rows[0]["ref"] == "surface-noise" and "Forbidden" not in np[-1]["title"]
        assert 0 < sum(abs(x) for x in array("f", pcm))
        assert amplitude(pcm) < .002
    else:
        assert any("mastered/tone.flac" in x for x in inputs)
        assert amplitude(pcm) > .025


@pytest.mark.parametrize("missing", ["recording", "file"])
def test_missing_catalog_or_media_reports_actual_noise(monkeypatch, tmp_path, missing):
    it = item(ref="missing")
    videos = {} if missing == "recording" else {"missing": video(src="library/not-there.wav")}
    root = station(tmp_path, [it], videos)
    pcm, rows, np, _, _ = run_player(monkeypatch, root, seconds=2)
    assert len(pcm) == 2*p.RATE*p.BPS
    assert rows[0]["replacement_reason"] == np[-1]["replacement_reason"] == f"missing_{missing}"
    assert rows[0]["ref"] == "surface-noise"


def test_live_icy_names_replacement_and_uses_config_mount(monkeypatch, tmp_path):
    root = station(tmp_path, [item()], {"tone": video(rights_scope="eu")})
    _, rows, np, _, icy = run_player(monkeypatch, root, seconds=1, live=True)
    assert icy == ["Patefona · Surface noise"]
    assert rows[0]["mount_scope"] == np[-1]["scope"] == "world"


@pytest.mark.parametrize("reload_mode", ["held", "broken", "missing"])
def test_boundary_reload_suppresses_decoded_tail_and_preserves_overlap_clock(monkeypatch, tmp_path, reload_mode):
    its = [item(d=3), item(ref="other", t=2, d=.5, i=1, h="b"*64, x=1),
           item(ref="third", t=2.5, d=1, i=2, h="c"*64)]
    videos = {r: video(title=r) for r in ("tone", "other", "third")}
    root = station(tmp_path, its, videos)
    schedule_before = (root / f"data/schedule/{DATE}.json").read_bytes()
    def update(n, _):
        if n != 1:
            return
        path = root / "data/catalog.json"
        if reload_mode == "missing":
            path.unlink()
        elif reload_mode == "broken":
            path.write_text("{")
        else:
            videos["tone"]["hold"] = True
            json_write(path, {"videos": videos, "scenes": []})
            os.utime(path, ns=(1, path.stat().st_mtime_ns+1000))
    pcm, rows, np, commands, _ = run_player(monkeypatch, root, seconds=3.5, before_decode=update)
    assert len(pcm) == round(3.5*p.RATE)*p.BPS
    assert (root / f"data/schedule/{DATE}.json").read_bytes() == schedule_before
    first = [r for r in rows if r["schedule_h"] == its[0]["h"]]
    assert len(first) == 2
    music, noise = first
    assert music["kind"] == "music" and music["ts_end"] == EPOCH+2
    assert music["short_play"] is True and music["short_s"] == 1
    assert noise["kind"] == "lost" and noise["segment"] == "overlap_tail"
    assert noise["ts_start"] == EPOCH+2 and noise["ts_end"] == EPOCH+3
    assert noise["replacement_reason"] == ("hold" if reload_mode == "held" else "catalog_unavailable")
    assert np[1]["overlap_replacements"][0]["scheduled_ref"] == "tone"
    # The forbidden mastered file was decoded at its initially allowed boundary only.
    assert sum(str(root / "mastered/tone.flac") in c for c in commands) == 1
    if reload_mode != "held":
        assert amplitude(pcm[round(2*p.RATE)*p.BPS:]) < .002
        assert all(r["kind"] == "lost" for r in rows if r["scheduled_ref"] != "tone")


def test_buffer_carry_rights_recheck_never_reopens_source(monkeypatch, tmp_path):
    root = station(tmp_path, [item()], {"tone": video()})
    monkeypatch.setattr(p, "RADIO", root)
    logs = []
    class Writer:
        emit = staticmethod(lambda row: logs.append(copy.deepcopy(row)))
    carry = p.CarryAudio(Writer())
    n = p.RATE*p.BPS
    carry.add(array("f", [.75]*(n//4)).tobytes(), {"kind": "music", "ref": "tone", "date": DATE,
              "schedule_h": "a"*64, "scheduled_kind": "music", "scheduled_ref": "tone",
              "ts_start": EPOCH, "ts_end": EPOCH+2, "short_s": 0}, item(d=3), item(d=3))
    monkeypatch.setattr(p, "music_src", mock.Mock(side_effect=AssertionError("must not open held file")))
    changes = carry.recheck({"videos": {"tone": video(rights_scope="eu")}}, "world", True, p.DSP_DEFAULTS)
    assert changes[0]["replacement_reason"] == "rights_scope"
    pcm = carry.peek(n)
    assert len(pcm) == n and max(abs(x) for x in array("f", pcm)) < .1
    carry.consume(n//2)
    assert len(logs) == 1  # final row waits until its last bytes have actually been committed
    carry.consume(n//2)
    assert len(logs) == 2 and logs[-1]["ts_end"] == EPOCH+3


@pytest.mark.parametrize("offset", [0, 2.5])
def test_blocked_incoming_overlap_or_join_cannot_open_mastered_or_restored(monkeypatch, tmp_path, offset):
    its = [item(d=3), item(ref="blocked", t=2, d=2, i=1, h="b"*64, x=1)]
    root = station(tmp_path, its, {"tone": video(), "blocked": video(rights_scope="eu")})
    for rel in ("mastered/blocked.flac", "restored/files/blocked.flac"):
        shutil.copyfile(root / "mastered/tone.flac", root / rel)
    pcm, rows, np, commands, _ = run_player(monkeypatch, root, seconds=4-offset, offset=offset)
    assert len(pcm) == round((4-offset)*p.RATE)*p.BPS
    assert not any("blocked.flac" in arg for cmd in commands for arg in cmd)
    denied = next(r for r in rows if r["scheduled_ref"] == "blocked")
    assert denied["kind"] == "lost" and denied["ref"] == "surface-noise"
    assert np[-1]["h"] == its[1]["h"] and np[-1]["scheduled_ref"] == "blocked"
    if offset:
        assert not any("mastered/tone.flac" in arg for cmd in commands for arg in cmd)
        assert amplitude(pcm) < .002
    else:
        allowed = next(r for r in rows if r["scheduled_ref"] == "tone")
        assert allowed["ts_end"] == EPOCH+3 and not allowed["short_play"]
        assert amplitude(pcm[round(3.2*p.RATE)*p.BPS:]) < .002


def test_empty_decoder_is_recorded_as_silence_not_music(monkeypatch, tmp_path):
    root = station(tmp_path, [item()], {"tone": video()})
    (root / "mastered/tone.flac").unlink()
    (root / "library/tone.wav").write_bytes(b"not an audio file")
    pcm, rows, np, _, _ = run_player(monkeypatch, root, seconds=2)
    assert pcm == b"\0"*(2*p.RATE*p.BPS)
    assert rows[0]["kind"] == "lost" and rows[0]["ref"] == "silence"
    assert rows[0]["replacement_reason"] == "decoder_failure" and rows[0]["short_play"]
    assert len(np) == 1 and np[0]["ref"] == "silence"
    assert not {"literary", "literary_status", "recording_title"}.intersection(np[-1])


@pytest.mark.parametrize("consumed,missing", [(0, 1.0), (.25, .75), (.75, .5)])
def test_revoked_partially_decoded_tail_does_not_double_count_padding(monkeypatch, tmp_path, consumed, missing):
    root = station(tmp_path, [item()], {"tone": video()})
    monkeypatch.setattr(p, "RADIO", root)
    logs = []
    class Writer:
        emit = staticmethod(lambda row: logs.append(copy.deepcopy(row)))
    carry = p.CarryAudio(Writer())
    n = p.RATE*p.BPS
    pcm = array("f", [.1]*(n//8)).tobytes() + b"\0"*(n//2)
    carry.add(pcm, {"kind": "music", "ref": "tone", "date": DATE,
              "schedule_h": "a"*64, "scheduled_kind": "music", "scheduled_ref": "tone",
              "ts_start": EPOCH, "ts_end": EPOCH+2, "short_play": True, "short_s": .5},
              item(d=3), item(d=3), missing_tail_bytes=n//2)
    carry.consume(round(consumed*n))
    carry.recheck({"videos": {"tone": video(hold=True)}}, "world", True, p.DSP_DEFAULTS)
    assert logs[0]["short_s"] == missing
    assert logs[0]["ts_end"] == EPOCH+2+consumed
    carry.consume(len(carry))
    assert logs[-1]["kind"] == "lost" and logs[-1]["short_s"] == 0
    assert logs[-1]["short_play"] is False and logs[-1]["ts_end"] == EPOCH+3


def native_schedule(tmp_path):
    root = tmp_path / "attest"
    st = root / "station.json"
    cat = root / "catalog.json"
    sched = root / "schedule"
    json_write(st, {"station": "test-radio", "tz": "UTC"})
    json_write(cat, {"videos": {}, "scenes": []})
    it = item()
    del it["h"]
    genesis = "f" * 64
    it["h"] = attest._sha256_str(genesis + attest._canon_utf8(it))
    day = {"date": DATE, "tz": "UTC", "start": EPOCH, "end": EPOCH+2, "prev_head": genesis,
           "head": it["h"], "items": [it]}
    json_write(sched / f"{DATE}.json", day)
    json_write(sched / "index.json", {"schema": attest.BROADCAST_INDEX_SCHEMA, "genesis": genesis,
                                      "days": [{"date": DATE, "start": EPOCH, "end": EPOCH+2, "head": it["h"]}]})
    return root, st, cat, sched, it, genesis


def raw_row(it, replacement=False):
    return {"date": DATE, "kind": "lost" if replacement else it["k"],
            "ref": "surface-noise" if replacement else it["ref"], "schedule_h": it["h"],
            "ts_start": EPOCH, "ts_end": EPOCH+2,
            **({"scheduled_kind": it["k"], "scheduled_ref": it["ref"], "replacement_reason": "rights_scope"}
               if replacement else {})}


def test_legacy_chain_bytes_are_identical_and_replacement_is_hashed(tmp_path):
    root, st, cat, sched, it, genesis = native_schedule(tmp_path)
    raw = root / "raw.jsonl"
    raw.write_text(json.dumps(raw_row(it))+"\n")
    kw = dict(schedule_genesis=genesis, day_date=DATE, scheduled_by_hash={it["h"]: it})
    new, _ = attest._materialize_chained_asrun(raw, **kw, chained_out_path=root / "new.jsonl")
    fixture = json.loads((ROOT / "tests/fixtures/legacy-asrun-chain.json").read_text())
    assert fixture["item"] == it
    assert (root / "new.jsonl").read_text() == fixture["expected_chained_bytes"]
    raw.write_text(json.dumps(raw_row(it, True))+"\n")
    actual, _ = attest._materialize_chained_asrun(raw, **kw, chained_out_path=root / "replacement.jsonl")
    assert actual[0]["h"] != new[0]["h"]
    assert actual[0]["item"] == it["h"] and actual[0]["rendered"]["ref"] == "surface-noise"
    assert attest._reconcile_entries([it], actual, 5) == {
        "scheduled": 1, "on_time": 0, "late": 0, "early": 0, "missed": 1, "extra": 0, "replaced": 1}
    bad = raw_row(it, True) | {"scheduled_ref": "unrelated"}
    raw.write_text(json.dumps(bad)+"\n")
    with pytest.raises(attest.AttestError, match="disagrees"):
        attest._materialize_chained_asrun(raw, **kw, chained_out_path=root / "bad.jsonl")


def test_signed_receipt_calls_noise_replacement_not_original_music(tmp_path):
    root, st, cat, sched, it, genesis = native_schedule(tmp_path)
    raw = root / "asrun.jsonl"
    raw.write_text(json.dumps(raw_row(it, True))+"\n")
    signer = attest.LocalBroadcastSigner(attest.Ed25519PrivateKey.generate(), "test-local")
    pub = attest.publish_day_receipt(day_date=DATE, scope="world", station_path=st, catalog_path=cat,
                                    schedule_dir=sched, asrun_path=raw, site_dir=root / "site", signer=signer)
    receipt = json.loads(pub.receipt_path.read_text())
    events = receipt["journal"]["events"]
    replacement = next(e for e in events if e["event"] == "slot_replaced")
    assert replacement["kind"] == "lost" and replacement["ref"] == "surface-noise"
    assert replacement["scheduled_ref"] == "tone" and replacement["item_hash"] == it["h"]
    assert replacement["origin"] == "synthetic"
    assert not any(e["event"] == "slot_aired" for e in events)
    assert pub.reconciliation["missed"] == pub.reconciliation["replaced"] == 1
    result = attest.verify_published_receipt(pub.receipt_path.read_bytes(), public_key_path=pub.jwks_path)
    assert result.ok, result.errors
    with pytest.raises(attest.AttestError, match="require-complete"):
        attest.publish_day_receipt(day_date=DATE, scope="world", station_path=st, catalog_path=cat,
                                  schedule_dir=sched, asrun_path=raw, site_dir=root / "strict-site", signer=signer,
                                  require_complete_asrun=True)


def test_aircheck_backfill_keeps_replacement_and_refuses_conflicting_cues(tmp_path):
    root, st, cat, sched, it, genesis = native_schedule(tmp_path)
    archive = root / "archive"
    cue = {"t": it["t"], "d": it["d"], "k": "lost", "ref": "surface-noise", "h": it["h"],
           "scheduled_kind": "music", "scheduled_ref": "tone", "replacement_reason": "hold",
           "logged_at": "2020-01-01T00:00:01Z"}
    path = archive / DATE / "tracks-world.jsonl"
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps(cue)+"\n")
    rows = backfill.reconstruct_asrun_rows(schedule_day_path=sched / f"{DATE}.json", archive_dir=archive, scope="world")
    assert rows[0]["kind"] == "lost" and rows[0]["ref"] == "surface-noise"
    assert rows[0]["scheduled_ref"] == "tone" and rows[0]["replacement_reason"] == "hold"
    other = cue | {"k": "music", "ref": "tone", "logged_at": "2020-01-01T00:00:01.5Z"}
    path.write_text(json.dumps(cue)+"\n"+json.dumps(other)+"\n")
    with pytest.raises(ValueError, match="conflicting renderings"):
        backfill.reconstruct_asrun_rows(schedule_day_path=sched / f"{DATE}.json", archive_dir=archive, scope="world")
