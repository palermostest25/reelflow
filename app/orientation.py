"""Find videos whose picture is on its side, and the turn that stands them up.

Phones normally store a rotation flag that FFmpeg already applies. This catches the rest: a phone
locked in portrait but held sideways, a camera mounted on its side, a file whose flag was lost in a
copy. Frames are read with the flag already applied, so the answer is the extra clockwise turn
(0, 90, 180 or 270 degrees) the picture still needs.

1. Faces. A face detector only finds upright faces, so each sampled frame is tried in all four
   turns. A clear winner (several faces, at least twice the next turn) decides.
2. When faces don't decide (a dark club, everyone facing the decks), and a vision model is set up,
   two frames are shown to it as 2x2 grids of the four turns and it picks the upright tile. Both
   answers must agree.
Anything unsure stays as filmed: a wrong turn would ruin good footage, a missed one is one tap to fix.
"""
import base64
import subprocess
import time
import cv2
import numpy as np

TURNS = (0, 90, 180, 270)
ROTATE = {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180, 270: cv2.ROTATE_90_COUNTERCLOCKWISE}
FILTERS = {90: 'transpose=1', 180: 'hflip,vflip', 270: 'transpose=2'}
_cascades = None


def turned(frame, turn):
    return frame if not turn else cv2.rotate(frame, ROTATE[turn])


def video_filter(turn):
    """The FFmpeg filter that applies a turn, or '' for none."""
    return FILTERS.get(int(turn or 0) % 360, '')


def sample(path, duration, count=6, width=360):
    """A few frames spread through the video (rotation flag applied), as BGR arrays."""
    frames = []
    for i in range(count):
        at = max(0.0, duration * (i + 0.5) / count) if duration else i
        try:
            out = subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-ss', f'{at:.2f}', '-i', str(path),
                                  '-frames:v', '1', '-vf', f"scale='min({width},iw)':'min({width},ih)':force_original_aspect_ratio=decrease",
                                  '-f', 'image2pipe', '-vcodec', 'png', '-'], capture_output=True, timeout=60)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if out.returncode or not out.stdout:
            continue
        frame = cv2.imdecode(np.frombuffer(out.stdout, np.uint8), cv2.IMREAD_COLOR)
        if frame is not None:
            frames.append(frame)
    return frames


def face_votes(frames):
    """Faces found in each turn, at most three counted per frame so one crowd shot can't dominate."""
    global _cascades
    if _cascades is None:
        _cascades = [cv2.CascadeClassifier(cv2.data.haarcascades + name)
                     for name in ('haarcascade_frontalface_default.xml', 'haarcascade_profileface.xml')]
    votes = dict.fromkeys(TURNS, 0)
    for frame in frames:
        grey = cv2.equalizeHist(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY))
        for turn in TURNS:
            image = turned(grey, turn)
            side = min(image.shape[:2])
            found = 0
            for cascade in _cascades:
                found += len(cascade.detectMultiScale(image, scaleFactor=1.1, minNeighbors=6, minSize=(max(18, side // 14),) * 2))
            votes[turn] += min(3, found)
    return votes


def by_faces(votes):
    """The turn the faces agree on, or None when they don't clearly agree."""
    ranked = sorted(TURNS, key=lambda t: -votes[t])
    best, second = ranked[0], votes[ranked[1]]
    if votes[best] >= 3 and votes[best] >= 2 * second + 1:
        return best
    return None


def grid(frame):
    """The four turns of a frame side by side, labelled A-D, as a JPEG data URL."""
    tile = 240
    cells = []
    for label, turn in zip('ABCD', TURNS):
        image = turned(frame, turn)
        h, w = image.shape[:2]
        scale = tile / max(h, w)
        image = cv2.resize(image, (max(1, round(w * scale)), max(1, round(h * scale))))
        cell = np.zeros((tile, tile, 3), np.uint8)
        y, x = (tile - image.shape[0]) // 2, (tile - image.shape[1]) // 2
        cell[y:y + image.shape[0], x:x + image.shape[1]] = image
        cv2.rectangle(cell, (0, 0), (34, 34), (0, 0, 0), -1)
        cv2.putText(cell, label, (7, 27), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2)
        cells.append(cell)
    sheet = np.vstack([np.hstack(cells[:2]), np.hstack(cells[2:])])
    ok, jpeg = cv2.imencode('.jpg', sheet, [cv2.IMWRITE_JPEG_QUALITY, 80])
    return 'data:image/jpeg;base64,' + base64.b64encode(jpeg.tobytes()).decode() if ok else None


ASK = ('Each image shows one video frame turned four ways, in tiles A, B, C and D. For each image, say which tile '
       'shows the scene the right way up: people standing upright, floors and tables at the bottom, text readable, '
       'lights hanging from the ceiling. Answer "unsure" if you cannot tell. Return only JSON.')
SCHEMA = {'type': 'object', 'additionalProperties': False, 'required': ['first', 'second'],
          'properties': {'first': {'type': 'string', 'enum': ['A', 'B', 'C', 'D', 'unsure']},
                         'second': {'type': 'string', 'enum': ['A', 'B', 'C', 'D', 'unsure']}}}


def sharpest(frames, count=2):
    scored = sorted(frames, key=lambda f: -cv2.Laplacian(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())
    return scored[:count]


def by_model(frames):
    """Ask the caption model (vision) which way up two frames are. None unless both answers agree."""
    from . import ai
    from .db import settings, runtime
    s = settings()
    if not s.get('ai_vision') or len(frames) < 2:
        return None
    try:
        active = ai.require_provider(s)
        images = [grid(f) for f in sharpest(frames)]
        if not all(images):
            return None
        content = [{'type': 'text', 'text': 'First image:'}, {'type': 'image_url', 'image_url': {'url': images[0]}},
                   {'type': 'text', 'text': 'Second image:'}, {'type': 'image_url', 'image_url': {'url': images[1]}}]
        answer = None
        now = time.time()
        # Down the chain to the first model that answers, without the caption chain's bookkeeping: a model
        # that can't look at pictures must never put captions on hold.
        for conn, model in ai.routes(s, active):
            try:
                if float((runtime(ai.route_key(conn, model)) or '0').partition('|')[0] or 0) > now:
                    continue
            except ValueError:
                pass
            try:
                answer = ai.completion_json(ai._post(conn, model, ASK, content, SCHEMA, 'reelflow_orientation', 60))
            except Exception:
                continue  # a name this connection doesn't know (google/… on a proxy), or a model that is down
            break
        if not isinstance(answer, dict):
            return None
    except Exception:
        return None
    first, second = answer.get('first'), answer.get('second')
    if first == second and first in ('A', 'B', 'C', 'D'):
        return TURNS['ABCD'.index(first)]
    return None


def detect(path, duration, *, ask_model=True):
    """(turn, how) for a video: how is 'faces', 'model' or '' when it stays as filmed."""
    frames = sample(path, duration)
    if not frames:
        return 0, ''
    turn = by_faces(face_votes(frames))
    if turn is not None:
        return turn, 'faces' if turn else ''
    if ask_model:
        turn = by_model(frames)
        if turn:
            return turn, 'model'
    return 0, ''
