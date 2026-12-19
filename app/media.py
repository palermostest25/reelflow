import hashlib
import json
import os
import shutil
import subprocess
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from . import config as c
from .db import connect, event, settings

EXTENSIONS = {'.mp4', '.mov', '.m4v', '.mkv', '.webm'}
YOUTUBE_SET_FOLDER = 'youtube-sets'
MULTICAM_FOLDER = 'multicam'   # Long multicam sources; the Multicam tab uses them, normal intake skips them.
MEDIA_VERSION = 1
REBUILD_REQUESTED = -1
COVER_MODES = ('auto', 'color', 'instagram')
EXPORT_QUALITIES = {
    'standard': ('22', '12M', '24M'),
    'detail': ('18', '20M', '25M'),
}

_gpu = None

def gpu():
    """NVENC on an NVIDIA GPU passed into the container (for example a T1000), checked with a real encode."""
    global _gpu
    if _gpu is None:
        found = {'nvenc': False, 'name': ''}
        try:
            probe_run = subprocess.run(['ffmpeg','-hide_banner','-v','error','-nostdin','-f','lavfi','-i','testsrc=size=256x144:rate=30:duration=0.1',
                                        '-frames:v','2','-c:v','h264_nvenc','-pix_fmt','yuv420p','-f','null','-'],capture_output=True,timeout=30)
            found['nvenc'] = probe_run.returncode == 0
            if found['nvenc']:
                smi = subprocess.run(['nvidia-smi','--query-gpu=name','--format=csv,noheader'],capture_output=True,text=True,timeout=10)
                found['name'] = smi.stdout.strip().splitlines()[0] if smi.returncode == 0 and smi.stdout.strip() else 'NVIDIA GPU'
        except (OSError, subprocess.SubprocessError):
            pass
        _gpu = found
    return _gpu

def use_gpu():
    return settings()['gpu_mode'] == 'auto' and gpu()['nvenc']

def video_encoder(quality='standard', gpu_ok=None):
    """Encoder arguments for H.264: NVENC when the GPU is available and allowed, otherwise x264."""
    crf, bitrate, buffer = EXPORT_QUALITIES[quality]
    if use_gpu() if gpu_ok is None else gpu_ok:
        # Constant-quality VBR, a notch above the x264 CRF so file sizes stay similar.
        return ['-c:v','h264_nvenc','-preset','p5','-tune','hq','-rc','vbr','-cq',str(int(crf)+1),'-b:v','0',
                '-maxrate',bitrate,'-bufsize',buffer,'-profile:v','high','-spatial-aq','1']
    return ['-c:v','libx264','-preset','veryfast','-crf',crf,'-maxrate',bitrate,'-bufsize',buffer]

def run(args, timeout=1800):
    result = subprocess.run(args, capture_output=True, timeout=timeout)
    if result.returncode:
        raise ValueError('Video conversion failed. Check the source file is a playable video.')
    return result.stdout

def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()

def video_info(path):
    data = json.loads(run(['ffprobe','-v','error','-show_format','-show_streams','-of','json',str(path)], 60))
    video = next((x for x in data['streams'] if x['codec_type']=='video' and not x.get('disposition',{}).get('attached_pic')), None)
    if not video:
        raise ValueError('No video stream found.')
    width, height = int(video['width']), int(video['height'])
    rot = (video.get('tags') or {}).get('rotate')
    if rot is None:
        for sd in video.get('side_data_list') or ():
            if 'rotation' in sd:
                rot = sd['rotation']
                break
    if rot is not None:
        try:
            if abs(int(round(float(rot)))) % 180 == 90:
                width, height = height, width
        except (TypeError, ValueError):
            pass
    return float(data['format'].get('duration', 0)), width, height

def probe(path):
    duration, width, height = video_info(path)
    if not 3 <= duration <= 900:
        raise ValueError('Reels must be between 3 seconds and 15 minutes. Trim this clip, then import it again.')
    return duration, width, height

