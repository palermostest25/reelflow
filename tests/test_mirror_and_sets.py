"""YouTube and TikTok always copy the Instagram grid; sets get weekly amounts; excluded clips free their slot;
bars baked into footage are cut away."""
import json
import shutil
import subprocess
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
import pytest
from fastapi.testclient import TestClient
from app import config as c, media, bars, youtube as yt, tiktok as tt
from app.db import connect, secret
from app.main import app
from app.planner import plan
from conftest import seed, set_settings
from test_mixing import add_clips

TZ = ZoneInfo('Australia/Perth')
needs_ffmpeg = pytest.mark.skipif(not shutil.which('ffmpeg'), reason='ffmpeg required')


def connect_both():
    with connect(True) as db:
        db.execute("INSERT INTO youtube_account VALUES(1,'UC1','TRADES','')")
        secret('youtube_oauth', json.dumps({'client_id': 'id', 'client_secret': 's', 'refresh_token': 'rt'}), db=db)
        db.execute("INSERT INTO tiktok_account VALUES(1,'open1','TRADES',?,?,'')", (time.time()+86400, time.time()+86400*30))


def test_old_standalone_copies_join_the_grid_or_wait_in_drafts(monkeypatch):
    on_grid, off_grid = seed(2)
    monkeypatch.setattr(media, 'video_info', lambda path: (30.0, 1080, 1920))
    connect_both()
    at = time.time() + 2*86400
    with connect(True) as db:
        db.execute('UPDATE clips SET width=1080,height=1920,duration=30,media_version=?', (media.MEDIA_VERSION,))
        grid = db.execute("INSERT INTO jobs(clip_id,lane,scheduled_at,pinned) VALUES(?,'main',?,1)", (on_grid, at)).lastrowid
        prefs = yt.preferences(db)
        # Made by the old standalone schedule: their own times, linked to nothing.
        for cid in (on_grid, off_grid):
            short = yt.add_draft(db, prefs, 'short', cid, cid+'.mp4', 30, approve=True)
            db.execute('UPDATE youtube_jobs SET scheduled_at=? WHERE id=?', (time.time()+86400, short))
            db.execute("INSERT INTO tiktok_jobs(clip_id,caption,status,scheduled_at,created_at,approved) VALUES(?,?,'queued',?,?,1)",
                       (cid, 'c', time.time()+86400, time.time()))
        # The other clip's grid post is held: it has no grid Reel coming up.
        db.execute("INSERT INTO jobs(clip_id,lane,held) VALUES(?,'main',1)", (off_grid,))
    for cid in (on_grid, off_grid):
        (c.DATA/'media'/(cid+'.mp4')).write_bytes(b'mp4')
    with connect(True) as db:
        yt.mirror(db, time.time())
        tt.mirror(db, time.time())
        joined_yt = db.execute('SELECT status,mirror_of,scheduled_at FROM youtube_jobs WHERE source_key=?', (on_grid,)).fetchone()
        joined_tt = db.execute('SELECT status,mirror_of,scheduled_at FROM tiktok_jobs WHERE clip_id=?', (on_grid,)).fetchone()
        left_yt = db.execute('SELECT status,scheduled_at FROM youtube_jobs WHERE source_key=?', (off_grid,)).fetchone()
        left_tt = db.execute('SELECT status,scheduled_at FROM tiktok_jobs WHERE clip_id=?', (off_grid,)).fetchone()
    assert tuple(joined_yt) == ('queued', grid, at) and tuple(joined_tt) == ('queued', grid, at)
    assert tuple(left_yt) == ('draft', None) and tuple(left_tt) == ('draft', None)


