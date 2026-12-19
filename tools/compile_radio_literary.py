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
SPEC = importlib.util.spec_from_file_location("radio_literary", ROOT / "app/radio/literary.py")
literary = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(literary)

SUMMARY_KEYS = ("group_id", "kind", "book_title_ru", "book_title_en", "author_ru", "author_en",
                "chapter_ru", "chapter_en", "confidence", "evidence_status", "scope")


def compile_index(catalog: dict, batches: list[dict], *, allow_incomplete: bool = False) -> dict:
    videos = catalog.get("videos")
    if not isinstance(videos, dict) or catalog.get("station_mode") == "kids":
        raise ValueError("an adult radio catalogue is required")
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
    playable = {ref for ref, video in videos.items() if video.get("playable") is True}
    missing = sorted(playable - records.keys())
    unresolved = sorted(ref for ref in playable & records.keys() if works[records[ref]["group_id"]]["kind"] == "unknown")
    if not allow_incomplete and (missing or unresolved):
        raise ValueError(f"literary coverage incomplete: {len(missing)} missing, {len(unresolved)} unresolved; "
                         f"first IDs: {', '.join((missing + unresolved)[:12])}")
    # A title must survive the actual wire/attribution budget for every covered
    # recording, including inactive members. This never changes eligibility.
    for ref, mapping in records.items():
        literary.attributed_title(videos[ref], works[mapping["group_id"]])
    content = {"works": works, "records": records}
    index = {"schema_version": 1, "revision": hashlib.sha256(literary.canonical(content)).hexdigest(),
             "catalog_sha256": catalog.get("source_sha256") or hashlib.sha256(literary.canonical(catalog)).hexdigest(),
             "coverage": {"playable": len(playable), "covered_playable": len(playable & records.keys()),
                          "recordings": len(records), "groups": len(works), "batches": len(batch_ids),
                          "missing": missing, "unresolved": unresolved,
                          "complete": not missing and not unresolved,
                          "playable_tombstones": sorted(ref for ref in playable if videos[ref].get("tombstone") is True)},
             **content}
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
    summary = {"schema_version": 1, "revision": index["revision"], "coverage": index["coverage"],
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
