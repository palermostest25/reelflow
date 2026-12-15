"""Multicam tab: chunked uploads, validation, AI notes, engine command, progress and a real edit."""
import json
from pathlib import Path
import shutil
import subprocess
import time
import wave
import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient
from app import multicam, ai, media, config as c
from app.db import connect
from app.main import app
from conftest import set_settings

needs_ffmpeg = pytest.mark.skipif(not shutil.which('ffmpeg'), reason='ffmpeg required')

def login(client):
    assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
    return {'x-csrf-token': client.get('/api/state').json()['csrf']}

def test_tab_is_off_until_enabled_and_uploads_arrive_in_resumable_chunks():
    with TestClient(app) as client:
        h = login(client)
        set_settings(multicam_enabled=False)
        assert client.post('/api/multicam/jobs', headers=h, json={'name': 'Night'}).status_code == 409
        set_settings(multicam_enabled=True)
        job = client.post('/api/multicam/jobs', headers=h, json={'name': 'Night'}).json()['id']
        up = lambda name, offset, data, final=False: client.post(f'/api/multicam/jobs/{job}/upload?name={name}&offset={offset}&final={str(final).lower()}',
                                                                 headers={**h, 'content-type': 'application/octet-stream'}, content=data)
        assert up('mix.wav', 0, b'abc').json() == {'received': 3, 'complete': False, 'name': 'mix.wav'}
        # A retried chunk with a stale offset is told where to carry on.
        assert up('mix.wav', 0, b'abc').json()['resend_from'] == 3
        assert up('mix.wav', 3, b'def', True).json()['complete'] is True
        assert (multicam.job_dir(job)/'inputs'/'mix.wav').read_bytes() == b'abcdef'
        assert [(x['name'], x['size'], x['kind']) for x in client.get(f'/api/multicam/jobs/{job}/inputs').json()['inputs']] == [
            ('mix.wav', 6, 'audio')]
        assert up('cam1.mp4', 0, b'1234', True).json()['complete'] is True
        deleted = client.delete(f'/api/multicam/jobs/{job}/inputs/cam1.mp4', headers=h)
        assert deleted.status_code == 200 and [x['name'] for x in deleted.json()['files']] == ['mix.wav']
        assert client.delete(f'/api/multicam/jobs/{job}/inputs/missing.mp4', headers=h).status_code == 404
        assert up('evil.exe', 0, b'x').status_code == 422
        assert up('../../escape.wav', 0, b'x', True).json()['name'] == 'escape.wav'
        bad = client.post(f'/api/multicam/jobs/{job}/start', headers=h, json={'audio': {'upload': 'mix.wav'}, 'cameras': []})
        assert bad.status_code == 422 and 'camera' in bad.json()['detail']
        assert client.post('/api/multicam/jobs/0000000000000000/start', headers=h, json={}).status_code == 404
        listing = client.get('/api/multicam').json()
        assert listing['jobs'][0]['status'] == 'draft' and listing['chunk'] == multicam.CHUNK

def test_files_from_the_footage_multicam_folder_can_be_used_and_are_not_imported_as_clips():
    folder = c.FOOTAGE/'multicam'/'Mojo'
    folder.mkdir(parents=True)
    (folder/'mix.wav').write_bytes(b'x')
    (folder/'wide.mp4').write_bytes(b'x')
    (folder/'notes.txt').write_bytes(b'x')
    assert [s['path'] for s in multicam.sources()] == ['Mojo/mix.wav', 'Mojo/wide.mp4']
    job = multicam.create('From the folder')
    assert multicam.resolve(job, {'source': 'Mojo/wide.mp4'}).name == 'wide.mp4'
    with pytest.raises(ValueError):
        multicam.resolve(job, {'source': '../../etc/passwd'})
    media.scan(time.time()); media.scan(time.time()+60)
    with connect() as db:
        assert db.execute('SELECT COUNT(*) FROM clips').fetchone()[0] == 0

