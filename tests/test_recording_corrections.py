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
RIGHTS_HOLDS = {'g6432a5a471', 'g6fff7a9e5a', 'g4053cb1d67',
                'g6b182024f1', 'g20218b09b1', 'gd2558dd166', 'ge5d3a970e6',
                'cb51a0cebe8'}
EU_ONLY_SUITE = {'c3178d1511c', 'caf02472afe', 'c5a76f5d83b', 'c83e999ed82'}
EU_ONLY_RECORDINGS = {'caa14dbe0d1', 'c1da5412699', 'cb72db8bf57', 'c446560b44d'}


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
        if ref not in RIGHTS_HOLDS:
            for key in ('playable', 'hold', 'tombstone'):
                assert row.get(key) == before[ref].get(key)
        if ref not in RIGHTS_HOLDS | EU_ONLY_SUITE | EU_ONLY_RECORDINGS:
            assert row.get('rights_scope') == before[ref].get('rights_scope')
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


def test_recording_chronology_roles_and_original_attribution(reviewed):
    rows = copy.deepcopy(PREIMAGES['catalog'])
    repair.apply(rows, manifest=reviewed)
    assert rows['cdbb85089a2']['artist'] == 'Alisa Weilerstein; Jason Yoder'
    assert rows['cdbb85089a2']['work_year'] == 2009
    assert rows['c314eecfc24']['work_year'] == 1978
    assert rows['cd38e370816']['work_year'] == 1904
    assert rows['cfff2018beb']['artist'] == 'Brian E. Young'
    assert rows['cfff2018beb']['work_year'] == 2005
    assert rows['c9cb35e9914']['work_year'] == 1924
    assert rows['ca29bd4af3f']['work_year'] == 1911
    assert rows['c971129594a']['work_year'] is None
    assert rows['c370fe92c9c']['work_year'] is None
    assert rows['c8dd9dec33c']['work_year'] is None
    assert 'performer not identified' in rows['c8dd9dec33c']['artist']
    assert rows['g604d70042f']['writers'] == 'Erik Satie; Claude Debussy'
    assert rows['g604d70042f']['music'] == 'GYMNOPÉDIE No. 1'
    assert 'conductor' in rows['g604d70042f']['artist']
    assert rows['gc79b05de89']['writers'] == 'Anne Caldwell; Jerome Kern'
    assert rows['g275bd51966']['max_writer_died'] == 1942
    assert rows['g275bd51966']['catalog_no'] == '51463-R'
    assert rows['g275bd51966']['matrix'] == '9804C-1-5'
    for ref in EU_ONLY_SUITE:
        assert rows[ref]['work_year'] == 1952
        assert rows[ref]['rights_scope'] == 'eu'
    for ref in ('c8e921e002c', 'c544af1aa05', 'c359666ce95', 'c43ec6efb84',
                'c1a890da385', 'ca86c6d829a'):
        assert rows[ref]['title_suffix'].endswith('(see credits)')
        for key in ('credit', 'page', 'licence', 'licence_url'):
            assert rows[ref].get(key) == PREIMAGES['catalog'][ref].get(key)
    carnival = rows['c971129594a']
    assert carnival['artist'] == ("Neal and Nancy O'Doan (pianos), Seattle Youth Symphony, "
                                  'Vilem Sokol (conductor), Pandora Records (PAN 116e)')
    assert carnival['licence'] == 'EFF Open Audio License 1.0.1'
    assert carnival['licence_url'] == 'https://web.archive.org/web/20080828055740id_/http://pan.zipcon.net/EFF/oal.html'
    notice = carnival['oal_notice']
    assert notice['original'] == 'https://www.ibiblio.org/pandora/vorbis/2_pianos/pan116e/Saint-Saens_Carnival.ogg'
    assert notice['credit'].startswith('(O) Camille Saint-Saëns — Le Carnaval des animaux, No. 2, Poules et coqs.')
    assert carnival['artist'] in notice['credit']
    assert 'Movement excerpt trimmed and re-encoded as Ogg Vorbis by Intforce (Wikimedia Commons).' in notice['credit']
    assert notice['credit'].endswith(carnival['licence'] + '.')
    assert notice['renditions'] == 'Patefona offers its individual standard and warm radio renditions under this licence.'
    assert carnival['title_suffix'].endswith(notice['credit'] + ' ' + notice['renditions'])
    for key in ('credit', 'page'):
        assert carnival[key] == PREIMAGES['catalog']['c971129594a'][key]
    # A credited publisher/recordist is not replaced with the newly found player.
    for ref in ('cf43e8c4d62', 'c130babe7f4', 'cb00feceec3', 'c8dd9dec33c'):
        assert rows[ref]['title_suffix'] == PREIMAGES['catalog'][ref]['title_suffix']