def repair_dimensions(db, clip_ids=None):
    """Fix stored width/height for clips encoded before display-rotation handling was added."""
    if clip_ids is not None:
        if not clip_ids:
            return 0
        marks = ','.join('?'*len(clip_ids))
        rows = db.execute(f"SELECT id,duration,width,height FROM clips WHERE id IN ({marks}) AND (width<=0 OR height<=0 OR width>height)", tuple(clip_ids)).fetchall()
    else:
        rows = db.execute("SELECT id,duration,width,height FROM clips WHERE status='ready' AND media_version>=? AND (width<=0 OR height<=0 OR width>height)", (MEDIA_VERSION,)).fetchall()
    fixed = 0
    for r in rows:
        mp4 = c.DATA/'media'/(r['id']+'.mp4')
        if not mp4.is_file():
            continue
        try:
            dur, w, h = video_info(mp4)
        except Exception:
            continue
        if (w, h) != (r['width'], r['height']) or (dur > 0 and abs(dur - (r['duration'] or 0)) > 0.5):
            db.execute('UPDATE clips SET duration=?,width=?,height=? WHERE id=?', (dur or r['duration'], w, h, r['id']))
            fixed += 1
    return fixed

def short_pad_video(clip_id):
    """Return a 9:16 blurred-background MP4 for horizontal clips so YouTube classifies them as Shorts."""
    src = c.DATA/'media'/(clip_id+'.mp4')
    if not src.is_file():
        raise ValueError('Clip export is missing.')
    _, w, h = video_info(src)
    if w <= h:
        return src
    out = c.DATA/'media'/(clip_id+'-short.mp4')
    if out.is_file() and out.stat().st_mtime >= src.stat().st_mtime and out.stat().st_size > 0:
        return out
    quality = settings()['export_quality']
    vf = ('[0:v]split=2[bg][fg];'
          '[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:4[b];'
          '[fg]scale=1080:-2[f];'
          '[b][f]overlay=(W-w)/2:(H-h)/2,setsar=1')
    with TemporaryDirectory(prefix='.short-', dir=c.DATA) as workspace:
        temp = Path(workspace) / (clip_id + '-short.mp4')
        def encode(gpu_ok):
            run(['ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(src),
                 '-filter_complex',vf,'-map','0:a:0?',*video_encoder(quality,gpu_ok),
                 '-pix_fmt','yuv420p','-c:a','copy','-movflags','+faststart','-threads','2',str(temp)], 600)
        try:
            encode(use_gpu())
        except ValueError:
            if not use_gpu():
                raise
            encode(False)
        os.replace(temp, out)
    return out

def fit_frame(limit):
    # FFmpeg applies display rotation before filtering; account for non-square source pixels too.
    width = 'iw*if(gt(sar,0),sar,1)'
    factor = f'min(1,{limit}/max({width},ih))'
    return f"scale=w='max(2,trunc({width}*{factor}/2)*2)':h='max(2,trunc(ih*{factor}/2)*2)',setsar=1"

def frame_at(path, offset, filters, output):
    return run(['ffmpeg','-hide_banner','-loglevel','error','-ss',str(offset/1000),'-threads','1','-i',str(path),
                '-filter_threads','1','-frames:v','1','-vf',filters,'-threads','1',*output,'pipe:1'],15)

def cover_scores(rgb):
    import numpy as np
    size = 64
    if len(rgb) != size*size*3:
        raise ValueError('Could not read cover frame.')
    arr = np.frombuffer(rgb, dtype=np.uint8).reshape(size, size, 3).astype(np.float32)
    light = (54.0*arr[:, :, 0] + 183.0*arr[:, :, 1] + 19.0*arr[:, :, 2]) / 256.0
    center = light[8:56, 8:56]
    detail = float(np.mean(np.abs(center - light[8:56, 9:57]) + np.abs(center - light[9:57, 8:56])) / 2.0)
    exposure = float(np.mean(np.minimum(1.0, np.minimum(center / 40.0, (255.0 - center) / 35.0))))
    c_arr = arr[8:56, 8:56]
    chroma = np.max(c_arr, axis=2) - np.min(c_arr, axis=2)
    color = float(np.mean(chroma * np.minimum(1.0, center / 45.0)) / 255.0)
    # A few hard edges in a mostly black frame should not outrank a legible subject.
    balanced = exposure**2 * (0.55 + 0.45*min(1.0, detail/20.0))
    return balanced, balanced*(1.0 + color*2.0)

