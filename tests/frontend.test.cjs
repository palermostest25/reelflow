'use strict';
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

// Execute the shipped script. Only browser elements and the network boundary are
// replaced; the actual submit listener must survive the browser clearing currentTarget.
async function loginPage() {
  const elements = new Map();
  const document = {
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, {
        hidden: false, textContent: '', listeners: {},
        addEventListener(type, listener) { this.listeners[type] = listener; },
        setAttribute() {},
        removeAttribute() {},
        focus() {},
      });
      return elements.get(selector);
    },
    querySelectorAll() { return []; },
    addEventListener() {},
  };
  const context = vm.createContext({
    document, location: {hash: ''}, window: {addEventListener() {}}, FormData: class {},
    fetch: async () => ({ok: false, status: 401, json: async () => ({detail: 'Sign in to continue.'})}),
    setInterval() {}, setTimeout() {}, clearTimeout() {},
  });
  vm.runInContext(readFileSync(resolve(__dirname, '../app/static/app.js'), 'utf8'), context);
  await new Promise(setImmediate); // Let the initial signed-out request settle.
  const form = document.querySelector('#login-form');
  form.elements = {password: {value: 'test-only-password'}};
  form.resets = 0;
  form.reset = () => { form.resets++; form.elements.password.value = ''; };
  const page = {context, form, error: document.querySelector('#login-error'), starts: 0, requests: []};
  context.testApi = (path, method, body) => {
    page.requests.push({path, method, body});
    return new Promise((resolve, reject) => { page.accept = resolve; page.reject = reject; });
  };
  context.testStart = async () => { page.starts++; };
  vm.runInContext('api = testApi; start = testStart;', context);
  page.submit = () => {
    const event = {currentTarget: form, preventDefault() {}};
    const completion = form.listeners.submit(event);
    // A real browser dispatch returns before the asynchronous request completes.
    event.currentTarget = null;
    return completion;
  };
  return page;
}

test('successful delayed login opens the desk without refreshing or showing an error', async () => {
  const page = await loginPage();
  const completion = page.submit();
  assert.equal(page.requests[0].path, '/api/login');
  assert.equal(page.requests[0].method, 'POST');
  assert.equal(page.requests[0].body.password, 'test-only-password');
  page.accept({ok: true});
  await completion;
  assert.equal(page.error.textContent, '');
  assert.equal(page.form.resets, 1);
  assert.equal(page.starts, 1);
});

test('bulk rewrite runs as one server batch and keeps unfinished clips selected', async () => {
  const {context} = await loginPage();
  const requests = [];
  context.rewriteApi = async (path, method, body) => {
    requests.push({path, method, body});
    if (path === '/api/rewrite-batches') return {id: 'b1', status: 'running', total: 3, done: 0, failed: 0, skipped: 0, items: []};
    return {batch: {id: 'b1', status: 'paused', total: 3, done: 1, failed: 0, skipped: 0, message: 'Paused: credit is exhausted.',
      items: [{clip_id: 'first', status: 'done'}, {clip_id: 'second', status: 'pending'}, {clip_id: 'third', status: 'pending'}]}};
  };
  const remaining = await vm.runInContext(`
    state = {settings: {}};
    $('#shell').hidden = false;
    currentPage = 'library';
    records = [{id:'first'}, {id:'unselected'}, {id:'second'}, {id:'third'}];
    selectedClips.set('first','First').set('second','Second').set('third','Third');
    batchGuidance = 'Keep it playful.';
    api = rewriteApi;
    captionControls = () => {};
    refresh = async () => {};
    regenerateSelected().then(() => watchBatch()).then(() => [...selectedClips.keys()].join(',') + '|' + captionProgress);
  `, context);
  const [selection, progress] = remaining.split('|');
  assert.equal(selection, 'second,third');
  assert.match(progress, /credit is exhausted/);
  assert.equal(JSON.stringify(requests[0]), JSON.stringify({path: '/api/rewrite-batches', method: 'POST', body: {clips: ['first','second','third'], instructions: 'Keep it playful.'}}));
  assert.equal(requests[1].path, '/api/rewrite-batches/latest');
});