def test_youtube_never_uploads_a_short_on_its_own_schedule(monkeypatch):
    cid = seed(1)[0]
    connect_both()
    with connect(True) as db:
        prefs = yt.Preferences(auto_shorts=True, shorts_per_day=3)
        db.execute("INSERT OR REPLACE INTO runtime VALUES('youtube_preferences',?)", (prefs.model_dump_json(),))
        assert yt.preferences(db).auto_shorts is False and yt.preferences(db).mirror_grid is True
        short = yt.add_draft(db, prefs, 'short', cid, 'clip.mp4', 30, approve=True)
        db.execute('UPDATE youtube_jobs SET scheduled_at=? WHERE id=?', (time.time()-60, short))
    calls = []
    monkeypatch.setattr(yt, 'transfer', lambda *a: calls.append(a))
    assert yt.publish_due(time.time()) is False and not calls


def test_excluded_clip_gives_up_its_slot():
    ids = seed(3)
    set_settings(conserve=False, min_gap_days=0, trials_enabled=False)
    plan()
    with connect(True) as db:
        first = db.execute("SELECT clip_id,scheduled_at FROM jobs WHERE lane='main' ORDER BY scheduled_at LIMIT 1").fetchone()
        db.execute('UPDATE clips SET disabled=1 WHERE id=?', (first['clip_id'],))
    plan()
    with connect() as db:
        gone = db.execute("SELECT scheduled_at,reason FROM jobs WHERE clip_id=? AND lane='main'", (first['clip_id'],)).fetchone()
        taken = db.execute("SELECT clip_id FROM jobs WHERE lane='main' AND scheduled_at=?", (first['scheduled_at'],)).fetchone()
    assert gone['scheduled_at'] is None and gone['reason'] == 'Excluded from posting'
    assert taken and taken['clip_id'] != first['clip_id'] and taken['clip_id'] in ids


def weekly(batch):
    with connect() as db:
        rows = db.execute("""SELECT j.scheduled_at FROM jobs j JOIN clips c ON c.id=j.clip_id
            WHERE j.lane='main' AND c.batch=? AND j.scheduled_at IS NOT NULL""", (batch,)).fetchall()
    weeks = {}
    for r in rows:
        d = datetime.fromtimestamp(r[0], TZ).date()
        key = d - timedelta(days=d.weekday())
        weeks[key] = weeks.get(key, 0) + 1
    return weeks


def test_sets_get_their_weekly_amount():
    add_clips('night-a', 20)
    add_clips('night-b', 20)
    add_clips('night-c', 6)
    set_settings(conserve=False, min_gap_days=0, trials_enabled=False, main_per_day=1, main_every_days=1, song_gap_days=0)
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        h = {'x-csrf-token': client.get('/api/state').json()['csrf']}
        assert client.patch('/api/batches/night-a', headers=h, json={'main_per_week': 2}).status_code == 200
        assert client.patch('/api/batches/night-c', headers=h, json={'main_per_week': 0}).status_code == 200
        assert client.patch('/api/batches/night-b', headers=h, json={'main_per_week': 99}).status_code == 422
        sets = {s['id']: s for s in client.get('/api/batches').json()}
        assert sets['night-a']['main_per_week'] == 2 and sets['night-b']['main_per_week'] is None
        assert sets['night-a']['week']['main']['this'] <= 2
    a, b = weekly('night-a'), weekly('night-b')
    assert a and all(n <= 2 for n in a.values())
    assert max(b.values()) == 5  # the rest of each week's seven grid posts
    assert not weekly('night-c')
    with connect() as db:
        reason = db.execute("""SELECT j.reason FROM jobs j JOIN clips c ON c.id=j.clip_id
            WHERE c.batch='night-c' AND j.lane='main'""").fetchone()[0]
    assert '0 a week' in reason
    # Clearing the amount puts the set back to no limit.
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        h = {'x-csrf-token': client.get('/api/state').json()['csrf']}
        assert client.patch('/api/batches/night-c', headers=h, json={'main_per_week': None}).status_code == 200
    assert weekly('night-c')


