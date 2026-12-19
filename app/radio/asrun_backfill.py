"""Reconstruct Patefona `asrun-{scope}-{YYYY-MM-DD}.jsonl` from aircheck logs + schedule JSON.

Used on day 1 (or after an unlogged playout window) to backfill verifiable as-run logs for
`2026-11-30` / `2026-12-01` from:
  - `archive/{YYYY-MM-DD}/tracks-{scope}.jsonl` (15 s polled `nowplaying` transitions, UTC-dated)
  - `archive/silences.jsonl` (FFmpeg `silencedetect` start/end events across mounts)
  - `<schedule_dir>/{YYYY-MM-DD}.json` (deployed schedule day in station local time, e.g. Europe/Moscow)

CLI:
    python3 -I app/radio/asrun_backfill.py \\
        --schedule app/radio/data/schedule \\
        --archive /srv/patefona/archive \\
        --date 2026-12-01 --scope eu
"""
from __future__ import annotations

import argparse
import json
import os
import tempfile
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SCOPE_MOUNTS: dict[str, frozenset[str]] = {
    "eu": frozenset({"/radio.mp3", "/radio-warm.mp3", "/radio-eu.mp3", "/radio-eu-warm.mp3"}),
    "world": frozenset({"/radio-world.mp3", "/radio-world-warm.mp3"}),
    "kids": frozenset({"/radio-kids.mp3", "/radio-kids-warm.mp3"}),
}

DEFAULT_POLL_INTERVAL_S = 15.0


def _parse_iso_ts(raw: str) -> float:
    return datetime.fromisoformat(raw.replace("Z", "+00:00")).astimezone(timezone.utc).timestamp()


def mounts_for_scope(scope: str) -> frozenset[str]:
    norm = scope.strip().lower()
    if norm in SCOPE_MOUNTS:
        return SCOPE_MOUNTS[norm]
    return frozenset({f"/radio-{norm}.mp3", f"/radio-{norm}-warm.mp3"})


