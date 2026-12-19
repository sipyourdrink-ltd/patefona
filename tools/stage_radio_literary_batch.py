#!/usr/bin/env python3
"""Stage or verify one pinned, independently reviewed subset. Never deploy."""
from __future__ import annotations

import argparse
from datetime import date
import hashlib
import json
from pathlib import Path
import re
import sys
import tempfile
from urllib.parse import parse_qs, urljoin, urlsplit

if __package__:
    from . import compile_radio_literary as compiler
else:
    import compile_radio_literary as compiler


def unique(pairs: list[tuple]) -> dict:
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError(f"duplicate JSON key: {key}")
        obj[key] = value
    return obj


def pinned(path: Path, digest: str) -> dict:
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != digest:
        raise ValueError(f"SHA-256 mismatch for {path.name}")
    value = json.loads(raw, object_pairs_hook=unique)
    if not isinstance(value, dict):
        raise ValueError(f"expected JSON object in {path.name}")
    return value


def load_batches(manifest: dict, path: Path) -> list[dict]:
    """Only read explicitly named and individually pinned batch files."""
    if "components" not in manifest:
        return [pinned(path, manifest["batch_sha256"])]
    parts = manifest["components"]
    if (not isinstance(parts, dict) or not parts or not path.is_dir() or path.is_symlink()
            or hashlib.sha256(compiler.literary.canonical(parts)).hexdigest() != manifest["batch_sha256"]):
        raise ValueError("invalid batch roster")
    batches = []
    for name, digest in sorted(parts.items()):
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,99}", name):
            raise ValueError("invalid batch name")
        part = path / (name + ".json")
        if part.is_symlink() or not part.is_file():
            raise ValueError(f"expected regular batch: {name}")
        batch = pinned(part, digest)
        if batch.get("batch_id") != name or not batch.get("results"):
            raise ValueError(f"mismatched or empty batch: {name}")
        batches.append(batch)
    return batches


BY_SA_4 = "CC BY-SA 4.0"
BY_SA_4_URL = "https://creativecommons.org/licenses/by-sa/4.0"
BY_SA_4_EN = BY_SA_4_URL + "/deed.en"
CC_ATTRIBUTION_URLS = {
    "CC BY-SA 1.0": "https://creativecommons.org/licenses/by-sa/1.0",
    "CC BY-SA 2.0": "https://creativecommons.org/licenses/by-sa/2.0",
    "CC BY-SA 2.5": "https://creativecommons.org/licenses/by-sa/2.5",
    "CC BY-SA 3.0": "https://creativecommons.org/licenses/by-sa/3.0",
    BY_SA_4: BY_SA_4_URL,
    "CC BY 2.0": "https://creativecommons.org/licenses/by/2.0",
    "CC BY 2.5": "https://creativecommons.org/licenses/by/2.5",
    "CC BY 3.0": "https://creativecommons.org/licenses/by/3.0",
    "CC BY 4.0": "https://creativecommons.org/licenses/by/4.0",
}
PUBLIC_DOMAIN = "Public domain"
PUBLIC_DOMAIN_MARK = "https://creativecommons.org/publicdomain/mark/1.0/"
OAL_1 = "EFF Open Audio License 1.0.1"
OAL_PANDORA = "https://www.ibiblio.org/pandora/HOMEPAGE.html"
OAL_PANDORA_AUDIO = "https://www.ibiblio.org/pandora/vorbis/"
OAL_PANDORA_TERMS = "https://web.archive.org/web/20080828055740id_/http://pan.zipcon.net/EFF/oal.html"
OAL_PANDORA_TERMS_SHA256 = "68e9a6cfeda3b18dabf0a2d0ef340d6ba13789f438fac11bc3267b3fea8f3fd4"
OAL_RENDITIONS = "Patefona offers its individual standard and warm radio renditions under this licence."

MISSING_ARCHIVE_VALUES = {
    "anonymous", "n/a", "na", "none", "none listed", "not available", "not identified",
    "not listed", "uncredited", "unidentified", "unknown", "unspecified",
}

ARCHIVE_EVIDENCE_KINDS = {
    "pressing": {"primary", "institution"},
    "publication": {"primary", "institution"},
    "composition": {"primary", "institution"},
    "arrangement": {"primary", "institution"},
    "regional_rights": {"institution"},
}


