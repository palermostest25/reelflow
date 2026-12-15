"""Joining a mix recorded in parts: breaks measured from the cameras that kept rolling."""
import json
import shutil
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np
import pytest

ENGINE = Path(__file__).resolve().parent.parent/'app'/'multicam_engine'
pytestmark = pytest.mark.skipif(not shutil.which('ffmpeg'), reason='ffmpeg required')


def recording(folder, rate=16000, seconds=140, seed=1):
    """One continuous 'night' of sound; parts and camera clips are windows onto it."""
    real = (np.random.default_rng(seed).normal(size=rate*seconds) * 0.2).astype(np.float32)
    noise = np.random.default_rng(seed+1)

    def cut(name, a, b, gain=1.0, hiss=0.0):
        x = real[int(a*rate):int(b*rate)] * gain + hiss * noise.normal(size=int(b*rate)-int(a*rate))
        with wave.open(str(folder/name), 'wb') as f:
            f.setnchannels(1); f.setsampwidth(2); f.setframerate(rate)
            f.writeframes((np.clip(x, -1, 1)*32767).astype('<i2').tobytes())
        return str(folder/name)
    return cut


def join(folder, audio, cameras):
    args = [sys.executable, 'parts.py', '--out', str(folder/'bounce.wav'), '--report', str(folder/'r.json')]
    for a in audio:
        args += ['--audio', a]
    for c in cameras:
        args += ['--camera', c]
    out = subprocess.run(args, cwd=ENGINE, capture_output=True, text=True, timeout=300)
    assert out.returncode == 0, out.stdout + out.stderr
    return json.loads((folder/'r.json').read_text()), out.stdout


def test_a_stopped_recorder_leaves_a_measured_silence_and_a_seamless_split_joins_directly(tmp_path):
    cut = recording(tmp_path)
    parts = [cut('p1.wav', 0, 40), cut('p2.wav', 55, 100), cut('p3.wav', 100, 140)]
    cams = [cut('across_break.wav', 20, 80, 0.5, 0.05),   # rolled through the 15 s the recorder was off
            cut('across_split.wav', 80, 125, 0.5, 0.05),  # rolled across a seamless file split
            cut('inside.wav', 60, 95, 0.5, 0.05)]         # entirely inside part 2: measures nothing
    report, log = join(tmp_path, parts, cams)
    assert [round(g['seconds'], 1) for g in report['gaps']] == [15.0, 0.0]
    assert report['gaps'][0]['clips'] == 1
    assert report['silences'] == [[40.0, 55.0]]
    assert [p['start'] for p in report['parts']] == [0.0, 55.0, 100.0]
    assert report['duration'] == 140.0
    assert 'Break after part 1: 15.0 s' in log
    info = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0',
                           str(tmp_path/'bounce.wav')], capture_output=True, text=True).stdout
    assert abs(float(info) - 140.0) < 0.05


def test_parts_with_no_camera_across_them_are_joined_back_to_back(tmp_path):
    cut = recording(tmp_path, seconds=60)
    report, log = join(tmp_path, [cut('a.wav', 0, 30), cut('b.wav', 40, 60)], [cut('cam.wav', 2, 28, 0.5)])
    assert report['gaps'][0]['seconds'] == 0.0 and report['silences'] == [] and report['duration'] == 50.0
    assert 'joined directly' in log
