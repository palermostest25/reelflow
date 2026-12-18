"""Drag-and-drop scheduling, holds, footage drops and YouTube mirroring."""
import shutil
import subprocess
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import pytest
from fastapi.testclient import TestClient
from app import schedule as hand, worker, media, youtube as yt, config as c
from app.db import connect, settings
from app.main import app
from app.planner import plan
from conftest import seed, set_settings

TZ = ZoneInfo('Australia/Perth')
NOW = datetime(2026, 11, 20, 8, tzinfo=TZ).timestamp()

def local(ts):
    return datetime.fromtimestamp(ts, TZ)

def job(clip_id, lane):
    with connect() as db:
        row = db.execute('SELECT * FROM jobs WHERE clip_id=? AND lane=?', (clip_id, lane)).fetchone()
    return dict(row) if row else None

def test_drop_times_follow_the_neighbouring_posts():
    s = settings()
    at = lambda **kw: local(hand.place_time(s, kw.pop('lane', 'main'), '2026-11-22', now=NOW, **kw))
    assert at().hour == s['schedule_hours'][6] and at().minute == 0
    nine, eleven = datetime(2026, 11, 22, 9, tzinfo=TZ).timestamp(), datetime(2026, 11, 22, 11, tzinfo=TZ).timestamp()
    assert at(after=nine, before=eleven).strftime('%H:%M') == '10:00'
    assert at(after=nine).strftime('%H:%M') == '10:30'
    assert at(before=nine).strftime('%H:%M') == '08:30' and at(before=nine).hour >= s['posting_start_hour']
    with pytest.raises(hand.PlaceError, match='passed'):
        hand.place_time(s, 'main', '2026-11-19', now=NOW)

def test_placing_by_hand_pins_the_post_and_beats_the_daily_limit(monkeypatch):
    ids = seed(6)
    set_settings(conserve=False, min_gap_days=0)
    plan(NOW)
    first, second = job(ids[0], 'main'), job(ids[1], 'main')
    # Two grid Reels on one day even though the daily limit is one.
    hand.place('job', first['id'], 'main', '2026-11-23', now=NOW)
    hand.place('job', second['id'], 'main', '2026-11-23', after=job(ids[0], 'main')['scheduled_at'], now=NOW)
    a, b = job(ids[0], 'main'), job(ids[1], 'main')
    assert local(a['scheduled_at']).date() == local(b['scheduled_at']).date() == datetime(2026, 11, 23).date()
    assert b['scheduled_at'] - a['scheduled_at'] == 90*60 and a['pinned'] == a['forced'] == 1
    plan(NOW)
    assert job(ids[0], 'main')['scheduled_at'] == a['scheduled_at']  # The planner leaves it alone.
    with connect() as db:
        others = [r[0] for r in db.execute("SELECT scheduled_at FROM jobs WHERE lane='main' AND forced=0 AND scheduled_at IS NOT NULL")]
        assert not any(local(t).date() == datetime(2026, 11, 23).date() for t in others)
        assert worker.publish_limit(db, settings(), {**b, 'forced': 1}, b['scheduled_at']) == ''

def test_dragging_between_destinations_and_from_footage(monkeypatch):
    ids = seed(3)
    set_settings(conserve=False, min_gap_days=0, trials_per_day=1)
    plan(NOW)
    trial = job(ids[0], 'trial')
    with connect(True) as db:
        db.execute("DELETE FROM jobs WHERE clip_id=? AND lane='main'", (ids[0],))
    hand.place('job', trial['id'], 'main', '2026-11-24', now=NOW)
    assert job(ids[0], 'main')['forced'] == 1 and job(ids[0], 'trial')['held'] == 1
    assert job(ids[0], 'trial')['scheduled_at'] is None
    # From the footage tray, a clip with no post yet.
    with connect(True) as db:
        db.execute('DELETE FROM jobs WHERE clip_id=?', (ids[2],))
    hand.place('clip', ids[2], 'trial', '2026-11-25', now=NOW)
    assert job(ids[2], 'trial')['forced'] == 1
    with connect(True) as db:
        db.execute("UPDATE jobs SET status='published',published_at=? WHERE clip_id=? AND lane='main'", (NOW, ids[1]))
    with pytest.raises(hand.PlaceError, match='already posted'):
        hand.place('clip', ids[1], 'main', '2026-11-25', now=NOW)

def test_hold_takes_a_post_out_and_release_hands_it_back():
    ids = seed(4)
    set_settings(conserve=False, min_gap_days=0)
    plan(NOW)
    target = job(ids[0], 'main')
    hand.hold('job', target['id'])
    plan(NOW)
    held = job(ids[0], 'main')
    assert held['held'] == 1 and held['scheduled_at'] is None
    tray = hand.tray()
    assert [h['id'] for h in tray['held']] == [target['id']] and {f['id'] for f in tray['footage']} == set(ids)
    hand.release('job', target['id'])
    plan(NOW)
    assert job(ids[0], 'main')['held'] == 0 and job(ids[0], 'main')['scheduled_at']

