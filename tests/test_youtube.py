import json
import time
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
from fastapi.testclient import TestClient

from app import config as c, media, youtube as yt
from app.db import connect, secret
from app.main import app


def test_connection_status_distinguishes_setup_pause_and_reconnect():
    with TestClient(app) as client:
        assert client.post('/api/login',json={'password':c.PASSWORD}).status_code==200
        def channel():
            return client.get('/api/state').json()['channels']['youtube']
        assert channel()['state']=='disconnected'
        with connect(True) as db:
            db.execute("INSERT INTO youtube_account VALUES(1,'test','Studio channel','')")
            secret('youtube_oauth',json.dumps({'refresh_token':'mock-refresh'}),db=db)
        assert channel()=={'name':'Studio channel','state':'paused'}
        with connect(True) as db:
            prefs = yt.Preferences(paused=False)
            db.execute("INSERT OR REPLACE INTO runtime VALUES('youtube_preferences',?)",(prefs.model_dump_json(),))
        assert channel()['state']=='connected'
        with connect(True) as db:
            db.execute("UPDATE youtube_account SET error='Sign in again' WHERE id=1")
        assert channel()=={'name':'Studio channel','state':'reconnect'}


def test_finished_sets_use_separate_folder_and_content_deduplication(monkeypatch):
    root = yt.set_folder()
    root.mkdir()
    (root/'Set One.mp4').write_bytes(b'finished set')
    (root/'Duplicate.mp4').write_bytes(b'finished set')
    (root/'Too short.mp4').write_bytes(b'short set')
    monkeypatch.setattr(media,'video_info',lambda path:(900 if path.name=='Too short.mp4' else 1500,1920,1080))
    now = time.time()
    previously_seen = root/'Set One.mp4'
    stat = previously_seen.stat()
    with connect(True) as db:
        db.execute('INSERT INTO files VALUES(?,?,?,?,1)',(str(previously_seen),stat.st_size,stat.st_mtime,now-86400))
    yt.scan_sets(now)
    assert media.scan(now+31)==0
    yt.scan_sets(now+31)
    yt.scan_sets(now+32)
    with connect() as db:
        assert db.execute('SELECT COUNT(*) FROM clips').fetchone()[0]==0
        assert {tuple(row) for row in db.execute('SELECT duration,status,visibility FROM youtube_jobs')}=={
            (1500,'queued','public'),(900,'invalid','public')}
        assert db.execute('SELECT COUNT(*) FROM youtube_jobs').fetchone()[0]==2


def test_upload_session_survives_lost_completion_response(monkeypatch):
    root = yt.set_folder()
    root.mkdir()
    path = root/'Set.mp4'
    path.write_bytes(b'upload')
    with connect(True) as db:
        job_id = yt.add_draft(db,yt.preferences(db),'set','set-key',path.name,1500,path=str(path))
        db.execute("UPDATE youtube_jobs SET status='queued',manual=1,scheduled_at=1 WHERE id=?",(job_id,))
        db.execute("INSERT INTO youtube_account VALUES(1,'channel','My channel','')")
        secret('youtube_oauth',json.dumps({'client_id':'client','client_secret':'secret','refresh_token':'refresh'}),db=db)
    requests = []
    location = 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=example'

    def mock(request):
        if request.url.host=='oauth2.googleapis.com':
            return httpx.Response(200,json={'access_token':'test-access'})
        requests.append((request.method,request.headers.get('Content-Range')))
        if request.method=='POST':
            assert json.loads(request.content)['status']['privacyStatus']=='public'
            return httpx.Response(200,headers={'Location':location})
        if request.headers['Content-Range']=='bytes 0-5/6':
            raise httpx.ReadError('lost completion response',request=request)
        assert request.headers['Content-Range']=='bytes */6'
        return httpx.Response(201,json={'id':'abcdefghijk','status':{'privacyStatus':'public'}})

    original = httpx.Client
    monkeypatch.setattr(yt.httpx,'Client',lambda **kwargs:original(transport=httpx.MockTransport(mock),**kwargs))
    assert yt.publish_due(time.time())
    assert secret('youtube_upload:'+str(job_id))==location
    with connect(True) as db:
        assert db.execute('SELECT status FROM youtube_jobs').fetchone()[0]=='uploading'
        db.execute('UPDATE youtube_jobs SET next_attempt=0')
    assert yt.publish_due(time.time())
    with connect() as db:
        assert tuple(db.execute('SELECT status,video_id,actual_visibility FROM youtube_jobs').fetchone())==(
            'uploaded','abcdefghijk','public')
    assert not secret('youtube_upload:'+str(job_id))
    assert requests==[('POST',None),('PUT','bytes 0-5/6'),('PUT','bytes */6')]


