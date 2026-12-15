"""Zernio account connection and TikTok publishing adapter.

Only the encrypted secrets table stores the API key. A post with an unknown
submission result is held for review instead of risking a duplicate upload.
"""
import re
import time
from urllib.parse import urlparse
import httpx
from .db import connect, secret, runtime, event

API = 'https://zernio.com/api/v1'
OID = re.compile(r'^[a-fA-F0-9]{24}$')


class ZernioError(Exception):
    pass


def key():
    value = secret('zernio_api_key')
    if not value:
        raise ZernioError('Save a Zernio API key in Settings first.')
    return value


def request(method, path, *, params=None, body=None, timeout=45):
    token = key()
    try:
        with httpx.Client(timeout=timeout) as client:
            response = client.request(method, API+path, params=params, json=body,
                                      headers={'Authorization': 'Bearer '+token})
    except httpx.HTTPError as exc:
        raise ZernioError('Zernio could not be reached. Check the connection.') from exc
    try:
        data = response.json()
    except ValueError:
        data = {}
    if response.status_code >= 400:
        message = str(data.get('error') or data.get('message') or 'Request failed') if isinstance(data, dict) else 'Request failed'
        raise ZernioError(f'Zernio HTTP {response.status_code}: '+message.replace(token, '[redacted]')[:220])
    if not isinstance(data, dict):
        raise ZernioError('Zernio returned an unexpected response.')
    return data


def accounts():
    result = []
    cursor = None
    while True:
        data = request('GET', '/accounts', params={'platform': 'tiktok', 'limit': 500, **({'cursor': cursor} if cursor else {})})
        for item in data.get('accounts', []):
            if item.get('platform') == 'tiktok':
                result.append({'id': item.get('_id') or item.get('id'), 'username': item.get('username') or '',
                               'display_name': item.get('displayName') or item.get('username') or 'TikTok account',
                               'profile_id': item.get('profileId') if isinstance(item.get('profileId'), str) else (item.get('profileId') or {}).get('_id'),
                               'active': bool(item.get('isActive', True))})
        cursor = (data.get('pagination') or {}).get('nextCursor')
        if not cursor:
            break
    return result


def profiles():
    """Return the accessible workspaces for the account connection picker."""
    data = request('GET', '/profiles')
    return [{'id': item.get('_id') or item.get('id'),
             'name': item.get('name') or 'Zernio profile',
             'default': bool(item.get('isDefault'))}
            for item in data.get('profiles', [])
            if OID.fullmatch(str(item.get('_id') or item.get('id') or ''))]


def selected():
    account_id = runtime('zernio_tiktok_account')
    if not account_id:
        return None
    # The account is revalidated at selection and again before publishing.
    return next((a for a in accounts() if a['id'] == account_id and a['active']), None)


def select(account_id):
    if account_id and not OID.fullmatch(account_id):
        raise ZernioError('Choose a TikTok account from the list.')
    match = next((a for a in accounts() if a['id'] == account_id and a['active']), None) if account_id else None
    if account_id and not match:
        raise ZernioError('That TikTok account is not connected to this Zernio key.')
    label = (('@' + match['username']) if match and match['username'] else (match['display_name'] if match else ''))
    with connect(True) as db:
        db.execute("INSERT OR REPLACE INTO runtime VALUES('zernio_tiktok_account',?)", (account_id,))
        db.execute("INSERT OR REPLACE INTO runtime VALUES('zernio_tiktok_label',?)", (label,))
        db.execute("UPDATE tiktok_jobs SET approved=0,approved_at=NULL WHERE status IN ('queued','failed','draft')")
    return account_id


def creator_info():
    account = selected()
    if not account:
        raise ZernioError('Select a connected Zernio TikTok account in Settings.')
    data = request('GET', f"/accounts/{account['id']}/tiktok/creator-info", params={'mediaType': 'video'})
    creator = data.get('creator') or {}
    limits = data.get('postingLimits') or {}
    interactions = limits.get('interactionSettings') or {}
    allowed = [p.get('value') for p in data.get('privacyLevels') or [] if isinstance(p, dict)]
    if not allowed:
        raise ZernioError('Zernio did not return the account’s privacy choices.')
    return {'nickname': creator.get('nickname') or account['display_name'], 'username': account['username'],
            'avatar': creator.get('avatarUrl') or '',
            'can_post_more': bool(creator.get('canPostMore', True)),
            'privacy_options': allowed,
            'comment_disabled': not (interactions.get('allow_comment') or {}).get('enabled', False),
            'duet_disabled': not (interactions.get('allow_duet') or {}).get('enabled', False),
            'stitch_disabled': not (interactions.get('allow_stitch') or {}).get('enabled', False),
            'max_seconds': int(limits.get('maxVideoDurationSec') or 600)}


