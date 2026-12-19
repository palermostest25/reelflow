"""Footage filmed on its side: found, stood up, and put right by hand."""
import subprocess
import time
import numpy as np
import pytest
import cv2
from app import orientation


def test_faces_must_clearly_agree_before_anything_is_turned():
    assert orientation.by_faces({0: 0, 90: 6, 180: 0, 270: 1}) == 90
    assert orientation.by_faces({0: 4, 90: 5, 180: 0, 270: 0}) is None   # upright about as likely: leave it
    assert orientation.by_faces({0: 0, 90: 2, 180: 0, 270: 0}) is None   # too little to go on
    assert orientation.by_faces({0: 7, 90: 0, 180: 0, 270: 1}) == 0


def test_filters_and_grid():
    assert orientation.video_filter(90) == 'transpose=1'
    assert orientation.video_filter(270) == 'transpose=2'
    assert orientation.video_filter(180) == 'hflip,vflip'
    assert orientation.video_filter(0) == '' and orientation.video_filter(None) == ''
    frame = np.zeros((90, 160, 3), np.uint8)
    frame[:, :40] = 255
    assert orientation.grid(frame).startswith('data:image/jpeg;base64,')
    turned = orientation.turned(frame, 90)
    assert turned.shape[:2] == (160, 90) and turned[:40].mean() > 200   # the left edge is now the top


def test_the_model_decides_only_when_both_answers_agree(monkeypatch):
    from app import ai
    frames = [np.full((90, 160, 3), v, np.uint8) for v in (40, 120)]
    monkeypatch.setattr('app.db.settings', lambda db=None: {'ai_vision': True})
    monkeypatch.setattr(ai, 'require_provider', lambda s: object())
    monkeypatch.setattr(ai, 'routes', lambda s, active: [(object(), 'vision-model')])
    monkeypatch.setattr(ai, 'route_key', lambda conn, model: 'k')
    monkeypatch.setattr('app.db.runtime', lambda key, value=None: None)
    monkeypatch.setattr(ai, '_post', lambda *a, **k: None)
    answers = iter([{'first': 'B', 'second': 'B'}, {'first': 'B', 'second': 'D'}, {'first': 'A', 'second': 'A'}])
    monkeypatch.setattr(ai, 'completion_json', lambda data: next(answers))
    assert orientation.by_model(frames) == 90
    assert orientation.by_model(frames) is None
    assert orientation.by_model(frames) == 0


def test_the_model_check_moves_past_a_name_the_proxy_does_not_know(monkeypatch):
    # google/gemini-… is an OpenRouter name: on a proxy it fails, and the next name in the chain answers.
    from app import ai
    frames = [np.full((90, 160, 3), v, np.uint8) for v in (40, 120)]
    monkeypatch.setattr('app.db.settings', lambda db=None: {'ai_vision': True})
    monkeypatch.setattr(ai, 'require_provider', lambda s: object())
    monkeypatch.setattr(ai, 'routes', lambda s, active: [(object(), 'google/gemini'), (object(), 'gemini')])
    monkeypatch.setattr(ai, 'route_key', lambda conn, model: 'k')
    monkeypatch.setattr('app.db.runtime', lambda key, value=None: None)
    asked = []

    def post(conn, model, *a):
        asked.append(model)
        if '/' in model:
            raise ValueError('unknown model')
        return {'first': 'B', 'second': 'B'}
    monkeypatch.setattr(ai, '_post', post)
    monkeypatch.setattr(ai, 'completion_json', lambda data: data)
    assert orientation.by_model(frames) == 90 and asked == ['google/gemini', 'gemini']


@pytest.mark.real_orientation
def test_detect_leaves_footage_alone_when_unsure(tmp_path, monkeypatch):
    video = tmp_path/'plain.mp4'
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10',
                    '-t', '2', '-pix_fmt', 'yuv420p', str(video)], check=True)
    monkeypatch.setattr(orientation, 'by_model', lambda frames: None)
    assert orientation.detect(video, 2.0) == (0, '')
    frames = orientation.sample(video, 2.0, count=2)
    assert len(frames) == 2 and frames[0].shape[1] == 320


def test_library_clip_is_stood_up_and_can_be_turned_back(monkeypatch):
    from conftest import seed
    from app import media, config as c
    from app.db import connect
    c.FOOTAGE.mkdir(parents=True, exist_ok=True)
    source = c.FOOTAGE/'sideways.mp4'
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10',
                    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-t', '4', '-pix_fmt', 'yuv420p', '-shortest', str(source)], check=True)
    monkeypatch.setattr(orientation, 'detect', lambda path, duration, **k: (90, 'faces'))
    clip_id = media.digest(source)
    with connect(True) as db:
        db.execute('INSERT INTO clips(id,name,source,created_at,status) VALUES(?,?,?,?,?)', (clip_id, source.name, str(source), time.time(), 'processing'))
    media.process(source, clip_id)
    with connect() as db:
        row = db.execute('SELECT turn,width,height FROM clips WHERE id=?', (clip_id,)).fetchone()
    assert (row['turn'], row['width'] < row['height']) == (90, True)   # stood up: now portrait
    # Turned back by hand: the stored choice wins over another look.
    monkeypatch.setattr(orientation, 'detect', lambda *a, **k: (_ for _ in ()).throw(AssertionError('checked again')))
    with connect(True) as db:
        db.execute('UPDATE clips SET turn=0 WHERE id=?', (clip_id,))
    media.process(source, clip_id)
    with connect() as db:
        row = db.execute('SELECT width,height FROM clips WHERE id=?', (clip_id,)).fetchone()
    assert row['width'] > row['height']


def test_turn_endpoint_rebuilds_the_clip():
    from fastapi.testclient import TestClient
    from conftest import seed
    from app.main import app
    from app import media
    from app.db import connect
    from app import config as c
    clip_id = seed(1)[0]
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        h = {'x-csrf-token': client.get('/api/state').json()['csrf']}
        check(client, h, clip_id)


def check(client, h, clip_id):
    from app import media
    from app.db import connect
    from app import config as c
    source = c.FOOTAGE/'turn-me.mp4'
    source.parent.mkdir(parents=True, exist_ok=True)
    source.write_bytes(b'x')
    with connect(True) as db:
        db.execute('UPDATE clips SET source=? WHERE id=?', (str(source), clip_id))
    response = client.post(f'/api/clips/{clip_id}/turn', headers=h, json={'turn': 270})
    assert response.status_code == 200, response.text
    with connect() as db:
        row = db.execute('SELECT turn,media_version FROM clips WHERE id=?', (clip_id,)).fetchone()
    assert (row['turn'], row['media_version']) == (270, media.REBUILD_REQUESTED)
    assert client.post(f'/api/clips/{clip_id}/turn', headers=h, json={'turn': 45}).status_code == 422