needs_ffmpeg = pytest.mark.skipif(not shutil.which('ffmpeg'), reason='ffmpeg required')

@needs_ffmpeg
def test_grid_reels_go_to_youtube_as_shorts_and_follow_when_moved():
    ids = seed(2)
    with connect(True) as db:
        db.execute("INSERT INTO youtube_account(id,channel_id,title) VALUES(1,'UC123','Channel')")
        for cid in ids:
            db.execute('UPDATE clips SET width=180,height=320,duration=3,media_version=? WHERE id=?', (media.MEDIA_VERSION, cid))
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=180x320:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
                            str(c.DATA/'media'/(cid+'.mp4'))], check=True)
    set_settings(conserve=False, min_gap_days=0)
    plan(time.time())
    grid = job(ids[0], 'main')
    with connect() as db:
        short = dict(db.execute("SELECT * FROM youtube_jobs WHERE source_key=?", (ids[0],)).fetchone())
    assert short['mirror_of'] == grid['id'] and short['scheduled_at'] == grid['scheduled_at'] and short['status'] == 'queued'
    day = (datetime.now(TZ) + timedelta(days=3)).date().isoformat()
    hand.place('job', grid['id'], 'main', day)
    with connect() as db:
        moved = db.execute("SELECT scheduled_at FROM youtube_jobs WHERE id=?", (short['id'],)).fetchone()[0]
    assert moved == job(ids[0], 'main')['scheduled_at']
    # Holding the Reel stops its Short; moving a Short by hand moves its grid Reel with it.
    hand.hold('job', grid['id'])
    with connect() as db:
        assert not db.execute("SELECT 1 FROM youtube_jobs WHERE id=?", (short['id'],)).fetchone()
        other = db.execute("SELECT id FROM youtube_jobs WHERE source_key=?", (ids[1],)).fetchone()[0]
    later = (datetime.now(TZ) + timedelta(days=5)).date().isoformat()
    at = hand.place('youtube', other, 'youtube', later)
    with connect() as db:
        row = db.execute('SELECT mirror_of,scheduled_at FROM youtube_jobs WHERE id=?', (other,)).fetchone()
    assert row['mirror_of'] == job(ids[1], 'main')['id'] and row['scheduled_at'] == at == job(ids[1], 'main')['scheduled_at']
    # Mirroring can't be switched off: an old saved preference is ignored.
    with connect(True) as db:
        db.execute("INSERT OR REPLACE INTO runtime VALUES('youtube_preferences',?)", (yt.Preferences(mirror_grid=False).model_dump_json(),))
    hand.release('job', grid['id'])
    with connect() as db:
        assert db.execute("SELECT 1 FROM youtube_jobs WHERE source_key=? AND mirror_of IS NOT NULL", (ids[0],)).fetchone()

def test_schedule_api_places_holds_and_lists():
    ids = seed(2)
    set_settings(conserve=False, min_gap_days=0)
    plan()
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        h = {'x-csrf-token': client.get('/api/state').json()['csrf']}
        target = job(ids[0], 'main')
        day = (datetime.now(TZ) + timedelta(days=2)).date().isoformat()
        r = client.post('/api/schedule/place', headers=h, json={'kind': 'job', 'id': str(target['id']), 'lane': 'main', 'day': day})
        assert r.status_code == 200 and r.json()['at']
        assert client.post('/api/schedule/place', headers=h, json={'kind': 'job', 'id': '999', 'lane': 'main', 'day': day}).status_code == 422
        assert client.post('/api/schedule/hold', headers=h, json={'kind': 'job', 'id': str(target['id'])}).status_code == 200
        assert client.get('/api/schedule/tray').json()['held'][0]['id'] == target['id']
        cal = client.get('/api/schedule').json()
        assert 'youtube' in cal['days'][0] and cal['youtube'] == {'connected': False, 'mirror': True}
        assert cal['channel_diagnostics']['youtube']['state'] == 'disconnected'
        rebuilt = client.post('/api/schedule/rebuild', headers=h)
        assert rebuilt.status_code == 200 and rebuilt.json()['ok'] is True