def choose_covers(path, duration):
    midpoint = round(duration*500)
    candidates = []
    for fraction in (.12,.24,.38,.5,.62,.76,.88):
        offset = round(duration*fraction*1000)
        try:
            rgb = frame_at(path,offset,'scale=64:64',['-pix_fmt','rgb24','-f','rawvideo'])
            balanced, colorful = cover_scores(rgb)
        except (ValueError, subprocess.TimeoutExpired):
            continue
        candidates.append((offset,balanced,colorful))
    if not candidates:
        return midpoint,midpoint
    return tuple(max(candidates,key=lambda row:(row[i],-abs(row[0]-midpoint)))[0] for i in (1,2))

def cover_offset(clip, mode):
    if clip['cover_manual_ms'] is not None:
        return clip['cover_manual_ms']
    if mode == 'instagram':
        return None
    return clip['cover_color_ms'] if mode == 'color' else clip['cover_auto_ms']

def cover_jpeg(path, offset):
    return frame_at(path,offset,fit_frame(720),['-c:v','mjpeg','-q:v','3','-f','image2pipe'])

def cover_jpeg_cached(clip_id, offset):
    video = c.DATA/'media'/(clip_id+'.mp4')
    try:
        stamp = int(video.stat().st_mtime)  # a rebuilt clip (turned, bars cut) gets a fresh cover
    except OSError:
        stamp = 0
    cache = c.DATA/'thumbs'/f'{clip_id}-cover-{int(offset)}-{stamp}.jpg'
    if cache.is_file():
        return cache.read_bytes()
    for old in cache.parent.glob(f'{clip_id}-cover-*.jpg'):
        old.unlink(missing_ok=True)
    jpeg = cover_jpeg(video, offset)
    if jpeg:
        tmp = cache.with_suffix('.part')
        try:
            tmp.write_bytes(jpeg)
            tmp.replace(cache)
        except OSError:
            tmp.unlink(missing_ok=True)
    return jpeg

def prepare_cover(clip_id, duration):
    path = c.DATA/'media'/(clip_id+'.mp4')
    if not path.is_file():
        return
    auto, color = choose_covers(path,duration)
    with connect(True) as db:
        db.execute('UPDATE clips SET cover_auto_ms=?,cover_color_ms=? WHERE id=? AND media_version=? AND cover_auto_ms IS NULL',
                   (auto,color,clip_id,MEDIA_VERSION))

def backfill_covers():
    with connect() as db:
        clips = db.execute("""SELECT id,duration FROM clips WHERE cover_auto_ms IS NULL AND media_version=?
            AND status IN ('ready','captioning','needs_caption') AND disabled=0
            ORDER BY COALESCE((SELECT MIN(scheduled_at) FROM jobs WHERE clip_id=clips.id
                AND status IN ('queued','retry','processing')),1e20),created_at""",(MEDIA_VERSION,)).fetchall()
    prepared = 0
    for clip in clips:
        if (c.DATA/'media'/(clip['id']+'.mp4')).is_file():
            prepare_cover(clip['id'],clip['duration'])
            prepared += 1
            if prepared == 4:
                break

def clip_turn(path, clip_id, duration):
    """The extra turn a clip needs: the one already chosen, or a fresh check for new footage."""
    from . import orientation
    with connect() as db:
        row = db.execute('SELECT turn FROM clips WHERE id=?', (clip_id,)).fetchone()
    if row is not None and row['turn'] is not None:
        return int(row['turn']) % 360
    turn, how = 0, ''
    if settings().get('auto_rotate', True):
        try:
            turn, how = orientation.detect(path, duration)
        except Exception:
            turn, how = 0, ''
    with connect(True) as db:
        db.execute('UPDATE clips SET turn=? WHERE id=?', (turn, clip_id))
        if turn:
            event(f'{path.name} was filmed on its side; turned {turn}° to stand it up '
                  f'(found by {"faces" if how == "faces" else "the AI model"}). Use Rotate on the clip if that was wrong.', 'warning', db=db)
    return turn


