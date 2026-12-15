"""Join a mix recorded in several parts into one timeline the cameras can sync to.

Recorders split a long set into parts either seamlessly (a file-size or time limit) or because someone
pressed stop between sets. A camera that kept rolling across a break shows how long the break really
was: the same camera recording lines up with the end of one part and the start of the next, and the
difference between those two offsets is the real time between the parts. The parts are joined with that
much silence between them, so a camera that ran straight through keeps one sync offset for the whole
set. The caller removes the silences from the finished edit and the clips.

    python parts.py --audio part1.wav --audio part2.wav --camera cam1.mov ... --out bounce.wav --report parts.json

Prints progress lines ("PARTS: ...") and writes a JSON report:
    {"duration": s, "parts": [{"name", "start", "duration"}], "gaps": [{"after", "seconds", "clips", "spread"}],
     "silences": [[start, end], ...]}
"""
import argparse
import json
import math
import sys
import tempfile
from pathlib import Path

import numpy as np

from multicam_edit import SR, extract_audio, match_anchor, probe, run, stream_duration

WINDOW = 10            # seconds of camera sound per anchor
THRESHOLD = 0.10       # normalised correlation for an anchor to count at all
AGREE = 0.25           # seconds: anchors that agree on an offset belong to the same stretch
MIN_GAP = 0.25         # breaks shorter than this are a seamless split: join directly
MAX_GAP = 4 * 3600     # anything longer is not a believable break in one night
MAX_ANCHORS = 24       # per camera clip; keeps a two-hour set with eight cameras to a few minutes
FADE = 0.01            # seconds of fade at every join so splices never click


def say(text):
    print("PARTS: " + text, flush=True)


def audio_info(path):
    info = probe(path)
    stream = next((s for s in info["streams"] if s["codec_type"] == "audio"), None)
    if stream is None:
        raise ValueError(f"{Path(path).name} has no audio")
    duration = stream_duration(info, stream)
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError(f"{Path(path).name} has no usable length")
    return duration, int(stream.get("sample_rate") or 48000)


def best_matches(samples, parts, x):
    """Where camera second x (a WINDOW-long excerpt) sounds in each part: [(part, y, score)] best first."""
    start = int(x * SR)
    template = samples[start:start + WINDOW * SR]
    if len(template) < WINDOW * SR // 2:
        return []
    found = []
    for k, reference in enumerate(parts):
        if len(reference) < len(template):
            continue
        y, score = match_anchor(reference, template)
        found.append((k, y, score))
    return sorted(found, key=lambda m: -m[2])


def place(samples, parts, x):
    """The part and offset (part time minus camera time) for camera second x, or None when unsure."""
    found = best_matches(samples, parts, x)
    if not found or found[0][2] < THRESHOLD:
        return None
    k, y, _ = found[0]
    return k, y - x


def consensus(points):
    """Largest group of (x, offset) points that agree within AGREE seconds, or []."""
    best = []
    for _, d in points:
        group = [(x, e) for x, e in points if abs(e - d) <= AGREE]
        if len(group) > len(best):
            best = group
    return best if len(best) >= 2 else []


