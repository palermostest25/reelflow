"""Sync for cameras that record more than the mix: before it, through a break, or somewhere else."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent/'app'/'multicam_engine'))
import numpy as np
import pytest
import multicam_edit as engine

SR = engine.SR


def mix_and_camera(seed=7):
    rng = np.random.default_rng(seed)
    mix = rng.standard_normal(SR*600).astype(np.float32)           # a 10-minute mix
    def elsewhere(seconds):
        # Repetitive dance music heard somewhere the recorder was not: 4-second pieces of the set in a
        # shuffled order, so anchors there find convincing but contradictory matches.
        pieces = [mix[s*SR:(s+4)*SR] for s in rng.integers(0, 590, seconds//4)]
        return np.concatenate(pieces) + rng.standard_normal(seconds//4*4*SR).astype(np.float32)*0.3
    before = elsewhere(92)                                           # filming before the recorder started
    after = elsewhere(180)                                           # carried into another room
    shared = mix[SR*200:SR*320] * 0.4 + rng.standard_normal(SR*120).astype(np.float32) * 0.6
    return mix, np.concatenate([before, shared, after])


class Clip:
    def __init__(self):
        self.path = Path('IMG_6792.mov')
        self.has_audio, self.video_start, self.audio_start, self.duration = True, 0.0, 0.0, 392.0


def test_camera_sharing_a_third_of_its_recording_with_the_mix_still_syncs(tmp_path, monkeypatch):
    mix, camera = mix_and_camera()
    monkeypatch.setattr(engine, 'extract_audio', lambda path, destination: camera)
    clip = Clip()
    engine.synchronise(clip, mix, tmp_path, {}, {}, True)
    # The camera's 92 s mark is the mix's 200 s mark.
    assert clip.offset == pytest.approx(108.0, abs=0.05)


def test_two_equally_good_positions_are_refused_not_guessed():
    matches = [(10, 110, 0.5), (40, 140, 0.5), (70, 170, 0.5), (100, 400, 0.5), (130, 430, 0.5), (160, 460, 0.5)]
    with pytest.raises(RuntimeError, match='equally well'):
        engine.fit_sync(matches, False)


def test_a_few_agreeing_anchors_beat_many_that_match_nothing():
    rng = np.random.default_rng(1)
    noise = [(float(x), float(rng.uniform(0, 3600)), 0.1) for x in range(0, 600, 40)]
    agreeing = [(700.0, 812.0, 0.6), (745.0, 857.0, 0.55), (790.0, 902.01, 0.5)]
    offset, rate, count = engine.fit_sync(noise + agreeing, False)
    assert count == 3 and offset == pytest.approx(112.0, abs=0.02)


def test_marked_favourites_always_get_a_clip_on_top_of_the_count():
    import planner
    candidates = [{'start': s, 'end': s+15, 'score': 1.0 + (s % 7)/10, 'tail': 0.4, 'kind': 'groove', 'title': 'Groove',
                   'bars': 8, 'moment': f'groove {s}'} for s in range(0, 600, 16)]
    music = {'beats': [i*0.5 for i in range(1300)]}
    # 333 s sits inside a candidate; 1000 s is past every candidate (nothing filmed there), so a plain window is made.
    preset = planner.favourite_clips(candidates, [333.0, 640.0], music, 700*30, 30)
    assert [p['favourite'] for p in preset] == [True, True]
    assert preset[0]['start'] <= 333 <= preset[0]['end'] and preset[0]['kind'] == 'groove'
    assert preset[1]['start'] <= 640 <= preset[1]['end'] and preset[1]['title'] == 'Favourite'
    chosen = planner.choose_musical(candidates, 3, 'best', 700, preset)
    assert len(chosen) == 5 and sum(1 for c in chosen if c.get('favourite')) == 2
    assert all(a['end'] <= b['start'] + 1e-6 for a, b in zip(chosen, chosen[1:]))
