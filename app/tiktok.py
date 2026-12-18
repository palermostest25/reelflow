"""TikTok: connect an account and post clips through the Content Posting API.

Like YouTube, every Instagram grid Reel can go to TikTok at the same time (on by default) and follows it
when it moves; posts dragged in by hand keep their own time. Videos are sent as file uploads in
chunks, so TikTok never needs to fetch from this server.

TikTok's Content Sharing Guidelines need the operator to see and confirm every post: the creator's
nickname, a privacy choice with no preset, interaction toggles that start off, commercial content
disclosure and the music usage consent. Posts therefore wait for approval in the TikTok review panel
(several can be approved at once with the same explicit choices). Apps TikTok has not audited can only
post privately (SELF_ONLY).
"""
import base64
import hashlib
import json
import math
import secrets
import time
from urllib.parse import urlencode
import httpx
from pydantic import BaseModel, ConfigDict, Field
from typing import Literal
from . import config as c, notifications
from .db import connect, secret, event, settings, route_allows

AUTH = 'https://www.tiktok.com/v2/auth/authorize/'
API = 'https://open.tiktokapis.com/v2'
SCOPE = 'user.info.basic,video.publish'
MIN_CHUNK, MAX_CHUNK = 5*1024*1024, 64*1024*1024
PRIVACY = ('SELF_ONLY', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'PUBLIC_TO_EVERYONE')


class Preferences(BaseModel):
    model_config = ConfigDict(extra='ignore', strict=True)  # Older saved preferences had preset privacy fields.
    paused: bool = True
    paused_until: float = Field(default=0.0, ge=0.0)
    mirror_grid: bool = True
    caption_suffix: str = Field(default='', max_length=300)
    backend: Literal['direct', 'zernio'] = 'direct'
    auto_approve: bool = True
    default_privacy: Literal['PUBLIC_TO_EVERYONE', 'FOLLOWER_OF_CREATOR', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'] = 'PUBLIC_TO_EVERYONE'
    allow_comment: bool = True
    allow_duet: bool = True
    allow_stitch: bool = True


class TikTokError(Exception):
    def __init__(self, message, retry=False):
        super().__init__(message)
        self.retry = retry


def preferences(db):
    row = db.execute("SELECT value FROM runtime WHERE key='tiktok_preferences'").fetchone()
    prefs = Preferences.model_validate_json(row[0]) if row else Preferences()
    return prefs.model_copy(update={'mirror_grid': True})  # TikTok always mirrors the Instagram grid.


def _auto_approve_pending(db, prefs):
    if not prefs.auto_approve:
        return
    target = ''
    if prefs.backend == 'zernio':
        row = db.execute("SELECT value FROM runtime WHERE key='zernio_tiktok_account'").fetchone()
        target = row[0] if row else ''
        if not target:
            return
    db.execute("""UPDATE tiktok_jobs SET privacy=?,allow_comment=?,allow_duet=?,allow_stitch=?,
        brand_own=0,brand_paid=0,approved=1,approved_at=?,backend=?,target_account=?
        WHERE approved=0 AND status IN ('queued','draft')""",
               (prefs.default_privacy, int(prefs.allow_comment), int(prefs.allow_duet), int(prefs.allow_stitch),
                time.time(), prefs.backend, target))


def save_preferences(db, prefs):
    old = preferences(db)
    db.execute("INSERT OR REPLACE INTO runtime VALUES('tiktok_preferences',?)", (prefs.model_dump_json(),))
    if old.backend != prefs.backend:
        db.execute("UPDATE tiktok_jobs SET approved=0,approved_at=NULL WHERE status IN ('queued','failed','draft')")
    if prefs.auto_approve:
        _auto_approve_pending(db, prefs)


def app_keys(db=None):
    return json.loads(secret('tiktok_app', db=db) or '{}')


def redirect_uri():
    return c.PUBLIC_URL+'/auth/tiktok/callback'


def authorization_url(client_key, state, verifier):
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b'=').decode()
    return AUTH+'?'+urlencode({'client_key': client_key, 'scope': SCOPE, 'response_type': 'code', 'redirect_uri': redirect_uri(),
                               'state': state, 'code_challenge': challenge, 'code_challenge_method': 'S256'})


def api_error(response):
    try:
        body = response.json()
    except ValueError:
        body = {}
    err = body.get('error') if isinstance(body.get('error'), dict) else body
    code = str(err.get('code') or err.get('error') or response.status_code)
    message = str(err.get('message') or err.get('error_description') or '')[:200]
    retry = response.status_code >= 500 or response.status_code == 429 or code in ('rate_limit_exceeded', 'internal_error')
    return TikTokError(f'TikTok refused the request ({code})' + (f': {message}' if message else '.'), retry)