def clip_crop(path, clip_id, duration, width, height):
    """The picture to keep inside bars baked into the footage: the stored choice, or a fresh check."""
    from . import bars
    with connect() as db:
        row = db.execute('SELECT crop,name FROM clips WHERE id=?', (clip_id,)).fetchone()
    if row is not None and row['crop'] is not None:
        return row['crop']
    crop = ''
    if settings().get('remove_bars', True):
        try:
            crop = bars.detect(path, duration, width, height)
        except Exception:
            crop = ''
    with connect(True) as db:
        db.execute('UPDATE clips SET crop=? WHERE id=?', (crop, clip_id))
        if crop:
            event(f'{path.name} had bars around the picture; they were cut away. Use “Show the whole frame” on the clip '
                  'if that was wrong.', 'warning', db=db)
    return crop


def check_bars(limit=6):
    """Look at footage not checked yet (older multicam clips) for bars and for a picture on its side, and
    rebuild the clips that need either fixed."""
    with connect() as db:
        rows = db.execute("""SELECT id,name,source,duration,width,height FROM clips WHERE (crop IS NULL OR turn IS NULL)
            AND disabled=0 AND status IN ('ready','captioning','needs_caption') AND media_version>=?
            ORDER BY COALESCE((SELECT MIN(scheduled_at) FROM jobs WHERE clip_id=clips.id AND status IN ('queued','retry')),1e20),
            created_at LIMIT ?""", (MEDIA_VERSION, limit)).fetchall()
    found = 0
    for row in rows:
        path = Path(row['source'])
        if not path.is_file():
            with connect(True) as db:
                db.execute("UPDATE clips SET crop=COALESCE(crop,''),turn=COALESCE(turn,0) WHERE id=?", (row['id'],))
            continue
        try:
            source_duration, width, height = probe(path)
        except Exception:
            source_duration, width, height = row['duration'], row['width'], row['height']
        crop = clip_crop(path, row['id'], source_duration or row['duration'], width, height)
        turn = clip_turn(path, row['id'], source_duration or row['duration'])
        if crop or turn:
            found += 1
            with connect(True) as db:
                db.execute('UPDATE clips SET media_version=? WHERE id=? AND media_version>=?',
                           (REBUILD_REQUESTED, row['id'], MEDIA_VERSION))
    return found


def process(path, clip_id):
    duration, width, height = probe(path)
    quality = settings()['export_quality']
    from .orientation import video_filter
    from .bars import video_filter as crop_filter
    crop = crop_filter(clip_crop(path, clip_id, duration, width, height))
    turn = video_filter(clip_turn(path, clip_id, duration))
    picture = ','.join(part for part in (crop, turn) if part) + (',' if crop or turn else '') + fit_frame(1920)
    with TemporaryDirectory(prefix='.encode-',dir=c.DATA) as workspace:
        temp = Path(workspace) / (clip_id + '.mp4')
        def encode(gpu_ok):
            run(['ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(path),'-map','0:v:0','-map','0:a:0?',
                 '-vf',picture,'-r','30',*video_encoder(quality,gpu_ok),'-pix_fmt','yuv420p',
                 '-c:a','aac','-b:a','128k','-ar','48000','-movflags','+faststart','-threads','2',str(temp)])
        try:
            encode(use_gpu())
        except ValueError:
            if not use_gpu():
                raise
            encode(False)  # A GPU hiccup (busy, driver reset) falls back to the CPU.
        if temp.stat().st_size > 1_000_000_000:
            raise ValueError('Converted clip exceeds Instagram\'s 1 GB limit.')
        try:
            out_dur, out_w, out_h = video_info(temp)
            if out_w and out_h:
                width, height = out_w, out_h
            if out_dur > 0:
                duration = out_dur
        except Exception:
            pass
        frames = []
        for i, fraction in enumerate((.15,.5,.85)):
            frame = temp.parent / f'{clip_id}-{i}.jpg'
            run(['ffmpeg','-hide_banner','-loglevel','error','-y','-ss',str(duration*fraction),'-i',str(temp),'-frames:v','1','-vf',fit_frame(640),'-threads','1',str(frame)], 60)
            frames.append(frame)
        thumb = temp.with_suffix('.jpg')
        shutil.copyfile(frames[1],thumb)
        for frame in frames:
            os.replace(frame,c.DATA/'frames'/frame.name)
        os.replace(thumb,c.DATA/'thumbs'/thumb.name)
        auto, color = choose_covers(temp,duration)
        os.replace(temp,c.DATA/'media'/temp.name)
    with connect(True) as db:
        db.execute("""UPDATE clips SET media_version=?,duration=?,width=?,height=?,error='',
            cover_auto_ms=?,cover_color_ms=?,cover_manual_ms=CASE WHEN cover_manual_ms < ? THEN cover_manual_ms END,
            status=CASE WHEN status!='processing' THEN status WHEN caption!='' THEN 'ready' ELSE 'captioning' END
            WHERE id=?""", (MEDIA_VERSION,duration,width,height,auto,color,duration*1000,clip_id))
        # A pending Instagram container still points at the old encode.
        db.execute("UPDATE jobs SET container_id=NULL WHERE clip_id=? AND status IN ('queued','retry','processing')",(clip_id,))
        event('Footage prepared in its original aspect ratio: '+path.name,db=db)

