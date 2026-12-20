"""Draft admission checks for the reviewed MIT Handel recording and Vorbis renditions."""
from hashlib import sha256
import math
import re

if __package__:
    from .mit_archive_witness import ISSUER, LICENCE, PUBLIC_URI, validate_source
else:
    from mit_archive_witness import ISSUER, LICENCE, PUBLIC_URI, validate_source

SCHEMA_VERSION = 9
PROFILE_NAME = 'mit-freemusic-handel-2001-vorbis'
APPROVED_REVIEW_SHA256 = 'c80c8810c245558fe5b65fd519c3c2c7f35d2c11b9c19109fb99940e61e1dbe5'
MATERIAL_ROSTER = {
    'c2ca2e1eafa': 5, 'c35eb9efd57': 6, 'c42041992ad': 9, 'ca3497f2596': 7,
    'cbc6a988d12': 4, 'cc148b09fec': 1, 'ce9d05434d9': 2, 'cf167fa3660': 3,
}
HANDEL_FOLDER = '/FreeMusic/MIT_Music/Handel/'
PROGRAMME = 'https://www.mit.edu/~21m401/history/2001-fall/'
PROGRAMME_DATE = '2001-12-01'
TRANSCODER = 'Raul654'
TRANSFORMATION = 'Converted the complete track to Ogg Vorbis by Raul654 (Wikimedia Commons).'
RENDITIONS = 'Patefona offers its individual standard and warm radio renditions under CC BY-SA 2.0.'
NOTICE_FIELDS = {'original', 'credit', 'renditions', 'original_tags', 'historic_licence_comment', 'track'}


def reviewed_case(manifest, evidence_dir, pinned, licence_evidence_path):
    if manifest.get('mit_freemusic_handel_profile') != PROFILE_NAME:
        raise ValueError('unknown MIT Handel recording profile')
    digest = manifest.get('mit_freemusic_handel_review_sha256')
    if not isinstance(digest, str) or digest != APPROVED_REVIEW_SHA256:
        raise ValueError('MIT Handel recording case awaits independent pinned approval')
    case = pinned(licence_evidence_path(evidence_dir, digest), digest)
    if (case.get('schema') != 'patefona.mit-handel-review/1' or case.get('decision') != 'approved'
            or case.get('profile') != PROFILE_NAME or case.get('scope') != 'world'
            or case.get('performance_date') != PROGRAMME_DATE or case.get('programme_url') != PROGRAMME
            or not isinstance(case.get('recordings'), dict) or not case['recordings']
            or not case['recordings'].keys() <= MATERIAL_ROSTER.keys()):
        raise ValueError('MIT Handel exact-performance case is unapproved or invalid')
    witness = case.get('audio_binding_sha256')
    binding = pinned(licence_evidence_path(evidence_dir, witness), witness)
    if binding.get('sample_rate') != 8000 or not case['recordings'].keys() <= binding['records'].keys():
        raise ValueError('MIT Handel binding and admitted recordings differ')
    independent = case.get('independent_stereo_sha256')
    stereo = pinned(licence_evidence_path(evidence_dir, independent), independent)
    if (stereo.get('source_proof_sha256') != witness or stereo.get('channels') != 2
            or stereo.get('sample_rate') != 8000 or not case['recordings'].keys() <= stereo['records'].keys()):
        raise ValueError('MIT Handel independent stereo evidence does not match the bound performance')
    review_digest = case.get('independent_source_review_sha256')
    source_review = pinned(licence_evidence_path(evidence_dir, review_digest), review_digest)
    if (source_review.get('schema') != 'patefona.root-mit-handel-source-review/1'
            or source_review.get('scope') != 'world' or source_review.get('records', {}).keys() != case['recordings'].keys()
            or source_review.get('native_source_sha256') != case.get('native_source_proof_sha256')):
        raise ValueError('MIT Handel independent source review does not match the approved recordings')
    return case, binding, stereo


def require_schedule(manifest, refs, evidence_dir, pinned, licence_evidence_path):
    digest = manifest.get('oal_schedule_sha256')
    programme = pinned(licence_evidence_path(evidence_dir, digest), digest)
    mit = programme.get('mit_by_sa_2')
    if (programme.get('catalog_sha256') != manifest['catalog_sha256'] or not isinstance(mit, dict)
            or mit.get('mode') != 'standalone' or mit.get('candidate_ids') != sorted(refs)
            or not isinstance(mit.get('scopes'), dict) or set(mit['scopes']) != {'eu', 'world'}):
        raise ValueError('MIT Handel has no corresponding standalone EU and World programme evidence')
    for scope, result in mit['scopes'].items():
        programme_scope = programme['scopes'][scope]
        if (result.get('overlaps') != 0 or result.get('candidate_ids_seen') != sorted(refs)
                or type(result.get('performances')) is not int or result['performances'] <= 0
                or result.get('anchor_sha256') != programme_scope.get('anchor_sha256')
                or result.get('index_sha256') != programme_scope.get('index_sha256')):
            raise ValueError(f'MIT Handel standalone programme evidence is incomplete for {scope}')


