"""The poster teaches the cutter: how each kind of cut does once posted feeds the next edit and the queue."""
import json
import time
from fastapi.testclient import TestClient
from app import config as c, performance
from app.db import connect
from app.main import app
from app.planner import candidates
from test_mixing import add_clips


def posted_edit(kinds_and_scores):
    """A multicam edit whose clips were posted on the grid with the given engagement (likes per 100 reached)."""
    ids = add_clips('upload:mc', len(kinds_and_scores))
    clips = []
    now = time.time()
    with connect(True) as db:
        for n, (cid, (kind, likes)) in enumerate(zip(ids, kinds_and_scores)):
            clips.append({'id': cid, 'kind': kind, 'title': performance.KIND_NAMES[kind], 'duration': 15.2, 'look': 'noir',
                          'lead': 'AB'[n % 2], 'bars': 8, 'start': 60.0 * n,
                          'cameras': [{'camera': 'AB'[n % 2], 'share': 0.7}, {'camera': 'AB'[(n + 1) % 2], 'share': 0.3}]})
            db.execute("INSERT INTO jobs(clip_id,lane,status,published_at,media_id) VALUES(?,'main','published',?,?)",
                       (cid, now - 3 * 86400, f'm{n}'))
            db.execute("""INSERT INTO history(media_id,timestamp,reach,views,likes,comments,saves,shares,metrics_at,origin,lane)
                VALUES(?,?,100,150,?,0,0,0,?,'reelflow','main')""", (f'm{n}', now - 3 * 86400, likes, now))
        db.execute("""INSERT INTO multicam_jobs(id,name,created_at,updated_at,status,config,result) VALUES('abcdef0123456789','Night',?,?,'done',?,?)""",
                   (now, now, json.dumps({'cameras': [{'label': 'Wide'}, {'label': 'Booth'}]}),
                    json.dumps({'clips': clips, 'bpm': 128})))
    return ids


def test_weak_kinds_are_called_out_weighted_down_and_wait_in_the_queue():
    ids = posted_edit([('rise', 12), ('drop', 10), ('rise', 11), ('build', 0), ('build', 1), ('drop', 9),
                       ('build', 0), ('groove', 6), ('rise', 13), ('groove', 7), ('groove', 5)])
    with connect() as db:
        rep = performance.report(db)
        cuts = performance.clip_cuts(db)
        weak = performance.weak_kinds(db)
    assert rep['weights']['build'] < 0.8 < 1.0 < rep['weights']['rise']
    assert any('Build-up clips do' in a['text'] and a['tone'] == 'warn' for a in rep['advice'])
    assert any('Build-up and drop clips do' in a['text'] and a['tone'] == 'good' for a in rep['advice'])
    assert cuts[ids[0]]['lead_label'] == 'Wide' and [x['label'] for x in cuts[ids[0]]['cameras']] == ['Wide', 'Booth']
    # The queue lets the weak kind wait when there is a choice.
    pending = [{'id': n, 'clip_id': cid, 'category': ''} for n, cid in enumerate(ids[:4])]
    meta = {cid: {'song': cid, 'kind': 'performance', 'batch': 'b', 'weak': cuts[cid]['kind'] in weak}
            for cid in ids[:4]}
    order = candidates(pending, {n: (0 if n == 3 else n + 1) for n in range(4)}, meta, [], {})
    assert order[-1]['clip_id'] == ids[3]   # the build-up was first in the running order, but goes last


def test_posting_views_show_how_a_clip_was_cut_and_the_cutter_gets_the_weights(tmp_path):
    ids = posted_edit([('rise', 12), ('build', 3), ('rise', 11), ('build', 2), ('rise', 10), ('build', 3)])
    with connect(True) as db:
        db.execute("INSERT INTO jobs(clip_id,lane,status,scheduled_at) VALUES(?,'trial','queued',?)", (ids[0], time.time() + 86400))
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password': c.PASSWORD}).status_code == 200
        posted = client.get('/api/jobs?status=published').json()
        cut = next(j['cut'] for j in posted if j['clip_id'] == ids[0])
        assert cut['title'] == 'Build-up and drop' and cut['lead_label'] == 'Wide' and cut['set'] == 'Night'
        assert client.get('/api/clips?only=' + ids[1]).json()[0]['cut']['kind'] == 'build'
        day = next(d for d in client.get('/api/schedule').json()['days'] if d['trial'])
        assert day['trial'][0]['cut']['kind'] == 'rise'
        overview = client.get('/api/multicam').json()
        assert overview['performance']['weights']['rise'] > 1
    from app import multicam
    assert multicam.learned_weights()['build'] < 1
    opts = {'full': False, 'clips': 0, 'favourites': [], 'pace': 'balanced', 'quality': '1080', 'seed': 1, 'looks': 'auto',
            'main': 0, 'queue': True, 'notes': '', '_audio': '/tmp/mix.wav', 'clip_weights': {'rise': 1.3, 'build': 0.6}}
    args = multicam.command('abcdef0123456789', opts, [{'id': 'A', 'label': 'Wide', 'paths': ['/tmp/a.mp4']}], {}, tmp_path, 'Night',
                            full=False, clips=True)
    assert json.loads(args[args.index('--clip-weights') + 1]) == {'rise': 1.3, 'build': 0.6}


def test_grid_posts_lead_with_clips_that_land_a_drop_and_trials_take_the_teasers():
    ids = add_clips('upload:tease', 3)
    meta = {ids[0]: {'song': 'a', 'kind': 'performance', 'batch': 'b', 'tease': True},
            ids[1]: {'song': 'b', 'kind': 'performance', 'batch': 'b', 'tease': False},
            ids[2]: {'song': 'c', 'kind': 'performance', 'batch': 'b', 'tease': True}}
    pending = [{'id': n, 'clip_id': cid, 'category': ''} for n, cid in enumerate(ids)]
    position = {0: 1, 1: 2, 2: 3}
    assert candidates(pending, position, meta, [], {}, lane='main')[0]['clip_id'] == ids[1]
    assert candidates(pending, position, meta, [], {}, lane='trial')[0]['clip_id'] == ids[0]
