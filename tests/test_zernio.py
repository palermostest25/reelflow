"""Zernio TikTok backend uses mock HTTP only; no live social posts."""
import json
import time
from urllib.parse import parse_qs, urlparse
import httpx
from fastapi.testclient import TestClient
from app import config as c, tiktok, zernio
from app.db import connect, secret, runtime
from app.main import app
from conftest import seed

ACCOUNT = '66b2e19d8c3f5a7e9d0b1c2d'
PROFILE = '66a1f0c2a4b9d3e8f1a2b3c4'
POST = '65f1c0a9e2b5af0012ab34cd'


def mock_zernio(monkeypatch, *, create_status='uploading'):
    calls = []
    def handler(request):
        calls.append(request)
        path = request.url.path
        if path.endswith('/accounts'):
            return httpx.Response(200, json={'accounts': [{'_id': ACCOUNT, 'platform': 'tiktok', 'username': 'trades',
                'displayName': 'TRADES', 'profileId': PROFILE, 'isActive': True}], 'pagination': {'nextCursor': None}})
        if path.endswith('/profiles'):
            return httpx.Response(200, json={'profiles': [{'_id': PROFILE, 'name': 'TRADES', 'isDefault': True}]})
        if path.endswith('/creator-info'):
            return httpx.Response(200, json={'creator': {'nickname': 'TRADES'}, 'privacyLevels': [{'value': 'PUBLIC_TO_EVERYONE'}],
                'postingLimits': {'maxVideoDurationSec': 600, 'interactionSettings': {
                    'allow_comment': {'enabled': True}, 'allow_duet': {'enabled': True}, 'allow_stitch': {'enabled': False}}}})
        if path.endswith('/connect/tiktok'):
            return httpx.Response(200, json={'authUrl': 'https://zernio.test/authorize'})
        if path.endswith('/media/presign'):
            return httpx.Response(200, json={'uploadUrl': 'https://storage.test/upload', 'publicUrl': 'https://media.zernio.test/clip.mp4'})
        if path == '/upload':
            return httpx.Response(200)
        if path.endswith('/posts') and request.method == 'POST':
            if create_status == 'timeout':
                raise httpx.ReadTimeout('simulated timeout')
            return httpx.Response(201 if create_status != 'failed' else 207, json={'post': {'_id': POST, 'status':
                'failed' if create_status == 'failed' else 'publishing', 'platforms': [{'platform': 'tiktok', 'status': create_status,
                'errorMessage': 'TikTok rejected it' if create_status == 'failed' else ''}]}})
        if path.endswith('/posts/'+POST):
            return httpx.Response(200, json={'post': {'_id': POST, 'status': 'published', 'platforms': [
                {'platform': 'tiktok', 'status': 'published', 'platformPostUrl': 'https://www.tiktok.com/@trades/video/123'}]}})
        return httpx.Response(404)
    original = httpx.Client
    monkeypatch.setattr(zernio.httpx, 'Client', lambda **kw: original(transport=httpx.MockTransport(handler), **kw))
    return calls


def setup_zernio(monkeypatch):
    calls = mock_zernio(monkeypatch)
    secret('zernio_api_key', 'test-only-replacement-key')
    with connect(True) as db:
        tiktok.save_preferences(db, tiktok.Preferences(paused=False, backend='zernio'))
    zernio.select(ACCOUNT)
    return calls