def test_queue_slots_follow_format_cadence_and_workspace_timezone():
    zone = ZoneInfo('Australia/Perth')
    now = datetime(2026,11,12,9,tzinfo=zone).timestamp()
    prefs = yt.Preferences(shorts_per_day=2,sets_every_days=7)
    with connect(True) as db:
        for kind,count in (('short',3),('set',2)):
            for i in range(count):
                yt.add_draft(db,prefs,kind,f'{kind}-{i}',f'{kind}-{i}.mp4',30,approve=True)
        yt.plan(db,prefs,now)
        shorts = [row[0] for row in db.execute("SELECT scheduled_at FROM youtube_jobs WHERE kind='short' ORDER BY id")]
        sets = [datetime.fromtimestamp(row[0],zone) for row in db.execute(
            "SELECT scheduled_at FROM youtube_jobs WHERE kind='set' ORDER BY id")]
    # Shorts never keep a schedule of their own: they only go out with a grid Reel (see mirror).
    assert shorts==[None,None,None]
    assert [(t.day,t.hour) for t in sets]==[(12,18),(19,18)]


def test_check_connection_detects_revoked_refresh_token_without_an_upload(monkeypatch):
    calls = []

    def mock(request):
        calls.append(request.url.path)
        return httpx.Response(400,json={'error':'invalid_grant','error_description':'private-provider-detail'})

    original = httpx.Client
    monkeypatch.setattr(yt.httpx,'Client',lambda **kwargs:original(transport=httpx.MockTransport(mock),**kwargs))
    with connect(True) as db:
        db.execute("INSERT INTO youtube_account VALUES(1,'channel','Studio channel','')")
        secret('youtube_oauth',json.dumps({'client_id':'client','client_secret':'secret','refresh_token':'refresh'}),db=db)
    with TestClient(app) as client:
        assert client.post('/api/login',json={'password':c.PASSWORD}).status_code==200
        headers = {'x-csrf-token':client.get('/api/state').json()['csrf']}
        response = client.post('/api/youtube/check-connection',headers=headers)
        assert response.status_code==409
        assert 'private-provider-detail' not in response.text
        assert client.get('/api/state').json()['channels']['youtube']['state']=='reconnect'
    assert calls==['/token']


def test_grid_sync_counts_blockers_and_preserves_held_shorts(monkeypatch):
    from conftest import seed

    ids = seed(5)
    linked, landscape, review, excluded, _ = ids
    at = time.time()+3600
    monkeypatch.setattr(media,'video_info',lambda path:(40,1080,1920))
    with connect(True) as db:
        db.execute("INSERT INTO runtime VALUES('youtube_preferences',?)", (yt.Preferences(landscape_mode='skip').model_dump_json(),))
        db.execute("INSERT INTO youtube_account VALUES(1,'channel','Studio channel','')")
        secret('youtube_oauth',json.dumps({'refresh_token':'refresh'}),db=db)
        db.execute('UPDATE clips SET width=1080,height=1920,duration=40,media_version=?',(media.MEDIA_VERSION,))
        db.execute('UPDATE clips SET width=1920,height=1080 WHERE id=?',(landscape,))
        db.executemany("INSERT INTO jobs(clip_id,lane,scheduled_at) VALUES(?,'main',?)",[(cid,at) for cid in ids])
        db.execute("INSERT INTO clip_routes VALUES(?,?)",(excluded,json.dumps(['instagram'])))
        yt.add_draft(db,yt.Preferences(auto_approve=False),'short',review,'Draft.mp4',40)
    (c.DATA/'media'/(linked+'.mp4')).write_bytes(b'ready')
    with TestClient(app) as client:
        assert client.post('/api/login',json={'password':c.PASSWORD}).status_code==200
        headers = {'x-csrf-token':client.get('/api/state').json()['csrf']}
        response = client.post('/api/youtube/sync-grid',headers=headers)
        # The draft made earlier for a clip on the grid is taken over: YouTube always matches the grid.
        assert response.json()=={'linked':2,'format':1,'excluded':1,'missing':1}
        with connect() as db:
            job = db.execute('SELECT * FROM youtube_jobs WHERE source_key=?',(linked,)).fetchone()
            assert job['scheduled_at']==at and job['status']=='queued'
            taken = db.execute('SELECT status,scheduled_at,mirror_of FROM youtube_jobs WHERE source_key=?',(review,)).fetchone()
            assert taken['status']=='queued' and taken['scheduled_at']==at and taken['mirror_of']
        # Holding the copy holds its grid Reel too: the three never drift apart.
        assert client.post(f'/api/youtube/jobs/{job["id"]}/action',json={'action':'hold'},headers=headers).status_code==200
        with connect() as db:
            held = db.execute('SELECT status,mirror_of,scheduled_at FROM youtube_jobs WHERE source_key=?',(linked,)).fetchone()
            assert tuple(held)==('draft',None,None)
            assert db.execute("SELECT held FROM jobs WHERE clip_id=? AND lane='main'",(linked,)).fetchone()[0]==1
        assert client.post('/api/youtube/sync-grid',headers=headers).json()=={'linked':1,'format':1,'excluded':1,'missing':1}
        # Approving it again gives the grid Reel back to the planner, and the Short follows it.
        approved = client.post('/api/youtube/jobs/approve-all', headers=headers)
        assert approved.status_code == 200 and approved.json()['approved'] == 1
        with connect() as db:
            assert db.execute("SELECT held FROM jobs WHERE clip_id=? AND lane='main'",(linked,)).fetchone()[0]==0
            back = db.execute('SELECT status,mirror_of FROM youtube_jobs WHERE source_key=?',(linked,)).fetchone()
            assert back['status']=='queued'