def attributed_original(ref: str, video: dict, work: dict, approval: dict, version: int) -> None:
    """Require the exact source, licence, credited artist and reviewed score."""
    artist = video.get("artist")
    licence = video["licence"] if version >= 5 else BY_SA_4
    canonical_url = CC_ATTRIBUTION_URLS[licence]
    catalogue_urls = (canonical_url, canonical_url + "/") if version >= 5 else (canonical_url,)
    credit = f"{licence}: {artist}"
    url = video.get("page")
    died = video.get("max_writer_died")
    licence_url = video.get("licence_url")
    # Some original Commons descriptions cite the English deed explicitly.
    # Preserve that exact URI alongside the standard licence and file credit.
    if version >= 3 and licence == BY_SA_4 and licence_url == BY_SA_4_EN:
        if (not any(s["kind"] == "institution" and s["url"] == BY_SA_4_EN for s in work["sources"])
                or not re.fullmatch(r"[1-9][0-9]{0,15}", str(approval.get("commons_revision", "")))
                or not re.fullmatch(r"[a-f0-9]{64}", str(approval.get("rights_text_sha256", "")))):
            raise ValueError(f"missing deed evidence for attribution: {ref}")
    elif licence_url not in catalogue_urls:
        raise ValueError(f"unexpected attribution licence URL: {ref}")
    if (not isinstance(artist, str) or not artist.strip()
            or not isinstance(url, str) or not url.startswith("https://commons.wikimedia.org/wiki/File:")
            or approval.get("licence_url") != licence_url
            or not any(s["kind"] == "institution" and s["url"] == canonical_url + "/" for s in work["sources"])
            or approval.get("credit") != credit
            or approval.get("arrangement") != "composer_original"
            or type(died) is not int or died <= 0 or died > 1900 or approval.get("last_writer_death") != died
            or not re.fullmatch(r"[a-f0-9]{64}", str(approval.get("source_page_sha256", "")))
            or not compiler.literary.attributed_title(video, work).endswith(" · credits / attribution · " + credit)):
        raise ValueError(f"unverified attribution or underlying work: {ref}")


def licence_evidence_path(directory: Path | None, digest: object) -> Path:
    if not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest):
        raise ValueError("invalid licence evidence SHA-256")
    if directory is None or not directory.is_dir() or directory.is_symlink():
        raise ValueError("missing licence evidence directory")
    path = directory / digest
    if not path.is_file() or path.is_symlink():
        raise ValueError("missing regular licence evidence file")
    return path


def original_grant(ref: str, work: dict, approval: dict, evidence_dir: Path | None) -> None:
    """Bind a reviewer-identified original declaration in an immutable source snapshot."""
    grant = approval.get("original_grant")
    licence = approval["licence"]
    canonical_url = CC_ATTRIBUTION_URLS[licence]
    if (not isinstance(grant, dict) or grant.get("licence") != licence
            or grant.get("licence_url") not in (canonical_url, canonical_url + "/")):
        raise ValueError(f"missing or mismatched original licence grant: {ref}")

    source_url = grant.get("url")
    revision = str(grant.get("revision", ""))
    if (not re.fullmatch(r"[1-9][0-9]{0,15}", revision)
            or not any(s["url"] == source_url and s["kind"] in {"catalog", "primary", "institution"}
                       for s in work["sources"])):
        raise ValueError(f"unverified original grant source: {ref}")
    source = urlsplit(source_url)
    query = parse_qs(source.query)
    revisions = [source.path.rsplit("/", 1)[-1]]
    for key in ("oldid", "revid", "revids", "diff"):
        revisions.extend(part for value in query.get(key, []) for part in value.split("|"))
    if revision not in revisions:
        raise ValueError(f"original grant source URL does not pin its revision: {ref}")

    token = grant.get("declaration")
    allowed_tokens = (licence.casefold(), licence.lower().replace(" ", "-"), canonical_url, canonical_url + "/")
    if not isinstance(token, str) or token.casefold() not in allowed_tokens:
        raise ValueError(f"original grant declaration does not identify the exact licence: {ref}")
    digest = grant.get("snapshot_sha256")
    evidence = licence_evidence_path(evidence_dir, digest).read_bytes()
    if hashlib.sha256(evidence).hexdigest() != digest:
        raise ValueError(f"licence evidence SHA-256 mismatch: {ref}")
    # Match a whole token. A ported suffix or a different version is another grant.
    pattern = rb"(?<![A-Za-z0-9_./-])" + re.escape(token.encode("utf-8")) + rb"(?![A-Za-z0-9_./-])"
    if token.casefold() == licence.casefold():
        # A label is allowed as an entire field, including in raw HTML or wikitext.
        pattern += rb"""(?=[ \t]*(?:[\r\n<"'|}\]]|$))"""
    if not re.search(pattern, evidence):
        raise ValueError(f"original grant declaration absent from pinned snapshot: {ref}")