def test_a_set_behind_its_weekly_pace_goes_first():
    add_clips('fresh', 10)
    add_clips('backlog', 30, created=time.time()-86400)
    set_settings(conserve=False, min_gap_days=0, trials_enabled=False, main_per_day=1, main_every_days=1, song_gap_days=0)
    with connect(True) as db:
        db.execute("UPDATE intake_batches SET main_per_week=5 WHERE id='fresh'")
    plan()
    weeks = weekly('fresh')
    full = [n for week, n in sorted(weeks.items())][1:2]  # the first whole week
    assert full == [5]


@needs_ffmpeg
def test_bars_are_found_and_cut_away(tmp_path):
    import sys
    sys.path.insert(0, 'app/multicam_engine')
    import multicam_edit as engine
    fill = tmp_path/'fill.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=4',
                    '-vf', engine.fit_filter(360, 640, blur=True), '-c:v', 'libx264', '-preset', 'ultrafast', str(fill)], check=True)
    crop = bars.detect(fill, 4, 360, 640)
    w, h, x, y = map(int, crop.split(':'))
    assert w == 360 and 190 <= h <= 204 and abs((y + h/2) - 320) <= 2
    black = tmp_path/'black.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=30:duration=4',
                    '-vf', 'pad=1138:640:389:0', '-c:v', 'libx264', '-preset', 'ultrafast', str(black)], check=True)
    w, h, x, y = map(int, bars.detect(black, 4, 1138, 640).split(':'))
    assert h == 640 and 340 <= w <= 360 and abs((x + w/2) - 569) <= 2
    full = tmp_path/'full.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=4',
                    '-c:v', 'libx264', '-preset', 'ultrafast', str(full)], check=True)
    assert bars.detect(full, 4, 640, 360) == ''


@needs_ffmpeg
def test_library_rebuilds_older_multicam_clips_without_their_bars(tmp_path):
    import sys
    sys.path.insert(0, 'app/multicam_engine')
    import multicam_edit as engine
    folder = c.DATA/'uploads'/'abc'
    folder.mkdir(parents=True)
    source = folder/'Night - 01 - 0m00s - Groove.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=4',
                    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-vf', engine.fit_filter(360, 640, blur=True),
                    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', str(source)], check=True)
    cid = media.digest(source)
    with connect(True) as db:
        db.execute("INSERT INTO intake_batches(id,name,mode,created_at) VALUES('upload:abc','Night · multicam','mix',?)", (time.time(),))
        db.execute("INSERT INTO files VALUES(?,?,?,?,1)", (str(source), source.stat().st_size, source.stat().st_mtime, time.time()))
        db.execute("""INSERT INTO clips(id,name,source,created_at,status,caption,batch,turn,media_version,width,height,duration)
            VALUES(?,?,?,?,'ready','A caption.','upload:abc',0,?,360,640,4)""", (cid, source.name, str(source), time.time(), media.MEDIA_VERSION))
    assert media.check_bars() == 1
    with connect() as db:
        row = db.execute('SELECT crop,media_version FROM clips WHERE id=?', (cid,)).fetchone()
    assert row['crop'] and row['media_version'] == media.REBUILD_REQUESTED
    media.scan()
    with connect() as db:
        row = db.execute('SELECT width,height,media_version,status FROM clips WHERE id=?', (cid,)).fetchone()
    assert row['media_version'] == media.MEDIA_VERSION and row['status'] == 'ready'
    assert row['width'] == 360 and 190 <= row['height'] <= 204
    # Showing the whole frame again is one tap.
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        h = {'x-csrf-token': client.get('/api/state').json()['csrf']}
        assert client.post(f'/api/clips/{cid}/bars', headers=h, json={'bars': 'keep'}).status_code == 200
        with connect() as db:
            assert db.execute('SELECT crop FROM clips WHERE id=?', (cid,)).fetchone()[0] == ''
        listed = client.get('/api/clips?only=' + cid).json()[0]
        assert listed['crop'] == ''