def token_request(client, **form):
    keys = app_keys()
    response = client.post(API+'/oauth/token/', data={'client_key': keys.get('client_key', ''), 'client_secret': keys.get('client_secret', ''), **form},
                           headers={'Content-Type': 'application/x-www-form-urlencoded'})
    data = response.json() if response.content else {}
    if response.status_code >= 400 or data.get('error'):
        raise TikTokError('TikTok sign-in failed: ' + str(data.get('error_description') or data.get('error') or response.status_code)[:200])
    return data


def store_tokens(db, data, display=None):
    now = time.time()
    secret('tiktok_tokens', json.dumps({'access_token': data['access_token'], 'refresh_token': data['refresh_token']}), db=db)
    db.execute("""INSERT INTO tiktok_account(id,open_id,display_name,expires_at,refresh_expires_at,error) VALUES(1,?,?,?,?,'')
        ON CONFLICT(id) DO UPDATE SET open_id=excluded.open_id,display_name=COALESCE(excluded.display_name,tiktok_account.display_name),
        expires_at=excluded.expires_at,refresh_expires_at=excluded.refresh_expires_at,error=''""",
               (data.get('open_id', ''), display, now+data.get('expires_in', 86400), now+data.get('refresh_expires_in', 365*86400)))


def connect_account(code, verifier):
    with httpx.Client(timeout=45) as client:
        data = token_request(client, code=code, grant_type='authorization_code', redirect_uri=redirect_uri(), code_verifier=verifier)
        info = client.get(API+'/user/info/', params={'fields': 'open_id,display_name'},
                          headers={'Authorization': 'Bearer '+data['access_token']})
        name = (info.json().get('data', {}).get('user', {}) or {}).get('display_name') if info.status_code == 200 else None
    with connect(True) as db:
        store_tokens(db, data, name or 'TikTok account')
        event('Connected TikTok' + (f' ({name})' if name else '') + '. Posts are private until TikTok approves your app.', db=db)


def access_token():
    """A valid access token, refreshed when it is within an hour of expiring (they last a day)."""
    with connect() as db:
        account = db.execute('SELECT * FROM tiktok_account WHERE id=1').fetchone()
        tokens = json.loads(secret('tiktok_tokens', db=db) or '{}')
    if not account or not tokens:
        raise TikTokError('Connect TikTok in Settings.')
    if account['expires_at'] - time.time() > 3600:
        return tokens['access_token']
    with httpx.Client(timeout=45) as client:
        try:
            data = token_request(client, grant_type='refresh_token', refresh_token=tokens['refresh_token'])
        except TikTokError as exc:
            with connect(True) as db:
                db.execute("UPDATE tiktok_account SET error=? WHERE id=1", ('Reconnect TikTok: '+str(exc),))
            notifications.enqueue('tiktok-auth:'+time.strftime('%Y-%m-%d'), 'TikTok sign-in expired. Open Reelflow → Settings to reconnect TikTok. '+str(exc),
                                  title='Reelflow · TikTok needs reconnect', priority='high', tags='warning,key')
            raise
    with connect(True) as db:
        store_tokens(db, data)
    return data['access_token']


def disconnect():
    with connect(True) as db:
        db.execute('DELETE FROM tiktok_account')
        db.execute("DELETE FROM secrets WHERE name='tiktok_tokens'")
        db.execute("DELETE FROM tiktok_jobs WHERE status IN ('draft','queued') AND mirror_of IS NOT NULL")


def add_job(db, clip, at=None, mirror_of=None, forced=False):
    existing = db.execute('SELECT * FROM tiktok_jobs WHERE clip_id=?', (clip['id'],)).fetchone()
    if existing:
        return existing['id']
    prefs = preferences(db)
    target = ''
    auto = prefs.auto_approve
    if auto and prefs.backend == 'zernio':
        row = db.execute("SELECT value FROM runtime WHERE key='zernio_tiktok_account'").fetchone()
        target = row[0] if row else ''
        if not target:
            auto = False
    now = time.time()
    if auto:
        return db.execute("""INSERT INTO tiktok_jobs(clip_id,caption,status,scheduled_at,pinned,forced,mirror_of,created_at,
            privacy,allow_comment,allow_duet,allow_stitch,brand_own,brand_paid,approved,approved_at,backend,target_account)
            VALUES(?,?,'queued',?,1,?,?,?,?,?,?,?,0,0,1,?,?,?)""",
            (clip['id'], clip['caption'], at, int(forced), mirror_of, now,
             prefs.default_privacy, int(prefs.allow_comment), int(prefs.allow_duet), int(prefs.allow_stitch),
             now, prefs.backend, target)).lastrowid
    return db.execute("""INSERT INTO tiktok_jobs(clip_id,caption,status,scheduled_at,pinned,forced,mirror_of,created_at)
        VALUES(?,?,'queued',?,1,?,?,?)""", (clip['id'], clip['caption'], at, int(forced), mirror_of, now)).lastrowid


