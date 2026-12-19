"""Exact-recording repair, rebuild and withdrawal regressions."""
import copy
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[1]


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


repair = load(ROOT / 'app/radio/recording_corrections.py')
PREIMAGES = json.loads((ROOT / 'tests/fixtures/recording-corrections.json').read_text())


@pytest.fixture
def reviewed():
    # An explicit test review does not alter the real release manifest.
    document = json.loads(repair.MANIFEST.read_text())
    document['review_status'] = 'approved'
    return document


def test_source_corrections_preserve_audio_and_never_readmit(reviewed):
    rows = copy.deepcopy(PREIMAGES['catalog'])
    rows['ge95cfba15e'].update(playable=False, hold=True, tombstone=True)
    before = copy.deepcopy(rows)
    original_objects = {key: id(row) for key, row in rows.items()}
    assert set(repair.apply(rows, manifest=reviewed)) == set(rows)
    assert {key: id(row) for key, row in rows.items()} == original_objects
    for ref, row in rows.items():
        for key in ('src', 'dur', 'cue_in', 'fade_start', 'lufs', 'tp', 'ch', 'air_until', 'program'):
            assert row.get(key) == before[ref].get(key)
        if ref not in ('g6432a5a471', 'g6fff7a9e5a', 'g4053cb1d67'):
            for key in ('playable', 'hold', 'tombstone', 'rights_scope'):
                assert row.get(key) == before[ref].get(key)
    assert rows['g6432a5a471']['writers'] == 'Adrian Schubert'
    assert rows['g6432a5a471']['playable'] is False
    assert rows['g6fff7a9e5a']['hold'] is True
    assert rows['ge95cfba15e']['music'] == 'Three Waltzes from Op. 39'
    assert rows['ge95cfba15e']['rights_scope'] == 'eu'
    assert rows['g0304f24e02']['traditional'] is True
    assert rows['g0304f24e02']['credit'] == before['g0304f24e02']['credit']
    assert rows['g8097ea2e7f']['artist'] == 'Anna Case'
    assert rows['gbbb273e5f2']['writers'] == 'Frederick Ellsworth Bigelow'
    assert rows['g7f32a6255a']['music'] == 'My Old Kentucky Home'
    assert rows['g7f32a6255a']['matrix'] == 'WC-7153-B'  # still unresolved, not guessed
    assert rows['g4053cb1d67']['artist'] == 'ALEC TEMPLETON'
    assert rows['g4053cb1d67']['hold'] is True
    assert rows['c6578d3e4cd']['artist'] == 'Rosa Ponselle (soprano), with orchestra'
    assert rows['c6578d3e4cd']['work_year'] == 1919
    assert rows['c86e69fca59']['work_year'] is None  # broad 1900–1950 range
    assert rows['c72aa66154c']['work_year'] is None  # upload date is not a recording date
    assert repair.apply(rows, manifest=reviewed) == []


@pytest.mark.parametrize('field,value', [
    ('src', 'another-take.mp3'), ('page', 'https://archive.org/details/other'),
    ('work_year', 1928), ('title', 'newer reviewed title'),
    ('matrix', 'another-matrix'), ('metadata_correction', {'id': 'different-review'}),
])
def test_last_target_drift_aborts_every_change(reviewed, field, value):
    rows = copy.deepcopy(PREIMAGES['catalog'])
    rows['g8097ea2e7f'][field] = value
    before = copy.deepcopy(rows)
    with pytest.raises(ValueError, match='review required'):
        repair.apply(rows, manifest=reviewed)
    assert rows == before


def test_unreviewed_manifest_cannot_run(reviewed):
    reviewed['review_status'] = 'pending_independent_review'
    rows = copy.deepcopy(PREIMAGES['catalog'])
    before = copy.deepcopy(rows)
    with pytest.raises(ValueError, match='approved evidence review'):
        repair.apply(rows, manifest=reviewed)
    assert rows == before


def test_unknown_rescue_provenance_is_not_erased(reviewed):
    rows = copy.deepcopy(PREIMAGES['catalog'])
    rows['g6432a5a471']['rescue']['list'] = 'a-later-independent-review'
    before = copy.deepcopy(rows)
    with pytest.raises(ValueError, match='provenance changed'):
        repair.apply(rows, manifest=reviewed)
    assert rows == before


def test_partial_catalogue_skips_absent_ids_and_preserves_unrelated_rows(reviewed):
    rows = {'unrelated': {'playable': False, 'hold': True}}
    before = copy.deepcopy(rows)
    assert repair.apply(rows, manifest=reviewed) == []
    assert rows == before


