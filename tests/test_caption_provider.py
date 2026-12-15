import re
import json
import time
import httpx
import pytest
from app import ai, config as c
from app.db import connect, settings, runtime
from conftest import seed, set_settings

MODEL = {
    'id': 'meta/muse-spark-1.3-contributor',
    'supported_parameters': ['max_tokens','reasoning','response_format','structured_outputs'],
    'reasoning': {'mandatory': True, 'supported_efforts': ['high','medium','low','minimal']},
    'top_provider': {'max_completion_tokens': 943718},
}


@pytest.fixture(autouse=True)
def no_cached_catalog():
    ai._openrouter_catalog.cache_clear()
    yield
    ai._openrouter_catalog.cache_clear()


def clip_and_settings(monkeypatch):
    monkeypatch.setattr(c,'AI_KEY','test-only-key')
    set_settings(ai_model=MODEL['id'])
    cid=seed(1,status='captioning')[0]
    with connect(True) as db:
        db.execute("UPDATE clips SET caption='',category='' WHERE id=?",(cid,))
    with connect() as db: clip=dict(db.execute('SELECT * FROM clips WHERE id=?',(cid,)).fetchone())
    return clip,settings()


def install_transport(monkeypatch,handler):
    original=httpx.Client
    monkeypatch.setattr(ai.httpx,'Client',lambda **kw:original(transport=httpx.MockTransport(handler),**kw))