def settled_file(path, now, *, intake_key=None, settle=30):
    stat = path.stat()
    key = intake_key or str(path)
    # Observe size and modification time twice so a NAS copy can finish.
    with connect(True) as db:
        row = db.execute('SELECT * FROM files WHERE path=?',(key,)).fetchone()
        if settle <= 0:
            if row and row['done']:
                return None
            db.execute('INSERT OR REPLACE INTO files VALUES(?,?,?,?,0)',(key,stat.st_size,stat.st_mtime,now))
            return stat
        if not row or row['size']!=stat.st_size or row['mtime']!=stat.st_mtime:
            db.execute('INSERT OR REPLACE INTO files VALUES(?,?,?,?,0)',(key,stat.st_size,stat.st_mtime,now))
            return None
        if not row['done'] and now-row['seen_at']>=settle:
            return stat

def local_day(ts, db=None):
    from datetime import datetime
    from zoneinfo import ZoneInfo
    try:
        tz = ZoneInfo(settings(db)['timezone'])
    except Exception:
        tz = None  # Before settings exist, the server's timezone is a fine label.
    when = datetime.fromtimestamp(ts, tz)
    return f'{when.day} {when:%b %Y}'

def batch_for(path, now, day=None, db=None):
    """A set is one upload, one subfolder of the footage folder, or one day of loose files."""
    path = Path(path)
    day = day or local_day(now, db)
    uploads = c.DATA/'uploads'
    if path.is_relative_to(uploads):
        parts = path.relative_to(uploads).parts
        if len(parts) > 1:
            return 'upload:'+parts[0], 'Upload · '+day
        return 'upload:'+day, 'Uploads · '+day
    if path.is_relative_to(c.FOOTAGE) and len(path.relative_to(c.FOOTAGE).parts) > 1:
        folder = str(path.relative_to(c.FOOTAGE).parent)
        return 'folder:'+folder, folder
    return 'folder:'+day, 'Footage folder · '+day

def guess_kind(name):
    """A footage subfolder called 'talking', 'BTS' or 'promo' sets its clips' type."""
    words = name.casefold()
    for kind, hints in (('talking',('talk','camera','vlog','interview','speak')),('bts',('bts','behind','backstage')),
                        ('promo',('promo','announce','ticket','flyer'))):
        if any(h in words for h in hints):
            return kind
    return 'performance'