def test_real_catalogue_build_and_credits_keep_corrections(tmp_path, monkeypatch, reviewed):
    # Copy the production modules so the normal dynamic import uses a reviewed
    # test manifest without editing the checked-in release state.
    radio = tmp_path / 'app/radio'
    radio.mkdir(parents=True)
    for name in ('sources.py', 'recording_corrections.py'):
        (radio / name).write_bytes((ROOT / 'app/radio' / name).read_bytes())
    (radio / 'recording_corrections.json').write_text(json.dumps(reviewed))
    sources = load(radio / 'sources.py')
    importer = tmp_path / 'shellac78.json'
    importer.write_text(json.dumps({'rows': PREIMAGES['importer_rows']}))
    site = tmp_path / 'site-catalog.json'
    site.write_text(json.dumps({'videos': {}, 'scenes': [], 'playlists': []}))
    monkeypatch.setattr(sources, 'SHELLAC78', importer)
    monkeypatch.setattr(sources, 'SITE_CATALOG', site)
    monkeypatch.setattr(sources, 'accepted', lambda: {})
    monkeypatch.setattr(sources, 'accepted_associations', lambda: [])
    monkeypatch.setattr(sources, 'timing', lambda row: {'dur': row['dur']})
    monkeypatch.setattr(sources, 'radio_station', lambda playlists, audio: {})
    stage = tmp_path / 'stage'
    sources.cmd_catalog(SimpleNamespace(stage=stage))
    catalog = json.loads((stage / 'catalog.json').read_text())
    credits = {row['id']: row for row in json.loads((stage / 'radio-credits.json').read_text())['credits']}
    assert catalog['videos']['g6432a5a471']['playable'] is False
    assert catalog['videos']['g8097ea2e7f']['artist'] == 'Anna Case'
    assert credits['g6432a5a471']['composer'] == 'Adrian Schubert'
    assert credits['ge95cfba15e']['music'] == 'Three Waltzes from Op. 39'
    assert credits['g8097ea2e7f']['artist'] == 'Anna Case'
    previous = (stage / 'catalog.json').read_bytes()
    sources.cmd_catalog(SimpleNamespace(stage=stage))
    assert (stage / 'catalog.json').read_bytes() == previous


def test_radio_credits_describe_audio_without_rewriting_the_public_video_scene(tmp_path, monkeypatch, reviewed):
    radio = tmp_path / 'app/radio'
    radio.mkdir(parents=True)
    for name in ('sources.py', 'recording_corrections.py'):
        (radio / name).write_bytes((ROOT / 'app/radio' / name).read_bytes())
    (radio / 'recording_corrections.json').write_text(json.dumps(reviewed))
    sources = load(radio / 'sources.py')
    row = PREIMAGES['catalog']['c6578d3e4cd']
    scene = {'id': 23, 'vid': 'original-youtube-id', 'book': 'Madame Butterfly',
             'author': 'John Luther Long', 'music': 'Un bel dì — Maria Callas (1954)',
             'scene': 'Original editorial prose about the book scene'}
    second = {'id': 24, 'vid': 'another-video', 'book': 'Another book',
              'music': 'A different performance selected for the video shelf'}
    site = tmp_path / 'site-catalog.json'
    site.write_text(json.dumps({'videos': {}, 'scenes': [scene, second], 'playlists': []}))
    original_site = site.read_bytes()
    fetched = tmp_path / 'fetched.json'
    fetched.write_text(json.dumps({
        'c6578d3e4cd': {'path': row['src'], 'dur': row['dur']},
        'unreviewed-audio': {'path': 'library/another.ogg', 'dur': 120},
    }))
    accepted = {'23': {'id': 'c6578d3e4cd', 'file': row['title'], 'artist': row['artist'],
                       'age_year': row['work_year'], 'page': row['page'], 'match': row['match'],
                       'licence': row['licence'], 'licence_url': row['licence_url'], 'credit': row['credit']},
                '24': {'id': 'unreviewed-audio', 'file': 'Actual selected recording.ogg',
                       'artist': 'Source performer', 'age_year': None, 'page': 'https://example.org/audio',
                       'match': 'commons-search', 'licence': 'CC0', 'licence_url': None, 'credit': 'Source'}}
    monkeypatch.setattr(sources, 'SITE_CATALOG', site)
    monkeypatch.setattr(sources, 'FETCHED', fetched)
    monkeypatch.setattr(sources, 'accepted', lambda: accepted)
    monkeypatch.setattr(sources, 'accepted_associations', lambda: [])
    monkeypatch.setattr(sources, 'shellac78_audio', lambda: {})
    monkeypatch.setattr(sources, '_same_revision', lambda candidate, fetch: True)
    monkeypatch.setattr(sources, 'commons_rights_scope', lambda *args: 'world')
    monkeypatch.setattr(sources, 'timing', lambda fetched: {'dur': fetched['dur']})
    monkeypatch.setattr(sources, 'radio_station', lambda playlists, audio: {})
    stage = tmp_path / 'stage'
    sources.cmd_catalog(SimpleNamespace(stage=stage))
    catalog = json.loads((stage / 'catalog.json').read_text())
    credits = {row['id']: row for row in json.loads((stage / 'radio-credits.json').read_text())['credits']}
    assert site.read_bytes() == original_site
    assert catalog['scenes'][0] == {**scene, 'vid': 'c6578d3e4cd'}
    assert credits['c6578d3e4cd']['music'] == 'Giacomo Puccini — Madama Butterfly: Un bel dì vedremo'
    assert credits['c6578d3e4cd']['artist'] == 'Rosa Ponselle (soprano), with orchestra'
    assert credits['c6578d3e4cd']['work_year'] == 1919
    assert credits['c6578d3e4cd']['file'] == row['title']
    assert credits['unreviewed-audio']['music'] == 'Actual selected recording'