def is_connected(db, now=None):
    now = now or time.time()
    prefs = preferences(db)
    if prefs.backend == 'direct':
        row = db.execute("SELECT refresh_expires_at,error FROM tiktok_account WHERE id=1").fetchone()
        return bool(row and not row['error'] and row['refresh_expires_at'] > now)
    acct = db.execute("SELECT value FROM runtime WHERE key='zernio_tiktok_account'").fetchone()
    return bool(secret('zernio_api_key', db=db) and acct and acct[0])


def mirror_status(db, now):
    from collections import Counter
    counts = Counter()
    routes = {r['clip_id']: set(json.loads(r['destinations'])) for r in db.execute('SELECT clip_id,destinations FROM clip_routes')}
    posts = {r['clip_id']: r for r in db.execute('SELECT id,clip_id,mirror_of,status,approved FROM tiktok_jobs')}
    grid = db.execute("""SELECT j.id,j.clip_id,c.duration,c.status AS clip_status
        FROM jobs j JOIN clips c ON c.id=j.clip_id WHERE j.lane='main' AND c.disabled=0 AND j.held=0 AND j.post_now_at IS NULL
        AND j.status IN ('queued','retry','processing','publishing','published')
        AND COALESCE(j.published_at,j.scheduled_at) BETWEEN ? AND ?""", (now, now+30*86400)).fetchall()
    for job in grid:
        allowed = routes.get(job['clip_id'])
        if allowed is not None and 'tiktok' not in allowed:
            counts['excluded'] += 1
            continue
        post = posts.get(job['clip_id'])
        if post:
            if post['status'] == 'failed':
                counts['review'] += 1
            elif post['mirror_of'] == job['id'] and post['status'] in ('queued', 'processing'):
                counts['waiting' if not post['approved'] and post['status'] == 'queued' else 'linked'] += 1
            elif post['status'] == 'draft':
                counts['review'] += 1
            else:
                counts['separate'] += 1
        elif job['clip_status'] != 'ready':
            counts['preparing'] += 1
        elif not 3 <= (job['duration'] or 0) <= 600:
            counts['format'] += 1
        else:
            counts['awaiting_sync'] += 1
    return dict(counts)


def scan_clips(force=False, now=None):
    """Add ready clips to the TikTok queue (and mirror back to Instagram/YouTube when enabled)."""
    from . import media
    from datetime import datetime, time as wall_time, timedelta
    from zoneinfo import ZoneInfo
    now = now or time.time()
    with connect() as db:
        clips = db.execute("""SELECT c.* FROM clips c WHERE c.status='ready' AND c.disabled=0 AND c.media_version>=?
            AND c.duration >= 3 AND c.duration <= 600
            AND NOT EXISTS (SELECT 1 FROM tiktok_jobs WHERE clip_id=c.id)
            AND NOT EXISTS (SELECT 1 FROM clip_routes r WHERE r.clip_id=c.id
                AND NOT EXISTS(SELECT 1 FROM json_each(r.destinations) WHERE value='tiktok'))
            ORDER BY c.created_at DESC,c.id LIMIT ?""", (media.MEDIA_VERSION, 50 if force else 12)).fetchall()
    if not clips:
        return 0
    created = 0
    with connect(True) as db:
        ws = settings(db)
        zone = ZoneInfo(ws['timezone'])
        today = datetime.fromtimestamp(now, zone).date()
        existing = [datetime.fromtimestamp(r[0], zone).date() for r in db.execute(
            "SELECT COALESCE(published_at,scheduled_at) FROM tiktok_jobs WHERE COALESCE(published_at,scheduled_at) IS NOT NULL AND status!='skipped'")]
        used_days = set(existing)
        day_cursor = today
        for clip in clips:
            if not route_allows(db, clip['id'], 'tiktok'):
                continue
            if db.execute('SELECT 1 FROM tiktok_jobs WHERE clip_id=?', (clip['id'],)).fetchone():
                continue
            grid = db.execute("SELECT id,scheduled_at FROM jobs WHERE clip_id=? AND lane='main' AND status IN ('queued','retry') AND held=0 AND scheduled_at IS NOT NULL", (clip['id'],)).fetchone()
            if grid:
                add_job(db, clip, at=grid['scheduled_at'], mirror_of=grid['id'])
            else:
                while day_cursor in used_days:
                    day_cursor += timedelta(days=1)
                hour = int(ws['schedule_hours'][day_cursor.weekday()])
                slot = max(now + 600, datetime.combine(day_cursor, wall_time(hour), zone).timestamp())
                add_job(db, clip, at=slot)
                used_days.add(day_cursor)
            created += 1
        if created:
            event(f'Built {created} TikTok post{"s" if created != 1 else ""} from footage.', db=db)
    return created