def test_bidirectional_sync_from_youtube_and_tiktok_and_rejected_restore(monkeypatch):
    import json
    from app import tiktok as tt
    from app.db import secret

    ids = seed(2)
    clip_yt, clip_tt = ids
    with connect(True) as db:
        db.execute('UPDATE clips SET width=1080,height=1920,duration=30,media_version=?', (media.MEDIA_VERSION,))
        db.execute("INSERT INTO youtube_account VALUES(1,'UC123','TRADES','')")
        secret('youtube_oauth', json.dumps({'client_id': 'cid', 'client_secret': 'sec', 'refresh_token': 'rt'}), db=db)
        db.execute("INSERT INTO tiktok_account VALUES(1,'open1','TRADES',?,?,'')", (time.time()+86400, time.time()+86400*30))
        # Seed a previously rejected Instagram job for clip_yt to verify re-placement restores it cleanly.
        db.execute("INSERT INTO jobs(clip_id,lane,status,caption) VALUES(?,'main','rejected','Old caption')", (clip_yt,))
    for cid in ids:
        (c.DATA/'media'/(cid+'.mp4')).write_bytes(b'mp4')
    monkeypatch.setattr(media, 'video_info', lambda path: (30.0, 1080, 1920))
    set_settings(conserve=False, min_gap_days=0)
    day_a = (datetime.now(TZ) + timedelta(days=3)).date().isoformat()
    day_b = (datetime.now(TZ) + timedelta(days=4)).date().isoformat()

    # Start from YouTube -> syncs back to Instagram Grid and TikTok at the same slot.
    at_a = hand.place('clip', clip_yt, 'youtube', day_a, sync_linked=True)
    with connect() as db:
        ig_a = db.execute("SELECT id,status,scheduled_at FROM jobs WHERE clip_id=? AND lane='main'", (clip_yt,)).fetchone()
        yt_a = db.execute("SELECT id,mirror_of,scheduled_at FROM youtube_jobs WHERE source_key=?", (clip_yt,)).fetchone()
        tt_a = db.execute("SELECT id,mirror_of,scheduled_at FROM tiktok_jobs WHERE clip_id=?", (clip_yt,)).fetchone()
    assert ig_a['status'] == 'queued' and ig_a['scheduled_at'] == at_a
    assert yt_a['mirror_of'] == ig_a['id'] and yt_a['scheduled_at'] == at_a
    assert tt_a['mirror_of'] == ig_a['id'] and tt_a['scheduled_at'] == at_a

    # Holding from YouTube with sync_linked=True holds the linked Instagram Grid Reel too.
    hand.hold('youtube', yt_a['id'], sync_linked=True)
    with connect() as db:
        assert db.execute('SELECT held FROM jobs WHERE id=?', (ig_a['id'],)).fetchone()[0] == 1

    # Start from TikTok -> syncs back to Instagram Grid and YouTube Short.
    at_b = hand.place('clip', clip_tt, 'tiktok', day_b, sync_linked=True)
    with connect() as db:
        ig_b = db.execute("SELECT id,status,scheduled_at FROM jobs WHERE clip_id=? AND lane='main'", (clip_tt,)).fetchone()
        tt_b = db.execute("SELECT id,mirror_of,scheduled_at FROM tiktok_jobs WHERE clip_id=?", (clip_tt,)).fetchone()
        yt_b = db.execute("SELECT id,mirror_of,scheduled_at FROM youtube_jobs WHERE source_key=?", (clip_tt,)).fetchone()
    assert ig_b['status'] == 'queued' and ig_b['scheduled_at'] == at_b
    assert tt_b['mirror_of'] == ig_b['id'] and tt_b['scheduled_at'] == at_b
    assert yt_b['mirror_of'] == ig_b['id'] and yt_b['scheduled_at'] == at_b

    # Holding a TikTok post holds the grid Reel; releasing it brings both back, still together.
    hand.hold('tiktok', tt_b['id'])
    with connect() as db:
        assert db.execute('SELECT held FROM jobs WHERE id=?', (ig_b['id'],)).fetchone()[0] == 1
    hand.release('tiktok', tt_b['id'])
    with connect() as db:
        released = db.execute('SELECT status,mirror_of,scheduled_at FROM tiktok_jobs WHERE id=?', (tt_b['id'],)).fetchone()
        grid_b = db.execute('SELECT held,scheduled_at FROM jobs WHERE id=?', (ig_b['id'],)).fetchone()
    assert grid_b['held'] == 0
    assert released['status'] == 'queued' and released['mirror_of'] == ig_b['id'] and released['scheduled_at'] == grid_b['scheduled_at']


def test_schedule_reports_disconnected_when_youtube_has_error_or_no_token():
    with connect(True) as db:
        db.execute("INSERT INTO youtube_account VALUES(1,'UC123','TRADES','Token expired')")
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        cal = client.get('/api/schedule').json()
        assert cal['youtube']['connected'] is False
        assert cal['channel_diagnostics']['youtube']['state'] == 'disconnected'
