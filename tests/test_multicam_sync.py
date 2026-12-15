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


def test_camera_rolling_through_a_recorder_break_is_lined_up_part_by_part(tmp_path, monkeypatch):
    # The recorder was stopped for 60 s between two parts, but nothing measured that break, so the parts
    # were joined back to back. One camera kept rolling straight through it.
    rng = np.random.default_rng(3)
    part1, part2 = (rng.standard_normal(SR*300).astype(np.float32) for _ in range(2))
    mix = np.concatenate([part1, part2])
    crowd = rng.standard_normal(SR*60).astype(np.float32)
    camera = np.concatenate([part1[SR*200:], crowd, part2[:SR*150]])
    camera = camera*0.5 + rng.standard_normal(len(camera)).astype(np.float32)*0.5
    monkeypatch.setattr(engine, 'extract_audio', lambda path, destination: camera)
    clip = Clip()
    clip.duration = len(camera)/SR
    engine.synchronise(clip, mix, tmp_path, {}, {}, True, bounds=[(300.0, 300.0)])
    assert clip.pieces and len(clip.pieces) == 2
    first, second = clip.pieces
    assert first['offset'] == pytest.approx(200.0, abs=0.05)     # camera 0 s is mix 200 s
    assert second['offset'] == pytest.approx(140.0, abs=0.05)    # camera 160 s is mix 300 s
    assert first['from'] == 0 and first['to'] == pytest.approx(100.0, abs=0.1)
    assert second['from'] == pytest.approx(160.0, abs=0.1)


def test_pieces_out_of_order_are_not_trusted():
    # Later in the camera but earlier in the mix: that is not one recording running through a break.
    matches = [(10, 410, .5), (30, 430, .5), (50, 450, .5), (100, 110, .5), (120, 130, .5), (140, 150, .5)]
    assert engine.fit_parts(matches, False, [(300.0, 300.0)]) == []


def test_turned_footage_is_stood_up_before_framing():
    class Args:
        size = (1080, 1920)
    cam = engine.Camera(Path('x.mov'), 'A', 10, 0, 0, 0, True, framing={'mode': 'fit'}, turn=90)
    assert engine.camera_filter(cam, Args).startswith('transpose=1,')
    cam.turn = 270
    assert engine.camera_filter(cam, Args).startswith('transpose=2,')
    cam.turn = 0
    assert not engine.camera_filter(cam, Args).startswith(('transpose', 'hflip'))
    # A point on the right edge of a picture filmed on its side is at the bottom once turned right.
    assert engine.turn_point((1.0, 0.5), 90) == (0.5, 1.0)
    assert engine.turn_point((0.2, 0.3), 180) == pytest.approx((0.8, 0.7))
    assert engine.turn_point((1.0, 0.5), 270) == (0.5, 0.0)


def test_left_out_cameras_are_explained_in_plain_words():
    from app import multicam
    config = {'cameras': [{'label': 'Booth', 'clips': [{'upload': 'd74b80f4-IMG_6792.mov'}]}]}
    result = {'skipped': ['d74b80f4-IMG_6792.mov: Audio matches disagree (repeated music, drift, or an edited recording). '
                          'Check sync and provide --offset / --drift-ppm.']}
    [missed] = multicam.missed_clips(result, config)
    assert missed['camera'] == 'Booth' and '--' not in missed['reason'] and 'recorder break' in missed['reason']
    assert 'repeated track' in multicam.plain_reason('Audio matches disagree: two different positions in the mix fit this '
                                                       'recording equally well (repeated music). Line it up by hand.')
    assert multicam.plain_reason('Something new; supply --offset X=1') == 'Something new;'


def test_a_reopened_edit_puts_the_same_files_back_in_their_cameras():
    from app import multicam
    config = {'audio': [{'upload': '3d1ccb05-Part1.wav'}, {'upload': 'bb880261-Part2.wav'}],
              'cameras': [{'label': 'Booth', 'clips': [{'upload': 'd74b80f4-IMG_6792.mov'}]},
                          {'label': 'Crowd', 'clips': [{'upload': '716a800d-IMG_0826.mov'}, {'upload': '11111111-IMG_0900.mov'}]}],
              'turns': {'716a800d-IMG_0826.mov': 90}}
    assert multicam.earlier_slot(config, 'IMG_0826.mov') == 'B'
    assert multicam.earlier_slot(config, 'IMG_6792.mov') == 'A'
    assert multicam.earlier_slot(config, 'new.mov') == ''
    left = multicam.earlier_files(config, [{'original': 'Part1.wav'}, {'original': 'IMG_0900.mov'}])
    assert [(x['kind'], x['name'], x.get('camera')) for x in left] == [
        ('audio', 'Part2.wav', None), ('video', 'IMG_6792.mov', 'A'), ('video', 'IMG_0826.mov', 'B')]