def test_ai_notes_become_engine_settings_within_limits(monkeypatch):
    raw = {'summary': 'Set the drop.', 'main_camera': 'B', 'main_share': 1.4, 'pace': 0.1,
           'force_cameras': [{'start': 10, 'end': 20, 'camera': 'B'}, {'start': 15, 'end': 30, 'camera': 'A'}, {'start': 1, 'end': 2, 'camera': 'Z'}],
           'no_clips': [[0, 300], [5, 5.2]], 'drops': [[2530, 2600]], 'breakdowns': [['x', 3]]}
    guide = multicam.check_guidance(raw, {'A', 'B'}, 3600)
    assert guide['main_camera'] == 'B' and guide['main_share'] == 0.9 and guide['pace'] == 0.4
    assert guide['force_cameras'] == [{'start': 10.0, 'end': 20.0, 'camera_id': 'B'}]  # The overlapping range is dropped.
    assert guide['no_clips'] == [[0.0, 300.0]] and guide['drops'] == [[2530.0, 2600.0]] and guide['breakdowns'] == []
    # Through the caption provider, with the operator's notes as data.
    monkeypatch.setattr(c, 'AI_KEY', 'test-only-key')
    set_settings(ai_model='test/model')
    monkeypatch.setattr(ai, 'model_catalog', lambda: [])
    seen = []
    def provider(request):
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={'choices': [{'finish_reason': 'stop', 'message': {'content': json.dumps(raw)}}]})
    original = httpx.Client
    monkeypatch.setattr(ai.httpx, 'Client', lambda **kw: original(transport=httpx.MockTransport(provider), **kw))
    options = {'notes': 'Big drop at 42:10', 'main': 0, 'pace': 'balanced'}
    out = multicam.guidance(options, [{'id': 'A', 'label': 'Wide'}, {'id': 'B', 'label': 'Booth'}], 3600)
    assert out['drops'] == [[2530.0, 2600.0]] and 'Big drop at 42:10' in seen[0]['messages'][1]['content'][0]['text']
    assert multicam.guidance({**options, 'notes': ''}, [], 10) == {}

def test_engine_command_carries_the_choices(tmp_path):
    job = multicam.create('Late set!')
    options = {'main': 1, 'pace': 'energetic', 'seed': 7, 'quality': '1080', 'looks': 'auto', 'clips': 12, 'full': False,
               '_audio': tmp_path/'mix.wav'}
    cameras = [{'id': 'A', 'label': 'Wide', 'paths': ['/x/a.mp4', '/x/a2.mp4']}, {'id': 'B', 'label': 'Booth', 'paths': ['/x/b.mp4']}]
    guide = {'pace': 2.0, 'drops': [[60, 90]], 'no_clips': [[0, 30]], 'force_cameras': [{'start': 5, 'end': 9, 'camera_id': 'A'}]}
    args = multicam.command(job, options, cameras, guide, tmp_path, multicam.output_name('Late set!'))
    joined = ' '.join(args)
    assert '--main-camera B' in joined and '--cut-scale 0.360' in joined and '--clips-only' in joined
    assert '--drop 60,90' in joined and '--clip-exclude 0,30' in joined and '--clip-count 12' in joined
    assert '--clip-filters auto' in joined and '--engine 2' in joined and '--output-name Late set' in joined
    project = json.loads((tmp_path/'project.json').read_text())
    assert [cam['id'] for cam in project['cameras']] == ['A', 'B'] and project['shot_overrides'][0]['camera_id'] == 'A'
    assert [c['path'] for c in project['cameras'][0]['clips']] == ['/x/a.mp4', '/x/a2.mp4']

def test_manual_spoken_ranges_reach_full_and_short_outputs(tmp_path):
    job = multicam.create('Shared set')
    inputs = multicam.job_dir(job)/'inputs'
    (inputs/'mix.wav').write_bytes(b'mix')
    (inputs/'wide.mp4').write_bytes(b'camera')
    options = multicam.validate(job, {'audio':{'upload':'mix.wav'},'cameras':[{'upload':'wide.mp4'}],
        'remove_ranges':'12:30-13:15\n1:02:00-1:03:10','trim_talk':True})
    assert options['remove_ranges'] == [(750,795),(3720,3790)]
    options['_audio'] = inputs/'mix.wav'
    args = multicam.command(job,options,[{'id':'A','label':'Wide','paths':[str(inputs/'wide.mp4')]}],{},tmp_path,'Shared set')
    assert '--auto-trim-talk' in args
    assert args.count('--full-exclude') == args.count('--clip-exclude') == 2
    with pytest.raises(ValueError,match='spoken range'):
        multicam.validate(job,{'audio':{'upload':'mix.wav'},'cameras':[{'upload':'wide.mp4'}],
            'remove_ranges':'wrong time'})