test('rejected login preserves the input and allows a successful retry', async () => {
  const page = await loginPage();
  let completion = page.submit();
  page.reject(new Error('Incorrect password.'));
  await completion;
  assert.equal(page.error.textContent, 'Incorrect password.');
  assert.equal(page.form.elements.password.value, 'test-only-password');
  assert.equal(page.form.resets, 0);
  assert.equal(page.starts, 0);
  page.form.elements.password.value = 'corrected-test-password';
  completion = page.submit();
  assert.equal(page.error.textContent, '');
  assert.equal(page.requests[1].body.password, 'corrected-test-password');
  page.accept({ok: true});
  await completion;
  assert.equal(page.error.textContent, '');
  assert.equal(page.form.resets, 1);
  assert.equal(page.starts, 1);
});

test('a failed navigation clears the previous page and offers a retry', async () => {
  const {context} = await loginPage();
  const result = await vm.runInContext(`
    state = {settings:{}};
    $('#shell').hidden = false;
    currentPage = renderedPage = 'queue';
    $('#content').innerHTML = 'Old schedule';
    location.hash = '#tiktok';
    const pending = {};
    api = () => new Promise((resolve,reject)=>{pending.reject=reject;});
    const request = render();
    const loading = $('#content').innerHTML;
    pending.reject(new Error('Queue is unavailable.'));
    request.then(()=>[loading,$('#content').innerHTML,$('#breadcrumb').textContent]);
  `,context);
  assert.match(result[0],/Loading/);
  assert.doesNotMatch(result[0],/Old schedule/);
  assert.match(result[1],/Queue is unavailable/);
  assert.match(result[1],/Try again/);
  assert.equal(result[2],'TikTok');
});

test('schedule arrange mode focuses on lanes and library select mode keeps checkboxes visible', async () => {
  const {context} = await loginPage();
  const out = await vm.runInContext(`
    state = {
      settings: {timezone:'Australia/Perth', preview_days:7, trials_per_day:3, main_per_day:1, trials_enabled:true, low_watermark:5},
      channels: {instagram:{name:'@trades',state:'connected'}, youtube:{name:'',state:'disconnected'}, tiktok:{name:'',state:'disconnected'}},
      attention: {needs_caption:1, tt_waiting:0, yt_drafts:0, ig_review:0, processing:0},
      counts: {ready:2}, runway_days:14, interval:1, main_remaining:2, trial_remaining:2, footage_path:'/footage', demo:true,
    };
    const cal = {
      days:[{date:'2026-12-08', timestamp:1796688000, number:1, main:[], trial:[], youtube:[], tiktok:[]}],
      timezone:'Australia/Perth', limits:{main:1, trial:3},
      youtube:{connected:false, mirror:false}, tiktok:{connected:false},
      unscheduled:0, overdue:0, preparing:0, totals:{main:0, trial:0, youtube:0, tiktok:0},
    };
    queueView = 'agenda';
    const agendaHtml = scheduleWorkspace(cal);
    queueView = 'arrange';
    const arrangeHtml = scheduleWorkspace(cal);
    selectMode = true;
    const libHtml = libraryHtml([{id:'a'.repeat(64), name:'Clip_1.mp4', duration:12, status:'ready', caption:'Hello'}], []);
    ({agendaHtml, arrangeHtml, libHtml});
  `, context);
  assert.match(out.agendaHtml, /desk-strip/);
  assert.match(out.agendaHtml, /1 clip needs caption/);
  assert.doesNotMatch(out.arrangeHtml, /desk-strip/);
  assert.match(out.arrangeHtml, /aria-expanded="false"/);
  assert.match(out.libHtml, /footage-grid show-selection/);
  assert.match(out.libHtml, /selection-bar/);
});