def filter_silences_for_scope(
    silences_path: Path | None,
    *,
    scope: str,
    day_start: float,
    day_end: float,
) -> list[dict[str, Any]]:
    """Return silence events from `silences.jsonl` matching `scope` mounts within `[day_start, day_end)`."""
    if silences_path is None or not Path(silences_path).is_file():
        return []
    allowed_mounts = mounts_for_scope(scope)
    rows: list[dict[str, Any]] = []
    for line_no, raw in enumerate(Path(silences_path).read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if not line:
            continue
        try:
            ev = json.loads(line)
        except ValueError as exc:
            raise ValueError(f"{silences_path}:{line_no}: invalid JSON ({exc})") from exc
        if not isinstance(ev, dict):
            raise ValueError(f"{silences_path}:{line_no}: expected JSON object")
        epoch = ev.get("epoch")
        if not isinstance(epoch, (int, float)) or isinstance(epoch, bool):
            continue
        mount = str(ev.get("mount") or "")
        if mount and mount not in allowed_mounts:
            continue
        if day_start <= float(epoch) < day_end:
            rows.append(ev)
    return rows


def _silence_intervals(events: list[dict[str, Any]], day_end: float) -> list[tuple[float, float]]:
    """Pair `silence_start` / `silence_end` per mount into `(start_epoch, end_epoch)` intervals."""
    active_by_mount: dict[str, float] = {}
    intervals: list[tuple[float, float]] = []
    for ev in sorted(events, key=lambda r: float(r["epoch"])):
        mount = str(ev.get("mount") or "")
        ep = float(ev["epoch"])
        kind = str(ev.get("event") or "")
        if kind == "silence_start":
            active_by_mount.setdefault(mount, ep)
        elif kind == "silence_end":
            dur = float(ev.get("duration_s") or 0.0)
            st = active_by_mount.pop(mount, max(0.0, ep - dur))
            if ep > st:
                intervals.append((st, ep))
        elif dur := float(ev.get("duration_s") or 0.0):
            intervals.append((max(0.0, ep - dur), ep))
    for st in active_by_mount.values():
        if day_end > st:
            intervals.append((st, day_end))
    if not intervals:
        return []
    intervals.sort()
    merged: list[tuple[float, float]] = [intervals[0]]
    for st, en in intervals[1:]:
        prev_st, prev_en = merged[-1]
        if st <= prev_en:
            merged[-1] = (prev_st, max(prev_en, en))
        else:
            merged.append((st, en))
    return merged


def _overlap_seconds(a0: float, a1: float, intervals: list[tuple[float, float]]) -> float:
    total = 0.0
    for b0, b1 in intervals:
        if b1 <= a0:
            continue
        if b0 >= a1:
            break
        total += max(0.0, min(a1, b1) - max(a0, b0))
    return total


def _candidate_track_logs(archive_dir: Path, day_date: str, scope: str) -> list[Path]:
    d = date.fromisoformat(day_date)
    paths: list[Path] = []
    for delta in (-1, 0, 1):
        sub = archive_dir / (d + timedelta(days=delta)).isoformat() / f"tracks-{scope}.jsonl"
        if sub.is_file():
            paths.append(sub)
    flat = archive_dir / f"tracks-{scope}.jsonl"
    if flat.is_file() and flat not in paths:
        paths.append(flat)
    return paths


def reconstruct_asrun_rows(
    *,
    schedule_day_path: Path,
    archive_dir: Path,
    scope: str = "eu",
    silences_path: Path | None = None,
    poll_interval_s: float = DEFAULT_POLL_INTERVAL_S,
) -> list[dict[str, Any]]:
    """Reconstruct ordered `asrun-{scope}-{YYYY-MM-DD}.jsonl` rows for one broadcast day."""
    day_doc = json.loads(Path(schedule_day_path).read_text(encoding="utf-8"))
    day_date = str(day_doc["date"])
    day_start = float(day_doc["start"])
    day_end = float(day_doc["end"])
    items: list[dict[str, Any]] = list(day_doc.get("items") or [])
    sched_by_h: dict[str, dict[str, Any]] = {str(it["h"]): it for it in items if it.get("h")}

    resolved_silences = (
        Path(silences_path)
        if silences_path is not None
        else (Path(archive_dir) / "silences.jsonl")
    )
    silence_events = filter_silences_for_scope(
        resolved_silences,
        scope=scope,
        day_start=day_start,
        day_end=day_end,
    )
    sil_intervals = _silence_intervals(silence_events, day_end)

    matched_obs: dict[int, float] = {}  # slot_index -> earliest logged_at epoch
    matched_cues: dict[int, dict[str, Any]] = {}
    unmatched_cues: list[tuple[float, dict[str, Any]]] = []
    seen_unmatched: set[tuple[Any, ...]] = set()
    had_pre_midnight_cue = False
    had_post_midnight_cue = False

    for track_path in _candidate_track_logs(Path(archive_dir), day_date, scope):
        for line_no, raw in enumerate(track_path.read_text(encoding="utf-8").splitlines(), 1):
            line = raw.strip()
            if not line:
                continue
            try:
                cue = json.loads(line)
            except ValueError as exc:
                raise ValueError(f"{track_path}:{line_no}: invalid JSON ({exc})") from exc
            if not isinstance(cue, dict):
                continue
            logged_raw = cue.get("logged_at")
            logged_ep = _parse_iso_ts(logged_raw) if isinstance(logged_raw, str) and logged_raw else None
            cue_t = cue.get("t")
            anchor_t = float(cue_t) if isinstance(cue_t, (int, float)) and not isinstance(cue_t, bool) else logged_ep
            if anchor_t is None:
                continue
            probe_ep = logged_ep if logged_ep is not None else anchor_t
            if day_start - 600.0 <= probe_ep < day_start or day_start - 600.0 <= anchor_t < day_start:
                had_pre_midnight_cue = True
            if day_end <= probe_ep <= day_end + 600.0 or day_end <= anchor_t <= day_end + 600.0:
                had_post_midnight_cue = True

            cue_h = str(cue.get("h") or "")
            if cue_h and cue_h in sched_by_h:
                sched_it = sched_by_h[cue_h]
                idx = int(sched_it["i"])
                if cue.get("overlap_replacements"):
                    raise ValueError("overlap replacement requires the original playout as-run log")
                previous = matched_cues.get(idx)
                if previous is not None and (previous.get("k"), previous.get("ref")) != (cue.get("k"), cue.get("ref")):
                    raise ValueError("conflicting renderings of a slot require the original playout as-run log")
                obs_ts = logged_ep if logged_ep is not None else float(sched_it["t"])
                if idx not in matched_obs or obs_ts < matched_obs[idx]:
                    matched_obs[idx] = obs_ts
                    matched_cues[idx] = cue
                continue

            if day_start <= anchor_t < day_end:
                dedup_key = (round(anchor_t, 4), str(cue.get("ref") or ""), cue_h)
                if dedup_key not in seen_unmatched:
                    seen_unmatched.add(dedup_key)
                    unmatched_cues.append((logged_ep if logged_ep is not None else anchor_t, cue))

    rows_by_slot: dict[int, dict[str, Any]] = {}
    on_time_slots: set[int] = set()

    for idx, obs_ts in sorted(matched_obs.items()):
        it = items[idx]
        sched_t = float(it["t"])
        sched_d = float(it["d"])
        # Aircheck polls nowplaying every `poll_interval_s` (15 s); allow up to 4.0 s early lead
        # (`PIPE_BYTES` ~2.97 s PCM prefill) and one polling window after `sched_t`.
        if sched_t - 4.0 <= obs_ts <= sched_t + poll_interval_s + 5.0:
            ts_start = round(sched_t, 4)
            on_time_slots.add(idx)
        else:
            ts_start = round(obs_ts, 4)
        ts_end = round(ts_start + sched_d, 4)
        short_s = round(_overlap_seconds(ts_start, ts_end, sil_intervals), 4)
        rows_by_slot[idx] = {
            "date": day_date,
            "kind": str(it["k"]),
            "mount_scope": scope,
            "observed_at": round(obs_ts, 3),
            "ref": str(it["ref"]),
            "relaxed": list(it.get("relaxed") or []),
            "schedule_h": str(it["h"]),
            "scheduled_d": round(sched_d, 4),
            "scheduled_t": round(sched_t, 4),
            "short_play": bool(short_s > 0.0),
            "short_s": short_s,
            "slot_index": idx,
            "source": "aircheck_observed",
            "ts_end": ts_end,
            "ts_start": ts_start,
        }
        cue = matched_cues[idx]
        # A shared schedule hash must never turn observed replacement noise into music.
        if ("scheduled_kind" in cue or "scheduled_ref" in cue or cue.get("replacement_reason")
                or (cue.get("k", it["k"]), cue.get("ref", it["ref"])) != (it["k"], it["ref"])):
            for field, key in (("scheduled_kind", "k"), ("scheduled_ref", "ref")):
                if field in cue and cue[field] != it[key]:
                    raise ValueError(f"observed {field} disagrees with schedule hash")
            rows_by_slot[idx].update({"kind": str(cue.get("k") or it["k"]),
                                      "ref": str(cue.get("ref") or it["ref"]),
                                      "scheduled_kind": it["k"], "scheduled_ref": it["ref"]})
            if cue.get("replacement_reason"):
                rows_by_slot[idx]["replacement_reason"] = str(cue["replacement_reason"])

    # Reconstruct short non-music transitions (sweepers, station IDs, :00/:30 bells & ticks)
    # bracketed between two consecutive on-time observed slots when no silence occurred in the span.
    sorted_matched = sorted(rows_by_slot)
    max_bracket_item_s = poll_interval_s * 2.5
    def _emit_bracketed(span_slots: list[dict[str, Any]]) -> None:
        for mid_it in span_slots:
            mid_idx = int(mid_it["i"])
            sched_t = round(float(mid_it["t"]), 4)
            sched_d = round(float(mid_it["d"]), 4)
            rows_by_slot[mid_idx] = {
                "date": day_date,
                "kind": str(mid_it["k"]),
                "mount_scope": scope,
                "ref": str(mid_it["ref"]),
                "relaxed": list(mid_it.get("relaxed") or []),
                "schedule_h": str(mid_it["h"]),
                "scheduled_d": sched_d,
                "scheduled_t": sched_t,
                "short_play": False,
                "short_s": 0.0,
                "slot_index": mid_idx,
                "source": "aircheck_bracketed",
                "ts_end": round(sched_t + sched_d, 4),
                "ts_start": sched_t,
            }

    def _is_short_non_music(span_slots: list[dict[str, Any]]) -> bool:
        return bool(span_slots) and all(
            it.get("k") not in ("music", "item") and float(it.get("d", 999)) <= max_bracket_item_s
            for it in span_slots
        )

    for a_idx, b_idx in zip(sorted_matched, sorted_matched[1:]):
        if b_idx <= a_idx + 1:
            continue
        if a_idx not in on_time_slots or b_idx not in on_time_slots:
            continue
        span_slots = items[a_idx + 1 : b_idx]
        if not _is_short_non_music(span_slots):
            continue
        span_start = float(items[a_idx]["t"])
        span_end = float(items[b_idx]["t"])
        if _overlap_seconds(span_start, span_end, sil_intervals) > 0.0:
            continue
        _emit_bracketed(span_slots)

    # Bracket across 00:00 day-start / 24:00 day-end boundaries when adjacent day had live cues and 0 silence.
    if sorted_matched:
        first_idx = sorted_matched[0]
        if first_idx > 0 and first_idx in on_time_slots and had_pre_midnight_cue:
            head_slots = items[:first_idx]
            first_t = float(items[first_idx]["t"])
            has_unmatched_head = any(day_start <= float(c.get("t") or obs) < first_t for obs, c in unmatched_cues)
            if _is_short_non_music(head_slots) and not has_unmatched_head and _overlap_seconds(day_start, first_t, sil_intervals) == 0.0:
                _emit_bracketed(head_slots)
        last_idx = sorted_matched[-1]
        if last_idx < len(items) - 1 and last_idx in on_time_slots and had_post_midnight_cue:
            tail_slots = items[last_idx + 1 :]
            last_t = float(items[last_idx]["t"])
            has_unmatched_tail = any(last_t <= float(c.get("t") or obs) < day_end for obs, c in unmatched_cues)
            if _is_short_non_music(tail_slots) and not has_unmatched_tail and _overlap_seconds(last_t, day_end, sil_intervals) == 0.0:
                _emit_bracketed(tail_slots)

    out_rows: list[dict[str, Any]] = list(rows_by_slot.values())

    for obs_ts, cue in unmatched_cues:
        cue_t = cue.get("t")
        ts_start = round(float(cue_t) if isinstance(cue_t, (int, float)) else obs_ts, 4)
        cue_d = float(cue.get("d") or poll_interval_s)
        ts_end = round(ts_start + max(0.1, cue_d), 4)
        short_s = round(_overlap_seconds(ts_start, ts_end, sil_intervals), 4)
        row: dict[str, Any] = {
            "date": day_date,
            "kind": str(cue.get("k") or "music"),
            "mount_scope": scope,
            "observed_at": round(obs_ts, 3),
            "ref": str(cue.get("ref") or "unscheduled"),
            "relaxed": list(cue.get("relaxed") or []),
            "schedule_h": "",
            "scheduled_d": round(cue_d, 4),
            "scheduled_t": ts_start,
            "short_play": bool(short_s > 0.0),
            "short_s": short_s,
            "slot_index": -1,
            "source": "aircheck_unmatched_h",
            "ts_end": ts_end,
            "ts_start": ts_start,
        }
        if cue.get("h"):
            row["observed_h"] = str(cue["h"])
        out_rows.append(row)

    out_rows.sort(key=lambda r: (float(r["ts_start"]), r["slot_index"] if int(r["slot_index"]) >= 0 else 10**9))
    return out_rows


def backfill_asrun_file(
    *,
    schedule_dir: Path,
    archive_dir: Path,
    day_date: str,
    scope: str = "eu",
    out_path: Path | None = None,
    silences_path: Path | None = None,
    poll_interval_s: float = DEFAULT_POLL_INTERVAL_S,
) -> tuple[Path, list[dict[str, Any]]]:
    """Build and atomically write `asrun-{scope}-{YYYY-MM-DD}.jsonl`."""
    schedule_dir = Path(schedule_dir)
    day_path = schedule_dir / f"{day_date}.json"
    if not day_path.is_file():
        raise FileNotFoundError(f"schedule day JSON not found: {day_path}")
    target = Path(out_path) if out_path is not None else (schedule_dir / f"asrun-{scope}-{day_date}.jsonl")
    rows = reconstruct_asrun_rows(
        schedule_day_path=day_path,
        archive_dir=Path(archive_dir),
        scope=scope,
        silences_path=silences_path,
        poll_interval_s=poll_interval_s,
    )
    target.parent.mkdir(parents=True, exist_ok=True)
    body = "".join(
        json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n"
        for r in rows
    )
    fd, tmp_name = tempfile.mkstemp(prefix=f".{target.name}.", dir=str(target.parent))
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(body)
        os.chmod(tmp, 0o644)
        os.replace(tmp, target)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    return target, rows


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--schedule", type=Path, required=True, help="Schedule directory containing YYYY-MM-DD.json")
    ap.add_argument("--archive", type=Path, required=True, help="Aircheck archive root (tracks-*.jsonl, silences.jsonl)")
    ap.add_argument("--date", required=True, help="Broadcast date YYYY-MM-DD")
    ap.add_argument("--scope", default="eu", help="Mount scope (eu, world, kids)")
    ap.add_argument("--silences", type=Path, help="Optional override path to silences.jsonl")
    ap.add_argument("--out", type=Path, help="Output JSONL path (default: <schedule>/asrun-{scope}-{date}.jsonl)")
    ap.add_argument("--poll-interval", type=float, default=DEFAULT_POLL_INTERVAL_S)
    args = ap.parse_args(argv)

    out_path, rows = backfill_asrun_file(
        schedule_dir=args.schedule,
        archive_dir=args.archive,
        day_date=args.date,
        scope=args.scope,
        out_path=args.out,
        silences_path=args.silences,
        poll_interval_s=args.poll_interval,
    )
    matched = sum(1 for r in rows if r.get("schedule_h"))
    short_cnt = sum(1 for r in rows if r.get("short_play"))
    print(f"wrote {out_path} ({len(rows)} rows: {matched} schedule-matched, {short_cnt} short_play)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
