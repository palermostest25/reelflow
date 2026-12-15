"""Coordinate selected destinations for a prepared short video."""

import time

from fastapi import HTTPException

from . import config as c, media, schedule, tiktok, youtube
from .db import connect, event, secret, settings
from .worker import send_post_now


def get_clip(db, clip_id):
    clip = db.execute('SELECT * FROM clips WHERE id=?', (clip_id,)).fetchone()
    if not clip:
        raise HTTPException(404, 'Clip not found.')
    if clip['status'] != 'ready' or clip['disabled'] or clip['media_version'] < media.MEDIA_VERSION or not clip['caption'].strip():
        raise HTTPException(409, 'Finish preparing and captioning this footage before choosing destinations.')
    return clip


def instagram_post(db, clip, now):
    account = db.execute('SELECT expires_at FROM account WHERE id=1').fetchone()
    if c.DEMO or settings(db)['dry_run'] or not account or account['expires_at'] <= now or not c.PUBLIC_URL.startswith('https://'):
        raise HTTPException(409, 'Instagram is not ready for live posting. Check Dry run and its connection.')
    try:
        job_id = schedule.instagram_job(db, clip, 'main')
    except schedule.PlaceError as error:
        raise HTTPException(409, str(error)) from error
    job = db.execute('SELECT * FROM jobs WHERE id=?', (job_id,)).fetchone()
    if job['post_now_at'] or job['status'] == 'failed':
        raise HTTPException(409, 'Review the existing Instagram post before requesting another send.')
    db.execute('UPDATE jobs SET post_now_at=?,next_attempt=0,error=? WHERE id=?', (now, '', job_id))
    return job_id


def youtube_post(db, clip, duration, now):
    prefs = youtube.preferences(db)
    account = db.execute('SELECT error FROM youtube_account WHERE id=1').fetchone()
    if c.DEMO or not account or account['error'] or not youtube.credentials(db).get('refresh_token'):
        raise HTTPException(409, 'Connect YouTube before requesting an upload.')
    job_id = youtube.add_draft(db, prefs, 'short', clip['id'], clip['name'], duration, caption=clip['caption'])
    job = db.execute('SELECT status,manual,uploaded_bytes FROM youtube_jobs WHERE id=?', (job_id,)).fetchone()
    if job['status'] not in ('draft', 'queued', 'skipped') or job['manual'] or job['uploaded_bytes'] or secret(f'youtube_upload:{job_id}', db=db):
        raise HTTPException(409, 'Review the existing YouTube upload before requesting another send.')
    db.execute("""UPDATE youtube_jobs SET status='queued',manual=1,pinned=0,mirror_of=NULL,
        scheduled_at=?,next_attempt=0,error='' WHERE id=?""", (now, job_id))
    return job_id


def tiktok_post(db, clip, now):
    if c.DEMO or not tiktok.is_connected(db, now):
        raise HTTPException(409, 'Connect TikTok before requesting a post.')
    if not 3 <= clip['duration'] <= 600:
        raise HTTPException(422, 'TikTok accepts videos from 3 seconds to 10 minutes.')
    job_id = tiktok.add_job(db, clip)
    job = db.execute('SELECT status,publish_id FROM tiktok_jobs WHERE id=?', (job_id,)).fetchone()
    if job['status'] not in ('draft', 'queued', 'skipped') or job['publish_id']:
        raise HTTPException(409, 'Review the existing TikTok post before requesting another send.')
    prefs = tiktok.preferences(db)
    target = ''
    auto = prefs.auto_approve
    if auto and prefs.backend == 'zernio':
        row = db.execute("SELECT value FROM runtime WHERE key='zernio_tiktok_account'").fetchone()
        target = row[0] if row else ''
        if not target:
            auto = False
    if auto:
        db.execute("""UPDATE tiktok_jobs SET status='queued',scheduled_at=?,forced=1,mirror_of=NULL,
            privacy=?,allow_comment=?,allow_duet=?,allow_stitch=?,brand_own=0,brand_paid=0,
            approved=1,approved_at=?,backend=?,target_account=?,error='',attempts=0,next_attempt=0 WHERE id=?""",
            (now, prefs.default_privacy, int(prefs.allow_comment), int(prefs.allow_duet), int(prefs.allow_stitch),
             now, prefs.backend, target, job_id))
        return job_id, False
    db.execute("""UPDATE tiktok_jobs SET status='queued',scheduled_at=?,forced=1,mirror_of=NULL,
        approved=0,approved_at=NULL,error='',attempts=0,next_attempt=0 WHERE id=?""", (now, job_id))
    return job_id, True


def post_now(clip_id, chosen, background):
    duration = None
    if 'youtube' in chosen:
        with connect() as db:
            clip = get_clip(db, clip_id)
            landscape_mode = youtube.preferences(db).landscape_mode
        try:
            duration = youtube.short_info(clip, landscape_mode)
        except youtube.YouTubeError as error:
            raise HTTPException(422, str(error)) from error
    now = time.time()
    with connect(True) as db:
        clip = get_clip(db, clip_id)
        instagram_id = instagram_post(db, clip, now) if 'instagram' in chosen else None
        youtube_id = youtube_post(db, clip, duration, now) if 'youtube' in chosen else None
        tiktok_id, tiktok_review = tiktok_post(db, clip, now) if 'tiktok' in chosen else (None, False)
        event('Post now requested for '+', '.join(sorted(chosen))+'.', db=db)
    if instagram_id:
        background.add_task(send_post_now, instagram_id)
    if youtube_id:
        background.add_task(youtube.tick)
    if tiktok_id and not tiktok_review:
        background.add_task(tiktok.publish_due)
    return {'instagram_id':instagram_id,'youtube_id':youtube_id,'tiktok_id':tiktok_id,
            'tiktok_review_required':bool(tiktok_review)}
