"""Apply reviewed, exact-recording corrections without altering audio or reviving tracks.

The published manifest records the old and corrected metadata plus primary evidence.
Every present target is validated before any row changes. Missing IDs are permitted
for partial or public catalogues; a known ID with changed identity requires review.
Apply at the catalogue boundary. The importer preimages in the JSON remain evidence,
so rebuilding from the original import follows this same single correction step.
An optional supersedes field binds an earlier correction stamp and retains its history.
"""
from __future__ import annotations

import copy
import json
from datetime import date
from pathlib import Path

MANIFEST = Path(__file__).with_suffix('.json')
METADATA_FIELDS = frozenset({
    'title', 'title_suffix', 'work_title', 'music', 'artist', 'performer', 'writers', 'writers_credit',
    'credit', 'matrix', 'catalog_no', 'max_writer_died', 'traditional',
    'composition_basis', 'licence', 'licence_url', 'licence_basis', 'rights_scope', 'work_year', 'oal_notice', 'cc_sa_notice',
})
STAMP_FIELDS = frozenset({'id', 'reviewed_on', 'reason', 'sources'})


def _validate_predecessor(ref: str, stamp: object) -> None:
    """Validate each stamp in the earlier correction's provenance."""
    seen = set()
    while isinstance(stamp, dict) and id(stamp) not in seen:
        if (stamp.keys() - {'supersedes'} != STAMP_FIELDS or stamp['id'] != ref
                or not isinstance(stamp['reason'], str) or not stamp['reason'].strip()
                or not isinstance(stamp['sources'], list) or not stamp['sources']
                or any(not isinstance(source, dict) or source.keys() != {'url', 'claim'}
                       or not all(isinstance(value, str) and value.strip() for value in source.values())
                       for source in stamp['sources'])):
            break
        try:
            reviewed = date.fromisoformat(stamp['reviewed_on'])
        except (TypeError, ValueError):
            break
        if reviewed.isoformat() != stamp['reviewed_on']:
            break
        if 'supersedes' not in stamp:
            return
        seen.add(id(stamp))
        stamp = stamp['supersedes']
    raise ValueError(f'{ref}: invalid correction predecessor')


def apply(rows: dict, *, manifest: dict | None = None) -> list[str]:
    """Correct rows in place; return IDs with changes. Never enable playback."""
    if not isinstance(rows, dict):
        raise ValueError('A catalog row mapping is required')
    document = manifest if manifest is not None else json.loads(MANIFEST.read_text())
    if document.get('schema_version') != 1 or not isinstance(document.get('corrections'), list):
        raise ValueError('Invalid recording correction manifest')
    if document.get('review_status') != 'approved':
        raise ValueError('Recording corrections require an approved evidence review')
    pending, seen = [], set()
    for item in document['corrections']:
        ref = item.get('id')
        if not isinstance(ref, str) or ref in seen:
            raise ValueError('Invalid or duplicate recording correction ID')
        seen.add(ref)
        if item.get('mode') not in ('metadata', 'rights_review'):
            raise ValueError(f'{ref}: invalid correction mode')
        reviewed_on = document['reviewed_on']
        if 'reviewed_on' in item:
            reviewed_on = item['reviewed_on']
            try:
                if date.fromisoformat(reviewed_on).isoformat() != reviewed_on:
                    raise ValueError('expected the canonical date')
            except (TypeError, ValueError) as exc:
                raise ValueError(f'{ref}: invalid recording correction review date') from exc
        predecessor = item.get('supersedes')
        if 'supersedes' in item:
            _validate_predecessor(ref, predecessor)
        spec = item['catalog']
        variants = spec.get('before_variants', [])
        if (not spec.get('guards') or not spec.get('before')
                or spec['before'].keys() != spec['after'].keys()
                or not isinstance(variants, list)
                or any(not isinstance(variant, dict) or variant.keys() != spec['before'].keys()
                       for variant in variants)
                or set(spec['after']) - METADATA_FIELDS
                or set(spec.get('remove', {})) - {'rescue'}):
            raise ValueError(f'{ref}: invalid correction fields')
        row = rows.get(ref)
        if row is None:
            continue
        if not isinstance(row, dict):
            raise ValueError(f'{ref}: invalid recording row')
        if any(row.get(key) != value for key, value in spec['guards'].items()):
            raise ValueError(f'{ref}: recording identity changed; review required')
        # The public Shellac builder omits these two derived fields; the private
        # builder supplies them. Both projections still require exact audio/page,
        # artist, year and human-readable metadata preimages.
        omitted_derived = {'max_writer_died', 'traditional'}
        # A reviewed import may have a different historical projection from a
        # live catalogue. Match one complete recorded preimage, never a mixture
        # of individually permitted field values; exact recording guards still apply.
        before = any(all((key not in row and key in omitted_derived) or row.get(key) == value
                         for key, value in previous.items())
                     for previous in (spec['before'], *variants))
        after = all(row.get(key) == value for key, value in spec['after'].items())
        if not (before or after):
            raise ValueError(f'{ref}: correction preimage changed; review required')
        for key, previous in spec.get('remove', {}).items():
            if key in row and row[key] != previous:
                raise ValueError(f'{ref}: {key} provenance changed; review required')
        replacement = copy.deepcopy(row)
        replacement.update(spec['after'])
        for key in spec.get('remove', {}):
            replacement.pop(key, None)
        if item['mode'] == 'rights_review':
            replacement['rights_review_reason'] = item['reason']
            replacement['playable'] = False
            replacement['hold'] = True
        stamp = {
            'id': ref, 'reviewed_on': reviewed_on,
            'reason': item['reason'], 'sources': copy.deepcopy(item['sources']),
        }
        if predecessor is not None:
            stamp['supersedes'] = copy.deepcopy(predecessor)
        if row.get('metadata_correction') not in (None, stamp, predecessor):
            raise ValueError(f'{ref}: correction provenance changed; review required')
        replacement['metadata_correction'] = stamp
        if replacement != row:
            pending.append((ref, row, replacement))
    # Retain row object identity: playlist/credit builders can share these dictionaries.
    for ref, row, replacement in pending:
        row.clear()
        row.update(replacement)
    return [ref for ref, _, _ in pending]
