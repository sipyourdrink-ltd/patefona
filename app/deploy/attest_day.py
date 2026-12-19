"""Nightly / on-demand Bernstein `run-receipt/v1` publisher for Patefona broadcast days.

Bridges Patefona's live playout `asrun-{scope}-{YYYY-MM-DD}.jsonl` (or aircheck backfill)
and schedule day JSON into an Ed25519-signed Bernstein `run-receipt/v1`, verifies the
receipt offline against static `/.well-known/bernstein-keys.json`, and atomically publishes:
  - `<site>/data/schedule/receipts/{scope}/{YYYY-MM-DD}.receipt.json`
  - `<site>/data/schedule/receipts/latest.json`
  - `<site>/.well-known/bernstein-keys.json` (public OKP/Ed25519 JWK only — never private `d`)

Works 100% standalone inside `/app` in the `patefona-radio` container (requiring only stdlib
+ `cryptography`), while automatically delegating native `broadcast.schedule/1` schedules and
`verify_run_receipt` checks to `bernstein_broadcast` / `bernstein` when installed.

Private key material is read exclusively from `PATEFONA_ATTEST_KEY_FILE` (or `--key-file`)
with `0600` permission enforcement and is NEVER stored in the repository or site tree.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import inspect
import json
import os
import re
import secrets
import stat
import sys
import tempfile
import urllib.parse
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

APP = Path(__file__).resolve().parents[1]
DEFAULT_ORIGIN = "https://patefona.com"
MCP_VERIFIER_ORIGIN = "https://mcp.bernstein.run"
PUBLIC_JWK_ALLOWED_KEYS = frozenset({"alg", "crv", "kid", "kty", "use", "x"})

RUN_RECEIPT_SCHEMA_VERSION = "1.1.0"
RUN_RECEIPT_TYPE = "https://bernstein.run/attestations/run-receipt/v1"
RUN_RECEIPT_PAYLOAD_TYPE = "application/vnd.bernstein.run-receipt+json"
SPINE_V2_DOMAIN = b"bernstein:lineage:v2"
LOADED_EXTENSION_SET_SCHEMA_VERSION = "1.0.0"
PRODUCER_NAME = "bernstein-broadcast"
PRODUCER_VERSION_FALLBACK = "0.1.0"
BROADCAST_INDEX_SCHEMA = "broadcast.schedule/1+index"
ASRUN_SCHEMA = "broadcast.asrun/1"
DEFAULT_TOLERANCE_S = 5.0
_RUN_ID_SAFE_RE = re.compile(r"[^A-Za-z0-9_.-]+")
_ASCII_DATE_RE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
_NON_DETERMINISTIC_JOURNAL_FIELDS = frozenset(
    {"ts", "elapsed_s", "index", "prev_hash", "payload_hash", "event_hash"}
)


def _bootstrap_paths() -> None:
    """Ensure local radio/rotator modules and optional sibling bernstein packages are importable.

    Safely guards `len(APP.parents)` so container roots like `/app` (`len(APP.parents) == 1`)
    never raise `IndexError`.
    """
    for sub in (APP / "radio", APP / "rotator"):
        s = str(sub)
        if s not in sys.path:
            sys.path.insert(0, s)

    try:
        import bernstein_broadcast  # noqa: F401
    except ImportError:
        candidates: list[str] = [os.environ.get("BERNSTEIN_BROADCAST_SRC", "").strip()]
        for p_idx in (1, 2):
            if len(APP.parents) > p_idx:
                anc = APP.parents[p_idx]
                candidates.append(str(anc / "bernstein-addons-broadcast/plugins/broadcast/src"))
                candidates.append(str(anc / "_worktrees/bernstein-addons-broadcast/plugins/broadcast/src"))
                candidates.append(str(anc / "bernstein-addons/plugins/broadcast/src"))
        for cand in candidates:
            if cand and Path(cand, "bernstein_broadcast").is_dir() and cand not in sys.path:
                sys.path.insert(0, cand)
                break

    try:
        import bernstein.core.replay.run_receipt  # noqa: F401
    except ImportError:
        core_candidates: list[str] = [os.environ.get("BERNSTEIN_CORE_SRC", "").strip()]
        for p_idx in (1, 2, 3):
            if len(APP.parents) > p_idx:
                anc = APP.parents[p_idx]
                core_candidates.append(str(anc / "bernstein/bernstein/src"))
                core_candidates.append(str(anc / "products/bernstein/bernstein/src"))
        for cand in core_candidates:
            if cand and Path(cand, "bernstein").is_dir() and cand not in sys.path:
                sys.path.insert(0, cand)
                break


_bootstrap_paths()

import asrun_backfill  # noqa: E402
import rotator  # noqa: E402

try:
    from bernstein_broadcast import __version__ as BB_VERSION
    from bernstein_broadcast import asrun as _bb_asrun
    from bernstein_broadcast import attest as _bb_attest
    from bernstein_broadcast import schedule as _bb_schedule

    HAS_BERNSTEIN_BROADCAST = True
except ImportError:
    BB_VERSION = PRODUCER_VERSION_FALLBACK
    _bb_asrun = None  # type: ignore[assignment]
    _bb_attest = None  # type: ignore[assignment]
    _bb_schedule = None  # type: ignore[assignment]
    HAS_BERNSTEIN_BROADCAST = False


class AttestError(Exception):
    """Fail-closed error during key loading, broadcast attestation, or receipt verification."""


# When `bernstein_broadcast` is available, subclass/alias its `AttestError` so `except AttestError` catches both.
if HAS_BERNSTEIN_BROADCAST and _bb_attest is not None:
    AttestError = _bb_attest.AttestError  # type: ignore[misc,assignment]


@dataclass(frozen=True, slots=True)
class LocalBroadcastSigner:
    """Self-contained Ed25519 signer matching `bernstein_broadcast.attest.BroadcastSigner`."""

    _private_key: Ed25519PrivateKey
    kid: str

    def sign(self, payload: bytes) -> bytes:
        return self._private_key.sign(payload)

    def public_key(self) -> Ed25519PublicKey:
        return self._private_key.public_key()

    def public_key_jwk(self) -> dict[str, str]:
        raw = self._private_key.public_key().public_bytes(
            encoding=serialization.Encoding.Raw,
            format=serialization.PublicFormat.Raw,
        )
        x_b64 = base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")
        return {
            "alg": "EdDSA",
            "crv": "Ed25519",
            "kid": self.kid,
            "kty": "OKP",
            "use": "sig",
            "x": x_b64,
        }


@dataclass(frozen=True)
class LocalAttestedDayReceipt:
    run_id: str
    date: str
    station: str
    receipt: dict[str, Any]
    receipt_bytes: bytes
    receipt_sha256: str
    journal_head: str
    spine_head: str
    key_id: str
    receipt_path: Path | None = None


@dataclass(frozen=True)
class LocalDayReceiptVerifyResult:
    ok: bool
    status: str
    run_id: str
    receipt_sha256: str
    journal_events: int = 0
    spine_entries: int = 0
    key_id: str = ""
    divergent_step: int | None = None
    errors: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class PublishedReceipt:
    run_id: str
    date: str
    scope: str
    station: str
    receipt_path: Path
    latest_path: Path
    jwks_path: Path
    receipt_sha256: str
    journal_head: str
    journal_events: int
    spine_head: str
    spine_entries: int
    key_id: str
    receipt_url: str
    verify_url: str
    reconciliation: dict[str, int]


SCOPE_DEFAULTS: dict[str, dict[str, Any]] = {
    "eu": {
        "station": APP / "radio/station.json",
        "catalog": APP / "radio/data/catalog.json",
        "schedule": APP / "radio/data/schedule",
        "rights_scope": "all",
    },
    "world": {
        "station": APP / "radio/station.json",
        "catalog": APP / "radio/data/catalog.json",
        "schedule": APP / "radio/data/schedule-world",
        "rights_scope": "world",
    },
    "kids": {
        "station": APP / "radio/station-kids.json",
        "catalog": APP / "radio/data/catalog-kids.json",
        "schedule": APP / "radio/data/schedule-kids",
        "rights_scope": "world",
    },
}


# --------------------------------------------------------------------------- primitives


def _py_json(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=True, sort_keys=True, separators=(",", ":"))


def _canon_utf8(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_str(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _num(x: float) -> int | float:
    return int(x) if float(x).is_integer() else x


def _to_ms(seconds: int | float) -> int:
    return int(round(float(seconds) * 1000))


def _dsse_pae(payload_type: str, payload: bytes) -> bytes:
    pt = payload_type.encode("utf-8")
    head = f"DSSEv1 {len(pt)} {payload_type} {len(payload)} ".encode()
    return head + payload


def _validate_ascii_date(raw: str) -> str:
    if not isinstance(raw, str) or not _ASCII_DATE_RE.fullmatch(raw):
        raise AttestError(f"invalid broadcast date {raw!r}; expected ASCII YYYY-MM-DD")
    try:
        date.fromisoformat(raw)
    except ValueError as exc:
        raise AttestError(f"invalid calendar date {raw!r}: {exc}") from exc
    return raw


def _sanitize_run_id(raw: str) -> str:
    cleaned = _RUN_ID_SAFE_RE.sub("-", raw).strip("-")[:64].rstrip("-")
    if not cleaned:
        raise AttestError(f"cannot derive a valid Bernstein run_id from {raw!r}")
    return cleaned


def _atomic_write_bytes(path: Path, data: bytes, mode: int = 0o644) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.parent / f".{path.name}.{secrets.token_hex(8)}.tmp"
    open_flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(tmp, open_flags, mode)
    except OSError as exc:
        raise AttestError(f"cannot create temporary file {tmp}: {exc}") from exc
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        if os.name == "posix":
            os.chmod(tmp, mode)
        os.replace(tmp, path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


def _assert_no_floats(node: Any, path: str = "$") -> None:
    """Guarantee lossless RFC 8785 JCS parity between Python and `mcp.bernstein.run` JS Worker."""
    if isinstance(node, float):
        raise AttestError(f"non-integer float {node!r} forbidden in receipt at {path}")
    if isinstance(node, dict):
        for k, v in node.items():
            _assert_no_floats(v, f"{path}.{k}")
    elif isinstance(node, list):
        for idx, v in enumerate(node):
            _assert_no_floats(v, f"{path}[{idx}]")


def _default_kid(pub: Ed25519PublicKey) -> str:
    raw = pub.public_bytes(encoding=serialization.Encoding.Raw, format=serialization.PublicFormat.Raw)
    return "ed25519-" + _sha256_hex(raw)[:16]


def load_signer_from_file(key_path: Path, *, kid: str | None = None) -> Any:
    if HAS_BERNSTEIN_BROADCAST and _bb_attest is not None:
        return _bb_attest.load_signer_from_file(Path(key_path), kid=kid)

    p = Path(key_path)
    if p.is_symlink():
        raise AttestError(f"refusing symlinked private key file: {p}")
    try:
        fd = os.open(p, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
    except FileNotFoundError as exc:
        raise AttestError(f"signing key file not found: {p}") from exc
    except OSError as exc:
        raise AttestError(f"cannot open signing key {p}: {exc}") from exc
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            raise AttestError(f"signing key {p} is not a regular file")
        if os.name == "posix":
            mode = st.st_mode & 0o777
            if mode & 0o077:
                raise AttestError(f"signing key {p} has insecure permissions {oct(mode)}; expected 0600")
        with os.fdopen(fd, "rb") as fh:
            fd = -1
            data = fh.read()
    finally:
        if fd >= 0:
            os.close(fd)
    header_kid: str | None = None
    lines = data.splitlines(keepends=True)
    body_lines: list[bytes] = []
    for ln in lines:
        if ln.startswith(b"# kid:"):
            header_kid = ln[6:].decode("utf-8", errors="replace").strip()
        elif not ln.startswith(b"#"):
            body_lines.append(ln)
    pem_body = b"".join(body_lines).strip()
    try:
        loaded = serialization.load_pem_private_key(pem_body, password=None)
    except (ValueError, TypeError) as exc:
        raise AttestError(f"invalid Ed25519 PEM private key in {p}: {exc}") from exc
    if not isinstance(loaded, Ed25519PrivateKey):
        raise AttestError(f"key in {p} is not Ed25519")
    resolved_kid = (kid or "").strip() or header_kid or _default_kid(loaded.public_key())
    return LocalBroadcastSigner(loaded, resolved_kid)


def generate_station_keypair(
    private_key_out: Path,
    *,
    kid: str | None = None,
    force: bool = False,
) -> Any:
    priv_path = Path(private_key_out)
    if priv_path.is_symlink():
        raise AttestError(f"refusing to write key file through symlink: {priv_path}")
    if HAS_BERNSTEIN_BROADCAST and _bb_attest is not None:
        return _bb_attest.generate_keypair_files(priv_path, kid=kid, force=force)

    if priv_path.exists() and not force:
        raise AttestError(f"refusing to overwrite existing key file {priv_path} without --force")
    priv = Ed25519PrivateKey.generate()
    resolved_kid = (kid or "").strip() or _default_kid(priv.public_key())
    pem_priv = f"# kid: {resolved_kid}\n".encode() + priv.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    priv_path.parent.mkdir(parents=True, exist_ok=True)
    open_flags = (
        os.O_WRONLY
        | os.O_CREAT
        | (os.O_TRUNC if force else os.O_EXCL)
        | getattr(os, "O_NOFOLLOW", 0)
    )
    try:
        fd = os.open(priv_path, open_flags, 0o600)
    except OSError as exc:
        raise AttestError(f"cannot open private key output {priv_path}: {exc}") from exc
    try:
        if hasattr(os, "fchmod"):
            os.fchmod(fd, 0o600)
        os.write(fd, pem_priv)
        os.fsync(fd)
    finally:
        os.close(fd)
    if os.name == "posix":
        os.chmod(priv_path, 0o600)
    return LocalBroadcastSigner(priv, resolved_kid)


def sanitize_public_jwk(jwk: dict[str, Any]) -> dict[str, Any]:
    """Return a strictly public OKP/Ed25519 JWK, failing closed if private material is present."""
    if not isinstance(jwk, dict):
        raise AttestError("JWK must be a JSON object")
    if "d" in jwk:
        raise AttestError("refusing to export JWK containing private 'd' parameter")
    extra = set(jwk) - PUBLIC_JWK_ALLOWED_KEYS
    if extra:
        raise AttestError(f"unexpected JWK fields in public key export: {sorted(extra)}")
    if jwk.get("kty") != "OKP" or jwk.get("crv") != "Ed25519" or not jwk.get("x") or not jwk.get("kid"):
        raise AttestError("invalid public OKP/Ed25519 JWK")
    return {k: jwk[k] for k in sorted(jwk)}


def sync_public_jwks(jwks_path: Path, public_jwk: dict[str, Any]) -> Path:
    """Atomically register `public_jwk` inside `/.well-known/bernstein-keys.json` (public keys only)."""
    clean_jwk = sanitize_public_jwk(public_jwk)
    existing_keys: list[dict[str, Any]] = []
    jwks_path = Path(jwks_path)
    if jwks_path.is_file():
        try:
            doc = json.loads(jwks_path.read_text(encoding="utf-8"))
            if isinstance(doc, dict):
                for entry in doc.get("keys") or []:
                    if isinstance(entry, dict) and entry.get("kid") != clean_jwk["kid"]:
                        existing_keys.append(sanitize_public_jwk(entry))
        except ValueError as exc:
            raise AttestError(f"existing JWKS {jwks_path} is invalid JSON: {exc}") from exc
    merged = sorted([*existing_keys, clean_jwk], key=lambda item: str(item["kid"]))
    payload = (json.dumps({"keys": merged}, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")
    _atomic_write_bytes(jwks_path, payload, mode=0o644)
    return jwks_path


def resolve_station_signer(key_file: Path | None = None, key_id: str | None = None) -> Any:
    raw = str(key_file) if key_file is not None else os.environ.get("PATEFONA_ATTEST_KEY_FILE", "").strip()
    if not raw:
        raise AttestError(
            "missing signing key path: set PATEFONA_ATTEST_KEY_FILE or pass --key-file (0600 Ed25519 key)"
        )
    resolved_kid = key_id or os.environ.get("PATEFONA_ATTEST_KEY_ID", "").strip() or None
    return load_signer_from_file(Path(raw), kid=resolved_kid)


def _load_pinned_public_key(public_key_path: Path, expected_kid: str | None) -> Ed25519PublicKey:
    if not Path(public_key_path).is_file():
        raise AttestError(f"public JWKS file not found: {public_key_path}")
    try:
        doc = json.loads(Path(public_key_path).read_text(encoding="utf-8"))
    except ValueError as exc:
        raise AttestError(f"public JWKS is not valid JSON: {exc}") from exc
    keys = doc.get("keys") if isinstance(doc, dict) and isinstance(doc.get("keys"), list) else []
    for k in keys:
        if not isinstance(k, dict):
            continue
        clean = sanitize_public_jwk(k)
        if expected_kid and clean["kid"] != expected_kid:
            continue
        x_str = str(clean["x"])
        pad = "=" * ((4 - len(x_str) % 4) % 4)
        try:
            raw = base64.urlsafe_b64decode(x_str + pad)
            return Ed25519PublicKey.from_public_bytes(raw)
        except ValueError as exc:
            raise AttestError(f"invalid Ed25519 public key bytes in JWKS: {exc}") from exc
    raise AttestError(f"kid {expected_kid!r} not found in pinned JWKS {public_key_path}")


def _append_journal_row(rows: list[dict[str, Any]], event_type: str, payload: dict[str, Any]) -> None:
    index = len(rows)
    prev_hash = rows[-1]["event_hash"] if rows else ""
    projected = {k: v for k, v in payload.items() if k not in _NON_DETERMINISTIC_JOURNAL_FIELDS}
    projected["event"] = event_type
    payload_hash = _sha256_hex(_py_json(projected).encode("utf-8"))
    preimage = _py_json(
        {
            "event_type": event_type,
            "index": index,
            "payload_hash": payload_hash,
            "prev_hash": prev_hash,
        }
    ).encode("utf-8")
    event_hash = _sha256_hex(preimage)
    row = dict(projected)
    row["index"] = index
    row["prev_hash"] = prev_hash
    row["payload_hash"] = payload_hash
    row["event_hash"] = event_hash
    rows.append(row)


def _append_spine_entry(
    entries: list[dict[str, Any]],
    *,
    artifact_path: str,
    content_sha256_hex: str,
    actor: str,
    step_id: str,
    model: str,
    timestamp: int,
) -> None:
    prev_hash = entries[-1]["entry_hash"] if entries else ""
    content_hash = f"sha256:{content_sha256_hex}"
    fields = {
        "actor": actor,
        "artifact_path": artifact_path,
        "content_hash": content_hash,
        "model": model,
        "prev_hash": prev_hash,
        "step_id": step_id,
        "timestamp": int(timestamp),
    }
    raw_fields = _canon_utf8(fields).encode("utf-8")
    entry_hash = "sha256:" + _sha256_hex(SPINE_V2_DOMAIN + raw_fields)
    entries.append(
        {
            "actor": actor,
            "artifact_path": artifact_path,
            "content_hash": content_hash,
            "entry_hash": entry_hash,
            "model": model,
            "prev_hash": prev_hash,
            "step_id": step_id,
            "timestamp": int(timestamp),
            "v": 2,
        }
    )


def _extension_entry_for_plugin() -> tuple[list[dict[str, Any]], str]:
    if HAS_BERNSTEIN_BROADCAST and _bb_attest is not None:
        return _bb_attest._extension_entry_for_plugin()
    self_digest = "sha256:" + _sha256_hex(Path(__file__).resolve().read_bytes())
    entry = {
        "content_digest": self_digest,
        "failure": "",
        "kind": "plugin",
        "loaded": True,
        "name": PRODUCER_NAME,
        "origin": "pkg://bernstein-addons/bernstein-broadcast/" + BB_VERSION,
        "source": "bernstein.plugins",
        "version": BB_VERSION,
    }
    entries = [entry]
    preimage = _py_json({"entries": entries, "schema_version": LOADED_EXTENSION_SET_SCHEMA_VERSION}).encode("utf-8")
    return entries, "sha256:" + _sha256_hex(preimage)


def _asrun_genesis(schedule_genesis: str) -> str:
    return _sha256_str(_canon_utf8({"schema": ASRUN_SCHEMA, "schedule_genesis": schedule_genesis}))


def _asrun_chain_status(entries: list[dict[str, Any]], schedule_genesis: str) -> dict[str, Any]:
    prev = _asrun_genesis(schedule_genesis)
    for idx, entry in enumerate(entries):
        if not isinstance(entry, dict) or entry.get("seq") != idx:
            return {"ok": False, "detail": f"seq mismatch at {idx}"}
        body = {k: v for k, v in entry.items() if k != "h"}
        expected = _sha256_str(prev + _canon_utf8(body))
        if entry.get("h") != expected:
            return {"ok": False, "detail": f"hash mismatch at seq {idx}"}
        prev = expected
    return {"ok": True, "detail": "intact"}


def _standalone_verify_receipt(receipt_bytes: bytes, public_key_path: Path) -> Any:
    """Fail-closed cryptographic + Merkle verifier using stdlib + `cryptography`."""
    res_cls = _bb_attest.DayReceiptVerifyResult if HAS_BERNSTEIN_BROADCAST and _bb_attest is not None else LocalDayReceiptVerifyResult
    sha_hex = _sha256_hex(receipt_bytes)
    try:
        doc = json.loads(receipt_bytes.decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        return res_cls(ok=False, status="malformed", run_id="", receipt_sha256=sha_hex, errors=[str(exc)])
    if (
        not isinstance(doc, dict)
        or doc.get("receipt_type") != RUN_RECEIPT_TYPE
        or doc.get("schema_version") != RUN_RECEIPT_SCHEMA_VERSION
    ):
        return res_cls(ok=False, status="malformed", run_id="", receipt_sha256=sha_hex, errors=["invalid receipt schema"])

    run_id = str(doc.get("run_id") or "")
    signing = doc.get("signing")
    if (
        not run_id
        or not isinstance(signing, dict)
        or signing.get("alg") != "EdDSA"
        or signing.get("payload_type") != RUN_RECEIPT_PAYLOAD_TYPE
    ):
        return res_cls(ok=False, status="malformed", run_id=run_id, receipt_sha256=sha_hex, errors=["invalid signing block"])

    key_id = str(signing.get("key_id") or "")
    if not key_id:
        return res_cls(ok=False, status="untrusted_key", run_id=run_id, receipt_sha256=sha_hex, errors=["missing key_id"])
    try:
        pub = _load_pinned_public_key(public_key_path, expected_kid=key_id)
    except AttestError as exc:
        return res_cls(ok=False, status="untrusted_key", run_id=run_id, receipt_sha256=sha_hex, key_id=key_id, errors=[str(exc)])

    # 1. Verify journal Merkle chain
    journal_obj = doc.get("journal")
    events = journal_obj.get("events") if isinstance(journal_obj, dict) else None
    if not isinstance(events, list) or not events or journal_obj.get("event_count") != len(events):
        return res_cls(ok=False, status="tampered", run_id=run_id, receipt_sha256=sha_hex, errors=["invalid journal container"])
    prev_ev = ""
    ext_digest = ""
    chain_meta_keys = {"index", "prev_hash", "payload_hash", "event_hash"}
    for idx, ev in enumerate(events):
        if not isinstance(ev, dict) or not isinstance(ev.get("event"), str):
            return res_cls(ok=False, status="tampered", run_id=run_id, receipt_sha256=sha_hex, errors=[f"journal entry {idx}"])
        if ev.get("index") != idx or ev.get("prev_hash") != prev_ev:
            return res_cls(ok=False, status="tampered", run_id=run_id, receipt_sha256=sha_hex, errors=[f"journal link {idx}"])
        projected = {
            k: v
            for k, v in ev.items()
            if k not in chain_meta_keys and k not in _NON_DETERMINISTIC_JOURNAL_FIELDS
        }
        payload_hash = _sha256_hex(_py_json(projected).encode("utf-8"))
        preimage = _py_json(
            {
                "event_type": ev.get("event"),
                "index": idx,
                "payload_hash": payload_hash,
                "prev_hash": prev_ev,
            }
        ).encode("utf-8")
        expected = _sha256_hex(preimage)
        if ev.get("payload_hash") != payload_hash or ev.get("event_hash") != expected:
            return res_cls(ok=False, status="tampered", run_id=run_id, receipt_sha256=sha_hex, errors=[f"journal hash {idx}"])
        prev_ev = expected
        if ev.get("event") == "loaded_extension_set":
            ext_digest = str(ev.get("extension_set_digest") or "")
    if prev_ev != journal_obj.get("head_hash"):
        return res_cls(ok=False, status="tampered", run_id=run_id, receipt_sha256=sha_hex, errors=["journal head mismatch"])

    # 2. Verify v2 LineageSpine chain (guarding malformed spine dicts / missing keys)
    spine_obj = doc.get("spine")
    entries = spine_obj.get("entries") if isinstance(spine_obj, dict) else None
    if not isinstance(entries, list) or not entries or spine_obj.get("entry_count") != len(entries):
        return res_cls(ok=False, status="tampered", run_id=run_id, receipt_sha256=sha_hex, errors=["invalid spine container"])
    prev_sp = ""
    req_sp_keys = {"actor", "artifact_path", "content_hash", "model", "prev_hash", "step_id", "timestamp", "entry_hash", "v"}
    for idx, sp in enumerate(entries):
        if not isinstance(sp, dict) or not req_sp_keys.issubset(sp.keys()):
            return res_cls(ok=False, status="tampered", run_id=run_id, receipt_sha256=sha_hex, errors=[f"spine malformed {idx}"])
        ts_val = sp.get("timestamp")
        if sp.get("prev_hash") != prev_sp or sp.get("v") != 2 or not isinstance(ts_val, int) or isinstance(ts_val, bool):
            return res_cls(ok=False, status="tampered", run_id=run_id, receipt_sha256=sha_hex, errors=[f"spine link {idx}"])
        fields = {
            "actor": sp["actor"],
            "artifact_path": sp["artifact_path"],
            "content_hash": sp["content_hash"],
            "model": sp["model"],
            "prev_hash": sp["prev_hash"],
            "step_id": sp["step_id"],
            "timestamp": ts_val,
        }
        expected_sp = "sha256:" + _sha256_hex(SPINE_V2_DOMAIN + _canon_utf8(fields).encode("utf-8"))
        if sp.get("entry_hash") != expected_sp:
            return res_cls(ok=False, status="tampered", run_id=run_id, receipt_sha256=sha_hex, errors=[f"spine hash {idx}"])
        prev_sp = expected_sp
    if prev_sp != spine_obj.get("head_hash"):
        return res_cls(ok=False, status="tampered", run_id=run_id, receipt_sha256=sha_hex, errors=["spine head mismatch"])

    # 3. Verify binding subject digest & Ed25519 DSSE signature
    binding = {
        "extension_set_digest": ext_digest,
        "journal_event_count": len(events),
        "journal_head": prev_ev,
        "run_id": run_id,
        "spine_entry_count": len(entries),
        "spine_head": prev_sp,
    }
    binding_bytes = _py_json(binding).encode("utf-8")
    subj_obj = doc.get("subject")
    subj_dig = subj_obj.get("digest") if isinstance(subj_obj, dict) else None
    if not isinstance(subj_dig, dict) or subj_dig.get("sha256") != _sha256_hex(binding_bytes):
        return res_cls(ok=False, status="tampered", run_id=run_id, receipt_sha256=sha_hex, errors=["subject digest mismatch"])
    try:
        sig = base64.b64decode(str(signing.get("signature_b64") or ""), validate=True)
        pub.verify(sig, _dsse_pae(RUN_RECEIPT_PAYLOAD_TYPE, binding_bytes))
    except (ValueError, InvalidSignature) as exc:
        return res_cls(ok=False, status="invalid_signature", run_id=run_id, receipt_sha256=sha_hex, errors=[str(exc)])

    return res_cls(
        ok=True,
        status="ok",
        run_id=run_id,
        receipt_sha256=sha_hex,
        journal_events=len(events),
        spine_entries=len(entries),
        key_id=key_id,
    )


def _bb_supports_day_slice() -> bool:
    if not HAS_BERNSTEIN_BROADCAST or _bb_attest is None:
        return False
    try:
        src = inspect.getsource(_bb_attest.attest_day)
        return "asrun_end_seq" in src and "schedule/index/" in src
    except OSError:
        return False


def _filter_silences_strict(
    silences_path: Path | None,
    *,
    scope: str,
    day_start: float,
    day_end: float,
) -> list[dict[str, Any]]:
    """Fail-closed parser & scope/day-window filter for `silences.jsonl` (`N1`)."""
    if silences_path is None:
        return []
    p = Path(silences_path)
    if not p.is_file():
        raise AttestError(f"silences file not found: {p}")
    allowed_mounts = asrun_backfill.mounts_for_scope(scope)
    rows: list[dict[str, Any]] = []
    for line_no, raw in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if not line:
            continue
        try:
            ev = json.loads(line)
        except ValueError as exc:
            raise AttestError(f"refusing to attest: {p}:{line_no} is not valid JSON ({exc})") from exc
        if not isinstance(ev, dict):
            raise AttestError(f"refusing to attest: {p}:{line_no} is not a JSON object")
        epoch = ev.get("epoch")
        if not isinstance(epoch, (int, float)) or isinstance(epoch, bool):
            raise AttestError(f"refusing to attest: {p}:{line_no} missing numeric 'epoch'")
        mount = str(ev.get("mount") or "")
        if mount.startswith("/radio") and mount not in allowed_mounts:
            continue
        if day_start <= float(epoch) < day_end:
            rows.append(ev)
    return rows


def verify_published_receipt(
    receipt_bytes: bytes,
    *,
    public_key_path: Path,
    schedule_dir: Path | None = None,
    station_path: Path | None = None,
    catalog_path: Path | None = None,
    rights_scope: str = "all",
    scope: str = "eu",
    asrun_path: Path | None = None,
    silences_path: Path | None = None,
) -> Any:
    """Verify receipt offline (via `bernstein_broadcast` or standalone) plus optional day-slice workspace hashes."""
    if silences_path is not None and not Path(silences_path).is_file():
        raise AttestError(f"silences file not found: {silences_path}")

    res_cls = (
        _bb_attest.DayReceiptVerifyResult
        if HAS_BERNSTEIN_BROADCAST and _bb_attest is not None
        else LocalDayReceiptVerifyResult
    )
    verdict: Any = None
    if HAS_BERNSTEIN_BROADCAST and _bb_attest is not None:
        try:
            verdict = _bb_attest.verify_day_receipt(receipt_bytes, public_key_path=public_key_path)
        except ImportError:
            verdict = None
    if verdict is None:
        verdict = _standalone_verify_receipt(receipt_bytes, public_key_path=public_key_path)
    if not verdict.ok:
        return verdict

    if schedule_dir is None and station_path is None and asrun_path is None and silences_path is None:
        return verdict

    parsed = json.loads(receipt_bytes.decode("utf-8"))
    spine_map = {
        str(e["artifact_path"]): str(e["content_hash"])
        for e in parsed["spine"]["entries"]
        if isinstance(e, dict) and "artifact_path" in e and "content_hash" in e
    }
    workspace_errors: list[str] = []

    def check_bytes(art_key: str, actual_bytes: bytes) -> None:
        expected = spine_map.get(art_key)
        if expected is None:
            workspace_errors.append(f"receipt spine omits expected artifact {art_key!r}")
            return
        actual = "sha256:" + _sha256_hex(actual_bytes)
        if actual != expected:
            workspace_errors.append(
                f"artifact {art_key!r} on disk ({actual[:23]}...) differs from signed receipt ({expected[:23]}...)"
            )

    def check_disk(art_key: str, disk_path: Path) -> None:
        if art_key not in spine_map:
            workspace_errors.append(f"receipt spine omits expected artifact {art_key!r}")
            return
        if not disk_path.is_file():
            workspace_errors.append(f"artifact {art_key!r} missing on disk at {disk_path}")
            return
        check_bytes(art_key, disk_path.read_bytes())

    events = parsed["journal"]["events"]
    opened = next((e for e in events if isinstance(e, dict) and e.get("event") == "broadcast_day_opened"), None)
    reconciled = next((e for e in events if isinstance(e, dict) and e.get("event") == "broadcast_day_reconciled"), None)

    resolved_cat: Path | None = Path(catalog_path).resolve() if catalog_path is not None else None
    if station_path is not None:
        st_p = Path(station_path).resolve()
        check_disk("station/station.json", st_p)
        if st_p.is_file():
            try:
                st_doc = json.loads(st_p.read_text(encoding="utf-8"))
                if resolved_cat is not None:
                    check_disk("station/catalog.json", resolved_cat)
                elif isinstance(st_doc, dict) and isinstance(st_doc.get("catalog"), str):
                    cand_cat = (st_p.parent / st_doc["catalog"]).resolve()
                    resolved_cat = cand_cat
                    check_disk("station/catalog.json", cand_cat)
                if isinstance(st_doc, dict) and isinstance(st_doc.get("jingles"), str):
                    check_disk("station/jingles.json", (st_p.parent / st_doc["jingles"]).resolve())
                if isinstance(st_doc, dict) and isinstance(st_doc.get("time_marks"), dict):
                    tm_rel = st_doc["time_marks"].get("manifest")
                    if isinstance(tm_rel, str):
                        check_disk("station/time_marks.json", (st_p.parent / tm_rel).resolve())
            except ValueError as exc:
                workspace_errors.append(f"station.json unreadable on disk: {exc}")

    if schedule_dir is not None or asrun_path is not None or silences_path is not None:
        try:
            valid_day_date = _validate_ascii_date(str((opened or {}).get("date") or ""))
        except AttestError as exc:
            workspace_errors.append(str(exc))
            valid_day_date = ""

        if valid_day_date:
            idx_doc: dict[str, Any] | None = None
            day_doc_disk: dict[str, Any] | None = None
            computed_genesis = str((opened or {}).get("schedule_genesis") or "")

            if schedule_dir is not None:
                sc_dir = Path(schedule_dir).resolve()
                day_p = (sc_dir / f"{valid_day_date}.json").resolve()
                if not day_p.is_relative_to(sc_dir):
                    workspace_errors.append("schedule day path escapes schedule_dir")
                else:
                    check_disk(f"schedule/{valid_day_date}.json", day_p)
                    if day_p.is_file():
                        try:
                            day_doc_disk = json.loads(day_p.read_text(encoding="utf-8"))
                        except ValueError as exc:
                            workspace_errors.append(f"schedule day unreadable on disk: {exc}")

                idx_p = sc_dir / "index.json"
                if not idx_p.is_file():
                    workspace_errors.append(f"index.json missing on disk at {idx_p}")
                else:
                    try:
                        idx_doc = json.loads(idx_p.read_text(encoding="utf-8"))
                    except ValueError as exc:
                        workspace_errors.append(f"index.json invalid JSON on disk: {exc}")

                if isinstance(idx_doc, dict):
                    idx_days = idx_doc.get("days") if isinstance(idx_doc.get("days"), list) else []
                    idx_day_entry = next(
                        (d for d in idx_days if isinstance(d, dict) and d.get("date") == valid_day_date),
                        None,
                    )
                    if isinstance(idx_doc.get("genesis"), str) and idx_doc["genesis"]:
                        computed_genesis = str(idx_doc["genesis"])
                    elif station_path is not None and resolved_cat is not None and resolved_cat.is_file():
                        try:
                            inp_r = rotator.load_inputs(Path(station_path), resolved_cat, rights_scope=rights_scope)
                            if isinstance(day_doc_disk, dict) and day_doc_disk.get("inputs") != inp_r.hashes and computed_genesis:
                                pass  # preserve receipt's opened.schedule_genesis across --splice-from input evolution
                            else:
                                computed_genesis = _resolve_rotator_schedule_genesis(sc_dir, valid_day_date, inp_r)
                        except Exception as exc:
                            workspace_errors.append(f"cannot compute rotator genesis: {exc}")

                    if idx_day_entry is None or not computed_genesis:
                        workspace_errors.append(f"index.json on disk omits entry or genesis for {valid_day_date}")
                    else:
                        idx_slice_bytes = (
                            _py_json({"date": valid_day_date, "day": idx_day_entry, "genesis": computed_genesis}) + "\n"
                        ).encode("utf-8")
                        check_bytes(f"schedule/index/{valid_day_date}.json", idx_slice_bytes)

            if schedule_dir is not None or asrun_path is not None:
                eff_scope = str((opened or {}).get("mount_scope") or scope)
                if asrun_path is not None:
                    log_p = Path(asrun_path)
                else:
                    sc_p = Path(schedule_dir)  # type: ignore[arg-type]
                    scoped_cand = sc_p / f"asrun-{eff_scope}-{valid_day_date}.jsonl"
                    log_p = scoped_cand if scoped_cand.is_file() else (sc_p / "asrun.jsonl")

                end_seq = (reconciled or {}).get("asrun_end_seq")
                expected_head = (reconciled or {}).get("asrun_head")
                if not isinstance(end_seq, int) or isinstance(end_seq, bool) or end_seq < 0 or not isinstance(expected_head, str):
                    workspace_errors.append("receipt broadcast_day_reconciled missing valid asrun_end_seq/asrun_head")
                elif not log_p.is_file():
                    workspace_errors.append(f"artifact 'schedule/asrun/{valid_day_date}.jsonl' missing on disk at {log_p}")
                else:
                    sched_by_h = (
                        {str(it["h"]): it for it in (day_doc_disk.get("items") or []) if isinstance(it, dict) and "h" in it}
                        if isinstance(day_doc_disk, dict)
                        else {}
                    )
                    try:
                        with tempfile.TemporaryDirectory(prefix="patefona-verify-asrun-") as td_v:
                            ch_entries, _ = _materialize_chained_asrun(
                                log_p,
                                schedule_genesis=computed_genesis,
                                day_date=valid_day_date,
                                scheduled_by_hash=sched_by_h,
                                chained_out_path=Path(td_v) / "chained.jsonl",
                                schedule_dir=Path(schedule_dir) if schedule_dir is not None else None,
                            )
                        if len(ch_entries) <= end_seq:
                            workspace_errors.append(
                                f"asrun log has {len(ch_entries)} entries on disk; receipt requires seq 0..{end_seq}"
                            )
                        else:
                            prefix = ch_entries[: end_seq + 1]
                            if prefix[-1].get("h") != expected_head:
                                workspace_errors.append(
                                    f"asrun head at seq {end_seq} differs from receipt asrun_head"
                                )
                            else:
                                prefix_bytes = "".join(_py_json(e) + "\n" for e in prefix).encode("utf-8")
                                check_bytes(f"schedule/asrun/{valid_day_date}.jsonl", prefix_bytes)
                    except AttestError as exc:
                        workspace_errors.append(str(exc))

            if silences_path is not None:
                if isinstance(day_doc_disk, dict) and "start" in day_doc_disk and "end" in day_doc_disk:
                    day_start_s = float(day_doc_disk["start"])
                    day_end_s = float(day_doc_disk["end"])
                else:
                    day_start_s = float((opened or {}).get("day_start_ms", 0)) / 1000.0
                    day_end_s = float((opened or {}).get("day_end_ms", 0)) / 1000.0
                try:
                    s_rows = _filter_silences_strict(
                        Path(silences_path),
                        scope=str((opened or {}).get("mount_scope") or scope),
                        day_start=day_start_s,
                        day_end=day_end_s,
                    )
                    s_bytes = "".join(_py_json(s) + "\n" for s in s_rows).encode("utf-8")
                    check_bytes(f"aircheck/silences/{valid_day_date}.jsonl", s_bytes)
                except AttestError as exc:
                    workspace_errors.append(str(exc))

    if workspace_errors:
        return res_cls(
            ok=False,
            status="tampered",
            run_id=verdict.run_id,
            receipt_sha256=verdict.receipt_sha256,
            journal_events=verdict.journal_events,
            spine_entries=verdict.spine_entries,
            key_id=verdict.key_id,
            errors=workspace_errors,
        )
    return verdict


def _materialize_chained_asrun(
    raw_asrun_path: Path,
    *,
    schedule_genesis: str,
    day_date: str,
    scheduled_by_hash: dict[str, dict[str, Any]],
    chained_out_path: Path,
    schedule_dir: Path | None = None,
) -> tuple[list[dict[str, Any]], dict[int, dict[str, Any]]]:
    raw_rows: list[dict[str, Any]] = []
    for line_no, raw in enumerate(raw_asrun_path.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
        except ValueError as exc:
            raise AttestError(f"invalid JSON in {raw_asrun_path}:{line_no}: {exc}") from exc
        if not isinstance(obj, dict):
            raise AttestError(f"non-object JSON row in {raw_asrun_path}:{line_no}")
        raw_rows.append(obj)

    if not raw_rows:
        raise AttestError(f"as-run file {raw_asrun_path} contains 0 rows")

    if all("seq" in r and "actual_start" in r and "h" in r for r in raw_rows):
        st = _asrun_chain_status(raw_rows, schedule_genesis)
        if not st["ok"]:
            raise AttestError(f"chained as-run log broken: {st['detail']}")
        if not any(r.get("date") == day_date for r in raw_rows):
            raise AttestError(f"as-run file {raw_asrun_path} has 0 rows for date {day_date}")
        if raw_asrun_path.resolve() != chained_out_path.resolve():
            _atomic_write_bytes(chained_out_path, raw_asrun_path.read_bytes(), mode=0o644)
        return raw_rows, {}

    chained_entries: list[dict[str, Any]] = []
    meta_by_seq: dict[int, dict[str, Any]] = {}
    prev_h = _asrun_genesis(schedule_genesis)
    out_lines: list[str] = []
    sched_cache: dict[str, dict[str, dict[str, Any]]] = {day_date: dict(scheduled_by_hash)}
    resolved_sched_dir = Path(schedule_dir).resolve() if schedule_dir is not None else None

    for row in raw_rows:
        row_date = _validate_ascii_date(str(row.get("date") or day_date))
        if row_date not in sched_cache:
            date_map: dict[str, dict[str, Any]] = {}
            if resolved_sched_dir is not None:
                cand_day = (resolved_sched_dir / f"{row_date}.json").resolve()
                if cand_day.is_relative_to(resolved_sched_dir) and cand_day.is_file():
                    other_doc = json.loads(cand_day.read_text(encoding="utf-8"))
                    date_map = {
                        str(it["h"]): it
                        for it in (other_doc.get("items") or [])
                        if isinstance(it, dict) and "h" in it
                    }
            sched_cache[row_date] = date_map

        row_sched_map = sched_cache[row_date]
        ts_start = _num(float(row["ts_start"]))
        ts_end = _num(float(row["ts_end"]))
        if float(ts_end) < float(ts_start):
            raise AttestError(f"as-run row has ts_end ({ts_end}) < ts_start ({ts_start})")
        sched_h = str(row.get("schedule_h") or "").strip()
        seq = len(chained_entries)
        if sched_h and sched_h in row_sched_map:
            sched_it = row_sched_map[sched_h]
            for field, key in (("scheduled_kind", "k"), ("scheduled_ref", "ref")):
                if field in row and row[field] != sched_it[key]:
                    raise AttestError(f"as-run {field} disagrees with schedule_h {sched_h}")
            body: dict[str, Any] = {
                "seq": seq,
                "date": row_date,
                "item": sched_h,
                "label": None,
                "scheduled_start": sched_it["t"],
                "actual_start": ts_start,
                "actual_end": ts_end,
                "deviation_s": _num(float(ts_start) - float(sched_it["t"])),
            }
            actual_kind = str(row.get("kind") or sched_it["k"])
            actual_ref = str(row.get("ref") or sched_it["ref"])
            replaced = actual_kind != sched_it["k"] or actual_ref != sched_it["ref"]
            if "scheduled_kind" in row or "scheduled_ref" in row or replaced or row.get("replacement_reason"):
                # Bind the actual rendering into the as-run hash chain. A known schedule
                # hash proves which slot was due, not that its original recording aired.
                body["rendered"] = {"kind": actual_kind, "ref": actual_ref}
                if replaced or row.get("replacement_reason"):
                    body["rendered"]["replacement_reason"] = str(row.get("replacement_reason") or "recording_mismatch")
                if row.get("segment"):
                    body["rendered"]["segment"] = str(row["segment"])
        else:
            kind = str(row.get("kind") or "slot")
            ref = str(row.get("ref") or "unscheduled")
            body = {
                "seq": seq,
                "date": row_date,
                "item": None,
                "label": f"{kind}:{ref}",
                "scheduled_start": None,
                "actual_start": ts_start,
                "actual_end": ts_end,
                "deviation_s": None,
            }
        entry_h = _sha256_str(prev_h + _canon_utf8(body))
        entry = dict(body, h=entry_h)
        prev_h = entry_h
        chained_entries.append(entry)
        meta_by_seq[seq] = {
            "short_play": bool(row.get("short_play", False)),
            "short_s": float(row.get("short_s") or 0.0),
        }
        out_lines.append(_canon_utf8(entry) + "\n")

    if not any(e.get("date") == day_date for e in chained_entries):
        raise AttestError(f"as-run file {raw_asrun_path} has 0 rows for date {day_date}")

    _atomic_write_bytes(chained_out_path, "".join(out_lines).encode("utf-8"), mode=0o644)
    return chained_entries, meta_by_seq


def _item_origin_and_disclosure(
    it: dict[str, Any],
    jingle_meta: dict[str, dict[str, Any]],
) -> tuple[str, str | None]:
    if it.get("origin"):
        disc = str(it["disclosure"]).strip() if it.get("disclosure") else None
        return str(it["origin"]), disc

    kind = str(it.get("k") or "")
    ref = str(it.get("ref") or "")
    if kind in ("music", "item"):
        return "archival", None
    if kind in ("tick", "lost") or ref.startswith(("synthetic:", "time:")):
        return "synthetic", None
    jm = jingle_meta.get(ref)
    if jm is not None:
        origin = str(jm.get("origin") or "ai_generated")
        if origin == "ai_generated":
            lang = str(jm.get("lang") or "")
            suffix = f" ({lang})" if lang else ""
            disc = str(jm.get("disclosure") or f"Synthetic station announcer (ElevenLabs){suffix}").strip()
            return "ai_generated", disc
        return origin, (str(jm["disclosure"]).strip() if jm.get("disclosure") else None)
    return "synthetic", None


def _replacement_reason(entry: dict[str, Any], scheduled: dict[str, Any]) -> str | None:
    rendered = entry.get("rendered")
    if rendered is None:
        return None  # legacy as-run chain; preserve its exact verification path
    if (not isinstance(rendered, dict) or not isinstance(rendered.get("kind"), str)
            or not isinstance(rendered.get("ref"), str) or not rendered["kind"] or not rendered["ref"]):
        raise AttestError("invalid rendered identity in as-run entry")
    if rendered.get("replacement_reason"):
        return str(rendered["replacement_reason"])
    if (rendered["kind"], rendered["ref"]) != (scheduled["k"], scheduled["ref"]):
        return "recording_mismatch"
    return None


def _reconcile_entries(
    sched_items: list[dict[str, Any]],
    day_entries: list[dict[str, Any]],
    tolerance_s: float,
) -> dict[str, int]:
    by_hash: dict[str, list[dict[str, Any]]] = {}
    extra = 0
    scheduled_map = {it["h"]: it for it in sched_items}
    for e in day_entries:
        h = e.get("item")
        if h in scheduled_map:
            by_hash.setdefault(h, []).append(e)
        else:
            extra += 1
    replaced = sum(1 for e in day_entries if e.get("item") in scheduled_map
                   and _replacement_reason(e, scheduled_map[e["item"]]))
    missed = late = early = on_time = 0
    for it in sched_items:
        got = [e for e in by_hash.get(it["h"], []) if not _replacement_reason(e, it)]
        if not got:
            missed += 1
            continue
        first = got[0]
        dev = float(first["actual_start"]) - float(it["t"])
        if dev > tolerance_s:
            late += 1
        elif dev < -tolerance_s:
            early += 1
        else:
            on_time += 1
        extra += max(0, len(got) - 1)
    counts = {
        "scheduled": len(sched_items),
        "on_time": on_time,
        "late": late,
        "early": early,
        "missed": missed,
        "extra": extra,
    }
    if replaced:
        counts["replaced"] = replaced
    return counts


def export_bernstein_station_bundle(
    *,
    station_path: Path,
    catalog_path: Path,
    out_dir: Path,
) -> Path:
    """Export Patefona's `station.json` + `catalog.json` + `jingles.json` + `time.json` into a native
    `bernstein-broadcast` (`broadcast.schedule/1`) bundle directory."""
    station_doc = json.loads(Path(station_path).read_text(encoding="utf-8"))
    catalog_doc = json.loads(Path(catalog_path).read_text(encoding="utf-8"))
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    scenes_by_vid: dict[str, dict[str, Any]] = {}
    for sc in catalog_doc.get("scenes") or []:
        vid = sc.get("vid")
        if vid and vid not in scenes_by_vid:
            scenes_by_vid[vid] = sc

    items_out: dict[str, dict[str, Any]] = {}
    for vid, v in (catalog_doc.get("videos") or {}).items():
        dur = int(round(float(v.get("dur") or 0)))
        if dur < 1:
            continue
        sc = scenes_by_vid.get(vid) or {}
        entry: dict[str, Any] = {
            "duration_s": dur,
            "origin": str(v.get("origin") or "archival"),
            "playable": bool(v.get("playable", True)),
            "title": str(v.get("title") or sc.get("music") or vid),
        }
        for src_k, dst_k in (("author", "creator"), ("book", "collection"), ("work", "work"), ("genre", "genre")):
            val = v.get(dst_k) or sc.get(src_k) or v.get(src_k)
            if val:
                entry[dst_k] = str(val)
        for k in ("rights_scope", "lufs", "lra", "energy", "tempo", "mood", "outro_type", "fade_start", "ch", "layout"):
            if v.get(k) is not None:
                entry[k] = v[k]
        if isinstance(v.get("rec_year"), int):
            entry["rec_year"] = int(v["rec_year"])
        items_out[vid] = entry

    pools_out: dict[str, list[str]] = {}
    if isinstance(catalog_doc.get("playlists"), list):
        for pl in catalog_doc["playlists"]:
            pools_out[str(pl["key"])] = [i for i in pl.get("ids", []) if i in items_out]
    elif isinstance(catalog_doc.get("pools"), dict):
        for k, ids in catalog_doc["pools"].items():
            pools_out[str(k)] = [i for i in ids if i in items_out]

    jingles_out: list[dict[str, Any]] = []
    if station_doc.get("jingles"):
        j_src = (Path(station_path).parent / station_doc["jingles"]).resolve()
        if j_src.is_file():
            for j in json.loads(j_src.read_text(encoding="utf-8")).get("jingles") or []:
                origin = str(j.get("origin") or "ai_generated")
                row_j: dict[str, Any] = {
                    "id": j["id"],
                    "kind": j["kind"],
                    "duration_s": float(j.get("duration_s", j.get("dur", 5.0))),
                    "origin": origin,
                }
                if j.get("program") is not None:
                    row_j["program"] = j["program"]
                if origin == "ai_generated":
                    row_j["disclosure"] = str(
                        j.get("disclosure") or "Synthetic station announcer (ElevenLabs)"
                    )
                jingles_out.append(row_j)

    tm_cfg: dict[str, Any] | None = None
    if station_doc.get("time_marks"):
        tm_in = dict(station_doc["time_marks"])
        tm_src = (Path(station_path).parent / tm_in["manifest"]).resolve()
        if tm_src.is_file():
            tm_doc = json.loads(tm_src.read_text(encoding="utf-8"))
            marks = [dict(m, origin=str(m.get("origin") or "synthetic")) for m in tm_doc.get("marks") or []]
            _atomic_write_bytes(
                out_dir / "time.json",
                (json.dumps({"marks": marks}, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8"),
            )
            tm_cfg = {k: v for k, v in tm_in.items() if k != "lu"}
            tm_cfg["manifest"] = "time.json"

    rules_in = station_doc["rules"]
    rules_out = {
        "item_rest_min": int(rules_in.get("item_rest_min", rules_in.get("video_rest_min", 60))),
        "collection_rest_slots": int(rules_in.get("collection_rest_slots", rules_in.get("book_rest_slots", 1))),
        "creator_rest_slots": int(rules_in.get("creator_rest_slots", rules_in.get("author_rest_slots", 1))),
        "jingle_rest_min": int(rules_in.get("jingle_rest_min", 15)),
        "min_item_s": int(rules_in.get("min_item_s", rules_in.get("min_track_s", 40))),
        "max_item_s": int(rules_in.get("max_item_s", rules_in.get("max_track_s", 1200))),
        "top_of_hour": bool(rules_in.get("top_of_hour", True)),
        "imaging_gap_s": int(rules_in.get("imaging_gap_s", 480)),
        "imaging_min_gap_s": int(rules_in.get("imaging_min_gap_s", 240)),
    }
    clocks_out = {
        ck: [("item" if s == "music" else s) for s in slots if s != "lost"]
        for ck, slots in station_doc["clocks"].items()
    }
    progs_out: dict[str, Any] = {}
    for pid, p in station_doc["programs"].items():
        np = {k: v for k, v in p.items() if k not in ("max_track_s", "min_track_s")}
        if "max_track_s" in p:
            np["max_item_s"] = int(p["max_track_s"])
        if "min_track_s" in p:
            np["min_item_s"] = int(p["min_track_s"])
        progs_out[pid] = np

    st_out: dict[str, Any] = {
        "station": station_doc["station"],
        "tz": station_doc["tz"],
        "epoch": station_doc["epoch"],
        "catalog": "catalog.json",
        "jingles": "jingles.json",
        "rules": rules_out,
        "clocks": clocks_out,
        "programs": progs_out,
        "grid": station_doc["grid"],
    }
    if station_doc.get("select"):
        st_out["select"] = station_doc["select"]
    if station_doc.get("xfade"):
        xf_in = station_doc["xfade"]
        xf_map = {
            "music_music": "item_item",
            "music_jingle": "item_jingle",
            "jingle_music": "jingle_item",
            "music_tick": "item_tick",
        }
        st_out["xfade"] = {xf_map.get(k, k): v for k, v in xf_in.items() if "lost" not in k}
    if tm_cfg is not None:
        st_out["time_marks"] = tm_cfg

    _atomic_write_bytes(
        out_dir / "catalog.json",
        (json.dumps({"items": items_out, "pools": pools_out}, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8"),
    )
    _atomic_write_bytes(
        out_dir / "jingles.json",
        (json.dumps({"jingles": jingles_out}, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8"),
    )
    out_station = out_dir / "station.json"
    _atomic_write_bytes(
        out_station,
        (json.dumps(st_out, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8"),
    )
    return out_station


def _resolve_rotator_schedule_genesis(schedule_dir: Path, day_date: str, inp: Any) -> str:
    """Return rotator schedule genesis, honoring frozen epoch inputs across `--splice-from` cutovers."""
    files = sorted(Path(schedule_dir).glob("20*.json"))
    up_to = [f for f in files if f.stem <= day_date]
    if up_to:
        first_doc = json.loads(up_to[0].read_text(encoding="utf-8"))
        if isinstance(first_doc.get("inputs"), dict) and first_doc.get("date") == inp.station.get("epoch"):
            return rotator.sha(
                rotator.canon(
                    {
                        "genesis": first_doc["station"],
                        "epoch": inp.station["epoch"],
                        "inputs": first_doc["inputs"],
                    }
                )
            )
    return rotator.genesis(inp)


def _verify_rotator_schedule_prefix(
    schedule_dir: Path,
    day_file_path: Path,
    day_doc: dict[str, Any],
    day_date: str,
    inp: Any,
    schedule_genesis: str,
) -> None:
    """Verify schedule day via deterministic epoch/spliced replay and byte-compare the pre-splice prefix."""
    target_d = date.fromisoformat(day_date)
    epoch_d = date.fromisoformat(str(inp.station["epoch"]))
    if target_d < epoch_d:
        raise AttestError(f"refusing to attest {day_date}: date precedes station epoch")

    files = sorted(f for f in Path(schedule_dir).glob("20*.json") if f.stem <= day_date)
    if not files or files[-1].stem != day_date or files[-1].resolve() != day_file_path.resolve():
        raise AttestError(f"refusing to attest {day_date}: missing schedule chain prefix in {schedule_dir}")

    raw_texts = [f.read_text(encoding="utf-8") for f in files]
    docs = [json.loads(raw) for raw in raw_texts]
    if docs[-1].get("date") != day_date:
        raise AttestError(f"refusing to attest {day_date}: schedule day date mismatch in {day_file_path.name}")

    uniform_current_inputs = all(d.get("inputs") == inp.hashes for d in docs)
    if uniform_current_inputs:
        replayed_by_date = {rep["date"]: rep for rep in rotator.replay(inp, target_d)}
        for f_path, raw_text, d_obj in zip(files, raw_texts, docs):
            d_iso = str(d_obj.get("date") or "")
            if d_iso != f_path.stem or d_iso not in replayed_by_date:
                raise AttestError(f"refusing to attest {day_date}: unexpected schedule day {f_path.name}")
            if raw_text != rotator.canon(replayed_by_date[d_iso]) + "\n":
                raise AttestError(
                    f"refusing to attest {day_date}: deployed {f_path.name} differs from deterministic epoch replay"
                )
        if day_date not in replayed_by_date:
            raise AttestError(f"refusing to attest {day_date}: date precedes station epoch")
        return

    first_splice_idx = next(
        (i for i in range(1, len(docs)) if docs[i].get("inputs") != docs[0].get("inputs")),
        len(docs),
    )
    epoch_replay_map: dict[str, dict[str, Any]] | None = None
    if docs[0].get("inputs") == inp.hashes:
        pre_until = date.fromisoformat(str(docs[first_splice_idx - 1]["date"]))
        epoch_replay_map = {rep["date"]: rep for rep in rotator.replay(inp, pre_until)}

    for idx_d, (f_path, raw_text, d_obj) in enumerate(zip(files, raw_texts, docs)):
        d_iso = str(d_obj.get("date") or "")
        if d_iso != f_path.stem:
            raise AttestError(f"refusing to attest {day_date}: filename/date mismatch in {f_path.name}")
        if raw_text != rotator.canon(d_obj) + "\n":
            raise AttestError(f"refusing to attest {day_date}: non-canonical bytes in {f_path.name}")
        err = rotator.verify_chain(d_obj)
        if err:
            raise AttestError(f"refusing to attest {day_date}: schedule chain broken at {d_iso} ({err})")
        d_inputs = d_obj.get("inputs")
        if not isinstance(d_inputs, dict) or not d_inputs.get("station") or not d_inputs.get("catalog"):
            raise AttestError(f"refusing to attest {day_date}: missing inputs digest in {f_path.name}")

        cur_d = date.fromisoformat(d_iso)
        if idx_d == 0:
            if d_iso == inp.station.get("epoch") and d_obj.get("prev_head") != schedule_genesis:
                raise AttestError(f"refusing to attest {day_date}: epoch prev_head mismatch in {d_iso}")
        else:
            prev_doc = docs[idx_d - 1]
            prev_d = date.fromisoformat(str(prev_doc["date"]))
            if (cur_d - prev_d).days != 1 or d_obj.get("prev_head") != prev_doc.get("head"):
                raise AttestError(f"refusing to attest {day_date}: prev_head discontinuity at {d_iso}")

        if epoch_replay_map is not None and idx_d < first_splice_idx:
            rep_pre = epoch_replay_map.get(d_iso)
            if rep_pre is None or raw_text != rotator.canon(rep_pre) + "\n":
                raise AttestError(
                    f"refusing to attest {day_date}: pre-splice {f_path.name} differs from deterministic epoch replay"
                )
        elif d_inputs == inp.hashes:
            if idx_d == 0:
                rep_map = {rep["date"]: rep for rep in rotator.replay(inp, cur_d)}
                rep_day = rep_map.get(d_iso)
            else:
                prev_doc = docs[idx_d - 1]
                prev_state = prev_doc.get("state")
                prev_end = prev_doc.get("end")
                prev_head = prev_doc.get("head")
                if (
                    not isinstance(prev_state, dict)
                    or isinstance(prev_end, bool)
                    or not isinstance(prev_end, (int, float))
                    or not isinstance(prev_head, str)
                ):
                    raise AttestError(
                        f"refusing to attest {day_date}: missing previous state/head/end before spliced day {d_iso}"
                    )
                rep_day = rotator.build_day(
                    inp, cur_d, json.loads(rotator.canon(prev_state)), prev_head, prev_end
                )
            if rep_day is None or raw_text != rotator.canon(rep_day) + "\n":
                raise AttestError(
                    f"refusing to attest {day_date}: deployed {f_path.name} differs from deterministic spliced replay"
                )


def _attest_schedule_day(
    *,
    station_path: Path,
    catalog_path: Path,
    schedule_dir: Path,
    day_date: str,
    scope: str,
    rights_scope: str,
    signer: Any,
    chained_asrun_path: Path,
    chained_entries: list[dict[str, Any]],
    meta_by_seq: dict[int, dict[str, Any]],
    scoped_silences_path: Path | None,
    silence_rows: list[dict[str, Any]],
    aircheck_files: list[Path] | None,
    tolerance_s: float,
    require_complete_asrun: bool,
    skip_epoch_replay: bool,
    run_id: str | None,
    is_native_broadcast: bool = False,
) -> tuple[Any, dict[str, int]]:
    """Verify schedule day (rotator or native broadcast) and emit a standard Bernstein `run-receipt/v1`."""
    day_file_path = schedule_dir / f"{day_date}.json"
    index_file_path = schedule_dir / "index.json"
    if not day_file_path.is_file() or not index_file_path.is_file():
        raise AttestError(f"missing schedule day or index.json in {schedule_dir} for {day_date}")

    day_doc = json.loads(day_file_path.read_text(encoding="utf-8"))
    index_doc = json.loads(index_file_path.read_text(encoding="utf-8"))

    jingle_meta: dict[str, dict[str, Any]] = {}
    jingles_path: Path | None = None
    tm_path: Path | None = None

    if is_native_broadcast:
        station_doc = json.loads(station_path.read_text(encoding="utf-8"))
        raw_catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
        station_slug = str(station_doc["station"])
        if not isinstance(index_doc.get("genesis"), str) or not index_doc["genesis"]:
            raise AttestError(f"refusing to attest {day_date}: missing genesis in {index_file_path}")
        schedule_genesis = str(index_doc["genesis"])
        index_genesis = schedule_genesis
        station_sha = _sha256_str(_canon_utf8(station_doc))
        catalog_sha = _sha256_str(_canon_utf8(raw_catalog))
        jingles_list: list[Any] = []
        if station_doc.get("jingles"):
            cand_j = (station_path.parent / station_doc["jingles"]).resolve()
            if cand_j.is_file():
                jingles_path = cand_j
                j_doc = json.loads(cand_j.read_text(encoding="utf-8"))
                jingles_list = j_doc.get("jingles", []) if isinstance(j_doc, dict) else []
        jingles_sha = _sha256_str(_canon_utf8(jingles_list))
        if station_doc.get("time_marks") and isinstance(station_doc["time_marks"], dict):
            cand_tm = (station_path.parent / station_doc["time_marks"].get("manifest", "")).resolve()
            if cand_tm.is_file():
                tm_path = cand_tm
        # Verify item chain on native broadcast day
        h_walk = day_doc["prev_head"]
        for it in day_doc["items"]:
            body = {k: v for k, v in it.items() if k != "h"}
            h_walk = _sha256_str(h_walk + _canon_utf8(body))
            if h_walk != it["h"]:
                raise AttestError(f"refusing to attest {day_date}: item {it['i']} hash mismatch")
        if h_walk != day_doc["head"]:
            raise AttestError(f"refusing to attest {day_date}: schedule head mismatch")
    else:
        chain_err = rotator.verify_chain(day_doc)
        if chain_err:
            raise AttestError(f"refusing to attest {day_date}: schedule chain broken ({chain_err})")
        inp = rotator.load_inputs(station_path, catalog_path, rights_scope=rights_scope)
        station_slug = str(inp.station["station"])
        schedule_genesis = _resolve_rotator_schedule_genesis(schedule_dir, day_date, inp)
        index_genesis = (
            str(index_doc["genesis"])
            if isinstance(index_doc.get("genesis"), str) and index_doc["genesis"]
            else schedule_genesis
        )
        day_inputs = day_doc.get("inputs") if isinstance(day_doc.get("inputs"), dict) else {}
        station_sha = str(day_inputs.get("station") or inp.hashes["station"])
        catalog_sha = str(day_inputs.get("catalog") or inp.hashes["catalog"])
        jingles_sha = str(day_inputs.get("jingles") or inp.hashes.get("jingles", ""))

        if not skip_epoch_replay:
            _verify_rotator_schedule_prefix(
                schedule_dir=schedule_dir,
                day_file_path=day_file_path,
                day_doc=day_doc,
                day_date=day_date,
                inp=inp,
                schedule_genesis=schedule_genesis,
            )

        if inp.station.get("jingles"):
            cand = (station_path.parent / inp.station["jingles"]).resolve()
            if cand.is_file():
                jingles_path = cand
                for j in json.loads(cand.read_text(encoding="utf-8")).get("jingles") or []:
                    if isinstance(j, dict) and j.get("id"):
                        jingle_meta[str(j["id"])] = j
        if inp.station.get("time_marks"):
            cand_tm = (station_path.parent / inp.station["time_marks"]["manifest"]).resolve()
            if cand_tm.is_file():
                tm_path = cand_tm

    index_days = index_doc.get("days") if isinstance(index_doc, dict) and isinstance(index_doc.get("days"), list) else []
    index_day_entry = next(
        (d for d in index_days if isinstance(d, dict) and d.get("date") == day_date),
        None,
    )
    if index_day_entry is None:
        raise AttestError(f"refusing to attest {day_date}: date entry missing from {index_file_path}")
    if "head" in index_day_entry and index_day_entry.get("head") != day_doc.get("head"):
        raise AttestError(f"refusing to attest {day_date}: index.json head mismatch for {day_date}")

    item_origins: dict[str, tuple[str, str | None]] = {}
    ai_disclosed_count = 0
    for it in day_doc["items"]:
        origin, disc = _item_origin_and_disclosure(it, jingle_meta)
        if origin == "ai_generated":
            if not disc:
                raise AttestError(f"refusing to attest {day_date}: item {it['i']} ({it['ref']}) lacks AI disclosure")
            ai_disclosed_count += 1
        item_origins[it["h"]] = (origin, disc)

    chain_st = _asrun_chain_status(chained_entries, schedule_genesis)
    if not chain_st["ok"]:
        raise AttestError(f"refusing to attest {day_date}: as-run chain broken ({chain_st['detail']})")

    day_entries = [e for e in chained_entries if e.get("date") == day_date]
    if not day_entries:
        raise AttestError(f"refusing to attest {day_date}: as-run log has 0 entries for {day_date}")
    asrun_end_seq = max(int(e["seq"]) for e in day_entries)
    prefix_entries = [e for e in chained_entries if int(e["seq"]) <= asrun_end_seq]
    counts = _reconcile_entries(day_doc["items"], day_entries, tolerance_s)
    if require_complete_asrun and (counts["missed"] > 0 or counts["extra"] > 0 or counts.get("replaced", 0) > 0):
        raise AttestError(
            f"refusing to attest {day_date} with --require-complete: missed={counts['missed']}, extra={counts['extra']}"
        )

    resolved_run_id = _sanitize_run_id(run_id or f"patefona-{scope}-{day_date}")
    scheduled_by_hash = {it["h"]: it for it in day_doc["items"]}

    journal_rows: list[dict[str, Any]] = []
    ext_entries, ext_digest = _extension_entry_for_plugin()
    _append_journal_row(
        journal_rows,
        "loaded_extension_set",
        {
            "extension_count": len(ext_entries),
            "extension_set_digest": ext_digest,
            "extension_set_schema_version": LOADED_EXTENSION_SET_SCHEMA_VERSION,
            "extensions": ext_entries,
        },
    )
    opened_payload: dict[str, Any] = {
        "ai_generated_items": ai_disclosed_count,
        "catalog_sha256": catalog_sha,
        "date": day_date,
        "day_end_ms": _to_ms(day_doc["end"]),
        "day_head": day_doc["head"],
        "day_prev_head": day_doc["prev_head"],
        "day_start_ms": _to_ms(day_doc["start"]),
        "jingles_sha256": jingles_sha,
        "rights_scope": rights_scope,
        "schedule_genesis": schedule_genesis,
        "scheduled_items": len(day_doc["items"]),
        "station": station_slug,
        "station_sha256": station_sha,
        "tz": day_doc["tz"],
    }
    if not is_native_broadcast:
        opened_payload["mount_scope"] = scope
    _append_journal_row(journal_rows, "broadcast_day_opened", opened_payload)

    short_play_count = 0
    for e in day_entries:
        seq = int(e["seq"])
        meta = meta_by_seq.get(seq) or {}
        is_short = bool(meta.get("short_play", False))
        if is_short:
            short_play_count += 1
        item_h = e.get("item")
        sched_it = scheduled_by_hash.get(item_h) if isinstance(item_h, str) else None
        if sched_it is not None:
            origin, disc = item_origins[item_h]
            rendered = e.get("rendered") or {}
            replacement_reason = _replacement_reason(e, sched_it)
            row_payload: dict[str, Any] = {
                "actual_end_ms": _to_ms(e["actual_end"]),
                "actual_start_ms": _to_ms(e["actual_start"]),
                "asrun_entry_hash": e["h"],
                "asrun_seq": seq,
                "deviation_ms": _to_ms(e["deviation_s"]),
                "item_hash": item_h,
                "kind": str(sched_it["k"]),
                "origin": origin,
                "program": str(sched_it.get("p") or ""),
                "ref": str(sched_it["ref"]),
                "scheduled_dur_ms": _to_ms(sched_it["d"]),
                "scheduled_start_ms": _to_ms(sched_it["t"]),
                "slot_index": int(sched_it["i"]),
            }
            if not is_native_broadcast:
                row_payload["short_play"] = is_short
                if is_short:
                    row_payload["short_ms"] = _to_ms(meta.get("short_s", 0.0))
            if disc:
                row_payload["disclosure"] = disc
            if sched_it.get("relaxed"):
                row_payload["relaxed"] = [str(r) for r in sched_it["relaxed"]]
            if replacement_reason:
                row_payload.update({"kind": str(rendered["kind"]), "ref": str(rendered["ref"]),
                                    "scheduled_kind": str(sched_it["k"]), "scheduled_ref": str(sched_it["ref"]),
                                    "origin": ("synthetic" if rendered["kind"] == "lost" else "unknown"),
                                    "replacement_reason": str(replacement_reason)})
                row_payload.pop("disclosure", None)
                if rendered.get("segment"):
                    row_payload["segment"] = rendered["segment"]
            _append_journal_row(journal_rows, "slot_replaced" if replacement_reason else "slot_aired", row_payload)
        else:
            unsched_payload: dict[str, Any] = {
                "actual_end_ms": _to_ms(e["actual_end"]),
                "actual_start_ms": _to_ms(e["actual_start"]),
                "asrun_entry_hash": e["h"],
                "asrun_seq": seq,
                "label": str(e.get("label") or ""),
            }
            if not is_native_broadcast:
                unsched_payload["short_play"] = is_short
            _append_journal_row(journal_rows, "unscheduled_slot_aired", unsched_payload)

    for s_idx, s_ev in enumerate(silence_rows):
        _append_journal_row(
            journal_rows,
            "aircheck_silence",
            {
                "duration_ms": _to_ms(s_ev.get("duration_s", 0)),
                "epoch_ms": _to_ms(s_ev["epoch"]),
                "kind": str(s_ev.get("event") or "silence"),
                "mount": str(s_ev.get("mount") or ""),
                "silence_index": s_idx,
            },
        )

    reconciled_summary: dict[str, Any] = {
        "asrun_end_seq": asrun_end_seq,
        "asrun_entries_for_date": len(day_entries),
        "asrun_head": prefix_entries[-1]["h"],
        "early": counts["early"],
        "extra": counts["extra"],
        "late": counts["late"],
        "missed": counts["missed"],
        "on_time": counts["on_time"],
        "scheduled": counts["scheduled"],
        "silence_events": len(silence_rows),
        "tolerance_ms": _to_ms(tolerance_s),
    }
    if not is_native_broadcast:
        reconciled_summary["short_play"] = short_play_count
    if counts.get("replaced"):
        reconciled_summary["replaced"] = counts["replaced"]
    _append_journal_row(journal_rows, "broadcast_day_reconciled", reconciled_summary)

    if len(journal_rows) > 2000:
        raise AttestError(f"broadcast day {day_date} produced {len(journal_rows)} journal rows (> 2,000 verifier cap)")

    seal_ts = int(round(float(day_doc["end"])))
    actor = f"station:{station_slug}"
    model = f"{PRODUCER_NAME}/{BB_VERSION}"
    spine_entries: list[dict[str, Any]] = []

    index_slice_bytes = (
        _py_json({"date": day_date, "day": index_day_entry, "genesis": index_genesis}) + "\n"
    ).encode("utf-8")
    asrun_prefix_bytes = "".join(_py_json(e) + "\n" for e in prefix_entries).encode("utf-8")

    artifacts: list[tuple[str, bytes, str]] = [
        ("station/station.json", station_path.read_bytes(), "input:station"),
        ("station/catalog.json", catalog_path.read_bytes(), "input:catalog"),
    ]
    if jingles_path is not None:
        artifacts.append(("station/jingles.json", jingles_path.read_bytes(), "input:jingles"))
    if tm_path is not None:
        artifacts.append(("station/time_marks.json", tm_path.read_bytes(), "input:time_marks"))
    artifacts.extend(
        [
            (f"schedule/index/{day_date}.json", index_slice_bytes, f"compile:index:{day_date}"),
            (f"schedule/{day_date}.json", day_file_path.read_bytes(), f"compile:{day_date}"),
            (f"schedule/asrun/{day_date}.jsonl", asrun_prefix_bytes, f"playout:asrun:{day_date}"),
        ]
    )
    if scoped_silences_path is not None:
        silences_slice_bytes = "".join(_py_json(s) + "\n" for s in silence_rows).encode("utf-8")
        artifacts.append(
            (f"aircheck/silences/{day_date}.jsonl", silences_slice_bytes, f"aircheck:silences:{day_date}")
        )
    for ac_file in sorted(aircheck_files or (), key=lambda p: Path(p).name):
        ac_p = Path(ac_file)
        if not ac_p.is_file():
            raise AttestError(f"aircheck file not found: {ac_p}")
        safe_name = re.sub(r"[^A-Za-z0-9_.-]+", "_", ac_p.name)
        artifacts.append((f"aircheck/{day_date}/{safe_name}", ac_p.read_bytes(), f"aircheck:segment:{safe_name}"))

    for art_path, art_bytes, step_id in artifacts:
        _append_spine_entry(
            spine_entries,
            artifact_path=art_path,
            content_sha256_hex=_sha256_hex(art_bytes),
            actor=actor,
            step_id=step_id,
            model=model,
            timestamp=seal_ts,
        )

    journal_head = journal_rows[-1]["event_hash"]
    spine_head = spine_entries[-1]["entry_hash"]
    binding_block = {
        "extension_set_digest": ext_digest,
        "journal_event_count": len(journal_rows),
        "journal_head": journal_head,
        "run_id": resolved_run_id,
        "spine_entry_count": len(spine_entries),
        "spine_head": spine_head,
    }
    binding_bytes = _py_json(binding_block).encode("utf-8")
    subject_sha256 = _sha256_hex(binding_bytes)
    signature = signer.sign(_dsse_pae(RUN_RECEIPT_PAYLOAD_TYPE, binding_bytes))
    jwk = sanitize_public_jwk(signer.public_key_jwk())

    receipt: dict[str, Any] = {
        "journal": {
            "event_count": len(journal_rows),
            "events": journal_rows,
            "head_hash": journal_head,
        },
        "producer": {
            "agent": f"playout:{station_slug}",
            "name": PRODUCER_NAME,
            "version": BB_VERSION,
        },
        "receipt_type": RUN_RECEIPT_TYPE,
        "run_id": resolved_run_id,
        "schema_version": RUN_RECEIPT_SCHEMA_VERSION,
        "signing": {
            "alg": "EdDSA",
            "key_id": signer.kid,
            "payload_type": RUN_RECEIPT_PAYLOAD_TYPE,
            "public_key_jwk": jwk,
            "signature_b64": base64.b64encode(signature).decode("ascii"),
        },
        "spine": {
            "entries": spine_entries,
            "entry_count": len(spine_entries),
            "head_hash": spine_head,
        },
        "subject": {
            "digest": {"sha256": subject_sha256},
            "name": f"run-receipt-{resolved_run_id}",
        },
    }
    _assert_no_floats(receipt)
    receipt_bytes = _py_json(receipt).encode("utf-8") + b"\n"
    if len(receipt_bytes) > 1_048_576:
        raise AttestError(f"receipt size {len(receipt_bytes)} bytes exceeds 1 MiB verifier cap")
    receipt_sha256 = _sha256_hex(receipt_bytes)

    attested = LocalAttestedDayReceipt(
        run_id=resolved_run_id,
        date=day_date,
        station=station_slug,
        receipt=receipt,
        receipt_bytes=receipt_bytes,
        receipt_sha256=receipt_sha256,
        journal_head=journal_head,
        spine_head=spine_head,
        key_id=signer.kid,
        receipt_path=None,
    )
    recon_counts = {k: int(v) for k, v in reconciled_summary.items() if isinstance(v, int) and not isinstance(v, bool)}
    return attested, recon_counts


def publish_day_receipt(
    *,
    day_date: str,
    scope: str = "eu",
    station_path: Path | None = None,
    catalog_path: Path | None = None,
    schedule_dir: Path | None = None,
    rights_scope: str | None = None,
    asrun_path: Path | None = None,
    archive_dir: Path | None = None,
    silences_path: Path | None = None,
    aircheck_files: list[Path] | None = None,
    site_dir: Path | None = None,
    receipts_dir: Path | None = None,
    jwks_path: Path | None = None,
    key_file: Path | None = None,
    key_id: str | None = None,
    signer: Any = None,
    origin_url: str = DEFAULT_ORIGIN,
    tolerance_s: float = DEFAULT_TOLERANCE_S,
    require_complete_asrun: bool = False,
    skip_epoch_replay: bool = False,
    sync_jwks: bool = True,
) -> PublishedReceipt:
    """Attest one Patefona broadcast day, verify offline, and publish receipt + `latest.json` + public JWKS."""
    day_date = _validate_ascii_date(day_date)
    norm_scope = scope.strip().lower()
    if norm_scope not in ("eu", "world", "kids"):
        raise AttestError(f"unsupported broadcast scope {scope!r}; expected eu, world, or kids")
    defaults = SCOPE_DEFAULTS[norm_scope]
    resolved_station = Path(station_path or defaults["station"]).resolve()
    resolved_catalog = Path(catalog_path or defaults["catalog"]).resolve()
    resolved_schedule = Path(schedule_dir or defaults["schedule"]).resolve()
    resolved_rights = str(rights_scope or defaults["rights_scope"])
    resolved_site = Path(site_dir or (APP / "site")).resolve()
    resolved_receipts = Path(receipts_dir or (resolved_site / "data/schedule/receipts")).resolve()
    resolved_jwks = Path(jwks_path or (resolved_site / ".well-known/bernstein-keys.json")).resolve()

    raw_silences: Path | None = None
    if silences_path is not None:
        raw_silences = Path(silences_path)
        if not raw_silences.is_file():
            raise AttestError(f"silences file not found: {raw_silences}")
    elif archive_dir is not None:
        cand_sil = Path(archive_dir) / "silences.jsonl"
        if cand_sil.is_file():
            raw_silences = cand_sil

    active_signer = signer or resolve_station_signer(key_file=key_file, key_id=key_id)
    public_jwk = sanitize_public_jwk(active_signer.public_key_jwk())
    if sync_jwks or not resolved_jwks.is_file():
        sync_public_jwks(resolved_jwks, public_jwk)

    raw_asrun = Path(asrun_path) if asrun_path is not None else (resolved_schedule / f"asrun-{norm_scope}-{day_date}.jsonl")
    if not raw_asrun.is_file() and archive_dir is not None and Path(archive_dir).is_dir():
        raw_asrun, _ = asrun_backfill.backfill_asrun_file(
            schedule_dir=resolved_schedule,
            archive_dir=Path(archive_dir),
            day_date=day_date,
            scope=norm_scope,
            out_path=raw_asrun,
            silences_path=raw_silences,
        )
    if not raw_asrun.is_file():
        raise AttestError(f"as-run log not found for {norm_scope} {day_date}: {raw_asrun}")

    day_file_p = resolved_schedule / f"{day_date}.json"
    index_file_p = resolved_schedule / "index.json"
    if not day_file_p.is_file() or not index_file_p.is_file():
        raise AttestError(f"missing schedule day or index.json in {resolved_schedule} for {day_date}")

    day_doc = json.loads(day_file_p.read_text(encoding="utf-8"))
    index_doc = json.loads(index_file_p.read_text(encoding="utf-8"))
    scheduled_by_hash = {it["h"]: it for it in day_doc["items"]}

    silence_rows = _filter_silences_strict(
        raw_silences,
        scope=norm_scope,
        day_start=float(day_doc["start"]),
        day_end=float(day_doc["end"]),
    )

    with tempfile.TemporaryDirectory(prefix=f"patefona-attest-{norm_scope}-") as tmp_s:
        tmp_dir = Path(tmp_s)
        chained_asrun = tmp_dir / f"asrun-{norm_scope}-{day_date}.chained.jsonl"
        scoped_silences: Path | None = None
        if raw_silences is not None:
            scoped_silences = tmp_dir / f"silences-{norm_scope}-{day_date}.jsonl"
            scoped_body = "".join(_py_json(r) + "\n" for r in silence_rows)
            scoped_silences.write_text(scoped_body, encoding="utf-8")

        run_id = f"patefona-{norm_scope}-{day_date}"
        is_native = index_doc.get("schema") == BROADCAST_INDEX_SCHEMA
        if is_native:
            if not isinstance(index_doc.get("genesis"), str) or not index_doc["genesis"]:
                raise AttestError(f"refusing to attest {day_date}: missing genesis in {index_file_p}")
            schedule_genesis = str(index_doc["genesis"])
            chained_entries, meta_by_seq = _materialize_chained_asrun(
                raw_asrun,
                schedule_genesis=schedule_genesis,
                day_date=day_date,
                scheduled_by_hash=scheduled_by_hash,
                chained_out_path=chained_asrun,
                schedule_dir=resolved_schedule,
            )
            if (_bb_supports_day_slice() and _bb_attest is not None
                    and not any("rendered" in e for e in chained_entries)):
                attested = _bb_attest.attest_day(
                    station_path=resolved_station,
                    schedule_dir=resolved_schedule,
                    day_date=day_date,
                    signer=active_signer,
                    asrun_path=chained_asrun,
                    silences_path=scoped_silences,
                    aircheck_files=aircheck_files,
                    rights_scope=resolved_rights,
                    tolerance_s=tolerance_s,
                    require_complete_asrun=require_complete_asrun,
                    run_id=run_id,
                )
                _assert_no_floats(attested.receipt)
                rec_ev = next(
                    e
                    for e in attested.receipt["journal"]["events"]
                    if e.get("event") == "broadcast_day_reconciled"
                )
                recon_counts = {
                    k: int(v)
                    for k, v in rec_ev.items()
                    if isinstance(v, int) and not isinstance(v, bool) and k != "index"
                }
            else:
                attested, recon_counts = _attest_schedule_day(
                    station_path=resolved_station,
                    catalog_path=resolved_catalog,
                    schedule_dir=resolved_schedule,
                    day_date=day_date,
                    scope=norm_scope,
                    rights_scope=resolved_rights,
                    signer=active_signer,
                    chained_asrun_path=chained_asrun,
                    chained_entries=chained_entries,
                    meta_by_seq=meta_by_seq,
                    scoped_silences_path=scoped_silences,
                    silence_rows=silence_rows,
                    aircheck_files=aircheck_files,
                    tolerance_s=tolerance_s,
                    require_complete_asrun=require_complete_asrun,
                    skip_epoch_replay=True,
                    run_id=run_id,
                    is_native_broadcast=True,
                )
        else:
            inp_rot = rotator.load_inputs(resolved_station, resolved_catalog, rights_scope=resolved_rights)
            schedule_genesis = _resolve_rotator_schedule_genesis(resolved_schedule, day_date, inp_rot)
            chained_entries, meta_by_seq = _materialize_chained_asrun(
                raw_asrun,
                schedule_genesis=schedule_genesis,
                day_date=day_date,
                scheduled_by_hash=scheduled_by_hash,
                chained_out_path=chained_asrun,
                schedule_dir=resolved_schedule,
            )
            attested, recon_counts = _attest_schedule_day(
                station_path=resolved_station,
                catalog_path=resolved_catalog,
                schedule_dir=resolved_schedule,
                day_date=day_date,
                scope=norm_scope,
                rights_scope=resolved_rights,
                signer=active_signer,
                chained_asrun_path=chained_asrun,
                chained_entries=chained_entries,
                meta_by_seq=meta_by_seq,
                scoped_silences_path=scoped_silences,
                silence_rows=silence_rows,
                aircheck_files=aircheck_files,
                tolerance_s=tolerance_s,
                require_complete_asrun=require_complete_asrun,
                skip_epoch_replay=skip_epoch_replay,
                run_id=run_id,
                is_native_broadcast=False,
            )

    verdict = verify_published_receipt(attested.receipt_bytes, public_key_path=resolved_jwks)
    if not verdict.ok:
        raise AttestError(
            f"self-verification failed for {norm_scope} {day_date} ({verdict.status}): {verdict.errors}"
        )

    out_receipt_path = (resolved_receipts / norm_scope / f"{day_date}.receipt.json").resolve()
    if not out_receipt_path.is_relative_to(resolved_receipts):
        raise AttestError("resolved receipt path escapes receipts directory")
    _atomic_write_bytes(out_receipt_path, attested.receipt_bytes, mode=0o644)

    origin = origin_url.rstrip("/")
    rel_receipt_path = f"/data/schedule/receipts/{norm_scope}/{day_date}.receipt.json"
    receipt_url = f"{origin}{rel_receipt_path}"
    jwks_url = f"{origin}/.well-known/bernstein-keys.json"
    encoded_from = urllib.parse.quote(receipt_url, safe="")
    verify_url = f"{MCP_VERIFIER_ORIGIN}/verify/{attested.receipt_sha256}?from={encoded_from}"

    summary_entry: dict[str, Any] = {
        "date": day_date,
        "journal_events": int(attested.receipt["journal"]["event_count"]),
        "journal_head": attested.journal_head,
        "jwks_url": jwks_url,
        "key_id": attested.key_id,
        "producer": attested.receipt["producer"],
        "receipt_path": rel_receipt_path,
        "receipt_sha256": attested.receipt_sha256,
        "receipt_type": RUN_RECEIPT_TYPE,
        "receipt_url": receipt_url,
        "reconciliation": recon_counts,
        "run_id": attested.run_id,
        "schema_version": RUN_RECEIPT_SCHEMA_VERSION,
        "scope": norm_scope,
        "spine_entries": int(attested.receipt["spine"]["entry_count"]),
        "spine_head": attested.spine_head,
        "station": attested.station,
        "subject_sha256": attested.receipt["subject"]["digest"]["sha256"],
        "verify_url": verify_url,
    }

    latest_path = resolved_receipts / "latest.json"
    scopes_map: dict[str, Any] = {}
    if latest_path.is_file():
        try:
            prev_latest = json.loads(latest_path.read_text(encoding="utf-8"))
            if isinstance(prev_latest, dict) and isinstance(prev_latest.get("scopes"), dict):
                scopes_map = dict(prev_latest["scopes"])
        except ValueError:
            scopes_map = {}

    prev_scope = scopes_map.get(norm_scope)
    if not isinstance(prev_scope, dict) or str(prev_scope.get("date", "")) <= day_date:
        scopes_map[norm_scope] = summary_entry

    primary = scopes_map.get("eu") or max(scopes_map.values(), key=lambda s: str(s.get("date", "")))
    latest_doc = {
        "jwks_url": jwks_url,
        "latest": primary,
        "schema": "patefona.broadcast-receipts/1",
        "scopes": {k: scopes_map[k] for k in sorted(scopes_map)},
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "verifier": {
            "mcp_endpoint": f"{MCP_VERIFIER_ORIGIN}/mcp",
            "tools": ["verify_receipt", "verify_chain"],
            "web_origin": MCP_VERIFIER_ORIGIN,
        },
    }
    _atomic_write_bytes(
        latest_path,
        (json.dumps(latest_doc, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8"),
        mode=0o644,
    )

    return PublishedReceipt(
        run_id=attested.run_id,
        date=day_date,
        scope=norm_scope,
        station=attested.station,
        receipt_path=out_receipt_path,
        latest_path=latest_path,
        jwks_path=resolved_jwks,
        receipt_sha256=attested.receipt_sha256,
        journal_head=attested.journal_head,
        journal_events=int(attested.receipt["journal"]["event_count"]),
        spine_head=attested.spine_head,
        spine_entries=int(attested.receipt["spine"]["entry_count"]),
        key_id=attested.key_id,
        receipt_url=receipt_url,
        verify_url=verify_url,
        reconciliation=recon_counts,
    )


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--date", help="Broadcast date YYYY-MM-DD to attest")
    ap.add_argument("--scope", default="eu", help="Mount scope (eu, world, kids) or 'all' for eu+world")
    ap.add_argument("--station", type=Path, help="Override station.json path")
    ap.add_argument("--catalog", type=Path, help="Override catalog.json path")
    ap.add_argument("--schedule", type=Path, help="Override schedule directory")
    ap.add_argument("--rights-scope", help="Override rights scope (all or world)")
    ap.add_argument("--asrun", type=Path, help="Override asrun-{scope}-{date}.jsonl path")
    ap.add_argument("--archive", type=Path, help="Aircheck archive root (for silences.jsonl & auto-backfill)")
    ap.add_argument("--silences", type=Path, help="Override silences.jsonl path")
    ap.add_argument("--site", type=Path, default=APP / "site", help="Site directory (default: app/site)")
    ap.add_argument("--receipts-dir", type=Path, help="Override receipts directory")
    ap.add_argument("--jwks", type=Path, help="Override /.well-known/bernstein-keys.json path")
    ap.add_argument("--key-file", type=Path, help="Override PATEFONA_ATTEST_KEY_FILE (0600 Ed25519 PEM)")
    ap.add_argument("--key-id", help="Optional key_id override")
    ap.add_argument("--origin", default=DEFAULT_ORIGIN, help="Public station origin URL")
    ap.add_argument("--tolerance", type=float, default=DEFAULT_TOLERANCE_S)
    ap.add_argument("--require-complete", action="store_true")
    ap.add_argument("--skip-epoch-replay", action="store_true")
    ap.add_argument("--keygen", type=Path, help="Generate a new 0600 Ed25519 private key at this path and sync JWKS")
    ap.add_argument("--force", action="store_true", help="Allow --keygen to overwrite an existing key file")
    ap.add_argument("--export-jwks-only", action="store_true", help="Sync public JWK into --jwks and exit")
    ap.add_argument("--export-bernstein-bundle", type=Path, help="Export native broadcast.schedule/1 bundle to dir")
    args = ap.parse_args(argv)

    resolved_site = args.site.resolve()
    resolved_jwks = (args.jwks or (resolved_site / ".well-known/bernstein-keys.json")).resolve()

    if args.export_bernstein_bundle:
        st_p = (args.station or (APP / "radio/station.json")).resolve()
        cat_p = (args.catalog or (APP / "radio/data/catalog.json")).resolve()
        out_st = export_bernstein_station_bundle(
            station_path=st_p, catalog_path=cat_p, out_dir=args.export_bernstein_bundle.resolve()
        )
        print(f"exported bernstein-broadcast station bundle -> {out_st}")
        if not args.date and not args.keygen and not args.export_jwks_only:
            return 0

    if args.keygen:
        kid = args.key_id or f"patefona-ed25519-{datetime.now(timezone.utc):%Y%m%d}"
        signer = generate_station_keypair(args.keygen, kid=kid, force=args.force)
        sync_public_jwks(resolved_jwks, signer.public_key_jwk())
        print(f"generated 0600 key {args.keygen} (kid={signer.kid}) and synced public JWKS -> {resolved_jwks}")
        if not args.date:
            return 0

    if args.export_jwks_only:
        signer = resolve_station_signer(key_file=args.key_file, key_id=args.key_id)
        sync_public_jwks(resolved_jwks, signer.public_key_jwk())
        print(f"synced public JWKS (kid={signer.kid}) -> {resolved_jwks}")
        return 0

    if not args.date:
        ap.error("--date YYYY-MM-DD is required unless --keygen, --export-jwks-only, or --export-bernstein-bundle is used")

    scopes = ["eu", "world"] if args.scope == "all" else [args.scope]
    for sc in scopes:
        res = publish_day_receipt(
            day_date=args.date,
            scope=sc,
            station_path=args.station,
            catalog_path=args.catalog,
            schedule_dir=args.schedule if len(scopes) == 1 else None,
            rights_scope=args.rights_scope if len(scopes) == 1 else None,
            asrun_path=args.asrun if len(scopes) == 1 else None,
            archive_dir=args.archive,
            silences_path=args.silences,
            site_dir=resolved_site,
            receipts_dir=args.receipts_dir,
            jwks_path=resolved_jwks,
            key_file=args.key_file,
            key_id=args.key_id,
            origin_url=args.origin,
            tolerance_s=args.tolerance,
            require_complete_asrun=args.require_complete,
            skip_epoch_replay=args.skip_epoch_replay,
        )
        print(
            f"attested {res.run_id}: sha256={res.receipt_sha256[:16]}... "
            f"on_time={res.reconciliation.get('on_time', 0)}/{res.reconciliation.get('scheduled', 0)} "
            f"-> {res.receipt_path}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
