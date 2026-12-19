"""Reviewed literary references, separate from audio eligibility and rights.

The index is generated offline. Playout never searches for a plausible book or
matches a title fuzzily. A reference belongs to one exact catalogue identity.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
from pathlib import Path
from urllib.parse import urlsplit

KINDS = frozenset({"work_named", "work_heard", "cycle_heard", "same_recording", "comparison", "text_setting", "adaptation", "literary_response", "composer", "performer",
                   "editorial_scene", "editorial_theme", "unknown"})
EDITORIAL_KINDS = frozenset({"editorial_scene", "editorial_theme"})
LABELS = {
    "same_recording": "same recording", "work_heard": "work heard", "cycle_heard": "cycle heard", "comparison": "comparison",
    "work_named": "named work", "text_setting": "text setting", "adaptation": "adaptation",
    "literary_response": "literary response",
    "composer": "named composer", "performer": "named performer",
    "editorial_scene": "scene pairing", "editorial_theme": "theme pairing", "unknown": "unverified",
}
CREDITS_MARKER = "credits / attribution"
IDENTITY_FIELDS = ("title", "music", "writers", "page", "artist", "work_year", "label", "catalog_no", "matrix")
TEXT_LIMITS = {"work_title": 600, "book_title_ru": 300, "book_title_en": 300,
               "author_ru": 200, "author_en": 200, "chapter_ru": 300, "chapter_en": 300,
               "basis_ru": 900, "basis_en": 900, "editorial_ru": 400, "editorial_en": 400,
               "uncertainty_ru": 600, "uncertainty_en": 600}
OPTIONAL_TEXT = frozenset({"chapter_ru", "chapter_en", "uncertainty_ru", "uncertainty_en"})
SOURCE_KINDS = frozenset({"primary", "institution", "publisher", "catalog", "scholarship"})
SCOPES = frozenset({"composition", "text", "composer", "performer", "recording", "editorial"})
RECORDING_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
GROUP_ID = re.compile(r"^w-[a-f0-9]{16}$")


def canonical(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def identity(ref: str, recording: dict) -> str:
    """Flags and scheduling are deliberately outside this metadata fingerprint."""
    fields = {key: recording.get(key) for key in IDENTITY_FIELDS}
    return hashlib.sha256(canonical({"id": ref, **fields})).hexdigest()


def shard(ref: str) -> str:
    """FNV-1a, shared with the browser. Only 64 small, on-demand public files."""
    if not RECORDING_ID.fullmatch(ref):
        raise ValueError("invalid recording ID")
    value = 2166136261
    for byte in ref.encode("ascii"):
        value = ((value ^ byte) * 16777619) & 0xffffffff
    return f"{value & 63:02x}"


def validate_reference(row: dict) -> None:
    if not isinstance(row, dict) or not GROUP_ID.fullmatch(str(row.get("group_id", ""))):
        raise ValueError("invalid literary group ID")
    kind = row.get("kind")
    if kind not in KINDS or row.get("scope") not in SCOPES:
        raise ValueError(f"invalid relation kind or scope: {row['group_id']}")
    if kind == "same_recording" and (row.get("scope") != "recording" or row.get("confidence") != "high"):
        raise ValueError("same_recording requires high-confidence recording evidence")
    if kind in {"work_heard", "cycle_heard", "comparison"} and row.get("scope") != "composition":
        raise ValueError("work_heard, cycle_heard and comparison require composition evidence")
    expected_status = "unresolved" if kind == "unknown" else "editorial" if kind in EDITORIAL_KINDS else "verified"
    if row.get("evidence_status") != expected_status:
        raise ValueError(f"relation strength/status disagree: {row['group_id']}")
    if kind in EDITORIAL_KINDS and row["scope"] != "editorial":
        raise ValueError("an editorial pairing must have editorial scope")
    if row.get("confidence") not in {"high", "medium", "low"}:
        raise ValueError("invalid evidence confidence")
    for key, limit in TEXT_LIMITS.items():
        value = row.get(key)
        if not isinstance(value, str) or len(value) > limit or any(ord(c) < 32 for c in value):
            raise ValueError(f"invalid or overlong {key}: {row['group_id']}")
        if key not in OPTIONAL_TEXT and kind != "unknown" and not value.strip():
            raise ValueError(f"missing {key}: {row['group_id']}")
    scenes = row.get("scene_ids", [])
    if not isinstance(scenes, list) or any(type(s) is not int or s < 0 for s in scenes):
        raise ValueError("invalid scene IDs")
    sources = row.get("sources")
    if not isinstance(sources, list) or not 1 <= len(sources) <= 12:
        raise ValueError(f"missing or excessive evidence: {row['group_id']}")
    if kind == "same_recording" and (not any(isinstance(s, dict) and s.get("kind") == "primary" for s in sources)
                                    or not any(isinstance(s, dict) and s.get("kind") == "catalog" for s in sources)):
        raise ValueError("same_recording requires both primary and catalog sources")
    for source in sources:
        if not isinstance(source, dict) or source.get("kind") not in SOURCE_KINDS:
            raise ValueError("invalid source kind")
        url = urlsplit(str(source.get("url", "")))
        if url.scheme != "https" or not url.netloc or url.username or url.password:
            raise ValueError("evidence must use a public HTTPS URL")
        if any(not isinstance(source.get(k), str) or not source[k].strip() for k in ("title", "claim", "retrieved")):
            raise ValueError("incomplete evidence source")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", source["retrieved"]):
            raise ValueError("invalid evidence retrieval date")


def validate_index(index: dict) -> None:
    if not isinstance(index, dict) or index.get("schema_version") != 1:
        raise ValueError("unsupported literary index")
    if not re.fullmatch(r"[a-f0-9]{64}", str(index.get("revision", ""))):
        raise ValueError("invalid literary index revision")
    works, records = index.get("works"), index.get("records")
    if not isinstance(works, dict) or not isinstance(records, dict):
        raise ValueError("invalid literary index mappings")
    if hashlib.sha256(canonical({"works": works, "records": records})).hexdigest() != index["revision"]:
        raise ValueError("literary index content does not match its revision")
    for key, work in works.items():
        validate_reference(work)
        if work["group_id"] != key:
            raise ValueError("literary work key mismatch")
    for ref, record in records.items():
        if not RECORDING_ID.fullmatch(ref) or not isinstance(record, dict):
            raise ValueError("invalid literary recording entry")
        if record.get("group_id") not in works or not re.fullmatch(r"[a-f0-9]{64}", str(record.get("identity", ""))):
            raise ValueError("literary recording has no identified work")


class ReferenceIndex:
    """Reload only between tracks; a bad replacement keeps the last good index."""

    def __init__(self, path: Path):
        self.path = path
        self._index: dict = {}
        self._stamp: tuple[int, int, int] | None = None

    def _reload(self) -> None:
        try:
            stat = self.path.stat()
            stamp = (stat.st_ino, stat.st_mtime_ns, stat.st_size)
            if stamp == self._stamp:
                return
            self._stamp = stamp
            candidate = json.loads(self.path.read_text(encoding="utf-8"))
            validate_index(candidate)
            self._index = candidate
        except (OSError, ValueError, TypeError) as error:
            # A missing index is an explicit unreviewed state, never an audio failure.
            if isinstance(error, FileNotFoundError):
                self._index = {}
                self._stamp = None
            else:
                logging.getLogger(__name__).warning("literary index retained: %s", error)

    def resolve(self, ref: str, recording: dict) -> tuple[dict | None, str]:
        self._reload()
        mapping = self._index.get("records", {}).get(ref)
        if not mapping:
            return None, "unreviewed"
        if mapping["identity"] != identity(ref, recording):
            return None, "identity_changed"
        return {**self._index["works"][mapping["group_id"]], "recording_id": ref,
                "revision": self._index["revision"]}, "matched"


def _field(text: str) -> str:
    # The middle dot is a field delimiter, not part of a work's identity here.
    return " ".join(str(text).replace(" · ", " / ").replace("';", "',").split())


def _credit_suffix(recording: dict) -> str:
    old_suffix = str(recording.get("title_suffix") or "")
    if recording.get("association") and old_suffix:
        fields = old_suffix.split(" · ")
        if fields[0] in {"ассоциация / association", "association"}:
            fields = fields[1:]
        # Keep an unfamiliar suffix whole: it may contain required attribution.
        if fields:
            return " · " + CREDITS_MARKER + " · " + " · ".join(_field(f) for f in fields)
    return ""


def recording_only(recording: dict) -> str:
    """Reserve the full credit before the title when a new suffix no longer fits."""
    suffix = _credit_suffix(recording)
    available = 4064 - len(suffix.encode("utf-8"))
    if available < 1:
        # No ICY block can carry this credit. Never announce an old book instead.
        return "Patefona · https://patefona.com/credits"
    name = _field(Path(str(recording["title"])).stem.replace("_", " "))
    return name.encode("utf-8")[:available].decode("utf-8", "ignore") + suffix


def attributed_title(recording: dict, reference: dict) -> str:
    """A small receiver sees the degree first, then the recognisable English book.

    Credits have their own marker so a display formatter can reserve every
    attribution byte without continuing to label a verified adaptation as merely
    a generic legacy association.
    """
    name = _field(Path(str(recording["title"])).stem.replace("_", " "))
    book = _field(reference["book_title_en"])
    relation = LABELS[reference["kind"]]
    suffix = f" · [{relation}] {book}"
    credit = _credit_suffix(recording)
    if not credit and reference["kind"] != "unknown" and recording.get("licence") == "CC0" and recording.get("artist"):
        # CC0 catalogue filenames can omit the performer. Keep the actual
        # recording credit beside the book even on a compact receiver.
        credit = f" · {CREDITS_MARKER} · " + _field(recording["artist"])
    suffix += credit
    if len(suffix) >= 1000:
        raise ValueError("literary title and attribution exceed the ICY budget")
    return name[:1000 - len(suffix)] + suffix