def require_audio_digest(ref: str, path: Path, expected: str | None) -> None:
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError(f"audio SHA-256 mismatch: {ref}")


def oal_snapshot(ref: str, work: dict, witness: dict, evidence_dir: Path | None) -> bytes:
    if (not isinstance(witness, dict) or witness.keys() != {"url", "sha256"}
            or not any(s["url"] == witness.get("url") and s["kind"] in {"primary", "catalog", "publisher", "institution"}
                       for s in work["sources"])):
        raise ValueError(f"missing OAL source witness: {ref}")
    raw = licence_evidence_path(evidence_dir, witness["sha256"]).read_bytes()
    if hashlib.sha256(raw).hexdigest() != witness["sha256"]:
        raise ValueError(f"OAL source snapshot mismatch: {ref}")
    return raw


def pandora_oal(ref: str, video: dict, work: dict, approval: dict, evidence_dir: Path | None) -> None:
    grant = approval.get("pandora_oal")
    if (not isinstance(grant, dict) or grant.keys() != {"declaration", "terms", "issuer", "edition", "score", "copy"}
            or approval.get("licence_url") != OAL_PANDORA_TERMS or video.get("licence_url") != OAL_PANDORA_TERMS):
        raise ValueError(f"expected a pinned Pandora OAL grant: {ref}")
    if grant["terms"] != {"url": OAL_PANDORA_TERMS, "sha256": OAL_PANDORA_TERMS_SHA256}:
        raise ValueError(f"unexpected Pandora OAL version: {ref}")
    oal_snapshot(ref, work, grant["terms"], evidence_dir)
    declaration = oal_snapshot(ref, work, grant["declaration"], evidence_dir)
    if (grant["declaration"]["url"] != OAL_PANDORA or b"subject to an EFF license" not in b" ".join(declaration.split())
            or b"http://pan.zipcon.net/EFF/oal.html" not in declaration):
        raise ValueError(f"missing Pandora declaration or linked version: {ref}")
    issuer = oal_snapshot(ref, work, grant["issuer"], evidence_dir)
    if (grant["issuer"]["url"] != "https://lists.xiph.org/pipermail/vorbis/2003-April/022937.html"
            or b"the EFF Open Audio License" not in issuer or b"Al Goldstein" not in issuer):
        raise ValueError(f"missing original Pandora issuer declaration: {ref}")
    edition = oal_snapshot(ref, work, grant["edition"], evidence_dir)
    oal_snapshot(ref, work, grant["score"], evidence_dir)
    copy = grant["copy"]
    if (not isinstance(copy, dict) or copy.keys() != {"url", "sha1", "sha256", "bytes"}
            or not isinstance(copy["url"], str)):
        raise ValueError(f"missing original Pandora recording copy: {ref}")
    filename = urlsplit(copy["url"]).path.rsplit("/", 1)[-1]
    if (not grant["edition"]["url"].startswith(OAL_PANDORA_AUDIO)
            or not re.fullmatch(r"[A-Za-z0-9_.-]+\.ogg", filename) or filename.startswith(".")
            or copy["url"] != urljoin(grant["edition"]["url"], filename)
            or not re.search(rb"href\s*=\s*['\"]" + re.escape(filename.encode("ascii")) + rb"['\"]", edition, re.I)
            or not re.fullmatch(r"[a-f0-9]{40}", str(copy["sha1"]))
            or not re.fullmatch(r"[a-f0-9]{64}", str(copy["sha256"]))
            or type(copy["bytes"]) is not int or copy["bytes"] <= 0
            or approval.get("audio_sha256") != copy["sha256"]):
        raise ValueError(f"Pandora original audio does not match its issue listing or approval: {ref}")
    notice, credit = video.get("oal_notice"), approval.get("credit")
    died = video.get("max_writer_died")
    if (not isinstance(credit, str) or not credit.startswith("(O) ") or OAL_1 not in credit
            or not isinstance(video.get("artist"), str) or not video["artist"].strip() or video["artist"] not in credit
            or approval.get("arrangement") != "composer_original"
            or type(died) is not int or not 0 < died <= 1900 or approval.get("last_writer_death") != died
            or notice != {"original": copy["url"], "credit": credit, "renditions": OAL_RENDITIONS}
            or not compiler.literary.attributed_title(video, work).endswith(" · credits / attribution · " + credit + " " + OAL_RENDITIONS)):
        raise ValueError(f"missing original author, score, copy or standard/warm OAL terms: {ref}")


