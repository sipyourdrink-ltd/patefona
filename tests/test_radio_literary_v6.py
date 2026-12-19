"""Check the Pandora licence gate and the two isolated schedule edges."""

from datetime import date, timedelta
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from app.rotator import rotator
from test_radio_literary_v5 import AUDIO, REF, ReleaseFixture, source
from tools import stage_radio_literary_batch as stage


class TestPandoraOAL(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.release = ReleaseFixture(Path(temporary.name).resolve(), 'CC0', 6)
        release = self.release
        terms = self.witness('institution', stage.OAL_PANDORA_TERMS, b'Open Audio License 1.0.1 test terms')
        terms_patch = patch.object(stage, 'OAL_PANDORA_TERMS_SHA256', terms['sha256'])
        terms_patch.start()
        self.addCleanup(terms_patch.stop)
        declaration = self.witness('primary', stage.OAL_PANDORA,
                                   b'Recordings subject to an EFF license: http://pan.zipcon.net/EFF/oal.html')
        issuer = self.witness('primary', 'https://lists.xiph.org/pipermail/vorbis/2003-April/022937.html',
                              b'Al Goldstein releases these recordings under the EFF Open Audio License')
        edition_dir = stage.OAL_PANDORA_AUDIO + 'reviewed-issue/'
        edition = self.witness('catalog', edition_dir + 'index.html', b'<a href="original.ogg">Track 1</a>')
        score = self.witness('primary', 'https://example.org/score', b'Original piano score')
        copy = {'url': edition_dir + 'original.ogg', 'sha1': hashlib.sha1(AUDIO).hexdigest(),
                'sha256': hashlib.sha256(AUDIO).hexdigest(), 'bytes': len(AUDIO)}
        self.credit = f'(O) Reviewed Composer and Reviewed Pianist, Pandora Records. {stage.OAL_1}.'
        release.video.update(licence=stage.OAL_1, licence_url=stage.OAL_PANDORA_TERMS,
                             title_suffix=f'association · {self.credit} {stage.OAL_RENDITIONS}',
                             oal_notice={'original': copy['url'], 'credit': self.credit, 'renditions': stage.OAL_RENDITIONS})
        release.approval.update(licence=stage.OAL_1, licence_url=stage.OAL_PANDORA_TERMS, credit=self.credit,
                                pandora_oal={'declaration': declaration, 'terms': terms, 'issuer': issuer,
                                             'edition': edition, 'score': score, 'copy': copy})
        self.schedule = {'schema': 'patefona.oal-schedule/1', 'candidate_ids': [REF], 'scopes': {
            scope: {'overlaps': 0, 'performances': 1, 'candidate_ids_seen': [REF],
                    'anchor_sha256': 'a' * 64, 'index_sha256': 'b' * 64} for scope in ('eu', 'world')
        }}

    def witness(self, kind, url, payload):
        self.release.reference['sources'].append(source(kind, url))
        return {'url': url, 'sha256': self.release.store_evidence(payload)}

    def build(self, schedule_catalogue=None):
        release = self.release
        release.bind()
        self.schedule['catalog_sha256'] = (release.manifest['catalog_sha256'] if schedule_catalogue is None
                                          else schedule_catalogue)
        release.manifest['oal_schedule_sha256'] = release.store_evidence(json.dumps(self.schedule).encode())
        return stage.build(release.manifest, release.catalogue_path, release.batch_path, release.radio,
                           licence_evidence=release.evidence)

    def test_verified_original_with_world_and_eu_proof(self):
        index = self.build()
        self.assertEqual(set(index['records']), {REF})
        title = stage.compiler.literary.attributed_title(self.release.video, self.release.reference)
        self.assertTrue(title.endswith(f' · credits / attribution · {self.credit} {stage.OAL_RENDITIONS}'))

    def test_missing_original_terms_snapshot(self):
        digest = self.release.approval['pandora_oal']['terms']['sha256']
        (self.release.evidence / digest).unlink()
        with self.assertRaisesRegex(ValueError, 'missing regular licence evidence file'):
            self.build()

    def test_grant_relabel_and_legacy_schema_are_rejected(self):
        terms = self.release.approval['pandora_oal']['terms']
        terms['url'] = 'https://creativecommons.org/licenses/by-sa/4.0/'
        with self.assertRaisesRegex(ValueError, 'unexpected Pandora OAL version'):
            self.build()
        terms['url'] = stage.OAL_PANDORA_TERMS
        self.release.manifest['schema_version'] = 5
        with self.assertRaisesRegex(ValueError, 'mismatched recording rights'):
            self.build()

    def test_publisher_binary_binding_and_actual_original_selection(self):
        copy = self.release.approval['pandora_oal']['copy']
        copy['bytes'] += 1
        with self.assertRaisesRegex(ValueError, 'publisher binary does not match'):
            self.build()
        copy['bytes'] -= 1
        replacement = self.release.radio / 'mastered' / f'{REF}.ogg'
        replacement.parent.mkdir()
        replacement.write_bytes(AUDIO)
        with self.assertRaisesRegex(ValueError, 'expected reviewed original audio'):
            self.build()

    def test_missing_or_wrong_on_air_notice(self):
        self.release.video['oal_notice']['credit'] = 'Credit without the required notice'
        with self.assertRaisesRegex(ValueError, 'missing original author, score, copy or standard/warm OAL terms'):
            self.build()
        self.release.video['oal_notice']['credit'] = self.credit
        self.release.video['title_suffix'] = 'association · Incomplete transmitted attribution'
        with self.assertRaisesRegex(ValueError, 'missing original author, score, copy or standard/warm OAL terms'):
            self.build()

    def test_requires_the_corresponding_catalogue_and_both_scopes(self):
        with self.assertRaisesRegex(ValueError, 'lacks the corresponding EU and World schedule evidence'):
            self.build(schedule_catalogue='f' * 64)
        del self.schedule['scopes']['eu']
        with self.assertRaisesRegex(ValueError, 'lacks the corresponding EU and World schedule evidence'):
            self.build()

    def test_rejects_missing_schedule_coverage_or_overlap(self):
        scope = self.schedule['scopes']['world']
        scope['candidate_ids_seen'] = []
        with self.assertRaisesRegex(ValueError, 'OAL schedule evidence is incomplete for world'):
            self.build()
        scope['candidate_ids_seen'] = [REF]
        scope['overlaps'] = 1
        with self.assertRaisesRegex(ValueError, 'OAL schedule evidence is incomplete for world'):
            self.build()


class TestOALRotator(unittest.TestCase):
    day = date(2026, 12, 19)

    def setUp(self):
        station = {
            'station': 'test-radio', 'tz': 'UTC', 'epoch': self.day.isoformat(), 'rules': {},
            'grid': [{'from': '00:00', 'to': '24:00', 'days': '*', 'program': 'music'}],
            'programs': {'music': {'clock': 'test'}}, 'clocks': {'test': ['music']},
            'xfade': {'music_music': 2},
        }
        videos = {f'ordinary-{i}': {'licence': 'CC0', 'dur': 12} for i in range(3)}
        videos['oal'] = {'licence': stage.OAL_1, 'dur': 12}
        self.inputs = rotator.Inputs(station, {'videos': videos, 'scenes': [], 'playlists': []}, [], {})
        self.state = rotator.fresh_state()
        self.state['program'] = 'music'

    def build_day(self, day, state, head, start, finish, *recordings):
        items = [(ref, {'id': f'scene-{ref}'}, []) for ref in recordings]
        with patch.object(rotator, 'day_bounds', return_value=(start, finish)), \
                patch.object(rotator, 'pick_music', side_effect=items):
            return rotator.build_day(self.inputs, day, state, head, start)

    def assert_edge_isolated(self, earlier, later):
        self.assertEqual(later['t'], earlier['t'] + earlier['d'])
        self.assertNotIn('x', later)
        self.assertNotIn('xf', later)

    def test_oal_suppresses_incoming_and_outgoing_crossfades(self):
        first, second, oal, following = self.build_day(
            self.day, self.state, 'head', 0, 40, 'ordinary-0', 'ordinary-1', 'oal', 'ordinary-2',
        )['items']
        self.assertEqual(second['x'], 2)
        self.assertEqual(second['t'], first['t'] + first['d'] - 2)
        self.assert_edge_isolated(second, oal)
        self.assert_edge_isolated(oal, following)

    def test_oal_tail_stays_isolated_across_checkpoint(self):
        yesterday = self.build_day(self.day, self.state, 'head', 0, 12, 'oal')
        self.assertIs(yesterday['state']['tail']['oal'], True)
        today = self.build_day(self.day + timedelta(days=1), yesterday['state'], yesterday['head'],
                               yesterday['end'], 22, 'ordinary-0')
        self.assertEqual(today['prev_head'], yesterday['head'])
        self.assert_edge_isolated(yesterday['items'][-1], today['items'][0])