def assign_legacy_batches(db):
    # Earlier installs had no sets; group their clips the same way new intake does.
    for clip in db.execute("SELECT id,source,created_at FROM clips WHERE batch=''").fetchall():
        batch, name = batch_for(clip['source'], clip['created_at'], db=db)
        db.execute('INSERT OR IGNORE INTO intake_batches(id,name,mode,created_at) VALUES(?,?,?,?)',(batch,name,'mix',clip['created_at']))
        db.execute('UPDATE clips SET batch=? WHERE id=?',(batch,clip['id']))

def scan(now=None):
    now = now or time.time()
    imported = 0
    uploads_root = c.DATA/'uploads'
    roots = (c.FOOTAGE, uploads_root)
    for root in roots:
        settle = 0 if root == uploads_root else 30
        for path in sorted(root.rglob('*')):
            relative = path.relative_to(root)
            if relative.parts[0] in (YOUTUBE_SET_FOLDER, MULTICAM_FOLDER) or path.is_symlink() or not path.is_file() or path.suffix.lower() not in EXTENSIONS or any(x.startswith('.') for x in relative.parts):
                continue
            stat = settled_file(path,now,settle=settle)
            if stat is None or stat.st_size > 5_000_000_000:
                continue
            clip_id = digest(path)
            after = path.stat()
            if (after.st_size,after.st_mtime)!=(stat.st_size,stat.st_mtime):
                continue
            with connect(True) as db:
                existing = db.execute('SELECT status FROM clips WHERE id=?',(clip_id,)).fetchone()
                db.execute('UPDATE files SET done=1 WHERE path=?',(str(path),))
                if existing:
                    continue
                batch, batch_name = batch_for(path, now, db=db)
                db.execute('INSERT OR IGNORE INTO intake_batches(id,name,mode,created_at,kind) VALUES(?,?,?,?,?)',
                           (batch,batch_name,'mix',now,guess_kind(batch_name) if batch.startswith('folder:') else 'performance'))
                db.execute('INSERT INTO clips(id,name,source,created_at,batch) VALUES(?,?,?,?,?)',(clip_id,path.name,str(path),now,batch))
            imported += 1
            event('New footage found: '+path.name)
    # Rebuild legacy exports from the original, never from the already padded copy.
    with connect() as db:
        pending = db.execute("""SELECT c.* FROM clips c WHERE
            NOT EXISTS (SELECT 1 FROM jobs j WHERE j.clip_id=c.id AND j.status IN ('publishing','uncertain'))
            AND (c.status='processing' OR (c.status IN ('ready','captioning','needs_caption')
                AND (c.media_version=? OR (c.media_version<? AND c.disabled=0
                    AND (NOT EXISTS (SELECT 1 FROM jobs j WHERE j.clip_id=c.id)
                        OR EXISTS (SELECT 1 FROM jobs j WHERE j.clip_id=c.id AND j.status NOT IN ('published','rejected')))))))
            ORDER BY COALESCE((SELECT MIN(j.scheduled_at) FROM jobs j WHERE j.clip_id=c.id
                AND j.status IN ('queued','retry','processing')),1e20), c.created_at LIMIT 4""", (REBUILD_REQUESTED,MEDIA_VERSION)).fetchall()
    for clip in pending:
        try:
            path = Path(clip['source'])
            if not path.is_file():
                raise ValueError('Original footage is missing. Restore it to its import location, then retry preparation.')
            if digest(path) not in (clip['id'], clip['source_key'] if 'source_key' in clip.keys() else ''):
                raise ValueError('Source changed after import. Restore the original or import the updated clip.')
            process(path,clip['id'])
        except Exception as exc:
            message = str(exc) if isinstance(exc, ValueError) else 'Could not process footage. Check the source path and worker logs.'
            with connect(True) as db:
                db.execute("UPDATE clips SET status='error',error=? WHERE id=?",(message,clip['id']))
            event(clip['name']+': '+message,'error')
            from . import notifications
            notifications.enqueue('clip-error:'+clip['id'], f'Clip "{clip["name"]}" failed to prepare: {message}',
                                  title='Reelflow · Footage needs attention', priority='high', tags='warning,film_strip')
    if not pending:
        try:
            check_bars()
        except Exception:
            pass  # Never holds up intake; the next pass tries again.
    return imported
