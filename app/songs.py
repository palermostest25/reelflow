"""Recognise clips that carry the same song, so the planner can spread them out.

Audio fingerprints come from Chromaprint (the AcoustID fingerprinter, built into
FFmpeg). Two clips match when a stretch of their fingerprints lines up at some time
offset: the same recording, or a repeated loop or chorus of the same track.
Clips with near-identical audio (duplicates or encompassed sub-clips) are
automatically deduplicated so the same moment is never posted twice.
Shazam (via shazamio) also identifies actual track names ("Artist — Title") so
different parts or mixes of the same song are grouped and spaced out automatically.
An operator's song name always wins over audio matching.
"""
import asyncio
import re
import subprocess
import time
import numpy as np
from . import config as c
from .db import connect, event

FP_SECONDS = 120          # Enough audio to cover a clip without scanning long sets.
CLOSE_BITS = 6            # Per-frame bit errors (of 32) that still count as the same audio.
MIN_RUN = 40              # ~5 s of aligned frames.
MIN_SHARE = .25           # ...and at least a quarter of the overlap.
MIN_FRAMES = 16           # ~2 s: shorter audio cannot be compared reliably.
IDENTICAL_SHARE = .80     # >= 80% aligned overlap of the shorter clip = identical audio duplicate.
PENDING, DONE, NO_AUDIO, RECOGNIZED = 0, 1, 2, 3

_available = None
def available():
    """Chromaprint ships with Debian's FFmpeg; a custom build may leave it out."""
    global _available
    if _available is None:
        try:
            muxers = subprocess.run(['ffmpeg','-hide_banner','-muxers'],capture_output=True,timeout=20).stdout
            _available = b'chromaprint' in muxers
        except (OSError, subprocess.TimeoutExpired):
            _available = False
    return _available