def mirror(db, now, horizon=30*86400):
    """TikTok always mirrors the Instagram grid: a post beside every grid Reel, at the same time.

    A post made earlier for the same clip is taken over rather than duplicated, and a post no grid Reel
    matches goes back to drafts, so TikTok never keeps a schedule of its own.
    """
    stale = "DELETE FROM tiktok_jobs WHERE mirror_of IS NOT NULL AND forced=0 AND status IN ('draft','queued') AND publish_id IS NULL"
    prefs = preferences(db)
    connected = (db.execute("SELECT 1 FROM tiktok_account WHERE id=1 AND error=''").fetchone() if prefs.backend == 'direct'
                 else db.execute("SELECT 1 FROM runtime WHERE key='zernio_tiktok_account' AND value!=''").fetchone())
    if not connected:
        db.execute(stale)
        return
    if prefs.auto_approve:
        _auto_approve_pending(db, prefs)
    grid = db.execute("""SELECT j.id,j.clip_id,j.caption,j.status,COALESCE(j.published_at,j.scheduled_at) AS at,
        c.duration,c.caption AS clip_caption
        FROM jobs j JOIN clips c ON c.id=j.clip_id WHERE j.lane='main' AND c.disabled=0 AND j.held=0 AND j.post_now_at IS NULL
        AND j.status IN ('queued','retry','processing','publishing','published')
        AND COALESCE(j.published_at,j.scheduled_at) BETWEEN ? AND ?""", (now-86400, now+horizon)).fetchall()
    keep = {row[0] for row in db.execute("""SELECT t.id FROM tiktok_jobs t JOIN jobs j ON t.mirror_of=j.id
        WHERE j.post_now_at IS NOT NULL""")}
    routes = {r['clip_id']: set(json.loads(r['destinations'])) for r in db.execute('SELECT clip_id,destinations FROM clip_routes')}
    posts = {r['clip_id']: dict(r) for r in db.execute('SELECT id,clip_id,mirror_of,status,scheduled_at,forced,publish_id FROM tiktok_jobs')}
    grid_clips = set()
    for job in grid:
        allowed = routes.get(job['clip_id'])
        if allowed is not None and 'tiktok' not in allowed:
            continue
        grid_clips.add(job['clip_id'])
        post = posts.get(job['clip_id'])
        if post:
            sending_now = post['forced'] and post['status'] == 'queued' and (post['scheduled_at'] or 0) <= now+3600
            if (post['mirror_of'] != job['id'] and post['status'] in ('draft', 'queued') and post['publish_id'] is None
                    and job['status'] in ('queued', 'retry') and not sending_now):
                # Made before mirroring was enforced: it now follows the grid Reel.
                db.execute("UPDATE tiktok_jobs SET mirror_of=?,status='queued',forced=0,scheduled_at=?,error='' WHERE id=?",
                           (job['id'], job['at'], post['id']))
                keep.add(post['id'])
            elif post['mirror_of'] == job['id']:
                keep.add(post['id'])
                if post['status'] in ('draft', 'queued') and post['scheduled_at'] != job['at']:
                    db.execute("UPDATE tiktok_jobs SET scheduled_at=?,status='queued' WHERE id=?", (job['at'], post['id']))
            continue  # The clip already has its TikTok post.
        if job['status'] == 'published' and job['at'] < now-3600:
            continue
        if not 3 <= (job['duration'] or 0) <= 600:
            continue
        post_id = add_job(db, {'id': job['clip_id'], 'caption': job['caption'] or job['clip_caption']}, job['at'], job['id'])
        posts[job['clip_id']] = {'id': post_id, 'clip_id': job['clip_id'], 'mirror_of': job['id'], 'status': 'queued',
                                 'scheduled_at': job['at'], 'forced': 0, 'publish_id': None}
        keep.add(post_id)
    marks = ','.join('?'*len(keep))
    db.execute(stale + (f' AND id NOT IN ({marks})' if keep else ''), tuple(keep))
    upcoming = {r[0] for r in db.execute("""SELECT j.clip_id FROM jobs j JOIN clips c ON c.id=j.clip_id
        WHERE j.lane='main' AND j.status IN ('queued','retry') AND j.held=0 AND c.disabled=0""")}
    for post in posts.values():
        # Posts you placed or sent yourself (forced) keep their time. Others never keep a time of their own:
        # they wait for their grid Reel, or go back to drafts when the clip has none coming up.
        if (post['status'] == 'queued' and post['mirror_of'] is None and post['publish_id'] is None
                and not post['forced'] and post['clip_id'] not in grid_clips):
            if post['clip_id'] in upcoming:
                db.execute("UPDATE tiktok_jobs SET scheduled_at=NULL WHERE id=? AND scheduled_at IS NOT NULL", (post['id'],))
            else:
                db.execute("""UPDATE tiktok_jobs SET status='draft',forced=0,scheduled_at=NULL
                    WHERE id=? AND status='queued' AND mirror_of IS NULL AND publish_id IS NULL""", (post['id'],))


