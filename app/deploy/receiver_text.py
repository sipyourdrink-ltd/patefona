"""Presentation only. Never write a receiver title back to the source or catalogue."""

import hashlib
import os
import re
import sys
import unicodedata
from pathlib import Path

# Use a local, immutable wheel. No network, installer or build tool in the stream path.
WHEEL = Path(__file__).with_name("anyascii-0.3.3-py3-none-any.whl")
SHA256 = "f5ab5e53c8781a36b5a40e1296a0eeda2f48c649ef10c3921c1381b1d00dee7a"
TABLES = WHEEL.is_file()
if TABLES:
    if hashlib.sha256(WHEEL.read_bytes()).hexdigest() != SHA256:
        raise RuntimeError("Receiver transliteration table checksum mismatch")
    sys.path.insert(0, str(WHEEL))
    from anyascii import anyascii
elif os.getenv("ICY_REQUIRE_TABLES") == "1":
    raise RuntimeError("Missing receiver transliteration wheel")

# Simplified BGN/PCGN Russian for small ASCII displays: no prime signs,
# interpuncts or diacritics. Contextual е still uses the original letters.
RU = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюя",
              "a b v g d e yo zh z i y k l m n o p r s t u f kh ts ch sh shch _ y _ e yu ya".split(),
              strict=True))
RU.update({"ь": "", "ъ": ""})
RUSSIAN = re.compile("[А-ЯЁа-яё]+")
PUNCT = str.maketrans({"«": '"', "»": '"', "—": "-", "–": "-", "…": "...",
                       "’": "'", "“": '"', "”": '"', "∅": "[missing]"})
SEP = " | "
ASSOCIATION = "ассоциация / association"
CREDITS = "credits / attribution"


def _romanize(match: re.Match) -> str:
    word = match[0]
    caps = len(word) > 1 and word.isupper()
    out = []
    for i, char in enumerate(word):
        lower = char.lower()
        syllable = RU[lower]
        if lower == "е" and (i == 0 or word[i-1].lower() in "аеёиоуыэюяйьъ"):
            syllable = "ye"
        out.append(syllable.upper() if caps else syllable.capitalize() if char.isupper() else syllable)
    return "".join(out)


def _ascii(value: str) -> str:
    text = unicodedata.normalize("NFC", value).translate(PUNCT)
    text = "".join(" " if c.isspace() or unicodedata.category(c) == "Cc" else c
                   for c in text if unicodedata.category(c) != "Cf")
    text = re.sub(r"(?<=[А-Яа-яЁё])\u0301", "", text)
    text = RUSSIAN.sub(_romanize, text)
    if TABLES:
        text = anyascii(text)
    else:
        text = "".join(c if c.isascii() else f"[U+{ord(c):04X}]"
                       for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))
    return " ".join(text.split()).replace("';", "',").replace('";', '",')


def _short(value: str, size: int) -> str:
    if len(value) <= size:
        return value
    if size < 4:
        raise ValueError("no room for display text")
    return value[:size-3].rstrip() + "..."


def format_title(title: str, profile: str, *, kids: bool = False, max_bytes: int = 4064) -> str:
    """Prefer the book (or author fallback) when the playout shape is unambiguous."""
    if profile == "unicode":
        return title
    if profile not in ("ascii", "compact"):
        raise ValueError("invalid receiver profile")
    if not title:
        return ""
    parts = [p.strip() for p in title.split(" · ") if p.strip()]
    credit = ""
    if not kids and CREDITS in parts:
        pos = parts.index(CREDITS)
        credit = SEP + SEP.join(map(_ascii, parts[pos+1:])) if parts[pos+1:] else ""
        parts = parts[:pos]
    elif not kids and ASSOCIATION in parts:
        pos = parts.index(ASSOCIATION)
        credit = SEP + SEP.join(["association", *map(_ascii, parts[pos+1:])])
        parts = parts[:pos]
    # Kids uses the separator for performer information. Never relabel it.
    if kids and len(parts) >= 2:
        # format_kids_display emits work [· performer] [· licence]. Keep
        # everything after the work. If the performer is part of the work
        # itself, we cannot safely shorten that field on a licensed recording.
        if len(parts) == 2 and parts[-1].upper().startswith("CC BY"):
            profile = "ascii"
        credit = SEP + SEP.join(map(_ascii, parts[1:]))
        parts = parts[:1]
    elif len(parts) == 2:
        parts.reverse()
    fields = [_ascii(p) or "Patefona" for p in parts] or ["Patefona"]
    budget = min(max_bytes - len(credit), 64 if profile == "compact" else max_bytes)
    if budget < 1:
        raise ValueError("no room beside required attribution")
    if len(fields) == 2:
        left, right = fields
        free = budget - len(SEP)
        first = max(free // 2, free - len(right))
        left = _short(left, first)
        text = left + SEP + _short(right, free - len(left))
    else:
        text = _short(SEP.join(fields), budget)
    return text + credit