def oal_schedule(manifest: dict, candidates: set[str], evidence_dir: Path | None) -> None:
    digest = manifest.get("oal_schedule_sha256")
    proof = pinned(licence_evidence_path(evidence_dir, digest), digest)
    scopes = proof.get("scopes")
    if (proof.get("schema") != "patefona.oal-schedule/1"
            or proof.get("catalog_sha256") != manifest["catalog_sha256"]
            or proof.get("candidate_ids") != sorted(candidates)
            or not isinstance(scopes, dict) or set(scopes) != {"eu", "world"}):
        raise ValueError("OAL release lacks the corresponding EU and World schedule evidence")
    for scope, value in scopes.items():
        if (not isinstance(value, dict) or value.get("overlaps") != 0
                or type(value.get("performances")) is not int or value["performances"] <= 0
                or value.get("candidate_ids_seen") != sorted(candidates)
                or not re.fullmatch(r"[a-f0-9]{64}", str(value.get("anchor_sha256")))
                or not re.fullmatch(r"[a-f0-9]{64}", str(value.get("index_sha256")))):
            raise ValueError(f"OAL schedule evidence is incomplete for {scope}")


def archival_recording(ref: str, video: dict, work: dict, approval: dict, root: Path,
                       evidence_dir: Path | None) -> None:
    """Require a reviewed pressing and pin both the source transfer and the selected master."""
    archive = approval.get("archive")
    if not isinstance(archive, dict) or archive.get("scope") != "world" or video.get("rights_scope") != "world":
        raise ValueError(f"archive publication requires worldwide scope: {ref}")
    if (video.get("licence_url") != PUBLIC_DOMAIN_MARK
            or not isinstance(archive.get("regional_basis"), str) or not archive["regional_basis"].strip()
            or not isinstance(archive.get("arrangement_basis"), str) or not archive["arrangement_basis"].strip()):
        raise ValueError(f"missing archive rights evidence: {ref}")
    reviewed_on = archive.get("reviewed_on", "")
    reviewed = date.fromisoformat(reviewed_on)
    if reviewed_on != reviewed.isoformat() or reviewed > date.today():
        raise ValueError(f"invalid archive review date: {ref}")
    published = archive.get("first_publication_year")
    if type(published) is not int or not 0 < published <= reviewed.year:
        raise ValueError(f"missing or invalid archive publication year: {ref}")
    for field in ("artist", "label", "catalog_no", "matrix"):
        value = archive.get(field)
        if not isinstance(value, str) or video.get(field) != value:
            raise ValueError(f"missing or mismatched archive pressing {field}: {ref}")
        normalized = " ".join(value.casefold().split())
        if (normalized in MISSING_ARCHIVE_VALUES or not any(c.isalnum() for c in normalized)
                or (field in ("catalog_no", "matrix") and not any(c.isdigit() for c in normalized))):
            raise ValueError(f"missing archive pressing {field}: {ref}")

    evidence = archive.get("evidence")
    if not isinstance(evidence, dict) or evidence.keys() != ARCHIVE_EVIDENCE_KINDS.keys():
        raise ValueError(f"incomplete archive evidence: {ref}")
    if evidence_dir is None or not evidence_dir.is_dir() or evidence_dir.is_symlink():
        raise ValueError(f"missing archive evidence directory: {ref}")
    evidence_dir = evidence_dir.resolve(strict=True)
    for role, kinds in ARCHIVE_EVIDENCE_KINDS.items():
        cite = evidence[role]
        if (not isinstance(cite, dict)
                or not isinstance(cite.get("sha256"), str)
                or not re.fullmatch(r"[a-f0-9]{64}", cite["sha256"])
                or not any(source["url"] == cite.get("url") and source["kind"] in kinds
                           for source in work["sources"])):
            raise ValueError(f"unverified archive evidence {role}: {ref}")
        snapshot = evidence_dir / cite["sha256"]
        if not snapshot.is_file() or snapshot.is_symlink():
            raise ValueError(f"missing archive evidence snapshot {role}: {ref}")
        with snapshot.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != cite["sha256"]:
                raise ValueError(f"archive evidence SHA-256 mismatch for {role}: {ref}")

    original = root / video["src"]
    selected = compiler.playout.music_src(ref, video, root=root)
    original_dirs = (root / "library78", root / "library")
    if (original.parent not in original_dirs or original.resolve(strict=True) != original
            or original.stem != ref or not original.is_file()
            or selected is None or selected.resolve(strict=True) != selected
            or selected.stem != ref
            or selected.parent not in (*original_dirs, root / "mastered", root / "restored/files")
            or archive.get("selected_path") != selected.relative_to(root).as_posix()):
        raise ValueError(f"missing or mismatched archive audio selection: {ref}")
    require_audio_digest(ref, original, archive.get("original_sha256"))
    require_audio_digest(ref, selected, approval.get("audio_sha256"))