_creator = {'at': 0, 'data': None}

def creator_info(force=False):
    """The connected creator's nickname, allowed privacy options, disabled interactions and duration limit."""
    with connect() as db:
        backend = preferences(db).backend
    if backend == 'zernio':
        from . import zernio
        try:
            return zernio.creator_info()
        except zernio.ZernioError as exc:
            raise TikTokError(str(exc)) from exc
    if not force and _creator['data'] and time.time()-_creator['at'] < 60:
        return _creator['data']
    token = access_token()
    with httpx.Client(timeout=30) as client:
        response = client.post(API+'/post/publish/creator_info/query/', json={},
                               headers={'Authorization': 'Bearer '+token, 'Content-Type': 'application/json; charset=UTF-8'})
    data = response.json() if response.content else {}
    if response.status_code >= 400 or (data.get('error', {}).get('code') not in (None, 'ok')):
        raise api_error(response)
    info = data.get('data', {})
    clean = {'nickname': str(info.get('creator_nickname') or ''), 'username': str(info.get('creator_username') or ''),
             'avatar': str(info.get('creator_avatar_url') or ''),
             'privacy_options': [o for o in info.get('privacy_level_options') or [] if o in PRIVACY],
             'comment_disabled': bool(info.get('comment_disabled')), 'duet_disabled': bool(info.get('duet_disabled')),
             'stitch_disabled': bool(info.get('stitch_disabled')),
             'max_seconds': int(info.get('max_video_post_duration_sec') or 600)}
    _creator.update(at=time.time(), data=clean)
    return clean


def approve(job_ids, choices):
    """Record the operator's explicit choices for one or more TikTok posts."""
    privacy = choices.get('privacy')
    if privacy not in PRIVACY:
        raise TikTokError('Choose who can see the post.')
    own, paid = bool(choices.get('brand_own')), bool(choices.get('brand_paid'))
    disclose = bool(choices.get('disclose'))
    if disclose and not (own or paid):
        raise TikTokError('Choose Your brand, Branded content, or both, or turn off disclosure.')
    if disclose and paid and privacy == 'SELF_ONLY':
        raise TikTokError('Branded content can’t be private. Choose a wider audience.')
    info = creator_info()
    if info['privacy_options'] and privacy not in info['privacy_options']:
        raise TikTokError('That audience isn’t available for this account right now.')
    with connect(True) as db:
        prefs = preferences(db)
        target = ''
        if prefs.backend == 'zernio':
            target = db.execute("SELECT value FROM runtime WHERE key='zernio_tiktok_account'").fetchone()
            target = target[0] if target else ''
            if not target:
                raise TikTokError('Select a Zernio TikTok account before approving.')
        for job_id in job_ids:
            caption_text = choices.get('caption') if len(job_ids) == 1 and isinstance(choices.get('caption'), str) else None
            db.execute("""UPDATE tiktok_jobs SET privacy=?,allow_comment=?,allow_duet=?,allow_stitch=?,brand_own=?,brand_paid=?,
                approved=1,approved_at=?,caption=COALESCE(?,caption),backend=?,target_account=?,
                status=CASE WHEN status='failed' THEN 'queued' ELSE status END,
                error=CASE WHEN status='failed' THEN '' ELSE error END,
                publish_id=CASE WHEN status='failed' THEN NULL ELSE publish_id END,
                attempts=CASE WHEN status='failed' THEN 0 ELSE attempts END
                WHERE id=? AND status IN ('queued','draft','failed')""",
                       (privacy, int(bool(choices.get('comment')) and not info['comment_disabled']),
                        int(bool(choices.get('duet')) and not info['duet_disabled']),
                        int(bool(choices.get('stitch')) and not info['stitch_disabled']),
                        int(disclose and own), int(disclose and paid), time.time(),
                        caption_text[:2200] if caption_text is not None else None, prefs.backend, target, job_id))
        event(f'Approved {len(job_ids)} TikTok post{"s" if len(job_ids) != 1 else ""} for @{info["username"] or info["nickname"]}.', db=db)