def connect_url(profile_id, redirect_url):
    if not OID.fullmatch(profile_id):
        raise ZernioError('Enter a valid Zernio profile ID.')
    data = request('GET', '/connect/tiktok', params={'profileId': profile_id, 'redirect_url': redirect_url, 'scopes': 'posting'})
    url = data.get('authUrl', '')
    if not url.startswith('https://'):
        raise ZernioError('Zernio did not return a secure connection link.')
    return url


def publish(job, prefs):
    """Upload the local export, then create one immediate post with recorded consent."""
    from . import config as c
    account = selected()
    if not account or account['id'] != job['target_account']:
        raise ZernioError('The selected Zernio account changed. Review and approve this post again.')
    path = c.DATA / 'media' / (job['clip_id'] + '.mp4')
    if not path.is_file():
        raise ZernioError('The clip export is missing. Rebuild it in the Footage library.')
    size = path.stat().st_size
    if not 0 < size <= 4*1024**3:
        raise ZernioError('TikTok videos must be between 1 byte and 4 GB.')
    upload = request('POST', '/media/presign', body={'filename': job['clip_id']+'.mp4', 'contentType': 'video/mp4', 'size': size})
    upload_url, public_url = upload.get('uploadUrl'), upload.get('publicUrl')
    if not upload_url or not public_url:
        raise ZernioError('Zernio did not return an upload URL.')
    try:
        with path.open('rb') as stream, httpx.Client(timeout=300) as client:
            response = client.put(upload_url, content=stream, headers={'Content-Type': 'video/mp4'})
            response.raise_for_status()
    except httpx.HTTPError as exc:
        raise ZernioError('Zernio media upload failed. Review before retrying.') from exc
    from .tiktok import caption
    settings = {'privacy_level': job['privacy'], 'allow_comment': bool(job['allow_comment']),
                'allow_duet': bool(job['allow_duet']), 'allow_stitch': bool(job['allow_stitch']),
                'media_type': 'video',
                'content_preview_confirmed': True, 'express_consent_given': True,
                'commercialContentType': 'brand_content' if job['brand_paid'] else 'brand_organic' if job['brand_own'] else 'none'}
    if job['brand_paid'] and job['brand_own']:
        settings['isBrandOrganicPost'] = True
    body = {'content': caption(prefs, job['caption']), 'mediaItems': [{'type': 'video', 'url': public_url}],
            'platforms': [{'platform': 'tiktok', 'accountId': account['id']}], 'tiktokSettings': settings,
            'publishNow': True}
    # Unknown POST outcomes are never retried automatically: a post might exist.
    try:
        data = request('POST', '/posts', body=body, timeout=120)
    except ZernioError as exc:
        raise ZernioError(str(exc)+' Check Zernio before retrying to avoid a duplicate.') from exc
    post = data.get('post') or {}
    post_id = post.get('_id')
    if not post_id:
        raise ZernioError('Zernio returned no post ID. Check Zernio before retrying.')
    return post


def reconcile(job):
    data = request('GET', '/posts/'+job['publish_id'])
    return data.get('post') or {}


def apply_post(job_id, post, now=None):
    now = now or time.time()
    entries = [p for p in post.get('platforms') or [] if p.get('platform') == 'tiktok']
    entry = entries[0] if entries else {}
    status = entry.get('status') or post.get('status')
    post_url = entry.get('platformPostUrl') or ''
    parsed = urlparse(post_url)
    if parsed.scheme != 'https' or parsed.hostname not in ('tiktok.com', 'www.tiktok.com'):
        post_url = ''
    error = str(entry.get('errorMessage') or '')[:220]
    update = {'publish_id': post.get('_id'), 'next_attempt': now+600, 'error': error}
    if post_url:
        update['post_url'] = post_url
    if status == 'published':
        update.update(status='published', error='')
    elif status == 'failed' or post.get('status') == 'failed':
        update.update(status='failed', error=error or 'Zernio could not publish this post.')
    else:
        update['status'] = 'processing'
    with connect(True) as db:
        if status == 'published':
            db.execute('UPDATE tiktok_jobs SET published_at=COALESCE(published_at,?) WHERE id=?', (now, job_id))
        db.execute('UPDATE tiktok_jobs SET '+','.join(k+'=?' for k in update)+' WHERE id=?', (*update.values(), job_id))
        if update['status'] == 'failed':
            event('TikTok post failed via Zernio: '+update['error'], 'error', db=db)
    if update['status'] == 'failed':
        from . import notifications
        notifications.enqueue('tiktok-fail:'+str(job_id), 'TikTok post failed via Zernio: '+update['error'],
                              title='Reelflow · TikTok failed', priority='high', tags='warning,movie_camera')
    return update
