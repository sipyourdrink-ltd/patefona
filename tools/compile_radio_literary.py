#!/usr/bin/env python3
"""Validate reviewed batches against a catalogue and build radio/site metadata.

No catalogue, playlist, rights flag or service is changed. The default build
fails for any uncovered playable ID or unresolved relation. --allow-incomplete
exists only for a review preview and marks its coverage as incomplete.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("radio_playout", ROOT / "app/radio/playout.py")
playout = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(playout)
literary = playout.literary

SUMMARY_KEYS = ("group_id", "kind", "book_title_ru", "book_title_en", "author_ru", "author_en",
                "chapter_ru", "chapter_en", "confidence", "evidence_status", "scope")


def compile_index(catalog: dict, batches: list[dict], *, allow_incomplete: bool = False) -> dict:
    return _compile(catalog, batches, preview=allow_incomplete, subset=None)


def compile_subset(catalog: dict, batch: dict, allowlist: set[str]) -> dict:
    """A reviewed release covers exactly its nonempty, currently playable set."""
    return compile_subsets(catalog, [batch], allowlist)


def compile_subsets(catalog: dict, batches: list[dict], allowlist: set[str]) -> dict:
    """Compile the exact union, checking each batch's own identities."""
    if not allowlist:
        raise ValueError("empty release allowlist")
    return _compile(catalog, batches, preview=False, subset=allowlist)


def _compile(catalog: dict, batches: list[dict], *, preview: bool, subset: set[str] | None) -> dict:
    videos = catalog.get("videos")
    if not isinstance(videos, dict) or catalog.get("station_mode") == "kids":
        raise ValueError("an adult radio catalogue is required")
    # Require the union of both adult regions. Local media availability is
    # deliberately irrelevant on a build host without the audio library.
    playable, excluded = set(), {}
    for ref, video in sorted(videos.items()):
        if not isinstance(video, dict):
            raise ValueError(f"invalid catalogue entry: {ref}")
        if video.get("playable") is not True:
            continue
        eu = playout.music_denial(ref, catalog, "eu")
        world = playout.music_denial(ref, catalog, "world")
        if eu is None or world is None:
            playable.add(ref)
        else:
            excluded[ref] = eu
    if not playable:
        raise ValueError("no eligible adult recordings in catalogue")
    works, records, batch_ids = {}, {}, set()
    for batch in batches:
        batch_id = batch.get("batch_id")
        if batch.get("schema_version") != 1 or not isinstance(batch_id, str) or batch_id in batch_ids:
            raise ValueError("invalid or duplicate research batch")
        batch_ids.add(batch_id)
        if not isinstance(batch.get("results"), list):
            raise ValueError(f"batch has no results: {batch_id}")
        reviewed = batch.get("recording_identities")
        if not isinstance(reviewed, dict):
            raise ValueError(f"batch lacks reviewed recording identities: {batch_id}")
        batch_members = set()
        for row in batch["results"]:
            literary.validate_reference(row)
            group = row["group_id"]
            if group in works:
                raise ValueError(f"duplicate group: {group}")
            members = row.get("recording_ids")
            if not isinstance(members, list) or not members or len(members) != len(set(members)):
                raise ValueError(f"empty or duplicate recording membership: {group}")
            works[group] = {key: row[key] for key in ["group_id", "kind", "confidence", "evidence_status", "scope",
                                                       "scene_ids", "sources", *literary.TEXT_LIMITS]}
            for ref in members:
                if not isinstance(ref, str) or not literary.RECORDING_ID.fullmatch(ref) or ref not in videos:
                    raise ValueError(f"unknown recording ID: {ref!r}")
                if ref in records:
                    raise ValueError(f"recording assigned twice: {ref}")
                approved_identity = reviewed.get(ref)
                if not isinstance(approved_identity, str) or not re.fullmatch(r"[a-f0-9]{64}", approved_identity):
                    raise ValueError(f"missing reviewed recording identity: {ref}")
                if approved_identity != literary.identity(ref, videos[ref]):
                    raise ValueError(f"reviewed recording identity changed: {ref}; a new evidence review is required")
                video = videos[ref]
                credit = [video.get(k) for k in ("title", "artist", "page", "work_year", "label", "catalog_no", "matrix")]
                # sources.py publishes the work with a filename fallback. Its
                # "composer" comes from writers, not the separate contributor credit.
                credit.extend([video.get("music") or Path(video["title"]).stem, video.get("writers")])
                records[ref] = {"group_id": group, "identity": approved_identity, "credit": credit}
                batch_members.add(ref)
        if set(reviewed) != batch_members:
            raise ValueError(f"reviewed identities and batch membership disagree: {batch_id}")
    missing = sorted(playable - records.keys())
    unresolved = sorted(ref for ref in playable & records.keys() if works[records[ref]["group_id"]]["kind"] == "unknown")
    if subset is not None:
        if subset != records.keys() or not subset <= playable:
            raise ValueError("release allowlist must match batch and contain only playable IDs")
        if unresolved:
            raise ValueError("unresolved release reference")
    elif not preview and (missing or unresolved):
        raise ValueError(f"literary coverage incomplete: {len(missing)} missing, {len(unresolved)} unresolved; "
                         f"first IDs: {', '.join((missing + unresolved)[:12])}")
    # A title must survive the actual wire/attribution budget for every covered
    # recording, including inactive members. This never changes eligibility.
    for ref, mapping in records.items():
        literary.attributed_title(videos[ref], works[mapping["group_id"]])
    # Historical approvals remain auditable in the batches. Retract their
    # metadata from both the runtime and the site when a recording is held.
    records = {ref: row for ref, row in records.items() if ref in playable}
    used = {row["group_id"] for row in records.values()}
    works = {group: work for group, work in works.items() if group in used}
    content = {"works": works, "records": records}
    index = {"schema_version": 1, "revision": hashlib.sha256(literary.canonical(content)).hexdigest(),
             "catalog_sha256": catalog.get("source_sha256") or hashlib.sha256(literary.canonical(catalog)).hexdigest(),
             "coverage": {"playable": len(playable), "covered_playable": len(playable & records.keys()),
                          "recordings": len(records), "groups": len(works), "batches": len(batch_ids),
                          "missing": missing, "unresolved": unresolved,
                          "complete": not missing and not unresolved,
                          "flagged_playable": len(playable) + len(excluded), "excluded": excluded,
                          "playable_tombstones": [ref for ref, reason in excluded.items() if reason == "tombstone"]},
             **content}
    if subset is not None:
        # Keep private exclusions and lists of uncovered IDs out of release payloads.
        coverage = index["coverage"]
        coverage["mode"] = "reviewed_subset"
        coverage["missing_count"] = len(coverage.pop("missing"))
        coverage["excluded_count"] = len(coverage.pop("excluded"))
        coverage.pop("playable_tombstones")
    literary.validate_index(index)
    return index