def test_missing_or_later_coauthors_are_not_silently_cleared(reviewed):
    rows = copy.deepcopy(PREIMAGES['catalog'])
    repair.apply(rows, manifest=reviewed)
    for ref in ('g6b182024f1', 'g20218b09b1', 'gd2558dd166', 'ge5d3a970e6'):
        assert rows[ref]['playable'] is False
        assert rows[ref]['hold'] is True
        assert rows[ref]['rights_scope'] == 'review'
        assert rows[ref]['licence'] == 'Review required'
    assert rows['g6b182024f1']['max_writer_died'] == 1960
    assert rows['g20218b09b1']['max_writer_died'] == 1979
    assert rows['gd2558dd166']['max_writer_died'] is None
    assert rows['ge5d3a970e6']['max_writer_died'] is None
    assert 'Louis Nova' in rows['gd2558dd166']['writers']
    assert 'lyricist not established' in rows['ge5d3a970e6']['credit']


def test_live_computer_realization_tombstone_survives_credit_repair(reviewed):
    rows = copy.deepcopy(PREIMAGES['live_variants'])
    before = copy.deepcopy(rows['ca86c6d829a'])
    repair.apply(rows, manifest=reviewed)
    row = rows['ca86c6d829a']
    assert row['artist'] == 'Kevin MacLeod (computer-generated realization)'
    assert row['work_year'] == 2009
    assert row['tombstone'] is True
    for key in ('tombstone_reason', 'playable', 'hold', 'src'):
        assert row.get(key) == before.get(key)


def test_new_commons_corrections_preserve_contributors_and_tombstones(reviewed):
    rows = copy.deepcopy(PREIMAGES['catalog'])
    repair.apply(rows, manifest=reviewed)
    for ref in ('c821dd707c4', 'c5d2ac4c7c7', 'c0a02988498', 'c1f8dc6e2a8',
                'c474f765872', 'c5f27c3ef15', 'c6232eaab4d', 'ccff227c7f5',
                'cddc28a00a4', 'c58598e8345', 'c78ce6b796f', 'cba7e0399d1',
                'c2131ab42e6', 'c07cd5312b9', 'c6d7c7a3533', 'c2d59582432'):
        before = PREIMAGES['catalog'][ref]
        for key in ('title_suffix', 'licence', 'licence_url', 'page'):
            assert rows[ref][key] == before[key]
        assert before['credit'] in rows[ref]['credit']
    # Replacing an imported source creator with the performer must not erase
    # the creator's separate attribution, even when the old credit was generic.
    source_contributors = {
        'c821dd707c4': ('A1', 'https://www.youtube.com/watch?v=vlxNUJtB2mk'),
        'c97ba76a2c9': ('Michaellugansky', 'Pluke'),
        'c78ce6b796f': ('Fredamas',),
        'cba7e0399d1': ('Fredamas',),
        'cb72db8bf57': ('Carl Flisch', 'Pdproject'),
        'c446560b44d': ('Carl Flisch', 'Pdproject'),
    }
    for ref, contributors in source_contributors.items():
        assert PREIMAGES['catalog'][ref]['credit'] in rows[ref]['credit']
        for contributor in contributors:
            assert contributor in rows[ref]['credit']
            assert contributor not in rows[ref]['artist']
    live = copy.deepcopy(PREIMAGES['live_variants'])
    before = copy.deepcopy(live['c46e703f65a'])
    repair.apply(live, manifest=reviewed)
    for key in ('tombstone', 'tombstone_reason', 'playable', 'hold', 'src'):
        assert live['c46e703f65a'].get(key) == before.get(key)
    assert live['c46e703f65a']['tombstone'] is True


