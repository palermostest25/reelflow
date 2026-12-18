"""A clip's selected destinations share timing without bypassing platform review."""
import json
import time

from fastapi.testclient import TestClient

from app import config as c, media, youtube
from app.db import connect, secret
from app.main import app
from conftest import connected, seed, set_settings


def login(client):
    assert client.post('/api/login', json={'password':c.PASSWORD}).status_code == 200
    return {'x-csrf-token':client.get('/api/state').json()['csrf']}


def test_explicit_destinations_share_the_grid_slot_and_respect_exclusions(monkeypatch):
    clip_id = seed(1)[0]
    connected()
    set_settings(conserve=False,trials_enabled=False)
    with connect(True) as db:
        db.execute('UPDATE clips SET media_version=?,duration=30,width=1080,height=1920 WHERE id=?',
                   (media.MEDIA_VERSION,clip_id))
        db.execute("INSERT INTO youtube_account VALUES(1,'channel','My channel','')")
        secret('youtube_oauth',json.dumps({'client_id':'client','client_secret':'secret','refresh_token':'refresh'}),db=db)
        db.execute("INSERT INTO tiktok_account VALUES(1,'account','TikTok',?,?,'')",
                   (time.time()+86400,time.time()+86400*30))
    export = c.DATA/'media'/(clip_id+'.mp4')
    export.write_bytes(b'prepared export')
    monkeypatch.setattr(media,'video_info',lambda path:(30,1080,1920))
    with TestClient(app) as client:
        headers = login(client)
        response = client.post(f'/api/clips/{clip_id}/destinations',headers=headers,
            json={'destinations':['instagram','youtube','tiktok'],'action':'queue'})
        assert response.status_code == 200,response.text
        with connect() as db:
            ig = db.execute("SELECT id,scheduled_at FROM jobs WHERE clip_id=? AND lane='main'",(clip_id,)).fetchone()
            yt = db.execute("SELECT scheduled_at,status,mirror_of FROM youtube_jobs WHERE source_key=?",(clip_id,)).fetchone()
            tt = db.execute("SELECT scheduled_at,approved,mirror_of FROM tiktok_jobs WHERE clip_id=?",(clip_id,)).fetchone()
            assert ig['scheduled_at'] == yt['scheduled_at'] == tt['scheduled_at']
            assert yt['status']=='queued' and yt['mirror_of']==tt['mirror_of']==ig['id']
            assert tt['approved']==1
        response = client.post(f'/api/clips/{clip_id}/destinations',headers=headers,
            json={'destinations':['youtube'],'action':'queue'})
        assert response.status_code == 200,response.text
        with connect() as db:
            # YouTube copies the grid, so the clip stays on the grid; TikTok was left out for this clip.
            grid = db.execute("SELECT id,scheduled_at FROM jobs WHERE clip_id=? AND lane='main'",(clip_id,)).fetchone()
            assert grid
            assert not db.execute('SELECT 1 FROM tiktok_jobs WHERE clip_id=?',(clip_id,)).fetchone()
            short = db.execute("SELECT mirror_of,scheduled_at FROM youtube_jobs WHERE source_key=?",(clip_id,)).fetchone()
            assert short['mirror_of'] == grid['id'] and short['scheduled_at'] == grid['scheduled_at']


def test_post_now_rejects_unconnected_platform_before_changing_queue(monkeypatch):
    clip_id = seed(1)[0]
    with connect(True) as db:
        db.execute('UPDATE clips SET media_version=?,duration=30,width=1080,height=1920 WHERE id=?',
                   (media.MEDIA_VERSION,clip_id))
    (c.DATA/'media'/(clip_id+'.mp4')).write_bytes(b'prepared export')
    monkeypatch.setattr(media,'video_info',lambda path:(30,1080,1920))
    with TestClient(app) as client:
        headers = login(client)
        response = client.post(f'/api/clips/{clip_id}/destinations',headers=headers,
            json={'destinations':['youtube'],'action':'now'})
        assert response.status_code==409
        with connect() as db:
            assert not db.execute('SELECT 1 FROM clip_routes WHERE clip_id=?',(clip_id,)).fetchone()
            assert not db.execute('SELECT 1 FROM youtube_jobs WHERE source_key=?',(clip_id,)).fetchone()


