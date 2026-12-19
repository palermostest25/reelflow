"""Durable two-lane planner. Replans only unpinned pending jobs."""
import hashlib
import importlib
import math
import re
import time
from contextlib import nullcontext
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo
from . import config as c
from .db import connect, settings, event, route_allows
from .songs import groups as song_groups, song_artist, available as songs_available

ACTIVE = ('queued', 'retry')

def window_scores(db, tz, lane):
    # Mature, same-lane observations only. Smoothed by a neutral prior.
    scores = {}
    rows = db.execute('SELECT * FROM history WHERE origin=\'reelflow\' AND lane=? AND reach>0 AND metrics_at>timestamp+86400', (lane,)).fetchall()
    for r in rows:
        dt = datetime.fromtimestamp(r['timestamp'], tz)
        key = (dt.weekday(), dt.hour)
        interactions = sum(r[k] or 0 for k in ('likes', 'comments', 'saves', 'shares'))
        scores.setdefault(key, []).append(min(interactions / r['reach'], 1))
    return scores

def daily_limit(s, lane, interval=1):
    if lane == 'trial' and (not s['trials_enabled'] or s.get('trials_blocked')):
        return 0
    cap = s['main_per_day'] if lane == 'main' else s['trials_per_day']
    return min(cap, s['conserve_main_per_day'] if lane == 'main' else s['conserve_trials_per_day']) if interval > 1 else cap