def test_ambiguous_sessions_do_not_become_exact_dates_or_clearance(reviewed):
    rows = copy.deepcopy(PREIMAGES['catalog'])
    repair.apply(rows, manifest=reviewed)
    for ref in ('c48e916f9c6', 'c0b3a3bf387', 'c120cc03e66'):
        assert rows[ref]['work_year'] is None
        # A separately reviewed issuer grant supersedes the old display title,
        # but it does not turn the uncertain session date into an exact year.
        assert '2014' not in rows[ref]['title']
        previous = rows[ref]['metadata_correction']['supersedes']
        assert previous['id'] == ref
        assert 'circa 2014' in previous['reason']
        assert rows[ref]['licence'] == 'CC0'
        assert rows[ref]['licence_url'] == 'https://creativecommons.org/publicdomain/zero/1.0/'
    for ref in ('c42f95cbc9b', 'c9b6d30e170', 'cd394c1bc89', 'c35fa72d379',
                'ca5f388fedb', 'c9bbac23b60', 'c2fc0661a8e'):
        assert rows[ref]['work_year'] is None
    held = rows['cb51a0cebe8']
    assert held['hold'] is True and held['playable'] is False
    assert held['rights_scope'] == 'review' and held['licence'] == 'Review required'
    assert held['work_year'] is None
    for ref in EU_ONLY_RECORDINGS:
        assert rows[ref]['rights_scope'] == 'eu'
        assert rows[ref]['src'] == PREIMAGES['catalog'][ref]['src']


def test_last_commons_target_drift_is_atomic(reviewed):
    rows = copy.deepcopy(PREIMAGES['catalog'])
    rows['cb51a0cebe8']['page'] = 'https://commons.wikimedia.org/wiki/File:Different_recording.ogg'
    before = copy.deepcopy(rows)
    with pytest.raises(ValueError, match='review required'):
        repair.apply(rows, manifest=reviewed)
    assert rows == before


def test_final_new_target_drift_aborts_all_earlier_repairs(reviewed):
    rows = copy.deepcopy(PREIMAGES['catalog'])
    rows['g7d05079174']['writers'] = 'A newly researched independent credit'
    before = copy.deepcopy(rows)
    with pytest.raises(ValueError, match='review required'):
        repair.apply(rows, manifest=reviewed)
    assert rows == before


@pytest.mark.parametrize('ref', ['g20218b09b1', 'gd2558dd166'])
def test_reviewed_import_scope_variant_still_withdraws_the_exact_record(ref, reviewed):
    rows = {ref: copy.deepcopy(PREIMAGES['catalog'][ref])}
    rows[ref]['rights_scope'] = 'world'
    repair.apply(rows, manifest=reviewed)
    assert rows[ref]['rights_scope'] == 'review'
    assert rows[ref]['playable'] is False
    assert rows[ref]['hold'] is True


def test_variant_requires_one_whole_preimage_and_keeps_identity_guards(reviewed):
    for changed in ({'rights_scope': 'us'},
                    {'rights_scope': 'world', 'writers': 'Arthur Sizemore; Frank Magine; Paul Biese'},
                    {'rights_scope': 'world', 'src': 'another-audio.mp3'}):
        rows = copy.deepcopy(PREIMAGES['catalog'])
        rows['g20218b09b1'].update(changed)
        before = copy.deepcopy(rows)
        with pytest.raises(ValueError, match='review required'):
            repair.apply(rows, manifest=reviewed)
        assert rows == before
    item = next(x for x in reviewed['corrections'] if x['id'] == 'g20218b09b1')
    del item['catalog']['before_variants'][0]['writers']
    with pytest.raises(ValueError, match='invalid correction fields'):
        repair.apply(copy.deepcopy(PREIMAGES['catalog']), manifest=reviewed)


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
    for ref in ('g6b182024f1', 'g20218b09b1', 'gd2558dd166', 'ge5d3a970e6'):
        assert catalog['videos'][ref]['playable'] is False
        assert catalog['videos'][ref]['hold'] is True
    assert credits['g604d70042f']['composer'] == 'Erik Satie; Claude Debussy'
    assert credits['g275bd51966']['composer'] == 'Ballard MacDonald; James F. Hanley'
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
    assert credits['c6578d3e4cd']['source_credit'] == row['credit']
    assert credits['c6578d3e4cd']['rights_scope'] == catalog['videos']['c6578d3e4cd']['rights_scope']
    assert credits['unreviewed-audio']['music'] == 'Actual selected recording'
    assert 'source_credit' not in credits['unreviewed-audio']
