"""What the posts teach the cutter.

Every multicam clip remembers how it was cut (a drop, a build-up into the drop, a groove; which cameras,
which one led, how long, which look). Once its Reel has had a day to settle, its engagement is compared
with the other posts on the same lane (grid posts with grid posts, Trials with Trials), so a Trial that
only reached strangers is never measured against the grid. Per kind of cut that gives a lift: 1.3 means
those clips do 30% better than usual. Few posts say little, so each lift is pulled toward 1 until there
are enough of them.

The cutter uses the lifts as weights the next time it chops a set, the planner lets weak kinds wait, and
the app says in plain words what is and isn't working.
"""
import json
import statistics
import time

PRIOR = 2          # posts' worth of "average" every lift starts from
MIN_POSTS = 3      # fewer than this and a kind isn't judged at all
WEAK, STRONG = 0.8, 1.2
KIND_NAMES = {'rise': 'Build-up and drop', 'drop': 'Drop', 'groove': 'Groove', 'build': 'Build-up',
              'breakdown': 'Breakdown', 'moment': 'Highlight'}


def camera_mix(shots):
    """[{camera, share}] from a clip's shot list, the most used camera first."""
    seconds = {}
    for s in shots or []:
        angle = s.get('angle')
        if not angle or angle == 'BLACK':
            continue
        seconds[angle] = seconds.get(angle, 0.0) + max(0.0, float(s.get('end_seconds', 0)) - float(s.get('start_seconds', 0)))
    total = sum(seconds.values()) or 1.0
    return [{'camera': k, 'share': round(v / total, 3)} for k, v in sorted(seconds.items(), key=lambda kv: -kv[1])]


def clip_cuts(db):
    """clip id -> how it was cut, for every clip a multicam edit made."""
    out = {}
    for row in db.execute('SELECT id,name,config,result,updated_at FROM multicam_jobs ORDER BY updated_at'):
        try:
            result = json.loads(row['result'] or '{}')
            config = json.loads(row['config'] or '{}')
        except ValueError:
            continue
        labels = {chr(65 + i): (cam.get('label') or f'Camera {chr(65 + i)}') for i, cam in enumerate(config.get('cameras') or [])}
        for clip in result.get('clips') or []:
            if not clip.get('id'):
                continue
            lead = clip.get('lead')
            cameras = clip.get('cameras') or ([{'camera': lead, 'share': None}] if lead else [])
            out[clip['id']] = {
                'edit': row['id'], 'set': row['name'], 'kind': clip.get('kind') or '', 'title': clip.get('title') or '',
                'bars': clip.get('bars'), 'duration': clip.get('duration'), 'look': clip.get('look') or '',
                'lead': lead, 'lead_label': labels.get(lead, f'Camera {lead}') if lead else '',
                'cameras': [{**c, 'label': labels.get(c['camera'], f"Camera {c['camera']}")} for c in cameras],
                'start': clip.get('start'), 'favourite': bool(clip.get('favourite')), 'bpm': result.get('bpm'),
            }
    return out


def length_bucket(seconds):
    if not seconds:
        return ''
    return 'up to 10 s' if seconds <= 10.5 else 'up to 20 s' if seconds <= 20.5 else 'up to 35 s' if seconds <= 35.5 else 'over 35 s'


def post_scores(db, now=None):
    """[(clip_id, lane, score)] for settled Reelflow posts: engagement relative to the lane's median."""
    now = now or time.time()
    rows = db.execute("""SELECT j.clip_id,j.lane,h.reach,h.views,h.likes,h.comments,h.saves,h.shares FROM jobs j
        JOIN history h ON h.media_id=j.media_id
        WHERE j.status='published' AND h.reach>0 AND h.metrics_at>h.timestamp+86400""").fetchall()
    raw = {}
    for r in rows:
        interactions = (r['likes'] or 0) + 2 * (r['comments'] or 0) + 3 * (r['saves'] or 0) + 3 * (r['shares'] or 0)
        watched = (r['views'] or 0) / r['reach']
        raw.setdefault(r['lane'], []).append((r['clip_id'], interactions / r['reach'] + 0.05 * min(watched, 5)))
    out = []
    for lane, items in raw.items():
        middle = statistics.median(v for _, v in items)
        if middle <= 0:
            continue  # nothing to compare against yet
        out.extend((cid, lane, v / middle) for cid, v in items)
    return out


def _lift(values):
    n = len(values)
    return (sum(values) + PRIOR) / (n + PRIOR), n


def report(db, now=None):
    """Lifts by kind, lead camera, length and look, the weights for the cutter, and advice in plain words."""
    cuts = clip_cuts(db)
    groups = {'kind': {}, 'lead': {}, 'length': {}, 'look': {}}
    for cid, lane, score in post_scores(db, now):
        cut = cuts.get(cid)
        if not cut:
            continue
        for facet, key in (('kind', cut['kind']), ('lead', cut['lead_label']), ('length', length_bucket(cut['duration'])),
                           ('look', cut['look'])):
            if key:
                groups[facet].setdefault(key, []).append(score)
    facets = {}
    for facet, keys in groups.items():
        facets[facet] = sorted(({'key': k, 'name': KIND_NAMES.get(k, k) if facet == 'kind' else k,
                                 'lift': round(_lift(v)[0], 3), 'posts': len(v)} for k, v in keys.items()),
                               key=lambda x: -x['lift'])
    weights = {f['key']: round(min(1.5, max(0.6, f['lift'])), 3) for f in facets['kind'] if f['posts'] >= MIN_POSTS}
    advice = []
    for f in facets['kind']:
        if f['posts'] < MIN_POSTS:
            continue
        pct = round(abs(f['lift'] - 1) * 100)
        if f['lift'] <= WEAK:
            advice.append({'tone': 'warn', 'text': f"{f['name']} clips do {pct}% worse than your usual post ({f['posts']} posted). "
                                                    "New edits cut fewer of them, and the queue lets them wait."})
        elif f['lift'] >= STRONG:
            advice.append({'tone': 'good', 'text': f"{f['name']} clips do {pct}% better than your usual post ({f['posts']} posted). "
                                                    "New edits cut more of them."})
    for facet, what in (('lead', 'led by'), ('length', '')):
        judged = [f for f in facets[facet] if f['posts'] >= MIN_POSTS]
        if len(judged) >= 2 and judged[0]['lift'] - judged[-1]['lift'] >= 0.3:
            best, worst = judged[0], judged[-1]
            if facet == 'lead':
                advice.append({'tone': 'info', 'text': f"Clips led by {best['name']} do {round((best['lift'] / worst['lift'] - 1) * 100)}% "
                                                        f"better than clips led by {worst['name']}."})
            else:
                advice.append({'tone': 'info', 'text': f"Clips {best['name']} long do {round((best['lift'] / worst['lift'] - 1) * 100)}% "
                                                        f"better than clips {worst['name']}."})
    return {'facets': facets, 'weights': weights, 'advice': advice, 'judged': sum(f['posts'] for f in facets['kind'])}


def weak_kinds(db, now=None):
    return {k for k, w in report(db, now)['weights'].items() if w <= WEAK}