def chunks(size):
    """TikTok's rules: up to 64 MB goes whole; larger files go in 64 MB pieces, the last one taking the rest."""
    if size <= MAX_CHUNK:
        return size, 1
    return MAX_CHUNK, size // MAX_CHUNK


def caption(prefs, text):
    return ((text or '').strip() + ('\n\n' + prefs.caption_suffix.strip() if prefs.caption_suffix.strip() else ''))[:2200]


def start_upload(job, prefs, token):
    path = c.DATA/'media'/(job['clip_id']+'.mp4')
    if not path.is_file():
        raise TikTokError('The clip export is missing. Rebuild it in the Footage library.')
    size = path.stat().st_size
    chunk, count = chunks(size)
    body = {'post_info': {'title': caption(prefs, job['caption']), 'privacy_level': job['privacy'],
                          'disable_comment': not job['allow_comment'], 'disable_duet': not job['allow_duet'],
                          'disable_stitch': not job['allow_stitch'],
                          'brand_organic_toggle': bool(job['brand_own']), 'brand_content_toggle': bool(job['brand_paid'])},
            'source_info': {'source': 'FILE_UPLOAD', 'video_size': size, 'chunk_size': chunk, 'total_chunk_count': count}}
    with httpx.Client(timeout=60) as client:
        response = client.post(API+'/post/publish/video/init/', json=body,
                               headers={'Authorization': 'Bearer '+token, 'Content-Type': 'application/json; charset=UTF-8'})
        data = response.json() if response.content else {}
        if response.status_code >= 400 or (data.get('error', {}).get('code') not in (None, 'ok')):
            raise api_error(response)
        upload_url, publish_id = data['data']['upload_url'], data['data']['publish_id']
        with path.open('rb') as stream:
            for index in range(count):
                start = index*chunk
                end = size if index == count-1 else start+chunk
                stream.seek(start)
                piece = stream.read(end-start)
                put = client.put(upload_url, content=piece, headers={'Content-Type': 'video/mp4',
                                 'Content-Range': f'bytes {start}-{end-1}/{size}', 'Content-Length': str(len(piece))}, timeout=300)
                if put.status_code not in (200, 201, 206):
                    raise TikTokError(f'TikTok stopped the upload (HTTP {put.status_code}).', retry=True)
    return publish_id


def check_status(publish_id, token):
    with httpx.Client(timeout=45) as client:
        response = client.post(API+'/post/publish/status/fetch/', json={'publish_id': publish_id},
                               headers={'Authorization': 'Bearer '+token, 'Content-Type': 'application/json; charset=UTF-8'})
    data = response.json() if response.content else {}
    if response.status_code >= 400:
        raise api_error(response)
    info = data.get('data', {})
    ids = info.get('publicaly_available_post_id') or info.get('publicly_available_post_id') or []
    return info.get('status'), str(info.get('fail_reason') or ''), str(ids[0]) if ids else ''


