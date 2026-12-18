"""Hand scheduling: drag posts between days and destinations, hold them, or drop footage in.

A post placed by hand is pinned to its time and marked `forced`: it goes out even if that day is
already at its daily target, and the automatic planner fills the other days around it. Holding a
post takes it out of the schedule until it is placed again (or released back to the planner).
"""
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from . import media, youtube as yt, tiktok as tt
from .db import connect, settings, event, route_allows
from .planner import plan

LANES = ('main', 'trial', 'youtube', 'tiktok')
GAP = 90*60
EDITABLE = ('queued', 'retry', 'failed')


class PlaceError(ValueError):
    pass


def place_time(s, lane, day, after=None, before=None, now=None, short_hour=17):
    """A time on `day` (YYYY-MM-DD, account timezone) between the posts it was dropped between."""
    now = now or time.time()
    zone = ZoneInfo(s['timezone'])
    try:
        date = datetime.strptime(day, '%Y-%m-%d').date()
    except (TypeError, ValueError):
        raise PlaceError('Drop the post onto a day.') from None
    start = datetime.combine(date, datetime.min.time(), zone)
    first = start + timedelta(hours=s['posting_start_hour'])
    last = start + timedelta(hours=23, minutes=45)
    if (start + timedelta(days=1)).timestamp() <= now:
        raise PlaceError('That day has passed. Drop it on today or later.')
    if after and before:
        at = (after + before) / 2
    elif after:
        at = after + GAP if after + GAP <= last.timestamp() else (after + last.timestamp()) / 2
    elif before:
        at = before - GAP if before - GAP >= first.timestamp() else (before + first.timestamp()) / 2
    else:
        hour = short_hour if lane in ('youtube', 'tiktok') else s['schedule_hours'][date.weekday()] if lane == 'main' \
            else (s['posting_start_hour'] + s['posting_end_hour']) / 2
        at = (start + timedelta(minutes=round(hour*60))).timestamp()
    at = round(at / 300) * 300  # Five-minute steps read well in the schedule.
    at = min(max(at, start.timestamp()), (start + timedelta(days=1)).timestamp() - 300)
    if at < now + 300:
        at = now + 600  # Dropped on today after the slot has gone: as soon as is sensible.
    return at


def schedule_job(db, job_id, at):
    db.execute("""UPDATE jobs SET scheduled_at=?,pinned=1,forced=1,held=0,approved=1,
        status=CASE WHEN status='failed' THEN 'queued' ELSE status END,
        attempts=CASE WHEN status='failed' THEN 0 ELSE attempts END,
        error=CASE WHEN status='failed' THEN '' ELSE error END,next_attempt=0 WHERE id=?""", (at, job_id))


def instagram_job(db, clip, lane, caption=None):
    """The clip's post for this destination, created if it has none yet."""
    job = db.execute('SELECT * FROM jobs WHERE clip_id=? AND lane=?', (clip['id'], lane)).fetchone()
    if job:
        if job['status'] == 'published':
            raise PlaceError('This clip was already posted as a %s. Use Remove & repost in Published to post it again.'
                             % ('grid Reel' if lane == 'main' else 'Trial'))
        if job['status'] == 'rejected':
            db.execute("UPDATE jobs SET status='queued',container_id=NULL,error='',attempts=0 WHERE id=?", (job['id'],))
            return job['id']
        if job['status'] not in EDITABLE:
            raise PlaceError('This post is being published right now. Wait for it to finish.')
        return job['id']
    if clip['status'] != 'ready' or clip['disabled']:
        raise PlaceError('This clip is not ready to post yet. Wait for it to be prepared and captioned.')
    return db.execute('INSERT INTO jobs(clip_id,lane,caption,approved) VALUES(?,?,?,1)',
                      (clip['id'], lane, caption if caption is not None else clip['caption'])).lastrowid