def test_post_now_on_youtube_leaves_other_destinations_and_approvals_alone(monkeypatch):
    clip_id = seed(1)[0]
    with connect(True) as db:
        db.execute('UPDATE clips SET media_version=?,duration=30,width=1080,height=1920 WHERE id=?',
                   (media.MEDIA_VERSION,clip_id))
        db.execute("INSERT INTO youtube_account VALUES(1,'channel','My channel','')")
        secret('youtube_oauth',json.dumps({'client_id':'client','client_secret':'secret','refresh_token':'refresh'}),db=db)
        db.execute('INSERT INTO clip_routes VALUES(?,?)',(clip_id,'["instagram","youtube"]'))
        db.execute("INSERT INTO jobs(clip_id,lane,scheduled_at) VALUES(?,'main',?)",(clip_id,time.time()+3600))
    (c.DATA/'media'/(clip_id+'.mp4')).write_bytes(b'prepared export')
    monkeypatch.setattr(media,'video_info',lambda path:(30,1080,1920))
    monkeypatch.setattr(youtube,'tick',lambda:None)
    with TestClient(app) as client:
        response = client.post(f'/api/clips/{clip_id}/destinations',headers=login(client),
            json={'destinations':['youtube'],'action':'now'})
        assert response.status_code==200,response.text
        with connect() as db:
            assert json.loads(db.execute('SELECT destinations FROM clip_routes WHERE clip_id=?',(clip_id,)).fetchone()[0]) == ['instagram','youtube']
            assert db.execute('SELECT post_now_at FROM jobs WHERE clip_id=?',(clip_id,)).fetchone()[0] is None
            assert db.execute("SELECT manual FROM youtube_jobs WHERE source_key=?",(clip_id,)).fetchone()[0]==1


def test_post_now_tiktok_respects_connection_and_auto_approve(monkeypatch):
    from app import tiktok as tt

    clip_id = seed(1)[0]
    with connect(True) as db:
        db.execute('UPDATE clips SET media_version=?,duration=30,width=1080,height=1920 WHERE id=?',
                   (media.MEDIA_VERSION, clip_id))
    (c.DATA/'media'/(clip_id+'.mp4')).write_bytes(b'prepared export')
    sent = []
    monkeypatch.setattr(tt, 'publish_due', lambda: sent.append(True) or True)

    with TestClient(app) as client:
        headers = login(client)
        # Unconnected TikTok is rejected with 409 before creating a job.
        assert client.post(f'/api/clips/{clip_id}/destinations', headers=headers,
                           json={'destinations': ['tiktok'], 'action': 'now'}).status_code == 409
        with connect(True) as db:
            db.execute("INSERT INTO tiktok_account VALUES(1,'open1','TRADES',?,?,'')",
                       (time.time()+86400, time.time()+86400*30))
        # Default auto_approve=True sends immediately without requiring a second review step.
        res = client.post(f'/api/clips/{clip_id}/destinations', headers=headers,
                          json={'destinations': ['tiktok'], 'action': 'now'})
        assert res.status_code == 200 and res.json()['tiktok_review_required'] is False
        assert len(sent) == 1
        with connect() as db:
            row = db.execute('SELECT approved,forced FROM tiktok_jobs WHERE clip_id=?', (clip_id,)).fetchone()
            assert tuple(row) == (1, 1)

        # With auto_approve=False, Post now opens the review drawer and waits for approval.
        clip_manual = seed(1, prefix='man')[0]
        with connect(True) as db:
            db.execute('UPDATE clips SET media_version=?,duration=30,width=1080,height=1920 WHERE id=?',
                       (media.MEDIA_VERSION, clip_manual))
            tt.save_preferences(db, tt.Preferences(auto_approve=False))
        (c.DATA/'media'/(clip_manual+'.mp4')).write_bytes(b'prepared export')
        res2 = client.post(f'/api/clips/{clip_manual}/destinations', headers=headers,
                           json={'destinations': ['tiktok'], 'action': 'now'})
        assert res2.status_code == 200 and res2.json()['tiktok_review_required'] is True
        assert len(sent) == 1