def hours_for(db, s, day, lane, limit=None, *, scores=None):
    count = daily_limit(s, lane) if limit is None else limit
    if not count:
        return [], 'This destination is switched off'
    if scores is None:
        scores = window_scores(db, ZoneInfo(s['timezone']), lane)
    start, end = s['posting_start_hour'], s['posting_end_hour']
    baseline = max(start, min(end, int(s['schedule_hours'][day.weekday()])))
    candidates = list(range(start, end+1))
    # Deterministic exploration on 1/5 days; otherwise learn with shrinkage.
    explore = s['learn_timing'] and day.toordinal() % 5 == 0
    def score(h):
        vals = scores.get((day.weekday(), h), [])
        return (sum(vals) + .04 * 5) / (len(vals) + 5)
    observed = sum(len(v) for k, v in scores.items() if k[0] == day.weekday())
    learned = s['learn_timing'] and observed >= 5 and not explore
    best = max(candidates, key=lambda h: (score(h), h == baseline)) if learned else baseline
    if explore:
        best = candidates[(day.toordinal() // 5) % len(candidates)]
    reason = ('Learning from mature Reel engagement' if learned else 'Test window · audience timing still learning') if s['learn_timing'] else 'Your configured posting window'
    # Half-hour slots let a wide window support ten posts without bunching them up.
    candidates = [minute/60 for minute in range(start*60, end*60+1, 30)]
    picks = [best]
    while len(picks) < count:
        available = [h for h in candidates if all(abs(h-x) >= 1.5 for x in picks)]
        if not available:
            break
        picks.append(max(available, key=lambda h: (min(abs(h-x) for x in picks), score(int(h)), -h)))
    # A centred first pick can strand room at both ends; evenly spread if needed.
    if len(picks) < count:
        picks = [start + (end-start)*i/(count-1) for i in range(count)]
    return sorted(picks), reason

def conservation(s, main_count, now):
    days = max(0, (datetime.fromisoformat(s['drought_until']).date() - datetime.fromtimestamp(now, ZoneInfo(s['timezone'])).date()).days) if s['drought_until'] else 0
    if not s['conserve']:
        return 1
    cap = daily_limit(s, 'main') or daily_limit(s, 'trial')
    base_interval = max(1, int(s.get('main_every_days', 1))) if daily_limit(s, 'main') else 1
    needed = math.ceil(days / base_interval) * cap if days and cap else 0
    return s['conserve_every_days'] if cap and (main_count <= s['low_watermark'] or (needed and main_count < needed)) else 1

def runway_days(s, main_count, trial_count, interval):
    lane, count = ('main', main_count) if daily_limit(s, 'main') else ('trial', trial_count)
    cap = daily_limit(s, lane, interval)
    eff_interval = max(interval, int(s.get('main_every_days', 1))) if lane == 'main' else interval
    return math.ceil(count/cap)*eff_interval if cap else 0

LOOKAHEAD = 8
SONG_MEMORY = 4

def natural(name):
    return [(0,int(x),'') if x.isdigit() else (1,0,x.casefold()) for x in re.split(r'(\d+)',name)]

def running_order(pending, meta, seed, lane):
    """Target positions: mixed sets spread evenly through the queue; 'post next' sets lead, in order."""
    def fraction(key):
        return int(hashlib.sha256((seed+lane+key).encode()).hexdigest()[:12],16)/16**12
    by_batch = {}
    for j in pending:
        by_batch.setdefault(meta[j['clip_id']]['batch'],[]).append(j)
    position = {}
    leading = sorted((b for b in by_batch if meta[by_batch[b][0]['clip_id']]['mode']=='next'),
                     key=lambda b:(meta[by_batch[b][0]['clip_id']]['batch_at'],b))
    for rank,batch in enumerate(leading):
        for i,j in enumerate(sorted(by_batch[batch],key=lambda j:natural(meta[j['clip_id']]['name']))):
            position[j['id']] = -1000000 + rank*10000 + i
    for batch,members in by_batch.items():
        if batch in leading:
            continue
        offset = fraction('batch:'+batch)
        members.sort(key=lambda j:fraction(j['clip_id']))
        for i,j in enumerate(members):
            position[j['id']] = (i+offset)/len(members)
    return position

def candidates(pending, position, meta, recent_songs, last, recent_kinds=(), spacing=None, recent_batches=(), recent_artists=(), wanted=frozenset(), lane='main'):
    """Clips to try for the next slot, best first.

    1. Never repeat a song sooner than its share of the stock allows (up to five posts apart),
       and keep talking, behind-the-scenes and promo clips at least their configured gap apart.
    2. A song holding half of what is left goes whenever it may, or it would bunch up at the end.
    3. A set with a weekly amount that is behind its pace for the week goes first, so the amounts spread
       evenly through the week instead of bunching at the start.
    4. Near the front of the mix, prefer a different set (avoiding the last few sets), then a different artist, then a different scene.
    """
    ordered = sorted(pending,key=lambda j:position[j['id']])
    if ordered and position[ordered[0]['id']] < 0:
        return ordered  # A set the operator asked to post next keeps its order.
    remaining = {}
    for j in ordered:
        song = meta[j['clip_id']]['song']
        remaining[song] = remaining.get(song,0)+1
    total = len(ordered)
    last_seen = {song:len(recent_songs)-i for i,song in enumerate(recent_songs)}
    kind_seen = {kind:len(recent_kinds)-i for i,kind in enumerate(recent_kinds)}
    batch_window = list(recent_batches[-3:]) if recent_batches else ([last['batch']] if last.get('batch') else [])
    batch_recency = {b: len(batch_window) - i for i, b in enumerate(batch_window)}  # smaller = more recent
    artist_window = [a for a in recent_artists[-2:] if a]
    artist_recency = {a: len(artist_window) - i for i, a in enumerate(artist_window)}
    spacing = spacing or {}
    sets = {meta[j['clip_id']]['batch'] for j in ordered}
    artists = {meta[j['clip_id']].get('artist', '') for j in ordered if meta[j['clip_id']].get('artist')}
    front = {j['id'] for j in ordered[:LOOKAHEAD]}
    def key(j):
        m = meta[j['clip_id']]
        count = remaining[m['song']]
        need = min(SONG_MEMORY+1, max(2, total//count)) if len(remaining)>1 else 0
        too_soon = last_seen.get(m['song'],10**6) < need or kind_seen.get(m['kind'],10**6) < spacing.get(m['kind'],0)
        dominant = count*2 >= total+1
        if j['id'] in front:
            # Prefer batches not seen recently (0 = unseen in window, higher = seen more recently).
            batch_pen = (len(batch_window) + 1 - batch_recency[m['batch']]) if (len(sets) > 1 and m['batch'] in batch_recency) else 0
            artist = m.get('artist', '')
            artist_pen = (len(artist_window) + 1 - artist_recency[artist]) if (len(artists) > 1 and artist and artist in artist_recency) else 0
            local = (0, batch_pen, artist_pen,
                     bool(last.get('category')) and j['category']==last.get('category'), position[j['id']])
        else:
            local = (1, 0, 0, False, position[j['id']])
        # A kind of cut that does badly once posted (say, build-ups) waits behind the ones that work.
        # Grid posts (and their Shorts and TikToks) go to followers: a multicam clip with no drop in it (a
        # build-up that stops short, a breakdown) waits behind the ones that land a drop. Trials may test them.
        held_back = bool(m.get('weak')) or (lane == 'main' and bool(m.get('tease')))
        return (too_soon, not dominant, m['batch'] not in wanted, held_back, local)
    return sorted(ordered,key=key)

KIND_SQL = "COALESCE(NULLIF(c.kind,''),b.kind,'performance')"

def mix_for(s, kind):
    """(lanes, every) for a content type. DJ footage goes everywhere with no extra gap."""
    if kind == 'performance':
        return ('main','trial'), 0
    rule = {**c.DEFAULTS['content_mix'].get(kind,{'lanes':'both','every':3}), **(s.get('content_mix') or {}).get(kind,{})}
    lanes = {'both':('main','trial'),'main':('main',),'trial':('trial',)}.get(rule['lanes'],('main','trial'))
    return lanes, int(rule['every'])

def day_or_none(text):
    try:
        return date.fromisoformat(text) if text else None
    except ValueError:
        return None

def clip_meta(db):
    songs = song_groups(db)
    rows = db.execute('SELECT c.id,c.name,c.song,c.batch,COALESCE(b.mode,\'mix\') mode,COALESCE(b.created_at,c.created_at) batch_at,'
                      'b.main_per_week,b.trial_per_week,'
                      +KIND_SQL+' kind,c.post_on,c.post_at,c.not_before,c.not_after,c.audio_state,c.media_version,c.created_at FROM clips c LEFT JOIN intake_batches b ON b.id=c.batch').fetchall()
    listening = songs_available()
    now = time.time()
    try:
        from . import performance
        weak = performance.weak_kinds(db)
        cuts = {cid: cut['kind'] for cid, cut in performance.clip_cuts(db).items()}
    except Exception:
        weak, cuts = set(), {}
    return {r['id']:{'weak': cuts.get(r['id']) in weak, 'tease': cuts.get(r['id']) in ('build', 'breakdown'),'name':r['name'],'batch':r['batch'] or 'set:'+r['id'],'mode':r['mode'],'batch_at':r['batch_at'],
                     'quota':{'main':r['main_per_week'],'trial':r['trial_per_week']},
                     'song':songs.get(r['id'],r['id']),'artist':song_artist(r['song']),'kind':r['kind'],'post_on':day_or_none(r['post_on']),'post_at':r['post_at'],
                     'not_before':day_or_none(r['not_before']),'not_after':day_or_none(r['not_after']),
                     # A clip whose audio has not been checked yet could be a song that is already scheduled
                     # this week. Main posts wait for the check (it takes minutes); a stuck check never blocks for long.
                     'unheard':bool(listening and r['audio_state']==0 and (r['media_version'] or 0) > 0 and not (r['song'] or '').strip()
                                    and now-(r['created_at'] or 0) < 12*3600)}
            for r in rows}

def in_window(m, day):
    return not ((m['not_before'] and day < m['not_before']) or (m['not_after'] and day > m['not_after']))

def plan(now=None, *, db=None):
    import json
    now = now or time.time()
    with (connect(True) if db is None else nullcontext(db)) as db:
        s = settings(db)
        tz = ZoneInfo(s['timezone'])
        meta = clip_meta(db)
        routes = {r['clip_id']: set(json.loads(r['destinations'])) for r in db.execute('SELECT clip_id,destinations FROM clip_routes')}
        for r in db.execute('SELECT id,caption FROM clips WHERE status=\'ready\' AND disabled=0').fetchall():
            allowed = routes.get(r['id'])
            if allowed is not None and 'instagram' not in allowed:
                db.execute("DELETE FROM jobs WHERE clip_id=? AND status IN ('queued','retry','rejected') AND attempts=0 AND container_id IS NULL AND post_now_at IS NULL", (r['id'],))
                continue
            lanes, _ = mix_for(s, meta[r['id']]['kind'])
            for lane in lanes:
                db.execute('INSERT OR IGNORE INTO jobs(clip_id,lane,caption,approved) VALUES(?,?,?,?)', (r['id'], lane, r['caption'], int(not s['require_approval'])))
            for lane in {'main','trial'}-set(lanes):
                # This type no longer goes to this destination: drop untouched, never-attempted posts there.
                db.execute("""DELETE FROM jobs WHERE clip_id=? AND lane=? AND status IN ('queued','retry') AND pinned=0 AND caption_locked=0
                    AND attempts=0 AND container_id IS NULL AND post_now_at IS NULL""",(r['id'],lane))
        # An excluded clip never posts, so it must not keep a slot (it would show as overdue and leave a gap).
        db.execute("""UPDATE jobs SET scheduled_at=NULL,pinned=0,forced=0,reason='Excluded from posting'
            WHERE status IN ('queued','retry') AND post_now_at IS NULL AND scheduled_at IS NOT NULL
            AND clip_id IN (SELECT id FROM clips WHERE disabled=1)""")
        jobs = db.execute("SELECT j.*,c.created_at,c.category FROM jobs j JOIN clips c ON c.id=j.clip_id WHERE j.status IN ('queued','retry') AND c.disabled=0 AND c.status='ready'").fetchall()
        main_count = sum(j['lane'] == 'main' for j in jobs)
        trial_count = sum(j['lane'] == 'trial' for j in jobs)
        stock_count = main_count if daily_limit(s, 'main') else trial_count
        interval = conservation(s, stock_count, now)
        run_day = datetime.fromtimestamp(now, tz).date()
        seed = run_day.isoformat()
        spacing = {kind:mix_for(s,kind)[1] for kind in c.KINDS}
        # Track active/published timestamps per (clip_id, lane) in memory instead of querying inside the inner loop.
        lane_times = {}
        for r in db.execute("SELECT clip_id,lane,COALESCE(published_at,scheduled_at) AS at FROM jobs WHERE status NOT IN ('rejected','failed')"):
            lane_times[(r['clip_id'], r['lane'])] = r['at']
        # Recompute all flexible jobs so a new intake batch is mingled, never just appended.
        for lane in ('main', 'trial'):
            other_lane = 'trial' if lane == 'main' else 'main'
            other_enabled = daily_limit(s, other_lane)
            min_gap_sec = s['min_gap_days'] * 86400
            scores = window_scores(db, tz, lane)
            protected = {j['id'] for j in jobs if j['post_now_at'] or (j['scheduled_at'] and now-1800 <= j['scheduled_at'] <= now+1800)}
            pending = [j for j in jobs if j['lane'] == lane and not j['pinned'] and not j['held'] and j['id'] not in protected]
            if pending:
                db.executemany('UPDATE jobs SET scheduled_at=NULL WHERE id=?', [(j['id'],) for j in pending])
                for j in pending:
                    lane_times[(j['clip_id'], lane)] = None
            # Dated clips take their day first; everything else fills in around them.
            dated = [j for j in pending if meta[j['clip_id']]['post_on'] and lane in mix_for(s,meta[j['clip_id']]['kind'])[0]]
            dated_ids = {j['id'] for j in dated}
            pending = [j for j in pending if j['id'] not in dated_ids and lane in mix_for(s,meta[j['clip_id']]['kind'])[0]]
            dated_at = []
            song_days = {}
            # Weekly amounts per set (Monday to Sunday, account time zone).
            quotas = {}
            for m in meta.values():
                if m['quota'][lane] is not None:
                    quotas[m['batch']] = m['quota'][lane]
            week_counts = {}
            def week_of(d):
                return d - timedelta(days=d.weekday())
            def count_week(clip_id, at):
                if at is not None and clip_id in meta and meta[clip_id]['batch'] in quotas:
                    key = (meta[clip_id]['batch'], week_of(datetime.fromtimestamp(at, tz).date()))
                    week_counts[key] = week_counts.get(key, 0) + 1
            # A song never returns within the gap, on either lane: grid (with its Shorts and TikTok copies) and
            # Trial Reels both count, so the same track can't go out day after day under a different post type.
            song_gap = s['song_gap_days']
            def remember_song(clip_id, at):
                if song_gap and at is not None and clip_id in meta:
                    d = datetime.fromtimestamp(at, tz).date()
                    song_days.setdefault(meta[clip_id]['song'], set()).add(d)
            by_day = {}
            for j in sorted(dated,key=lambda j:(meta[j['clip_id']]['post_at'] or '99',meta[j['clip_id']]['name'])):
                by_day.setdefault(meta[j['clip_id']]['post_on'],[]).append(j)
            for when,group in by_day.items():
                day = datetime.combine(when, datetime.min.time(), tz)
                slots = hours_for(db, s, day, lane, max(len(group), daily_limit(s, lane) or 1), scores=scores)[0] or [s['schedule_hours'][when.weekday()]]
                free = iter(sorted(slots))
                for j in group:
                    at = meta[j['clip_id']]['post_at']
                    if at:
                        ts = day.replace(hour=int(at[:2]),minute=int(at[3:5])).timestamp()
                    else:
                        hour = next(free, slots[-1])
                        ts = day.replace(hour=int(hour), minute=round(hour%1*60)).timestamp()
                    db.execute('UPDATE jobs SET scheduled_at=?,reason=? WHERE id=?',(ts,'Dated · you chose '+when.strftime('%-d %b')+(' at '+at if at else ''),j['id']))
                    lane_times[(j['clip_id'], lane)] = ts
                    dated_at.append(ts)
                    remember_song(j['clip_id'], ts)
                    count_week(j['clip_id'], ts)
            cap = daily_limit(s, lane, interval)
            if not cap:
                continue
            # Post now is extra to the scheduled cadence, so its slot can be filled again.
            fixed = db.execute("SELECT clip_id,scheduled_at,published_at FROM jobs WHERE lane=? AND ((status='published' AND post_now_at IS NULL) OR (pinned=1 AND status IN ('queued','retry')) OR status IN ('processing','publishing','uncertain'))", (lane,)).fetchall()
            fixed = list(fixed) + [j for j in jobs if j['lane']==lane and j['id'] in protected and not j['pinned']]
            occupied = [r['published_at'] or r['scheduled_at'] for r in fixed if r['published_at'] or r['scheduled_at']] + dated_at
            occupied_by_day = {}
            for x in occupied:
                occupied_by_day.setdefault(datetime.fromtimestamp(x, tz).date(), []).append(x)
            for row in fixed:
                remember_song(row['clip_id'], row['published_at'] or row['scheduled_at'])
                count_week(row['clip_id'], row['published_at'] or row['scheduled_at'])
            # Manual publishes don't occupy a slot but viewers can still hear the song again.
            for row in db.execute("""SELECT clip_id,published_at FROM jobs
                WHERE lane=? AND status='published' AND post_now_at IS NOT NULL AND published_at>=?""",
                (lane, now-(song_gap+1)*86400)):
                remember_song(row['clip_id'], row['published_at'])
            # The other lane's songs count too. Grid posts are planned first, so the grid only works around
            # trials that can no longer move; trials then work around the whole new grid plan.
            for row in db.execute("""SELECT id,clip_id,status,pinned,post_now_at,COALESCE(published_at,scheduled_at) AS at FROM jobs
                WHERE lane=? AND status NOT IN ('rejected','failed') AND COALESCE(published_at,scheduled_at)>=?""",
                (other_lane, now-(song_gap+1)*86400)):
                if (lane == 'trial' or row['status'] not in ('queued','retry') or row['pinned'] or row['post_now_at']
                        or row['id'] in protected):
                    remember_song(row['clip_id'], row['at'])
            position = running_order(pending, meta, seed, lane)
            history = db.execute("""SELECT clip_id FROM jobs WHERE lane=? AND COALESCE(published_at,scheduled_at)<=?
                AND (status IN ('published','processing','publishing','uncertain') OR id IN (%s))
                ORDER BY COALESCE(published_at,scheduled_at) DESC LIMIT ?""" % ','.join('?'*len(protected)),
                (lane,now+1800,*protected,SONG_MEMORY)).fetchall()
            recent_songs = [meta[r['clip_id']]['song'] for r in reversed(history) if r['clip_id'] in meta]
            recent_kinds = [meta[r['clip_id']]['kind'] for r in reversed(history) if r['clip_id'] in meta]
            recent_batches = [meta[r['clip_id']]['batch'] for r in reversed(history) if r['clip_id'] in meta]
            recent_artists = [meta[r['clip_id']]['artist'] for r in reversed(history) if r['clip_id'] in meta and meta[r['clip_id']]['artist']]
            last = {'batch':meta[history[0]['clip_id']]['batch'] if history and history[0]['clip_id'] in meta else None,'category':None}
            lane_interval = max(interval, int(s.get('main_every_days', 1))) if lane == 'main' else interval
            for offset in range(366):
                if not pending:
                    break
                cur_date = run_day + timedelta(days=offset)
                if len(occupied_by_day.get(cur_date, ())) >= cap:
                    continue
                if lane_interval > 1 and any(0 < abs((cur_date - d).days) < lane_interval for d in occupied_by_day):
                    continue
                day = datetime.combine(cur_date, datetime.min.time(), tz)
                hours, reason = hours_for(db, s, day, lane, cap, scores=scores)
                near_ts = (occupied_by_day.get(cur_date - timedelta(days=1), [])
                           + occupied_by_day.get(cur_date, [])
                           + occupied_by_day.get(cur_date + timedelta(days=1), []))
                for hour in hours:
                    minute = round(hour*60)
                    ts = day.replace(hour=minute//60, minute=minute%60).timestamp()
                    if ts < now + 300 or not pending:
                        continue
                    if len(occupied_by_day.get(cur_date, ())) >= cap:
                        break
                    if any(abs(ts - x) < 5400 for x in near_ts):
                        continue
                    week = week_of(cur_date)
                    eligible = [j for j in pending if in_window(meta[j['clip_id']], cur_date) and
                                not (lane == 'main' and meta[j['clip_id']]['unheard']) and
                                (meta[j['clip_id']]['batch'] not in quotas or
                                 week_counts.get((meta[j['clip_id']]['batch'], week), 0) < quotas[meta[j['clip_id']]['batch']]) and
                                all(abs((cur_date-seen).days)>=song_gap for seen in song_days.get(meta[j['clip_id']]['song'], ()))]
                    elapsed = ((cur_date - week).days + 1) / 7
                    wanted = frozenset(b for b, n in quotas.items() if n and week_counts.get((b, week), 0) < n * elapsed)
                    for j in candidates(eligible, position, meta, recent_songs, last, recent_kinds, spacing, recent_batches, recent_artists, wanted, lane):
                        if other_enabled:
                            other_at = lane_times.get((j['clip_id'], other_lane))
                            if other_at is not None and abs(ts - other_at) < min_gap_sec:
                                continue
                        break
                    else:
                        continue
                    prefix = ('Footage conservation · every %s days. ' % lane_interval) if interval > 1 else ('Every %s days · ' % lane_interval) if lane_interval > 1 else ''
                    db.execute('UPDATE jobs SET scheduled_at=?,reason=? WHERE id=?', (ts, prefix + reason, j['id']))
                    lane_times[(j['clip_id'], lane)] = ts
                    occupied.append(ts)
                    occupied_by_day.setdefault(cur_date, []).append(ts)
                    near_ts.append(ts)
                    remember_song(j['clip_id'], ts)
                    count_week(j['clip_id'], ts)
                    recent_songs.append(meta[j['clip_id']]['song'])
                    recent_kinds.append(meta[j['clip_id']]['kind'])
                    recent_batches.append(meta[j['clip_id']]['batch'])
                    if meta[j['clip_id']]['artist']:
                        recent_artists.append(meta[j['clip_id']]['artist'])
                    last = {'batch':meta[j['clip_id']]['batch'],'category':j['category']}
                    pending.remove(j)
            for j in pending:
                m = meta[j['clip_id']]
                if quotas.get(m['batch']) == 0:
                    db.execute('UPDATE jobs SET reason=? WHERE id=?',('Its set is set to 0 a week. Change the amount in Footage › Sets & mixing.',j['id']))
                elif m['not_after'] and m['not_after'] < run_day:
                    db.execute('UPDATE jobs SET reason=? WHERE id=?',('Its posting window ended '+m['not_after'].strftime('%-d %b')+'. Change the dates or exclude the clip.',j['id']))
                elif m['not_before'] or m['not_after']:
                    db.execute('UPDATE jobs SET reason=? WHERE id=?',('Waiting for a free slot in its posting window.',j['id']))
        for module in ('youtube', 'tiktok'):
            try:
                importlib.import_module('.'+module, __package__).mirror(db, now)
            except Exception:
                pass  # Mirroring never holds up the Instagram plan.
        return {'interval': interval, 'main_remaining': main_count, 'stock_remaining': stock_count,
                'runway_days': runway_days(s, main_count, trial_count, interval), 'drought_target_days': max(0, (datetime.fromisoformat(s['drought_until']).date() - datetime.fromtimestamp(now,tz).date()).days) if s['drought_until'] else 0}