def youtube_short(db, clip, at):
    short = db.execute("SELECT * FROM youtube_jobs WHERE kind='short' AND source_key=?", (clip['id'],)).fetchone()
    if short:
        if short['status'] in ('uploaded', 'uploading'):
            raise PlaceError('This clip is already on YouTube.')
        short_id = short['id']
    else:
        prefs = yt.preferences(db)
        try:
            duration = yt.short_info(clip, prefs.landscape_mode)
        except yt.YouTubeError as exc:
            raise PlaceError(str(exc)) from None
        short_id = yt.add_draft(db, prefs, 'short', clip['id'], clip['name'], duration, caption=clip['caption'])
    db.execute("""UPDATE youtube_jobs SET scheduled_at=?,status='queued',pinned=1,forced=1,mirror_of=NULL,error='',
        next_attempt=0 WHERE id=?""", (at, short_id))
    return short_id


def tiktok_post(db, clip, at):
    post = db.execute('SELECT * FROM tiktok_jobs WHERE clip_id=?', (clip['id'],)).fetchone()
    if post and post['status'] in ('published', 'processing'):
        raise PlaceError('This clip is already on TikTok.')
    if not 3 <= (clip['duration'] or 0) <= 600:
        raise PlaceError('TikTok takes videos from 3 seconds to 10 minutes.')
    post_id = post['id'] if post else tt.add_job(db, clip, at, forced=True)
    db.execute("UPDATE tiktok_jobs SET scheduled_at=?,status='queued',pinned=1,forced=1,mirror_of=NULL,error='',attempts=0,next_attempt=0 WHERE id=?",
               (at, post_id))
    return post_id


def sync_to_instagram_grid(db, clip, at, *, youtube_id=None, tiktok_id=None):
    """Keep equivalent posts linked in the reverse direction (YouTube/TikTok -> Instagram Grid + sibling)."""
    if not route_allows(db, clip['id'], 'instagram'):
        return None
    if clip['status'] != 'ready' or clip['disabled']:
        return None
    existing = db.execute("SELECT id,status FROM jobs WHERE clip_id=? AND lane='main'", (clip['id'],)).fetchone()
    if existing and existing['status'] not in (*EDITABLE, 'rejected'):
        return None
    try:
        ig_id = instagram_job(db, clip, 'main')
    except PlaceError:
        return None
    schedule_job(db, ig_id, at)
    if youtube_id:
        db.execute("UPDATE youtube_jobs SET mirror_of=?,pinned=1,scheduled_at=? WHERE id=? AND status='queued' AND manual=0",
                   (ig_id, at, youtube_id))
    if tiktok_id:
        db.execute("UPDATE tiktok_jobs SET mirror_of=?,scheduled_at=? WHERE id=? AND status='queued' AND publish_id IS NULL",
                   (ig_id, at, tiktok_id))
    return ig_id


def move_linked(db, grid_id, at):
    """Move pending copies together while preserving their approval and audience choices."""
    grid = db.execute("SELECT status,post_now_at FROM jobs WHERE id=? AND lane='main'",(grid_id,)).fetchone()
    if not grid or grid['status'] not in ('queued','retry') or grid['post_now_at']:
        return False
    db.execute('UPDATE jobs SET scheduled_at=?,pinned=1 WHERE id=?',(at,grid_id))
    db.execute("""UPDATE youtube_jobs SET scheduled_at=?,pinned=1 WHERE mirror_of=? AND status='queued'
        AND manual=0 AND uploaded_bytes=0 AND NOT EXISTS(
        SELECT 1 FROM secrets WHERE name='youtube_upload:'||youtube_jobs.id)""",(at,grid_id))
    db.execute("""UPDATE tiktok_jobs SET scheduled_at=? WHERE mirror_of=? AND status='queued'
        AND publish_id IS NULL""",(at,grid_id))
    return True