def test_progress_follows_the_engine_output():
    job = multicam.create('P')
    p = multicam.Progress(job)
    p.feed('Preparing audio bounce for correlation …')
    assert p.stage.startswith('Syncing')
    p.feed('Deliverable 1/3 weight=60.000 done=0.000 total=90.000: full edit')
    p.feed('Rendering 10/20: 00:00:10 a.mp4 (1.0s)')
    assert abs(p.value - (0.2 + 0.8*30/90)) < 1e-6 and p.stage == 'Rendering the full edit'
    p.feed('Deliverable 2/3 weight=15.000 done=60.000 total=90.000: Drop clip 1 (00:01:00)')
    assert p.stage == 'Rendering Drop clip 1 (00:01:00)' and p.value > 0.7

def test_interrupted_edits_are_marked_and_can_be_retried():
    job = multicam.create('Interrupted')
    with connect(True) as db:
        db.execute("UPDATE multicam_jobs SET status='running' WHERE id=?", (job,))
    multicam.recover()
    assert multicam.get(job)['status'] == 'interrupted'
    with pytest.raises(ValueError, match='Start this edit from the form'):
        multicam.control(job, 'retry')
    multicam.control(job, 'delete')
    with pytest.raises(LookupError):
        multicam.get(job)

def music(path, seconds, seed=7):
    sr = 22050
    rng = np.random.default_rng(seed)
    roots, melody = rng.integers(0, 12, 8), rng.integers(0, 12, 64)
    t = np.arange(int(seconds*sr))/sr
    beat = 60/124
    chord = roots[((t//(4*beat)) % 8).astype(int)]
    out = sum(np.sin(2*np.pi*220*2**((chord+iv)/12)*t)*.2 for iv in (0, 4, 7))
    out += .25*np.sin(2*np.pi*440*2**(melody[((t//(beat/2)) % 64).astype(int)]/12)*t)*np.exp(-(t % (beat/2))*8)
    out += .5*np.sin(2*np.pi*55*t)*np.exp(-(t % beat)*20)
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes((out/np.abs(out).max()*26000).astype(np.int16).tobytes())

@needs_ffmpeg
def test_a_real_multicam_edit_lands_in_the_library(tmp_path):
    set_settings(multicam_enabled=True)
    job = multicam.create('Test night')
    inputs = multicam.job_dir(job)/'inputs'
    music(inputs/'mix.wav', 50)
    for name, src, delay in (('wide.mp4', 'testsrc2=s=320x180:r=30:d=52', 0), ('booth.mp4', 'smptebars=s=180x320:r=30:d=50', 1500)):
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', src, '-i', str(inputs/'mix.wav'), '-map', '0:v', '-map', '1:a',
                        '-af', f'adelay={delay}|{delay}', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
                        str(inputs/name)], check=True)
    multicam.kick = lambda: None
    multicam.start(job, {'audio': {'upload': 'mix.wav'}, 'cameras': [{'upload': 'wide.mp4', 'label': 'Wide'}, {'upload': 'booth.mp4', 'label': 'Booth'}],
                         'main': 0, 'clips': 6, 'full': True, 'youtube': True, 'queue': True, 'mode': 'mix', 'pace': 'balanced',
                         'looks': 'auto', 'quality': '1080', 'notes': 'Recorded at Mojo.', 'remove_ranges': '8-12'})
    multicam.run(job)
    row = multicam.public(multicam.get(job))
    assert row['status'] == 'done', row['message']+'\n'.join(row['log'])
    result = row['result']
    assert result['bpm'] and abs(result['bpm']-124) < 2 and result['full'] == 'Test night.mp4' and result['youtube']
    assert 'YouTube review' in row['message']
    assert result['clips'] and result['queued']
    with connect() as db:
        clips = [dict(r) for r in db.execute('SELECT * FROM clips')]
        batch = db.execute("SELECT * FROM intake_batches WHERE name='Test night · multicam'").fetchone()
        draft = db.execute('SELECT * FROM youtube_jobs WHERE id=?',(result['youtube_job_id'],)).fetchone()
    assert draft['status']=='draft' and draft['scheduled_at'] is None and draft['kind']=='set'
    assert len(clips) == len(result['clips']) and batch['mode'] == 'mix'
    assert all(cl['status'] == 'processing' and cl['batch'] == batch['id'] and 'Recorded at Mojo.' in cl['notes'] for cl in clips)
    # The normal pipeline prepares them like any upload.
    media.scan(time.time())
    with connect() as db:
        assert {r[0] for r in db.execute('SELECT status FROM clips')} <= {'captioning', 'ready'}
    duration, width, height = media.video_info(draft['source_path'])
    assert (width, height) == (1920, 1080) and abs(duration-46) < 1
    assert abs(draft['duration']-duration) < .01
    # Camera files stay for a month, so the edit can be changed and rendered again.
    assert any((multicam.job_dir(job)/'inputs').iterdir()) and row['sources']
    assert result['sources_until'] > time.time() + 29*86400
    # The wide (landscape) main camera makes landscape clips: no bars and no blurred fill.
    assert result['shape'] == '16:9'
    with connect() as db:
        assert {(r['width'], r['height']) for r in db.execute('SELECT width,height FROM clips')} == {(1920, 1080)}
    assert multicam.preview_path(job).name == 'preview.mp4' and result['preview']['kind'] == 'video'
    assert {s['name'] for s in result['sync']} == {'wide.mp4', 'booth.mp4'} and not result['missed']

    # Change one setting (vertical clips) and mark a favourite moment: the clips are redone in place,
    # the full edit is left alone, nothing is added twice, and captions and queue places survive.
    with connect(True) as db:
        db.execute("UPDATE clips SET caption='Kept caption', status='ready'")
    with connect() as db:
        before = {r['id'] for r in db.execute('SELECT id FROM clips')}
    youtube_file = draft['source_path']
    multicam.redo(job, {'shape': '9:16', 'favourites': [20.0]})
    multicam.run(job)
    row = multicam.public(multicam.get(job))
    assert row['status'] == 'done', row['message']+'\n'.join(row['log'])
    again = row['result']
    assert again['rendered'] == {'full': False, 'clips': True}
    assert again['youtube_job_id'] == result['youtube_job_id'] and Path(youtube_file).is_file()
    assert any(cl['favourite'] and cl['start'] <= 20 <= cl['end'] for cl in again['clips'])
    with connect() as db:
        rows = [dict(r) for r in db.execute('SELECT * FROM clips')]
        sets = db.execute("SELECT COUNT(*) FROM youtube_jobs WHERE kind='set'").fetchone()[0]
    live = [r for r in rows if not r['disabled']]
    assert sets == 1
    assert len(live) == len(again['clips'])
    replaced = [r for r in live if r['id'] in before]
    assert replaced and all(r['caption'] == 'Kept caption' and r['media_version'] == media.REBUILD_REQUESTED for r in replaced)
    media.scan(time.time())
    media.scan(time.time())
    with connect() as db:
        shapes = {(r['width'], r['height']) for r in db.execute('SELECT width,height FROM clips WHERE disabled=0')}
        statuses = {r[0] for r in db.execute('SELECT status FROM clips WHERE disabled=0')}
    assert shapes == {(1080, 1920)} and statuses <= {'captioning', 'ready'}

    # The same settings again: nothing to render.
    multicam.redo(job, {})
    multicam.run(job)
    assert 'Nothing needed redoing' in multicam.get(job)['message']

    # A change that affects the full edit replaces the YouTube draft's file instead of adding a second draft.
    multicam.redo(job, {'pace': 'energetic'})
    multicam.run(job)
    final = multicam.public(multicam.get(job))
    assert final['status'] == 'done', final['message']
    assert final['result']['rendered']['full'] and final['result']['youtube_job_id'] == result['youtube_job_id']
    with connect() as db:
        assert db.execute("SELECT COUNT(*) FROM youtube_jobs WHERE kind='set'").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM clips WHERE disabled=0").fetchone()[0] == len(final['result']['clips'])


@needs_ffmpeg
def test_a_mix_in_parts_with_a_moving_camera_and_a_stray_clip_makes_one_edit(tmp_path):
    """The recorder was stopped for 6 s between parts; the wide camera rolled straight through; the booth
    phone was stopped and moved (two clips); someone filmed a few seconds during the break (cannot sync)."""
    set_settings(multicam_enabled=True)
    job = multicam.create('Parts night')
    inputs = multicam.job_dir(job)/'inputs'
    night = tmp_path/'night.wav'
    music(night, 72)
    with wave.open(str(night)) as w:
        rate, x = w.getframerate(), np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32)
    x += np.random.default_rng(5).normal(size=len(x)) * 1500  # the room: no real set repeats exactly
    with wave.open(str(night), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes(np.clip(x, -32000, 32000).astype(np.int16).tobytes())
    def audio(name, a, b):
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', str(a), '-t', str(b-a), '-i', str(night), str(inputs/name)], check=True)
    def camera(name, src, a, b):
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', f'{src}:r=30:d={b-a}', '-ss', str(a), '-t', str(b-a),
                        '-i', str(night), '-map', '0:v', '-map', '1:a', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast',
                        '-c:a', 'aac', str(inputs/name)], check=True)
    audio('Set-Part1.wav', 0, 32)
    audio('Set-Part2.wav', 38, 72)
    camera('wide.mp4', 'testsrc2=s=320x180', 1, 71)
    camera('booth1.mp4', 'smptebars=s=180x320', 2, 30)
    camera('booth2.mp4', 'smptebars=s=180x320', 40, 70)
    camera('chat.mp4', 'testsrc=s=320x180', 33, 37)
    multicam.kick = lambda: None
    multicam.start(job, {'audio': [{'upload': 'Set-Part1.wav'}, {'upload': 'Set-Part2.wav'}],
                         'cameras': [{'label': 'Wide', 'clips': [{'upload': 'wide.mp4'}]},
                                     {'label': 'Booth', 'clips': [{'upload': 'booth1.mp4'}, {'upload': 'booth2.mp4'}]},
                                     {'label': 'Phone', 'clips': [{'upload': 'chat.mp4'}]}],
                         'main': 0, 'clips': 0, 'full': True, 'youtube': False, 'queue': False, 'mode': 'mix',
                         'pace': 'balanced', 'looks': 'off', 'quality': '1080', 'notes': '', 'trim_talk': False})
    multicam.run(job)
    row = multicam.public(multicam.get(job))
    assert row['status'] == 'done', row['message']+'\n'+'\n'.join(row['log'])
    result = row['result']
    assert result['parts'] == 2 and len(result['breaks']) == 1 and abs(result['breaks'][0] - 6) < 0.1, result
    assert len(result['skipped']) == 1 and result['skipped'][0].startswith('chat.mp4'), result['skipped']
    assert 'Joined 2 audio parts, cutting 1 recorder break' in row['message'] and 'left out' in row['message']
    full = multicam.full_path(job)
    duration = media.video_info(full)[0]
    assert abs(duration - 66) < 1.0, duration  # 32 s + 34 s of music; the 6 s break is gone
    assert not (multicam.job_dir(job)/'mix.wav').exists()


def fake_probe(monkeypatch, table):
    """Stand in for ffprobe: metadata by original file name (the stored name carries an 8-character prefix)."""
    def inspect(path, kind):
        original = Path(path).name.split('-', 1)[1]
        return dict(table.get(original, {'duration': 60, 'sound': True}))
    monkeypatch.setattr(multicam, 'inspect', inspect)


def test_four_phones_can_fill_one_shared_room_at_once(monkeypatch):
    night = 1795000000.0
    fake_probe(monkeypatch, {
        'IMG_0001.mov': {'duration': 600, 'sound': True, 'start': night, 'width': 1080, 'height': 1920, 'model': 'iPhone 15'},
        'IMG_0002.mov': {'duration': 600, 'sound': True, 'start': night+900, 'width': 1080, 'height': 1920, 'model': 'iPhone 15'},
        'set.wav': {'duration': 3600, 'sound': True},
    })
    with TestClient(app) as client:
        h = login(client)
        set_settings(multicam_enabled=True)
        job = client.post('/api/multicam/jobs', headers=h, json={'name': 'Room'}).json()['id']
        binary = {**h, 'content-type': 'application/octet-stream'}
        def register(name, size, who, client_id):
            r = client.post(f'/api/multicam/jobs/{job}/files', headers=h, json={'name': name, 'size': size, 'client': client_id, 'device': who})
            assert r.status_code == 200, r.text
            return r.json()['file']
        def send(file, offset, data, final=False):
            return client.post(f'/api/multicam/jobs/{job}/upload?name={file["name"]}&fid={file["fid"]}&offset={offset}&final={str(final).lower()}',
                               headers=binary, content=data).json()
        # Two phones both call their clip IMG_0001.MOV: they stay separate files and separate cameras.
        a = register('IMG_0001.MOV', 6, 'Sam iPhone', 'phone-aaaa1111')
        b = register('IMG_0001.MOV', 6, 'Dan Pixel', 'phone-bbbb2222')
        mix = register('set.wav', 4, 'MacBook', 'mac-cccc3333')
        assert len({a['fid'], b['fid'], mix['fid']}) == 3 and a['name'] != b['name']
        assert [a['group'], b['group']] == ['A', 'B']
        # Registering the same file again from the same browser resumes it instead of starting over.
        assert send(a, 0, b'abc')['received'] == 3
        again = register('IMG_0001.MOV', 6, 'Sam iPhone', 'phone-aaaa1111')
        assert again['fid'] == a['fid'] and again['received'] == 3 and again['complete'] is False
        state = client.get(f'/api/multicam/jobs/{job}/inputs').json()
        assert state['ready'] is False and any('IMG_0001.mov is still uploading (50%)' in p for p in state['problems'])
        early = client.post(f'/api/multicam/jobs/{job}/start', headers=h, json={})
        assert early.status_code == 422 and 'still uploading' in early.json()['detail'] and 'Sam iPhone' in early.json()['detail']
        assert send(a, 3, b'def', True)['complete'] is True
        # The reply to the final chunk was lost; the retry is told it is done rather than restarting.
        assert send(a, 3, b'def', True) == {'received': 6, 'complete': True, 'name': a['name']}
        assert send(b, 0, b'123456', True)['complete'] is True
        assert send(mix, 0, b'wxyz', True)['complete'] is True
        # Sam stopped, moved the phone and filmed again: the new clip joins Sam's camera, not a new one.
        a2 = register('IMG_0002.MOV', 6, 'Sam iPhone', 'phone-aaaa1111')
        assert a2['group'] == 'A' and send(a2, 0, b'123456', True)['complete'] is True
        # A file of the wrong size is thrown away instead of silently corrupting the edit.
        c3 = register('cam3.mp4', 9, 'Sam iPhone', 'phone-aaaa1111')
        assert client.post(f'/api/multicam/jobs/{job}/upload?name={c3["name"]}&fid={c3["fid"]}&offset=0&final=true',
                           headers=binary, content=b'short').status_code == 422
        assert client.delete(f'/api/multicam/jobs/{job}/inputs/{c3["fid"]}', headers=h).status_code == 200
        gone = client.post(f'/api/multicam/jobs/{job}/upload?name={c3["name"]}&fid={c3["fid"]}&offset=0', headers=binary, content=b'x')
        assert gone.status_code == 404 and 'removed' in gone.json()['detail']
        # Camera names and the main camera are shared, not per browser.
        assert client.patch(f'/api/multicam/jobs/{job}', headers=h, json={'label': {'key': 'B', 'text': 'Booth'}}).status_code == 200
        shared = client.patch(f'/api/multicam/jobs/{job}', headers=h, json={'name': 'Mojo 14 Nov', 'main': 'B'}).json()
        assert shared['main'] == 'B' and shared['name'] == 'Mojo 14 Nov' and shared['ready'] is True, shared['problems']
        assert [(cam['key'], cam['label'], len(cam['files'])) for cam in shared['cameras']] == [('A', 'Camera A', 2), ('B', 'Booth', 1)]
        assert shared['cameras'][0]['duration'] == 1200
        picked = multicam.selection(job)
        assert picked['audio'] == [{'upload': mix['name']}] and picked['main'] == 1
        assert [(cam['label'], [c['upload'] for c in cam['clips']]) for cam in picked['cameras']] == [
            ('Camera A', [a['name'], a2['name']]), ('Booth', [b['name']])]
        options = multicam.validate(job, picked)
        assert len(options['cameras'][0]['clips']) == 2 and len(options['audio']) == 1
        listing = client.get('/api/multicam').json()['jobs'][0]
        assert listing['draft']['cameras'] == 2 and listing['draft']['clips'] == 3 and listing['draft']['mix'] is True


def test_cameras_rolling_at_the_same_time_are_kept_apart_and_people_can_regroup(monkeypatch):
    night = 1795000000.0
    fake_probe(monkeypatch, {
        'GX010001.mp4': {'duration': 1800, 'sound': True, 'start': night, 'width': 3840, 'height': 2160},
        'GX010002.mp4': {'duration': 1800, 'sound': True, 'start': night+60, 'width': 3840, 'height': 2160},
        'GX010003.mp4': {'duration': 600, 'sound': True, 'start': night+1900, 'width': 3840, 'height': 2160},
        'wide.mp4': {'duration': 600, 'sound': True, 'width': 1920, 'height': 1080},
        'silent.mp4': {'duration': 600, 'sound': False, 'width': 1920, 'height': 1080},
        'broken.mp4': {'duration': 0, 'sound': False, 'error': 'could not be read.'},
    })
    job = multicam.create('Two GoPros')
    folder = multicam.job_dir(job)/'inputs'
    def add(name, client='laptop-0000aaaa'):
        f = multicam.register_file(job, name, 3, client, 'Laptop')
        (folder/f['name']).write_bytes(b'abc')
        multicam.finished(job, f['name'])
        return next(x for x in multicam.entries(job) if x['fid'] == f['fid'])
    first, second, third = add('GX010001.MP4'), add('GX010002.MP4'), add('GX010003.MP4')
    # Same laptop, same naming, but filmed at the same moment: two cameras. The later clip follows the first one.
    assert (first['group'], second['group'], third['group']) == ('A', 'B', 'A')
    # No recording time to check against: kept apart, which is always safe.
    assert add('wide.mp4')['group'] == 'C'
    # Someone knows better: their choice sticks.
    multicam.set_file(job, third['fid'], group='B')
    assert next(x for x in multicam.entries(job) if x['fid'] == third['fid'])['group'] == 'B'
    multicam.set_file(job, third['fid'], group='new')
    assert next(x for x in multicam.entries(job) if x['fid'] == third['fid'])['group'] == 'D'
    multicam.set_file(job, third['fid'], group='A')
    state = multicam.draft_state(job)
    assert state['warnings'] == [] and [c['key'] for c in state['cameras']] == ['A', 'B', 'C']
    # Two clips of one camera filmed at once are flagged; files with no sound or no picture block the start.
    multicam.set_file(job, second['fid'], group='A')
    add('silent.mp4', 'phone-0000bbbb'); add('broken.mp4', 'phone-0000cccc')
    state = multicam.draft_state(job)
    assert any('filmed at the same time' in w for w in state['warnings'])
    assert any('silent.mp4 has no sound' in p for p in state['problems'])
    assert any('broken.mp4 could not be read.' in p for p in state['problems'])
    assert state['ready'] is False


def test_audio_parts_play_in_name_order_can_be_reordered_or_skipped_and_gaps_are_noticed(monkeypatch):
    fake_probe(monkeypatch, {})
    job = multicam.create('Parts')
    folder = multicam.job_dir(job)/'inputs'
    fids = {}
    for name in ('TRADES-Part10.wav', 'TRADES-Part2.wav', 'TRADES-Part1.wav', 'TRADES-Part4.wav'):
        f = multicam.register_file(job, name, 3, 'mac-0000dddd', 'Mac')
        (folder/f['name']).write_bytes(b'abc')
        multicam.finished(job, f['name'])
        fids[name] = f['fid']
    cam = multicam.register_file(job, 'cam.mp4', 3, 'mac-0000dddd', 'Mac')
    (folder/cam['name']).write_bytes(b'abc'); multicam.finished(job, cam['name'])
    names = {v: k for k, v in fids.items()}
    state = multicam.draft_state(job)
    assert [names[a['fid']] for a in state['audio']] == ['TRADES-Part1.wav', 'TRADES-Part2.wav', 'TRADES-Part4.wav', 'TRADES-Part10.wav']
    assert [a['part'] for a in state['audio']] == [1, 2, 3, 4]
    assert any('Audio parts 3, 5, 6, 7, 8, 9 seem to be missing' in w for w in state['warnings'])
    multicam.set_draft(job, skip=fids['TRADES-Part10.wav'])
    state = multicam.draft_state(job)
    assert [a['part'] for a in state['audio']] == [1, 2, 3, 0]
    assert any('Audio part 3 seems to be missing (the names jump from 2 to 4)' in w for w in state['warnings'])
    multicam.set_draft(job, audio_order=[fids['TRADES-Part2.wav'], fids['TRADES-Part1.wav']])
    assert [names[a['fid']] for a in multicam.draft_state(job)['audio']][:2] == ['TRADES-Part2.wav', 'TRADES-Part1.wav']
    picked = multicam.selection(job)
    assert len(picked['audio']) == 3 and picked['audio'][0]['upload'].endswith('TRADES-Part2.wav')
    multicam.set_draft(job, use=fids['TRADES-Part10.wav'])
    assert len(multicam.selection(job)['audio']) == 4


def test_times_on_the_heard_mix_map_onto_the_joined_file_with_its_breaks():
    at = multicam.timeline({'parts': [{'start': 0, 'duration': 40}, {'start': 55, 'duration': 45}, {'start': 100, 'duration': 30}]})
    assert [at(10), at(40), at(41), at(84.5), at(85), at(200)] == [10, 55, 56, 99.5, 100, 130]
    guide = multicam.shift_guide({'drops': [[45, 50]], 'force_cameras': [{'start': 30, 'end': 50, 'camera_id': 'A'}]}, at)
    assert guide['drops'] == [[60, 65]] and guide['force_cameras'][0]['end'] == 65


def test_a_ninth_camera_waits_for_a_choice_and_a_full_disk_is_refused_clearly(monkeypatch):
    fake_probe(monkeypatch, {})
    job = multicam.create('Busy')
    for i in range(multicam.MAX_CAMERAS):
        multicam.register_file(job, f'angle{chr(97+i)}.mp4', 10, 'client-%04d' % i)
    extra = multicam.register_file(job, 'extra.mp4', 10, 'client-9999')
    assert extra['group'] == ''
    assert any('need a camera' in p for p in multicam.draft_state(job)['problems'])
    with pytest.raises(ValueError, match='already 8 cameras'):
        multicam.set_file(job, extra['fid'], group='new')
    other = multicam.create('Tiny disk')
    monkeypatch.setattr(multicam.shutil, 'disk_usage', lambda p: shutil._ntuple_diskusage(100, 99, 1))
    with pytest.raises(ValueError, match='free space'):
        multicam.register_file(other, 'big.mp4', 10**6, 'client-0001')


def test_a_started_edit_tells_the_other_phones_instead_of_erroring():
    job = multicam.create('Gone')
    multicam.update(job, status='queued')
    state = multicam.draft_state(job)
    assert state['started'] is True and state['status'] == 'queued' and state['files'] == []


def test_multicam_has_a_mobile_nav_link_for_the_script_to_reveal():
    from pathlib import Path
    html = (Path(__file__).resolve().parent.parent/'app'/'static'/'index.html').read_text()
    assert 'id="mobile-nav-multicam"' in html and 'href="#multicam"' in html.split('id="mobile-nav-multicam"')[0].rsplit('<a', 1)[1]


def test_files_uploaded_before_cameras_and_probing_existed_are_caught_up(monkeypatch):
    fake_probe(monkeypatch, {'wide.mp4': {'duration': 60, 'sound': True}, 'Part1.wav': {'duration': 900, 'sound': True}})
    job = multicam.create('Older draft')
    folder = multicam.job_dir(job)/'inputs'
    for fid, name, kind in (('0000aaaa', 'wide.mp4', 'video'), ('0000bbbb', 'Part1.wav', 'audio')):
        stored = fid+'-'+name
        (folder/stored).write_bytes(b'abc')
        multicam.write_meta(multicam.meta_file(folder, stored), {'fid': fid, 'stored': stored, 'original': name, 'size': 3,
                                                                 'kind': kind, 'client': 'mac-0000eeee', 'device': 'Mac', 'created': 1})
    state = multicam.draft_state(job)
    assert [c['key'] for c in state['cameras']] == ['A'] and state['ready'] is True, state['problems']
    assert all(f['probe'] for f in state['files'])
