"""Regression coverage for explicitly superseding a recording correction."""
import copy
import unittest

from app.radio import recording_corrections


REF = 'c0000000001'
EARLIER_REF = 'c0000000002'


def correction_case():
    earlier_sources = [{'url': 'https://example.org/earlier', 'claim': 'Earlier source evidence'}]
    predecessor = {
        'id': REF, 'reviewed_on': '2026-12-18', 'reason': 'Initial credit review',
        'sources': earlier_sources,
    }
    rows = {
        EARLIER_REF: {'src': 'library/earlier.ogg', 'title': 'Earlier title'},
        REF: {
            'src': 'library/selected.ogg',
            'title': 'Initial title',
            'title_suffix': 'Earlier credit',
            'metadata_correction': copy.deepcopy(predecessor),
        },
    }
    earlier = {
        'id': EARLIER_REF,
        'mode': 'metadata',
        'reason': 'Correct the earlier row',
        'sources': earlier_sources,
        'catalog': {
            'guards': {'src': 'library/earlier.ogg'},
            'before': {'title': 'Earlier title'},
            'after': {'title': 'Corrected earlier title'},
        },
    }
    successor = {
        'id': REF,
        'mode': 'metadata',
        'reason': 'Review the display title and attribution',
        'sources': [{'url': 'https://example.org/later', 'claim': 'Successor source evidence'}],
        'supersedes': predecessor,
        'catalog': {
            'guards': {'src': 'library/selected.ogg'},
            'before': {'title': 'Initial title', 'title_suffix': 'Earlier credit'},
            'after': {'title': 'Reviewed title', 'title_suffix': 'Reviewed credit'},
        },
    }
    manifest = {
        'schema_version': 1, 'review_status': 'approved', 'reviewed_on': '2026-12-19',
        'corrections': [earlier, successor],
    }
    return rows, manifest, successor


class TestRecordingCorrectionPredecessor(unittest.TestCase):
    def test_successor_accepts_raw_and_exact_stamped_rows(self):
        for previous_state in ('absent', 'null', 'exact'):
            with self.subTest(previous_state=previous_state):
                rows, manifest, successor = correction_case()
                row = rows[REF]
                if previous_state == 'absent':
                    del row['metadata_correction']
                elif previous_state == 'null':
                    row['metadata_correction'] = None

                self.assertEqual(recording_corrections.apply(rows, manifest=manifest), [EARLIER_REF, REF])
                self.assertIs(rows[REF], row)
                self.assertEqual(row['title'], 'Reviewed title')
                self.assertEqual(row['title_suffix'], 'Reviewed credit')
                self.assertEqual(row['metadata_correction'], {
                    'id': REF, 'reviewed_on': '2026-12-19', 'reason': successor['reason'],
                    'sources': successor['sources'], 'supersedes': successor['supersedes'],
                })
                self.assertIsNot(row['metadata_correction']['supersedes'], successor['supersedes'])
                before = copy.deepcopy(rows)
                self.assertEqual(recording_corrections.apply(rows, manifest=manifest), [])
                self.assertEqual(rows, before)

    def test_changed_previous_stamp_rejects_all_pending_corrections(self):
        rows, manifest, _ = correction_case()
        rows[REF]['metadata_correction']['sources'][0]['claim'] = 'A different source review'
        before = copy.deepcopy(rows)

        with self.assertRaisesRegex(ValueError, 'correction provenance changed'):
            recording_corrections.apply(rows, manifest=manifest)
        self.assertEqual(rows, before)

    def test_rejects_malformed_predecessor_even_in_a_partial_catalogue(self):
        malformed = (
            {'id': EARLIER_REF},
            {'reviewed_on': '2026-02-30'},
            {'sources': [{'url': 'https://example.org/earlier'}]},
            {'supersedes': None},
        )
        for overrides in malformed:
            with self.subTest(overrides=overrides):
                rows, manifest, successor = correction_case()
                del rows[REF]
                successor['supersedes'].update(overrides)
                before = copy.deepcopy(rows)

                with self.assertRaisesRegex(ValueError, 'invalid correction predecessor'):
                    recording_corrections.apply(rows, manifest=manifest)
                self.assertEqual(rows, before)

    def test_successor_preserves_the_full_predecessor_chain(self):
        rows, manifest, successor = correction_case()
        recording_corrections.apply(rows, manifest=manifest)
        previous = copy.deepcopy(rows[REF]['metadata_correction'])
        successor['supersedes'] = previous
        successor['reason'] = 'Subsequent independent credit review'
        successor['catalog']['before'] = successor['catalog']['after']
        successor['catalog']['after'] = {'title': 'Further reviewed title', 'title_suffix': 'Reviewed credit'}

        self.assertEqual(recording_corrections.apply(rows, manifest=manifest), [REF])
        self.assertEqual(rows[REF]['metadata_correction']['supersedes'], previous)
        self.assertEqual(recording_corrections.apply(rows, manifest=manifest), [])