def test_key_is_encrypted_and_accounts_are_explicit(monkeypatch):
    mock_zernio(monkeypatch)
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        h = {'x-csrf-token': client.get('/api/state').json()['csrf']}
        response = client.put('/api/tiktok/zernio/key', headers=h, json={'api_key': 'test-only-replacement-key'})
        assert response.status_code == 200 and response.json()['zernio']['key_set']
        assert 'test-only-replacement-key' not in str(response.json())
        with connect() as db:
            stored = db.execute("SELECT value FROM secrets WHERE name='zernio_api_key'").fetchone()[0]
        assert 'test-only-replacement-key' not in stored
        accounts = client.get('/api/tiktok/zernio/accounts').json()['accounts']
        profiles = client.get('/api/tiktok/zernio/profiles').json()['profiles']
        assert profiles == [{'id':PROFILE,'name':'TRADES','default':True}]
        assert accounts[0]['id'] == ACCOUNT
        assert client.put('/api/tiktok/zernio/account', headers=h, json={'account_id': 'bad'}).status_code == 422
        assert client.put('/api/tiktok/zernio/account', headers=h, json={'account_id': ACCOUNT}).status_code == 200
        assert runtime('zernio_tiktok_account') == ACCOUNT


def test_connect_callback_requires_same_session_and_selects_account(monkeypatch):
    calls = mock_zernio(monkeypatch)
    secret('zernio_api_key', 'test-only-replacement-key')
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        h = {'x-csrf-token': client.get('/api/state').json()['csrf']}
        assert client.put('/api/tiktok/zernio/profile', headers=h, json={'profile_id': PROFILE}).status_code == 200
        start = client.get('/auth/zernio/start', follow_redirects=False)
        assert start.status_code == 307
        connect_call = next(r for r in calls if r.url.path.endswith('/connect/tiktok'))
        callback = parse_qs(connect_call.url.query.decode())['redirect_url'][0]
        nonce = parse_qs(urlparse(callback).query)['nonce'][0]
        assert client.get('/auth/zernio/callback?nonce=wrong&connected=tiktok&accountId='+ACCOUNT).status_code == 403
        start = client.get('/auth/zernio/start', follow_redirects=False)
        connect_call = [r for r in calls if r.url.path.endswith('/connect/tiktok')][-1]
        callback = parse_qs(connect_call.url.query.decode())['redirect_url'][0]
        nonce = parse_qs(urlparse(callback).query)['nonce'][0]
        done = client.get('/auth/zernio/callback?nonce='+nonce+'&connected=tiktok&accountId='+ACCOUNT, follow_redirects=False)
        assert done.status_code == 303 and runtime('zernio_tiktok_account') == ACCOUNT


def test_approval_publish_and_reconcile(monkeypatch):
    calls = setup_zernio(monkeypatch)
    clip_id = seed(1)[0]
    (c.DATA/'media'/(clip_id+'.mp4')).write_bytes(b'video bytes')
    with connect(True) as db:
        db.execute('UPDATE clips SET duration=20 WHERE id=?', (clip_id,))
        job_id = db.execute("INSERT INTO tiktok_jobs(clip_id,caption,status,scheduled_at,created_at) VALUES(?,'Caption','queued',?,?)",
            (clip_id,time.time()-10,time.time())).lastrowid
    assert not tiktok.publish_due()
    tiktok.approve([job_id], {'privacy': 'PUBLIC_TO_EVERYONE', 'comment': True})
    assert tiktok.publish_due()
    post_call = next(r for r in calls if r.url.path.endswith('/posts') and r.method == 'POST')
    body = json.loads(post_call.content)
    assert body['platforms'] == [{'platform': 'tiktok', 'accountId': ACCOUNT}]
    assert body['tiktokSettings']['content_preview_confirmed'] is True
    assert body['tiktokSettings']['express_consent_given'] is True
    assert body['tiktokSettings']['allow_stitch'] is False
    assert body['publishNow'] is True
    with connect(True) as db:
        row = db.execute('SELECT status,publish_id FROM tiktok_jobs WHERE id=?', (job_id,)).fetchone()
        assert tuple(row) == ('processing', POST)
        db.execute('UPDATE tiktok_jobs SET next_attempt=0 WHERE id=?', (job_id,))
    assert tiktok.publish_due()
    with connect() as db:
        row = db.execute('SELECT status,post_url FROM tiktok_jobs WHERE id=?', (job_id,)).fetchone()
        assert row['status'] == 'published' and row['post_url'].endswith('/123')
    assert len([r for r in calls if r.url.path.endswith('/posts') and r.method == 'POST']) == 1