@needs_ffmpeg
def test_bars_around_a_dark_picture_are_found(tmp_path):
    # A club shot: dark ceiling and floor inside the picture, so the blur next to it has as little detail.
    import sys
    sys.path.insert(0, 'app/multicam_engine')
    import multicam_edit as engine
    dark = tmp_path/'dark.mp4'
    scene = 'color=black:s=640x480:d=4:r=30[b];testsrc2=s=440x220:d=4:r=30[f];[b][f]overlay=100:130[out0]'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', scene, '-vf', engine.fit_filter(360, 640, blur=True),
                    '-c:v', 'libx264', '-preset', 'ultrafast', str(dark)], check=True)
    w, h, x, y = map(int, bars.detect(dark, 4, 360, 640).split(':'))
    # The 4:3 picture is rows 184-453: the cut stays inside it and keeps nearly all of it.
    assert w == 360 and y >= 184 and y + h <= 454 and h >= 255


def test_older_multicam_clips_are_looked_at_again_and_stood_up(monkeypatch):
    from app import db as dbmod, orientation
    folder = c.DATA/'uploads'/'side'
    folder.mkdir(parents=True)
    source = folder/'Night - 02 - 0m30s - Drop.mp4'
    source.write_bytes(b'video')
    with connect(True) as db:
        db.execute("INSERT INTO intake_batches(id,name,mode,created_at) VALUES('upload:side','Night · multicam','mix',?)", (time.time(),))
        db.execute("""INSERT INTO clips(id,name,source,created_at,status,caption,batch,turn,crop,media_version,width,height,duration)
            VALUES('s1',?,?,?,'ready','A caption.','upload:side',0,'',?,1080,1920,15)""", (source.name, str(source), time.time(), media.MEDIA_VERSION))
        db.execute("""INSERT INTO clips(id,name,source,created_at,status,caption,batch,turn,crop,media_version,width,height,duration)
            VALUES('s2','Other.mp4',?,?,'ready','A caption.','',0,'',?,1080,1920,15)""", (str(source), time.time(), media.MEDIA_VERSION))
        db.execute("DELETE FROM runtime WHERE key='multicam_shape_recheck_2'")
    dbmod.init()
    dbmod.init()  # only once
    with connect() as db:
        rows = {r['id']: (r['turn'], r['crop']) for r in db.execute('SELECT id,turn,crop FROM clips')}
    assert rows['s1'] == (None, None) and rows['s2'] == (0, '')
    monkeypatch.setattr(media, 'probe', lambda path: (15, 1080, 1920))
    monkeypatch.setattr(bars, 'detect', lambda *a: '')
    monkeypatch.setattr(orientation, 'detect', lambda path, duration, **k: (90, 'model'))
    assert media.check_bars() == 1
    with connect() as db:
        row = db.execute("SELECT turn,crop,media_version FROM clips WHERE id='s1'").fetchone()
    assert (row['turn'], row['crop'], row['media_version']) == (90, '', media.REBUILD_REQUESTED)
    assert media.check_bars() == 0


@needs_ffmpeg
def test_an_edit_cutting_between_4_3_and_16_9_cameras_loses_all_its_bars(tmp_path):
    import sys
    sys.path.insert(0, 'app/multicam_engine')
    import multicam_edit as engine
    fit = engine.fit_filter(360, 640, blur=True)
    mixed = tmp_path/'mixed.mp4'
    graph = (f'testsrc2=s=640x480:d=4:r=30,{fit}[a];testsrc=s=640x360:d=4:r=30,{fit}[b];'
             '[a]trim=0:1,setpts=PTS-STARTPTS[a1];[b]trim=0:1,setpts=PTS-STARTPTS[b1];'
             '[a1][b1]concat=n=2:v=1:a=0[out0]')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', graph, '-c:v', 'libx264', '-preset', 'ultrafast',
                    str(mixed)], check=True)
    w, h, x, y = map(int, bars.detect(mixed, 2, 360, 640).split(':'))
    # The 16:9 picture (rows 219-421) is the smaller one: cutting there leaves no fill in either shot.
    assert w == 360 and y >= 219 and y + h <= 422 and h >= 190