def follow_grid(db, clip, at):
    """YouTube and TikTok always mirror the Instagram grid, so a post placed on either one puts its clip on
    the grid at that time; the copies follow it there. A clip already posted to the grid can still go out
    on its own as a catch-up."""
    grid = db.execute("SELECT id,status,post_now_at FROM jobs WHERE clip_id=? AND lane='main'", (clip['id'],)).fetchone()
    if grid and grid['status'] == 'published':
        return None
    if grid and grid['status'] in ('queued', 'retry') and not grid['post_now_at']:
        schedule_job(db, grid['id'], at)
        return grid['id']
    ig_id = sync_to_instagram_grid(db, clip, at)
    if ig_id is None:
        raise PlaceError('YouTube and TikTok follow your Instagram grid, and this clip can’t go on the grid right now. '
                         'Check that it is ready, not excluded and allowed on Instagram.')
    return ig_id


def place(kind, item, lane, day, after=None, before=None, now=None, sync_linked=True):
    """Put a post (or a clip from the footage library) on a day in a destination.

    YouTube and TikTok are copies of the Instagram grid: moving any one of the three moves all of them."""
    if lane not in LANES:
        raise PlaceError('Choose a destination.')
    s = settings()
    now = now or time.time()
    with connect(True) as db:
        prefs = yt.preferences(db)
        at = place_time(s, lane, day, after, before, now, prefs.short_hour)
        source_job = None
        if kind == 'job':
            source_job = db.execute('SELECT * FROM jobs WHERE id=?', (int(item),)).fetchone()
            if not source_job:
                raise PlaceError('Post not found.')
            clip_id = source_job['clip_id']
        elif kind == 'youtube':
            short = db.execute('SELECT * FROM youtube_jobs WHERE id=?', (int(item),)).fetchone()
            if not short:
                raise PlaceError('YouTube post not found.')
            if short['status'] in ('uploaded', 'uploading'):
                raise PlaceError('This video is already on YouTube.')
            if short['kind'] != 'short':
                if lane != 'youtube':
                    raise PlaceError('Full sets only go to YouTube.')
                db.execute("""UPDATE youtube_jobs SET scheduled_at=?,status='queued',pinned=1,forced=1,mirror_of=NULL,error='',
                    next_attempt=0 WHERE id=?""", (at, short['id']))
                yt.plan(db, prefs, now)
                event('YouTube full set moved by hand.', db=db)
                return at
            if lane in ('youtube', 'tiktok') and short['mirror_of'] and short['status'] == 'queued' and move_linked(db, short['mirror_of'], at):
                event('Moved the grid Reel with its YouTube and TikTok copies.', db=db)
                plan(now, db=db)
                return at
            clip_id = short['source_key']
        elif kind == 'tiktok':
            post = db.execute('SELECT * FROM tiktok_jobs WHERE id=?', (int(item),)).fetchone()
            if not post:
                raise PlaceError('TikTok post not found.')
            if post['status'] in ('published', 'processing'):
                raise PlaceError('This clip is already on TikTok.')
            if lane in ('youtube', 'tiktok') and post['mirror_of'] and post['status'] == 'queued' and move_linked(db, post['mirror_of'], at):
                event('Moved the grid Reel with its YouTube and TikTok copies.', db=db)
                plan(now, db=db)
                return at
            clip_id = post['clip_id']
        elif kind == 'clip':
            clip_id = str(item)
        else:
            raise PlaceError('Unknown item.')
        clip = db.execute('SELECT * FROM clips WHERE id=?', (clip_id,)).fetchone()
        if not clip:
            raise PlaceError('Footage not found.')
        if lane in ('youtube', 'tiktok'):
            grid_id = follow_grid(db, clip, at)
            if grid_id is None:
                # Already on the grid: a late copy for this platform only.
                if lane == 'youtube':
                    youtube_short(db, clip, at)
                    yt.plan(db, prefs, now)
                else:
                    tiktok_post(db, clip, at)
            else:
                # Copies made earlier are taken over by the mirror at the grid time.
                db.execute("""UPDATE youtube_jobs SET status='queued',mirror_of=?,scheduled_at=?,pinned=1,forced=0
                    WHERE kind='short' AND source_key=? AND status IN ('draft','queued') AND manual=0 AND uploaded_bytes=0""",
                           (grid_id, at, clip['id']))
                db.execute("""UPDATE tiktok_jobs SET status='queued',mirror_of=?,scheduled_at=?,forced=0
                    WHERE clip_id=? AND status IN ('draft','queued') AND publish_id IS NULL""", (grid_id, at, clip['id']))
        else:
            if source_job is not None and source_job['lane'] == lane:
                if source_job['status'] not in EDITABLE:
                    raise PlaceError('This post is published or being published, so it stays where it is.')
                job_id = source_job['id']
            else:
                job_id = instagram_job(db, clip, lane, source_job['caption'] if source_job is not None else None)
                if source_job is not None and source_job['status'] in EDITABLE:
                    # Moving between destinations: the old post leaves the schedule.
                    db.execute('UPDATE jobs SET held=1,pinned=0,forced=0,scheduled_at=NULL WHERE id=?', (source_job['id'],))
            schedule_job(db, job_id, at)
            if lane == 'main':
                move_linked(db, job_id, at)
        event(f'{clip["name"]} placed by hand for ' + datetime.fromtimestamp(at, ZoneInfo(s['timezone'])).strftime('%a %-d %b %H:%M')
              + {'main': ' (grid, YouTube and TikTok)', 'trial': ' (Trial)', 'youtube': ' (grid, YouTube and TikTok)',
                 'tiktok': ' (grid, YouTube and TikTok)'}[lane] + '.', db=db)
    plan(now)
    return at


