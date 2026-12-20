"""Validate a fixed issuer source witness, without deciding recording admission."""
from datetime import datetime
from hashlib import sha256
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.parse import unquote

KIND = 'mit_freemusic_wayback'
LICENCE = 'CC BY-SA 2.0'
DECLARATION = 'http://creativecommons.org/licenses/by-sa/2.0/'
PUBLIC_URI = 'https://creativecommons.org/licenses/by-sa/2.0/'
REPLAY = 'https://web.archive.org/web/'
ISSUER = 'http://hebb.mit.edu'
POLICY_URL = REPLAY + '20050204084600id_/' + ISSUER + '/FreeMusic/'
POLICY_SHA = 'ae5b138629bb96f43367bc03320e735ef577fc73d082330e052f750373e27ab8'
PAGE_CAPTURES = {
    '/FreeMusic/Purcell/': ('20050204194919', 'cca70440d2819d53124f71d2da491f1814596c3166a8a02987d660531826055d', 2756),
    '/FreeMusic/MIT_Music/Handel/': ('20050206203951', 'b8000964580914617c369fabdbc34a66d6777b84b1ef2800fae91204920482e9', 9304),
}
FIELDS = {
    'witness_kind', 'licence', 'licence_url', 'url', 'revision', 'declaration',
    'snapshot_sha256', 'publisher_policy_sha256', 'issuer_track_href',
}


class ArchiveIndex(HTMLParser):
    def __init__(self, raw):
        super().__init__(convert_charrefs=True)
        self.licences = set()
        self.links = set()
        self.words = []
        self.feed(raw.decode('latin-1'))
        self.close()

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == 'a' and (href := fields.get('href')):
            self.links.add(href)
            if 'license' in (fields.get('rel') or '').lower().split():
                self.licences.add(href)

    def handle_data(self, data):
        self.words.append(data)


def exact_evidence(directory, digest, size):
    path = directory / digest
    if path.is_symlink() or not path.is_file():
        raise ValueError('missing regular MIT archive snapshot')
    raw = path.read_bytes()
    if len(raw) != size or sha256(raw).hexdigest() != digest:
        raise ValueError('MIT archive snapshot size or SHA-256 mismatch')
    return ArchiveIndex(raw)


def validate_source(grant: dict, sources: list[dict], evidence: Path) -> str:
    """Verify the issuer, replay capture and track link, and return the issuer asset URL."""
    if not isinstance(grant, dict) or grant.keys() != FIELDS or grant['witness_kind'] != KIND:
        raise ValueError('expected the typed MIT archive grant witness')
    if (grant['licence'], grant['licence_url'], grant['declaration']) != (LICENCE, PUBLIC_URI, DECLARATION):
        raise ValueError('MIT original grant requires the exact CC BY-SA 2.0 Generic licence')
    url = grant['url']
    match = (re.fullmatch(re.escape(REPLAY) + r'([0-9]{14})id_/' + re.escape(ISSUER) + r'(/[^?#]+/)', url)
             if isinstance(url, str) else None)
    if not match:
        raise ValueError('unrecognised MIT issuer or noncanonical archive capture URL')
    stamp, folder = match.groups()
    try:
        datetime.strptime(stamp, '%Y%m%d%H%M%S')
    except ValueError as error:
        raise ValueError('invalid MIT archive capture timestamp') from error
    expected_stamp, expected_sha, size = PAGE_CAPTURES.get(folder, (None, None, 0))
    if (stamp != expected_stamp or grant['revision'] != stamp or grant['snapshot_sha256'] != expected_sha
            or grant['publisher_policy_sha256'] != POLICY_SHA):
        raise ValueError('unapproved or changed MIT archive capture')
    named = {item.get('url') for item in sources if item.get('kind') in {'primary', 'institution', 'publisher', 'catalog'}}
    if not {url, POLICY_URL} <= named:
        raise ValueError('work evidence does not name both publisher captures')
    if evidence.is_symlink() or not evidence.is_dir():
        raise ValueError('missing regular MIT licence evidence directory')
    archive = exact_evidence(evidence, expected_sha, size)
    policy = exact_evidence(evidence, POLICY_SHA, 15340)
    for page in (archive, policy):
        words = ' '.join(' '.join(page.words).split())
        if (DECLARATION not in page.licences
                or 'distributed under the terms of the "Attribution-ShareAlike" Creative Commons License' not in words):
            raise ValueError('MIT archive is missing its issuer licence declaration')
    leaf = grant['issuer_track_href']
    decoded = unquote(leaf) if isinstance(leaf, str) else ''
    if (not isinstance(leaf, str) or leaf not in archive.links or not decoded.endswith('.mp3')
            or decoded.startswith('.') or any(ch in decoded for ch in '/\\:#?')
            or any(ord(ch) < 32 for ch in decoded)):
        raise ValueError('recording is not an exact audio entry in this issuer directory')
    return ISSUER + folder + leaf