def publish_due(now=None):
    """One step per pass: start the next due upload, or check one that TikTok is processing."""
    now = now or time.time()
    with connect(True) as db:
        prefs = preferences(db)
        if prefs.paused and prefs.paused_until and now >= prefs.paused_until:
            prefs = prefs.model_copy(update={'paused': False, 'paused_until': 0.0})
            db.execute("INSERT OR REPLACE INTO runtime VALUES('tiktok_preferences',?)", (prefs.model_dump_json(),))
            event('TikTok timed pause ended — posting resumed automatically.', db=db)
        account = db.execute('SELECT * FROM tiktok_account WHERE id=1').fetchone()
        if c.DEMO:
            return False
        job = db.execute("""SELECT * FROM tiktok_jobs WHERE next_attempt<=? AND (status='processing'
            OR (status='published' AND backend='zernio' AND COALESCE(post_url,'')='' AND published_at>?)
            OR (status='queued' AND approved=1 AND scheduled_at<=? AND (?=0 OR forced=1)))
            ORDER BY status='processing' DESC,status='queued' DESC,scheduled_at LIMIT 1""",
                         (now, now-86400, now, int(prefs.paused))).fetchone()
    if not job:
        return False
    if job['backend'] == 'zernio':
        return publish_zernio(dict(job), prefs, now)
    if not account or account['error']:
        return False
    update = {}
    try:
        token = access_token()
        if job['status'] == 'queued':
            with connect() as db:
                clip = db.execute('SELECT status,disabled FROM clips WHERE id=?', (job['clip_id'],)).fetchone()
            if not clip or clip['disabled'] or clip['status'] != 'ready':
                raise TikTokError('The footage is excluded or not ready. Review it before retrying.')
            info = creator_info(force=True)
            with connect() as db:
                duration = db.execute('SELECT duration FROM clips WHERE id=?', (job['clip_id'],)).fetchone()[0]
            if duration > info['max_seconds']:
                raise TikTokError(f'This account can post videos up to {info["max_seconds"]} seconds on TikTok.')
            job_dict = dict(job)
            if info['privacy_options'] and job_dict['privacy'] not in info['privacy_options']:
                if prefs.auto_approve:
                    job_dict['privacy'] = info['privacy_options'][0]
                else:
                    raise TikTokError('The chosen audience is no longer available for this account. Approve the post again.')
            if prefs.auto_approve:
                job_dict['allow_comment'] = int(bool(job_dict['allow_comment']) and not info['comment_disabled'])
                job_dict['allow_duet'] = int(bool(job_dict['allow_duet']) and not info['duet_disabled'])
                job_dict['allow_stitch'] = int(bool(job_dict['allow_stitch']) and not info['stitch_disabled'])
            publish_id = start_upload(job_dict, prefs, token)
            update = {'status': 'processing', 'publish_id': publish_id, 'next_attempt': now+20, 'error': ''}
        else:
            status, reason, post_id = check_status(job['publish_id'], token)
            if status == 'PUBLISH_COMPLETE':
                update = {'status': 'published', 'post_id': post_id, 'published_at': now, 'error': ''}
                with connect(True) as db:
                    event('Posted to TikTok. It can take a few minutes to process before it shows on your profile.', db=db)
            elif status == 'FAILED':
                raise TikTokError('TikTok could not publish this video' + (f': {reason}' if reason else '.'))
            elif status == 'SEND_TO_USER_INBOX':
                update = {'status': 'published', 'error': 'Sent to your TikTok inbox to finish posting in the app.', 'published_at': now}
            else:
                update = {'next_attempt': now+30}
    except TikTokError as exc:
        attempts = job['attempts']+1
        update = {'attempts': attempts, 'error': str(exc)}
        if exc.retry and attempts < 6:
            update.update(next_attempt=now+min(3600, 60*2**attempts), status='queued' if job['status'] == 'queued' else job['status'])
        else:
            update['status'] = 'failed'
            with connect(True) as db:
                event('TikTok post failed: '+str(exc), 'error', db=db)
            notifications.enqueue('tiktok-fail:'+str(job['id']), 'TikTok post failed: '+str(exc),
                                  title='Reelflow · TikTok failed', priority='high', tags='warning,movie_camera')
    except httpx.HTTPError:
        update = {'attempts': job['attempts']+1, 'next_attempt': now+300, 'error': 'TikTok could not be reached. Retrying.'}
    with connect(True) as db:
        db.execute('UPDATE tiktok_jobs SET '+','.join(k+'=?' for k in update)+' WHERE id=?', (*update.values(), job['id']))
    return True


def notify_waiting(now=None):
    """Alert via ntfy if unapproved TikTok posts are due now or within the next 2 hours."""
    if c.DEMO:
        return
    now = now or time.time()
    with connect() as db:
        prefs = preferences(db)
        if prefs.paused:
            return
        connected = (db.execute("SELECT 1 FROM tiktok_account WHERE id=1 AND error=''").fetchone() if prefs.backend == 'direct'
                     else db.execute("SELECT 1 FROM runtime WHERE key='zernio_tiktok_account' AND value!=''").fetchone())
        if not connected:
            return
        waiting = db.execute("""SELECT COUNT(*) FROM tiktok_jobs
            WHERE status='queued' AND approved=0 AND scheduled_at IS NOT NULL AND scheduled_at<=?""", (now+7200,)).fetchone()[0]
    if waiting:
        day = time.strftime('%Y-%m-%d', time.gmtime(now))
        notifications.enqueue('tiktok-waiting:'+day,
                              f'{waiting} TikTok post{"s" if waiting != 1 else ""} need your OK before publishing. Open Reelflow → TikTok to approve.',
                              title='Reelflow · TikTok needs your OK', priority='default', tags='bell,movie_camera')