def test_horizontal_dj_clip_links_as_short_by_default(monkeypatch):
    from conftest import seed

    cid = seed(1)[0]
    at = time.time() + 3600
    monkeypatch.setattr(media, 'video_info', lambda path: (30.0, 1920, 1080))
    with connect(True) as db:
        db.execute("INSERT INTO youtube_account VALUES(1,'channel','Studio channel','')")
        secret('youtube_oauth', json.dumps({'refresh_token': 'refresh'}), db=db)
        db.execute('UPDATE clips SET width=1920,height=1080,duration=30,media_version=? WHERE id=?', (media.MEDIA_VERSION, cid))
        db.execute("INSERT INTO jobs(clip_id,lane,scheduled_at) VALUES(?,'main',?)", (cid, at))
    (c.DATA / 'media' / (cid + '.mp4')).write_bytes(b'horizontal mp4')
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        headers = {'x-csrf-token': client.get('/api/state').json()['csrf']}
        res = client.post('/api/youtube/sync-grid', headers=headers)
        assert res.status_code == 200 and res.json() == {'linked': 1}


def test_youtube_visibility_preference_updates_queued_jobs():
    with connect(True) as db:
        yt.add_draft(db, yt.Preferences(visibility='private'), 'short', 'clip-a', 'Clip A.mp4', 30, approve=True)
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        headers = {'x-csrf-token': client.get('/api/state').json()['csrf']}
        prefs = yt.Preferences(visibility='public').model_dump()
        res = client.put('/api/youtube/preferences', json=prefs, headers=headers)
        assert res.status_code == 200
        assert res.json()['updated_visibility'] == 1
        with connect() as db:
            assert db.execute('SELECT visibility FROM youtube_jobs').fetchone()[0] == 'public'


def test_unified_pause_and_timed_snooze_auto_resume():
    from app import tiktok as tt

    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        headers = {'x-csrf-token': client.get('/api/state').json()['csrf']}
        res = client.post('/api/pause', json={'scope': 'all', 'paused': True, 'days': 3}, headers=headers)
        assert res.status_code == 200
        body = res.json()
        assert body['paused'] is True and body['paused_until'] > time.time() + 2 * 86400
        st = client.get('/api/state').json()
        assert st['settings']['paused'] is True
        assert st['paused_until']['instagram'] > 0
        assert st['paused_until']['youtube'] > 0
        assert st['paused_until']['tiktok'] > 0

        # Simulate expired timed pause on YouTube and TikTok
        past = time.time() - 10
        with connect(True) as db:
            db.execute("INSERT OR REPLACE INTO runtime VALUES('youtube_preferences',?)",
                       (yt.preferences(db).model_copy(update={'paused': True, 'paused_until': past}).model_dump_json(),))
            db.execute("INSERT OR REPLACE INTO runtime VALUES('tiktok_preferences',?)",
                       (tt.preferences(db).model_copy(update={'paused': True, 'paused_until': past}).model_dump_json(),))
        yt.tick()
        tt.publish_due(time.time())
        with connect() as db:
            assert yt.preferences(db).paused is False and yt.preferences(db).paused_until == 0.0
            assert tt.preferences(db).paused is False and tt.preferences(db).paused_until == 0.0

        # Resume all via API
        res2 = client.post('/api/pause', json={'scope': 'all', 'paused': False}, headers=headers)
        assert res2.status_code == 200
        st2 = client.get('/api/state').json()
        assert st2['settings']['paused'] is False
        assert st2['paused_until'] == {'instagram': 0.0, 'youtube': 0.0, 'tiktok': 0.0}