def test_207_failure_and_account_change_revoke_approval(monkeypatch):
    calls = mock_zernio(monkeypatch, create_status='failed')
    secret('zernio_api_key', 'test-only-replacement-key')
    with connect(True) as db:
        tiktok.save_preferences(db, tiktok.Preferences(paused=False, backend='zernio'))
    zernio.select(ACCOUNT)
    clip_id = seed(1)[0]
    (c.DATA/'media'/(clip_id+'.mp4')).write_bytes(b'video bytes')
    with connect(True) as db:
        db.execute('UPDATE clips SET duration=20 WHERE id=?', (clip_id,))
        job_id = db.execute("INSERT INTO tiktok_jobs(clip_id,caption,status,scheduled_at,created_at) VALUES(?,'Caption','queued',?,?)",
            (clip_id,time.time()-10,time.time())).lastrowid
    tiktok.approve([job_id], {'privacy': 'PUBLIC_TO_EVERYONE'})
    tiktok.publish_due()
    with connect() as db:
        row = db.execute('SELECT status,error FROM tiktok_jobs WHERE id=?', (job_id,)).fetchone()
        assert row['status'] == 'failed' and 'rejected' in row['error']
    assert len([r for r in calls if r.url.path.endswith('/posts') and r.method == 'POST']) == 1
    zernio.select(ACCOUNT)
    with connect() as db:
        assert db.execute('SELECT approved FROM tiktok_jobs WHERE id=?', (job_id,)).fetchone()[0] == 0


def test_unknown_submission_is_held_to_avoid_duplicate(monkeypatch):
    calls = mock_zernio(monkeypatch, create_status='timeout')
    secret('zernio_api_key', 'test-only-replacement-key')
    with connect(True) as db:
        tiktok.save_preferences(db, tiktok.Preferences(paused=False, backend='zernio'))
    zernio.select(ACCOUNT)
    clip_id = seed(1)[0]
    (c.DATA/'media'/(clip_id+'.mp4')).write_bytes(b'video bytes')
    with connect(True) as db:
        db.execute('UPDATE clips SET duration=20 WHERE id=?', (clip_id,))
        job_id = db.execute("INSERT INTO tiktok_jobs(clip_id,caption,status,scheduled_at,created_at) VALUES(?,'Caption','queued',?,?)",
            (clip_id,time.time()-10,time.time())).lastrowid
    tiktok.approve([job_id], {'privacy': 'PUBLIC_TO_EVERYONE'})
    assert tiktok.publish_due()
    assert not tiktok.publish_due()
    with connect() as db:
        row = db.execute('SELECT status,error FROM tiktok_jobs WHERE id=?', (job_id,)).fetchone()
        assert row['status'] == 'failed' and 'Check Zernio before retrying' in row['error']
    assert len([r for r in calls if r.url.path.endswith('/posts') and r.method == 'POST']) == 1


def test_zernio_batch_approval_and_ntfy_alerts(monkeypatch):
    setup_zernio(monkeypatch)
    ids = seed(2)
    now = time.time()
    with connect(True) as db:
        job_ids = [
            db.execute("INSERT INTO tiktok_jobs(clip_id,caption,status,scheduled_at,created_at) VALUES(?,'Cap','queued',?,?)",
                       (cid, now + 600, now)).lastrowid
            for cid in ids
        ]
    tiktok.notify_waiting(now)
    with connect() as db:
        waiting_notice = db.execute("SELECT message,title FROM notices WHERE key LIKE 'tiktok-waiting:%'").fetchone()
    assert waiting_notice and '2 TikTok posts need your OK' in waiting_notice['message']
    tiktok.approve(job_ids, {'privacy': 'PUBLIC_TO_EVERYONE', 'comment': True})
    with connect() as db:
        approved = [r[0] for r in db.execute('SELECT approved FROM tiktok_jobs ORDER BY id').fetchall()]
    assert approved == [1, 1]
