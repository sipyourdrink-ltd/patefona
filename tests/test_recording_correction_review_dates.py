from copy import deepcopy
import importlib.util
from pathlib import Path
import unittest

MODULE = Path(__file__).resolve().parents[1] / 'app/radio/recording_corrections.py'
SPEC = importlib.util.spec_from_file_location('recording_correction_review_dates', MODULE)
corrections = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(corrections)


def source(ref):
    return {'src': f'library/{ref}.ogg', 'artist': 'previous credit'}


def change(ref, **kwargs):
    return {'id': ref, 'mode': 'metadata', 'reason': 'Exact review',
            'sources': [{'url': 'https://example.org/source', 'claim': 'Creator credit'}],
            'catalog': {'guards': {'src': f'library/{ref}.ogg'}, 'before': {'artist': 'previous credit'},
                        'after': {'artist': 'reviewed credit'}}, **kwargs}


def registry(*entries):
    return {'schema_version': 1, 'review_status': 'approved', 'reviewed_on': '2026-12-19', 'corrections': list(entries)}


class CorrectionDates(unittest.TestCase):
    def test_legacy_date_and_exact_predecessor_are_preserved(self):
        a, b = 'c0000000001', 'c0000000002'
        rows = {a: source(a), b: source(b)}
        corrections.apply(rows, manifest=registry(change(a), change(b)))
        unchanged, previous = deepcopy(rows[a]), deepcopy(rows[b]['metadata_correction'])
        successor = registry(change(a), change(b, supersedes=previous, reviewed_on='2026-12-20'))
        self.assertEqual(corrections.apply(rows, manifest=successor), [b])
        self.assertEqual(rows[a], unchanged)
        self.assertEqual(rows[a]['metadata_correction']['reviewed_on'], '2026-12-19')
        self.assertEqual(rows[b]['metadata_correction']['reviewed_on'], '2026-12-20')
        self.assertEqual(rows[b]['metadata_correction']['supersedes'], previous)
        self.assertEqual(corrections.apply(rows, manifest=successor), [])
        original = {b: source(b)}
        self.assertEqual(corrections.apply(original, manifest=successor), [b])
        self.assertEqual(original[b], rows[b])

    def test_malformed_override_refuses_entire_transaction(self):
        a, b = 'c0000000001', 'c0000000002'
        pristine = {a: source(a), b: source(b)}
        for malformed in ('20261220', '2026-02-31', None):
            with self.subTest(date=malformed):
                rows = deepcopy(pristine)
                with self.assertRaisesRegex(ValueError, 'invalid recording correction review date'):
                    corrections.apply(rows, manifest=registry(change(a), change(b, reviewed_on=malformed)))
                self.assertEqual(rows, pristine)


if __name__ == '__main__':
    unittest.main()