def completion(caption='Keep the next one rolling.',category='DJ performance',**kwargs):
    return {'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'caption':caption,'category':category})},**kwargs}]}


def test_reasoning_model_completes_caption_instead_of_using_up_400_token_limit(monkeypatch):
    clip,s=clip_and_settings(monkeypatch)
    seen=[]
    def provider(request):
        if request.method=='GET':return httpx.Response(200,json={'data':[MODEL]})
        body=json.loads(request.content);seen.append(body)
        if body['max_tokens']<=400:
            return httpx.Response(200,json={'choices':[{'finish_reason':'length','message':{'content':None}}], 'usage':{'completion_tokens':422,'completion_tokens_details':{'reasoning_tokens':422}}})
        assert body['reasoning']=={'effort':'minimal','exclude':True}
        assert body['response_format']['json_schema']['strict'] is True
        assert set(body['response_format']['json_schema']['schema']['required'])=={'caption','category','hashtags'}
        assert body['provider']['require_parameters'] is True
        return httpx.Response(200,json=completion())
    install_transport(monkeypatch,provider)
    ai.caption_pending()
    with connect() as db:
        saved=db.execute('SELECT * FROM clips WHERE id=?',(clip['id'],)).fetchone()
        assert saved['status']=='ready' and saved['caption']=='Keep the next one rolling.'
        assert not saved['error']
    assert len(seen)==1 and seen[0]['max_tokens']==4096


def test_vision_frames_are_retained_when_requesting_structured_output(monkeypatch):
    clip,s=clip_and_settings(monkeypatch)
    for i in range(3):(c.DATA/'frames'/(clip['id']+'-'+str(i)+'.jpg')).write_bytes(b'test-only-frame')
    monkeypatch.setattr(ai,'model_catalog',lambda:[MODEL])
    def provider(request):
        content=json.loads(request.content)['messages'][1]['content']
        assert [p['type'] for p in content]==['text','image_url','image_url','image_url']
        assert all(p['image_url']['url'].startswith('data:image/jpeg;base64,') for p in content[1:])
        return httpx.Response(200,json=completion())
    install_transport(monkeypatch,provider)
    assert ai.generate(clip,s)[0]=='Keep the next one rolling.'


@pytest.mark.parametrize('replacement', ['A bit much? Good.',None])
def test_rewrite_rejects_angle_narration_and_applies_saved_signoff(monkeypatch,replacement):
    clip,s=clip_and_settings(monkeypatch)
    s['voice_notes']='Do not mention the camera angles.'
    s['caption_instructions']='Always end with “stv” or “stv 🏴‍☠️”.'
    monkeypatch.setattr(ai,'model_catalog',lambda:[MODEL])
    bad='Trading off on the decks, cutting between overhead and front angles from this session.'
    requests=[]
    def provider(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200,json=completion((replacement or bad) if len(requests)>1 else bad))
    install_transport(monkeypatch,provider)
    if replacement:
        assert ai.generate(clip,s)[0]=='A bit much? Good. stv'
    else:
        with pytest.raises(ai.CaptionError,match='No new caption was saved'):
            ai.generate(clip,s)
    assert len(requests)==2
    assert s['voice_notes'] in requests[0]['messages'][0]['content']
    assert 'draft was rejected' in requests[1]['messages'][0]['content']


@pytest.mark.parametrize('draft', ['Trading off on the decks.', 'WE DO TAKE THIS SERIOUSLY! stv 🏴‍☠️'])
def test_configured_phrase_bans_and_recent_caption_bodies(monkeypatch,draft):
    clip,s=clip_and_settings(monkeypatch)
    s.update(brand_name='TRADES',caption_blocklist='trading off\ntaking turns',caption_signoff='stv\nstv 🏴‍☠️')
    with connect(True) as db:
        db.execute("INSERT INTO history(media_id,caption) VALUES('12345','We do take this seriously. stv')")
    monkeypatch.setattr(ai,'model_catalog',lambda:[MODEL])
    replies=iter([draft,'Normal behaviour from TRADES. Allegedly.'])
    install_transport(monkeypatch,lambda request:httpx.Response(200,json=completion(next(replies))))
    assert ai.generate(clip,s)[0]=='Normal behaviour from TRADES. Allegedly. stv'

def test_saved_hashtags_replace_model_tags_before_the_signoff():
    assert ai.format_caption('Keep it going. #Unrequested stv 🏴‍☠️',
        ['stv','stv 🏴‍☠️'],['#DJSet','#PerthMusic']) == 'Keep it going.\n\n#DJSet #PerthMusic stv 🏴‍☠️'


@pytest.mark.parametrize('content',[None,'',json.dumps({'caption':'Complete looking text.','category':'DJ performance'})])
def test_length_completion_is_held_even_if_partial_content_looks_valid(content):
    with pytest.raises(ai.CaptionError,match='output limit'):
        ai.parse_caption({'choices':[{'finish_reason':'length','message':{'content':content}}]})


def test_reasoning_text_is_never_used_as_a_public_caption():
    with pytest.raises(ai.CaptionError,match='no caption text') as caught:
        ai.parse_caption({'choices':[{'finish_reason':'stop','message':{'content':None,'reasoning':'private-reasoning-sentinel'}}]})
    assert 'private-reasoning-sentinel' not in str(caught.value)


@pytest.mark.parametrize('status,fragment',[(401,'API key'),(402,'credit'),(403,'blocked'),(429,'rate limiting'),(503,'available')])
def test_provider_failures_are_actionable_and_never_expose_raw_responses(monkeypatch,status,fragment):
    clip,s=clip_and_settings(monkeypatch)
    monkeypatch.setattr(ai,'model_catalog',lambda:[MODEL])
    install_transport(monkeypatch,lambda request:httpx.Response(status,json={'error':{'message':'private-provider-response test-only-key'}}))
    with pytest.raises(ai.CaptionError,match=fragment) as caught:ai.generate(clip,s)
    assert 'private-provider-response' not in str(caught.value) and 'test-only-key' not in str(caught.value)


def test_http_200_provider_error_is_not_mistaken_for_a_completion():
    with pytest.raises(ai.CaptionError,match='rate limiting'):
        ai.parse_caption({'error':{'code':429,'message':'sensitive response'}})


def test_text_parts_and_fenced_json_are_supported():
    data=completion()
    data['choices'][0]['message']['content']=[{'type':'text','text':'```json\n'+json.dumps({'caption':'A real caption.','category':'DJ performance'})+'\n```'},{'type':'reasoning','text':'never publish this'}]
    assert ai.parse_caption(data)==('A real caption.','DJ performance')
    prefixed={'choices':[{'finish_reason':'stop','message':{'content':'Sure, here is the JSON:\n```json\n'+json.dumps({'caption':'Prefixed reply.','category':'Club night'})+'\n```'}}]}
    assert ai.parse_caption(prefixed)==('Prefixed reply.','Club night')


@pytest.mark.parametrize('payload',[{'caption':123,'category':'DJ performance'},{'caption':'a'*401,'category':'DJ performance'},{'caption':'','category':'DJ performance'},{'caption':'A real caption.','category':''}])
def test_invalid_caption_fields_never_release_a_clip(payload):
    with pytest.raises(ai.CaptionError):
        ai.parse_caption({'choices':[{'message':{'content':json.dumps(payload)}}]})


def test_custom_provider_receives_no_openrouter_only_parameters(monkeypatch):
    clip,s=clip_and_settings(monkeypatch)
    monkeypatch.setattr(c,'AI_BASE','https://provider.test/v1')
    monkeypatch.setattr(ai,'model_catalog',lambda:pytest.fail('Custom providers must not fetch OpenRouter model metadata'))
    def provider(request):
        body=json.loads(request.content)
        assert 'provider' not in body and 'reasoning' not in body and 'response_format' not in body
        return httpx.Response(200,json=completion())
    install_transport(monkeypatch,provider)
    assert ai.generate(clip,s)[0]=='Keep the next one rolling.'


def test_timeout_holds_clip_with_short_retry_and_no_placeholder(monkeypatch):
    clip,s=clip_and_settings(monkeypatch)
    monkeypatch.setattr(ai,'model_catalog',lambda:[MODEL])
    def provider(request):raise httpx.ReadTimeout('private-transport-sentinel',request=request)
    install_transport(monkeypatch,provider)
    before=time.time();ai.caption_pending()
    with connect() as db:
        saved=db.execute('SELECT * FROM clips WHERE id=?',(clip['id'],)).fetchone()
        assert saved['status']=='needs_caption' and not saved['caption']
        assert 'timed out' in saved['error'] and 'private-transport-sentinel' not in saved['error']
    assert before+59 <= float(runtime('caption_retry_at')) <= time.time()+61


def test_catalog_failure_preserves_compatible_completion(monkeypatch):
    clip,s=clip_and_settings(monkeypatch)
    def offline():raise httpx.ConnectError('Catalog unavailable')
    monkeypatch.setattr(ai,'model_catalog',offline)
    install_transport(monkeypatch,lambda request:httpx.Response(200,json=completion()))
    assert ai.generate(clip,s)[0]=='Keep the next one rolling.'


def test_generated_caption_carries_five_hashtags_before_the_signoff(monkeypatch):
    clip,s=clip_and_settings(monkeypatch)
    s.update(hashtag_groups=[{'name':'Favourites','mode':'pool','tags':['#PerthDJs','#DJDuo','#PerthMusic'],'min':2,'max':5,'kinds':[]}],
             caption_signoff='stv',hashtags_per_post=5,hashtag_new_max=3)
    monkeypatch.setattr(ai,'model_catalog',lambda:[MODEL])
    seen=[]
    def provider(request):
        seen.append(json.loads(request.content)['messages'][0]['content'])
        return httpx.Response(200,json={'choices':[{'finish_reason':'stop','message':{'content':json.dumps({
            'caption':'Another one for the late crowd. #Inline stv','category':'DJ performance',
            'hashtags':['#PerthDJs','#HouseMusic','#Explore','#ClubNights','#DeepHouse','#WarehouseRave']})}}]})
    install_transport(monkeypatch,provider)
    caption,_=ai.generate(clip,s)
    body,tags=caption.rsplit('\n\n',1)
    assert body=='Another one for the late crowd.' and tags.endswith(' stv')
    chosen=tags.removesuffix(' stv').split()
    assert len(chosen)==5 and '#Inline' not in chosen and '#Explore' not in chosen
    assert '#PerthDJs' in chosen and sum(t in ('#PerthDJs','#DJDuo','#PerthMusic') for t in chosen)>=2
    assert 'exactly 5 hashtags' in seen[0] and '#DJDuo' in seen[0] and 'up to 3 relevant tags of your own' in seen[0]


def test_hashtags_can_be_switched_off(monkeypatch):
    clip,s=clip_and_settings(monkeypatch)
    s.update(hashtag_groups=[{'name':'F','mode':'pool','tags':['#PerthDJs'],'min':0,'max':5,'kinds':[]}],hashtags_per_post=0)
    monkeypatch.setattr(ai,'model_catalog',lambda:[MODEL])
    install_transport(monkeypatch,lambda r:httpx.Response(200,json=completion('Late one. #Unwanted')))
    assert ai.generate(clip,s)[0]=='Late one.'


def test_hashtag_suggestions_skip_favourites_generic_and_invalid_tags(monkeypatch):
    clip,s=clip_and_settings(monkeypatch)
    s.update(hashtag_groups=[{'name':'F','mode':'pool','tags':['#PerthDJs'],'min':0,'max':5,'kinds':[]}])
    monkeypatch.setattr(ai,'model_catalog',lambda:[MODEL])
    reply={'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'hashtags':['#perthdjs','#fyp','#Deep House','TechHouse','#WAClubs','#123']})}}]}
    install_transport(monkeypatch,lambda r:httpx.Response(200,json=reply))
    assert ai.suggest_hashtags(s)==['#TechHouse','#WAClubs']


def test_talking_clips_tell_the_model_to_use_notes_not_invented_quotes(monkeypatch):
    clip,s=clip_and_settings(monkeypatch)
    with connect(True) as db:
        db.execute("UPDATE clips SET kind='talking' WHERE id=?",(clip['id'],))
    monkeypatch.setattr(ai,'model_catalog',lambda:[MODEL])
    seen=[]
    def provider(request):
        body=json.loads(request.content);seen.append(body)
        return httpx.Response(200,json=completion())
    install_transport(monkeypatch,provider)
    ai.generate(clip,s)
    assert 'talking to the camera' in seen[0]['messages'][0]['content']
    assert json.loads(seen[0]['messages'][1]['content'][0]['text'])['clip_type']=='Talking to camera'


def test_runtime_custom_endpoint_is_encrypted_and_credentials_stay_with_their_endpoint(monkeypatch):
    from fastapi.testclient import TestClient
    from app.main import app
    from app.db import secret

    clip, s = clip_and_settings(monkeypatch)
    monkeypatch.setattr(c, 'AI_BASE', ai.OPENROUTER_BASE)
    default = ai.provider()
    key = 'proxy-client-test-key'
    sent = []

    def mock(request):
        sent.append((str(request.url), request.headers.get('authorization')))
        if request.method == 'GET':
            return httpx.Response(200, json={'data':[{'id':s['ai_model']}]})
        return httpx.Response(200, json=completion())

    install_transport(monkeypatch,mock)
    with TestClient(app) as client:
        assert client.post('/api/login', json={'password':c.PASSWORD}).status_code == 200
        headers = {'x-csrf-token':client.get('/api/state').json()['csrf']}
        def save(**body):
            return client.put('/api/ai/provider', headers=headers, json=body)

        url = 'http://proxy.test:8317/v1'
        assert save(custom=True, base_url=url, key=key).status_code == 200
        assert key not in client.get('/api/state').text
        with connect() as db:
            ciphertext = db.execute("SELECT value FROM secrets WHERE name='caption_provider'").fetchone()[0]
            assert key not in ciphertext and secret('ai_key',db=db) == ''
        assert client.get('/api/models').json() == [{'id':s['ai_model'], 'name':s['ai_model'], 'vision':None}]
        assert ai.generate(clip,s)[0] == 'Keep the next one rolling.'
        assert save(custom=True, base_url='https://other.test/v1').status_code == 422
        assert save(custom=True, base_url='https://user@other.test/v1', key=key).status_code == 422
        bad = save(custom=False, key=key, unexpected=True)
        assert bad.status_code == 422 and key not in bad.text
        assert ai.provider().base_url == url
        assert save(custom=False).status_code == 200
        assert ai.provider() == default
    assert sent == [(url+'/models','Bearer '+key),(url+'/chat/completions','Bearer '+key)]


def test_exhausted_main_model_falls_back_and_rests_for_hours(monkeypatch):
    clip,s=clip_and_settings(monkeypatch)
    monkeypatch.setattr(c,'AI_BASE','https://proxy.test/v1')
    set_settings(ai_model='claude-main',ai_fallback_models='google/gemini-lite\nspare-model',ai_retry_hours=3)
    s=settings()
    asked=[]
    def provider(request):
        model=json.loads(request.content)['model'];asked.append(model)
        if model=='claude-main':
            return httpx.Response(429,json={'error':{'message':'You have hit your 5-hour usage limit'}})
        if model=='google/gemini-lite':
            return httpx.Response(400,json={'error':{'code':'model_not_found'}})
        return httpx.Response(200,json=completion())
    install_transport(monkeypatch,provider)
    ai.caption_pending()
    # The proxy does not know OpenRouter-style IDs, so the bare ID is tried before the next model.
    assert asked==['claude-main','google/gemini-lite','gemini-lite']
    with connect() as db:
        saved=db.execute('SELECT * FROM clips WHERE id=?',(clip['id'],)).fetchone()
    assert saved['status']=='ready' and saved['caption_source']=='gemini-lite'
    chain={m['model']:m for m in ai.route_status(s)}
    assert chain['claude-main']['resting_until']>=time.time()+3*3600-60
    assert chain['gemini-lite']['resting_until']==0
    # While the main model rests, the next caption goes straight to the working backup.
    asked.clear()
    ai.complete(s,ai.provider(),'system','content')
    assert asked==['gemini-lite']


def test_every_model_resting_waits_for_the_first_one_back(monkeypatch):
    clip,s=clip_and_settings(monkeypatch)
    monkeypatch.setattr(c,'AI_BASE','https://proxy.test/v1')
    set_settings(ai_model='a',ai_fallback_models='b',ai_retry_hours=2)
    install_transport(monkeypatch,lambda request:httpx.Response(429,json={}))
    before=time.time();ai.caption_pending()
    retry=float(runtime('caption_retry_at'))
    assert before+2*3600-5 <= retry <= time.time()+2*3600+5
    with connect() as db:
        saved=db.execute('SELECT * FROM clips WHERE id=?',(clip['id'],)).fetchone()
    assert saved['status']=='needs_caption' and 'All 2 AI models' in saved['error']