test('schedule diagnostics, tiktok workspace, and multicam shared drafts render clear guidance', async () => {
  const {context} = await loginPage();
  const out = await vm.runInContext(`
    state = {
      settings: {timezone:'Australia/Perth', preview_days:7, trials_per_day:3, main_per_day:1, main_every_days:1, trials_enabled:true, low_watermark:5},
      channels: {instagram:{name:'@trades',state:'connected'}, youtube:{name:'',state:'disconnected'}, tiktok:{name:'@trades',state:'connected'}},
      channel_details: {instagram:{error:''}, youtube:{error:'', landscape_mode:'pad'}, tiktok:{error:'', auto_approve:true, mirror_grid:true}},
      attention: {needs_caption:0, tt_waiting:0, yt_drafts:0, ig_review:0, processing:0},
      counts: {ready:2}, runway_days:14, interval:1, main_remaining:2, trial_remaining:2, footage_path:'/footage', demo:false,
      youtube_connected:false, youtube_paused:true, tiktok_connected:true, tiktok_paused:false,
    };
    const cal = {
      days:[{date:'2026-12-08', timestamp:1796688000, number:1, main:[{id:1,clip_id:'a'.repeat(64),lane:'main',name:'Clip.mp4',caption:'Hi',status:'queued',approved:1,scheduled_at:1796720000}], trial:[], youtube:[], tiktok:[]}],
      timezone:'Australia/Perth', limits:{main:1, trial:3},
      youtube:{connected:false, mirror:true}, tiktok:{connected:true},
      channel_diagnostics:{youtube:{state:'disconnected',connected:false,paused:true,mirror:true,error:'',mirrors:{}}, tiktok:{state:'connected',connected:true,paused:false,mirror:true,auto_approve:true,error:'',waiting:0}},
      unscheduled:0, overdue:0, preparing:0, totals:{main:1, trial:0, youtube:0, tiktok:0},
    };
    queueView = 'agenda';
    const schedHtml = scheduleWorkspace(cal);
    const songsHtml = songSpacing({start:'2026-12-01', end:'2026-12-10', today:'2026-12-05', song_gap_days:7, clip_gap_days:7,
      summary:{songs:1, posts:2, close_past:0, close_ahead:1, same_clip:0, library_songs:40},
      songs:[{key:'song:x', label:'Big Tune', named:true, clips:2, flagged:1, next:1, posts:[
        {job:1, clip_id:'a', name:'a.mp4', lane:'main', published:true, at:1796400000, day:'2026-12-03', close:false, same_clip:false},
        {job:2, clip_id:'b', name:'b.mp4', lane:'trial', published:false, at:1796600000, day:'2026-12-06', close:true, same_clip:false}]}]});
    const ttAutoHtml = tiktokWorkspace({jobs:[], more:false, connected:true, auto_approve:true, mirror_grid:true, mirrors:{linked:1}});
    const ttManualHtml = tiktokWorkspace({jobs:[], more:false, connected:true, auto_approve:false, mirror_grid:true, mirrors:{waiting:2}});
    mcRoomId = 'abcdef0123456789';
    mcData = {jobs:[{id:'abcdef0123456789', name:'Mojo Set', status:'draft', progress:0, draft:{files:6, cameras:2, clips:3, parts:2, mix:true, uploading:1, devices:['Sam iPhone']}, result:{}},
                    {id:'1111111111111111', name:'Done Set', status:'done', progress:1, result:{removed_ranges:[[10,45],[120,160]]}}], sources:[], source_folder:'/footage/multicam', chunk:67108864};
    mcRoom = {id:'abcdef0123456789', name:'Mojo Set', status:'draft', started:false, main:'B', length:3700,
      audio:[{fid:'aaaa0001', part:1, skip:false}, {fid:'aaaa0005', part:2, skip:false}, {fid:'aaaa0006', part:0, skip:true}],
      cameras:[{key:'A', label:'Wide', files:['bbbb0002'], devices:['Sam iPhone'], duration:600},
               {key:'B', label:'Booth', files:['cccc0003', 'dddd0004'], devices:['Dan Pixel', 'Pixel 2'], duration:1200}],
      warnings:['Booth has clips filmed at the same time (booth.mp4 and dj.mp4). Only one can be shown at a time: move one to its own camera.'],
      problems:['booth.mp4 is still uploading (25%).', 'dj.mp4 is still uploading (50%).'],
      files:[
      {fid:'aaaa0001', name:'aaaa0001-Part1.wav', original:'Part1.wav', size:10485760, expected:10485760, received:10485760, complete:true, active:false, kind:'audio', group:'', device:'MacBook', client:'other-client-0001', created:1, probe:{duration:1800, sound:true}},
      {fid:'aaaa0005', name:'aaaa0005-Part2.wav', original:'Part2.wav', size:10485760, expected:10485760, received:10485760, complete:true, active:false, kind:'audio', group:'', device:'MacBook', client:'other-client-0001', created:1, probe:{duration:1900, sound:true}},
      {fid:'aaaa0006', name:'aaaa0006-phone.m4a', original:'phone.m4a', size:1048576, expected:1048576, received:1048576, complete:true, active:false, kind:'audio', group:'', device:'MacBook', client:'other-client-0001', created:1, probe:{duration:60, sound:true}},
      {fid:'bbbb0002', name:'bbbb0002-wide.mp4', original:'wide.mp4', size:20971520, expected:20971520, received:20971520, complete:true, active:false, kind:'video', group:'A', device:'Sam iPhone', client:'other-client-0002', created:2, probe:{duration:600, sound:true}},
      {fid:'cccc0003', name:'cccc0003-booth.mp4', original:'booth.mp4', size:40000000, expected:40000000, received:10000000, complete:false, active:true, kind:'video', group:'B', device:'Dan Pixel', client:'other-client-0003', created:3, probe:null},
      {fid:'dddd0004', name:'dddd0004-dj.mp4', original:'dj.mp4', size:40000000, expected:40000000, received:20000000, complete:false, active:false, kind:'video', group:'B', device:'Pixel 2', client:'other-client-0004', created:4, probe:null}]};
    const mcHtml = multicamView(mcData);
    mcRoomId = null; mcRoom = null;
    const mcStartHtml = multicamView(mcData);
    ({schedHtml, songsHtml, ttAutoHtml, ttManualHtml, mcHtml, mcStartHtml});
  `, context);
  assert.match(out.schedHtml, /YouTube isn’t signed in/);
  assert.match(out.schedHtml, /Rebuild queue/);
  assert.match(out.songsHtml, /Big Tune/);
  assert.match(out.songsHtml, /sp-dot trial planned close/);
  assert.match(out.songsHtml, /Same song again within 7 days/);
  assert.equal((out.songsHtml.match(/class="sp-cell/g) || []).length, 10);
  assert.match(out.ttAutoHtml, /Hands-free auto-approval is on/);
  assert.match(out.ttAutoHtml, /Matches your Instagram grid/);
  assert.doesNotMatch(out.ttAutoHtml, /Build from footage/);
  assert.match(out.ttManualHtml, /require your OK/);
  assert.match(out.mcHtml, /Add files/);
  assert.match(out.mcHtml, /Mix in 2 parts/);
  assert.match(out.mcHtml, /2 cameras · 3 clips/);
  assert.match(out.mcHtml, /Part 1 of 2/);
  assert.match(out.mcHtml, /Part 2 of 2/);
  assert.match(out.mcHtml, /Not used/);
  assert.match(out.mcHtml, /data-mc-up="aaaa0005"/);
  assert.match(out.mcHtml, /recorder was stopped between parts/);
  assert.match(out.mcHtml, /<option value="B" selected>Booth<\/option>/);
  assert.match(out.mcHtml, /New camera/);
  assert.match(out.mcHtml, /filmed at the same time/);
  assert.match(out.mcHtml, /2 clips · 20:00 · Dan Pixel, Pixel 2/);
  assert.match(out.mcHtml, /2 uploading/);
  assert.match(out.mcHtml, /Dan Pixel is sending this/);
  assert.match(out.mcHtml, /Paused at 50%\. Pixel 2 needs to open ReelFlow again/);
  assert.match(out.mcHtml, /★ Main camera/);
  assert.match(out.mcHtml, /Start when uploads finish/);
  assert.match(out.mcStartHtml, /Edits waiting for files/);
  assert.match(out.mcStartHtml, /data-mc-join="abcdef0123456789"[^>]*>Join/);
  assert.match(out.mcStartHtml, /Mix in 2 parts · 2 cameras · 3 clips · 1 uploading · Sam iPhone/);
  assert.match(out.mcHtml, /2 spoken gaps cut \(1m 15s\)/);
});


test('finished multicam edits show the missing camera, and redo carries favourites in set time', async () => {
  const {context} = await loginPage();
  const out = await vm.runInContext(`
    state = {settings:{}, channels:{}, channel_details:{}, attention:{}, counts:{}};
    const preview = {file:'preview.mp4', kind:'video', removed:[[100,130],[400,600]], parts:[{start:0,duration:300},{start:500,duration:500}]};
    const job = {id:'2222222222222222', name:'OConnor', status:'done', progress:1, sources:true,
      config:{audio:[{upload:'p1.wav'},{upload:'p2.wav'}], cameras:[{label:'Camera A', clips:[{upload:'d74b80f4-IMG_6792.mov'}]}, {label:'Camera B', clips:[{upload:'716a800d-IMG_0826.mov'}]}],
              main:0, clips:0, full:true, youtube:true, queue:true, mode:'mix', pace:'balanced', looks:'auto', quality:'1080', notes:'',
              trim_talk:true, remove_ranges:[], favourites:[700], offsets:{}, shape:'auto', seed:5},
      result:{clips:[{id:'x', title:'Drop', duration:15, start:700, end:715, favourite:true}], shape:'16:9', preview, runs:2, replaced:3, added:1, retired:2,
              sync:[{name:'716a800d-IMG_0826.mov', camera:'Camera B', start:0, end:5880, method:'automatic', anchors:21}],
              missed:[{name:'d74b80f4-IMG_6792.mov', camera:'Camera A', reason:'Audio matches disagree.'}]}};
    const cleared = {...job, id:'3333333333333333', sources:false};
    const card = mcJob(job), clearedCard = mcJob(cleared);
    // Heard 0-300 is part 1 (joined 0-300); heard 300-800 is part 2 (joined 500-1000).
    // The preview also lost joined 100-130 (talk) and 400-600 (the break plus some talk).
    const round = h => Math.round(mcPreviewToHeard(mcHeardToPreview(h, preview), preview) * 10) / 10;
    ({card, clearedCard, heard50: mcPreviewToHeard(50, preview), heard200: mcPreviewToHeard(200, preview),
      preview400: mcHeardToPreview(400, preview), trips: [50, 250, 420, 790].map(round), clock: mcClock(3725), secs: mcSeconds('1:02:05')});
  `, context);
  assert.match(out.card, /Camera A<\/strong> · IMG_6792\.mov/);
  assert.match(out.card, /Left out: .*Line it up by hand/);
  assert.match(out.card, /1 left out/);
  assert.match(out.card, /Camera B<\/strong> · IMG_0826\.mov/);
  assert.match(out.card, /0:00–1:38:00 of the set · 21 matching moments/);
  assert.match(out.card, /data-mc-redo="2222222222222222"/);
  assert.match(out.card, /★<\/span> Drop/);
  assert.match(out.card, /last redo: 3 replaced, 1 new, 2 taken out of the queue/);
  assert.match(out.clearedCard, /Reopen to add files/);
  assert.doesNotMatch(out.clearedCard, /data-mc-redo=/);
  assert.equal(out.heard50, 50);
  assert.equal(out.heard200, 230);          // preview 200 → joined 230 (past the 30 s of talk)
  assert.equal(out.preview400, 370);        // heard 400 → joined 600 → minus 30 s and 200 s cut
  assert.equal(JSON.stringify(out.trips), '[50,250,420,790]');
  assert.equal(out.clock, '1:02:05');
  assert.equal(out.secs, 3725);
});