def hold(kind, item, sync_linked=True):
    """Take a post out of the schedule until it is placed again."""
    with connect(True) as db:
        if kind == 'job':
            if db.execute("""UPDATE jobs SET held=1,pinned=0,forced=0,scheduled_at=NULL
                WHERE id=? AND status IN ('queued','retry','failed')""", (int(item),)).rowcount != 1:
                raise PlaceError('Only upcoming posts can be held.')
        elif kind == 'youtube':
            row = db.execute("SELECT mirror_of,status FROM youtube_jobs WHERE id=?", (int(item),)).fetchone()
            if not row or row['status'] not in ('queued', 'failed', 'draft'):
                raise PlaceError('Only upcoming YouTube posts can be held.')
            db.execute("""UPDATE youtube_jobs SET status='draft',pinned=0,forced=0,mirror_of=NULL,scheduled_at=NULL
                WHERE id=? AND status IN ('queued','failed','draft')""", (int(item),))
            if row['mirror_of']:  # A copy can't wait while the grid Reel goes: hold all three.
                db.execute("""UPDATE jobs SET held=1,pinned=0,forced=0,scheduled_at=NULL
                    WHERE id=? AND status IN ('queued','retry','failed')""", (row['mirror_of'],))
        elif kind == 'tiktok':
            row = db.execute("SELECT mirror_of,status FROM tiktok_jobs WHERE id=?", (int(item),)).fetchone()
            if not row or row['status'] not in ('queued', 'failed', 'draft'):
                raise PlaceError('Only upcoming TikTok posts can be held.')
            db.execute("""UPDATE tiktok_jobs SET status='draft',forced=0,mirror_of=NULL,scheduled_at=NULL
                WHERE id=? AND status IN ('queued','failed','draft')""", (int(item),))
            if row['mirror_of']:  # A copy can't wait while the grid Reel goes: hold all three.
                db.execute("""UPDATE jobs SET held=1,pinned=0,forced=0,scheduled_at=NULL
                    WHERE id=? AND status IN ('queued','retry','failed')""", (row['mirror_of'],))
        else:
            raise PlaceError('Unknown item.')
        event('Post put on hold.', db=db)
    plan()