def write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_bytes(literary.canonical(value) + b"\n")
    temporary.replace(path)


def write_outputs(index: dict, output: Path) -> dict:
    generated = [output / "radio/literary.json", output / "site/data/literary/index.json"]
    write_json(output / "radio/literary.json", index)
    public_coverage = {k: v for k, v in index["coverage"].items() if k not in {"excluded", "playable_tombstones"}}
    summary = {"schema_version": 1, "revision": index["revision"], "coverage": public_coverage,
               "credits": {ref: row["credit"] for ref, row in index["records"].items()},
               "records": {ref: row["group_id"] for ref, row in index["records"].items()},
               "works": {group: {key: row[key] for key in SUMMARY_KEYS} for group, row in index["works"].items()}}
    write_json(output / "site/data/literary/index.json", summary)
    shards: dict[str, dict] = {f"{i:02x}": {} for i in range(64)}
    for ref, row in index["records"].items():
        shards[literary.shard(ref)][ref] = {**index["works"][row["group_id"]], "recording_id": ref,
                                         "revision": index["revision"]}
    for key, rows in shards.items():
        path = output / f"site/data/literary/{key}.json"
        write_json(path, {"schema_version": 1, "revision": index["revision"], "records": rows})
        generated.append(path)
    files = {str(path.relative_to(output)): {"sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                                           "bytes": path.stat().st_size}
             for path in sorted(generated)}
    receipt = {"schema_version": 1, "revision": index["revision"], "coverage": index["coverage"], "files": files}
    write_json(output / "build-receipt.json", receipt)
    return receipt


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog", type=Path, required=True)
    parser.add_argument("--batches", type=Path, default=ROOT / "data/radio-literary/batches")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--allow-incomplete", action="store_true")
    args = parser.parse_args()
    try:
        paths = sorted(args.batches.glob("*.json"))
        if not paths:
            raise ValueError("no research batches found")
        index = compile_index(json.loads(args.catalog.read_text(encoding="utf-8")),
                              [json.loads(path.read_text(encoding="utf-8")) for path in paths],
                              allow_incomplete=args.allow_incomplete)
        receipt = write_outputs(index, args.output)
        print(json.dumps({"revision": index["revision"], "coverage": index["coverage"],
                          "files": len(receipt["files"]), "bytes": sum(row["bytes"] for row in receipt["files"].values())}))
        return 0
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"radio-literary: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