def build(manifest: dict, catalog_path: Path, batch_path: Path, radio: Path, *,
          archive_evidence: Path | None = None, licence_evidence: Path | None = None) -> dict:
    version = manifest.get("schema_version")
    if type(version) is not int or version not in (1, 2, 3, 4, 5, 6) or manifest.get("mode") != "reviewed_subset":
        raise ValueError("expected reviewed_subset manifest v1 through v6")
    allowed = manifest["recordings"]
    if not isinstance(allowed, dict) or not allowed:
        raise ValueError("empty or invalid release allowlist")
    catalog = pinned(catalog_path, manifest["catalog_sha256"])
    batches = load_batches(manifest, batch_path)
    index = compiler.compile_subsets(catalog, batches, set(allowed))
    index["catalog_sha256"] = manifest["catalog_sha256"]
    if index["revision"] != manifest["revision"]:
        raise ValueError("wrong content revision")
    root = radio.resolve(strict=True)
    eligible_licences = ("CC0", BY_SA_4) if version >= 2 else ("CC0",)
    inherited_version, inherited = 4, {}
    if version >= 5:
        eligible_licences = ("CC0", *CC_ATTRIBUTION_URLS)
        if "previous_manifest_sha256" in manifest:
            digest = manifest["previous_manifest_sha256"]
            previous = pinned(licence_evidence_path(licence_evidence, digest), digest)
            inherited_version, inherited = previous.get("schema_version"), previous.get("recordings")
            if (type(inherited_version) is not int or inherited_version not in (2, 3, 4)
                    or previous.get("mode") != "reviewed_subset" or not isinstance(inherited, dict)):
                raise ValueError("invalid previously reviewed manifest")
    if version == 6:
        eligible_licences += (OAL_1,)
        oal_candidates = {ref for ref in allowed if catalog["videos"][ref].get("licence") == OAL_1}
        if oal_candidates:
            oal_schedule(manifest, oal_candidates, licence_evidence)
    for ref, approval in allowed.items():
        video = catalog["videos"][ref]
        work = index["works"][index["records"][ref]["group_id"]]
        sources = {s["url"] for s in work["sources"] if s["kind"] == "catalog"}
        licence = video.get("licence")
        if (not isinstance(approval, dict) or approval.get("licence") != licence
                or not video.get("licence_url") or video.get("kids_display")
                or approval.get("rights_source") != video.get("page") or video.get("page") not in sources):
            raise ValueError(f"missing or mismatched recording rights: {ref}")
        if licence == PUBLIC_DOMAIN and version >= 4:
            archival_recording(ref, video, work, approval, root, archive_evidence)
            continue
        if licence not in eligible_licences or video.get("rights_scope") != "world":
            raise ValueError(f"missing or mismatched recording rights: {ref}")
        if licence == OAL_1:
            pandora_oal(ref, video, work, approval, licence_evidence)
        elif version >= 5 and licence != "CC0":
            if licence == BY_SA_4 and "original_grant" not in approval and inherited.get(ref) == approval:
                attributed_original(ref, video, work, approval, inherited_version)
            else:
                attributed_original(ref, video, work, approval, version)
                original_grant(ref, work, approval, licence_evidence)
        elif licence == BY_SA_4:
            attributed_original(ref, video, work, approval, version)
        selected = compiler.playout.music_src(ref, video, root=root)
        if (selected is None or selected.resolve(strict=True).parent != root / "library"
                or selected.resolve().stem != ref or selected.is_symlink()
                or (version >= 5 and selected.resolve() != root / video["src"])):
            raise ValueError(f"expected reviewed original audio: {ref}")
        require_audio_digest(ref, selected, approval.get("audio_sha256"))
        if licence == OAL_1:
            original = approval["pandora_oal"]["copy"]
            with selected.open("rb") as stream:
                if selected.stat().st_size != original["bytes"] or hashlib.file_digest(stream, "sha1").hexdigest() != original["sha1"]:
                    raise ValueError(f"Pandora publisher binary does not match the selected audio: {ref}")
    return index


