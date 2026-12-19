"""Find bars baked into footage (black or a blurred copy of the picture) and the picture inside them.

Older multicam edits put landscape cameras into vertical clips over a blurred, dimmed copy of the same
shot; some imported clips carry black letterbox or pillarbox bars. Both look poor on Instagram, so the
library cuts them away and keeps only the real picture.

The fill is always centred and almost featureless, the picture has detail, and the line between them
is a hard edge. A frame votes for a band when, at the same distance from both edges, both sides show
that hard edge, or one side shows it with detail inside and next to none outside (a dark floor inside
the picture can hide the other side; a dark ceiling can leave as little detail inside as in the blur). The band must win most sampled frames, leave the outside quiet in every
frame, and keep at least a quarter of the frame. Anything less certain keeps the whole frame.
"""
import cv2
import numpy as np
from .orientation import sample

SIDE = 640          # frames are sampled with their longer side at this size
INSET = 0.004       # trim a hair inside the edge so no blurred line survives


def _profiles(grey):
    """Per-row detail (horizontal change) and edge strength between each row and the next."""
    detail = np.abs(np.diff(grey, axis=1)).mean(axis=1)
    edge = np.abs(np.diff(grey, axis=0)).mean(axis=1)
    return detail, edge


def _hits(grey):
    """Band margins t (in rows) this frame supports, with the quiet-outside check."""
    height = grey.shape[0]
    detail, edge = _profiles(grey)
    floor = float(np.median(edge)) + 1e-4
    strong = max(6 * floor, 0.02)  # a dark frame's floor is tiny: grain must not count as an edge

    def peak(r):
        return 0 <= r < len(edge) and edge[r] >= strong and edge[r] >= edge[max(0, r - 3):r + 4].max()

    found = set()
    for t in range(max(6, int(height * 0.05)), int(height * 0.375) + 1):
        b = height - t
        outside = np.r_[detail[:t - 1], detail[b + 1:]]
        inside = detail[t + 1:b - 1]
        if not len(outside) or not len(inside):
            continue
        if float(np.percentile(outside, 95)) > 0.35 * float(inside.mean()) + 0.002:
            continue  # there is real picture outside the band
        if peak(t - 1):
            # The sharpest edges around at (nearly) the same distance from both sides: a centred band. Scaling
            # can leave it a row or two off centre, so keep the larger margin.
            other = next((r for r in range(b - 3, b + 2) if peak(r)), None)
            if other is not None:
                found.add(max(t, height - other - 1))
                continue
        for edge_row, near_in, near_out in ((t - 1, detail[t:t + 4], detail[max(0, t - 6):t - 1]),
                                            (b - 1, detail[b - 4:b], detail[b:b + 5])):
            if (edge[edge_row] >= 6 * floor and float(near_in.mean()) >= 3 * float(near_out.mean()) + 0.0008):
                found.add(t)
                break
    return found


def margin(frames):
    """The band margin (fraction of the height cut at top and at bottom), or None."""
    if len(frames) < 3:
        return None
    height = frames[0].shape[0]
    votes = {}
    for grey in frames:
        hits = _hits(grey)
        for t in hits:
            for near in (t - 1, t, t + 1):
                votes[near] = votes.get(near, 0) + (1 if near == t else 0.5)
    if not votes:
        return None
    best = max(votes, key=lambda t: (votes[t], -t))
    agree = sum(1 for grey in frames if any(abs(best - t) <= 1 for t in _hits(grey)))
    if agree < max(2, int(np.ceil(0.5 * len(frames)))):
        return None
    # Every frame must be quiet outside the band (no shot that really fills the frame gets cut).
    t = best
    for grey in frames:
        detail, _ = _profiles(grey)
        outside = np.r_[detail[:t - 1], detail[height - t + 1:]]
        if float(np.percentile(outside, 95)) > 0.35 * float(detail[t + 1:height - t - 1].mean()) + 0.002:
            return None
    if (height - 2 * t) / height < 0.25:
        return None
    return t / height


def detect(path, duration, width, height):
    """'w:h:x:y' (FFmpeg crop, in the video's own pixels) for the picture inside the bars, or ''."""
    if not width or not height:
        return ''
    frames = [cv2.cvtColor(f, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255
              for f in sample(path, duration, count=8, width=SIDE)]
    frames = [f for f in frames if f.size]
    if len(frames) < 3:
        return ''
    # Letterbox (bars above and below) first, then pillarbox (bars at the sides).
    top = margin(frames)
    if top is not None:
        cut = int(round((top + INSET) * height / 2)) * 2
        h = (height - 2 * cut) // 2 * 2
        return f'{width}:{h}:0:{cut}'
    side = margin([np.ascontiguousarray(f.T) for f in frames])
    if side is not None:
        cut = int(round((side + INSET) * width / 2)) * 2
        w = (width - 2 * cut) // 2 * 2
        return f'{w}:{height}:{cut}:0'
    return ''


def video_filter(crop):
    """The FFmpeg filter for a stored crop, or '' for the whole frame."""
    return f'crop={crop}' if crop else ''
