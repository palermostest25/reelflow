"""Song spacing at a glance: every song posted or planned around today, day by day, with repeats that
come too close flagged (the same song inside the song gap, the same clip inside the clip gap)."""
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from .db import settings
from .songs import groups as song_groups


def _label(clips):
    named = next((c['song'].strip() for c in clips if (c['song'] or '').strip()), '')
    if named:
        return named, True
    first = min(clips, key=lambda c: (c['created_at'] or 0, c['name']))
    name = first['name'].rsplit('.', 1)[0]
    return name, False


def timeline(db, now, back=21, ahead=28):
    s = settings(db)
    tz = ZoneInfo(s['timezone'])
    today = datetime.fromtimestamp(now, tz).date()
    start = today - timedelta(days=back)
    end = today + timedelta(days=ahead)
    lo = datetime.combine(start, datetime.min.time(), tz).timestamp()
    hi = datetime.combine(end + timedelta(days=1), datetime.min.time(), tz).timestamp()
    song_gap, clip_gap = int(s['song_gap_days']), int(s['min_gap_days'])
    keys = song_groups(db)
    clips = {r['id']: dict(r) for r in db.execute('SELECT id,name,song,created_at,disabled FROM clips')}
    members = {}
    for cid, key in keys.items():
        members.setdefault(key, []).append(clips[cid])
    rows = db.execute("""SELECT j.id,j.clip_id,j.lane,j.status,COALESCE(j.published_at,j.scheduled_at) AS at FROM jobs j
        JOIN clips c ON c.id=j.clip_id
        WHERE j.status NOT IN ('rejected','failed') AND COALESCE(j.published_at,j.scheduled_at) BETWEEN ? AND ?
        AND (j.status='published' OR c.disabled=0) ORDER BY at""", (lo - song_gap * 86400, hi)).fetchall()
    songs = {}
    for r in rows:
        key = keys.get(r['clip_id'], 'song:' + r['clip_id'])
        songs.setdefault(key, []).append({
            'job': r['id'], 'clip_id': r['clip_id'], 'name': clips.get(r['clip_id'], {}).get('name', ''),
            'lane': r['lane'], 'published': r['status'] == 'published', 'at': r['at'],
            'day': datetime.fromtimestamp(r['at'], tz).date(),
        })
    out, close_past, close_ahead, same_clip = [], 0, 0, 0
    for key, posts in songs.items():
        last_song, last_clip = None, {}
        for p in posts:
            p['close'] = bool(song_gap and last_song is not None and (p['day'] - last_song).days < song_gap)
            seen = last_clip.get(p['clip_id'])
            p['same_clip'] = bool(seen is not None and (p['day'] - seen).days < max(clip_gap, 1))
            last_song, last_clip[p['clip_id']] = p['day'], p['day']
        shown = [p for p in posts if start <= p['day'] <= end]
        if not shown:
            continue
        for p in shown:
            if p['close'] or p['same_clip']:
                if p['day'] < today or p['published']:
                    close_past += 1
                else:
                    close_ahead += 1
            same_clip += p['same_clip']
        group = members.get(key) or [clips[posts[0]['clip_id']]]
        label, named = _label(group)
        upcoming = [p['at'] for p in shown if not p['published'] and p['day'] >= today]
        out.append({
            'key': key, 'label': label, 'named': named, 'clips': len(group),
            'flagged': sum(1 for p in shown if p['close'] or p['same_clip']),
            'next': min(upcoming) if upcoming else None,
            'posts': [{**{k: v for k, v in p.items() if k != 'day'}, 'day': p['day'].isoformat()} for p in shown],
        })
    out.sort(key=lambda g: (-g['flagged'], -len(g['posts']), g['next'] or 9e12, g['label'].lower()))
    return {
        'start': start.isoformat(), 'end': end.isoformat(), 'today': today.isoformat(),
        'song_gap_days': song_gap, 'clip_gap_days': clip_gap, 'songs': out,
        'summary': {'songs': len(out), 'posts': sum(len(g['posts']) for g in out),
                    'close_past': close_past, 'close_ahead': close_ahead, 'same_clip': same_clip,
                    'library_songs': len(members)},
    }