def compare(stage: Path, existing: Path) -> None:
    if existing.is_symlink() or not existing.is_dir():
        raise ValueError("expected a separate staging directory")
    expected = {p.relative_to(stage) for p in stage.rglob("*")}
    actual = {p.relative_to(existing) for p in existing.rglob("*")}
    if actual != expected:
        raise ValueError("staged file set changed")
    for rel in sorted(expected):
        src, dst = stage / rel, existing / rel
        if dst.is_symlink() or src.is_dir() != dst.is_dir():
            raise ValueError(f"invalid staged path: {rel}")
        if src.is_file() and (not dst.is_file() or src.read_bytes() != dst.read_bytes()):
            raise ValueError(f"staged content changed: {rel}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("catalog", "batch", "manifest", "radio-root"):
        parser.add_argument("--" + name, required=True, type=Path)
    parser.add_argument("--manifest-sha256", required=True)
    parser.add_argument("--archive-evidence", type=Path, help="directory of archive snapshots named by SHA-256")
    parser.add_argument("--licence-evidence", type=Path, help="directory of licence evidence named by SHA-256")
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--dry-run", action="store_true")
    action.add_argument("--output", type=Path, help="a new directory under an existing staging parent")
    action.add_argument("--verify", type=Path, help="rebuild and compare every byte of a previous stage")
    args = parser.parse_args()
    try:
        manifest = pinned(args.manifest, args.manifest_sha256)
        index = build(manifest, args.catalog, args.batch, args.radio_root,
                      archive_evidence=args.archive_evidence, licence_evidence=args.licence_evidence)
        parent = args.output.parent if args.output else None
        with tempfile.TemporaryDirectory(dir=parent) as tmp:
            stage = Path(tmp) / "candidate"
            receipt = compiler.write_outputs(index, stage)
            receipt.update(mode="reviewed_subset", manifest_sha256=args.manifest_sha256,
                           catalog_sha256=manifest["catalog_sha256"], batch_sha256=manifest["batch_sha256"])
            compiler.write_json(stage / "build-receipt.json", receipt)
            if args.verify:
                compare(stage, args.verify)
            if args.output:
                if args.output.exists() or args.output.is_symlink():
                    raise ValueError("refusing to replace existing output")
                stage.rename(args.output)
            print(json.dumps({**receipt, "files": len(receipt["files"]),
                              "action": "stage" if args.output else "verify" if args.verify else "dry-run"}))
        return 0
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"radio-literary-batch: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