def state():
    with connect() as db:
        account = db.execute('SELECT display_name,expires_at,refresh_expires_at,error FROM tiktok_account WHERE id=1').fetchone()
        counts = dict(db.execute('SELECT status,COUNT(*) FROM tiktok_jobs GROUP BY status').fetchall())
        counts['waiting'] = db.execute("SELECT COUNT(*) FROM tiktok_jobs WHERE approved=0 AND status IN ('queued','failed')").fetchone()[0]
        prefs = preferences(db)
        zernio_set = bool(secret('zernio_api_key', db=db))
        selected = db.execute("SELECT value FROM runtime WHERE key='zernio_tiktok_account'").fetchone()
        label_row = db.execute("SELECT value FROM runtime WHERE key='zernio_tiktok_label'").fetchone()
        label = (label_row[0] if label_row and label_row[0] else None) or (selected[0] if selected and selected[0] else '')
        zernio_account = {'display_name': label, 'error': ''} if selected and selected[0] else None
        return {'app': bool(app_keys(db).get('client_key')), 'account': dict(account) if account else None,
                'zernio': {'key_set': zernio_set, 'selected_id': selected[0] if selected else '', 'label': label, 'profile_id':
                           (db.execute("SELECT value FROM runtime WHERE key='zernio_profile_id'").fetchone() or [''])[0]},
                'active_account': zernio_account if prefs.backend == 'zernio' else dict(account) if account else None,
                'preferences': prefs.model_dump(), 'counts': counts, 'redirect_uri': redirect_uri()}


def publish_zernio(job, prefs, now):
    from . import zernio
    try:
        if job['status'] in ('processing', 'published'):
            if not job['publish_id']:
                raise zernio.ZernioError('Zernio submission needs manual review before retrying.')
            post = zernio.reconcile(job)
        else:
            with connect() as db:
                clip = db.execute('SELECT status,disabled,duration FROM clips WHERE id=?', (job['clip_id'],)).fetchone()
            if not clip or clip['disabled'] or clip['status'] != 'ready':
                raise zernio.ZernioError('The footage is excluded or not ready. Review it before retrying.')
            info = creator_info(force=True)
            if clip['duration'] > info['max_seconds']:
                raise zernio.ZernioError(f'This account can post videos up to {info["max_seconds"]} seconds on TikTok.')
            if job['privacy'] not in info['privacy_options']:
                if prefs.auto_approve and info['privacy_options']:
                    job['privacy'] = info['privacy_options'][0]
                else:
                    raise zernio.ZernioError('TikTok posting choices changed. Review and approve this post again.')
            if prefs.auto_approve:
                job['allow_comment'] = int(bool(job['allow_comment']) and not info['comment_disabled'])
                job['allow_duet'] = int(bool(job['allow_duet']) and not info['duet_disabled'])
                job['allow_stitch'] = int(bool(job['allow_stitch']) and not info['stitch_disabled'])
            # Mark submission before the external POST; a crash cannot trigger a duplicate.
            with connect(True) as db:
                db.execute("UPDATE tiktok_jobs SET status='processing',error='Submitting via Zernio; check Zernio before retrying.' WHERE id=?", (job['id'],))
            post = zernio.publish(job, prefs)
        zernio.apply_post(job['id'], post, now)
    except zernio.ZernioError as exc:
        with connect(True) as db:
            if job['publish_id']:
                db.execute("UPDATE tiktok_jobs SET error=?,next_attempt=?,attempts=attempts+1 WHERE id=?",
                           (str(exc), now+600, job['id']))
            else:
                db.execute("UPDATE tiktok_jobs SET status='failed',error=?,attempts=attempts+1 WHERE id=?", (str(exc), job['id']))
                event('TikTok post needs attention via Zernio: '+str(exc), 'error', db=db)
        if not job['publish_id']:
            notifications.enqueue('tiktok-fail:'+str(job['id']), 'TikTok post needs attention via Zernio: '+str(exc),
                                  title='Reelflow · TikTok failed', priority='high', tags='warning,movie_camera')
    return True