def release(kind, item):
    """Give a held post back to the automatic planner. A YouTube or TikTok copy brings its grid Reel back
    with it, since the three always go out together."""
    now = time.time()
    with connect(True) as db:
        if kind == 'job':
            db.execute('UPDATE jobs SET held=0,pinned=0,forced=0 WHERE id=?', (int(item),))
        elif kind == 'youtube':
            row = db.execute("SELECT kind,source_key FROM youtube_jobs WHERE id=? AND status='draft'", (int(item),)).fetchone()
            if not row:
                raise PlaceError('Only held YouTube posts can be released.')
            db.execute("UPDATE youtube_jobs SET status='queued',pinned=0,forced=0,scheduled_at=NULL WHERE id=?", (int(item),))
            if row['kind'] == 'short':
                db.execute("""UPDATE jobs SET held=0,pinned=0,forced=0 WHERE clip_id=? AND lane='main' AND held=1
                    AND status IN ('queued','retry')""", (row['source_key'],))
            yt.plan(db, yt.preferences(db), now)
        elif kind == 'tiktok':
            row = db.execute("SELECT clip_id FROM tiktok_jobs WHERE id=? AND status='draft'", (int(item),)).fetchone()
            if not row:
                raise PlaceError('Only held TikTok posts can be released.')
            db.execute("UPDATE tiktok_jobs SET status='queued',scheduled_at=NULL,forced=0 WHERE id=?", (int(item),))
            db.execute("""UPDATE jobs SET held=0,pinned=0,forced=0 WHERE clip_id=? AND lane='main' AND held=1
                AND status IN ('queued','retry')""", (row['clip_id'],))
        else:
            raise PlaceError('Unknown item.')
    plan(now)


def tray(query='', offset=0, limit=40):
    """Held posts, YouTube drafts and footage that can be dragged into the schedule."""
    with connect() as db:
        held = [dict(r) for r in db.execute("""SELECT j.id,j.clip_id,j.lane,j.caption,j.status,c.name FROM jobs j
            JOIN clips c ON c.id=j.clip_id WHERE j.held=1 AND j.status IN ('queued','retry','failed') AND c.disabled=0
            ORDER BY j.id DESC LIMIT 100""")]
        drafts = [dict(r) for r in db.execute("""SELECT id,kind,source_key,title,status FROM youtube_jobs
            WHERE status='draft' ORDER BY created_at DESC LIMIT 100""")]
        drafts += [{'id': r['id'], 'kind': 'tiktok', 'source_key': r['clip_id'], 'title': r['name'], 'status': 'draft'}
                   for r in db.execute("""SELECT t.id,t.clip_id,c.name FROM tiktok_jobs t JOIN clips c ON c.id=t.clip_id
                       WHERE t.status='draft' ORDER BY t.created_at DESC LIMIT 100""")]
        like = '%' + query.strip().replace('%', '') + '%'
        clips = [dict(r) for r in db.execute("""SELECT c.id,c.name,c.duration,c.width,c.height,c.caption,
            jm.status AS main, jt.status AS trial, y.status AS youtube, t.status AS tiktok
            FROM clips c
            LEFT JOIN jobs jm ON jm.clip_id=c.id AND jm.lane='main'
            LEFT JOIN jobs jt ON jt.clip_id=c.id AND jt.lane='trial'
            LEFT JOIN youtube_jobs y ON y.kind='short' AND y.source_key=c.id
            LEFT JOIN tiktok_jobs t ON t.clip_id=c.id
            WHERE c.status='ready' AND c.disabled=0 AND c.name LIKE ?
            ORDER BY (CASE WHEN jm.status='published' THEN 1 ELSE 0 END + CASE WHEN jt.status='published' THEN 1 ELSE 0 END), c.created_at DESC
            LIMIT ? OFFSET ?""", (like, limit, offset))]
        landscape_mode = yt.preferences(db).landscape_mode
    for clip in clips:
        clip['short_ok'] = yt.short_format(clip['duration'], clip['width'], clip['height'], landscape_mode)
    return {'held': held, 'drafts': drafts, 'footage': clips}