def _confirmed_copy(row, directory):
    url = row.get('url')
    return (isinstance(url, str) and url.startswith(directory) and row.get('final_url') == url
            and row.get('status') == 200 and re.fullmatch(r'[a-f0-9]{64}', str(row.get('sha256')))
            and re.fullmatch(r'[a-f0-9]{40}', str(row.get('sha1')))
            and type(row.get('bytes')) is int and row['bytes'] > 0)


def _identity(row):
    return {key: row.get(key) for key in ('sha256', 'sha1', 'bytes')}


def check_recording(ref, video, work, approval, evidence_dir, approved, canonical):
    """Bind a sourced recording to both witnessed copies and its public attribution."""
    case, binding, stereo = approved
    row = binding['records'].get(ref, {})
    certified = case['recordings'].get(ref, {})
    movement = MATERIAL_ROSTER.get(ref)
    if (movement is None or movement != row.get('movement') or movement != certified.get('movement')
            or certified.get('approval_sha256') != sha256(canonical(approval)).hexdigest()
            or certified.get('work_sha256') != sha256(canonical(work)).hexdigest()
            or not any(source['url'] == PROGRAMME and source['kind'] in ('primary', 'institution')
                       for source in work['sources'])):
        raise ValueError(f'MIT Handel reviewed recording, programme or work changed: {ref}')
    grant = approval['original_grant']
    issuer_track = validate_source(grant, work['sources'], evidence_dir)
    if (grant['licence'] != LICENCE or video.get('licence') != LICENCE or video.get('licence_url') != PUBLIC_URI
            or not issuer_track.startswith(f'{ISSUER}{HANDEL_FOLDER}Handel%20-%20Messiah%20-%20{movement:02d}%20')
            or certified.get('issuer_track_url') != issuer_track):
        raise ValueError(f'MIT Handel licence or publisher track changed: {ref}')
    official, selected, upload, live = (row[key] for key in ('official', 'selected', 'commons_upload', 'vps_exact'))
    if (not _confirmed_copy(official, f'{PROGRAMME}Recordings/1-{movement:02d}%20')
            or not _confirmed_copy(selected, 'https://upload.wikimedia.org/wikipedia/commons/')
            or _identity(live) != _identity(selected) or selected['sha256'] == official['sha256']
            or selected['sha256'] != approval.get('audio_sha256') or live.get('path') != video.get('src')
            or upload.get('user') != TRANSCODER or 'Converted to ogg by Raul654' not in upload.get('comment', '')
            or not upload.get('timestamp', '').startswith('2005-02-08T')
            or upload.get('sha1') != selected['sha1'] or upload.get('size') != selected['bytes']):
        raise ValueError(f'MIT Handel original performance or initial Vorbis copy changed: {ref}')
    independent = stereo['records'].get(ref, {})
    original_seconds = float(row['format_mit']['format']['duration'])
    selected_seconds = float(row['format_selected']['format']['duration'])
    continuous = independent.get('continuous_samples')
    channels = independent.get('full_channel_correlations')
    if (not all(math.isfinite(d) and d > 0 for d in (original_seconds, selected_seconds))
            or abs(original_seconds - selected_seconds) > 0.1
            or type(continuous) is not int or abs(continuous - round(selected_seconds * 8000)) > 800
            or independent.get('official_sha256') != official['sha256']
            or independent.get('selected_sha256') != selected['sha256']
            or not isinstance(channels, list) or len(channels) != 2
            or not all(type(score) in (int, float) and math.isfinite(score) and 0.95 <= score <= 1 for score in channels)):
        raise ValueError(f'MIT Handel independent whole-performance stereo proof changed: {ref}')
    notice = video.get('cc_sa_notice')
    tags = row['format_selected']['streams'][0]['tags']
    if (not isinstance(notice, dict) or notice.keys() != NOTICE_FIELDS or approval.get('cc_sa_notice') != notice
            or notice['original'] != official['url'] or notice['original_tags'] != tags or notice['track'] != movement
            or notice['historic_licence_comment'] != tags.get('COMMENT')
            or notice['renditions'] != RENDITIONS or not isinstance(notice['credit'], str)
            or TRANSFORMATION not in notice['credit'] or video['artist'] not in notice['credit']):
        raise ValueError(f'MIT Handel requires complete original tags, converter and rendition credits: {ref}')
    return _identity(selected)