def fingerprint(path):
    """Raw Chromaprint values (~8 per second), or None when the clip has no usable audio."""
    try:
        result = subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-i',str(path),'-vn','-map','0:a:0?',
                                 '-t',str(FP_SECONDS),'-ac','1','-f','chromaprint','-fp_format','raw','-'],
                                capture_output=True,timeout=120)
    except (OSError, subprocess.TimeoutExpired):
        return None
    data = result.stdout[:len(result.stdout)//4*4]
    if result.returncode or len(data) < 4*MIN_FRAMES:
        return None
    values = np.frombuffer(data,dtype='<u4')
    # Silence fingerprints as a constant; it is not a song.
    return values if len(np.unique(values)) > 8 else None

_MIX_SUFFIX = re.compile(
    r'\s*[\(\[]\s*[^)\]]*\b(?:extended|radio|club|original|vip|remix|edit|mix|dub|live|instrumental|rework|bootleg|acoustic|version|remaster(?:ed)?)\b[^)\]]*[\)\]]\s*$',
    re.I,
)


def canonical_song(text):
    """Normalise a track name for grouping so different mixes/edits of the same song stay spaced."""
    name = ' '.join((text or '').split()).casefold()
    if not name:
        return ''
    name = re.sub(r'\s*[—–-]\s*', ' - ', name)
    while True:
        stripped = _MIX_SUFFIX.sub('', name).strip()
        if not stripped or stripped == name:
            break
        name = stripped
    return ' '.join(name.split())


def song_artist(text):
    """Extract the artist prefix from 'Artist — Title' or 'Artist - Title', or ''."""
    cleaned = ' '.join((text or '').split())
    for sep in (' — ', ' – ', ' - '):
        if sep in cleaned:
            artist = cleaned.split(sep, 1)[0].strip().casefold()
            if artist:
                return artist
    return ''


def _recognize_at(path, offset):
    try:
        from shazamio import Shazam
    except ImportError:
        return ''
    try:
        snippet = subprocess.run(
            ['ffmpeg','-hide_banner','-loglevel','error','-ss',f'{offset:.2f}','-i',str(path),
             '-vn','-map','0:a:0?','-t','12','-ac','1','-ar','16000','-f','wav','pipe:1'],
            capture_output=True, timeout=20
        )
    except (OSError, subprocess.TimeoutExpired):
        return ''
    if snippet.returncode or len(snippet.stdout) < 4096:
        return ''
    async def _query():
        return await asyncio.wait_for(Shazam().recognize(snippet.stdout), timeout=15)
    try:
        data = asyncio.run(_query())
    except Exception:
        return ''
    track = data.get('track') if isinstance(data, dict) else None
    if not isinstance(track, dict):
        return ''
    title = ' '.join(str(track.get('title') or '').split())
    artist = ' '.join(str(track.get('subtitle') or '').split())
    if title and artist:
        return f'{artist} — {title}'[:160]
    return (title or artist)[:160]


def recognize(path, duration=0):
    """Identify the song via Shazam ('Artist — Title'), trying multiple offsets if needed."""
    if c.DEMO:
        return ''
    dur = float(duration or 0)
    if dur >= 22:
        offsets = [max(0.0, dur * 0.25), max(0.0, dur * 0.55), max(0.0, dur * 0.10)]
    elif dur >= 14:
        offsets = [max(0.0, dur * 0.25), 0.0]
    else:
        offsets = [0.0]
    seen = set()
    for offset in offsets:
        rounded = round(offset, 1)
        if rounded in seen or (dur and dur - offset < 4):
            continue
        seen.add(rounded)
        found = _recognize_at(path, offset)
        if found:
            return found
    return ''

def similarity(a, b):
    """Longest aligned agreement between two fingerprints, as (frames, share of overlap)."""
    if a is None or b is None or not len(a) or not len(b):
        return 0, 0.0
    errors = np.bitwise_count(a[:,None] ^ b[None,:])
    rows, cols = np.nonzero(errors <= CLOSE_BITS)
    if not len(rows):
        return 0, 0.0
    shifts = cols - rows + len(a) - 1
    counts = np.bincount(shifts, minlength=len(a)+len(b)-1)
    best = int(counts.argmax())
    shift = best - (len(a) - 1)
    overlap = min(len(a), len(b)-shift) - max(0, -shift)
    return int(counts[best]), counts[best]/max(1, overlap)

def is_identical_audio(a, b):
    """True when two clips share >= 80% identical audio (exact duplicate or encompassed sub-clip)."""
    if a is None or b is None or not len(a) or not len(b):
        return False
    shorter = min(len(a), len(b))
    if shorter < MIN_FRAMES:
        return False
    frames, share = similarity(a, b)
    needed = min(MIN_RUN, max(MIN_FRAMES, int(0.75 * shorter)))
    return frames >= needed and share >= IDENTICAL_SHARE and (frames / shorter) >= IDENTICAL_SHARE

def match_score(a, b):
    """Audio match as a percentage, or 0 when the clips are not the same song."""
    frames, share = similarity(a, b)
    # Short clips can't reach five seconds of agreement; ask for most of their length instead.
    needed = min(MIN_RUN, max(MIN_FRAMES, .6*min(len(a) if a is not None else 0, len(b) if b is not None else 0)))
    if frames < needed or share < MIN_SHARE:
        return 0
    # A quarter of aligned frames is already a clear repeat; scale so a repeated loop reads high.
    return round(min(100, 60 + 40*(share-MIN_SHARE)/(.75-MIN_SHARE)))

def same_song(a, b):
    return match_score(a, b) > 0

def load(blob):
    return np.frombuffer(blob,dtype='<u4') if blob else None

def _is_published(db, clip_id):
    return bool(
        db.execute("SELECT 1 FROM jobs WHERE clip_id=? AND status IN ('published','publishing') LIMIT 1", (clip_id,)).fetchone()
        or db.execute("SELECT 1 FROM youtube_jobs WHERE kind='short' AND source_key=? AND status IN ('uploaded','uploading') LIMIT 1", (clip_id,)).fetchone()
        or db.execute("SELECT 1 FROM tiktok_jobs WHERE clip_id=? AND status IN ('published','processing') LIMIT 1", (clip_id,)).fetchone()
    )

def _nuke_duplicate(db, dup_id, dup_name, keeper_name):
    msg = f'Duplicate audio — removed automatically (matches {keeper_name}).'
    db.execute('UPDATE clips SET disabled=1,error=? WHERE id=?', (msg, dup_id))
    db.execute("DELETE FROM jobs WHERE clip_id=? AND status IN ('queued','retry','failed')", (dup_id,))
    db.execute("DELETE FROM youtube_jobs WHERE kind='short' AND source_key=? AND status IN ('draft','queued','failed')", (dup_id,))
    db.execute("DELETE FROM tiktok_jobs WHERE clip_id=? AND status IN ('draft','queued','failed')", (dup_id,))
    event(f'Removed duplicate clip {dup_name} (identical audio to {keeper_name}).', 'warning', db=db)

def analyse_pending(limit=24, recognize_limit=6, retry_unrecognized=False):
    """Fingerprint prepared clips, remove identical-audio duplicates, and recognize songs via Shazam."""
    if not available():
        return
    with connect() as db:
        pending = db.execute("""SELECT id,name,duration,created_at,edit_of,song,disabled FROM clips
            WHERE audio_state=? AND status IN ('ready','captioning','needs_caption')
            AND media_version>0 ORDER BY created_at,id LIMIT ?""",(PENDING,limit)).fetchall()
        known = [(r['id'], r['name'], r['duration'] or 0, r['created_at'] or 0, r['disabled'], r['edit_of'] or '', load(r['audio_fp']))
                 for r in db.execute('SELECT id,name,duration,created_at,disabled,edit_of,audio_fp FROM clips WHERE audio_state IN (?,?)',(DONE,RECOGNIZED))]
    for clip in pending:
        path = c.DATA/'media'/(clip['id']+'.mp4')
        if not path.is_file():
            continue
        fp = fingerprint(path)
        matches = []
        identical_to = None
        if fp is not None:
            for other_id, other_name, other_dur, other_created, other_disabled, other_edit_of, other_fp in known:
                if other_id == clip['id']:
                    continue
                score = match_score(fp, other_fp)
                if score:
                    matches.append((other_id, score))
                if (identical_to is None and not clip['disabled'] and not other_disabled
                        and clip['edit_of'] != other_id and other_edit_of != clip['id']
                        and is_identical_audio(fp, other_fp)):
                    identical_to = (other_id, other_name, other_dur, other_created)
            known.append((clip['id'], clip['name'], clip['duration'] or 0, clip['created_at'] or 0, clip['disabled'], clip['edit_of'] or '', fp))
        now = time.time()
        with connect(True) as db:
            db.execute('UPDATE clips SET audio_fp=?,audio_state=? WHERE id=?',
                       (fp.astype('<u4').tobytes() if fp is not None else None, DONE if fp is not None else NO_AUDIO, clip['id']))
            if matches:
                db.executemany('INSERT OR REPLACE INTO song_matches(a,b,score,found_at) VALUES(?,?,?,?)',
                               [(*sorted((clip['id'], other)), score, now) for other, score in matches])
                event(f'Same song heard in {clip["name"]} and {len(matches)} other clip'+('s' if len(matches)>1 else '')+'. Reelflow will space them apart.',db=db)
            if identical_to:
                other_id, other_name, other_dur, other_created = identical_to
                clip_pub, other_pub = _is_published(db, clip['id']), _is_published(db, other_id)
                if clip_pub and not other_pub:
                    _nuke_duplicate(db, other_id, other_name, clip['name'])
                elif other_pub and not clip_pub:
                    _nuke_duplicate(db, clip['id'], clip['name'], other_name)
                elif (clip['duration'] or 0) > other_dur + 2:
                    _nuke_duplicate(db, other_id, other_name, clip['name'])
                else:
                    _nuke_duplicate(db, clip['id'], clip['name'], other_name)
    # Recognize song names ("Artist — Title") via Shazam for active clips that don't have a song name yet.
    if not c.DEMO and recognize_limit > 0:
        states = (DONE, RECOGNIZED) if retry_unrecognized else (DONE,)
        marks = ','.join('?' * len(states))
        with connect() as db:
            to_id = db.execute(f"""SELECT id,name,duration FROM clips
                WHERE audio_state IN ({marks}) AND disabled=0 AND TRIM(song)='' AND status IN ('ready','captioning','needs_caption')
                ORDER BY audio_state ASC, created_at DESC LIMIT ?""", (*states, recognize_limit)).fetchall()
        for clip in to_id:
            path = c.DATA/'media'/(clip['id']+'.mp4')
            if not path.is_file():
                continue
            found = recognize(path, clip['duration'] or 0)
            with connect(True) as db:
                if found:
                    db.execute("UPDATE clips SET song=CASE WHEN TRIM(song)='' THEN ? ELSE song END, audio_state=? WHERE id=?",
                               (found, RECOGNIZED, clip['id']))
                    event(f'Recognised song for {clip["name"]}: {found}.', db=db)
                else:
                    db.execute('UPDATE clips SET audio_state=? WHERE id=?', (RECOGNIZED, clip['id']))

def groups(db):
    """Map every clip to a song key. Operator names win; audio links clips without conflicting names."""
    rows = db.execute('SELECT id,song FROM clips').fetchall()
    parent = {r['id']:r['id'] for r in rows}
    label = {}
    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    def union(a, b):
        ra, rb = find(a), find(b)
        if ra == rb:
            return
        la, lb = label.get(ra), label.get(rb)
        if la and lb and la != lb:
            return  # Two differently named songs never merge on audio alone.
        parent[rb] = ra
        if lb and not la:
            label[ra] = lb
    by_name = {}
    for r in rows:
        name = canonical_song(r['song'])
        if name:
            label[r['id']] = name
            if name in by_name:
                union(by_name[name], r['id'])
            else:
                by_name[name] = r['id']
    for a, b in db.execute('SELECT a,b FROM song_matches'):
        if a in parent and b in parent:
            union(a, b)
    return {cid: 'song:'+(label.get(find(cid)) or find(cid)) for cid in parent}