def clip_breaks(samples, parts, lengths, duration):
    """Gap estimates this camera clip gives for each break it spans: {after_part: seconds}."""
    if duration < 3 * WINDOW:
        return {}
    # Cheap first look: if the start and end sit in one part at one offset, the clip spans no break.
    ends = [place(samples, parts, x) for x in (1.0, max(1.0, duration - WINDOW - 1))]
    if ends[0] and ends[1] and ends[0][0] == ends[1][0] and abs(ends[0][1] - ends[1][1]) <= AGREE:
        return {}
    last = max(1.0, duration - WINDOW - 1)
    count = max(3, min(MAX_ANCHORS, int(last // WINDOW) + 1))
    placed, seen = {}, set()

    def look(x):
        x = round(min(last, max(1.0, x)), 3)
        if x in seen:
            return
        seen.add(x)
        hit = place(samples, parts, x)
        if hit:
            placed.setdefault(hit[0], []).append((x, hit[1]))

    for x in np.linspace(1.0, last, count):
        look(float(x))
    # A part seen by only one anchor (the clip only just reaches into it) needs neighbours to confirm it.
    for k in list(placed):
        if len(placed[k]) == 1:
            x = placed[k][0][0]
            for step in (-0.4, 0.4, -0.8, 0.8, -1.6, 1.6):
                look(x + step * WINDOW)
    trusted = {k: sorted(consensus(points)) for k, points in placed.items()}
    trusted = {k: points for k, points in trusted.items() if points}
    out = {}
    for k in sorted(trusted):
        if k + 1 not in trusted:
            continue
        before, after = trusted[k], trusted[k + 1]
        if before[-1][0] >= after[0][0]:
            continue  # out of order: not one continuous recording across this break
        # Offsets nearest the break, so clock drift between camera and recorder hardly matters.
        d_before = float(np.median([d for _, d in before[-3:]]))
        d_after = float(np.median([d for _, d in after[:3]]))
        gap = d_before - d_after - lengths[k]
        if -1.0 <= gap <= MAX_GAP:
            out[k] = max(0.0, gap)
    return out


def join(paths, gaps, rate, destination):
    """Write the parts back to back with the measured silences between them (24-bit, RF64 if large)."""
    inputs, chains, labels = [], [], []
    durations = [audio_info(p)[0] for p in paths]
    for i, (path, length) in enumerate(zip(paths, durations)):
        inputs += ["-i", str(path)]
        fade_out = max(0.0, length - FADE)
        chains.append(f"[{i}:a]aresample={rate},aformat=sample_fmts=s32:channel_layouts=stereo,"
                      f"afade=t=in:d={FADE},afade=t=out:st={fade_out:.6f}:d={FADE}[a{i}]")
        labels.append(f"[a{i}]")
        if i < len(paths) - 1 and gaps[i] > 0:
            chains.append(f"aevalsrc=exprs=0|0:sample_rate={rate}:duration={gaps[i]:.6f}:channel_layout=stereo,"
                          f"aformat=sample_fmts=s32[s{i}]")
            labels.append(f"[s{i}]")
    graph = ";".join(chains) + ";" + "".join(labels) + f"concat=n={len(labels)}:v=0:a=1[out]"
    run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y", *inputs,
         "-filter_complex", graph, "-map", "[out]", "-c:a", "pcm_s24le", "-rf64", "auto", str(destination)])


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--audio", action="append", required=True, help="Audio parts in playing order")
    parser.add_argument("--camera", action="append", default=[], help="Camera clips that may span a break")
    parser.add_argument("--out", required=True)
    parser.add_argument("--report", required=True)
    args = parser.parse_args(argv)
    paths = [Path(p) for p in args.audio]
    infos = [audio_info(p) for p in paths]
    lengths = [d for d, _ in infos]
    rate = max(r for _, r in infos)
    estimates = {k: [] for k in range(len(paths) - 1)}
    with tempfile.TemporaryDirectory(prefix=".parts_") as temp:
        work = Path(temp)
        if len(paths) > 1 and args.camera:
            say(f"Reading {len(paths)} audio parts")
            parts = [extract_audio(p, work / f"part{i}.f32") for i, p in enumerate(paths)]
            for n, camera in enumerate(args.camera, 1):
                say(f"Checking camera clip {n}/{len(args.camera)} for breaks: {Path(camera).name}")
                try:
                    info = probe(camera)
                    duration = stream_duration(info, next(s for s in info["streams"] if s["codec_type"] == "audio"))
                    samples = extract_audio(Path(camera), work / f"cam{n}.f32")
                except (RuntimeError, StopIteration, ValueError):
                    continue  # no usable sound: this clip cannot measure a break
                for k, gap in clip_breaks(samples, parts, lengths, duration).items():
                    estimates[k].append(gap)
                del samples
            del parts
    gaps, report_gaps = [], []
    for k in range(len(paths) - 1):
        found = estimates[k]
        gap = float(np.median(found)) if found else 0.0
        gap = 0.0 if gap < MIN_GAP else round(gap, 3)
        gaps.append(gap)
        report_gaps.append({"after": k, "seconds": gap, "clips": len(found),
                            "spread": round(float(np.ptp(found)), 3) if len(found) > 1 else 0.0})
        how = (f"from {len(found)} camera clip{'s' if len(found) != 1 else ''}" if found
               else "no camera clip ran far enough across it to measure, so the parts are joined directly")
        say(f"Break after part {k + 1}: {gap:.1f} s ({how})")
    say("Joining the parts")
    join(paths, gaps, rate, Path(args.out))
    parts_out, silences, t = [], [], 0.0
    for k, (path, length) in enumerate(zip(paths, lengths)):
        parts_out.append({"name": path.name, "start": round(t, 3), "duration": round(length, 3)})
        t += length
        if k < len(gaps) and gaps[k] > 0:
            silences.append([round(t, 3), round(t + gaps[k], 3)])
            t += gaps[k]
    report = {"duration": round(t, 3), "rate": rate, "parts": parts_out, "gaps": report_gaps, "silences": silences}
    Path(args.report).write_text(json.dumps(report, indent=2), encoding="utf-8")
    say(f"Joined {len(paths)} parts into {t / 60:.1f} minutes")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # the caller shows this line to the operator
        print(f"ERROR: {exc}", flush=True)
        sys.exit(1)
