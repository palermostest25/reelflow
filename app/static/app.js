'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const paths = {
  camera: 'M3 7h3l2-3h8l2 3h3v13H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  film: 'M4 3h16v18H4zM4 7h16M4 17h16M8 3v4M16 3v4M8 17v4M16 17v4',
  check: 'm5 12 4 4L19 6',
  chart: 'M4 20V4M4 20h17M8 16v-4M13 16V8M18 16V5',
  activity: 'M2 12h4l3-8 5 16 3-8h5',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M10 2h4l1 3 3 1 3 2-1 4 1 4-3 2-3 1-1 3h-4l-1-3-3-1-3-2 1-4-1-4 3-2 3-1z',
  pause: 'M8 5v14M16 5v14',
  play: 'm8 4 12 8-12 8z',
  plus: 'M12 4v16M4 12h16',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  refresh: 'M20 7a9 9 0 1 0 1 8M20 2v5h-5',
  x: 'M6 6l12 12M18 6 6 18',
  edit: 'm4 16 12-12 4 4L8 20H4zM13 7l4 4',
  instagram: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M17 7h.01',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2',
  spark: 'm12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',
  external: 'M14 3h7v7M21 3 10 14M10 3H3v18h18v-7',
  calendar: 'M4 7h16v13H4zM8 3v4M16 3v4M4 11h16',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41',
  moon: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z',
  'rotate-cw': 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5',
  'rotate-ccw': 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
  crop: 'M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2',
  alert: 'M12 3l10 18H2zM12 10v5M12 18h.01',
  maximize: 'M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3',
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name] || paths.film}"/></svg>`;
function icons() { document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); }); }

function applyUiTheme(theme) {
  const mode = theme === 'classic' ? 'classic' : 'studio';
  document.documentElement.dataset.ui = mode;
  try { localStorage.setItem('reelflow_ui', mode); } catch {}
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', mode === 'studio' ? '#0f1012' : '#f4f1e9');
  const btn = $('#theme-toggle');
  if (btn) {
    btn.innerHTML = icon(mode === 'studio' ? 'sun' : 'moon');
    btn.title = mode === 'studio' ? 'Switch to Classic (Paper) UI' : 'Switch to Studio (Cutroom) UI';
    btn.setAttribute('aria-label', btn.title);
  }
}
try { applyUiTheme(localStorage.getItem('reelflow_ui') || 'studio'); } catch {}

async function setUiTheme(mode) {
  const next = mode === 'classic' ? 'classic' : 'studio';
  applyUiTheme(next);
  if (state?.settings) {
    state.settings.ui_theme = next;
    try { await api('/api/settings', 'PATCH', { values: { ui_theme: next } }); } catch {}
  }
  toast(next === 'studio' ? 'Switched to Studio (Cutroom) UI.' : 'Switched to Classic (Paper) UI.');
}

let state, currentPage = '', filter = 'all', libraryView = 'all', libraryQuery = '', setsOpen = false, offset = 0;
let toastTimer, toastTarget, records = [], renderVersion = 0, scheduleData = null, librarySets = [];
let queueView = 'agenda', scheduleFilter = 'all', scheduleDraft = null, renderedPage = '', libraryToolsOpen = false;
let selectMode = false, trayMobileOpen = false;
const selectedClips = new Map();
let guidanceDraft = null, guidanceOpen = false, batchGuidance = '', captionBusy = false, captionProgress = '', captionFailed = false;
let instagramView = 'upcoming', youtubeData, youtubeView = 'queue', youtubeOffset = 0, youtubeFocus = null, tiktokView = 'queue', tiktokOffset = 0;
let loadedModels = [];

const titles = {
  queue: 'Schedule', songs: 'Song spacing', instagram: 'Instagram', youtube: 'YouTube', tiktok: 'TikTok',
  multicam: 'Multicam', library: 'Footage library', history: 'Published',
  insights: 'Audience & voice', activity: 'Activity log', settings: 'Settings',
  connections: 'Connections', 'connect-youtube': 'Connections', 'connect-tiktok': 'Connections',
};

async function api(path, method = 'GET', data) {
  const headers = {};
  if (state?.csrf) headers['X-CSRF-Token'] = state.csrf;
  if (data && !(data instanceof FormData)) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, { method, headers, body: data ? (data instanceof FormData ? data : JSON.stringify(data)) : undefined });
  let body;
  try {
    body = await response.json();
  } catch {
    body = {
      detail: response.status === 524 || response.status === 504
        ? `The request timed out on the way to Reelflow (HTTP ${response.status}).`
        : `The server returned an unexpected response (HTTP ${response.status}).`,
    };
  }
  if (!response.ok) {
    if (response.status === 401 && path !== '/api/login') showLogin();
    throw new Error(typeof body.detail === 'string' ? body.detail : 'Check the values and try again.');
  }
  return body;
}

function uploadWithProgress(url, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    if (state?.csrf) xhr.setRequestHeader('X-CSRF-Token', state.csrf);
    xhr.upload.addEventListener('progress', e => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    });
    xhr.addEventListener('load', () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText || '{}'); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else {
        if (xhr.status === 401) showLogin();
        reject(new Error(typeof body.detail === 'string' ? body.detail : `Upload failed (HTTP ${xhr.status}).`));
      }
    });
    xhr.addEventListener('error', () => reject(new Error('Upload interrupted. Check your connection and try again.')));
    xhr.send(formData);
  });
}

async function rewriteCaption(id, instructions) {
  let result = await api('/api/clips/' + encodeURIComponent(id) + '/regenerate', 'POST', instructions ? { instructions } : undefined);
  // Slow models finish in the background so a proxy timeout cannot cut the request off.
  for (let waited = 0; result.pending; waited += 3) {
    if (waited > 600) throw new Error('The caption model is taking longer than 10 minutes. Check Activity, then retry.');
    await new Promise(resolve => setTimeout(resolve, 3000));
    result = await api('/api/rewrites/' + encodeURIComponent(result.token));
  }
  if (typeof result.caption !== 'string') throw new Error('The server did not return a caption.');
  return result.caption;
}

function clearToast() {
  clearTimeout(toastTimer);
  if (toastTarget) toastTarget.hidden = true;
}

function toast(message, error = false) {
  const dialog = $('#editor');
  const el = dialog?.open ? $('#editor-feedback') : $('#toast');
  if (!el) return;
  if (toastTarget && toastTarget !== el) toastTarget.hidden = true;
  toastTarget = el;
  el.textContent = message;
  el.className = error ? 'error' : '';
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, error ? 8000 : 4500);
}

function date(ts, options = {}) {
  return ts ? new Intl.DateTimeFormat('en-AU', { timeZone: state?.settings?.timezone || 'Australia/Perth', ...options }).format(new Date(ts * 1000)) : 'Not scheduled';
}
function day(ts) { return date(ts, { weekday: 'short', day: 'numeric', month: 'short' }); }
function clock(ts) { return date(ts, { hour: '2-digit', minute: '2-digit', hour12: false }); }
function localDateIso(ts) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: state?.settings?.timezone || 'Australia/Perth', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date((ts || Date.now() / 1000) * 1000));
  return parts;
}

const badge = (text, cls = '') => `<span class="badge ${cls}">${esc(text)}</span>`;
const laneTag = lane => `<span class="lane ${lane}">${lane === 'main' ? 'Grid Reel' : 'Trial Reel'}</span>`;
const header = (title, desc, actions = '') => `<div class="page-heading"><div><h1>${title}</h1><p>${desc}</p></div><div class="heading-actions">${actions}</div></div>`;
const uploadButton = `<button class="primary" type="button" data-action="upload">${icon('plus')}Add footage</button>`;
const empty = (title, body, action = '', ico = 'film') => `<div class="empty-state">${icon(ico)}<h2>${title}</h2><p>${body}</p>${action}</div>`;
const pager = length => `<div class="pager"><button class="button small" type="button" data-action="previous" ${offset === 0 ? 'disabled' : ''}>Previous</button><span>${offset + 1}–${offset + length}</span><button class="button small" type="button" data-action="next" ${length < 50 ? 'disabled' : ''}>Next</button></div>`;

function showLogin() {
  const shell = $('#shell'), login = $('#login');
  if (shell) shell.hidden = true;
  if (login) login.hidden = false;
  $('#login input')?.focus();
}

function setNavBadge(id, count, dotKey) {
  const el = $(id);
  if (el) {
    el.textContent = count > 99 ? '99+' : String(count);
    el.hidden = !count;
  }
  const dot = document.querySelector(`[data-dot="${dotKey}"]`);
  if (dot) dot.hidden = !count;
}

async function loadState() {
  state = await api('/api/state');
  const s = state.settings;
  applyUiTheme(s.ui_theme);
  const brand = $('#brand-label');
  if (brand) brand.textContent = s.brand_name;
  const av = $('.avatar');
  if (av) av.textContent = (s.brand_name || 'R').slice(0, 1).toUpperCase();
  const accountLabel = $('#account-label');
  if (accountLabel) {
    accountLabel.textContent = state.account ? '@' + state.account.username : 'Your workspace';
    accountLabel.title = accountLabel.textContent;
  }
  const pauseUntilMap = state.paused_until || {};
  const anyLive = ['instagram', 'youtube', 'tiktok'].some(ch => channelStatus(ch).state === 'connected');
  const anyPaused = ['instagram', 'youtube', 'tiktok'].some(ch => channelStatus(ch).state === 'paused');
  const maxUntil = Math.max(pauseUntilMap.instagram || 0, pauseUntilMap.youtube || 0, pauseUntilMap.tiktok || 0);
  const daysLeft = maxUntil > Date.now() / 1000 ? Math.max(1, Math.ceil((maxUntil - Date.now() / 1000) / 86400)) : 0;

  const modeBadge = $('#mode-badge');
  if (modeBadge) {
    modeBadge.textContent = state.demo ? 'Preview' : s.dry_run ? 'Dry run' : !anyLive && anyPaused ? (daysLeft ? `Paused ${daysLeft}d` : 'Paused') : 'Live';
    modeBadge.className = 'badge ' + (state.demo || s.dry_run ? '' : !anyLive && anyPaused ? 'amber' : 'green');
  }
  const pauseBtn = $('#pause-button');
  if (pauseBtn) {
    pauseBtn.hidden = false;
    pauseBtn.innerHTML = icon(!anyLive && anyPaused ? 'play' : 'pause') + (!anyLive && anyPaused ? (daysLeft ? `Paused ${daysLeft}d` : 'Paused') : 'Pause…');
  }
  const tzLabel = $('#timezone-label');
  if (tzLabel) tzLabel.textContent = s.timezone;
  const navMc = $('#nav-multicam');
  if (navMc) navMc.hidden = !s.multicam_enabled;
  const mobMc = $('#mobile-nav-multicam');
  if (mobMc) mobMc.hidden = !s.multicam_enabled;

  const alive = state.heartbeat && Date.now() / 1000 - Number(state.heartbeat) < 180;
  const wLabel = $('#worker-label');
  if (wLabel) wLabel.textContent = alive ? 'Worker running' : 'Worker offline';
  document.querySelectorAll('.worker-indicator').forEach(dot => {
    dot.className = 'worker-indicator ' + (alive ? 'online' : 'offline');
  });

  const att = state.attention || {};
  const libIssues = (att.needs_caption || 0) + (att.clip_errors || 0);
  setNavBadge('#nav-badge-instagram', att.ig_review || 0, 'instagram');
  setNavBadge('#nav-badge-youtube', att.yt_drafts || 0, 'youtube');
  setNavBadge('#nav-badge-tiktok', att.tt_waiting || 0, 'tiktok');
  setNavBadge('#nav-badge-library', libIssues, 'library');
  setNavBadge('#nav-badge-queue', state.issues || 0, 'queue');
  document.querySelectorAll('[data-channel-dot]').forEach(dot => {
    const st = channelStatus(dot.dataset.channelDot).state;
    dot.className = 'nav-dot ' + st;
  });
}

async function refresh(preserveScroll = false) {
  const y = preserveScroll ? window.scrollY : null;
  await loadState();
  if (!$('#editor')?.open) {
    await render();
    if (y !== null) window.scrollTo?.(0, y);
  }
}

async function render() {
  const version = ++renderVersion;
  const route = (location.hash.slice(1) || 'queue').split('/')[0];
  const page = Object.hasOwn(titles, route) ? route : 'queue';
  const changed = page !== currentPage;
  currentPage = page;
  const content = $('#content');
  document.querySelectorAll('.sidebar nav a, .mobile-nav a').forEach(link => {
    const active = (link.dataset.views || link.dataset.page).split(' ').includes(page);
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  const bc = $('#breadcrumb');
  if (bc) bc.textContent = titles[page];
  document.title = titles[page] + ' — Reelflow';
  if (changed) {
    renderedPage = '';
    records = [];
    content.innerHTML = pageFrame(page, header(titles[page], '') + '<p class="loading" role="status">Loading…</p>');
    content.setAttribute('aria-busy', 'true');
    window.scrollTo?.(0, 0);
  }
  try {
    await renderPage(page, version);
    if (version === renderVersion && changed) content.focus({ preventScroll: true });
  } catch (error) {
    if (version !== renderVersion || $('#shell')?.hidden) return;
    if (renderedPage === page) {
      toast('Could not refresh ' + titles[page] + '. ' + error.message, true);
      return;
    }
    content.innerHTML = pageFrame(page, header(titles[page], '') +
      empty('Couldn’t load ' + titles[page], esc(error.message), '<button type="button" class="button" data-action="retry-view">Try again</button>', 'refresh'));
    if (changed) content.focus({ preventScroll: true });
  } finally {
    if (version === renderVersion) content.removeAttribute('aria-busy');
  }
}

function pageFrame(page, html) {
  const logs = [['history', 'Published'], ['insights', 'Audience & voice'], ['activity', 'Activity log']];
  const settingsViews = ['settings', 'connections', 'connect-youtube', 'connect-tiktok'];
  if (page === 'queue' || page === 'songs') {
    const plan = [['queue', 'Plan'], ['songs', 'Song spacing']];
    return `<nav class="workspace-tabs" aria-label="Schedule">${plan.map(([id, name]) =>
      `<a href="#${id}" ${id === page ? 'aria-current="page"' : ''}>${name}</a>`
    ).join('')}</nav>` + html;
  }
  if (logs.some(([id]) => id === page)) {
    return `<nav class="workspace-tabs" aria-label="Records">${logs.map(([id, name]) =>
      `<a href="#${id}" ${id === page ? 'aria-current="page"' : ''}>${name}</a>`
    ).join('')}</nav>` + html;
  }
  if (settingsViews.includes(page)) {
    const links = [['settings', 'Workspace'], ['connections', 'Connections']];
    return `<nav class="workspace-tabs" aria-label="Settings">${links.map(([id, name]) =>
      `<a href="#${id}" ${(id === page || (id === 'connections' && page.startsWith('connect-'))) ? 'aria-current="page"' : ''}>${name}</a>`
    ).join('')}</nav>` + html;
  }
  return html;
}

async function renderPage(page, version) {
  const youtubePage = page === 'youtube';
  const youtubeSettings = page === 'connect-youtube';
  const s = state.settings;
  let html = '', nextRecords = [];
  if (page === 'queue') {
    const calendar = await api('/api/schedule');
    if (version !== renderVersion) return;
    scheduleData = calendar;
    nextRecords = calendar.days.flatMap(d => [...d.main, ...d.trial]);
    html = scheduleWorkspace(calendar);
  }
  if (page === 'songs') {
    const data = await api('/api/songs/spacing');
    if (version !== renderVersion) return;
    html = songSpacing(data);
  }
  if (page === 'instagram') {
    nextRecords = await api(`/api/jobs?status=${instagramView}&lane=${filter === 'all' ? '' : filter}&offset=${offset}&limit=50`);
    if (version !== renderVersion) return;
    const filters = [['all', 'All Reels'], ['main', 'Grid'], ['trial', 'Trials']];
    html = channelHeader('Instagram', 'instagram', `<button class="button small" type="button" data-action="rebuild-schedule">${icon('refresh')}Rebuild queue</button>` + uploadButton);
    if (s.trials_blocked) {
      html += `<aside class="notice trial-blocked"><p><strong>Trial Reels need attention.</strong> ${esc(s.trials_blocked)}</p><button type="button" class="button small" data-action="unblock-trials">Try again</button></aside>`;
    }
    html += channelQueueHeader('instagram', instagramView, [['upcoming', 'Queue'], ['review', 'Review'], ['scheduled', 'Scheduled'], ['published', 'History'], ['rejected', 'Rejected']]);
    html += `<div class="channel-subfilter"><label>Reel type <select id="instagram-lane">${filters.map(([id, label]) => `<option value="${id}" ${filter === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label></div>`;
    html += nextRecords.length
      ? nextRecords.map(jobRow).join('') + pager(nextRecords.length)
      : instagramView === 'upcoming' ? setupStages() : empty('Nothing in this view', 'Switch to Queue to see upcoming Reels.', '', 'film');
  }
  if (page === 'library') {
    const [clips, sets] = await Promise.all([api(`/api/clips?offset=${offset}&limit=50&view=${libraryView}`), api('/api/batches')]);
    if (version !== renderVersion) return;
    nextRecords = clips;
    librarySets = sets;
    html = libraryHtml(clips, sets);
  }
  if (page === 'history') {
    nextRecords = await api(`/api/jobs?status=${filter === 'rejected' ? 'rejected' : 'published'}&offset=${offset}&limit=50`);
    if (version !== renderVersion) return;
    html = header('Published', 'Instagram posting history.', `<div class="tabs"><button type="button" class="tab ${filter !== 'rejected' ? 'active' : ''}" data-filter="all">Published</button><button type="button" class="tab ${filter === 'rejected' ? 'active' : ''}" data-filter="rejected">Rejected</button></div>`);
    html += nextRecords.length
      ? nextRecords.map(jobRow).join('') + pager(nextRecords.length)
      : empty(filter === 'rejected' ? 'Nothing rejected.' : 'Your first Reel starts here.', filter === 'rejected' ? 'Clips you reject from the queue will stay here for reference or restoration.' : 'Once a Reel publishes, its caption, destination and posting time will appear here.', '<a class="button" href="#queue">See schedule</a>', 'check');
  }
  if (page === 'activity') {
    nextRecords = await api(`/api/events?offset=${offset}&limit=50`);
    if (version !== renderVersion) return;
    html = header('Activity log', '');
    html += nextRecords.length
      ? nextRecords.map(r => `<div class="log-row"><time>${day(r.at)}<br>${clock(r.at)}</time><span>${badge(r.level, r.level === 'error' ? 'rust' : r.level === 'warning' ? 'amber' : '')}</span><p>${esc(r.message)}${r.job_id ? ' · Post #' + r.job_id : ''}</p></div>`).join('') + pager(nextRecords.length)
      : empty('Quiet for now.', 'Your activity log fills automatically as footage arrives and the worker runs.', '', 'activity');
  }
  if (page === 'insights') {
    const data = await api('/api/insights');
    if (version !== renderVersion) return;
    nextRecords = data.posts;
    html = header('Audience & voice', '');
    html += `<div class="insights-summary">${icon('spark')}<div><strong>${nextRecords.length ? nextRecords.length + ' recent posts in your voice reference' : 'Your account sets the tone.'}</strong><p>${esc(data.note)} Captions use recent posts, available engagement, three silent frames and your notes.</p></div>${badge(state.metric_samples + ' mature samples', state.metric_samples ? 'green' : '')}</div>`;
    if (nextRecords.length) {
      html += `<div class="table-wrap insights-desktop-table"><table><thead><tr><th>Post / caption</th><th>Date</th><th>Views</th><th>Reach</th><th>Likes</th><th>Saves</th><th>Shares</th></tr></thead><tbody>${nextRecords.map(r => `<tr><td><span class="caption-cell">${esc(r.caption || 'No caption')}${r.permalink ? ` <a href="${safeLink(r.permalink)}" target="_blank" rel="noopener noreferrer" aria-label="Open Instagram post">↗</a>` : ''}</span>${r.metrics_error ? '<span class="help">Insights unavailable; check permissions.</span>' : ''}</td><td>${day(r.timestamp)}</td>${['views', 'reach', 'likes', 'saves', 'shares'].map(k => `<td>${r[k] === null ? '—' : Number(r[k]).toLocaleString()}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      html += `<div class="insights-mobile-cards">${nextRecords.map(r => `<article class="insight-card">
        <div class="insight-card-meta"><span>${day(r.timestamp)}</span>${r.permalink ? `<a href="${safeLink(r.permalink)}" target="_blank" rel="noopener noreferrer">Open ↗</a>` : ''}</div>
        <p class="insight-card-caption">${esc(r.caption || 'No caption')}</p>
        ${r.metrics_error ? '<p class="help">Insights unavailable; check permissions.</p>' : ''}
        <div class="insight-metrics">${[['Views', 'views'], ['Reach', 'reach'], ['Likes', 'likes'], ['Saves', 'saves'], ['Shares', 'shares']].map(([lbl, k]) => `<div><small>${lbl}</small><strong>${r[k] === null ? '—' : Number(r[k]).toLocaleString()}</strong></div>`).join('')}</div>
      </article>`).join('')}</div>`;
    } else {
      html += empty('Let your past posts do the talking.', 'Connect Instagram in Settings. The next worker pass imports recent captions and available performance.', '<a class="button" href="#connections">Connect Instagram</a>', 'instagram');
    }
  }
  if (youtubePage) {
    const data = await api(`/api/youtube?view=${youtubeView}&offset=${youtubeOffset}`);
    if (version !== renderVersion) return;
    youtubeData = data;
    html = youtubeWorkspace(data);
  }
  if (page === 'tiktok') {
    const data = await api(`/api/tiktok/jobs?view=${tiktokView}&offset=${tiktokOffset}`);
    if (version !== renderVersion) return;
    html = tiktokWorkspace(data);
  }
  if (page === 'settings') html = settingsView();
  if (['connections', 'connect-youtube', 'connect-tiktok'].includes(page)) {
    if (youtubeSettings) {
      const data = await api('/api/youtube');
      if (version !== renderVersion) return;
      youtubeData = data;
    }
    html = connectionWorkspace(page);
  }
  if (page === 'multicam') {
    if (!s.multicam_enabled) {
      html = header('Multicam editor', 'Turn it on in Settings to sync camera angles to a mix and cut a full edit plus social clips.') +
        empty('The multicam editor is off.', 'Turn it on under Settings → Footage → Multicam editor.', `<a href="#settings" class="button">Open Settings ${icon('arrow')}</a>`, 'camera');
    } else {
      const data = await api('/api/multicam');
      if (version !== renderVersion) return;
      mcData = data;
      await mcEnter(data);
      if (version !== renderVersion) return;
      html = multicamView(data);
    }
  }
  if (version !== renderVersion) return;
  records = nextRecords;
  renderedPage = page;
  $('#content').innerHTML = pageFrame(page, html);
  icons();
  bindForms();
  if (page === 'tiktok') {
    $('#content').querySelectorAll('[data-tiktok-view]').forEach(button => button.addEventListener('click', () => {
      tiktokView = button.dataset.tiktokView; tiktokOffset = 0; render().catch(e => toast(e.message, true));
    }));
    $('#content').querySelectorAll('[data-tiktok-page]').forEach(button => button.addEventListener('click', () => {
      tiktokOffset = Math.max(0, tiktokOffset + (button.dataset.tiktokPage === 'next' ? 50 : -50)); render().catch(e => toast(e.message, true));
    }));
    $('#content').querySelectorAll('[data-tiktok-control]').forEach(button => button.addEventListener('click', () => busy(button, async () => {
      if (button.dataset.tiktokControl === 'sync-grid') {
        const result = await api('/api/tiktok/sync-grid', 'POST');
        tiktokView = result.waiting || result.review ? 'review' : 'queue';
        tiktokOffset = 0;
        await refresh();
        const synced = (result.linked || 0) + (result.waiting || 0);
        if (synced) toast(`${synced} upcoming TikTok post${synced === 1 ? '' : 's'} linked to Instagram Grid Reels.`);
        else toast('No upcoming Instagram Grid Reels to mirror right now.');
      } else if (button.dataset.tiktokControl === 'build') {
        const result = await api('/api/tiktok/build', 'POST');
        tiktokView = 'queue';
        tiktokOffset = 0;
        await refresh();
        toast(result.created ? `${result.created} TikTok post${result.created === 1 ? '' : 's'} added from footage.` : 'No new eligible clips (3s–10m) waiting to be added.');
      }
    })));
  }
  if (youtubePage || youtubeSettings) {
    bindYoutube();
    if (youtubePage && youtubeFocus) {
      const id = youtubeFocus; youtubeFocus = null;
      await openYoutubeJob(id);
    }
  }
}

/* ============================================================
   DESK STATUS QUICK SHEET (MOBILE + DESKTOP)
   ============================================================ */
function pausedLabel(id) {
  const until = state?.paused_until?.[id] || 0;
  if (until > Date.now() / 1000) return 'Paused until ' + day(until);
  return channelStatus(id).state === 'paused' ? 'Paused' : channelStates[channelStatus(id).state];
}

function openDeskStatusSheet() {
  const s = state.settings;
  const alive = state.heartbeat && Date.now() / 1000 - Number(state.heartbeat) < 180;
  const ig = channelStatus('instagram'), yt = channelStatus('youtube'), tt = channelStatus('tiktok');
  const dialog = $('#editor');
  $('#editor-title').textContent = 'Publishing & pause';
  $('#editor-body').innerHTML = `
    <div class="desk-sheet-group">
      <div class="desk-sheet-row">
        <div><strong>${esc(s.brand_name)}</strong><p class="help" style="margin:0">${state.account ? '@' + esc(state.account.username) : 'No Instagram connected'}</p></div>
        ${state.demo
          ? badge('Local preview', '')
          : `<button type="button" class="button small" data-toggle-dry-run>${s.dry_run ? 'Dry run · Go live' : 'Live · Switch to dry run'}</button>`}
      </div>
      <div class="desk-sheet-row">
        <span class="worker-row"><span class="worker-indicator ${alive ? 'online' : 'offline'}"></span>${alive ? 'Worker running' : 'Worker offline'}</span>
        <span class="help" style="margin:0">${esc(s.timezone)}</span>
      </div>
    </div>
    <div class="desk-sheet-group">
      <p class="help" style="margin:0 0 8px"><strong>Pause or resume all channels</strong></p>
      <div class="snooze-grid">
        <button type="button" class="primary small" data-pause-all="resume">${icon('play')}Resume all</button>
        <button type="button" class="button small" data-pause-all="pause">${icon('pause')}Pause all</button>
        <button type="button" class="button small" data-pause-all="1">Pause 1d</button>
        <button type="button" class="button small" data-pause-all="3">Pause 3d</button>
        <button type="button" class="button small" data-pause-all="7">Pause 7d</button>
        <button type="button" class="button small" data-pause-all="14">Pause 14d</button>
      </div>
      <form id="custom-snooze-form" class="inline-actions" style="margin-top:8px">
        <input name="days" type="number" min="1" max="90" value="5" aria-label="Days to pause" style="width:76px;min-height:36px">
        <button type="submit" class="button small">Pause all for N days</button>
      </form>
    </div>
    <div class="desk-sheet-group">
      <div class="desk-sheet-row">
        <div><strong>Instagram</strong><p class="help" style="margin:0">${esc(ig.name ? ig.name + ' · ' : '')}${esc(pausedLabel('instagram'))}</p></div>
        <button type="button" class="button small" data-quick-pause="instagram">${s.paused ? icon('play') + 'Resume' : icon('pause') + 'Pause'}</button>
      </div>
      <div class="desk-sheet-row">
        <div><strong>YouTube</strong><p class="help" style="margin:0">${esc(yt.name ? yt.name + ' · ' : '')}${esc(pausedLabel('youtube'))}</p></div>
        ${state.youtube_connected
          ? `<button type="button" class="button small" data-quick-pause="youtube">${state.youtube_paused ? icon('play') + 'Resume' : icon('pause') + 'Pause'}</button>`
          : `<a class="button small" href="#connect-youtube">Connect</a>`}
      </div>
      <div class="desk-sheet-row">
        <div><strong>TikTok</strong><p class="help" style="margin:0">${esc(tt.name ? tt.name + ' · ' : '')}${esc(pausedLabel('tiktok'))}</p></div>
        ${state.tiktok_connected
          ? `<button type="button" class="button small" data-quick-pause="tiktok">${state.tiktok_paused ? icon('play') + 'Resume' : icon('pause') + 'Pause'}</button>`
          : `<a class="button small" href="#connect-tiktok">Connect</a>`}
      </div>
      <div class="desk-sheet-row">
        <div><strong>Alerts (ntfy)</strong><p class="help" style="margin:0">${s.ntfy_topic ? `Topic: ${esc(s.ntfy_topic)}` : 'Not configured — set a topic for failure alerts'}</p></div>
        <a class="button small" href="#settings">${s.ntfy_topic ? 'Configure' : 'Set up'}</a>
      </div>
    </div>
    <div class="drawer-actions">
      ${s.multicam_enabled ? '<a class="button" href="#multicam">Multicam</a>' : ''}
      <a class="button" href="#history">Records</a>
      <a class="button" href="#settings">Settings</a>
      <a class="button" href="#connections">Connections</a>
      <button type="button" class="button danger" data-quick-logout>Sign out</button>
    </div>`;
  icons();
  $('#editor-body').querySelector('[data-quick-logout]')?.addEventListener('click', () => {
    dialog.close();
    $('#logout')?.click();
  });
  $('#editor-body').querySelector('[data-toggle-dry-run]')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    await api('/api/settings', 'PATCH', { values: { dry_run: !state.settings.dry_run } });
    await refresh(true);
    toast(state.settings.dry_run ? 'Switched to Dry run.' : 'Live publishing enabled.');
    openDeskStatusSheet();
  }));
  $('#editor-body').querySelectorAll('[data-pause-all]').forEach(btn => btn.addEventListener('click', () => busy(btn, async () => {
    const v = btn.dataset.pauseAll;
    const body = v === 'resume' ? { scope: 'all', paused: false } : v === 'pause' ? { scope: 'all', paused: true } : { scope: 'all', paused: true, days: Number(v) };
    const res = await api('/api/pause', 'POST', body);
    await refresh(true);
    toast(res.message);
    openDeskStatusSheet();
  })));
  $('#custom-snooze-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const days = Number(e.currentTarget.elements.days.value);
    if (!days || days < 1) return;
    await busy(e.submitter, async () => {
      const res = await api('/api/pause', 'POST', { scope: 'all', paused: true, days });
      await refresh(true);
      toast(res.message);
      openDeskStatusSheet();
    });
  });
  $('#editor-body').querySelectorAll('[data-quick-pause]').forEach(btn => btn.addEventListener('click', () => busy(btn, async () => {
    await toggleChannelPause(btn.dataset.quickPause);
    openDeskStatusSheet();
  })));
  if (!dialog.open) dialog.showModal();
}

async function toggleChannelPause(platform) {
  const isPaused = platform === 'instagram' ? state.settings.paused : platform === 'youtube' ? state.youtube_paused : state.tiktok_paused;
  const res = await api('/api/pause', 'POST', { scope: platform, paused: !isPaused });
  await refresh(true);
  toast(res.message);
}

/* ============================================================
   YOUTUBE
   ============================================================ */
const youtubeOptions = {
  visibility: [['public', 'Public'], ['unlisted', 'Unlisted'], ['private', 'Private']],
  category: [['10', 'Music'], ['22', 'People & Blogs'], ['24', 'Entertainment']],
};
const youtubeStates = { draft: 'Needs review', queued: 'Scheduled', uploading: 'Uploading', uploaded: 'Uploaded', skipped: 'Skipped', failed: 'Needs attention', uncertain: 'Check YouTube Studio', invalid: 'File needs attention' };
const youtubeKind = kind => kind === 'short' ? 'Short' : 'Full set';

function youtubeSelect(name, label, options, current) {
  return `<label class="field">${label}<select name="${name}">${options.map(([value, text]) => `<option value="${value}" ${current === value ? 'selected' : ''}>${text}</option>`).join('')}</select></label>`;
}
function youtubeToggle(name, label, checked, help = '') {
  return `<label class="youtube-toggle"><span><strong>${label}</strong>${help ? `<small>${help}</small>` : ''}</span><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}></label>`;
}
function youtubeNumber(name, label, value, max) {
  return `<label class="field">${label}<input type="number" name="${name}" min="0" max="${max}" value="${value}" required></label>`;
}

function youtubeSetup(data) {
  const account = data.account;
  return `<section class="youtube-panel" aria-labelledby="youtube-channel-title">
   <h2 id="youtube-channel-title">Account setup</h2>
   ${account?.error && !data.connected ? `<p class="editor-error">${esc(account.error)}</p>` : ''}
   ${data.client_id ? `<div class="inline-actions"><button type="button" class="button" data-yt-control="reconnect">${data.connected || account?.error ? 'Reconnect Google' : 'Sign in with Google'}</button>
     ${account ? `<button type="button" class="button" data-yt-control="check-connection">Check connection</button>` : ''}
     ${data.connected ? `<button class="text-button" type="button" data-yt-control="disconnect">Disconnect</button>` : ''}</div>` : ''}
   <details id="youtube-connection" ${data.client_id ? '' : 'open'}><summary>Google app credentials</summary>
    <details class="connection-help"><summary>How to set up Google Cloud</summary>
    <ol class="youtube-steps">
     <li>In <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener noreferrer">Google Cloud</a>, select or create a project and enable <strong>YouTube Data API v3</strong>.</li>
     <li>Set up the <a href="https://console.cloud.google.com/auth/overview" target="_blank" rel="noopener noreferrer">Google Auth Platform</a>. If the app is in Testing, add your Google account under <strong>Audience → Test users</strong>.</li>
     <li>Under <strong>Clients</strong>, create a <strong>Web application</strong> and add this authorized redirect URI.</li>
    </ol>
    </details>
    <label class="field">Authorized redirect URI<input id="youtube-callback" value="${esc(data.callback)}" readonly></label>
    <button type="button" class="button small" data-yt-control="copy">Copy redirect URI</button>
    <form id="youtube-credentials">
     <label class="field">Client ID<input name="client_id" value="${esc(data.client_id)}" required maxlength="300" autocomplete="off" placeholder="….apps.googleusercontent.com"></label>
     <label class="field">Client secret<input name="client_secret" type="password" maxlength="1000" autocomplete="new-password" ${data.client_id ? '' : 'required'} placeholder="${data.client_id ? 'Leave blank to keep the saved secret' : 'Paste the secret from Google Cloud'}"></label>
     <div class="inline-actions"><button class="primary" type="submit">${data.connected ? 'Reconnect Google' : 'Save & connect Google'} ${icon('arrow')}</button></div>
    </form>
   </details>
  </section>`;
}

function youtubePreferences(data) {
  const p = data.preferences;
  const landscapeOptions = [
    ['pad', 'Convert to 9:16 Short (blurred background, no crop)'],
    ['original', 'Upload as regular horizontal video (16:9)'],
    ['skip', 'Skip horizontal clips (vertical/square only)'],
  ];
  return `<section class="youtube-panel" aria-labelledby="youtube-preferences-title">
 <details id="youtube-preferences" open><summary id="youtube-preferences-title">Automation &amp; defaults</summary>
 <form id="youtube-preferences-form">
  <p class="help mirror-rule">${icon('check')}YouTube always matches your Instagram grid and TikTok: every grid Reel goes out here too, at the same time with the same caption. Move or hold a post on any of the three and the others follow.</p>
  ${youtubeSelect('landscape_mode', 'Horizontal videos (like DJ sets)', landscapeOptions, p.landscape_mode || 'pad')}
  <h3>Defaults for new uploads</h3>
  <div class="form-row">${youtubeSelect('visibility', 'Visibility', youtubeOptions.visibility, p.visibility)}${youtubeSelect('category', 'Category', youtubeOptions.category, p.category)}</div>
  ${youtubeToggle('made_for_kids', 'Made for kids', p.made_for_kids)}
  <label class="field">Description footer<textarea name="description_footer" rows="3" maxlength="2000" placeholder="Booking email, links or credits">${esc(p.description_footer)}</textarea></label>
  <details class="workspace-tools" style="margin:12px 0"><summary>Full-set schedule (advanced)</summary>
   <p class="help">Full sets are long videos that only go to YouTube, so they keep a schedule of their own. Times use ${esc(data.timezone)}.</p>
   ${youtubeToggle('auto_approve', 'Schedule new full sets automatically', p.auto_approve, 'Otherwise they wait in Review for your OK.')}
   <div class="form-row">${youtubeNumber('sets_every_days', 'Days between full sets', p.sets_every_days, 90)}${youtubeNumber('set_hour', 'Set upload hour', p.set_hour, 23)}</div>
  </details>
  <button class="primary" type="submit">Save preferences</button>
 </form></details></section>`;
}

const CUT_PAYOFF = { rise: true, drop: true };
function cutLine(cut, compact = false) {
  if (!cut || !cut.kind) return '';
  const cams = (cut.cameras || []).filter(c => c.camera);
  const camText = cams.length
    ? cams.map(c => `${esc(c.label || 'Camera ' + c.camera)}${c.share != null && cams.length > 1 ? ` ${Math.round(c.share * 100)}%` : ''}`).join(', ')
    : (cut.lead_label ? esc(cut.lead_label) : '');
  const parts = [
    `<span class="cut-kind ${CUT_PAYOFF[cut.kind] ? 'payoff' : 'tease'}">${esc(cut.title || cut.kind)}${cut.bars ? ` · ${cut.bars} bars` : ''}</span>`,
    camText ? `<span class="cut-cams" title="Cameras in this clip${cut.lead_label ? ', led by ' + esc(cut.lead_label) : ''}">${icon('camera')}${camText}</span>` : '',
    !compact && cut.look && cut.look !== 'none' ? `<span class="cut-look">${esc(cut.look)} look</span>` : '',
    !compact && cut.favourite ? '<span class="cut-fav">Your favourite moment</span>' : '',
  ].filter(Boolean);
  return `<span class="cut-line" title="${esc(`Cut from ${cut.set || 'a multicam edit'}`)}">${parts.join('')}</span>`;
}

function channelPostRow({ name, caption = '', clipId = null, format, when, status, tone = '', detail = '', progress = null, actions, rowAttr = '', cut = null }) {
  return `<article class="channel-post" ${rowAttr}>
  ${clipId ? `<img src="/api/preview/${esc(clipId)}" alt="" loading="lazy">` : `<span class="channel-post-placeholder">${icon('film')}</span>`}
  <div class="channel-post-copy"><h3 title="${esc(name)}">${esc(agendaTitle(name))}</h3>
   <p><span>${format}</span>${caption ? ` · ${esc(caption)}` : ''}</p>
   ${cutLine(cut, true)}
   ${progress === null ? '' : `<progress max="100" value="${progress}" aria-label="Upload progress"></progress>`}</div>
  <div class="channel-post-time">${when ? `<strong>${day(when)}</strong><span>${clock(when)}</span>` : '<span>Unscheduled</span>'}</div>
  <div class="channel-post-state">${badge(status, tone)}${detail ? `<span>${esc(detail)}</span>` : ''}</div>
  <div class="channel-post-actions">${actions || ''}</div>
 </article>`;
}

function youtubeQueueRow(job) {
  const when = job.uploaded_at || job.scheduled_at;
  const status = job.status === 'queued' && !job.scheduled_at ? 'Awaiting a slot' : job.manual && job.status === 'queued' ? 'Upload requested' : youtubeStates[job.status];
  return channelPostRow({
    name: job.title, caption: job.source_name, clipId: job.kind === 'short' ? job.source_key : null,
    format: youtubeKind(job.kind), when, status,
    tone: job.status === 'uploaded' ? 'green' : job.error ? 'rust' : job.status === 'draft' ? 'amber' : '',
    detail: job.actual_visibility || job.visibility,
    progress: job.status === 'uploading' && job.total_bytes ? Math.round(100 * job.uploaded_bytes / job.total_bytes) : null,
    rowAttr: `data-row-open="youtube:${job.id}"`,
    actions: `<button type="button" class="button small" data-youtube-job="${job.id}" aria-label="Review ${esc(job.title)}">${job.status === 'uploaded' ? 'Details' : 'Review'}</button>` +
      (job.kind === 'short' && job.status === 'queued' ? `<button type="button" class="button small" data-route="now" data-clip="${esc(job.source_key)}" data-platform="youtube">Post now…</button>` : ''),
  });
}

function youtubeMirrorSummary(data) {
  if (!data.connected) return '';
  const counts = data.mirrors || {};
  const labels = {
    linked: 'following grid Reels', review: 'need review or attention', separate: 'already on YouTube from before',
    format: 'need square/vertical ≤ 3 min', preparing: 'still preparing', missing: 'missing exports',
    excluded: 'exclude YouTube', awaiting_sync: 'waiting to sync',
  };
  const reasons = Object.entries(labels).filter(([key]) => counts[key]).map(([key, label]) => `${counts[key]} ${label}`);
  return `<div class="youtube-panel">
   <div class="inline-actions" style="justify-content:space-between">
     <div><h3>Matches your Instagram grid</h3><p class="help" style="margin:2px 0 0">${reasons.length ? reasons.join(' · ') : 'No upcoming grid Reels to mirror.'}</p></div>
     <button type="button" class="button small" data-yt-control="sync-grid">Sync now</button>
   </div>
  </div>`;
}

function youtubeWorkspace(data) {
  const drafts = data.counts?.draft || 0;
  const controls = `${drafts ? `<button class="primary small" type="button" data-yt-control="approve-all">Approve all drafts (${drafts})</button>` : ''}<button class="button small" type="button" data-yt-control="upload">${icon('plus')}Add full set</button>`;
  const tabs = [['queue', 'Queue'], ['drafts', drafts ? `Review (${drafts})` : 'Review'], ['scheduled', 'Scheduled'], ['uploaded', 'History'], ['skipped', 'Skipped']];
  const emptyCopy = {
    queue: ['No uploads in the queue', 'Grid Reels mirror here automatically once YouTube is signed in, or add a full set / Short below.'],
    drafts: ['Nothing to review', 'New drafts and uploads that need attention will appear here.'],
    scheduled: ['No scheduled uploads', 'Approve a draft or sync grid Reels to fill the schedule.'],
    uploaded: ['No uploads yet', 'Finished uploads will appear here with their visibility and a link to YouTube Studio.'],
    skipped: ['No skipped uploads', 'You can restore skipped drafts when you’re ready.'],
  }[youtubeView];
  return channelHeader('YouTube', 'youtube', controls) + `
   <section class="youtube-queue" aria-label="YouTube posts">
    ${channelQueueHeader('youtube', youtubeView, tabs)}
    ${(youtubeView === 'scheduled' || youtubeView === 'queue') ? youtubeMirrorSummary(data) : ''}
    ${data.jobs.length ? data.jobs.map(youtubeQueueRow).join('') : empty(emptyCopy[0], emptyCopy[1], youtubeView === 'queue' ? '<a class="button" href="#library">Open footage</a>' : '', 'film')}
    ${youtubeOffset || data.more ? `<div class="pager"><button class="button small" type="button" data-yt-control="previous" ${youtubeOffset ? '' : 'disabled'}>Previous</button><span>${youtubeOffset + 1}–${youtubeOffset + data.jobs.length}</span><button class="button small" type="button" data-yt-control="next" ${data.more ? '' : 'disabled'}>Next</button></div>` : ''}
   </section>`;
}

function youtubeEditForm(job) {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const localTime = job.pinned && job.scheduled_at ? new Date((job.scheduled_at * 1000) - new Date(job.scheduled_at * 1000).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  return `<form id="youtube-edit">
 <label class="field">Title<input name="title" value="${esc(job.title)}" required maxlength="100"></label>
 <label class="field">Description<textarea name="description" rows="4" maxlength="5000">${esc(job.description)}</textarea></label>
 <div class="form-row">${youtubeSelect('visibility', 'Visibility', youtubeOptions.visibility, job.visibility)}${youtubeSelect('category', 'Category', youtubeOptions.category, job.category)}</div>
 ${youtubeToggle('made_for_kids', 'Made for kids', job.made_for_kids)}
 <label class="field">Choose upload time <span>Optional · ${esc(timezone)}. Leave blank to use the automatic schedule.</span><input type="datetime-local" name="scheduled_at" value="${localTime}"></label>
 <button class="primary" type="submit">Save details</button>
 </form>`;
}

function youtubeJobActions(job) {
  const button = (action, label, style = 'button') => `<button type="button" class="${style}" data-yt-job-action="${action}">${label}</button>`;
  if (job.status === 'draft' || job.status === 'queued') {
    return `<div class="inline-actions">${job.status === 'draft' ? button('approve', 'Approve for schedule', 'primary') : button('hold', 'Hold for review')}
     ${state.youtube_connected ? button('upload_now', job.kind === 'short' ? 'Post now…' : 'Upload now') : ''}${button('skip', 'Skip')}</div>`;
  }
  if (job.status === 'invalid') return button('skip', 'Dismiss');
  if (job.status === 'skipped' && !job.error) return button('restore', 'Restore draft');
  if (job.status === 'failed' || job.status === 'uncertain') {
    return `${job.status === 'failed' ? button('retry', 'Retry upload', 'primary') : ''}
     ${job.saved_session || job.status === 'uncertain' ? `<details class="youtube-recovery"><summary>Resolve in YouTube Studio</summary>
      <p class="help">Open YouTube Studio and check whether the video arrived before resetting the upload.</p>
      <a class="button small" href="https://studio.youtube.com/" target="_blank" rel="noopener noreferrer">Open Studio ${icon('external')}</a>
      <label class="field">Video ID if found<input id="youtube-video-id" maxlength="11" pattern="[A-Za-z0-9_-]{11}"></label>
      <div class="inline-actions">${button('confirm_uploaded', 'Mark as uploaded')}${button('confirm_absent', 'I checked. Create a new draft.')}</div></details>` : ''}`;
  }
  return '';
}

function quickMoveBox(kind, id, currentLane, scheduledAt) {
  const defaultDay = localDateIso(scheduledAt || Date.now() / 1000 + 86400);
  const lanes = kind === 'job'
    ? [['main', 'Grid Reel'], ['trial', 'Trial Reel'], ...(state.youtube_connected ? [['youtube', 'YouTube Short']] : []), ...(state.tiktok_connected ? [['tiktok', 'TikTok']] : [])]
    : kind === 'youtube' ? [['youtube', 'YouTube']] : [['tiktok', 'TikTok']];
  return `<details class="quick-move-box"><summary>${icon('calendar')}Move to another day or hold</summary>
    <form class="quick-move-form" data-quick-move="${kind}:${id}">
      <div class="form-row">
        <label class="field">Day<input type="date" name="day" value="${esc(defaultDay)}" min="${localDateIso()}" required></label>
        <label class="field">Destination<select name="lane">${lanes.map(([v, l]) => `<option value="${v}" ${v === currentLane ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
      <p class="help">Grid Reels, YouTube and TikTok always move together.</p>
      <div class="inline-actions">
        <button type="submit" class="button small">Move post</button>
        <button type="button" class="button small" data-quick-hold="${kind}:${id}">Put on hold</button>
      </div>
    </form>
  </details>`;
}

function currentLaneOf(form) { return form.elements.lane?.value || ''; }

function bindQuickMove() {
  const form = $('#editor-body [data-quick-move]');
  if (!form) return;
  const [kind, id] = form.dataset.quickMove.split(':');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(form);
    await busy(e.submitter, async () => {
      const r = await api('/api/schedule/place', 'POST', { kind, id: String(id), lane: fd.get('lane'), day: fd.get('day') });
      $('#editor').close();
      toast(`Moved to ${day(r.at)} at ${clock(r.at)}.`);
      await refresh(true);
    });
  });
  $('#editor-body [data-quick-hold]')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    await api('/api/schedule/hold', 'POST', { kind, id: String(id) });
    $('#editor').close();
    toast(kind === 'job' && currentLaneOf(form) === 'trial' ? 'Put on hold.' : 'Put on hold on Instagram, YouTube and TikTok.');
    await refresh(true);
  }));
}

async function openYoutubeJob(id) {
  const job = await api('/api/youtube/jobs/' + Number(id));
  const dialog = $('#editor');
  $('#editor-title').textContent = youtubeKind(job.kind) + ' details';
  const editable = ['draft', 'queued', 'failed'].includes(job.status) && !job.saved_session;
  const link = job.video_id ? `<a class="button" href="https://studio.youtube.com/video/${encodeURIComponent(job.video_id)}/edit" target="_blank" rel="noopener noreferrer">Open in YouTube Studio ${icon('external')}</a>` : '';
  const when = job.uploaded_at || job.scheduled_at;
  const poster = job.kind === 'short' ? `poster="/api/preview/${esc(job.source_key)}"` : '';
  $('#editor-body').innerHTML = `${job.status !== 'invalid' ? `<video class="editor-video" src="/api/youtube/jobs/${job.id}/video" ${poster} controls playsinline preload="metadata"></video><p id="youtube-preview-error" class="help" hidden>Preview unavailable. <a download href="/api/youtube/jobs/${job.id}/video">Download the video</a>.</p>` : ''}
   <p class="editor-name">${esc(job.source_name)}</p>
   <p class="youtube-drawer-state">${badge(youtubeStates[job.status], job.error ? 'rust' : job.status === 'uploaded' ? 'green' : '')} <span>${esc(job.actual_visibility || job.visibility)}${when ? ` · ${day(when)} ${clock(when)}` : ''}</span></p>
   ${job.actual_visibility === 'private' && job.visibility !== 'private' ? `<p class="help">YouTube locked this upload to Private (unverified Google OAuth apps are forced to Private by YouTube).</p>` : ''}
   ${job.error ? `<p class="editor-error" role="alert">${esc(job.error)}</p>` : ''}
   ${job.kind === 'short' && job.source_key ? inlinePlatformsShell(job.source_key) : ''}
   ${editable ? youtubeEditForm(job) : `<h3>${esc(job.title)}</h3><p class="youtube-description">${esc(job.description)}</p>`}
   ${['queued', 'failed'].includes(job.status) ? quickMoveBox('youtube', job.id, 'youtube', job.scheduled_at) : ''}
   <div class="youtube-drawer-actions">${link}${youtubeJobActions(job)}</div>`;
  icons();
  bindQuickMove();
  if (job.kind === 'short' && job.source_key) bindInlinePlatforms(job.source_key, () => openYoutubeJob(job.id));
  const video = $('#editor-body video');
  video?.addEventListener('error', () => { video.hidden = true; $('#youtube-preview-error').hidden = false; });
  const form = $('#youtube-edit');
  form?.addEventListener('submit', async e => {
    e.preventDefault();
    const el = e.currentTarget.elements, whenVal = el.scheduled_at.value;
    await busy(e.submitter, async () => {
      await api('/api/youtube/jobs/' + job.id, 'PATCH', {
        title: el.title.value, description: el.description.value,
        visibility: el.visibility.value, category: el.category.value, made_for_kids: el.made_for_kids.checked,
        scheduled_at: whenVal ? new Date(whenVal).getTime() / 1000 : null, sync_linked: true,
      });
      await render();
      await openYoutubeJob(job.id);
      toast('Upload details saved.');
    });
  });
  dialog.querySelectorAll('[data-yt-job-action]').forEach(button => button.addEventListener('click', () => busy(button, async () => {
    const action = button.dataset.ytJobAction;
    if (['approve', 'upload_now'].includes(action) && form && [...form.elements].some(el => el.name && (el.type === 'checkbox' ? el.checked !== el.defaultChecked : el.tagName === 'SELECT' ? el.value !== [...el.options].find(option => option.defaultSelected)?.value : el.value !== el.defaultValue))) {
      toast('Save your changes before scheduling this upload.', true); return;
    }
    if (action === 'upload_now' && job.kind === 'short') {
      await chooseDestinations(job.source_key, 'now', 'youtube', () => openYoutubeJob(job.id));
      return;
    }
    if (action === 'upload_now' && !window.confirm(`Upload “${job.title}” to YouTube as ${job.visibility} now?`)) return;
    if (action === 'confirm_absent' && !window.confirm('Confirm you checked YouTube Studio and this video was absent.')) return;
    const video_id = $('#youtube-video-id')?.value.trim() || '';
    if (action === 'confirm_uploaded' && !/^[A-Za-z0-9_-]{11}$/.test(video_id)) { toast('Enter the 11-character YouTube video ID.', true); return; }
    await api('/api/youtube/jobs/' + job.id + '/action', 'POST', { action, video_id });
    dialog.close();
    await refresh(true);
    toast(action === 'upload_now' ? 'Upload requested. Track progress in YouTube.' : 'Upload queue updated.');
  })));
  if (!dialog.open) dialog.showModal();
}

function bindYoutube() {
  const prefs = $('#youtube-preferences-form');
  prefs?.addEventListener('submit', async e => {
    e.preventDefault();
    const elements = e.currentTarget.elements;
    await busy(e.submitter, async () => {
      const values = { ...youtubeData.preferences };
      Object.keys(values).forEach(key => {
        const el = elements[key];
        if (el) values[key] = typeof values[key] === 'boolean' ? el.checked : typeof values[key] === 'number' ? Number(el.value) : el.value;
      });
      const res = await api('/api/youtube/preferences', 'PUT', values);
      await refresh(true);
      const settingsEl = $('#youtube-preferences');
      if (settingsEl) settingsEl.open = true;
      toast(res.updated_visibility ? `YouTube saved — updated ${res.updated_visibility} upcoming upload${res.updated_visibility === 1 ? '' : 's'} to ${values.visibility}.` : 'YouTube preferences saved.');
    });
  });
  $('#youtube-credentials')?.addEventListener('submit', async e => {
    e.preventDefault();
    const el = e.currentTarget.elements;
    await busy(e.submitter, async () => {
      await api('/api/youtube/credentials', 'PUT', { client_id: el.client_id.value, client_secret: el.client_secret.value });
      const connection = await api('/api/youtube/connect', 'POST');
      window.location.assign(connection.url);
    });
  });
  $('#content').querySelectorAll('[data-youtube-job]').forEach(button => button.addEventListener('click', e => {
    e.stopPropagation();
    busy(button, () => openYoutubeJob(button.dataset.youtubeJob));
  }));
  $('#content').querySelectorAll('[data-youtube-view]').forEach(button => button.addEventListener('click', () => {
    youtubeView = button.dataset.youtubeView; youtubeOffset = 0; render().catch(e => toast(e.message, true));
  }));
  $('#content').querySelectorAll('[data-yt-control]').forEach(button => button.addEventListener('click', () => busy(button, async () => {
    switch (button.dataset.ytControl) {
      case 'copy': {
        const input = $('#youtube-callback');
        input.select();
        if (navigator.clipboard) await navigator.clipboard.writeText(input.value);
        else if (!document.execCommand('copy')) throw new Error('Copy the selected redirect URI.');
        toast('Redirect URI copied.'); break;
      }
      case 'disconnect':
        if (!window.confirm('Disconnect the channel and pause automatic YouTube uploads?')) return;
        await api('/api/youtube/disconnect', 'POST'); await refresh(); toast('YouTube disconnected.'); break;
      case 'check-connection': {
        try {
          const result = await api('/api/youtube/check-connection', 'POST');
          await refresh(); toast(result.message);
        } catch (error) {
          await refresh(); throw error;
        }
        break;
      }
      case 'sync-grid': {
        const result = await api('/api/youtube/sync-grid', 'POST');
        youtubeView = result.linked ? 'scheduled' : (result.review ? 'drafts' : 'queue'); youtubeOffset = 0; await refresh();
        if (result.linked) {
          toast(`${result.linked} upcoming Short${result.linked === 1 ? '' : 's'} linked to Instagram Grid Reels.`);
        } else {
          const labels = {
            review: 'in Review/Drafts', separate: 'already scheduled separately', format: 'not vertical/square or over 3 min',
            preparing: 'still preparing', missing: 'missing exports', excluded: 'excluded from YouTube',
          };
          const why = Object.entries(labels).filter(([k]) => result[k]).map(([k, l]) => `${result[k]} ${l}`).join(', ');
          toast(why ? `No Shorts linked (${why}).` : 'No upcoming Instagram Grid Reels scheduled to mirror.');
        }
        break;
      }
      case 'approve-all': {
        const result = await api('/api/youtube/jobs/approve-all', 'POST');
        youtubeView = 'scheduled'; youtubeOffset = 0; await refresh();
        toast(result.approved ? `Approved ${result.approved} YouTube draft${result.approved === 1 ? '' : 's'} for the schedule.` : 'No drafts waiting.');
        break;
      }
      case 'upload': chooseUpload('youtube'); break;
      case 'build-shorts': {
        const result = await api('/api/youtube/build-shorts', 'POST');
        const auto = youtubeData?.preferences?.auto_approve;
        youtubeView = auto ? 'scheduled' : 'drafts'; youtubeOffset = 0; await refresh();
        toast(result.created ? `${result.created} Short${result.created === 1 ? '' : 's'} ${auto ? 'added to the schedule' : 'added for review'}.` : 'No new eligible Shorts. Footage must be ready, square or vertical, and at most 3 minutes.'); break;
      }
      case 'scan': toast((await api('/api/youtube/scan', 'POST')).message); break;
      case 'reconnect': {
        const connection = await api('/api/youtube/connect', 'POST');
        window.location.assign(connection.url); break;
      }
      case 'pause': await toggleChannelPause('youtube'); break;
      case 'next': youtubeOffset += 50; await render(); break;
      case 'previous': youtubeOffset = Math.max(0, youtubeOffset - 50); await render(); break;
    }
  })));
  const error = new URLSearchParams(location.search).get('youtube_error');
  if (error) { history.replaceState(null, '', location.pathname + '#youtube'); toast(error, true); }
}

/* ============================================================
   CHANNELS & SCHEDULE DESK
   ============================================================ */
const channelNames = { instagram: 'Instagram', youtube: 'YouTube', tiktok: 'TikTok' };
const channelLinks = { instagram: '#connections', youtube: '#connect-youtube', tiktok: '#connect-tiktok' };
const channelStates = { connected: 'Live', paused: 'Paused', disconnected: 'Not connected', reconnect: 'Reconnect needed' };

function channelStatus(id) {
  return state?.channels?.[id] || { name: '', state: 'disconnected' };
}

function channelDetail(id) {
  return state?.channel_details?.[id] || {};
}

function channelQueueHeader(id, view, tabs) {
  return `<div class="section-head channel-queue-head"><div class="tabs" role="group" aria-label="${channelNames[id]} post view">${tabs.map(([key, label]) => `<button type="button" class="tab ${view === key ? 'active' : ''}" data-${id}-view="${key}" aria-pressed="${view === key}">${label}</button>`).join('')}</div></div>`;
}

function channelHeader(title, id, actions) {
  const { name, state: status } = channelStatus(id);
  const detail = channelDetail(id);
  const canPause = status === 'connected' || status === 'paused';
  const pauseLabel = status === 'paused' ? icon('play') + 'Resume' : icon('pause') + 'Pause';
  const banner = status === 'disconnected'
    ? `<aside class="notice"><p><strong>${title} isn’t signed in.</strong> Connect ${title} to mirror grid Reels and schedule uploads automatically.</p><a class="button small" href="${channelLinks[id]}">Connect ${title}</a></aside>`
    : status === 'reconnect'
      ? `<aside class="notice trial-blocked"><p><strong>${title} needs reconnecting.</strong> ${esc(detail.error || 'Sign in again so scheduled posts and mirroring can resume.')}</p><a class="button small" href="${channelLinks[id]}">Reconnect ${title}</a></aside>`
      : '';
  return header(title, '', actions) + banner + `<div class="channel-status-line">
    <div class="channel-status-identity">
      <strong>${esc(name || title)}</strong>
      ${badge(status === 'paused' ? pausedLabel(id) : channelStates[status], status === 'connected' ? 'green' : status === 'reconnect' ? 'rust' : status === 'paused' ? 'amber' : '')}
    </div>
    <div class="channel-status-controls">
      ${canPause ? `<button type="button" class="button small" data-channel-pause="${id}">${pauseLabel}</button>` : ''}
      <a class="button small" href="${channelLinks[id]}">${status === 'reconnect' ? 'Reconnect' : status === 'disconnected' ? 'Connect' : 'Connection & defaults'}</a>
    </div>
  </div>`;
}

function deskStrip(data) {
  const s = state.settings;
  const runway = state.runway_days || 0;
  const low = s.low_watermark && state.main_remaining <= s.low_watermark;
  const bars = Math.min(10, Math.max(0, Math.round((runway / Math.max(14, s.preview_days || 7)) * 10)));
  const stockTrack = `<div class="stock-track" aria-hidden="true">${Array.from({ length: 10 }, (_, i) => `<b class="${i < bars ? (low ? 'low' : '') : 'empty'}"></b>`).join('')}</div>`;
  const next = state.next_post;
  const att = state.attention || {};
  const pipeText = att.processing ? `${att.processing} preparing` : att.needs_caption ? `${att.needs_caption} ${att.needs_caption === 1 ? 'needs' : 'need'} caption` : `${state.counts?.ready || 0} clips ready`;
  const pipeSub = state.rebuilding ? `${state.rebuilding} rebuilding` : `${state.main_remaining} grid · ${state.trial_remaining} trials left`;

  const pills = [['instagram', 'IG', '#instagram'], ['youtube', 'YT', '#youtube'], ['tiktok', 'TT', '#tiktok']].map(([id, short, href]) => {
    const ch = channelStatus(id);
    const label = ch.state === 'connected' ? short + ' Live' : ch.state === 'paused' ? short + ' Paused' : ch.state === 'reconnect' ? short + ' Fix' : short + ' Off';
    return `<a class="channel-pill state-${ch.state}" href="${ch.state === 'disconnected' || ch.state === 'reconnect' ? channelLinks[id] : href}">${label}</a>`;
  }).join('');

  return `<section class="desk-strip" aria-label="Workspace overview">
    <div class="desk-stat">
      <span class="desk-stat-label">Runway</span>
      <strong class="desk-stat-value">${runway}d</strong>
      <span class="desk-stat-sub">${state.interval > 1 ? `Conserving · every ${state.interval}d` : low ? 'Low footage stock' : `${data.days.length}d preview`}</span>
      ${stockTrack}
    </div>
    <div class="desk-stat">
      <span class="desk-stat-label">Channels</span>
      <div class="channel-pills">${pills}</div>
    </div>
    <div class="desk-stat">
      <span class="desk-stat-label">Next post</span>
      ${next
        ? `<strong class="desk-stat-value compact">${day(next.scheduled_at)} · ${clock(next.scheduled_at)}</strong><span class="desk-stat-sub">${esc(agendaTitle(next.name))}</span>`
        : `<strong class="desk-stat-value compact">Nothing queued</strong><span class="desk-stat-sub">Upload clips to build queue</span>`}
    </div>
    <div class="desk-stat">
      <span class="desk-stat-label">Footage</span>
      <strong class="desk-stat-value compact">${esc(pipeText)}</strong>
      <span class="desk-stat-sub">${esc(pipeSub)}</span>
    </div>
  </section>`;
}

function attentionBar(data) {
  const s = state.settings;
  const att = state.attention || {};
  const chips = [];
  if (s.trials_blocked) {
    chips.push(`<button type="button" class="attention-chip urgent" data-action="unblock-trials">Trial Reels paused · Try again</button>`);
  }
  if (!state.demo) {
    Object.keys(channelNames).forEach(id => {
      const st = channelStatus(id).state;
      if (st === 'reconnect') chips.push(`<a class="attention-chip urgent" href="${channelLinks[id]}">Reconnect ${channelNames[id]}</a>`);
      else if (st === 'disconnected' && (id === 'instagram' || (data.totals?.main > 0 && (id === 'youtube' || id === 'tiktok')))) {
        chips.push(`<a class="attention-chip" href="${channelLinks[id]}">${channelNames[id]} isn’t signed in</a>`);
      }
    });
  }
  const ytDiag = data.channel_diagnostics?.youtube;
  if (ytDiag?.connected && ytDiag.mirror && data.totals?.main > 0 && !data.totals?.youtube) {
    const m = ytDiag.mirrors || {};
    const why = m.review ? `${m.review} in Review` : m.format ? `${m.format} ineligible` : m.missing ? `${m.missing} missing export` : m.awaiting_sync ? `${m.awaiting_sync} awaiting sync` : '';
    chips.push(`<button type="button" class="attention-chip" data-action="sync-youtube-inline">YouTube queue empty${why ? ' · ' + why : ' · Sync grid Reels'}</button>`);
  }
  const ttDiag = data.channel_diagnostics?.tiktok;
  if (ttDiag?.connected && ttDiag.mirror && data.totals?.main > 0 && !data.totals?.tiktok) {
    chips.push(`<button type="button" class="attention-chip" data-action="sync-tiktok-inline">TikTok queue empty · Sync grid Reels</button>`);
  }
  if (att.tt_waiting) {
    chips.push(`<button type="button" class="attention-chip urgent" data-tiktok-review>${att.tt_waiting} TikTok waiting for OK</button>`);
  }
  if (att.yt_drafts) {
    chips.push(`<a class="attention-chip" href="#youtube" data-open-yt-drafts>${att.yt_drafts} YouTube draft${att.yt_drafts === 1 ? '' : 's'}</a>`);
  }
  if (data.overdue) {
    chips.push(`<a class="attention-chip" href="#instagram" data-open-review>${data.overdue} overdue Reel${data.overdue === 1 ? '' : 's'}</a>`);
  }
  if (att.needs_caption) {
    chips.push(`<a class="attention-chip" href="#library">${att.needs_caption} clip${att.needs_caption === 1 ? ' needs' : 's need'} caption</a>`);
  }
  if (data.unscheduled) {
    chips.push(`<button type="button" class="attention-chip" data-open-held>${data.unscheduled} on hold / unscheduled</button>`);
  }
  if (!chips.length) return '';
  return `<aside class="attention-bar" aria-label="Needs attention">
    <div class="attention-bar-list"><strong>Needs attention</strong>${chips.join('')}</div>
  </aside>`;
}

function mainPaceKey(perDay, everyDays) {
  const n = Number(perDay || 0), d = Math.max(1, Number(everyDays || 1));
  return n <= 0 ? '0:1' : `${n}:${d}`;
}

function scheduleControls() {
  const s = { ...state.settings, ...scheduleDraft };
  const current = mainPaceKey(s.main_per_day, s.main_every_days);
  const presets = [
    ['0:1', 'Off'],
    ['1:7', '1 every week'],
    ['1:4', '1 every 4 days'],
    ['1:3', '1 every 3 days'],
    ['1:2', '1 every 2 days'],
    ['1:1', '1 per day'],
    ['2:1', '2 per day'],
    ['3:1', '3 per day'],
    ['4:1', '4 per day'],
    ['5:1', '5 per day'],
  ];
  if (!presets.some(([k]) => k === current)) {
    const [n, d] = current.split(':').map(Number);
    presets.push([current, d > 1 ? `${n} every ${d} days` : `${n} per day`]);
  }
  return `<form id="schedule-form" class="schedule-controls">
    <label class="pace-main">Main posts <span class="label-hint">IG Grid · mirrors to YT Shorts &amp; TikTok</span>
      <select name="main_pace">${presets.map(([val, label]) => `<option value="${val}" ${val === current ? 'selected' : ''}>${label}</option>`).join('')}</select>
    </label>
    <label>IG Trials / day <span class="label-hint">Instagram only</span><input name="trials_per_day" type="number" min="0" max="10" required value="${s.trials_per_day}"></label>
    <label>Show days <span class="label-hint">Schedule preview</span><input name="preview_days" type="number" min="1" max="90" required value="${s.preview_days}"></label>
    <button class="primary" type="submit">Save &amp; rebuild</button>
    <a href="#settings" class="button">All rules</a>
    <p>Main posts set the pace for Instagram Grid and any mirrored YouTube Shorts and TikTok posts. Trials are Instagram-only (use 0 to turn off). Saving won’t unpause publishing.</p>
  </form>`;
}

function scheduleWorkspace(data) {
  const arranging = queueView === 'arrange';
  const platforms = [['all', 'All platforms'], ['instagram', 'Instagram'], ['youtube', 'YouTube'], ['tiktok', 'TikTok']];
  const choices = platforms.filter(([id]) => id === 'all' || id === 'instagram' || data[id].connected || data.totals[id]);
  if (!choices.some(([id]) => id === scheduleFilter)) scheduleFilter = 'all';
  const total = Object.values(data.totals).reduce((sum, n) => sum + n, 0);
  return header(arranging ? 'Arrange schedule' : 'Schedule', '', uploadButton) +
    (arranging ? '' : deskStrip(data) + attentionBar(data)) + `
 <div class="schedule-toolbar">
  <p class="schedule-count"><strong>${total} planned</strong> <span>· ${data.days.length} days · ${esc(data.timezone)}</span></p>
  <div class="inline-actions">
   ${!arranging ? `<label class="schedule-filter">Platform <select id="schedule-filter">${choices.map(([id, label]) => `<option value="${id}" ${scheduleFilter === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label>` : ''}
   <button class="button small" type="button" data-action="rebuild-schedule">${icon('refresh')}Rebuild queue</button>
   <button class="button small" type="button" data-queue-view="${arranging ? 'agenda' : 'arrange'}">${arranging ? 'Done arranging' : icon('edit') + 'Arrange'}</button>
  </div>
 </div>
 ${arranging ? '' : `<details class="schedule-rules" ${scheduleDraft ? 'open' : ''}><summary>Schedule pace &amp; limits</summary>${scheduleControls()}</details>`}
 ${arranging
    ? `<button type="button" class="button tray-mobile-toggle" data-toggle-mobile-tray aria-expanded="${trayMobileOpen}">${trayMobileOpen ? 'Hide footage & held tray' : icon('plus') + 'Add clip or view held posts'}</button>
       <div class="schedule-arrange"><section>${scheduleView(data)}</section><aside class="${trayMobileOpen ? '' : 'tray-collapsed'}" aria-label="Footage and held posts">${scheduleTray()}</aside></div>`
    : scheduleAgenda(data)}`;
}

function songSpacing(data) {
  const days = [];
  for (let d = new Date(data.start + 'T00:00:00'); d <= new Date(data.end + 'T00:00:00'); d.setDate(d.getDate() + 1)) {
    days.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  }
  const sum = data.summary;
  const short = iso => new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const tiles = [
    [sum.songs, 'songs in these weeks', `of ${sum.library_songs} in the library`],
    [sum.close_ahead, 'repeats too close, planned', sum.close_ahead ? 'Rebuild the queue to space them out' : 'Nothing planned too close', sum.close_ahead ? 'warn' : 'good'],
    [sum.close_past, 'repeats too close, already out', `Last ${Math.round((new Date(data.today) - new Date(data.start)) / 864e5)} days`, sum.close_past ? 'warn' : ''],
  ];
  const head = days.map(d => {
    const at = new Date(d + 'T00:00:00');
    return `<span class="sp-day ${d === data.today ? 'today' : ''} ${at.getDay() === 1 ? 'week' : ''}" title="${esc(at.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }))}">${at.getDay() === 1 || d === data.today ? esc(d === data.today ? 'Today' : short(d)) : ''}</span>`;
  }).join('');
  const dot = p => {
    const lane = p.lane === 'main' ? 'Grid (with YouTube & TikTok)' : 'Trial Reel';
    const warn = p.same_clip ? `Same clip again within ${data.clip_gap_days} days` : p.close ? `Same song again within ${data.song_gap_days} days` : '';
    return `<i class="sp-dot ${p.lane} ${p.published ? 'out' : 'planned'} ${warn ? 'close' : ''}" tabindex="0" title="${esc(`${p.name} · ${lane} · ${p.published ? 'posted' : 'planned'} ${day(p.at)} ${clock(p.at)}${warn ? ' · ' + warn : ''}`)}"></i>`;
  };
  const rows = data.songs.map(g => {
    const byDay = {};
    g.posts.forEach(p => (byDay[p.day] ||= []).push(p));
    const cells = days.map(d => `<span class="sp-cell ${d === data.today ? 'today' : ''} ${new Date(d + 'T00:00:00').getDay() === 1 ? 'week' : ''}">${(byDay[d] || []).map(dot).join('')}</span>`).join('');
    return `<div class="sp-row ${g.flagged ? 'flagged' : ''}"><span class="sp-name" title="${esc(g.named ? g.label : 'Same audio as ' + g.label)}">${g.flagged ? `<b class="sp-flag" aria-label="${g.flagged} too close">${icon('alert')}${g.flagged}</b>` : '<b class="sp-flag"></b>'}<span>${esc(g.label)}</span><small>${g.clips} clip${g.clips === 1 ? '' : 's'} · ${g.posts.length} post${g.posts.length === 1 ? '' : 's'}</small></span>${cells}</div>`;
  }).join('');
  const flaggedList = data.songs.flatMap(g => g.posts.filter(p => p.close || p.same_clip).map(p => ({ g, p })));
  return header('Song spacing', `Each row is one song (clips with the same audio). A song waits at least ${data.song_gap_days} days before it posts again on the grid or as a Trial, and the same clip at least ${data.clip_gap_days} days.`,
    `<a class="button small" href="#settings">${icon('settings')}Change the gaps</a><button class="button small" type="button" data-action="rebuild-schedule">${icon('refresh')}Rebuild queue</button>`) +
    `<div class="sp-tiles">${tiles.map(([n, label, note, tone]) => `<div class="sp-tile ${tone || ''}"><strong>${n}</strong><span>${label}</span><small>${esc(note)}</small></div>`).join('')}</div>
    <div class="sp-legend" aria-hidden="true"><span><i class="sp-dot main out"></i>Grid post (YouTube &amp; TikTok copy it)</span><span><i class="sp-dot trial out"></i>Trial Reel</span><span><i class="sp-dot main planned"></i>Planned</span><span><i class="sp-dot main out close"></i>Too close to the last one</span></div>
    ${data.songs.length ? `<div class="sp-scroll" role="img" aria-label="Song timeline from ${esc(short(data.start))} to ${esc(short(data.end))}"><div class="sp-grid" style="--days:${days.length}"><div class="sp-row sp-head"><span class="sp-name">Song</span>${head}</div>${rows}</div></div>` : empty('Nothing posted or planned yet', 'Songs show up here once clips are scheduled.', '', 'clock')}
    <details class="sp-table"><summary>${flaggedList.length ? `${flaggedList.length} post${flaggedList.length === 1 ? '' : 's'} too close to the last one` : 'Every post, as a list'}</summary>
      <table><thead><tr><th>When</th><th>Song</th><th>Clip</th><th>Where</th><th>Note</th></tr></thead><tbody>${(flaggedList.length ? flaggedList : data.songs.flatMap(g => g.posts.map(p => ({ g, p })))).sort((a, b) => a.p.at - b.p.at).map(({ g, p }) =>
        `<tr><td>${day(p.at)} ${clock(p.at)}</td><td>${esc(g.label)}</td><td>${esc(p.name)}</td><td>${p.lane === 'main' ? 'Grid' : 'Trial'}${p.published ? '' : ' · planned'}</td><td>${p.same_clip ? 'Same clip again' : p.close ? 'Same song again' : ''}</td></tr>`).join('')}</tbody></table></details>`;
}

function rerenderSchedule() {
  if (currentPage !== 'queue' || !scheduleData) return render();
  $('#content').innerHTML = pageFrame('queue', scheduleWorkspace(scheduleData));
  icons();
  bindForms();
}

function libraryHtml(clips, sets) {
  const showingSelect = selectMode || selectedClips.size > 0 || captionBusy;
  const q = libraryQuery.trim().toLowerCase();
  const filteredClips = q
    ? clips.filter(c => (c.name + ' ' + (c.caption || '') + ' ' + (c.song || '') + ' ' + (c.batch_name || '')).toLowerCase().includes(q))
    : clips;
  const rebuilding = state.rebuilding ? `<p class="help">${state.rebuilding} exports rebuilding. <a href="#activity">See activity</a></p>` : '';
  let html = header('Footage', '', `<button type="button" class="button ${showingSelect ? 'active-toggle' : ''}" data-action="toggle-select">${showingSelect ? 'Done selecting' : 'Select'}</button>${uploadButton}`);
  html += `<div class="library-bar">
    <div class="list-filters tabs" role="group" aria-label="Filter footage">${[['all', 'All'], ['unposted', 'Unposted'], ['posted', 'Posted'], ['same_song', 'Same song'], ['dated', 'Dated'], ['other', 'Talking & extras'], ['excluded', 'Excluded']].map(([x, label]) => `<button type="button" class="tab ${libraryView === x ? 'active' : ''}" data-library-view="${x}" aria-pressed="${libraryView === x}">${label}</button>`).join('')}</div>
    <input type="search" id="library-search" class="library-search" placeholder="Filter this page…" value="${esc(libraryQuery)}" aria-label="Filter clips on this page">
  </div>`;
  if (showingSelect || captionProgress) html += selectionBar();
  html += `<details id="library-tools" class="workspace-tools" ${libraryToolsOpen ? 'open' : ''}>
    <summary>Library tools &amp; sets${sets.length ? ` <span class="badge">${sets.length} set${sets.length === 1 ? '' : 's'}</span>` : ''}</summary>
    <div class="library-maintenance"><div class="inline-actions"><button type="button" class="button small" data-action="scan">${icon('refresh')}Scan folder</button><button type="button" class="button small" data-action="scan-songs">${icon('spark')}Recognise songs &amp; remove duplicates</button><button type="button" class="button small" data-action="rebuild-clips">Rebuild exports</button></div>
    <p class="help">Watched folder <code>${esc(state.footage_path)}</code></p>${rebuilding}</div>
    ${captionGuidancePanel()}${setsPanel(sets)}</details>`;
  html += filteredClips.length
    ? `<div class="footage-grid${showingSelect ? ' show-selection' : ''}">${filteredClips.map(clipCard).join('')}</div>` + pager(clips.length)
    : q
      ? `<p class="empty-filter">No clips on this page match “${esc(libraryQuery.trim())}”.</p>`
      : libraryView !== 'all'
        ? `<p class="empty-filter">${{ unposted: 'Every clip on this page has been posted at least once.', posted: 'Nothing from the library has been posted yet.', same_song: 'No repeated songs found yet. Reelflow listens to each prepared clip; matches appear here as they are found.', dated: 'No clips have a date or posting window. Open a clip to set one.', other: 'No talking, behind-the-scenes or promo clips yet. Choose the type when you upload, or open a clip to change it.', excluded: 'No excluded clips. Open any clip to exclude it from the automatic queue.' }[libraryView]}</p>`
        : empty('Start with the good stuff.', 'Drop clips into your watched folder or upload them right here to kick off intake.', uploadButton);
  html += `<div id="drop-zone" class="drop-zone">${icon('upload')}<strong>Drop footage here</strong><p>MP4, MOV, M4V, MKV or WebM · up to 5 GB · prepares immediately</p><button type="button" class="button small" data-action="upload">Browse files</button><p id="upload-progress" role="status"></p></div>`;
  return html;
}

function rerenderLibrary(preserveFocus = false) {
  if (currentPage !== 'library') return render();
  const pos = preserveFocus ? $('#library-search')?.selectionStart : null;
  $('#content').innerHTML = pageFrame('library', libraryHtml(records, librarySets));
  icons();
  bindForms();
  if (preserveFocus) {
    const fresh = $('#library-search');
    if (fresh) { fresh.focus(); if (pos !== null) fresh.setSelectionRange(pos, pos); }
  }
}

function agendaGroups(entry, platform) {
  const groups = new Map();
  for (const lane of ['main', 'trial', 'youtube', 'tiktok']) {
    if (platform !== 'all' && platform !== (lane === 'main' || lane === 'trial' ? 'instagram' : lane)) continue;
    for (const job of entry[lane]) {
      const at = job.at || job.published_at || job.scheduled_at;
      const clip = job.clip_id || (lane === 'youtube' && job.kind === 'short' ? job.source_key : null);
      const parent = job.mirror_of && groups.get('main:' + job.mirror_of);
      const item = { lane, job, at };
      if (parent && Math.abs(parent.at - at) < 300) {
        parent.items.push(item);
        if (!parent.song && job.song) parent.song = job.song;
      } else groups.set(lane + ':' + job.id, { at, clip, title: job.name || job.title, caption: job.caption || '', song: job.song || '', cut: job.cut || null, items: [item] });
    }
  }
  return [...groups.values()].sort((a, b) => a.at - b.at);
}

function agendaDestination({ lane, job }) {
  const label = { main: 'Grid Reel', trial: 'Trial', youtube: job.kind === 'set' ? 'YT set' : 'YT Short', tiktok: 'TikTok' }[lane];
  const posted = ['published', 'uploaded'].includes(job.status);
  const attention = job.error || ['failed', 'uncertain'].includes(job.status);
  const review = !job.approved && lane !== 'youtube' && !posted && job.status !== 'processing';
  const status = attention ? 'Fix' : review ? 'Review' : posted ? 'Posted' : ['uploading', 'processing', 'publishing'].includes(job.status) ? 'Sending' : postingNow(job) || job.manual ? 'Now' : '';
  const name = status ? label + ' · ' + status : label;
  const cls = 'agenda-destination lane-' + lane + (attention ? ' attention' : '') + (posted ? ' posted' : '');
  const action = lane === 'youtube' ? 'data-schedule-youtube' : lane === 'tiktok' ? 'data-tiktok-review' : 'data-job';
  if (lane === 'tiktok' && posted) return job.post_url ? `<a class="${cls}" href="${safeLink(job.post_url)}" target="_blank" rel="noopener noreferrer">${name}</a>` : `<span class="${cls}">${name}</span>`;
  if (lane === 'tiktok' && job.status === 'processing') return `<span class="${cls}">${name}</span>`;
  return `<button class="${cls}" type="button" ${action}="${job.id}">${name}</button>`;
}

function agendaTitle(title) {
  return String(title || '').replace(/\.[a-z\d]{2,5}$/i, '').replace(/_/g, ' ');
}

function primaryTarget(group) {
  const first = group.items[0];
  if (!first) return '';
  if (first.lane === 'youtube') return `youtube:${first.job.id}`;
  if (first.lane === 'tiktok') return `tiktok:${first.job.id}`;
  return `job:${first.job.id}`;
}

function scheduleAgenda(data) {
  const anyPosts = data.days.some(d => d.main.length || d.trial.length || d.youtube.length || d.tiktok.length);
  if (!anyPosts && !state.counts?.ready) return setupStages();
  return `<div class="agenda" aria-label="Upcoming schedule">${data.days.map(entry => {
    const groups = agendaGroups(entry, scheduleFilter);
    const counts = [
      entry.main.length ? `${entry.main.length} Grid` : '',
      entry.trial.length ? `${entry.trial.length} Trial${entry.trial.length === 1 ? '' : 's'}` : '',
      entry.youtube.length ? `${entry.youtube.length} YT` : '',
      entry.tiktok.length ? `${entry.tiktok.length} TT` : '',
    ].filter(Boolean);
    return `<section class="agenda-day">
      <header class="agenda-heading">
        <div>
          <h2>${entry.number === 1 ? 'Today' : entry.number === 2 ? 'Tomorrow' : day(entry.timestamp)}</h2>
          ${entry.number < 3 ? `<span>${day(entry.timestamp)}</span>` : ''}
        </div>
        ${counts.length ? `<div class="agenda-day-counts">${counts.map(c => `<span>${c}</span>`).join('')}</div>` : ''}
      </header>
      ${groups.length ? `<ol class="agenda-list">${groups.map(group => `<li class="agenda-row" data-row-open="${primaryTarget(group)}">
        <time datetime="${new Date(group.at * 1000).toISOString()}">${clock(group.at)}</time>
        ${group.clip ? `<img src="/api/preview/${esc(group.clip)}" alt="" loading="lazy">` : `<span class="agenda-placeholder">${icon('film')}</span>`}
        <div class="agenda-copy">
          <h3 title="${esc(group.title)}">${esc(agendaTitle(group.title))}</h3>
          ${group.song ? `<span class="song-chip">♪ ${esc(group.song)}</span>` : ''}
          ${cutLine(group.cut, true)}
          ${group.caption ? `<p class="agenda-caption">${esc(group.caption)}</p>` : ''}
          <div class="agenda-destinations">${group.items.map(agendaDestination).join('')}</div>
        </div>
      </li>`).join('')}</ol>` : '<p class="agenda-empty">Nothing scheduled</p>'}
    </section>`;
  }).join('')}</div>`;
}

function schedulePost(j) {
  const off = j.lane === 'main' ? !state.settings.main_per_day : !state.settings.trials_enabled || !state.settings.trials_per_day;
  const status = j.status === 'published' ? 'Published' : postingNow(j) ? 'Post now requested' : off ? 'Lane switched off' : !j.approved ? 'Needs approval' : ({ queued: 'Ready', retry: 'Retry pending', processing: 'Preparing', publishing: 'Publishing', uncertain: 'Check Instagram', failed: 'Needs attention' }[j.status] || j.status);
  const movable = ['queued', 'retry', 'failed'].includes(j.status) && !postingNow(j);
  return `<button type="button" class="schedule-post${movable ? ' draggable' : ''}" data-job="${j.id}" data-at="${j.published_at || j.scheduled_at}" ${movable ? `data-drag-kind="job" data-drag-id="${j.id}"` : ''} aria-label="Review ${esc(j.name)}, ${j.lane === 'main' ? 'grid' : 'Trial'} Reel at ${clock(j.published_at || j.scheduled_at)}">
    <time>${clock(j.published_at || j.scheduled_at)}</time>
    <img src="/api/preview/${j.clip_id}" alt="" loading="lazy">
    <span class="schedule-post-copy">
      <strong>${esc(agendaTitle(j.name))}</strong>
      ${cutLine(j.cut, true)}
      <span class="schedule-caption">${esc(j.caption)}</span>
      <span class="schedule-status ${j.error || !j.approved ? 'attention' : ''}">${esc(status)}${j.forced ? ' · Placed' : j.pinned ? ' · Pinned' : ''}</span>
      ${KIND_SHORT[j.kind] || (j.post_on && !j.pinned) ? `<span class="clip-flags">${KIND_SHORT[j.kind] ? `<span class="flag kind">${esc(KIND_SHORT[j.kind])}</span>` : ''}${j.post_on && !j.pinned ? '<span class="flag dated">Dated</span>' : ''}</span>` : ''}
    </span>${icon('edit')}</button>`;
}

const LANE_INFO = { trial: ['Non-followers first', 'Trial'], main: ['Profile grid + feed', 'grid'], youtube: ['YouTube Shorts', 'YouTube'], tiktok: ['TikTok', 'TikTok'] };

function tiktokPost(t) {
  const movable = ['queued', 'failed'].includes(t.status);
  const status = t.status === 'published' ? 'On TikTok' : t.status === 'processing' ? 'Uploading' : t.status === 'failed' ? 'Needs attention' : !t.approved ? 'Needs approval' : 'Approved';
  return `<div class="schedule-post tiktok-post${movable ? ' draggable' : ''}" role="button" tabindex="0" data-tiktok-review="${movable ? t.id : ''}" data-at="${t.at}" ${movable ? `data-drag-kind="tiktok" data-drag-id="${t.id}"` : ''} title="${esc(t.error || '')}">
    <time>${clock(t.at)}</time><img src="/api/preview/${esc(t.clip_id)}" alt="" loading="lazy">
    <span class="schedule-post-copy"><strong>${esc(agendaTitle(t.title))}</strong>
    <span class="schedule-status ${t.error || (!t.approved && movable) ? 'attention' : ''}">${esc(status)}${t.mirror_of ? ' · Linked' : t.forced ? ' · Placed' : ''}</span>
    ${t.post_url ? `<a href="${esc(t.post_url)}" target="_blank" rel="noopener">Open on TikTok</a>` : ''}</span></div>`;
}

function youtubePost(y) {
  const movable = ['queued', 'failed'].includes(y.status);
  const status = y.status === 'uploaded' ? 'On YouTube' : y.status === 'uploading' ? 'Uploading' : y.status === 'failed' ? 'Needs attention' : 'Ready';
  return `<button type="button" class="schedule-post youtube-post${movable ? ' draggable' : ''}" data-schedule-youtube="${y.id}" data-at="${y.at}" ${movable ? `data-drag-kind="youtube" data-drag-id="${y.id}"` : ''}>
    <time>${clock(y.at)}</time>${y.kind === 'short' ? `<img src="/api/preview/${esc(y.source_key)}" alt="" loading="lazy">` : `<span class="set-thumb">${icon('play')}</span>`}
    <span class="schedule-post-copy"><strong>${esc(agendaTitle(y.title))}</strong>
    <span class="schedule-status ${y.error ? 'attention' : ''}">${esc(status)}${y.mirror_of ? ' · Linked' : y.forced ? ' · Placed' : ''}</span></span>${icon('edit')}</button>`;
}

function scheduleView(data) {
  const lanes = ['trial', 'main', ...(data.youtube?.connected ? ['youtube'] : []), ...(data.tiktok?.connected ? ['tiktok'] : [])];
  const ytDiag = data.channel_diagnostics?.youtube || {};
  const ttDiag = data.channel_diagnostics?.tiktok || {};
  const emptyLane = lane => {
    if (lane === 'youtube') {
      if (!data.youtube?.connected) return ytDiag.state === 'reconnect' ? 'YouTube needs reconnecting.' : 'YouTube isn’t signed in.';
      if (!data.youtube?.mirror) return 'No YouTube uploads (grid mirroring is off).';
      if (ytDiag.paused) return 'No YouTube uploads scheduled (YouTube is paused).';
      return 'No YouTube uploads scheduled.';
    }
    if (lane === 'tiktok') {
      if (!data.tiktok?.connected) return ttDiag.state === 'reconnect' ? 'TikTok needs reconnecting.' : 'TikTok isn’t signed in.';
      if (ttDiag.mirror === false) return 'No TikTok posts (grid mirroring is off).';
      if (ttDiag.paused) return 'No TikTok posts scheduled (TikTok is paused).';
      return 'No TikTok posts scheduled.';
    }
    return data.limits[lane] ? `No ${lane === 'trial' ? 'Trial' : 'grid'} Reels.` : 'Switched off.';
  };
  const parts = [
    `${data.totals.trial} Trial${data.totals.trial === 1 ? '' : 's'}`,
    `${data.totals.main} grid Reel${data.totals.main === 1 ? '' : 's'}`,
    ...(data.youtube?.connected ? [`${data.totals.youtube} YouTube`] : []),
    ...(data.tiktok?.connected ? [`${data.totals.tiktok} TikTok`] : []),
  ];
  return `<p class="schedule-summary">${parts.join(' · ')} across ${data.days.length} day${data.days.length === 1 ? '' : 's'} (${esc(data.timezone)}).</p>
 <p class="help drag-hint">Drag posts between days and lanes, drop onto <strong>On hold</strong>, or tap any post to move it by date.</p>
 ${data.days.map(d => `<section class="schedule-day" aria-label="Day ${d.number}, ${day(d.timestamp)}">
  <div class="schedule-day-heading"><h3>Day ${d.number}<span>${day(d.timestamp)}</span></h3><span>${d.trial.length} Trial · ${d.main.length} grid${data.youtube?.connected ? ` · ${d.youtube.length} YT` : ''}${data.tiktok?.connected ? ` · ${d.tiktok.length} TT` : ''}</span></div>
  <div class="schedule-lanes lanes-${lanes.length}">${lanes.map(lane => `<div class="schedule-lane"><div class="schedule-lane-heading">${lane === 'youtube' ? '<span class="lane youtube">YouTube</span>' : lane === 'tiktok' ? '<span class="lane tiktok">TikTok</span>' : laneTag(lane)}<span>${LANE_INFO[lane][0]}</span></div><div class="drop-zone-lane" data-drop-lane="${lane}" data-drop-day="${d.date}">${d[lane].length ? d[lane].map(lane === 'youtube' ? youtubePost : lane === 'tiktok' ? tiktokPost : schedulePost).join('') : `<p class="schedule-empty">${emptyLane(lane)}</p>`}</div></div>`).join('')}</div></section>`).join('')}`;
}

/* Drag & Drop */
let trayData = null, trayTab = 'footage', trayQuery = '', dragState = null;

function trayItems() {
  if (!trayData) return '<p class="help">Loading…</p>';
  const posted = c => [c.main === 'published' ? 'grid' : '', c.trial === 'published' ? 'Trial' : '', c.youtube === 'uploaded' ? 'YT' : '', c.tiktok === 'published' ? 'TT' : ''].filter(Boolean);
  if (trayTab === 'held') {
    return trayData.held.length || trayData.drafts.length
      ? `${trayData.held.map(j => `<div class="tray-item draggable" data-drag-kind="job" data-drag-id="${j.id}"><img src="/api/preview/${esc(j.clip_id)}" alt=""><span><strong>${esc(agendaTitle(j.name))}</strong><small>${j.lane === 'main' ? 'Grid' : 'Trial'} · on hold</small></span><button type="button" class="text-button" data-release-kind="job" data-release-id="${j.id}">Auto</button></div>`).join('')}${trayData.drafts.map(y => `<div class="tray-item draggable" data-drag-kind="${y.kind === 'tiktok' ? 'tiktok' : 'youtube'}" data-drag-id="${y.id}">${y.kind !== 'set' ? `<img src="/api/preview/${esc(y.source_key)}" alt="">` : `<span class="set-thumb">${icon('play')}</span>`}<span><strong>${esc(agendaTitle(y.title))}</strong><small>${y.kind === 'tiktok' ? 'TikTok' : 'YouTube ' + (y.kind === 'short' ? 'Short' : 'set')} · on hold</small></span>${y.kind === 'tiktok' ? '' : `<button type="button" class="text-button" data-release-kind="youtube" data-release-id="${y.id}">Auto</button>`}</div>`).join('')}`
      : '<p class="help">Nothing on hold. Drag a post here or tap a post → Put on hold.</p>';
  }
  return trayData.footage.length
    ? trayData.footage.map(c => `<div class="tray-item draggable" data-drag-kind="clip" data-drag-id="${esc(c.id)}" data-short="${c.short_ok ? 1 : 0}"><img src="/api/preview/${esc(c.id)}" alt=""><span><strong>${esc(agendaTitle(c.name))}</strong><small>${posted(c).length ? 'Posted: ' + posted(c).join(', ') : 'Not posted'} · ${Math.round(c.duration)}s</small></span></div>`).join('')
    : '<p class="help">No prepared footage matches.</p>';
}

function scheduleTray() {
  return `<section class="schedule-tray" data-drop-hold="1" aria-label="Drag into the schedule">
    <h3>Footage &amp; held</h3>
    <div class="tabs" role="group">
      <button type="button" class="tab ${trayTab === 'footage' ? 'active' : ''}" data-tray-tab="footage">Footage</button>
      <button type="button" class="tab ${trayTab === 'held' ? 'active' : ''}" data-tray-tab="held">On hold${trayData ? ` (${trayData.held.length + trayData.drafts.length})` : ''}</button>
    </div>
    ${trayTab === 'footage' ? `<input type="search" id="tray-search" placeholder="Search footage" value="${esc(trayQuery)}" aria-label="Search footage">` : ''}
    <div class="tray-list" id="tray-list">${trayItems()}</div>
    <p class="help tray-drop">Drop a post here to put it on hold.</p>
  </section>`;
}

async function loadTray() {
  try {
    trayData = await api('/api/schedule/tray?q=' + encodeURIComponent(trayQuery));
    const list = $('#tray-list');
    if (list) { list.innerHTML = trayItems(); icons(); }
    const held = document.querySelector('[data-tray-tab="held"]');
    if (held) held.textContent = `On hold (${trayData.held.length + trayData.drafts.length})`;
  } catch {}
}

function laneTimes(zone, skip) { return [...zone.querySelectorAll('[data-at]')].filter(el => el !== skip).map(el => ({ el, at: Number(el.dataset.at) })); }
function dropPosition(zone, y, skip) {
  const items = laneTimes(zone, skip); let index = items.length;
  for (let i = 0; i < items.length; i++) { const r = items[i].el.getBoundingClientRect(); if (y < r.top + r.height / 2) { index = i; break; } }
  return { items, index, after: index > 0 ? items[index - 1].at : null, before: index < items.length ? items[index].at : null };
}
function endDrag() {
  if (!dragState) return;
  cancelAnimationFrame(dragState.frame);
  dragState.ghost?.remove();
  dragState.marker?.remove();
  document.querySelectorAll('.drop-over').forEach(el => el.classList.remove('drop-over'));
  dragState.source.classList.remove('dragging-source');
  document.body.classList.remove('is-dragging');
  dragState = null;
}
function targetAt(x, y) { const el = document.elementFromPoint(x, y); return el?.closest('[data-drop-lane],[data-drop-hold]'); }
function autoScroll() {
  if (!dragState) return;
  const y = dragState.y, edge = 70;
  const speed = y < edge ? -Math.ceil((edge - y) / 4) : y > window.innerHeight - edge ? Math.ceil((y - window.innerHeight + edge) / 4) : 0;
  if (speed) { window.scrollBy(0, speed); moveDrag(dragState.x, dragState.y); }
  dragState.frame = requestAnimationFrame(autoScroll);
}
function moveDrag(x, y) {
  const d = dragState; d.x = x; d.y = y;
  d.ghost.style.transform = `translate(${x + 12}px,${y + 12}px)`;
  document.querySelectorAll('.drop-over').forEach(el => el.classList.remove('drop-over'));
  const target = targetAt(x, y); d.target = target;
  if (!target) { d.marker.remove(); return; }
  target.classList.add('drop-over');
  if (target.dataset.dropLane) {
    const pos = dropPosition(target, y, d.source);
    const ref = pos.items[pos.index]?.el;
    if (ref) target.insertBefore(d.marker, ref); else target.appendChild(d.marker);
  } else d.marker.remove();
}
async function finishDrag(x, y) {
  const d = dragState; if (!d) return;
  const target = targetAt(x, y), kind = d.kind, id = d.id;
  let request = null;
  if (target?.dataset.dropLane) {
    const lane = target.dataset.dropLane, pos = dropPosition(target, y, d.source);
    if (lane === 'youtube' && kind === 'clip' && d.source.dataset.short === '0') { endDrag(); toast('YouTube Shorts need a square or vertical clip up to 3 minutes.', true); return; }
    request = ['/api/schedule/place', { kind, id, lane, day: target.dataset.dropDay, after: pos.after, before: pos.before, sync_linked: true }];
  } else if (target?.dataset.dropHold && kind !== 'clip') {
    request = ['/api/schedule/hold', { kind, id }];
  }
  endDrag();
  if (!request) return;
  try {
    const r = await api(request[0], 'POST', request[1]);
    toast(r.at ? `Placed for ${day(r.at)} at ${clock(r.at)}.` : 'Put on hold.');
    await refresh(true);
    loadTray();
  } catch (e) { toast(e.message, true); }
}

document.addEventListener('pointerdown', e => {
  const source = e.target.closest?.('.draggable[data-drag-kind]');
  if (!source || e.button > 0 || dragState) return;
  const startX = e.clientX, startY = e.clientY, touch = e.pointerType !== 'mouse';
  let started = false, timer = null;
  const begin = () => {
    started = true;
    const ghost = document.createElement('div'); ghost.className = 'drag-ghost';
    const img = source.querySelector('img');
    ghost.innerHTML = (img ? `<img src="${img.src}" alt="">` : '') + `<span>${esc(source.querySelector('strong')?.textContent || 'Post')}</span>`;
    document.body.appendChild(ghost);
    const marker = document.createElement('div'); marker.className = 'drop-marker';
    dragState = { source, ghost, marker, kind: source.dataset.dragKind, id: source.dataset.dragId };
    source.classList.add('dragging-source'); document.body.classList.add('is-dragging');
    moveDrag(startX, startY); dragState.frame = requestAnimationFrame(autoScroll);
    if (navigator.vibrate && touch) navigator.vibrate(15);
  };
  if (touch) timer = setTimeout(begin, 350);
  const move = ev => {
    if (!started) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 6) {
        if (touch) { clearTimeout(timer); cleanup(); return; }
        begin();
      } else return;
    }
    ev.preventDefault(); moveDrag(ev.clientX, ev.clientY);
  };
  const up = ev => {
    clearTimeout(timer); cleanup();
    if (started) { ev.preventDefault(); finishDrag(ev.clientX, ev.clientY); suppressClick = true; setTimeout(() => { suppressClick = false; }, 50); }
  };
  const cleanup = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', cancel); };
  const cancel = () => { clearTimeout(timer); cleanup(); endDrag(); };
  document.addEventListener('pointermove', move, { passive: false });
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', cancel);
});
document.addEventListener('dragstart', e => { if (e.target.closest?.('.draggable')) e.preventDefault(); });
let suppressClick = false;
document.addEventListener('click', e => { if (suppressClick) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && dragState) endDrag(); });

/* ============================================================
   FOOTAGE LIBRARY & BULK CAPTION TOOLS
   ============================================================ */
function captionGuidancePanel() {
  return `<details id="caption-guidance" class="caption-guidance" ${guidanceOpen ? 'open' : ''}>
  <summary>Caption guidance</summary>
  <form id="caption-guidance-form">
   <label class="field">Instructions for the caption model
    <textarea name="caption_instructions" maxlength="4000" placeholder="Example: Use lowercase, keep it to one sentence, and skip the hashtags.">${esc(guidanceDraft ?? state.settings.caption_instructions)}</textarea>
    <span>Tone, preferred wording, and phrases to avoid. New captions and rewrites use these instructions.</span>
   </label>
   <button class="button small" type="submit">Save guidance</button>
  </form>
 </details>`;
}

function selectionBar() {
  return `<section id="caption-selection" class="selection-bar" aria-label="Regenerate captions">
   <div class="selection-bar-top">
    <strong id="caption-selected-count" aria-live="polite"></strong>
    <div class="inline-actions">
     <button type="button" class="button small" data-action="select-clips">Select page</button>
     <button type="button" class="button small" data-action="select-all-clips">Select all</button>
     <button type="button" class="button small" data-action="clear-clips">Clear</button>
     <button type="button" class="primary small" data-action="regenerate-clips">${icon('spark')}Rewrite selected</button>
    </div>
   </div>
   <p class="help" id="caption-selection-help"></p>
   <details class="batch-guidance" ${batchGuidance ? 'open' : ''}>
    <summary>One-off guidance for this batch</summary>
    <label class="field">Instructions for this selection only
     <textarea id="batch-guidance" maxlength="4000" placeholder="Example: Make these a little more playful.">${esc(batchGuidance)}</textarea>
     <span>Takes priority for this batch only; your saved guidance stays the same.</span>
    </label>
   </details>
   <p id="caption-progress" class="help" role="status"></p>
   <div id="caption-batch-actions" class="inline-actions"></div>
  </section>`;
}

const laneName = lane => lane === 'main' ? 'Grid' : 'Trial';
const KINDS = { performance: 'DJ / performance', talking: 'Talking to camera', bts: 'Behind the scenes', promo: 'Promo / announcement' };
const KIND_SHORT = { talking: 'Talking', bts: 'BTS', promo: 'Promo' };
const kindOptions = (selected, inherit) => (inherit ? `<option value="" ${!selected ? 'selected' : ''}>Same as its set (${esc(KINDS[inherit] || inherit)})</option>` : '') + Object.entries(KINDS).map(([k, l]) => `<option value="${k}" ${selected === k ? 'selected' : ''}>${l}</option>`).join('');
const shortDate = iso => iso ? new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short' }).format(new Date(iso + 'T12:00:00')) : '';

function timingSummary(clip) {
  if (clip.post_on) return `Dated · ${shortDate(clip.post_on)}${clip.post_at ? ' ' + clip.post_at : ''}`;
  if (clip.not_before && clip.not_after) return `${shortDate(clip.not_before)}–${shortDate(clip.not_after)}`;
  if (clip.not_before) return `From ${shortDate(clip.not_before)}`;
  if (clip.not_after) return `Until ${shortDate(clip.not_after)}`;
  return '';
}
function postedSummary(clip) {
  if (!clip.posts?.length) return '';
  const lanes = [...new Set(clip.posts.map(p => laneName(p.lane)))].join('+');
  return `Posted · ${lanes}`;
}
function songSummary(clip) {
  if (!clip.song_clips) return '';
  return `Same song${clip.similar?.length ? ` · ${clip.top_match}%` : ` · ${clip.song_clips + 1}`}`;
}

function setAmount(set, lane) {
  const key = `${lane}_per_week`, value = set[key];
  const label = lane === 'main' ? 'Grid a week' : 'Trials a week';
  return `<label class="set-amount"><span>${label}</span><input type="number" inputmode="numeric" min="0" max="${lane === 'main' ? 70 : 140}" step="1" placeholder="Any" value="${value === null || value === undefined ? '' : esc(String(value))}" data-set-amount="${esc(set.id)}" data-lane="${lane}" aria-label="${label} from ${esc(set.name)} (blank for no limit)"></label>`;
}

function setWeek(set) {
  const w = set.week || { main: {}, trial: {} };
  const part = (lane, word) => {
    const cap = set[`${lane}_per_week`];
    const now = w[lane]?.this || 0, next = w[lane]?.next || 0;
    return `${now}${cap === null || cap === undefined ? '' : `/${cap}`} ${word} this week · ${next} next`;
  };
  return `${part('main', 'grid')} &nbsp;·&nbsp; ${part('trial', 'Trial')}`;
}

function setsPanel(sets) {
  if (!sets.length) return '';
  const limited = sets.filter(x => x.main_per_week !== null && x.main_per_week !== undefined).length;
  return `<details class="sets-panel" ${setsOpen ? 'open' : ''}><summary>Sets &amp; mixing <span class="help" style="margin:0">${sets.length} set${sets.length === 1 ? '' : 's'} · ${sets.filter(x => x.mode === 'mix').length} mixed${limited ? ` · ${limited} with a weekly amount` : ''}</span></summary>
 <p class="help">Mixed sets spread through the queue so you don’t get the same night back to back. Set how many posts a week each set gets: leave it blank for no limit, or put 0 to hold a set back for now. Grid posts go to YouTube and TikTok at the same time.</p>
 <div class="sets-list">${sets.map(set => `<div class="set-row"><div><strong>${esc(set.name)}</strong><span>${set.clips} clip${set.clips === 1 ? '' : 's'} · ${set.posted || 0} posted · ${set.left_main ?? ''}${set.left_main === undefined ? '' : ' left for the grid · '}${day(set.created_at)}</span><span class="set-week">${setWeek(set)}</span></div><div class="set-controls"><select data-set-kind="${esc(set.id)}" aria-label="Clip type for ${esc(set.name)}">${kindOptions(set.kind || 'performance')}</select><select data-set-mode="${esc(set.id)}" aria-label="Posting order for ${esc(set.name)}"><option value="mix" ${set.mode === 'mix' ? 'selected' : ''}>Mix in</option><option value="next" ${set.mode === 'next' ? 'selected' : ''}>Post next</option></select>${setAmount(set, 'main')}${setAmount(set, 'trial')}</div></div>`).join('')}</div></details>`;
}

function canRewrite(clip) { return !clip.rebuilding && !['processing', 'error'].includes(clip.status); }

function clipCard(clip) {
  const id = esc(clip.id), name = esc(agendaTitle(clip.name));
  const status = clip.rebuilding ? 'Rebuilding' : clip.disabled ? 'Excluded' : ({ ready: 'Ready', captioning: 'Captioning', needs_caption: 'Needs caption', processing: 'Preparing', error: 'Error' }[clip.status] || clip.status);
  const selected = selectedClips.has(clip.id);
  return `<article class="clip-card${selected ? ' is-selected' : ''}" data-clip-card="${id}">
  ${canRewrite(clip) ? `<label class="clip-select" title="Select clip"><input type="checkbox" data-caption-select="${id}" ${selected ? 'checked' : ''} aria-label="Select ${name}"></label>` : ''}
  <button type="button" class="clip-poster" data-clip="${id}" aria-label="Review ${name}">${canRewrite(clip) ? `<img src="/api/preview/${id}" alt="" loading="lazy">` : icon('film')}${badge(status, clip.status === 'ready' && !clip.disabled && !clip.rebuilding ? 'green' : 'rust')}<span class="clip-duration">${Math.round(clip.duration)}s</span></button>
  <div class="clip-card-body">
    <h3 title="${esc(clip.name)}">${name}</h3>
    ${clip.song ? `<span class="song-chip">♪ ${esc(clip.song)}</span>` : ''}
    ${clip.posts?.length || clip.song_clips || KIND_SHORT[clip.kind] || timingSummary(clip) ? `<div class="clip-flags">${KIND_SHORT[clip.kind] ? `<span class="flag kind">${esc(KIND_SHORT[clip.kind])}</span>` : ''}${timingSummary(clip) ? `<span class="flag dated">${esc(timingSummary(clip))}</span>` : ''}${clip.posts?.length ? `<span class="flag posted">${icon('check')}${esc(postedSummary(clip))}</span>` : ''}${clip.song_clips ? `<span class="flag song">${esc(songSummary(clip))}</span>` : ''}</div>` : ''}
    <p class="clip-caption">${esc(clip.caption || clip.category || clip.caption_source || 'Waiting for preparation')}</p>
  </div>
 </article>`;
}

function captionControls() {
  if (!state) return;
  const form = $('#caption-guidance-form');
  if (form) {
    form.elements.caption_instructions.disabled = captionBusy;
    form.querySelector('button').disabled = captionBusy || guidanceDraft === null;
  }
  const rebuildBtn = $('[data-action="rebuild-clips"]');
  if (rebuildBtn) rebuildBtn.disabled = captionBusy || !!state.rebuilding || !Object.values(state.counts || {}).some(Boolean);
  if (!$('#caption-selection')) return;
  const count = selectedClips.size;
  const configured = state.ai_configured && state.settings.ai_model;
  $('#caption-selected-count').textContent = `${count} selected`;
  $('[data-action="select-clips"]').disabled = captionBusy || !records.some(clip => canRewrite(clip) && !selectedClips.has(clip.id));
  $('[data-action="select-all-clips"]').disabled = captionBusy || !!state.rebuilding || !['ready', 'captioning', 'needs_caption'].some(k => state.counts[k]);
  $('[data-action="clear-clips"]').disabled = captionBusy || !count;
  $('[data-action="regenerate-clips"]').disabled = captionBusy || !count || guidanceDraft !== null || !configured;
  $('#caption-selection-help').textContent = guidanceDraft !== null ? 'Save your caption guidance before regenerating.' : !configured ? 'Connect a caption provider and choose a model in Settings.' : state.rebuilding ? 'Wait for rebuilding to finish to select the whole library.' : 'Tap clips to select. Edited post captions and published posts are preserved.';
  $('#caption-progress').textContent = captionProgress;
  batchButtons(captionBatch);
  $('#caption-progress').classList.toggle('caption-failed', captionFailed);
  const oneOff = $('#batch-guidance');
  if (oneOff) {
    oneOff.disabled = captionBusy;
    if (oneOff.value !== batchGuidance) oneOff.value = batchGuidance;
  }
  document.querySelectorAll('[data-caption-select]').forEach(box => {
    const isSel = selectedClips.has(box.dataset.captionSelect);
    box.checked = isSel;
    box.disabled = captionBusy;
    box.closest('.clip-card')?.classList.toggle('is-selected', isSel);
  });
}

let batchWatch = null, captionBatch = null;
async function regenerateSelected() {
  if (captionBusy || guidanceDraft !== null || !selectedClips.size) return;
  captionBusy = true; captionFailed = false; captionProgress = 'Starting…'; captionControls();
  try {
    captionBatch = await api('/api/rewrite-batches', 'POST', { clips: [...selectedClips.keys()], instructions: batchGuidance.trim() });
    batchGuidance = '';
  } catch (e) { captionBusy = false; captionFailed = true; captionProgress = e.message; captionControls(); return; }
  watchBatch();
}

function describeBatch(b) {
  const finished = b.done + b.failed + b.skipped;
  if (b.status === 'running') return `Rewriting on the server: ${b.done} of ${b.total} done${b.failed ? `, ${b.failed} failed` : ''}.${b.message ? ' ' + b.message : ' You can leave this page.'}`;
  if (b.status === 'paused') return `${b.done} of ${b.total} done. ${b.message}`;
  if (b.status === 'cancelled') return `${b.done} of ${b.total} rewritten before you cancelled.`;
  return b.message || `${finished} of ${b.total} finished.`;
}

function batchButtons(b) {
  const box = $('#caption-batch-actions'); if (!box) return;
  box.innerHTML = b && ['running', 'paused'].includes(b.status)
    ? `${b.status === 'paused' ? '<button type="button" class="button small" data-batch-action="resume">Resume</button>' : ''}<button type="button" class="text-button" data-batch-action="cancel">Cancel batch</button>`
    : b && b.status === 'done' && b.failed ? '<button type="button" class="button small" data-batch-action="resume">Retry failed clips</button>' : '';
}

async function watchBatch() {
  if (batchWatch) return;
  batchWatch = true; let misses = 0;
  try {
    while (state && !$('#shell').hidden) {
      let b;
      try { b = (await api('/api/rewrite-batches/latest')).batch; misses = 0; }
      catch (e) { misses++; captionProgress = `Connection lost (${e.message}). Reconnecting…`; captionControls(); await new Promise(r => setTimeout(r, Math.min(30000, 3000 * misses))); continue; }
      if (!b) break;
      captionBatch = b;
      for (const item of b.items) {
        if (item.status === 'done' || item.status === 'skipped') selectedClips.delete(item.clip_id);
        else if (!selectedClips.has(item.clip_id)) selectedClips.set(item.clip_id, item.name || item.clip_id);
      }
      captionBusy = b.status === 'running';
      captionFailed = b.status === 'paused' || (b.status === 'done' && b.failed > 0);
      captionProgress = describeBatch(b);
      captionControls(); batchButtons(b);
      if (b.status !== 'running') {
        if (currentPage === 'library') await refresh(true);
        else toast(captionProgress, captionFailed);
        break;
      }
      await new Promise(r => setTimeout(r, 3000));
    }
  } finally { batchWatch = null; }
}

function bindCaptionTools() {
  const form = $('#caption-guidance-form');
  if (form) {
    $('#caption-guidance')?.addEventListener('toggle', e => { guidanceOpen = e.currentTarget.open; });
    const input = form.elements.caption_instructions;
    input.addEventListener('input', () => {
      guidanceDraft = input.value === state.settings.caption_instructions ? null : input.value;
      captionControls();
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (captionBusy || guidanceDraft === null) return;
      captionBusy = true; captionControls();
      try {
        await api('/api/settings', 'PATCH', { values: { caption_instructions: input.value } });
        await loadState(); guidanceDraft = null; toast('Caption guidance saved.');
      } catch (err) { toast(err.message, true); }
      finally { captionBusy = false; captionControls(); }
    });
  }
  const oneOff = $('#batch-guidance');
  oneOff?.addEventListener('input', () => { batchGuidance = oneOff.value; });
  document.querySelectorAll('[data-caption-select]').forEach(box => box.addEventListener('change', () => {
    const clip = records.find(r => r.id === box.dataset.captionSelect);
    if (!clip) return;
    if (box.checked) selectedClips.set(clip.id, clip.name); else selectedClips.delete(clip.id);
    captionControls();
  }));
  const search = $('#library-search');
  if (search) {
    let timer;
    search.addEventListener('input', () => {
      libraryQuery = search.value;
      clearTimeout(timer);
      timer = setTimeout(() => rerenderLibrary(true), 80);
    });
  }
  captionControls();
}

function safeLink(url) { try { const u = new URL(url); return ['https:', 'http:'].includes(u.protocol) ? esc(u.href) : '#'; } catch { return '#'; } }
function postingNow(j) { return j.post_now_at && ['queued', 'retry', 'processing', 'publishing'].includes(j.status); }

function jobRow(j) {
  const status = j.status === 'published' ? 'Published' : j.status === 'rejected' ? 'Rejected' : postingNow(j) ? 'Posting now' : j.disabled ? 'Excluded' :
    j.error ? 'Needs attention' : !j.approved ? 'Needs review' : j.status === 'queued' ? (j.scheduled_at ? 'Scheduled' : 'Unscheduled') : j.status;
  return channelPostRow({
    name: j.name, caption: j.caption, clipId: j.clip_id, format: laneTag(j.lane), cut: j.cut,
    when: j.published_at || j.scheduled_at, status,
    tone: j.error ? 'rust' : j.status === 'published' ? 'green' : !j.approved ? 'amber' : '',
    detail: j.pinned ? 'Time pinned' : '',
    rowAttr: `data-row-open="job:${j.id}"`,
    actions: `<button type="button" class="button small" data-job="${j.id}" aria-label="Review ${esc(j.name)}">${j.status === 'published' ? 'Details' : 'Review'}</button>` +
      (j.lane === 'main' && j.status === 'queued' && !postingNow(j) ? `<button type="button" class="button small" data-route="now" data-clip="${esc(j.clip_id)}" data-platform="instagram">Post now…</button>` : ''),
  });
}

function setupStages() {
  return `<div class="setup-stage"><span class="stage-circle ${state.account ? 'done' : ''}">${state.account ? icon('check') : '1'}</span><div><h3>Connect your Instagram</h3><p>Bring your account, previous captions and audience insights.</p></div><a href="#connections" class="button small">${state.account ? 'Connected' : 'Connect'} ${icon('arrow')}</a></div>
  <div class="setup-stage"><span class="stage-circle ${state.ai_configured ? 'done' : ''}">${state.ai_configured ? icon('check') : '2'}</span><div><h3>Give the desk a voice</h3><p>Connect OpenRouter or an OpenAI-compatible API for footage-aware captions.</p></div><a href="#settings" data-settings-link="captions" class="button small">${state.ai_configured ? 'Configure model' : 'Set up captions'} ${icon('arrow')}</a></div>
  <div class="setup-stage"><span class="stage-circle">3</span><div><h3>Add your source material</h3><p>Clips become regular and Trial Reels, mixed into a flexible running order.</p></div><button type="button" class="button small" data-action="upload">Add footage ${icon('arrow')}</button></div>`;
}

/* ============================================================
   SETTINGS, HASHTAGS, COLLABORATORS, TIKTOK
   ============================================================ */
function field(name, title, type = 'text', help = '', attrs = '') {
  const val = state.settings[name];
  return `<label>${title}<input name="${name}" type="${type}" value="${esc(val)}" ${attrs}>${help ? `<span>${help}</span>` : ''}</label>`;
}
function toggle(name, title, help = '') {
  return `<label class="toggle"><div>${title}${help ? `<span>${help}</span>` : ''}</div><input type="checkbox" name="${name}" ${state.settings[name] ? 'checked' : ''}></label>`;
}
function settingSelect(name, title, options, help = '') {
  return `<label>${title}<select name="${name}">${options.map(([value, label]) => `<option value="${value}" ${state.settings[name] === value ? 'selected' : ''}>${label}</option>`).join('')}</select>${help ? `<span>${help}</span>` : ''}</label>`;
}

function captionRules(s) {
  return `<h3>Caption rules</h3>
 <label>Blocked words and phrases<textarea name="caption_blocklist" maxlength="4000" rows="3">${esc(s.caption_blocklist)}</textarea><span>One per line. Checks whole words and phrases, ignoring case.</span></label>
 <label>Sign-offs<textarea name="caption_signoff" maxlength="132" rows="2">${esc(s.caption_signoff)}</textarea><span>One allowed ending per line. Leave blank to use quoted sign-offs from your guidance.</span></label>
 ${settingSelect('caption_avoid_camera', 'Camera and editing language', [['guidance', 'Follow caption guidance'], ['avoid', 'Block it'], ['allow', 'Allow it']])}
 ${toggle('caption_unique', 'Avoid repeating recent captions', 'Checks wording and openings against recent drafts and posts.')}`;
}

let tagGroups = null, tagStats = {}, tagsDirty = false, tagSuggestions = [];
const TAG_MODES = [['always', 'Always include'], ['pool', 'AI picks from these'], ['never', 'Never use']];
const fmtReach = n => n == null ? '' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n);

function tagChip(tag, g) {
  const st = tagStats[tag.toLowerCase()];
  const info = st ? `${st.uses}×${st.avg_reach != null ? ' · ' + fmtReach(st.avg_reach) : ''}` : '';
  const title = st ? `Posted ${st.uses} time${st.uses === 1 ? '' : 's'}${st.avg_reach != null ? `, avg reach ${st.avg_reach.toLocaleString()}` : ''}${st.last ? `, last ${day(st.last)}` : ''}` : 'Not posted yet';
  return `<span class="lib-tag" data-tag="${esc(tag.toLowerCase())}" title="${esc(title)}">${esc(tag)}${info ? `<small>${esc(info)}</small>` : ''}<button type="button" aria-label="Remove ${esc(tag)}" data-remove-tag="${g}" data-tag-value="${esc(tag)}">×</button></span>`;
}

function tagGroupCard(group, g) {
  const pool = group.mode === 'pool', kinds = group.kinds || [];
  return `<div class="tag-group mode-${group.mode}" data-group="${g}">
 <div class="tag-group-head"><input aria-label="Group name" data-group-field="name" maxlength="40" value="${esc(group.name)}"><select aria-label="How ${esc(group.name)} is used" data-group-field="mode">${TAG_MODES.map(([v, l]) => `<option value="${v}" ${group.mode === v ? 'selected' : ''}>${l}</option>`).join('')}</select><button type="button" class="icon-button" data-remove-group="${g}" aria-label="Delete ${esc(group.name)}">${icon('x')}</button></div>
 <p class="help">${group.mode === 'always' ? 'Added to every post first. Counts toward the five.' : group.mode === 'never' ? 'Blocked, even if the AI suggests them.' : 'The AI picks tags that fit each clip, rotating through the whole list.'}</p>
 ${pool ? `<div class="form-row tag-limits"><label>At least<input type="number" min="0" max="5" data-group-field="min" value="${group.min}"><span>per post</span></label><label>At most<input type="number" min="0" max="5" data-group-field="max" value="${group.max}"><span>per post</span></label></div>` : ''}
 <div class="tag-kinds" role="group" aria-label="Clip types for ${esc(group.name)}"><span class="help" style="margin:0">Use for</span><label><input type="checkbox" data-group-kind="all" ${!kinds.length ? 'checked' : ''}>All types</label>${Object.entries(KINDS).map(([k, l]) => `<label><input type="checkbox" data-group-kind="${k}" ${kinds.includes(k) ? 'checked' : ''}>${l}</label>`).join('')}</div>
 <div class="tag-tools">${group.tags.length > 12 ? `<input type="search" class="tag-filter" placeholder="Filter ${group.tags.length} tags" aria-label="Filter tags">` : ''}<span class="help" style="margin:0">${group.tags.length} tag${group.tags.length === 1 ? '' : 's'}</span>${group.tags.length ? `<button type="button" class="text-button" data-sort-group="${g}">Sort by reach</button><button type="button" class="text-button" data-copy-group="${g}">Copy all</button>` : ''}</div>
 <div class="lib-tags">${group.tags.map(t => tagChip(t, g)).join('') || '<p class="help">No tags yet. Paste a list below.</p>'}</div>
 <details class="tag-paste" ${group.tags.length ? '' : 'open'}><summary>Add tags</summary><textarea rows="3" data-paste-text="${g}" placeholder="Paste any list: #a #b, one per line, numbered, or comma separated."></textarea><div class="inline-actions" style="margin-top:8px"><button type="button" class="button small" data-paste-group="${g}">Add to ${esc(group.name)}</button></div><p class="help" data-paste-result="${g}" role="status"></p></details>
 </div>`;
}

function hashtagLibrary() {
  if (!tagGroups || !tagsDirty) tagGroups = JSON.parse(JSON.stringify(state.settings.hashtag_groups || []));
  return `<section class="settings-section" id="hashtag-section"><h2>Hashtag library</h2>
 <p>Group your hashtags. Put your own tag in <strong>Always include</strong>, paste big lists into groups the AI picks from, and block anything you never want.</p>
 <div class="form-row tag-totals">${field('hashtags_per_post', 'Hashtags per post', 'number', 'Instagram allows five. 0 turns hashtags off.', 'min="0" max="5"')}${field('hashtag_new_max', 'New tags the AI may add', 'number', 'Outside your library. 0 keeps to your lists.', 'min="0" max="5"')}</div>
 <p id="tags-dirty" class="notice-inline" ${tagsDirty ? '' : 'hidden'}>Unsaved hashtag changes. Save settings to apply them.</p>
 <div id="tag-library">${tagGroups.map(tagGroupCard).join('')}</div>
 <div class="inline-actions"><button type="button" class="button small" data-add-group="always">${icon('plus')}Always-include</button><button type="button" class="button small" data-add-group="pool">${icon('plus')}AI pick pool</button><button type="button" class="button small" data-add-group="never">${icon('plus')}Never-use</button></div>
 <div class="tag-suggest"><h3>Find more with AI</h3><div class="inline-actions"><select id="suggest-count" aria-label="How many suggestions">${[12, 30, 60].map(n => `<option value="${n}">${n} suggestions</option>`).join('')}</select><button type="button" class="button small" data-action="suggest-tags">${icon('spark')}Suggest tags</button></div><div id="tag-suggestions" class="tag-suggestions" aria-live="polite"></div></div>
 </section>`;
}

function markTagsDirty() { tagsDirty = true; const note = $('#tags-dirty'); if (note) note.hidden = false; }
function renderTagLibrary() { const box = $('#tag-library'); if (box) { box.innerHTML = tagGroups.map(tagGroupCard).join(''); icons(); } renderSuggestions(); }
function renderSuggestions() {
  const box = $('#tag-suggestions'); if (!box) return;
  const pools = tagGroups.map((g, i) => [g, i]).filter(([g]) => g.mode !== 'never');
  if (!tagSuggestions.length) { box.innerHTML = ''; return; }
  const inLib = new Set(tagGroups.flatMap(g => g.tags.map(t => t.toLowerCase())));
  box.innerHTML = `<p class="help" style="flex-basis:100%">Tap a tag to add it, then save settings.</p><div class="inline-actions" style="flex-basis:100%"><select id="suggest-target" aria-label="Target group">${pools.map(([g, i]) => `<option value="${i}">Add to ${esc(g.name)}</option>`).join('') || '<option value="new">Add to a new group</option>'}</select><button type="button" class="text-button" data-add-all-suggestions>Add all</button></div>${tagSuggestions.map(t => `<button type="button" class="tag-chip" data-add-tag="${esc(t)}" ${inLib.has(t.toLowerCase()) ? 'disabled' : ''}>${esc(t)}</button>`).join('')}`;
}
function suggestionTarget() {
  const value = $('#suggest-target')?.value;
  if (value && value !== 'new') return Number(value);
  tagGroups.push({ name: 'Suggested', mode: 'pool', tags: [], min: 0, max: 5, kinds: [] });
  return tagGroups.length - 1;
}
function addTags(g, tags) {
  const have = new Set(tagGroups.flatMap(x => x.tags.map(t => t.toLowerCase())));
  const fresh = tags.filter(t => !have.has(t.toLowerCase()) && (have.add(t.toLowerCase()), true));
  tagGroups[g].tags.push(...fresh); markTagsDirty(); return fresh.length;
}
function bindTagLibrary() {
  const section = $('#hashtag-section'); if (!section) return;
  tagStats = {}; api('/api/hashtags/stats').then(data => { tagStats = data.tags || {}; if ($('#tag-library')) renderTagLibrary(); }).catch(() => {});
  section.addEventListener('input', e => {
    const card = e.target.closest('[data-group]'); if (!card) return; const g = Number(card.dataset.group);
    if (e.target.classList.contains('tag-filter')) { const q = e.target.value.trim().toLowerCase().replace(/^#/, ''); card.querySelectorAll('.lib-tag').forEach(chip => { chip.hidden = !!q && !chip.dataset.tag.includes(q); }); return; }
    const f = e.target.dataset.groupField; if (!f) return;
    tagGroups[g][f] = f === 'min' || f === 'max' ? Number(e.target.value) : e.target.value; markTagsDirty();
    if (f === 'mode') { if (e.target.value === 'pool') { tagGroups[g].min = tagGroups[g].min || 0; tagGroups[g].max = tagGroups[g].max || 5; } renderTagLibrary(); }
  });
  section.addEventListener('change', e => {
    const kind = e.target.dataset.groupKind; if (!kind) return; const g = Number(e.target.closest('[data-group]').dataset.group);
    if (kind === 'all') tagGroups[g].kinds = []; else { const set = new Set(tagGroups[g].kinds); e.target.checked ? set.add(kind) : set.delete(kind); tagGroups[g].kinds = [...set]; }
    markTagsDirty(); renderTagLibrary();
  });
  section.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.removeTag !== undefined) { const g = Number(b.dataset.removeTag); tagGroups[g].tags = tagGroups[g].tags.filter(t => t !== b.dataset.tagValue); markTagsDirty(); b.closest('.lib-tag').remove(); return; }
    if (b.dataset.removeGroup !== undefined) { const g = Number(b.dataset.removeGroup); if (tagGroups[g].tags.length && !confirm(`Delete “${tagGroups[g].name}” and its ${tagGroups[g].tags.length} tags?`)) return; tagGroups.splice(g, 1); markTagsDirty(); renderTagLibrary(); return; }
    if (b.dataset.addGroup) { const mode = b.dataset.addGroup; tagGroups.push({ name: { always: 'Always', pool: 'New group', never: 'Never use' }[mode], mode, tags: [], min: 0, max: 5, kinds: [] }); markTagsDirty(); renderTagLibrary(); $('#tag-library').lastElementChild?.querySelector('[data-group-field=name]')?.focus(); return; }
    if (b.dataset.sortGroup !== undefined) { const g = Number(b.dataset.sortGroup); const score = t => tagStats[t.toLowerCase()]?.avg_reach ?? -1; tagGroups[g].tags.sort((a, c) => score(c) - score(a)); markTagsDirty(); renderTagLibrary(); return; }
    if (b.dataset.copyGroup !== undefined) { const g = Number(b.dataset.copyGroup); try { await navigator.clipboard.writeText(tagGroups[g].tags.join(' ')); toast('Copied ' + tagGroups[g].tags.length + ' tags.'); } catch { toast('Copy is blocked in this browser.', true); } return; }
    if (b.dataset.pasteGroup !== undefined) {
      const g = Number(b.dataset.pasteGroup); const area = section.querySelector(`[data-paste-text="${g}"]`); if (!area.value.trim()) return;
      await busy(b, async () => {
        const res = await api('/api/hashtags/parse', 'POST', { text: area.value });
        const added = addTags(g, res.tags), dup = res.tags.length - added;
        renderTagLibrary();
        const out = section.querySelector(`[data-paste-result="${g}"]`);
        if (out) out.textContent = `Added ${added} tag${added === 1 ? '' : 's'}${dup ? `, skipped ${dup} duplicates` : ''}${res.rejected_count ? `, ignored ${res.rejected_count} invalid` : ''}. Save settings to apply.`;
      });
      return;
    }
    if (b.dataset.addTag) { const g = suggestionTarget(); addTags(g, [b.dataset.addTag]); b.disabled = true; renderTagLibrary(); return; }
    if (b.dataset.addAllSuggestions !== undefined) { const g = suggestionTarget(); const n = addTags(g, tagSuggestions); toast(`Added ${n} tag${n === 1 ? '' : 's'} to ${tagGroups[g].name}. Save settings to apply.`); renderTagLibrary(); return; }
  });
}

let collabDraft = null, collabSigned = [];
function collabRows() {
  const signed = new Set(collabSigned.map(a => a.username));
  return collabDraft.length ? collabDraft.map((a, i) => `<li class="collab-row" data-collab="${i}">
  <span class="collab-move"><button type="button" class="icon-button" data-collab-up="${i}" aria-label="Move @${esc(a.username)} up" ${i ? '' : 'disabled'}>↑</button><button type="button" class="icon-button" data-collab-down="${i}" aria-label="Move @${esc(a.username)} down" ${i < collabDraft.length - 1 ? '' : 'disabled'}>↓</button></span>
  <span class="collab-name">@${esc(a.username)}</span>
  <label class="collab-auto"><input type="checkbox" data-collab-auto="${i}" ${a.auto_accept ? 'checked' : ''}>Auto-accept</label>
  ${signed.has(a.username) ? `<span class="badge green">Signed in</span><button type="button" class="text-button" data-collab-signout="${esc(a.username)}">Sign out</button>` : `<a class="text-button" href="/auth/instagram/start?collab=1" title="Log in to Instagram as @${esc(a.username)} in this browser first">Sign in</a>`}
  <button type="button" class="icon-button" data-collab-remove="${i}" aria-label="Remove @${esc(a.username)}">${icon('x')}</button></li>`).join('') : '<li class="help">No collaborators yet.</li>';
}
function collaboratorSettings() {
  if (!collabDraft) collabDraft = JSON.parse(JSON.stringify(state.settings.collab_accounts || []));
  return `<section class="settings-section" id="collab-section"><h2>Collaborators</h2><p>Invite your other Instagram accounts as collaborators on every grid Reel. Accounts you sign in here accept on their own schedule.</p>
 ${toggle('collab_enabled', 'Invite collaborators on grid Reels', 'Trial Reels never get collaborators.')}
 <ol class="collab-list" id="collab-list">${collabRows()}</ol>
 <div class="collab-add"><input id="collab-new" placeholder="username" maxlength="31" aria-label="Collaborator username"><button type="button" class="button small" data-collab-add>${icon('plus')}Add</button></div>
 <div class="form-row">${settingSelect('collab_per_post', 'Invite per post', [[1, '1 account'], [2, '2 accounts'], [3, '3 accounts (Instagram limit)']], 'Rotates through your list.')}${settingSelect('collab_order', 'Accept order', [['listed', 'In order above'], ['random', 'Random']])}</div>
 <div class="form-row">${field('collab_first_hours', 'First accepts after (hours)', 'number', '0 = immediately.', 'min="0" max="1440"')}${field('collab_gap_hours', 'Then one more every (hours)', 'number', 'Between acceptances.', 'min="0" max="1440"')}</div>
 <p class="help">To sign in a collaborator, log in to Instagram as that account in this browser first, then tap Sign in.</p></section>`;
}
function bindCollaborators() {
  const section = $('#collab-section'); if (!section) return;
  api('/api/collaborators').then(r => { collabSigned = r.connected; const list = $('#collab-list'); if (list) { list.innerHTML = collabRows(); icons(); } }).catch(() => {});
  const redraw = () => { $('#collab-list').innerHTML = collabRows(); icons(); };
  const add = () => {
    const input = $('#collab-new'); const name = input.value.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9._]{1,30}$/.test(name)) { toast('Enter a valid Instagram username.', true); return; }
    if (!collabDraft.some(a => a.username === name)) collabDraft.push({ username: name, auto_accept: true });
    input.value = ''; redraw();
  };
  section.addEventListener('keydown', e => { if (e.target.id === 'collab-new' && e.key === 'Enter') { e.preventDefault(); add(); } });
  section.addEventListener('change', e => { const i = e.target.dataset.collabAuto; if (i !== undefined) collabDraft[Number(i)].auto_accept = e.target.checked; });
  section.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.collabAdd !== undefined) return add();
    const swap = (i, j) => { [collabDraft[i], collabDraft[j]] = [collabDraft[j], collabDraft[i]]; redraw(); };
    if (b.dataset.collabUp !== undefined) return swap(Number(b.dataset.collabUp), Number(b.dataset.collabUp) - 1);
    if (b.dataset.collabDown !== undefined) return swap(Number(b.dataset.collabDown), Number(b.dataset.collabDown) + 1);
    if (b.dataset.collabRemove !== undefined) { collabDraft.splice(Number(b.dataset.collabRemove), 1); return redraw(); }
    if (b.dataset.collabSignout) { await busy(b, async () => { await api(`/api/collaborators/${encodeURIComponent(b.dataset.collabSignout)}/sign-out`, 'POST'); collabSigned = collabSigned.filter(a => a.username !== b.dataset.collabSignout); redraw(); toast('Signed out.'); }); }
  });
}

function tiktokMirrorSummary(data) {
  if (!data.connected) return '';
  const counts = data.mirrors || {};
  const labels = {
    linked: 'ready & following grid Reels', waiting: 'waiting for your OK', review: 'need review or attention',
    separate: 'already on TikTok from before', format: 'outside TikTok 3s–10m limit', preparing: 'still preparing',
    excluded: 'exclude TikTok', awaiting_sync: 'waiting to sync',
  };
  const reasons = Object.entries(labels).filter(([key]) => counts[key]).map(([key, label]) => `${counts[key]} ${label}`);
  return `<div class="youtube-panel">
   <div class="inline-actions" style="justify-content:space-between">
     <div><h3>Matches your Instagram grid</h3><p class="help" style="margin:2px 0 0">${reasons.length ? reasons.join(' · ') : 'No upcoming grid Reels to mirror.'}</p></div>
     <button type="button" class="button small" data-tiktok-control="sync-grid">Sync now</button>
   </div>
  </div>`;
}

function tiktokWorkspace(data) {
  const waiting = state.attention?.tt_waiting || 0;
  const tabs = [['queue', 'Queue'], ['review', waiting ? `Review (${waiting})` : 'Review'], ['scheduled', 'Scheduled'], ['posted', 'History']];
  const actions = `${waiting ? `<button type="button" class="primary small" data-tiktok-review>Approve waiting (${waiting})</button>` : ''}<a class="button small" href="#library">Choose footage</a>`;
  const note = data.auto_approve
    ? `Hands-free auto-approval is on — mirrored Grid Reels are approved automatically using your standing TikTok defaults.${waiting ? ' Posts queued before auto-approval or after an account/key change still need a one-time OK above.' : ''} <a href="#connect-tiktok">TikTok settings</a>`
    : `Mirrored posts copy your grid Reel’s time and caption, but TikTok’s sharing rules require your OK for audience, comments/duets/stitches, and music consent before posting. Approve them in one batch above, or turn on hands-free auto-approval in <a href="#connect-tiktok">TikTok settings</a>.`;
  return channelHeader('TikTok', 'tiktok', actions) + `
 <section class="youtube-queue" aria-label="TikTok posts">
 ${channelQueueHeader('tiktok', tiktokView, tabs)}
 ${(tiktokView === 'scheduled' || tiktokView === 'queue') ? tiktokMirrorSummary(data) : ''}
 <p class="help">${note}</p>
 ${data.jobs.length ? data.jobs.map(job => {
    const status = job.status === 'published' ? 'Published' : job.status === 'processing' ? 'Sending' : job.error ? 'Needs attention' :
      !job.approved ? 'Needs OK' : job.scheduled_at ? 'Scheduled' : 'Unscheduled';
    const review = ['draft', 'queued', 'failed'].includes(job.status);
    const details = job.status === 'published' && job.post_url ? `<a class="button small" href="${safeLink(job.post_url)}" target="_blank" rel="noopener noreferrer">Open</a>` : '';
    return channelPostRow({
      name: job.name, caption: job.caption, clipId: job.clip_id, format: 'Video',
      when: job.published_at || job.scheduled_at, status,
      tone: job.error ? 'rust' : job.status === 'published' ? 'green' : !job.approved ? 'amber' : '',
      rowAttr: review ? `data-row-open="tiktok:${job.id}"` : '',
      actions: details + (review ? `<button type="button" class="button small" data-tiktok-review="${job.id}">Review</button>` : '') +
        (job.status === 'queued' ? `<button type="button" class="button small" data-route="now" data-clip="${job.clip_id}" data-platform="tiktok">Post now…</button>` : ''),
    });
  }).join('') : empty(tiktokView === 'review' ? 'Nothing to review' : 'No TikTok posts here', 'TikTok copies your Instagram grid: put clips on the grid and they appear here at the same time.', '', 'play')}
 ${tiktokOffset || data.more ? `<div class="pager"><button class="button small" type="button" data-tiktok-page="previous" ${tiktokOffset ? '' : 'disabled'}>Previous</button><span>${tiktokOffset + 1}–${tiktokOffset + data.jobs.length}</span><button class="button small" type="button" data-tiktok-page="next" ${data.more ? '' : 'disabled'}>Next</button></div>` : ''}</section>`;
}

function tiktokSettingsBody(t) {
  const p = t.preferences, acct = t.active_account;
  const tog = (name, label, help = '') => `<label class="toggle"><div>${label}${help ? `<span>${help}</span>` : ''}</div><input type="checkbox" name="${name}" ${p[name] ? 'checked' : ''}></label>`;
  return `<h2>Account setup</h2>
 <div class="connection">${icon('play')}<div><strong>${acct ? esc(acct.display_name || 'TikTok account') : 'No TikTok account connected'}</strong><p>${acct ? (acct.error ? esc(acct.error) : (p.backend === 'zernio' ? 'Connected via Zernio' : 'Connected directly')) : 'Configure credentials below to connect.'}</p></div>${acct && p.backend === 'direct' ? '<div class="inline-actions"><button type="button" class="text-button" data-tiktok-disconnect>Disconnect</button></div>' : ''}</div>
 <details class="platform-credentials" ${acct ? '' : 'open'}><summary>Publishing method &amp; credentials</summary>
 <form id="tiktok-backend-form" style="margin-top:10px"><label>Publishing connection<select name="backend"><option value="direct" ${p.backend === 'direct' ? 'selected' : ''}>My TikTok developer app</option><option value="zernio" ${p.backend === 'zernio' ? 'selected' : ''}>Zernio</option></select></label><button class="button small" type="submit" style="margin-top:8px">Use this connection</button></form>
 ${p.backend === 'zernio' ? `<div class="connection"><div><strong>${t.zernio.key_set ? 'Zernio API key saved' : 'Add a Zernio key'}</strong><p>Stored encrypted in Reelflow’s data volume; never logged or returned to the browser. If you ever pasted a key in a chat, rotate it in Zernio and paste the replacement below.</p></div></div>
 <form id="zernio-key-form"><label>Zernio API key<input name="api_key" type="password" autocomplete="new-password" required placeholder="${t.zernio.key_set ? 'Enter a new key to replace' : 'Paste your Zernio API key'}"></label><button class="button small" type="submit" style="margin-top:8px">Save Zernio key</button></form>
 ${t.zernio.key_set ? `<p id="zernio-api-error" class="editor-error" hidden></p>
 <form id="zernio-profile-form" style="margin-top:14px"><label>Zernio workspace profile (Profile ID) <span>A Zernio profile is your workspace container that holds connected social accounts (not your TikTok username). Reelflow fetches your profiles automatically from your API key — or find it in Zernio Dashboard → Profiles.</span><select name="profile_id" id="zernio-profiles" required><option value="">Loading profiles…</option></select></label><div class="inline-actions" style="margin-top:8px"><button class="button small" type="button" data-zernio-profiles>Reload profiles</button><button class="button small" type="submit">Use profile</button></div></form>
 <div class="inline-actions" style="margin-top:14px">${t.zernio.profile_id ? `<a class="button" href="/auth/zernio/start">Connect TikTok through Zernio ${icon('arrow')}</a>` : '<span class="help">Choose a profile above and click Use profile to connect TikTok.</span>'}<button class="button small" type="button" data-zernio-refresh>Refresh accounts</button></div>
 <label class="field">TikTok account<select id="zernio-accounts"><option value="">Loading accounts…</option></select></label><button class="button small" type="button" data-zernio-select>Use selected account</button><p class="help">${t.zernio.selected_id ? `Selected: ${esc(t.zernio.label || t.zernio.selected_id)}` : 'Choose a connected TikTok account.'}</p>` : ''}`
 : `<details class="tiktok-app" ${t.app ? '' : 'open'}><summary>${t.app ? 'TikTok app saved' : '1. Add your TikTok app'}</summary>
 <form id="tiktok-app-form"><p class="help">Create an app at developers.tiktok.com with <strong>Login Kit</strong> and <strong>Content Posting API</strong> (Direct Post), scopes <code>user.info.basic</code> and <code>video.publish</code>. Redirect URI: <code>${esc(t.redirect_uri)}</code>.</p>
 <div class="form-row"><label>Client key<input name="client_key" autocomplete="off" required></label><label>Client secret<input name="client_secret" type="password" autocomplete="new-password" required></label></div>
 <button class="button small" type="submit" style="margin-top:8px">Save TikTok app</button></form></details>
 ${t.app ? `<div class="inline-actions" style="margin-top:12px"><a href="/auth/tiktok/start" class="primary">${acct ? 'Reconnect TikTok' : 'Connect TikTok'} ${icon('arrow')}</a></div>` : ''}`}
 </details>
 ${acct ? `<form id="tiktok-prefs-form" class="channel-defaults"><h2>Posting defaults</h2>
 ${tog('paused', 'Pause TikTok posting', 'Nothing goes to TikTok while paused, except posts you place yourself.')}
 <p class="help mirror-rule">${icon('check')}TikTok always matches your Instagram grid: every grid Reel goes out here and on YouTube at the same time, with the same caption.</p>
 ${tog('auto_approve', 'Auto-approve TikTok posts (hands-free)', 'Automatically approves mirrored and queued TikTok posts using the defaults below — no manual OK needed.')}
 <label class="field">Default audience<select name="default_privacy">${Object.entries(TT_PRIVACY).map(([v, l]) => `<option value="${v}" ${(p.default_privacy || 'PUBLIC_TO_EVERYONE') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
 <div class="inline-actions" style="margin:6px 0 10px">
  <label class="tt-check"><input type="checkbox" name="allow_comment" ${p.allow_comment !== false ? 'checked' : ''}>Comments</label>
  <label class="tt-check"><input type="checkbox" name="allow_duet" ${p.allow_duet !== false ? 'checked' : ''}>Duet</label>
  <label class="tt-check"><input type="checkbox" name="allow_stitch" ${p.allow_stitch !== false ? 'checked' : ''}>Stitch</label>
 </div>
 <label>Add to every TikTok caption<textarea name="caption_suffix" rows="2" maxlength="300" placeholder="Optional, e.g. a link-in-bio line">${esc(p.caption_suffix)}</textarea></label>
 <button class="primary" type="submit" style="margin-top:10px">Save TikTok settings</button></form>
 ${t.counts.waiting ? `<div class="tiktok-review-cta"><p><strong>${t.counts.waiting} TikTok post${t.counts.waiting === 1 ? '' : 's'} waiting for your OK.</strong></p><button type="button" class="button small" data-tiktok-review>Approve waiting posts</button></div>` : ''}` : ''}`;
}

const TT_PRIVACY = { PUBLIC_TO_EVERYONE: 'Everyone', FOLLOWER_OF_CREATOR: 'Followers', MUTUAL_FOLLOW_FRIENDS: 'Friends', SELF_ONLY: 'Only me' };

async function openTikTokReview(focusId) {
  $('#editor-title').textContent = 'Review for TikTok';
  $('#editor-body').innerHTML = '<p class="loading">Checking your TikTok account…</p>';
  if (!$('#editor').open) $('#editor').showModal();
  let info, pending;
  try {
    [info, { posts: pending }] = await Promise.all([api('/api/tiktok/creator'), api('/api/tiktok/pending')]);
  } catch (e) {
    $('#editor-body').innerHTML = `<p class="editor-error">${esc(e.message)}</p><div class="drawer-actions"><a class="button" href="#connect-tiktok">TikTok connection</a></div>`;
    return;
  }
  const single = focusId ? pending.find(p => p.id === focusId) : null;
  if (focusId && !single) { $('#editor-body').innerHTML = '<p class="help">This video is no longer in the review queue.</p>'; return; }
  const list = single ? [single] : pending.filter(p => !p.approved);
  if (!list.length) { $('#editor-body').innerHTML = '<p class="help">Nothing is waiting for TikTok approval.</p>'; return; }
  const tooLong = p => p.duration > info.max_seconds;
  const dis = (flag, label) => flag ? `<span class="help">${label} are turned off in this account’s TikTok settings.</span>` : '';
  const prefill = !!(single && single.approved);
  const prePrivacy = prefill && info.privacy_options.includes(single.privacy) ? single.privacy : '';
  const preDisclose = prefill && (single.brand_own || single.brand_paid);
  $('#editor-body').innerHTML = `<div class="tt-creator">${info.avatar ? `<img src="${esc(info.avatar)}" alt="">` : ''}<div><span class="help" style="margin:0">Posting to</span><strong>${esc(info.nickname || 'Your TikTok account')}</strong>${info.username ? `<span class="help" style="margin:0">@${esc(info.username)}</span>` : ''}</div></div>
 <form id="tt-review">
 ${single ? `<video class="editor-video" src="/api/preview/${single.clip_id}?video=true" poster="/api/preview/${single.clip_id}" controls playsinline preload="metadata"></video>
  <label class="field">Caption<textarea name="caption" maxlength="2200" rows="3">${esc(single.caption)}</textarea></label>
  <p class="help">Posts ${single.scheduled_at ? `${day(single.scheduled_at)} at ${clock(single.scheduled_at)}` : 'when scheduled'}.</p>`
 : `<p class="help">Choose for these posts. Untick any you want to review individually.</p><ul class="tt-list">${list.map(p => `<li><label><input type="checkbox" name="ids" value="${p.id}" ${tooLong(p) ? 'disabled' : 'checked'}><img src="/api/preview/${esc(p.clip_id)}" alt=""><span><strong>${esc(agendaTitle(p.name))}</strong><small>${p.scheduled_at ? `${day(p.scheduled_at)} ${clock(p.scheduled_at)}` : 'Not scheduled'}${tooLong(p) ? ` · over ${info.max_seconds}s limit` : ''}</small></span></label></li>`).join('')}</ul>`}
 ${single && tooLong(single) ? `<p class="editor-error">This video is longer than the ${info.max_seconds} seconds this account can post on TikTok.</p>` : ''}
 <label class="field">Who can see this video<select name="privacy" required><option value="" ${prePrivacy ? '' : 'selected'} disabled>Choose…</option>${info.privacy_options.map(o => `<option value="${o}" ${prePrivacy === o ? 'selected' : ''}>${TT_PRIVACY[o] || o}</option>`).join('')}</select></label>
 <fieldset class="field tt-allow"><legend>Allow users to</legend>
  <label><input type="checkbox" name="comment" ${info.comment_disabled ? 'disabled' : (prefill && single.allow_comment ? 'checked' : '')}>Comment</label>
  <label><input type="checkbox" name="duet" ${info.duet_disabled ? 'disabled' : (prefill && single.allow_duet ? 'checked' : '')}>Duet</label>
  <label><input type="checkbox" name="stitch" ${info.stitch_disabled ? 'disabled' : (prefill && single.allow_stitch ? 'checked' : '')}>Stitch</label>
  ${dis(info.comment_disabled, 'Comments')}${dis(info.duet_disabled, 'Duets')}${dis(info.stitch_disabled, 'Stitches')}</fieldset>
 <label class="toggle field"><span>Disclose video content<span class="help">Turn on if this promotes yourself, a brand, product or service.</span></span><input type="checkbox" name="disclose" ${preDisclose ? 'checked' : ''}></label>
 <div class="tt-disclose" ${preDisclose ? '' : 'hidden'}>
  <label class="tt-check"><input type="checkbox" name="brand_own" ${prefill && single.brand_own ? 'checked' : ''}><span><strong>Your brand</strong>Labeled “Promotional content”.</span></label>
  <label class="tt-check"><input type="checkbox" name="brand_paid" ${prefill && single.brand_paid ? 'checked' : ''}><span><strong>Branded content</strong>Labeled “Paid partnership” (cannot be private).</span></label>
 </div>
 <p class="help tt-consent" id="tt-consent"></p>
 <div class="drawer-actions"><button class="primary" type="submit" disabled>Approve for TikTok</button></div>
 </form>
 ${single ? inlinePlatformsShell(single.clip_id) + quickMoveBox('tiktok', single.id, 'tiktok', single.scheduled_at) : ''}`;
  icons();
  bindQuickMove();
  if (single?.clip_id) bindInlinePlatforms(single.clip_id, () => openTikTokReview(single.id));
  const form = $('#tt-review'), submit = form.querySelector('[type=submit]');
  const update = () => {
    const disclose = form.elements.disclose.checked, own = form.elements.brand_own.checked, paid = form.elements.brand_paid.checked;
    form.querySelector('.tt-disclose').hidden = !disclose;
    const priv = form.elements.privacy; const selfOnly = priv.querySelector('option[value=SELF_ONLY]');
    if (selfOnly) { selfOnly.disabled = disclose && paid; if (selfOnly.disabled && priv.value === 'SELF_ONLY') priv.value = ''; }
    $('#tt-consent').innerHTML = disclose && paid
      ? 'By posting, you agree to TikTok’s <a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noopener">Branded Content Policy</a> and <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>.'
      : 'By posting, you agree to TikTok’s <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>.';
    const chosen = single ? [single.id] : [...form.querySelectorAll('[name=ids]:checked')].map(b => Number(b.value));
    submit.disabled = !priv.value || !chosen.length || (disclose && !own && !paid) || (single && tooLong(single));
    submit.textContent = single ? 'Approve for TikTok' : `Approve ${chosen.length} for TikTok`;
  };
  form.addEventListener('change', update); form.addEventListener('input', update); update();
  form.addEventListener('submit', async e => {
    e.preventDefault(); const f = form.elements;
    const ids = single ? [single.id] : [...form.querySelectorAll('[name=ids]:checked')].map(b => Number(b.value));
    await busy(submit, async () => {
      await api('/api/tiktok/approve', 'POST', { ids, privacy: f.privacy.value, comment: f.comment.checked, duet: f.duet.checked, stitch: f.stitch.checked, disclose: f.disclose.checked, brand_own: f.brand_own.checked, brand_paid: f.brand_paid.checked, caption: single ? f.caption.value : null });
      $('#editor').close();
      toast(`Approved ${ids.length} TikTok post${ids.length === 1 ? '' : 's'}.`);
      await refresh(true);
    });
  });
}

async function bindTikTok() {
  const box = $('#tiktok-settings'); if (!box) return;
  const showZernioErr = msg => {
    const errEl = $('#zernio-api-error');
    if (!errEl) return;
    errEl.textContent = msg || '';
    errEl.hidden = !msg;
  };
  const loadZernioProfiles = async t => {
    const sel = $('#zernio-profiles'); if (!sel) return;
    try {
      const data = await api('/api/tiktok/zernio/profiles');
      showZernioErr('');
      sel.innerHTML = '<option value="">Choose a profile…</option>' + data.profiles.map(p => `<option value="${esc(p.id)}" ${p.id === (data.selected_id || t.zernio.profile_id) ? 'selected' : ''}>${esc(p.name)}${p.default ? ' · default' : ''}</option>`).join('');
      if (data.profiles.length === 1 && !sel.value) sel.value = data.profiles[0].id;
    } catch (e) {
      sel.innerHTML = '<option value="">Click Reload profiles</option>';
      showZernioErr(e.message || 'Could not load Zernio profiles.');
    }
  };
  const loadZernioAccounts = async t => {
    const sel = $('#zernio-accounts'); if (!sel) return;
    try {
      const data = await api('/api/tiktok/zernio/accounts');
      sel.innerHTML = '<option value="">Choose account…</option>' + data.accounts.map(a => `<option value="${esc(a.id)}" ${a.id === t.zernio.selected_id ? 'selected' : ''}>${esc(a.display_name)}${a.username ? ' (@' + esc(a.username) + ')' : ''}${a.active ? '' : ' · reconnect needed'}</option>`).join('');
    } catch (e) {
      sel.innerHTML = '<option value="">Click Refresh accounts</option>';
      showZernioErr(e.message || 'Could not load Zernio TikTok accounts.');
    }
  };
  const draw = t => {
    box.innerHTML = tiktokSettingsBody(t); icons();
    if (t.preferences.backend === 'zernio' && t.zernio.key_set) {
      loadZernioProfiles(t);
      loadZernioAccounts(t);
    }
    $('#tiktok-backend-form')?.addEventListener('submit', async e => { e.preventDefault(); const f = e.currentTarget; await busy(e.submitter, async () => { draw(await api('/api/tiktok/preferences', 'PUT', { ...t.preferences, backend: f.elements.backend.value })); toast('TikTok connection changed. Review queued posts again.'); await refresh(true); }); });
    $('#zernio-key-form')?.addEventListener('submit', async e => { e.preventDefault(); const f = e.currentTarget; await busy(e.submitter, async () => { draw(await api('/api/tiktok/zernio/key', 'PUT', { api_key: f.elements.api_key.value })); toast('Zernio key saved.'); }); });
    $('#zernio-profile-form')?.addEventListener('submit', async e => { e.preventDefault(); const f = e.currentTarget; await busy(e.submitter, async () => { draw(await api('/api/tiktok/zernio/profile', 'PUT', { profile_id: f.elements.profile_id.value })); toast('Zernio profile saved.'); }); });
    box.querySelector('[data-zernio-profiles]')?.addEventListener('click', e => busy(e.currentTarget, () => loadZernioProfiles(t)));
    box.querySelector('[data-zernio-refresh]')?.addEventListener('click', e => busy(e.currentTarget, () => loadZernioAccounts(t)));
    box.querySelector('[data-zernio-select]')?.addEventListener('click', async e => { const id = $('#zernio-accounts')?.value; if (!id) return toast('Choose a TikTok account.', true); await busy(e.currentTarget, async () => { draw(await api('/api/tiktok/zernio/account', 'PUT', { account_id: id })); toast('TikTok account selected.'); await refresh(true); }); });
    $('#tiktok-app-form')?.addEventListener('submit', async e => { e.preventDefault(); const f = e.currentTarget; await busy(e.submitter, async () => { draw(await api('/api/tiktok/app', 'PUT', { client_key: f.elements.client_key.value, client_secret: f.elements.client_secret.value })); toast('TikTok app saved.'); }); });
    $('#tiktok-prefs-form')?.addEventListener('submit', async e => { e.preventDefault(); const f = e.currentTarget; const values = { ...t.preferences }; Object.keys(values).forEach(k => { const el = f.elements[k]; if (el) values[k] = typeof values[k] === 'boolean' ? el.checked : el.value; }); await busy(e.submitter, async () => { draw(await api('/api/tiktok/preferences', 'PUT', values)); toast('TikTok settings saved.'); await loadState(); }); });
    box.querySelector('[data-tiktok-review]')?.addEventListener('click', () => openTikTokReview());
    box.querySelector('[data-tiktok-disconnect]')?.addEventListener('click', async e => { if (!confirm('Disconnect TikTok? Upcoming mirrored TikTok posts are removed.')) return; await busy(e.currentTarget, async () => { draw(await api('/api/tiktok/disconnect', 'POST')); toast('TikTok disconnected.'); await loadState(); }); });
  };
  try { draw(await api('/api/tiktok')); } catch (e) { box.innerHTML = `<h2>TikTok</h2><p class="editor-error">${esc(e.message)}</p>`; }
}

function publicPagesSettings() {
  return `<section class="settings-section"><h2>Public pages</h2><p>Served without sign-in for platform app reviews: <a href="/about" target="_blank">About</a> · <a href="/legal/terms" target="_blank">Terms</a> · <a href="/legal/privacy" target="_blank">Privacy</a>.</p>
 <div class="form-row">${field('legal_name', 'Name shown on pages', 'text', 'e.g. TRADES', 'maxlength="80"')}${field('legal_email', 'Contact email', 'email', 'Shown for deletion requests.', 'maxlength="120"')}</div>
 <div class="form-row">${field('tiktok_verify_file', 'TikTok verification file', 'text', 'e.g. tiktokAbC123.txt', 'maxlength="100"')}${field('tiktok_verify_text', 'Verification contents', 'text', 'Whole line from TikTok.', 'maxlength="400"')}</div></section>`;
}
function multicamSettings() {
  return `<section class="settings-section"><h2>Multicam editor</h2>${toggle('multicam_enabled', 'Show the Multicam tab', 'Sync camera angles to a DJ mix and create a full edit plus social clips.')}</section>`;
}
function contentMix() {
  const mix = state.settings.content_mix || {};
  return `<section class="settings-section"><h2>Content mix</h2><p>DJ footage is the backbone. Other clip types are sprinkled in between.</p>
 ${['talking', 'bts', 'promo'].map(kind => { const rule = mix[kind] || {}; return `<div class="mix-row"><strong>${KINDS[kind]}</strong><div class="form-row"><label>Post to<select data-mix="${kind}" data-mix-field="lanes">${[['both', 'Grid and Trials'], ['main', 'Grid only'], ['trial', 'Trials only']].map(([v, l]) => `<option value="${v}" ${rule.lanes === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label>At most one every<input type="number" min="0" max="30" data-mix="${kind}" data-mix-field="every" value="${rule.every ?? 3}"><span>posts in each lane</span></label></div></div>`; }).join('')}</section>`;
}
function reelPresentation() {
  return `<section class="settings-section"><h2>Reel covers &amp; export</h2>
 ${settingSelect('cover_mode', 'Cover selection', [['auto', 'Automatic · clear frames'], ['color', 'Automatic · favour colour'], ['instagram', 'Let Instagram choose']], 'Override per clip in Footage.')}
 ${settingSelect('story_share', 'Share to Instagram Stories', [['grid', 'Grid Reels'], ['all', 'Grid and Trial Reels'], ['off', 'Off']], 'Posts the Reel video (first 59s) as a Story after publishing.')}
 ${settingSelect('gpu_mode', 'Video encoding', [['auto', 'Use NVIDIA GPU when available'], ['off', 'CPU only']], state.gpu?.nvenc ? `GPU found: ${esc(state.gpu.name)}.` : 'No NVIDIA GPU detected; using CPU.')}
 ${settingSelect('export_quality', 'Export quality', [['standard', 'Standard'], ['detail', 'Higher detail']], 'Use Rebuild exports in Footage to apply to earlier clips.')}</section>`;
}

let settingsTopic = 'schedule';
function captionProviderFields(s) {
  const p = state.ai_provider;
  return `<h3>Caption provider</h3>
 <label>Connection<select name="caption_provider_mode">
  <option value="deployment" ${p.custom ? '' : 'selected'}>Deployment default (OpenRouter)</option>
  <option value="custom" ${p.custom ? 'selected' : ''}>Custom OpenAI-compatible endpoint (CLIProxyAPI, Ollama, etc.)</option>
 </select></label>
 <div id="caption-provider-default" ${p.custom ? 'hidden' : ''}>
  ${p.custom ? '' : `<p class="help">${esc(p.base_url)}</p>`}
  ${p.openrouter_login ? `<a href="/auth/openrouter/start" class="button small" style="margin-top:6px">Sign in with OpenRouter ${icon('arrow')}</a>` : ''}
 </div>
 <div id="caption-provider-custom" ${p.custom ? '' : 'hidden'}>
  <label>API base URL<input name="caption_provider_base" type="url" maxlength="2048" value="${p.custom ? esc(p.base_url) : ''}" placeholder="http://your-cliproxy:8317/v1">
  <span>Address reachable by the Reelflow container (e.g. CLIProxyAPI at <code>http://host:8317/v1</code>). Include <code>/v1</code>, without <code>/chat/completions</code>.</span></label>
 </div>
 <label>API key<input name="ai_key" type="password" maxlength="1000" autocomplete="new-password" placeholder="${p.configured ? 'Leave blank to keep the saved key' : 'Paste your OpenRouter or CLIProxyAPI key'}">
 <span>Stored encrypted. Enter a key when switching to a new custom endpoint.</span></label>
 <label>Model ID<input name="ai_model" value="${esc(s.ai_model)}" placeholder="Enter or pick a model ID"></label>
 <div class="inline-actions"><button type="button" class="button small" data-action="models">Save endpoint &amp; browse models</button></div>
 <div id="model-picker-wrap"></div>
 ${toggle('ai_vision', 'Use sampled footage frames', 'Sends three sampled frames to your vision model.')}
 <h3>Backup models</h3>
 <p class="help">When a model fails or runs out of quota (for example a 5-hour subscription limit), captions move straight to the next model here. The failed model rests and is tried again after the wait below.</p>
 <label>Backup models on this connection<textarea name="ai_fallback_models" rows="3" maxlength="1600" placeholder="One model ID per line, best first&#10;e.g. gemini-3.1-flash-lite">${esc(s.ai_fallback_models || '')}</textarea></label>
 <label>Backup connection<input name="ai_backup_base" type="url" maxlength="2048" value="${esc(p.backup_base || '')}" placeholder="https://openrouter.ai/api/v1">
 <span>Optional: a second provider for when the main one is down or out of credit. Leave empty to remove it.</span></label>
 <label>Backup connection key<input name="ai_backup_key" type="password" maxlength="1000" autocomplete="new-password" placeholder="${p.backup_base ? 'Leave blank to keep the saved key' : 'API key for the backup connection'}"></label>
 <label>Models on the backup connection<textarea name="ai_backup_models" rows="2" maxlength="1600" placeholder="One model ID per line">${esc(s.ai_backup_models || '')}</textarea></label>
 ${field('ai_retry_hours', 'Retry a failed model after (hours)', 'number', 'Rate limits and timeouts are retried after 10 minutes.', 'min="1" max="24"')}
 <div id="ai-chain" class="ai-chain" aria-live="polite"></div>`;
}

async function loadAiChain() {
  const box = $('#ai-chain');
  if (!box) return;
  try {
    const { models } = await api('/api/ai/chain');
    if (!$('#ai-chain')) return;
    box.innerHTML = models.length ? `<ol>${models.map((m, i) => `<li><strong>${esc(m.model)}</strong> <small>${i === 0 ? 'main' : 'backup'}</small> ${m.resting_until
      ? badge('Resting until ' + new Date(m.resting_until * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 'amber') + `<br><small>${esc(m.reason)}</small>`
      : badge('Ready', 'green')}</li>`).join('')}</ol>` : '';
  } catch { box.innerHTML = ''; }
}

function renderModelPicker(query = '') {
  const wrap = $('#model-picker-wrap');
  if (!wrap || !loadedModels.length) return;
  const visionOnly = $('#settings-form')?.elements.ai_vision?.checked;
  const q = query.trim().toLowerCase();
  const list = loadedModels.filter(m => (!visionOnly || m.vision !== false) && (!q || m.id.toLowerCase().includes(q) || (m.name || '').toLowerCase().includes(q))).slice(0, 60);
  wrap.innerHTML = `<div class="model-picker">
    <input type="search" id="model-search" placeholder="Search ${loadedModels.length} models…" value="${esc(query)}" aria-label="Search models">
    <div class="model-picker-list">${list.length ? list.map(m => `<button type="button" class="model-option" data-pick-model="${esc(m.id)}"><span><strong>${esc(m.name || m.id)}</strong><br><small>${esc(m.id)}</small></span>${m.vision ? badge('Vision', 'green') : ''}</button>`).join('') : '<p class="help">No models match.</p>'}</div>
  </div>`;
  const search = $('#model-search');
  search?.addEventListener('input', () => {
    const pos = search.selectionStart;
    renderModelPicker(search.value);
    const fresh = $('#model-search');
    if (fresh) { fresh.focus(); fresh.setSelectionRange(pos, pos); }
  });
  wrap.querySelectorAll('[data-pick-model]').forEach(btn => btn.addEventListener('click', () => {
    const input = $('#settings-form')?.elements.ai_model;
    if (input) input.value = btn.dataset.pickModel;
    wrap.innerHTML = '';
    toast('Selected model: ' + btn.dataset.pickModel + '. Save settings to apply.');
  }));
}

function settingsView() {
  const s = state.settings;
  const topics = [
    ['schedule', 'Schedule', `<section class="settings-section"><h2>Posting rules</h2>${field('timezone', 'Audience timezone', 'text', 'IANA name, e.g. Australia/Perth or Europe/London.')}${toggle('paused', 'Pause automatic Instagram posting')}${toggle('dry_run', 'Dry run', 'Prepare and review the queue without posting to Instagram.')}${toggle('require_approval', 'Require approval for new posts', 'Off means fully automatic.')}${toggle('trials_enabled', 'Publish Instagram Trial Reels', 'Instagram only. Every clip once; automatic graduation stays off.')}<div class="form-row">${field('main_per_day', 'Main posts per active day', 'number', 'IG Grid + mirrored YT Shorts & TikTok. 0 switches off.', 'min="0" max="10"')}${field('main_every_days', 'Main post every N days', 'number', '1 = every day, 2 = every 2 days, 7 = weekly.', 'min="1" max="14"')}</div><div class="form-row">${field('trials_per_day', 'Instagram Trials per day', 'number', 'Instagram only. 0 switches Trials off.', 'min="0" max="10"')}${field('preview_days', 'Schedule preview (days)', 'number', '', 'min="1" max="90"')}</div><div class="form-row">${field('min_gap_days', 'Same clip, lane gap (days)', 'number', '', 'min="0" max="90"')}${field('song_gap_days', 'Days between clips of the same song', 'number', 'Manual slots and dated clips can override it.', 'min="0" max="30"')}</div><h3>Posting times</h3><div class="form-row">${field('posting_start_hour', 'First posting hour', 'number', '24-hour time.', 'min="0" max="22"')}${field('posting_end_hour', 'Last posting hour', 'number', 'Allow ≥ 90 min between posts per lane.', 'min="1" max="23"')}</div>${toggle('learn_timing', 'Learn posting times from engagement', 'Uses mature same-weekday observations; explores every 5th day.')}<h3>Preferred hour by weekday</h3><div class="week-hours">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, i) => `<label>${d}<input type="number" name="hour_${i}" min="0" max="23" value="${s.schedule_hours[i]}" aria-label="${d} starting hour"></label>`).join('')}</div></section>`],
    ['captions', 'Captions', `<section class="settings-section"><h2>Captions &amp; voice</h2><p>Your account’s previous posts lead. These notes steer tone and factual guardrails.</p>${field('brand_name', 'Account / brand name')}<label>What is this account about?<textarea name="business_context">${esc(s.business_context)}</textarea></label><label>Voice &amp; factual guardrails<textarea name="voice_notes" maxlength="4000">${esc(s.voice_notes)}</textarea></label><label>Custom caption instructions<textarea name="caption_instructions" maxlength="4000" placeholder="e.g. Dry humour, lowercase, one short sentence.">${esc(s.caption_instructions)}</textarea></label>${captionRules(s)}${captionProviderFields(s)}</section>${hashtagLibrary()}`],
    ['instagram', 'Collaborators', `${collaboratorSettings()}`],
    ['footage', 'Footage', `${reelPresentation()}${contentMix()}${multicamSettings()}`],
    ['system', 'Alerts & System', `<section class="settings-section"><h2>Interface style</h2><label>Look &amp; feel<select name="ui_theme"><option value="studio" ${(s.ui_theme || 'studio') === 'studio' ? 'selected' : ''}>Studio (Cutroom dark)</option><option value="classic" ${s.ui_theme === 'classic' ? 'selected' : ''}>Classic (Paper light)</option></select><span>Switches immediately between the Cutroom-inspired dark studio UI and the original warm paper UI.</span></label></section><section class="settings-section"><h2>Keep the footage going</h2>${toggle('conserve', 'Automatically conserve footage', 'Switches to a lighter rhythm when stock is low.')}<div class="form-row">${field('conserve_every_days', 'Post every N days', 'number', '', 'min="2" max="14"')}${field('conserve_main_per_day', 'Grid Reels / active day', 'number', '', 'min="1" max="10"')}</div>${field('conserve_trials_per_day', 'Trial Reels / active day', 'number', '', 'min="1" max="10"')}${field('low_watermark', 'Low-footage threshold (clips)', 'number', '', 'min="0" max="365"')}${field('drought_until', 'No new footage until', 'date', 'Clear when filming again.')}<div class="form-row">${field('ntfy_url', 'ntfy server', 'url')}${field('ntfy_topic', 'ntfy topic', 'text', 'Use a private topic.')}</div><label>ntfy access token<input name="ntfy_token" type="password" autocomplete="new-password" placeholder="${state.ntfy_token_set ? 'Token stored. Leave blank to keep it.' : 'Optional bearer token'}"></label><button type="button" class="button small" data-action="notify">Send test notification</button></section>${publicPagesSettings()}`],
  ];
  return header('Settings', '') + `<form id="settings-form" class="workspace-settings">
  <div class="settings-topics" role="group" aria-label="Settings section">${topics.map(([id, label]) => `<button type="button" class="tab" data-settings-topic="${id}" aria-pressed="${settingsTopic === id}">${label}</button>`).join('')}</div>
  ${topics.map(([id, label, content]) => `<section class="settings-topic" aria-label="${label}" data-topic-panel="${id}" ${settingsTopic === id ? '' : 'hidden'}>${content}</section>`).join('')}
  <div class="save-bar"><button class="primary" type="submit">Save settings</button><span class="help" style="margin:0">Applies to future scheduled posts.</span></div>
 </form>`;
}

function instagramConnection() {
  return `<section class="settings-section"><h2>Instagram account</h2>
  <div class="connection">${icon('instagram')}<div><strong>${state.account ? '@' + esc(state.account.username) : 'Not connected'}</strong><p>${state.meta_configured ? 'Meta app configured.' : 'Add META_APP_ID and META_APP_SECRET in compose.yaml.'}</p></div>
  <div class="inline-actions"><a href="/auth/instagram/start" class="primary small">${state.account ? 'Reconnect Instagram' : 'Connect Instagram'} ${icon('arrow')}</a>${state.account ? '<button type="button" data-action="disconnect" class="text-button">Disconnect</button>' : ''}</div></div>
  <p class="help">Redirect URL: <code>${esc(state.public_url)}/auth/instagram/callback</code></p></section>`;
}

function connectionWorkspace(page) {
  const id = page === 'connect-youtube' ? 'youtube' : page === 'connect-tiktok' ? 'tiktok' : 'instagram';
  const panels = {
    instagram: () => instagramConnection(),
    youtube: () => youtubeSetup(youtubeData) + youtubePreferences(youtubeData) + `<section class="youtube-panel youtube-folder"><h2>Watched set folder</h2><code>${esc(youtubeData.folder)}</code><p class="help">Drop finished 20–30 min sets here.</p><div class="inline-actions" style="margin-top:10px"><button class="button small" type="button" data-yt-control="scan">Scan sets</button>${youtubeData.connected ? `<button type="button" class="button small" data-yt-control="pause">${youtubeData.preferences.paused ? 'Resume' : 'Pause'} automatic uploads</button>` : ''}</div></section>`,
    tiktok: () => '<section id="tiktok-settings" class="settings-section"><p class="loading">Loading TikTok settings…</p></section>',
  };
  return header('Connections', '') + `<div class="connections-list" role="group" aria-label="Channel settings">
 ${Object.entries(channelNames).map(([key, label]) => {
    const item = channelStatus(key);
    return `<a href="${channelLinks[key]}" ${id === key ? 'aria-current="true"' : ''}><strong>${label}</strong><span>${esc(item.name || channelStates[item.state])}</span>${badge(channelStates[item.state], item.state === 'connected' ? 'green' : item.state === 'reconnect' ? 'rust' : item.state === 'paused' ? 'amber' : '')}</a>`;
  }).join('')}
 </div><div class="connection-content" aria-label="${channelNames[id]} settings">${panels[id]()}</div>`;
}

function openSettingsTopic(id) {
  settingsTopic = id;
  document.querySelectorAll('[data-settings-topic]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.settingsTopic === id)));
  document.querySelectorAll('[data-topic-panel]').forEach(section => { section.hidden = section.dataset.topicPanel !== id; });
}

function bindTray() {
  const tray = $('.schedule-tray'); if (!tray) return;
  loadTray();
  let timer;
  tray.addEventListener('input', e => { if (e.target.id !== 'tray-search') return; trayQuery = e.target.value; clearTimeout(timer); timer = setTimeout(loadTray, 250); });
  tray.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.trayTab) { trayTab = b.dataset.trayTab; tray.outerHTML = scheduleTray(); icons(); bindTray(); return; }
    if (b.dataset.releaseKind) { await busy(b, async () => { await api('/api/schedule/release', 'POST', { kind: b.dataset.releaseKind, id: b.dataset.releaseId }); toast('Handed back to automatic schedule.'); await refresh(true); }); }
  });
}

function bindForms() {
  bindCaptionTools();
  bindTikTok();
  bindCollaborators();
  bindTray();
  bindMulticam();
  bindTagLibrary();
  $('#instagram-lane')?.addEventListener('change', e => { filter = e.currentTarget.value; offset = 0; render(); });
  $('#schedule-filter')?.addEventListener('change', e => { scheduleFilter = e.currentTarget.value; rerenderSchedule(); });
  $('#library-tools')?.addEventListener('toggle', e => { libraryToolsOpen = e.currentTarget.open; });
  $('#settings-form')?.addEventListener('invalid', e => {
    const panel = e.target.closest('[data-topic-panel]');
    if (panel?.hidden) openSettingsTopic(panel.dataset.topicPanel);
  }, true);
  $('.sets-panel')?.addEventListener('toggle', e => { setsOpen = e.currentTarget.open; });
  document.querySelectorAll('[data-set-kind]').forEach(select => select.addEventListener('change', async () => { select.disabled = true; try { await api('/api/batches/' + encodeURIComponent(select.dataset.setKind), 'PATCH', { kind: select.value }); toast(`Set marked as ${KINDS[select.value]}.`); await refresh(true); } catch (e) { toast(e.message, true); select.disabled = false; } }));
  document.querySelectorAll('[data-set-amount]').forEach(input => input.addEventListener('change', async () => {
    const raw = input.value.trim();
    const value = raw === '' ? null : Number(raw);
    if (value !== null && (!Number.isInteger(value) || value < 0 || value > Number(input.max))) { toast(`Enter a whole number from 0 to ${input.max}, or leave it blank for no limit.`, true); return; }
    input.disabled = true;
    try {
      await api('/api/batches/' + encodeURIComponent(input.dataset.setAmount), 'PATCH', { [`${input.dataset.lane}_per_week`]: value });
      const word = input.dataset.lane === 'main' ? 'grid' : 'Trial';
      toast(value === null ? `No weekly limit on ${word} posts from this set.` : value === 0 ? `This set is held back from ${word} posts for now.` : `${value} ${word} post${value === 1 ? '' : 's'} a week from this set. Schedule updated.`);
      await refresh(true);
    } catch (e) { toast(e.message, true); input.disabled = false; }
  }));
  document.querySelectorAll('[data-set-mode]').forEach(select => select.addEventListener('change', async () => { select.disabled = true; try { await api('/api/batches/' + encodeURIComponent(select.dataset.setMode), 'PATCH', { mode: select.value }); toast(select.value === 'next' ? 'Posting next, in order.' : 'Mixed into the queue.'); await refresh(true); } catch (e) { toast(e.message, true); select.disabled = false; } }));
  const scheduleForm = $('#schedule-form');
  if (scheduleForm) {
    const readScheduleForm = form => {
      const [main_per_day, main_every_days] = String(form.elements.namedItem('main_pace').value || '1:1').split(':').map(Number);
      return {
        preview_days: Number(form.elements.namedItem('preview_days').value),
        trials_per_day: Number(form.elements.namedItem('trials_per_day').value),
        main_per_day,
        main_every_days,
      };
    };
    const saveDraft = () => { scheduleDraft = readScheduleForm(scheduleForm); };
    scheduleForm.addEventListener('input', saveDraft);
    scheduleForm.addEventListener('change', saveDraft);
    scheduleForm.addEventListener('submit', async e => {
      e.preventDefault(); const form = e.currentTarget;
      await busy(e.submitter, async () => {
        const values = readScheduleForm(form);
        await api('/api/settings', 'PATCH', { values });
        scheduleDraft = null; toast('Schedule rebuilt.'); await refresh(true);
      });
    });
  }
  const form = $('#settings-form');
  loadAiChain();
  form?.elements.ui_theme?.addEventListener('change', e => setUiTheme(e.currentTarget.value));
  const mode = form?.elements.caption_provider_mode;
  mode?.addEventListener('change', () => {
    const custom = mode.value === 'custom';
    $('#caption-provider-default').hidden = custom;
    $('#caption-provider-custom').hidden = !custom;
    loadedModels = [];
    const wrap = $('#model-picker-wrap'); if (wrap) wrap.innerHTML = '';
  });
  if (form) {
    form.addEventListener('submit', async e => {
      e.preventDefault();
      await busy(e.submitter, async () => {
        const fd = new FormData(form);
        const values = {};
        Object.keys(state.settings).forEach(k => {
          if (['schedule_hours', 'content_mix', 'hashtag_groups', 'collab_accounts'].includes(k)) return;
          const el = form.elements.namedItem(k); if (!el) return;
          const type = typeof state.settings[k];
          values[k] = type === 'boolean' ? el.checked : type === 'number' ? Number(el.value) : el.value;
        });
        values.schedule_hours = Array.from({ length: 7 }, (_, i) => Number(fd.get('hour_' + i)));
        if (tagGroups) values.hashtag_groups = tagGroups;
        if (collabDraft) values.collab_accounts = collabDraft;
        values.content_mix = Object.fromEntries(['talking', 'bts', 'promo'].map(kind => [kind, { lanes: form.querySelector(`[data-mix="${kind}"][data-mix-field="lanes"]`).value, every: Number(form.querySelector(`[data-mix="${kind}"][data-mix-field="every"]`).value) }]));
        const custom = fd.get('caption_provider_mode') === 'custom';
        const base_url = fd.get('caption_provider_base')?.trim() || '';
        const ai_key = fd.get('ai_key') || '', ntfy_token = fd.get('ntfy_token') || '';
        if (mode && (custom !== state.ai_provider.custom || (custom && (base_url !== state.ai_provider.base_url || ai_key)))) {
          await api('/api/ai/provider', 'PUT', { custom, base_url, key: custom ? ai_key : '' });
        }
        const backupBase = (fd.get('ai_backup_base') || '').trim().replace(/\/+$/, ''), backupKey = fd.get('ai_backup_key') || '';
        if (form.elements.ai_backup_base && (backupBase !== (state.ai_provider.backup_base || '') || backupKey)) {
          await api('/api/ai/backup-provider', 'PUT', { base_url: backupBase, key: backupKey });
        }
        const defaultKey = custom ? '' : ai_key;
        if (defaultKey || ntfy_token) await api('/api/keys', 'POST', { ai_key: defaultKey, ntfy_token });
        await api('/api/settings', 'PATCH', { values });
        tagsDirty = false; collabDraft = null; scheduleDraft = null;
        toast('Settings saved. Future queue updated.');
        await refresh(true);
      });
    });
  }
  const zone = $('#drop-zone');
  if (zone) {
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('dragging'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('dragging'));
    zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('dragging'); uploadDialog(e.dataTransfer.files); });
  }
}

async function busy(button, fn) {
  if (button) button.disabled = true;
  try { await fn(); } catch (e) { toast(e.message, true); } finally { if (button) button.disabled = false; }
}

/* ============================================================
   UPLOAD, JOB DRAWER & CLIP DRAWER
   ============================================================ */
function uploadDialog(files) {
  const list = [...files]; if (!list.length) return;
  $('#editor-title').textContent = 'Add footage';
  const totalBytes = list.reduce((n, f) => n + f.size, 0);
  const sizeText = totalBytes >= 1e9 ? (totalBytes / 1e9).toFixed(2) + ' GB' : Math.max(1, Math.round(totalBytes / 1e6)) + ' MB';
  $('#editor-body').innerHTML = `<form id="upload-form"><p class="editor-name">${list.length} video${list.length === 1 ? '' : 's'} · ${sizeText}</p>
 <label class="field">Set name<input name="batch_name" maxlength="80" placeholder="e.g. Mojo's · 14 Nov"><span>Optional. Helps identify this set in the library.</span></label>
 <label class="field">What’s in it?<select name="kind">${kindOptions('performance')}</select><span>Talking, BTS, and promo clips follow Settings → Content mix.</span></label>
 <fieldset class="field choice"><legend>How should this set post?</legend>
 <label><input type="radio" name="mode" value="mix" checked><span><strong>Mix it in (recommended)</strong>Spread these clips alongside earlier sets.</span></label>
 <label><input type="radio" name="mode" value="next"><span><strong>Keep together, post next</strong>Post this set first, in filename order.</span></label></fieldset>
 <div class="drawer-actions"><button class="primary" type="submit">${icon('upload')}Upload ${list.length === 1 ? 'video' : list.length + ' videos'}</button></div></form>`;
  $('#upload-form').addEventListener('submit', e => {
    e.preventDefault(); const form = e.currentTarget;
    $('#editor').close();
    uploadFiles(list, 'instagram', { name: form.elements.batch_name.value.trim(), mode: form.elements.mode.value, kind: form.elements.kind.value });
  });
  $('#editor').showModal();
}

async function uploadFiles(files, destination = 'instagram', set = null) {
  const batch = destination === 'instagram' ? Array.from(crypto.getRandomValues(new Uint8Array(10)), b => b.toString(16).padStart(2, '0')).join('') : '';
  const query = destination === 'youtube' ? '?destination=youtube' : `?batch=${batch}&mode=${set?.mode || 'mix'}&kind=${set?.kind || 'performance'}&batch_name=${encodeURIComponent(set?.name || '')}`;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    toast(`Uploading ${i + 1}/${files.length}: ${f.name}`);
    const fd = new FormData(); fd.append('file', f);
    try {
      await uploadWithProgress('/api/upload' + query, fd, pct => {
        const prog = $('#upload-progress');
        if (prog) prog.textContent = `Uploading ${i + 1}/${files.length}: ${f.name} (${pct}%)`;
      });
    } catch (e) { toast(e.message, true); return; }
  }
  toast(destination === 'youtube' ? 'Set uploaded. Preparing now.' : 'Uploaded! Preparing clips now.');
  location.hash = destination === 'youtube' ? 'youtube' : 'library';
  await refresh();
}

function chooseUpload(destination = 'instagram') {
  const input = document.createElement('input');
  input.type = 'file'; input.accept = '.mp4,.mov,.m4v,.mkv,.webm'; input.multiple = true;
  input.addEventListener('change', () => destination === 'instagram' ? uploadDialog(input.files) : uploadFiles(input.files, destination));
  input.click();
}

function postNowControl(job) {
  if (postingNow(job)) return '<p class="notice post-now-tools">Post now requested. Check Activity for the result.</p>';
  if (!['queued', 'retry'].includes(job.status)) return '';
  const disabled = job.lane === 'trial' && state.settings.dry_run;
  const help = disabled ? '<p class="help">Turn off Dry run to send a Trial Reel.</p>' : '';
  return `<div class="post-now-tools"><button class="primary" type="button" data-post-now="${job.id}" ${disabled ? 'disabled' : ''}>Post now…</button>${help}</div>`;
}

function publishedTools(job) {
  if (job.status !== 'published') return '';
  const url = job.permalink || (state.account?.username ? `https://www.instagram.com/${encodeURIComponent(state.account.username)}/reels/` : 'https://www.instagram.com/');
  return `<div class="post-now-tools">
  <a class="button" href="${safeLink(url)}" target="_blank" rel="noopener noreferrer">Open on Instagram ${icon('external')}</a>
  <details class="batch-guidance" style="margin-top:12px">
   <summary>Remove &amp; repost</summary>
   <p class="help">Delete or archive the Reel on Instagram first, then confirm below to requeue it for review.</p>
   <button class="button small" type="button" data-job-action="confirm_removed" data-id="${job.id}" style="margin-top:8px">I removed it — requeue</button>
  </details>
 </div>`;
}

async function openJob(id) {
  let job = records.find(r => r.id === Number(id));
  if (!job) {
    try { job = await api('/api/jobs/' + Number(id)); } catch (e) { toast(e.message, true); return; }
  }
  if (!job) return;
  $('#editor-title').textContent = job.status === 'published' ? 'Published Reel' : 'Review Reel';
  const editable = ['queued', 'retry', 'failed'].includes(job.status);
  const local = job.scheduled_at ? new Date(job.scheduled_at * 1000) : null;
  const localValue = local ? new Date(local.getTime() - local.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  $('#editor-body').innerHTML = `<video class="editor-video" src="/api/preview/${job.clip_id}?video=true" poster="/api/preview/${job.clip_id}" controls playsinline preload="metadata"></video>
  <p class="editor-name">${esc(agendaTitle(job.name))} ${laneTag(job.lane)} <span>#${job.id}</span></p>
  ${editable ? inlinePlatformsShell(job.clip_id) : ''}
  <form id="job-form">
    <label class="field">Caption<textarea name="caption" maxlength="2200" ${editable ? '' : 'readonly'}>${esc(job.caption)}</textarea></label>
    ${editable ? `<label class="field">Posting time (${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)})<input type="datetime-local" name="scheduled_at" value="${localValue}"><span>Changing this pins the time. Queue uses ${esc(state.settings.timezone)}.</span></label>
    <label class="toggle field"><span>Approved for automatic posting</span><input type="checkbox" name="approved" ${job.approved ? 'checked' : ''}></label>
    <label class="toggle field"><span>Keep this posting time pinned</span><input type="checkbox" name="pinned" ${job.pinned ? 'checked' : ''}></label>
    <div class="drawer-actions"><button class="primary" type="submit">Save changes</button><button class="button danger" type="button" data-job-action="reject" data-id="${job.id}">Reject</button></div>` : ''}
    ${job.error ? `<p class="editor-error">${esc(job.error)}</p>` : ''}
    ${job.reason ? `<p class="editor-help">${esc(job.reason)}</p>` : ''}
  </form>
  ${editable ? quickMoveBox('job', job.id, job.lane, job.scheduled_at) : ''}
  ${postNowControl(job)}
  ${job.status === 'failed' ? `<div class="drawer-actions"><button class="button" type="button" data-job-action="retry" data-id="${job.id}">Retry after fixing</button></div>` : ''}
  ${job.status === 'rejected' ? `<div class="drawer-actions"><button class="button" type="button" data-job-action="restore" data-id="${job.id}">Restore to queue</button></div>` : ''}
  ${job.status === 'uncertain' ? `<div class="notice"><p>Check Instagram before choosing to resolve the duplicate-prevention hold.</p></div><label class="field">Instagram media ID (optional)<input id="resolved-media-id" inputmode="numeric"></label><div class="inline-actions"><button class="button" type="button" data-job-action="confirm_posted" data-id="${job.id}">Confirmed it posted</button><button class="button danger" type="button" data-job-action="confirm_not_posted" data-id="${job.id}">Did not post</button></div>` : ''}
  ${publishedTools(job)}
  ${job.status === 'published' || job.collaborators ? `<section class="clip-history" id="job-extras">${job.collaborators ? `<h3>Collaborators</h3><p class="help">Invited: ${esc(job.collaborators.split(',').map(u => '@' + u).join(', '))}</p>` : ''}</section>` : ''}`;
  icons();
  bindQuickMove();
  if (editable && job.clip_id) bindInlinePlatforms(job.clip_id, () => openJob(job.id));
  if (job.status === 'published') {
    api(`/api/jobs/${job.id}/collaborators`).then(({ collaborators, story }) => {
      const box = $('#job-extras'); if (!box) return;
      const people = collaborators.length ? `<h3>Collaborators</h3><ul>${collaborators.map(c => `<li><strong>@${esc(c.username)}</strong> <span>${c.status === 'accepted' ? `Accepted ${day(c.accepted_at)} ${clock(c.accepted_at)}` : c.status === 'pending' ? `Accepts ${day(c.due_at)} ${clock(c.due_at)}` : c.status === 'manual' ? esc(c.error || 'Accept in Instagram app') : esc('Not accepted: ' + c.error)}</span></li>`).join('')}</ul>` : box.innerHTML;
      const storyLine = story ? `<h3>Story</h3><p class="help">${story.status === 'published' ? 'Shared to Stories.' : story.status === 'failed' ? esc('Not shared: ' + story.error) : 'Sharing to Stories…'}</p>` : '';
      box.innerHTML = people + storyLine;
    }).catch(() => {});
  }
  $('#job-form')?.addEventListener('submit', async e => {
    e.preventDefault(); const form = e.currentTarget;
    await busy(e.submitter, async () => {
      const fd = new FormData(form);
      const data = { caption: fd.get('caption'), approved: form.elements.approved.checked, pinned: form.elements.pinned.checked };
      if (fd.get('scheduled_at') !== localValue && fd.get('scheduled_at')) data.scheduled_at = new Date(fd.get('scheduled_at')).getTime() / 1000;
      await api('/api/jobs/' + job.id, 'PATCH', data);
      $('#editor').close(); toast('Post updated.'); await refresh(true);
    });
  });
  $('#editor').showModal();
}

function clipExport(clip) {
  if (!canRewrite(clip)) return `<div class="empty-state">${icon('film')}${clip.rebuilding ? '<p>Rebuilding from the original footage.</p>' : ''}</div>`;
  const url = '/api/preview/' + encodeURIComponent(clip.id);
  return `<video class="editor-video clip-export" src="${url}?video=true" poster="${url}" controls playsinline preload="metadata"></video>
 <div class="clip-export-tools"><a class="button small" href="${url}?video=true" download="${esc(clip.name.replace(/\.[^.]+$/, '') + '.mp4')}">Download MP4</a><p class="help" id="clip-export-size">Exported video</p></div>`;
}

function coverControls(clip) {
  const mode = state.settings.cover_mode;
  const automatic = mode === 'color' ? clip.cover_color_ms : mode === 'auto' ? clip.cover_auto_ms : null;
  const offsetVal = clip.cover_manual_ms ?? automatic;
  const label = clip.cover_manual_ms != null ? 'Selected frame' : offsetVal != null ? 'Automatic cover' : mode === 'instagram' ? 'Instagram chooses cover' : 'Automatic cover pending';
  return `<section class="clip-cover" aria-labelledby="clip-cover-heading">
 <h3 id="clip-cover-heading">Reel cover</h3>
 ${offsetVal != null ? `<img id="clip-cover-preview" src="/api/clips/${clip.id}/cover?v=${offsetVal}" alt="Saved Reel cover frame">` : ''}
 <p id="clip-cover-label" class="help" role="status">${label}${offsetVal != null ? ` · ${(offsetVal / 1000).toFixed(2)}s` : ''}</p>
 <div class="inline-actions" style="margin-top:8px"><button type="button" class="button small" id="clip-cover-pick" disabled>Use current frame</button>
 <button type="button" class="button small" id="clip-cover-reset" ${clip.cover_manual_ms == null ? 'disabled' : ''}>Reset cover</button></div>
 </section>`;
}

const fmtTime = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}.${Math.floor((t % 1) * 10)}`;

/* ============================================================
   MULTICAM STUDIO
   One shared "edit" collects files from any number of phones and computers signed in with the same
   ReelFlow login. Files upload the moment they are chosen, resume after drops, and everyone sees
   everyone else's progress.
   ============================================================ */
const AUDIO_EXT = /\.(wav|aiff?|flac|mp3|m4a)$/i, VIDEO_EXT = /\.(mp4|mov)$/i;
const fmtSize = b => b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1e6)) + ' MB';
const mcActive = j => ['queued', 'running', 'cancelling'].includes(j.status);
const mcStore = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};
const mcTouch = () => { try { return matchMedia('(pointer:coarse)').matches; } catch { return false; } };
const mcClient = (() => {
  let id = mcStore.get('rf-client');
  if (!id || !/^[A-Za-z0-9-]{8,48}$/.test(id)) {
    id = ((typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36) + '00000000').slice(0, 36);
    mcStore.set('rf-client', id);
  }
  return id;
})();
function mcDeviceGuess() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android phone' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : /Linux/.test(ua) ? 'Linux PC' : 'This device';
}
let mcDevice = mcStore.get('rf-device') || mcDeviceGuess();
let mcData = null, mcRoom = null, mcRoomId = null, mcPoll = null, mcTick = 0, mcAuto = false, mcWake = null, mcSig = '', mcRaf = 0;
let mcSrc = { mix: null, cams: [] };
const mcUp = new Map();   // fid -> local upload this browser is running
const mcConcurrency = () => mcTouch() ? 1 : 2;
const mcChunkSize = () => Math.min((mcData && mcData.chunk) || 64 * 1024 * 1024, (mcTouch() ? 8 : 16) * 1024 * 1024);
const mcRate = b => b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB/s' : Math.max(1, Math.round(b / 1e3)) + ' KB/s';
const mcEta = s => !isFinite(s) ? '' : s < 90 ? 'under a minute left' : s < 5400 ? `about ${Math.ceil(s / 60)} min left` : `about ${(s / 3600).toFixed(1)} h left`;
const mcFiles = () => mcRoom?.files || [];
const mcLocal = f => mcUp.get(f.fid);
const mcGot = f => { const e = mcLocal(f); return e ? (e.live ?? e.sent) : f.received; };
const mcTotal = f => mcLocal(f)?.size ?? f.expected ?? f.size;

const mcLen = s => !s ? '' : s >= 3600 ? `${Math.floor(s / 3600)}h ${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}m` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const mcKey = f => f.fid || f.name;
const mcById = () => new Map(mcFiles().map(f => [mcKey(f), f]));
// Problems the server reports that are not "still uploading": damaged files, clips with no sound, too many cameras.
const mcBlockers = () => (mcRoom?.problems || []).filter(p => !/still uploading|^Add the audio|^Add at least one camera/.test(p));

function mcStatus() {
  const files = mcFiles(), pending = files.filter(f => !f.complete);
  const hasMix = !!(mcSrc.mix || (mcRoom?.audio || []).some(a => !a.skip));
  const hasCam = !!(mcSrc.cams.length || files.some(f => f.kind === 'video'));
  const failed = [...mcUp.values()].filter(e => e.state === 'error').length;
  const blockers = mcBlockers();
  const state = !hasMix || !hasCam ? 'missing' : pending.length ? 'waiting' : blockers.length ? 'blocked' : 'ready';
  return {
    state, pending, hasMix, hasCam, failed, blockers,
    cameras: (mcRoom?.cameras || []).length + mcSrc.cams.length,
    clips: files.filter(f => f.kind === 'video').length + mcSrc.cams.length,
    parts: (mcRoom?.audio || []).filter(a => !a.skip).length,
  };
}

function mcOverall() {
  const pending = mcStatus().pending; if (!pending.length) return null;
  const got = pending.reduce((n, f) => n + mcGot(f), 0), total = pending.reduce((n, f) => n + mcTotal(f), 0) || 1;
  const speed = [...mcUp.values()].reduce((n, e) => n + (e.state === 'uploading' ? e.speed || 0 : 0), 0);
  return { got, total, pct: Math.min(100, Math.floor(100 * got / total)), speed, eta: speed > 50e3 ? (total - got) / speed : NaN };
}

// Upload / readiness line for one file, shared by audio parts and camera clips.
function mcFileStatus(f) {
  const e = mcLocal(f), mine = f.client === mcClient;
  const pct = Math.min(100, Math.floor(100 * mcGot(f) / (mcTotal(f) || 1)));
  const probe = f.probe || {};
  if (f.complete) {
    if (probe.error) return `<span class="mc-state bad">This file ${esc(probe.error)} Remove it.</span>`;
    if (f.kind === 'video' && f.probe && !probe.sound) return '<span class="mc-state bad">No sound, so it can’t be lined up with the mix. Remove it.</span>';
    const turned = f.kind === 'video' && f.turn ? `<span class="mc-state warn">${f.turn_manual ? `Turned ${f.turn}° by hand` : `Filmed on its side: turned ${f.turn}° automatically`}</span>` : '';
    return `<span class="mc-state ok">Ready</span>${turned}${f.probe ? '' : '<span class="mc-state">Checking the file…</span>'}`;
  }
  if (e && e.state === 'error') return `<span class="mc-state bad">${esc(e.error)}</span><button type="button" class="button small" data-mc-retry="${f.fid}">Try again</button>`;
  if (e && e.state === 'retrying') return `<progress max="1" value="${pct / 100}" data-mc-bar="${f.fid}"></progress><span class="mc-state warn" data-mc-info="${f.fid}">${esc(e.note || 'Connection trouble, retrying…')}</span>`;
  if (e && e.state === 'queued') return `<span class="mc-state">Waiting for its turn · ${pct}% already sent</span>`;
  if (e || f.active) return `<progress max="1" value="${pct / 100}" data-mc-bar="${f.fid}"></progress><span class="mc-state" data-mc-info="${f.fid}">${pct}%${e ? '' : ` · ${esc(f.device || 'Another device')} is sending this`}</span>`;
  return mine
    ? `<span class="mc-state warn">Paused at ${pct}%. Choose the same file again to carry on from here.</span><button type="button" class="button small" data-mc-pick>Choose file</button>`
    : `<span class="mc-state warn">Paused at ${pct}%. ${esc(f.device || 'The other device')} needs to open ReelFlow again to finish it.</span>`;
}

function mcFileSub(f) {
  const mine = f.client === mcClient;
  return [f.original, fmtSize(mcTotal(f)), mcLen(f.probe?.duration), mine ? 'from this device' : f.device ? 'from ' + f.device : ''].filter(Boolean).join(' · ');
}

function mcAudioRow(a, index, list) {
  const f = mcById().get(a.fid); if (!f) return '';
  const used = list.filter(x => !x.skip).length;
  const title = a.skip ? 'Not used' : used > 1 ? `Part ${a.part} of ${used}` : 'Mix (audio)';
  return `<li class="mc-file-row ${f.complete ? 'done' : ''} ${a.skip ? 'skipped' : ''}" data-mc-row="${esc(a.fid)}">
 <div class="mc-file-top"><span class="mc-kind" aria-hidden="true">${icon('activity')}</span>
 <div class="mc-file-main"><strong class="mc-audio-title">${title}</strong><span class="mc-file-sub">${esc(mcFileSub(f))}</span></div>
 <div class="mc-file-actions">${list.length > 1 ? `<button type="button" class="icon-button mc-move" data-mc-up="${esc(a.fid)}" aria-label="Play earlier" ${index ? '' : 'disabled'}>↑</button><button type="button" class="icon-button mc-move" data-mc-down="${esc(a.fid)}" aria-label="Play later" ${index < list.length - 1 ? '' : 'disabled'}>↓</button><button type="button" class="mc-chip" data-mc-${a.skip ? 'use' : 'skip'}="${esc(a.fid)}">${a.skip ? 'Use' : 'Don’t use'}</button>` : ''}<button type="button" class="icon-button" data-mc-remove="${esc(a.fid)}" aria-label="Remove ${esc(f.original)}">${icon('x')}</button></div></div>
 <div class="mc-file-status">${mcFileStatus(f)}</div></li>`;
}

function mcGroupSelect(f) {
  const cams = mcRoom.cameras || [];
  const opts = cams.map(c => `<option value="${c.key}" ${c.key === f.group ? 'selected' : ''}>${esc(c.label)}</option>`).join('');
  return `<select class="mc-group" data-mc-group="${esc(mcKey(f))}" aria-label="Camera for ${esc(f.original)}" ${f.fid ? '' : 'disabled'}>${f.group ? '' : '<option value="" selected>Choose a camera</option>'}${opts}${cams.length < 8 ? '<option value="new">New camera</option>' : ''}</select>`;
}

function mcClipRow(f) {
  return `<li class="mc-file-row ${f.complete ? 'done' : ''}" data-mc-row="${esc(mcKey(f))}">
 <div class="mc-file-top"><span class="mc-kind" aria-hidden="true">${icon('camera')}</span>
 <div class="mc-file-main"><strong class="mc-clip-name">${esc(f.original)}</strong><span class="mc-file-sub">${esc(mcFileSub(f).split(' · ').slice(1).join(' · '))}</span></div>
 <div class="mc-file-actions">${mcGroupSelect(f)}${f.fid ? `<button type="button" class="icon-button" data-mc-turn="${esc(f.fid)}" data-turn="${((Number(f.turn) || 0) + 90) % 360}" aria-label="Turn ${esc(f.original)} a quarter turn right" title="Picture on its side? Turn it">${icon('rotate-cw')}</button>` : ''}<button type="button" class="icon-button" data-mc-remove="${esc(mcKey(f))}" aria-label="Remove ${esc(f.original)}">${icon('x')}</button></div></div>
 <div class="mc-file-status">${mcFileStatus(f)}</div></li>`;
}

function mcCameraCard(cam) {
  const byId = mcById(), clips = cam.files.map(id => byId.get(id)).filter(Boolean), isMain = cam.key === mcRoom.main;
  const facts = [`${clips.length} clip${clips.length === 1 ? '' : 's'}`, mcLen(cam.duration), cam.devices.join(', ')].filter(Boolean).join(' · ');
  return `<section class="mc-camera ${isMain ? 'main' : ''}" data-mc-camera="${cam.key}"><header class="mc-camera-head"><span class="mc-camera-key">${cam.key}</span>
 <input class="mc-label" data-mc-camlabel="${cam.key}" maxlength="40" value="${esc(cam.label)}" aria-label="Name for camera ${cam.key}">
 <button type="button" class="mc-chip ${isMain ? 'on' : ''}" data-mc-main="${cam.key}" aria-pressed="${isMain}">${isMain ? '★ Main camera' : 'Make main'}</button></header>
 <p class="mc-camera-facts">${esc(facts)}</p><ul class="mc-files">${clips.map(mcClipRow).join('')}</ul></section>`;
}

function mcSrcRow(kind, path, label) {
  return `<li class="mc-file-row done"><div class="mc-file-top"><span class="mc-kind" aria-hidden="true">${icon(kind === 'audio' ? 'activity' : 'camera')}</span><div class="mc-file-main"><strong class="mc-audio-title">${kind === 'audio' ? 'Mix (audio)' : esc(label)}</strong><span class="mc-file-sub">${esc(path)} · on the server</span></div><div class="mc-file-actions"><button type="button" class="icon-button" data-mc-unsource="${esc(path)}" aria-label="Remove ${esc(path)}">${icon('x')}</button></div></div></li>`;
}

/* A reopened edit whose files were cleared: list what was there, so the same files go back in their places. */
function mcEarlier() {
  const left = mcRoom.earlier || []; if (!left.length) return '';
  const audio = left.filter(x => x.kind === 'audio'), groups = {};
  left.filter(x => x.kind === 'video').forEach(x => { (groups[x.camera] = groups[x.camera] || { label: x.label, names: [] }).names.push(x.name); });
  return `<div class="mc-earlier"><h3>${icon('refresh')}Files from last time</h3>
   <p class="mc-hint">These were cleared from the server after the last render. Add the same files again (from your phone, the camera's card or your computer) and each one goes straight back to its camera, with its name, hand line-up and turn. Leave one out to make the edit without it, or add new files as well.</p>
   <ul class="mc-earlier-list">${audio.length ? `<li><span class="mc-camera-key">${icon('activity')}</span><div><strong>Mix</strong><small>${audio.map(a => esc(a.name)).join(' · ')}</small></div></li>` : ''}
   ${Object.entries(groups).map(([key, g]) => `<li><span class="mc-camera-key">${esc(key)}</span><div><strong>${esc(g.label)}</strong><small>${g.names.map(esc).join(' · ')}</small></div></li>`).join('')}</ul>
   <button type="button" class="button small" data-mc-pick>${icon('plus')}Add these files</button></div>`;
}

function mcFileList() {
  const files = mcFiles(), audio = mcRoom.audio || [], cams = mcRoom.cameras || [];
  const loose = files.filter(f => f.kind === 'video' && !f.group);
  if (!files.length && !mcSrc.mix && !mcSrc.cams.length) return mcEarlier() || '<p class="mc-empty">Nothing here yet. Add the audio of the set and the videos from each camera.</p>';
  const used = audio.filter(a => !a.skip).length;
  const warnings = (mcRoom.warnings || []).map(w => `<p class="mc-warning">${esc(w)}</p>`).join('');
  return `${warnings}${mcEarlier()}
 ${audio.length || mcSrc.mix ? `<div class="mc-group-block"><h3>Mix${used > 1 ? ` · ${used} parts${mcRoom.length ? ' · ' + mcLen(mcRoom.length) : ''}` : ''}</h3>${used > 1 ? '<p class="mc-hint">Played in this order. If the recorder was stopped between parts, ReelFlow measures the break from a camera that kept rolling, keeps everything in sync, and cuts the break out.</p>' : ''}
 <ul class="mc-files">${audio.map(mcAudioRow).join('')}${mcSrc.mix ? mcSrcRow('audio', mcSrc.mix) : ''}</ul></div>` : ''}
 ${cams.length || loose.length || mcSrc.cams.length ? `<div class="mc-group-block"><h3>Cameras · ${cams.length}${files.filter(f => f.kind === 'video').length > cams.length ? ` · ${files.filter(f => f.kind === 'video').length} clips` : ''}</h3><p class="mc-hint">Clips from the same camera are grouped automatically, so a camera that was stopped and moved stays one camera. Clips filmed at the same moment are kept apart. Use the menu on a clip to move it.</p>
 ${cams.map(mcCameraCard).join('')}
 ${loose.length ? `<section class="mc-camera loose"><header class="mc-camera-head"><strong>Needs a camera</strong></header><ul class="mc-files">${loose.map(mcClipRow).join('')}</ul></section>` : ''}
 ${mcSrc.cams.length ? `<ul class="mc-files">${mcSrc.cams.map(c => mcSrcRow('video', c.path, c.label)).join('')}</ul>` : ''}</div>` : ''}`;
}

function mcChecklist() {
  const s = mcStatus(), o = mcOverall();
  const chip = (ok, text) => `<span class="mc-check ${ok ? 'ok' : ''}">${ok ? icon('check') : '<i></i>'}${esc(text)}</span>`;
  return `<div class="mc-checklist">${chip(s.hasMix, s.hasMix ? (s.parts > 1 ? `Mix in ${s.parts} parts` : 'Mix added') : 'Mix needed')}${chip(s.cameras > 0, s.cameras ? `${s.cameras} camera${s.cameras === 1 ? '' : 's'}${s.clips > s.cameras ? ` · ${s.clips} clips` : ''}` : 'Camera needed')}${s.pending.length ? `<span class="mc-check busy"><i></i><span id="mc-overall">${s.pending.length} uploading · ${o.pct}%${o.speed ? ' · ' + mcRate(o.speed) : ''}${o.eta ? ' · ' + mcEta(o.eta) : ''}</span></span>` : ''}${s.blockers.length ? `<span class="mc-check bad"><i></i>${s.blockers.length} to fix</span>` : ''}</div>`;
}

function mcRoomBody() {
  const keep = mcUp.size ? `<p class="mc-note">${'wakeLock' in navigator ? 'Keep ReelFlow open while files upload. Your screen will stay awake.' : 'Keep ReelFlow open and your screen on while files upload.'}</p>` : '';
  return `<div class="mc-room-head"><label class="field mc-room-name"><span>Edit name</span><input name="name" maxlength="80" value="${esc(mcRoom.name)}" placeholder="e.g. Mojo’s · 14 Nov" enterkeyhint="done"></label>
 <div class="mc-room-tools"><button type="button" class="button small" data-mc-invite>${icon('external')}Invite</button><button type="button" class="text-button" data-mc-leave>Close</button><button type="button" class="text-button danger" data-mc-discard>Discard</button></div></div>
 <p class="mc-invite">Another phone or computer? Sign in with this same ReelFlow login, open <strong>Multicam</strong> and tap <strong>Join</strong> on this edit, or send them the invite link. Everyone's files land here.</p>
 <div class="mc-add"><button type="button" class="primary mc-add-btn" data-mc-pick>${icon('plus')}Add files</button><span class="mc-add-hint">${mcTouch() ? 'Choose videos and audio from your phone. They upload right away.' : 'Or drop files anywhere in this box. They upload right away.'}</span></div>
 <p class="mc-device">Uploading as <button type="button" class="text-button" data-mc-device>${esc(mcDevice)} ${icon('edit')}</button></p>
 ${mcReopenNote()}${mcChecklist()}${keep}<div id="mc-file-list">${mcFileList()}</div>`;
}

function mcPrevious() {
  const job = (mcData?.jobs || []).find(j => j.id === mcRoomId);
  return job && job.config && job.config.audio ? job : null;
}

function mcReopenNote() {
  const prev = mcPrevious(); if (!prev) return '';
  const n = (prev.result?.clips || []).length;
  return `<p class="mc-reopen">${icon('refresh')}<span><strong>Redoing an earlier edit.</strong> ${n ? `The new clips replace the ${n} from last time at the same moments, keeping their captions and queue places. Nothing is added twice.` : 'The new render replaces the last one.'} Your favourite moments and hand-lined-up clips carry over.</span></p>`;
}

function mcStartPanel(data) {
  const drafts = data.jobs.filter(j => j.status === 'draft');
  return `<div class="mc-hero"><h2>Start an edit</h2><p>Add the audio of the set and a video from each camera. Files upload as soon as you choose them, from as many phones or computers as you like.</p>
 <label class="field">Edit name<input name="name" maxlength="80" placeholder="e.g. Mojo’s · 14 Nov" value=""></label>
 <div class="mc-add"><button type="button" class="primary mc-add-btn" data-mc-pick>${icon('plus')}Add files</button><span class="mc-add-hint">${mcTouch() ? 'Choose videos and audio from your phone.' : 'Or drop files anywhere in this box.'}</span></div></div>
 ${drafts.length ? `<div class="mc-joinlist"><h3>Edits waiting for files</h3>${drafts.map(mcDraftCard).join('')}</div>` : ''}`;
}

function mcDraftCard(j) {
  const d = j.draft || {};
  const bits = [d.mix ? (d.parts > 1 ? `Mix in ${d.parts} parts` : 'Mix ✓') : 'No mix yet', `${d.cameras || 0} camera${d.cameras === 1 ? '' : 's'}`, d.clips > d.cameras ? `${d.clips} clips` : '', d.uploading ? `${d.uploading} uploading` : '', (d.devices || []).join(', ')].filter(Boolean).join(' · ');
  return `<div class="mc-draft"><div><strong>${esc(j.name)}</strong><span class="help">${esc(bits)}</span></div><div class="inline-actions"><button type="button" class="button small" data-mc-join="${j.id}" ${mcRoomId === j.id ? 'disabled' : ''}>${mcRoomId === j.id ? 'You’re in' : 'Join'}</button><button type="button" class="text-button" data-mc-action="delete" data-id="${j.id}">Discard</button></div></div>`;
}

function fmtRemovedGaps(ranges) {
  if (!Array.isArray(ranges) || !ranges.length) return '';
  const secs = Math.round(ranges.reduce((sum, r) => sum + Math.max(0, Number(r[1] || 0) - Number(r[0] || 0)), 0));
  const dur = secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`;
  return `${ranges.length} spoken gap${ranges.length === 1 ? '' : 's'} cut (${dur})`;
}

function mcJob(j) {
  if (j.status === 'draft') return mcDraftCard(j);
  const r = j.result || {}, active = mcActive(j);
  const tone = j.status === 'done' ? 'green' : ['failed', 'interrupted'].includes(j.status) ? 'rust' : '';
  const label = { queued: 'Queued', running: 'Working', cancelling: 'Cancelling', done: 'Finished', failed: 'Failed', interrupted: 'Interrupted', cancelled: 'Cancelled' }[j.status] || j.status;
  const facts = [r.bpm ? `${Math.round(r.bpm)} BPM` : '', r.drops ? `${r.drops} drop${r.drops === 1 ? '' : 's'}` : '', r.clips?.length ? `${r.clips.length} clip${r.clips.length === 1 ? '' : 's'}` : '', fmtRemovedGaps(r.removed_ranges)].filter(Boolean).join(' · ');
  return `<article class="mc-job" data-mc-job="${j.id}"><div class="mc-job-head"><h3>${esc(j.name)}</h3>${badge(label, tone)}</div>
 ${active ? `<p class="help">${esc(j.stage)}</p><progress max="1" value="${j.progress}"></progress><p class="help">${Math.round(j.progress * 100)}%</p>` : ''}
 ${j.message ? `<p class="${['failed', 'interrupted'].includes(j.status) ? 'editor-error' : 'help'}">${esc(j.message)}</p>` : ''}
 ${facts ? `<p class="help">${esc(facts)}</p>` : ''}${r.guide ? `<p class="help">AI: ${esc(r.guide)}</p>` : ''}
 ${mcSyncReport(j)}
 ${r.clips?.length ? `<details class="mc-cliplist"><summary>${r.clips.length} clip${r.clips.length === 1 ? '' : 's'}${(r.replaced || r.added || r.retired) && r.runs > 1 ? ` · last redo: ${[r.replaced ? r.replaced + ' replaced' : '', r.added ? r.added + ' new' : '', r.retired ? r.retired + ' taken out of the queue' : ''].filter(Boolean).join(', ')}` : ''}</summary><ul class="mc-clips">${r.clips.map(c => `<li>${c.favourite ? '<span class="mc-star" title="Your favourite moment">★</span> ' : ''}${esc(c.title || 'Clip')} <span>${c.start != null ? mcClock(c.start) + ' · ' : ''}${Math.round(c.duration || 0)}s${c.look && c.look !== 'none' ? ' · ' + esc(c.look) : ''}</span></li>`).join('')}</ul></details>` : ''}
 ${!active && ['done', 'failed', 'cancelled', 'interrupted'].includes(j.status) && j.config?.audio ? (j.sources
    ? `<div class="mc-redo-bar"><button type="button" class="button small" data-mc-redo="${j.id}">${icon('edit')}Change &amp; redo</button>${Object.keys(mcData?.performance?.weights || {}).length && j.status === 'done' ? `<button type="button" class="button small" data-mc-recut="${j.id}">${icon('spark')}Re-cut with what works</button>` : ''}<span class="help">Mark favourite moments, fix a camera, change the clip shape or count. Only what changes is rendered again, and nothing is added twice.</span></div>`
    : `<div class="mc-redo-bar"><button type="button" class="button small" data-mc-action="reopen" data-id="${j.id}">${icon('upload')}Reopen to add files</button><span class="help">The camera files were cleared after this render. Add them again to redo it: the new clips replace these, keeping captions and queue places.</span></div>`) : ''}
 <div class="inline-actions" style="margin-top:8px">${active ? `<button type="button" class="text-button" data-mc-action="cancel" data-id="${j.id}">Cancel</button>` : ''}${['failed', 'interrupted', 'cancelled'].includes(j.status) && j.sources ? `<button type="button" class="button small" data-mc-action="retry" data-id="${j.id}">Retry</button>` : ''}${!active && j.sources && j.status !== 'draft' ? `<button type="button" class="text-button" data-mc-action="reopen" data-id="${j.id}">Add or swap files</button>` : ''}${r.full && !r.youtube && j.status === 'done' ? `<a class="button small" href="/api/multicam/jobs/${j.id}/full" download>${icon('upload')}Download full edit</a>` : ''}${r.queued ? `<a class="text-button" href="#library">See clips</a>` : ''}${r.youtube_job_id ? `<button type="button" class="text-button" data-mc-youtube="${r.youtube_job_id}">Review on YouTube</button>` : r.youtube ? '<a class="text-button" href="#youtube">Open YouTube</a>' : ''}${!active && j.sources ? `<button type="button" class="text-button" data-mc-action="free" data-id="${j.id}" title="Camera files are kept for 30 days after the last render so you can redo the edit.">Clear camera files</button>` : ''}${!active ? `<button type="button" class="text-button" data-mc-action="delete" data-id="${j.id}">Delete</button>` : ''}</div>
 ${j.log?.length ? `<details class="mc-log"><summary>Engine log</summary><pre>${esc(j.log.join('\n'))}</pre></details>` : ''}</article>`;
}

function mcJobs(data) {
  const jobs = data.jobs.filter(j => j.status !== 'draft');
  return jobs.length ? jobs.map(mcJob).join('') : '<p class="help">Finished edits and progress appear here.</p>';
}

function multicamView(data) {
  const sources = data.sources || [];
  const choice = (name, options, checked) => options.map(([v, l, h]) => `<label><input type="radio" name="${name}" value="${v}" ${v === checked ? 'checked' : ''}><span><strong>${l}</strong>${h ? esc(h) : ''}</span></label>`).join('');
  const room = !!(mcRoomId && mcRoom);
  const wide = typeof window.innerWidth === 'number' ? window.innerWidth > 760 : true;
  const options = `<details class="mc-options" ${wide ? 'open' : ''}><summary>What to make <span class="help">The defaults are a good start.</span></summary>
 <label class="toggle field"><span>Full edit (16:9)</span><input type="checkbox" name="full" checked></label>
 <label class="toggle field"><span>Add full set to YouTube for review</span><input type="checkbox" name="youtube" checked></label>
 <label class="field">Social clips<select name="clips">${MC_COUNTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
 <label class="field">Clip shape<select name="shape">${MC_SHAPES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select><span>Landscape cameras make landscape clips: no black bars or blurred fill. Instagram and TikTok show them as filmed; YouTube Shorts gets its own vertical copy.</span></label>
 <label class="toggle field"><span>Add clips to queue (Instagram, mirrored to YouTube &amp; TikTok)</span><input type="checkbox" name="queue" checked></label>
 <label class="toggle field"><span>Cut stretches with no consistent song (talking between sets) from both the full set &amp; clips</span><input type="checkbox" name="trim_talk" checked></label>
 <label class="field">Extra spoken ranges to remove<textarea name="remove_ranges" rows="2" placeholder="12:30-13:15&#10;28:00-28:40"></textarea><span>Optional start–end ranges from mix start.</span></label>
 <label class="field">In the queue<select name="mode"><option value="mix">Mix in with everything else</option><option value="next">Keep together, post next</option></select></label>
 <fieldset class="field choice"><legend>Pace</legend>${choice('pace', [['chilled', 'Chilled', 'Longer holds, fewer cuts.'], ['balanced', 'Balanced', 'Quick in drops, long in breakdowns.'], ['energetic', 'Energetic', 'More cuts, still on the beat.']], 'balanced')}</fieldset>
 <fieldset class="field choice"><legend>Looks on the clips</legend>${choice('looks', [['auto', 'Mix it up', 'About a third B&W, the rest rotating looks.'], ['off', 'Natural colour', '']], 'auto')}</fieldset>
 <label class="field">Quality<select name="quality"><option value="1080">1080p · fastest</option><option value="2160">4K · slower</option></select></label>
 <label class="field">Notes for the AI (optional)<textarea name="notes" maxlength="2000" rows="3" placeholder="e.g. Big drop at 42:10. Skip the first five minutes."></textarea></label>
 ${sources.length ? `<details class="mc-sources"><summary>Use files already on the server (${sources.length})</summary><ul>${sources.map(f => `<li><span>${esc(f.path)} · ${fmtSize(f.size)}</span><button type="button" class="text-button" data-mc-source="${esc(f.path)}" data-kind="${f.kind}">${f.kind === 'audio' ? 'Use as mix' : 'Add camera'}</button></li>`).join('')}</ul></details>` : `<p class="help">Huge files? Copy them into <code>${esc(data.source_folder)}</code> on the server.</p>`}</details>`;
  return header('Multicam', 'Sync camera angles to a mix and create a full set and social clips.') + mcLearned(data.performance) + `<div class="mc-layout">
 <form id="mc-form" class="mc-form" novalidate>
 <section class="mc-room ${room ? '' : 'mc-room-new'}" id="mc-room-box"><div id="mc-room-body">${room ? mcRoomBody() : mcStartPanel(data)}</div>
 <input type="file" id="mc-files" multiple accept="video/mp4,video/quicktime,audio/*,.mp4,.mov,.wav,.aif,.aiff,.flac,.mp3,.m4a" hidden></section>
 ${room ? options + (() => { const t = mcStartText(); return `<div class="mc-startbar" id="mc-startbar"><p class="mc-startinfo" id="mc-startinfo" role="status">${esc(t.info)}</p><button class="primary ${t.armed ? 'armed' : ''}" type="submit" id="mc-start" ${t.disabled ? 'disabled' : ''}>${icon('spark')}<span>${t.label}</span></button></div>`; })() : ''}
 </form>
 <aside class="mc-side"><h2>Edits</h2><div id="mc-jobs">${mcJobs(data)}</div></aside></div>`;
}

function mcLearned(perf) {
  const kinds = perf?.facets?.kind || [];
  const advice = perf?.advice || [];
  const intro = 'Every clip is cut so the drop lands inside it: build-ups never stop short of the drop, and grooves only fill in once every drop is used.';
  if (!kinds.length) {
    return `<details class="mc-learned"><summary>${icon('chart')}What your posts teach the cutter <span class="help">Nothing to learn from yet</span></summary><p>${intro} Once clips from your edits have been posted for a day, Reelflow compares how each kind does (drops, build-ups into the drop, grooves; which camera led; how long) and the next edit cuts more of what works.</p></details>`;
  }
  const max = Math.max(1.5, ...kinds.map(k => k.lift));
  const bar = k => `<li><span>${esc(k.name)}</span><span class="mc-lift-track"><i class="${k.lift >= 1 ? 'up' : 'down'}" style="width:${Math.round(k.lift / max * 100)}%"></i><b style="left:${Math.round(1 / max * 100)}%" aria-hidden="true"></b></span><strong>${k.lift >= 1 ? '+' : '−'}${Math.round(Math.abs(k.lift - 1) * 100)}%</strong><small>${k.posts} post${k.posts === 1 ? '' : 's'}</small></li>`;
  const weights = perf.weights || {};
  return `<details class="mc-learned" ${advice.some(a => a.tone === 'warn') ? 'open' : ''}><summary>${icon('chart')}What your posts teach the cutter <span class="help">${perf.judged} post${perf.judged === 1 ? '' : 's'} so far${Object.keys(weights).length ? ' · new edits use this' : ''}</span></summary>
    <p>${intro}</p>
    ${advice.length ? `<ul class="mc-advice">${advice.map(a => `<li class="${a.tone}">${esc(a.text)}</li>`).join('')}</ul>` : ''}
    <ul class="mc-lifts" aria-label="Engagement compared with your usual post, by kind of cut">${kinds.map(bar).join('')}</ul>
    ${(perf.facets.lead || []).length > 1 ? `<p class="help">By lead camera: ${perf.facets.lead.map(k => `${esc(k.name)} ${k.lift >= 1 ? '+' : '−'}${Math.round(Math.abs(k.lift - 1) * 100)}% (${k.posts})`).join(' · ')}</p>` : ''}
  </details>`;
}

function mcStartText() {
  const s = mcStatus(), o = mcOverall();
  return {
    disabled: s.state === 'missing' || s.state === 'blocked', armed: mcAuto && s.state !== 'ready',
    label: s.state === 'waiting' ? (mcAuto ? 'Cancel auto-start' : 'Start when uploads finish') : 'Make the edit',
    info: s.state === 'missing' ? (!s.hasMix && !s.hasCam ? 'Add the audio of the set and at least one camera video.' : !s.hasMix ? 'Add the audio of the set.' : 'Add at least one camera video.')
      : s.state === 'waiting' ? (mcAuto ? 'The edit will start by itself as soon as every upload finishes.' : `${s.pending.length} file${s.pending.length === 1 ? ' is' : 's are'} still uploading (${o.pct}%). Everyone can leave this page open and it will carry on.`)
      : s.state === 'blocked' ? s.blockers[0]
      : 'Everything is in. Make the edit when you are ready.',
  };
}

function mcPaintStart() {
  const btn = $('#mc-start'), info = $('#mc-startinfo'); if (!btn || !info) return;
  const t = mcStartText();
  btn.disabled = t.disabled; btn.classList.toggle('armed', t.armed);
  btn.querySelector('span').textContent = t.label; info.textContent = t.info;
}

function mcPaintProgress() {
  document.querySelectorAll('[data-mc-bar]').forEach(bar => {
    const f = mcFiles().find(x => x.fid === bar.dataset.mcBar); if (!f) return;
    const e = mcLocal(f), got = mcGot(f), total = mcTotal(f) || 1, pct = Math.min(100, Math.floor(100 * got / total));
    bar.value = got / total;
    const info = document.querySelector(`[data-mc-info="${f.fid}"]`);
    if (info && !(e && e.state === 'retrying')) {
      const extra = e && e.speed ? ` · ${mcRate(e.speed)}${e.speed > 50e3 ? ' · ' + mcEta((total - got) / e.speed) : ''}` : '';
      info.textContent = `${pct}%${e ? extra : ` · ${f.device || 'Another device'} is sending this`}`;
    }
  });
  const all = $('#mc-overall'), o = mcOverall(), s = mcStatus();
  if (all && o) all.textContent = `${s.pending.length} uploading · ${o.pct}%${o.speed ? ' · ' + mcRate(o.speed) : ''}${o.eta ? ' · ' + mcEta(o.eta) : ''}`;
  mcPaintStart();
}

function mcPaintSoon() { if (!mcRaf) mcRaf = setTimeout(() => { mcRaf = 0; mcPaintProgress(); }, 250); }

function mcPaint(force = false) {
  const body = $('#mc-room-body'); if (!body || !mcRoom) return;
  const sig = JSON.stringify([mcRoom.name, mcRoom.main, mcRoom.cameras, mcRoom.audio, mcRoom.warnings, mcRoom.problems.filter(p => !/still uploading/.test(p)), mcDevice, mcSrc, mcAuto,
    mcFiles().map(f => [f.fid, f.name, f.complete, f.active, f.group, f.expected, f.probe, f.turn]), mcRoom.earlier, [...mcUp].map(([k, e]) => [k, e.state, e.error, e.note])]);
  const typing = body.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  if (sig !== mcSig && !typing || force) {
    mcSig = sig; body.innerHTML = mcRoomBody(); icons();
  } else if (typing && sig !== mcSig) {
    // Someone else changed the list while this person is typing: update everything except the box they are in.
    const list = $('#mc-file-list'), check = $('.mc-checklist');
    if (list && !list.contains(document.activeElement)) { list.innerHTML = mcFileList(); icons(); mcSig = sig; }
    if (check) check.outerHTML = mcChecklist();
  }
  mcPaintProgress();
}

function mcRoomStore(id) { mcStore.set('rf-mc-room', id || null); }

function mcLeave(silent = false) {
  for (const [fid, e] of mcUp) { e.cancelled = true; try { e.xhr?.abort(); } catch {} mcUp.delete(fid); }
  mcRoomId = null; mcRoom = null; mcAuto = false; mcSrc = { mix: null, cams: [] }; mcSig = ''; mcRoomStore(null);
  mcWakeSync();
  if (!silent && currentPage === 'multicam') { try { history.replaceState(null, '', '#multicam'); } catch {} }
}

async function mcEnter(data) {
  const fromLink = (location.hash.split('/')[1] || '').trim();
  const wanted = fromLink || mcRoomId || mcStore.get('rf-mc-room');
  const open = wanted && data.jobs.find(j => j.id === wanted && j.status === 'draft');
  if (!open) {
    if (fromLink) toast('That shared edit has already started or was deleted.', true);
    if (mcRoomId || wanted) mcLeave(true);
    if (fromLink) { try { history.replaceState(null, '', '#multicam'); } catch {} }
    return;
  }
  if (mcRoomId !== open.id) { mcLeave(true); mcRoomId = open.id; }
  try { mcRoom = await api(`/api/multicam/jobs/${open.id}/inputs`); }
  catch { mcLeave(true); return; }
  if (mcRoom.started) { mcLeave(true); return; }
  mcRoomStore(open.id);
  try { history.replaceState(null, '', '#multicam/' + open.id); } catch {}
}

async function mcRefreshRoom() {
  if (!mcRoomId) return;
  const id = mcRoomId;
  try {
    const st = await api(`/api/multicam/jobs/${id}/inputs`);
    if (id !== mcRoomId) return;
    if (st.started) { toast('This edit has been started. Follow it under Edits.'); mcLeave(); await render(); return; }
    mcRoom = st; mcPaint();
    if (mcAuto && mcStatus().state === 'ready') mcStart();
  } catch (e) {
    if (/not found/i.test(e.message)) { toast('This shared edit was deleted.', true); mcLeave(); await render(); }
  }
}

async function mcCreateRoom() {
  const typed = ($('#mc-form [name="name"]')?.value || '').trim();
  const name = typed || 'Multicam edit · ' + new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const { id } = await api('/api/multicam/jobs', 'POST', { name });
  mcRoomId = id; mcRoomStore(id); mcSrc = { mix: null, cams: [] };
  mcRoom = await api(`/api/multicam/jobs/${id}/inputs`);
  try { history.replaceState(null, '', '#multicam/' + id); } catch {}
  mcData.jobs.unshift({ id, name, status: 'draft', draft: {} });
  const body = $('#mc-room-body');
  if (!$('#mc-startbar')) await render();
  else if (body) { body.innerHTML = mcRoomBody(); icons(); }
}

async function mcAddFiles(fileList) {
  const files = [...fileList]; if (!files.length) return;
  const ok = files.filter(f => AUDIO_EXT.test(f.name) || VIDEO_EXT.test(f.name));
  if (ok.length < files.length) toast(`Skipped ${files.length - ok.length} file${files.length - ok.length === 1 ? '' : 's'} that ${files.length - ok.length === 1 ? 'is' : 'are'} not MP4, MOV, WAV, AIFF, FLAC, MP3 or M4A.`, true);
  if (!ok.length) return;
  try {
    if (!mcRoomId) await mcCreateRoom();
    const room = mcRoomId;
    for (const file of ok) {
      const { file: rec } = await api(`/api/multicam/jobs/${room}/files`, 'POST', { name: file.name, size: file.size, client: mcClient, device: mcDevice });
      if (rec.complete) { toast(`${file.name} is already uploaded.`); continue; }
      mcUp.set(rec.fid, { file, room, name: rec.name, size: file.size, sent: rec.received, live: rec.received, state: 'queued', samples: [], speed: 0 });
    }
  } catch (e) { toast(e.message, true); }
  await mcRefreshRoom(); mcPump();
}

function mcSample(e, bytes) {
  const now = Date.now(); e.live = bytes; e.samples.push([now, bytes]);
  while (e.samples.length > 2 && now - e.samples[0][0] > 8000) e.samples.shift();
  const [t0, b0] = e.samples[0], span = (now - t0) / 1000;
  if (span >= 1) e.speed = Math.max(0, (bytes - b0) / span);
  mcPaintSoon();
}

function mcXhr(url, blob, e) {
  return new Promise(resolve => {
    const xhr = new XMLHttpRequest(); e.xhr = xhr;
    xhr.open('POST', url);
    xhr.setRequestHeader('X-CSRF-Token', state.csrf);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.timeout = Math.max(120000, blob.size / 20);
    const base = e.sent;
    xhr.upload.onprogress = ev => mcSample(e, base + ev.loaded);
    xhr.onload = () => { let json = null; try { json = JSON.parse(xhr.responseText); } catch {} resolve({ status: xhr.status, json }); };
    xhr.onerror = xhr.ontimeout = () => resolve({ status: 0 });
    xhr.onabort = () => resolve({ status: -1 });
    xhr.send(blob);
  });
}

const mcSleep = ms => new Promise(r => setTimeout(r, ms));
const mcOnline = () => new Promise(r => { const done = () => { window.removeEventListener('online', done); r(); }; window.addEventListener('online', done); setTimeout(done, 5000); });

async function mcRun(fid) {
  const e = mcUp.get(fid); if (!e) return;
  const chunk = mcChunkSize(); let tries = 0; e.state = 'uploading'; e.samples = []; mcPaint();
  while (!e.cancelled) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { e.state = 'retrying'; e.note = 'Waiting for a connection…'; mcPaint(); await mcOnline(); continue; }
    e.state = 'uploading';
    const off = e.sent, end = Math.min(e.size, off + chunk), final = end >= e.size;
    const res = await mcXhr(`/api/multicam/jobs/${e.room}/upload?name=${encodeURIComponent(e.name)}&fid=${fid}&offset=${off}&final=${final}`, e.file.slice(off, end), e);
    if (e.cancelled || res.status === -1) return;
    if (res.status === 200 && res.json) {
      tries = 0;
      if (res.json.resend_from !== undefined) { e.sent = e.live = Math.min(e.size, res.json.resend_from); continue; }
      e.sent = e.live = final ? e.size : end; mcPaintSoon();
      if (res.json.complete || final) break;
      continue;
    }
    const detail = (res.json && typeof res.json.detail === 'string') ? res.json.detail : '';
    if (res.status === 404 || res.status === 409) { mcUp.delete(fid); toast(detail || 'This file was removed from the shared edit.', true); mcRefreshRoom(); return; }
    if (res.status === 401) { showLogin(); e.state = 'error'; e.error = 'Signed out. Sign in again, then tap Try again.'; mcPaint(); return; }
    if (res.status === 422 || res.status === 413) { e.state = 'error'; e.error = detail || 'The server refused this file.'; e.sent = e.live = 0; mcPaint(); return; }
    if (++tries > 30) { e.state = 'error'; e.error = 'Could not reach ReelFlow. Check the connection, then try again.'; mcPaint(); return; }
    e.state = 'retrying'; e.live = e.sent;
    for (let wait = Math.min(30, 2 * tries); wait > 0 && !e.cancelled; wait--) { e.note = `Connection trouble. Trying again in ${wait}s…`; mcPaint(); await mcSleep(1000); }
    e.samples = [];
  }
  if (e.cancelled) return;
  mcUp.delete(fid);
  await mcRefreshRoom();
}

function mcPump() {
  let running = [...mcUp.values()].filter(e => e.running).length;
  for (const [fid, e] of mcUp) {
    if (running >= mcConcurrency()) break;
    if (!e.running && e.state === 'queued') {
      e.running = true; running++;
      mcRun(fid).catch(err => { e.state = 'error'; e.error = err.message; }).finally(() => { e.running = false; mcPump(); mcPaint(); });
    }
  }
  mcWakeSync(); mcPaint();
}

async function mcWakeSync() {
  const need = [...mcUp.values()].some(e => !e.cancelled && e.state !== 'error');
  try {
    if (need && !mcWake && !document.hidden && navigator.wakeLock) {
      mcWake = await navigator.wakeLock.request('screen');
      mcWake.addEventListener('release', () => { mcWake = null; });
    } else if (!need && mcWake) { await mcWake.release(); mcWake = null; }
  } catch {}
}

async function mcStart() {
  const form = $('#mc-form'); if (!form || !mcRoom) return;
  const s = mcStatus();
  if (s.state === 'missing' || s.state === 'blocked') { toast($('#mc-startinfo')?.textContent || 'Add the mix and a camera first.', true); return; }
  if (s.state === 'waiting') { mcAuto = !mcAuto; mcPaint(true); return; }
  mcAuto = false;
  const fd = new FormData(form), clips = Number(fd.get('clips'));
  if (!form.elements.full.checked && clips < 0) { toast('Choose a full edit, social clips, or both.', true); return; }
  let body = {
    clips, full: form.elements.full.checked, youtube: form.elements.youtube.checked, queue: form.elements.queue.checked, mode: fd.get('mode'),
    pace: fd.get('pace'), looks: fd.get('looks'), quality: fd.get('quality'), notes: fd.get('notes') || '',
    trim_talk: form.elements.trim_talk.checked, remove_ranges: fd.get('remove_ranges') || '', shape: fd.get('shape') || 'auto',
  };
  const prev = mcPrevious();
  if (prev) Object.assign(body, { favourites: prev.config.favourites || [], offsets: prev.config.offsets || {}, seed: prev.config.seed });
  if (mcSrc.mix || mcSrc.cams.length) {
    const byId = mcById(), cams = mcRoom.cameras || [];
    body = {
      ...body,
      audio: mcSrc.mix ? [{ source: mcSrc.mix }] : (mcRoom.audio || []).filter(a => !a.skip).map(a => ({ upload: byId.get(a.fid).name })),
      cameras: [...cams.map(c => ({ label: c.label, clips: c.files.map(id => ({ upload: byId.get(id).name })) })),
        ...mcSrc.cams.map(c => ({ label: c.label, clips: [{ source: c.path }] }))],
      main: Math.max(0, cams.findIndex(c => c.key === mcRoom.main)),
    };
  }
  const btn = $('#mc-start'); if (btn) btn.disabled = true;
  try {
    await api(`/api/multicam/jobs/${mcRoomId}/start`, 'POST', body);
    mcLeave(); toast('Edit started on the server.');
    await render();
  } catch (e) { toast(e.message, true); mcPaintStart(); }
}

const MC_COUNTS = [[12, '12 clips'], [6, '6 clips'], [20, '20 clips'], [30, '30 clips'], [0, 'As many as the music offers'], [-1, 'None (only favourite moments)']];
const MC_SHAPES = [['auto', 'Match the cameras (recommended)'], ['9:16', 'Vertical 9:16'], ['16:9', 'Landscape 16:9'], ['1:1', 'Square 1:1'], ['4:5', 'Portrait 4:5']];

function mcClock(s) {
  const neg = s < 0; s = Math.abs(Math.round(Number(s) || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return (neg ? '-' : '') + (h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`);
}

function mcSeconds(text) {
  const raw = String(text || '').trim(); if (!raw) return null;
  const neg = raw.startsWith('-'), body = neg ? raw.slice(1) : raw;
  if (!/^\d+(?::[0-5]?\d){0,2}(?:\.\d+)?$/.test(body)) return NaN;
  const v = body.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  return neg ? -v : v;
}

// The preview is the full edit as rendered: talking and recorder breaks are cut out of it. Favourite moments
// are kept as times in the set as heard (audio parts back to back), so they survive any later change.
function mcMerged(ranges) {
  const out = [];
  [...(ranges || [])].map(r => [Number(r[0]), Number(r[1])]).filter(r => r[1] > r[0]).sort((a, b) => a[0] - b[0])
    .forEach(r => { const last = out[out.length - 1]; if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push(r); });
  return out;
}
function mcToJoined(h, parts) {
  if (!parts || !parts.length) return h;
  let heard = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (h < heard + p.duration || i === parts.length - 1) return p.start + Math.min(Math.max(0, h - heard), p.duration);
    heard += p.duration;
  }
  return h;
}
function mcToHeard(t, parts) {
  if (!parts || !parts.length) return t;
  let heard = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (t < p.start + p.duration || i === parts.length - 1) return heard + Math.min(Math.max(0, t - p.start), p.duration);
    heard += p.duration;
  }
  return t;
}
function mcPreviewToHeard(t, pv) {
  if (!pv || pv.kind !== 'video') return t;
  let j = t;
  for (const [a, b] of mcMerged(pv.removed)) { if (j >= a) j += b - a; else break; }
  return mcToHeard(j, pv.parts);
}
function mcHeardToPreview(h, pv) {
  if (!pv || pv.kind !== 'video') return h;
  const j = mcToJoined(h, pv.parts);
  let cut = 0;
  for (const [a, b] of mcMerged(pv.removed)) { if (a >= j) break; cut += Math.min(b, j) - a; }
  return Math.max(0, j - cut);
}

function mcSyncReport(j) {
  const r = j.result || {};
  const missed = r.missed || (r.skipped || []).map(line => { const i = line.indexOf(': '); return { name: line.slice(0, i), reason: line.slice(i + 2), camera: '' }; });
  if (!(r.sync || []).length && !missed.length) return '';
  const name = n => esc(String(n).replace(/^[0-9a-f]{8}-/, ''));
  return `<details class="mc-sync" ${missed.length ? 'open' : ''}><summary>Cameras${missed.length ? ` · <span class="mc-bad">${missed.length} left out</span>` : ' · all lined up'}</summary><ul>
   ${missed.map(m => `<li class="mc-bad">${m.camera ? `<strong>${esc(m.camera)}</strong> · ` : ''}${name(m.name)}<br><small>Left out: ${esc(m.reason)} ${j.sources ? `<button type="button" class="text-button" data-mc-redo="${j.id}">Line it up by hand</button>` : j.status === 'draft' ? '' : 'Press <strong>Reopen</strong>, add the file again and line it up by hand.'}</small></li>`).join('')}
   ${(r.sync || []).map(s => `<li><strong>${esc(s.camera || '')}</strong> · ${name(s.name)}<br><small>${mcClock(s.start)}–${mcClock(s.end)} of the set${s.method === 'manual' ? ' · lined up by hand' : String(s.method || '').includes('by part') ? ' · lined up part by part (it kept rolling through a recorder break)' : s.anchors ? ` · ${s.anchors} matching moments` : ''}</small></li>`).join('')}
  </ul></details>`;
}

function openMcRedo(id) {
  const j = (mcData?.jobs || []).find(x => x.id === id); if (!j) return;
  const cfg = j.config || {}, r = j.result || {}, pv = r.preview;
  let favourites = [...(cfg.favourites || [])];
  const missed = new Set((r.missed || []).map(m => m.name));
  const sync = {};
  (r.sync || []).forEach(s => { const o = sync[s.name]; sync[s.name] = o ? { ...o, start: Math.min(o.start, s.start), end: Math.max(o.end, s.end) } : s; });
  const turns = cfg.turns || {};
  const short = n => String(n).replace(/^[0-9a-f]{8}-/, '');
  const choice = (name, options, checked) => options.map(([v, l, h]) => `<label><input type="radio" name="${name}" value="${v}" ${v === checked ? 'checked' : ''}><span><strong>${l}</strong>${h ? esc(h) : ''}</span></label>`).join('');
  const clipRow = (clip, ci, cami) => {
    const n = clip.upload || clip.source, s = sync[n], off = (cfg.offsets || {})[n];
    const status = missed.has(n) ? `<span class="mc-bad">Left out last time: it could not be lined up automatically.</span>`
      : s ? `${mcClock(s.start)}–${mcClock(s.end)} of the set${s.method === 'manual' ? ' (by hand)' : ''}` : 'Not rendered yet';
    return `<div class="mc-redo-clip ${missed.has(n) ? 'mc-redo-missed' : ''}"><div><strong>${esc(short(n))}</strong><small>${status}</small></div>
     <label class="mc-redo-turn">Picture<select data-turn-for="${esc(n)}">${[[0, 'As filmed'], [90, 'Turn right (90°)'], [180, 'Upside down (180°)'], [270, 'Turn left (90°)']].map(([v, l]) => `<option value="${v}" ${(turns[n] || 0) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
     <details ${missed.has(n) ? 'open' : ''}><summary>Line it up by hand</summary>
      <p class="help">Find one moment you can hear in both, such as a drop. Enter where it is in the set (the preview above shows set times) and where it is in this clip.</p>
      <div class="form-row"><label>In the set<input data-off-set="${esc(n)}" inputmode="numeric" placeholder="42:10" value="${off != null ? esc(mcClock(off)) : ''}"></label>
      <label>In this clip<input data-off-clip="${esc(n)}" inputmode="numeric" placeholder="0:00" value="${off != null ? '0:00' : ''}"></label></div>
      ${off != null ? `<button type="button" class="text-button" data-off-clear="${esc(n)}">Go back to automatic</button>` : ''}
     </details></div>`;
  };
  $('#editor-title').textContent = 'Change & redo';
  $('#editor-body').innerHTML = `<form id="mc-redo-form" class="mc-redo"><p class="editor-name">${esc(j.name)}</p>
   <p class="help">Only what you change is rendered again. New clips take the place of the earlier ones at the same moments, so captions, queue places and anything already posted stay put. Clips that are no longer made leave the queue.</p>
   <section><h3>${icon('spark')}Favourite moments</h3>
    ${pv && pv.file ? `<${pv.kind === 'video' ? 'video playsinline' : 'audio'} id="mc-preview" controls preload="metadata" src="/api/multicam/jobs/${id}/preview?v=${encodeURIComponent(r.runs || 0)}"></${pv.kind === 'video' ? 'video' : 'audio'}>
      <div class="mc-mark"><button type="button" class="primary" data-mc-mark>★ This bit is really good</button><span class="help" id="mc-at">Play or scrub to the moment, then tap the star.</span></div>`
      : '<p class="help">There is no preview for this edit yet (it was made before previews existed). Type set times instead, one per line.</p>'}
    <div id="mc-favs" class="mc-favs"></div>
    ${pv && pv.file ? '' : `<label class="field">Favourite moments<textarea name="fav_text" rows="2" placeholder="42:10&#10;1:05:30">${esc(favourites.map(mcClock).join('\n'))}</textarea></label>`}
    <p class="help">Each favourite always gets its own clip, on top of the count below, even where only the audio and one camera were rolling.</p>
   </section>
   <section><h3>${icon('camera')}Cameras</h3>
    ${(cfg.cameras || []).map((cam, i) => `<fieldset class="mc-redo-cam"><legend><input name="label_${i}" value="${esc(cam.label)}" maxlength="40" aria-label="Camera name"></legend>
     <label class="mc-main"><input type="radio" name="main" value="${i}" ${i === cfg.main ? 'checked' : ''}> Main camera</label>
     ${(cam.clips || []).map((clip, ci) => clipRow(clip, ci, i)).join('')}</fieldset>`).join('')}
    <p class="help">Missing a camera or clip? Close this and use <strong>Add or swap files</strong> on the edit.</p>
   </section>
   <section><h3>${icon('settings')}What to make</h3>
    <label class="field">Social clips<select name="clips">${MC_COUNTS.map(([v, l]) => `<option value="${v}" ${v === cfg.clips ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field">Clip shape<select name="shape">${MC_SHAPES.map(([v, l]) => `<option value="${v}" ${v === (cfg.shape || 'auto') ? 'selected' : ''}>${l}${v === 'auto' && r.shape ? ` (made ${r.shape} last time)` : ''}</option>`).join('')}</select></label>
    <label class="toggle field"><span>Full edit (16:9)</span><input type="checkbox" name="full" ${cfg.full ? 'checked' : ''}></label>
    <label class="toggle field"><span>Add full set to YouTube for review</span><input type="checkbox" name="youtube" ${cfg.youtube ? 'checked' : ''}></label>
    <label class="toggle field"><span>Add clips to the queue</span><input type="checkbox" name="queue" ${cfg.queue ? 'checked' : ''}></label>
    <label class="field">In the queue<select name="mode"><option value="mix" ${cfg.mode !== 'next' ? 'selected' : ''}>Mix in with everything else</option><option value="next" ${cfg.mode === 'next' ? 'selected' : ''}>Keep together, post next</option></select></label>
    <fieldset class="field choice"><legend>Pace</legend>${choice('pace', [['chilled', 'Chilled', ''], ['balanced', 'Balanced', ''], ['energetic', 'Energetic', '']], cfg.pace || 'balanced')}</fieldset>
    <fieldset class="field choice"><legend>Looks on the clips</legend>${choice('looks', [['auto', 'Mix it up', ''], ['off', 'Natural colour', '']], cfg.looks || 'auto')}</fieldset>
    <label class="field">Quality<select name="quality"><option value="1080" ${cfg.quality !== '2160' ? 'selected' : ''}>1080p · fastest</option><option value="2160" ${cfg.quality === '2160' ? 'selected' : ''}>4K · slower</option></select></label>
    <label class="toggle field"><span>Cut talking between songs</span><input type="checkbox" name="trim_talk" ${cfg.trim_talk ? 'checked' : ''}></label>
    <label class="field">Extra ranges to remove<textarea name="remove_ranges" rows="2" placeholder="12:30-13:15">${esc((cfg.remove_ranges || []).map(([a, b]) => mcClock(a) + '-' + mcClock(b)).join('\n'))}</textarea></label>
    <label class="field">Notes for the AI<textarea name="notes" maxlength="2000" rows="3">${esc(cfg.notes || '')}</textarea></label>
   </section>
   <div class="drawer-actions"><button class="primary" type="submit">${icon('spark')}Redo the edit</button></div></form>`;
  const form = $('#mc-redo-form'), media = $('#mc-preview');
  const paintFavs = () => {
    $('#mc-favs').innerHTML = favourites.length ? favourites.map((h, i) => `<span class="mc-fav"><button type="button" class="text-button" data-fav-seek="${i}">★ ${mcClock(h)}</button><button type="button" class="mc-fav-x" data-fav-drop="${i}" aria-label="Remove ${mcClock(h)}">×</button></span>`).join('') : '<p class="help">No favourites yet.</p>';
  };
  paintFavs();
  if (media) media.addEventListener('timeupdate', () => { const at = $('#mc-at'); if (at) at.textContent = 'Set time ' + mcClock(mcPreviewToHeard(media.currentTime, pv)); });
  form.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mcMark !== undefined && media) {
      const h = Math.round(mcPreviewToHeard(media.currentTime, pv) * 10) / 10;
      if (favourites.some(f => Math.abs(f - h) < 5)) { toast('That moment is already a favourite.'); return; }
      favourites.push(h); favourites.sort((a, b) => a - b); paintFavs(); toast('Marked ' + mcClock(h) + ' as a favourite.');
    }
    if (b.dataset.favSeek !== undefined && media) { media.currentTime = mcHeardToPreview(favourites[Number(b.dataset.favSeek)], pv); media.play?.().catch(() => {}); }
    if (b.dataset.favDrop !== undefined) { favourites.splice(Number(b.dataset.favDrop), 1); paintFavs(); }
    if (b.dataset.offClear) { form.querySelector(`[data-off-set="${CSS.escape(b.dataset.offClear)}"]`).value = ''; form.querySelector(`[data-off-clip="${CSS.escape(b.dataset.offClear)}"]`).value = ''; b.remove(); }
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(form);
    if (fd.has('fav_text')) {
      const typed = String(fd.get('fav_text')).split(/\n+/).map(mcSeconds).filter(v => v !== null);
      if (typed.some(v => Number.isNaN(v) || v < 0)) { toast('Write each favourite as a time in the set, such as 42:10.', true); return; }
      favourites = typed;
    }
    const offsets = {};
    for (const input of form.querySelectorAll('[data-off-set]')) {
      const n = input.dataset.offSet, set = mcSeconds(input.value), clip = mcSeconds(form.querySelector(`[data-off-clip="${CSS.escape(n)}"]`).value);
      if (set === null) continue;
      if (Number.isNaN(set) || Number.isNaN(clip ?? 0)) { toast('Write times like 42:10 or 1:05:30.', true); return; }
      offsets[n] = set - (clip || 0);
    }
    const turns = Object.fromEntries([...form.querySelectorAll('[data-turn-for]')].map(el => [el.dataset.turnFor, Number(el.value)]));
    const clips = Number(fd.get('clips'));
    if (!form.elements.full.checked && clips < 0 && !favourites.length) { toast('Choose a full edit, social clips or a favourite moment.', true); return; }
    const body = {
      clips, shape: fd.get('shape'), full: form.elements.full.checked, youtube: form.elements.youtube.checked, queue: form.elements.queue.checked,
      mode: fd.get('mode'), pace: fd.get('pace'), looks: fd.get('looks'), quality: fd.get('quality'), notes: fd.get('notes') || '',
      trim_talk: form.elements.trim_talk.checked, remove_ranges: fd.get('remove_ranges') || '', favourites, offsets, turns,
      main: Number(fd.get('main') ?? cfg.main), labels: (cfg.cameras || []).map((_, i) => fd.get('label_' + i) || ''),
    };
    await busy(e.submitter, async () => {
      await api(`/api/multicam/jobs/${id}/redo`, 'POST', body);
      $('#editor').close(); toast('Redoing the edit. Only what changed is rendered again.');
      await render();
    });
  });
  $('#editor').showModal(); icons();
}

function mcPrefill(form) {
  const prev = mcPrevious(); if (!prev || form.dataset.prefilled === prev.id) return;
  const cfg = prev.config; form.dataset.prefilled = prev.id;
  const set = (name, value) => { const el = form.elements.namedItem(name); if (!el || value === undefined) return; if (el.type === 'checkbox') el.checked = !!value; else if (el instanceof RadioNodeList) el.value = value; else el.value = value; };
  ['full', 'youtube', 'queue', 'trim_talk'].forEach(k => set(k, cfg[k]));
  ['clips', 'mode', 'pace', 'looks', 'quality', 'notes'].forEach(k => set(k, cfg[k]));
  set('shape', cfg.shape || 'auto');
  set('remove_ranges', (cfg.remove_ranges || []).map(([a, b]) => mcClock(a) + '-' + mcClock(b)).join('\n'));
}

function bindMulticam() {
  const form = $('#mc-form'); if (!form) return;
  const input = $('#mc-files'), zone = $('#mc-room-box');
  input.addEventListener('change', () => { mcAddFiles(input.files); input.value = ''; });
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('dragging'); });
  zone.addEventListener('dragleave', e => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('dragging'); });
  zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('dragging'); mcAddFiles(e.dataTransfer.files); });
  form.addEventListener('submit', e => { e.preventDefault(); mcStart(); });
  mcPrefill(form);
  form.addEventListener('change', e => {
    const t = e.target;
    if (t.name === 'name' && mcRoomId) api(`/api/multicam/jobs/${mcRoomId}`, 'PATCH', { name: t.value }).then(st => { mcRoom = st; }).catch(err => toast(err.message, true));
    const save = (path, data) => api(`/api/multicam/jobs/${mcRoomId}${path}`, 'PATCH', data).then(st => { mcRoom = st; mcSig = ''; mcPaint(); }).catch(err => { toast(err.message, true); mcSig = ''; mcPaint(); });
    if (t.dataset.mcCamlabel) save('', { label: { key: t.dataset.mcCamlabel, text: t.value } });
    if (t.dataset.mcGroup && t.value) { t.blur(); save(`/files/${t.dataset.mcGroup}`, { group: t.value }); }
  });
  form.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input:not([type=checkbox])')) { e.preventDefault(); e.target.blur(); } });
  form.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    if (d.mcPick !== undefined) { input.click(); return; }
    if (d.mcTurn) {
      api(`/api/multicam/jobs/${mcRoomId}/files/${d.mcTurn}`, 'PATCH', { turn: Number(d.turn) })
        .then(st => { mcRoom = st; mcSig = ''; mcPaint(); toast(Number(d.turn) ? `Turned ${d.turn}°. The edit will use it this way up.` : 'Back to how it was filmed.'); })
        .catch(err => toast(err.message, true));
      return;
    }
    if (d.mcJoin) { location.hash = 'multicam/' + d.mcJoin; return; }
    if (d.mcRetry) { const u = mcUp.get(d.mcRetry); if (u) { u.state = 'queued'; u.error = ''; mcPump(); } return; }
    if (d.mcDevice !== undefined) { const v = prompt('Name this device so the others can see who is uploading what:', mcDevice); if (v && v.trim()) { mcDevice = v.trim().slice(0, 40); mcStore.set('rf-device', mcDevice); mcPaint(true); } return; }
    if (d.mcInvite !== undefined) {
      const url = location.origin + location.pathname + '#multicam/' + mcRoomId;
      if (navigator.share) navigator.share({ title: mcRoom.name, text: 'Add your files to this Multicam edit in ReelFlow (sign in with the shared login).', url }).catch(() => {});
      else navigator.clipboard?.writeText(url).then(() => toast('Invite link copied. Sign in with the same login to join.'), () => toast(url));
      return;
    }
    if (d.mcLeave !== undefined) { if (mcUp.size && !confirm('Uploads from this device will stop. Close this edit anyway? You can join it again later and carry on.')) return; mcLeave(); render(); return; }
    if (d.mcDiscard !== undefined) {
      if (!confirm('Discard this edit and everything uploaded to it, including files from the other devices?')) return;
      busy(b, async () => { const id = mcRoomId; mcLeave(); await api(`/api/multicam/jobs/${id}/delete`, 'POST'); toast('Edit discarded.'); await render(); });
      return;
    }
    if (d.mcMain) { api(`/api/multicam/jobs/${mcRoomId}`, 'PATCH', { main: d.mcMain }).then(st => { mcRoom = st; mcPaint(); }).catch(err => toast(err.message, true)); return; }
    const patch = data => api(`/api/multicam/jobs/${mcRoomId}`, 'PATCH', data).then(st => { mcRoom = st; mcPaint(); }).catch(err => toast(err.message, true));
    if (d.mcUp || d.mcDown) {
      const order = (mcRoom.audio || []).map(a => a.fid), id = d.mcUp || d.mcDown, i = order.indexOf(id), j = i + (d.mcUp ? -1 : 1);
      if (i < 0 || j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j], order[i]];
      patch({ audio_order: order }); return;
    }
    if (d.mcSkip) { patch({ skip: d.mcSkip }); return; }
    if (d.mcUse) { patch({ use: d.mcUse }); return; }
    if (d.mcRemove) {
      const f = mcFiles().find(x => (x.fid || x.name) === d.mcRemove);
      if (f && !f.complete && !mcLocal(f) && f.active && !confirm(`${f.device || 'Another device'} is still sending this file. Remove it anyway?`)) return;
      busy(b, async () => {
        const u = f && mcUp.get(f.fid); if (u) { u.cancelled = true; try { u.xhr?.abort(); } catch {} mcUp.delete(f.fid); }
        mcRoom = await api(`/api/multicam/jobs/${mcRoomId}/inputs/${encodeURIComponent(d.mcRemove)}`, 'DELETE'); mcPaint(true); mcPump();
      });
      return;
    }
    if (d.mcSource) { if (d.kind === 'audio') mcSrc.mix = d.mcSource; else if (mcSrc.cams.length + mcFiles().filter(x => x.kind === 'video').length < 8 && !mcSrc.cams.some(c => c.path === d.mcSource)) mcSrc.cams.push({ path: d.mcSource, label: 'Server camera ' + (mcSrc.cams.length + 1) }); mcPaint(true); return; }
    if (d.mcUnsource) { if (mcSrc.mix === d.mcUnsource) mcSrc.mix = null; mcSrc.cams = mcSrc.cams.filter(c => c.path !== d.mcUnsource); mcPaint(true); }
  });
  clearInterval(mcPoll); mcTick = 0;
  mcPoll = setInterval(async () => {
    if (currentPage !== 'multicam' || !$('#mc-jobs')) { clearInterval(mcPoll); return; }
    if (document.hidden) return;
    mcTick++;
    if (mcRoomId) await mcRefreshRoom();
    if (mcTick % 2 && !(mcData?.jobs || []).some(mcActive) && mcRoomId) return;
    try {
      const data = await api('/api/multicam'); mcData = data;
      const open = [...document.querySelectorAll('.mc-log[open]')].map(d => d.closest('[data-mc-job]').dataset.mcJob);
      $('#mc-jobs').innerHTML = mcJobs(data);
      open.forEach(id => { const d = document.querySelector(`[data-mc-job="${id}"] .mc-log`); if (d) d.open = true; });
      const drafts = $('.mc-joinlist');
      if (drafts && !mcRoomId) { const list = data.jobs.filter(j => j.status === 'draft'); drafts.innerHTML = `<h3>Edits waiting for files</h3>${list.map(mcDraftCard).join('')}`; }
      icons();
    } catch {}
  }, 2000);
  if (mcRoom) mcPaint(true);
}

window.addEventListener('beforeunload', e => { if ([...mcUp.values()].some(x => !x.cancelled && x.state !== 'error')) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { mcWakeSync(); if (mcRoomId && currentPage === 'multicam') mcRefreshRoom(); } });

/* ============================================================
   FUNNY EDIT, DESTINATIONS & CLIP DRAWER
   ============================================================ */
async function openEditTool(id) {
  let clip = records.find(r => r.id === id);
  if (!clip) [clip] = await api('/api/clips?only=' + encodeURIComponent(id) + '&limit=1');
  if (!clip) return;
  const url = '/api/preview/' + encodeURIComponent(id);
  $('#editor-title').textContent = 'Funny edit';
  $('#editor-body').innerHTML = `<p class="editor-name">${esc(agendaTitle(clip.name))}</p>
 <div class="edit-stage"><video id="edit-video" src="${url}?video=true" poster="${url}" playsinline preload="auto"></video><canvas id="edit-canvas" aria-label="Video frame. Drag a box around the person to follow."></canvas></div>
 <div class="edit-transport"><button type="button" class="icon-button" id="edit-play" aria-label="Play">${icon('play')}</button><input type="range" id="edit-seek" min="0" max="${clip.duration}" step="0.033" value="0" aria-label="Position in clip"><span id="edit-time" class="help">0:00.0</span></div>
 <p class="help" id="edit-hint" role="status">Pause on the moment, then drag a box around someone’s head or tap a dashed face box.</p>
 <form id="edit-form">
 <fieldset class="field edit-effects"><legend>Effects</legend>
 ${[['arrow', 'Arrow', true], ['circle', 'Circle', true], ['spotlight', 'Spotlight', false], ['zoom', 'Zoom punch-in', false]].map(([v, l, on]) => `<label><input type="checkbox" name="effects" value="${v}" ${on ? 'checked' : ''}>${l}</label>`).join('')}
 </fieldset>
 <label class="field">Label<input name="label" maxlength="40" placeholder="e.g. this guy"></label>
 <label class="field">Duration<select name="effect_length"><option value="3">3 seconds</option><option value="5" selected>5 seconds</option><option value="8">8 seconds</option><option value="12">12 seconds</option><option value="0">Until the end</option></select></label>
 <label class="toggle field"><span>Replace the original in the queue</span><input type="checkbox" name="replace" checked></label>
 <div class="drawer-actions"><button class="primary" type="submit" id="edit-render" disabled>${icon('spark')}Render edit</button><button class="button" type="button" data-open-clip="${clip.id}">Back</button></div>
 <progress id="edit-progress" max="1" value="0" hidden></progress>
 </form>`;
  const video = $('#edit-video'), canvas = $('#edit-canvas'), seek = $('#edit-seek'), hint = $('#edit-hint'), renderBtn = $('#edit-render'), play = $('#edit-play');
  let box = null, boxAt = 0, faces = [], drag = null, faceTimer;
  const rect = () => { const w = video.clientWidth, h = video.clientHeight, vw = video.videoWidth || 9, vh = video.videoHeight || 16; const s = Math.min(w / vw, h / vh); return { x: (w - vw * s) / 2, y: (h - vh * s) / 2, w: vw * s, h: vh * s }; };
  const toFrame = (px, py) => { const r = rect(); return { x: Math.min(1, Math.max(0, (px - r.x) / r.w)), y: Math.min(1, Math.max(0, (py - r.y) / r.h)) }; };
  function paint() {
    const dpr = window.devicePixelRatio || 1; canvas.width = video.clientWidth * dpr; canvas.height = video.clientHeight * dpr;
    const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); const r = rect();
    const outline = (b, style, dash) => { g.setLineDash(dash); g.lineWidth = 2.5; g.strokeStyle = style; g.strokeRect(r.x + b.x * r.w, r.y + b.y * r.h, b.w * r.w, b.h * r.h); };
    if (!box) faces.forEach(f => outline(f, 'rgba(255,255,255,.9)', [6, 5]));
    if (box) { g.fillStyle = 'rgba(164,52,33,.18)'; g.fillRect(r.x + box.x * r.w, r.y + box.y * r.h, box.w * r.w, box.h * r.h); outline(box, '#e8382b', []); }
  }
  function setBox(b) { box = b; boxAt = video.currentTime; renderBtn.disabled = !box; hint.textContent = box ? `Following from ${fmtTime(boxAt)}. Drag again to redo, or render.` : 'Pause on the moment, then drag a box around someone’s head.'; paint(); }
  async function findFaces() {
    faces = []; paint(); if (!video.paused) return;
    try { const t = video.currentTime; const data = await api(`/api/clips/${encodeURIComponent(id)}/faces?t=${t.toFixed(2)}`); if (Math.abs(video.currentTime - t) < .05 && video.paused) { faces = data.faces; if (!box && faces.length) hint.textContent = `${faces.length} face${faces.length === 1 ? '' : 's'} found. Tap one, or drag your own box.`; paint(); } } catch {}
  }
  const moved = () => { seek.value = video.currentTime; $('#edit-time').textContent = fmtTime(video.currentTime); if (box && Math.abs(video.currentTime - boxAt) > .04) setBox(null); };
  video.addEventListener('timeupdate', moved); video.addEventListener('seeked', () => { moved(); clearTimeout(faceTimer); faceTimer = setTimeout(findFaces, 250); });
  video.addEventListener('loadeddata', () => { paint(); findFaces(); });
  video.addEventListener('pause', () => { play.innerHTML = icon('play'); play.setAttribute('aria-label', 'Play'); findFaces(); });
  video.addEventListener('play', () => { play.innerHTML = icon('pause'); play.setAttribute('aria-label', 'Pause'); faces = []; setBox(null); });
  play.addEventListener('click', () => video.paused ? video.play() : video.pause());
  seek.addEventListener('input', () => { video.pause(); video.currentTime = Number(seek.value); });
  canvas.addEventListener('pointerdown', e => { video.pause(); const b = canvas.getBoundingClientRect(); drag = { start: toFrame(e.clientX - b.left, e.clientY - b.top) }; drag.end = drag.start; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => { if (!drag) return; const b = canvas.getBoundingClientRect(); drag.end = toFrame(e.clientX - b.left, e.clientY - b.top); const a = drag.start, z = drag.end; box = { x: Math.min(a.x, z.x), y: Math.min(a.y, z.y), w: Math.abs(z.x - a.x), h: Math.abs(z.y - a.y) }; paint(); });
  canvas.addEventListener('pointerup', () => {
    if (!drag) return; const a = drag.start, z = drag.end; drag = null; const r = rect();
    if (Math.abs(z.x - a.x) * r.w < 12 && Math.abs(z.y - a.y) * r.h < 12) {
      const hit = faces.find(f => a.x >= f.x && a.x <= f.x + f.w && a.y >= f.y && a.y <= f.y + f.h);
      if (hit) return setBox({ ...hit });
      const side = Math.min(r.w, r.h) * .18, w = side / r.w, h = side / r.h;
      return setBox({ x: Math.min(Math.max(0, a.x - w / 2), 1 - w), y: Math.min(Math.max(0, a.y - h / 2), 1 - h), w, h });
    }
    setBox({ x: Math.min(a.x, z.x), y: Math.min(a.y, z.y), w: Math.max(.02, Math.abs(z.x - a.x)), h: Math.max(.02, Math.abs(z.y - a.y)) });
  });
  $('#edit-form').addEventListener('submit', async e => {
    e.preventDefault(); const form = e.currentTarget; const effects = [...form.querySelectorAll('[name=effects]:checked')].map(x => x.value);
    if (!box) { toast('Mark the person first.', true); return; } if (!effects.length) { toast('Choose at least one effect.', true); return; }
    const progress = $('#edit-progress');
    await busy(e.submitter, async () => {
      const { id: editId } = await api(`/api/clips/${encodeURIComponent(id)}/edits`, 'POST', { start: boxAt, box: { x: box.x, y: box.y, w: Math.min(box.w, 1 - box.x), h: Math.min(box.h, 1 - box.y) }, effects, label: form.elements.label.value.trim(), length: Number(form.elements.effect_length.value), replace: form.elements.replace.checked });
      progress.hidden = false; hint.textContent = 'Tracking and rendering… saves automatically even if you close this.';
      for (;;) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        const status = await api('/api/edits/' + editId); progress.value = status.progress;
        if (status.status === 'done') { $('#editor').close(); toast('Edit saved to Footage.'); await refresh(true); return; }
        if (status.status === 'error') throw new Error(status.message);
        if (!$('#editor').open) return;
      }
    });
  });
  if (!$('#editor').open) $('#editor').showModal();
}

function clipTiming(clip) {
  const mode = clip.post_on ? 'date' : (clip.not_before || clip.not_after) ? 'window' : 'any';
  return `<section class="clip-timing"><h3>Type &amp; timing</h3>
 <label class="field">Clip type<select name="kind">${kindOptions(clip.own_kind || '', clip.set_kind || 'performance')}</select></label>
 <fieldset class="field choice" id="timing-choice"><legend>When should it post?</legend>
 <label><input type="radio" name="timing" value="any" ${mode === 'any' ? 'checked' : ''}><span><strong>Whenever it fits</strong>Mixed into the queue.</span></label>
 <label><input type="radio" name="timing" value="date" ${mode === 'date' ? 'checked' : ''}><span><strong>On a specific date</strong>Tied to a day.</span></label>
 <label><input type="radio" name="timing" value="window" ${mode === 'window' ? 'checked' : ''}><span><strong>Between two dates</strong>Stops after the window ends.</span></label></fieldset>
 <div class="timing-fields" data-timing="date" ${mode === 'date' ? '' : 'hidden'}><div class="form-row"><label class="field">Date<input type="date" name="post_on" value="${esc(clip.post_on || '')}" min="${localDateIso()}"></label><label class="field">Time (optional)<input type="time" name="post_at" value="${esc(clip.post_at || '')}"></label></div></div>
 <div class="timing-fields" data-timing="window" ${mode === 'window' ? '' : 'hidden'}><div class="form-row"><label class="field">Not before<input type="date" name="not_before" value="${esc(clip.not_before || '')}"></label><label class="field">Not after<input type="date" name="not_after" value="${esc(clip.not_after || '')}"></label></div></div>
 </section>`;
}

function clipHistory(clip) {
  const posts = clip.posts || [];
  return `<section class="clip-history"><h3>Posting history</h3>${posts.length ? `<ul>${posts.map(p => `<li>${laneTag(p.lane)} <span>${day(p.published_at)} · ${clock(p.published_at)}</span>${p.permalink ? ` <a href="${esc(p.permalink)}" target="_blank" rel="noopener">Open</a>` : ''}</li>`).join('')}</ul>` : '<p class="help">Not posted yet.</p>'}</section>`;
}

function inlinePlatformsShell(clipId) {
  return `<section class="inline-platforms" id="inline-platforms" data-clip-id="${esc(clipId)}">
    <div class="inline-platforms-head"><h3>Platforms</h3><span class="help" id="inline-platforms-note" style="margin:0">Loading…</span></div>
    <div class="inline-platforms-row" id="inline-platforms-row"></div>
  </section>`;
}

async function bindInlinePlatforms(clipId, onRefresh) {
  const box = $('#inline-platforms');
  if (!box || box.dataset.clipId !== String(clipId)) return;
  let clip;
  try {
    [clip] = await api('/api/clips?only=' + encodeURIComponent(clipId) + '&limit=1');
  } catch { box.hidden = true; return; }
  if (!clip || clip.status !== 'ready' || clip.disabled || clip.rebuilding) { box.hidden = true; return; }
  const ytLandscapeSkip = channelDetail('youtube').landscape_mode === 'skip';
  const ytOk = clip.duration > 0 && clip.duration <= 180 && (!ytLandscapeSkip || clip.width <= clip.height);
  const choices = [
    ['instagram', 'Instagram', true, !!state.account],
    ['youtube', 'YouTube', ytOk, !!state.youtube_connected],
    ['tiktok', 'TikTok', clip.duration >= 3 && clip.duration <= 600, !!state.tiktok_connected],
  ];
  const defaults = choices.filter(([, , ok, conn]) => ok && conn).map(([id]) => id);
  const selected = new Set(clip.destinations || defaults);
  const row = $('#inline-platforms-row'), note = $('#inline-platforms-note');
  if (!row) return;
  if (note) note.textContent = 'Select where this clip posts';
  row.innerHTML = choices.map(([id, label, ok, conn]) => {
    const dis = !ok;
    const title = !ok ? 'Duration ineligible for this platform' : !conn ? 'Not connected yet' : '';
    return `<label class="platform-pill${selected.has(id) ? ' active' : ''}${dis ? ' disabled' : ''}" ${title ? `title="${esc(title)}"` : ''}><input type="checkbox" name="inline_platform" value="${id}" ${selected.has(id) && ok ? 'checked' : ''} ${dis ? 'disabled' : ''}><span>${label}</span></label>`;
  }).join('') + `<button type="button" class="button small" id="inline-platforms-save" disabled>Save platforms</button>`;
  const saveBtn = $('#inline-platforms-save');
  const current = () => [...row.querySelectorAll('input[name="inline_platform"]:checked')].map(i => i.value);
  row.addEventListener('change', () => {
    row.querySelectorAll('.platform-pill').forEach(pill => pill.classList.toggle('active', !!pill.querySelector('input')?.checked));
    const now = current();
    const same = now.length === selected.size && now.every(id => selected.has(id));
    if (saveBtn) saveBtn.disabled = same || !now.length;
  });
  saveBtn?.addEventListener('click', () => busy(saveBtn, async () => {
    const destinations = current();
    if (!destinations.length) throw new Error('Choose at least one platform.');
    await api('/api/clips/' + encodeURIComponent(clipId) + '/destinations', 'POST', { destinations, action: 'queue' });
    toast('Platforms updated for this clip.');
    await refresh(true);
    if (onRefresh) await onRefresh();
  }));
}

async function chooseDestinations(clipId, action, platform, back) {
  const [clip] = await api('/api/clips?only=' + encodeURIComponent(clipId) + '&limit=1');
  if (!clip || clip.status !== 'ready' || clip.disabled || clip.rebuilding) throw new Error('Finish preparing this footage first.');
  const immediate = action === 'now';
  const ytLandscapeSkip = channelDetail('youtube').landscape_mode === 'skip';
  const ytOk = clip.duration > 0 && clip.duration <= 180 && (!ytLandscapeSkip || clip.width <= clip.height);
  const igReason = state.demo ? 'Unavailable in preview' : !state.account ? 'Instagram isn’t signed in' : state.settings.dry_run ? 'Turn off Dry run to post live' : '';
  const ytReason = !ytOk ? (clip.duration > 180 ? 'Over 3 min Shorts limit' : 'Horizontal clips skipped in YouTube settings') : !state.youtube_connected ? (channelStatus('youtube').state === 'reconnect' ? 'YouTube needs reconnecting' : 'YouTube isn’t signed in') : '';
  const ttReason = !(clip.duration >= 3 && clip.duration <= 600) ? 'Needs 3s–10m video' : !state.tiktok_connected ? (channelStatus('tiktok').state === 'reconnect' ? 'TikTok needs reconnecting' : 'TikTok isn’t connected') : '';
  const choices = [
    ['instagram', 'Instagram grid', true, !!state.account && !state.settings.dry_run, igReason],
    ['youtube', 'YouTube Short', ytOk, state.youtube_connected, ytReason],
    ['tiktok', 'TikTok', clip.duration >= 3 && clip.duration <= 600, state.tiktok_connected, ttReason],
  ];
  const defaults = choices.filter(([, , eligible, connected]) => eligible && connected).map(([id]) => id);
  const selected = immediate ? (platform ? [platform] : defaults) : clip.destinations || defaults;
  const body = $('#editor-body'), dialog = $('#editor');
  $('#editor-title').textContent = immediate ? 'Post now' : 'Choose destinations';
  body.innerHTML = `<p class="editor-name">${esc(agendaTitle(clip.name))}</p>
 <form id="publishing-form"><fieldset class="field publishing-choices"><legend>${immediate ? 'Choose one, several, or all platforms' : 'Platforms'}</legend>
 ${choices.map(([id, label, eligible, connected, reason]) => {
    const enabled = eligible && (!immediate || connected);
    const note = !eligible ? reason : immediate && !connected ? reason : !immediate && !connected ? 'Not connected yet' : '';
    return `<label class="toggle field"><span>${label}${note ? ` <small class="help" style="display:inline">· ${esc(note)}</small>` : ''}</span><input type="checkbox" name="platform" value="${id}" ${enabled && selected.includes(id) ? 'checked' : ''} ${enabled ? '' : 'disabled'}></label>`;
  }).join('')}</fieldset>
 <div class="drawer-actions"><button class="primary" type="submit">${immediate ? 'Send now' : 'Save destinations'}</button><button type="button" class="button" id="publishing-back">Back</button></div>
 </form>`;
  body.querySelector('#publishing-back').addEventListener('click', () => back ? back() : dialog.close());
  body.querySelector('#publishing-form').addEventListener('submit', e => {
    e.preventDefault();
    const destinations = new FormData(e.currentTarget).getAll('platform');
    busy(e.submitter, async () => {
      if (!destinations.length) throw new Error('Choose at least one platform.');
      const result = await api('/api/clips/' + encodeURIComponent(clipId) + '/destinations', 'POST', { destinations, action });
      dialog.close();
      if (immediate && result.tiktok_review_required) {
        await openTikTokReview(result.tiktok_id);
        toast('TikTok needs your approval. Other selected platforms are sending now.');
      } else {
        await refresh(true);
        toast(immediate ? 'Posting requested.' : 'Destinations saved.');
      }
    });
  });
  if (!dialog.open) dialog.showModal();
}

function clipDestinations(clip) {
  if (clip.status !== 'ready' || clip.disabled || clip.rebuilding) return '';
  const names = { instagram: 'Instagram', youtube: 'YouTube', tiktok: 'TikTok' };
  return `<section class="clip-destinations"><h3>Destinations</h3>
 <p class="help">${clip.destinations ? clip.destinations.map(id => names[id]).filter(Boolean).join(', ') : 'Uses connected platforms and automation defaults.'}</p>
 <div class="inline-actions" style="margin-top:8px"><button type="button" class="button small" data-route="queue" data-clip="${clip.id}">Choose destinations</button><button type="button" class="primary small" data-route="now" data-clip="${clip.id}">Post now…</button></div></section>`;
}

function clipSong(clip) {
  const st = !state.song_matching ? 'Audio matching needs Chromaprint. Name songs here to space them.' : clip.audio_state === 2 ? 'No usable audio in this clip.' : clip.audio_state === 0 ? 'Listening for repeats once prepared.' : clip.similar?.length ? '' : 'No other clip plays this song so far.';
  return `<section class="clip-song"><h3>Song</h3>
 <label class="field">Song name<input name="song" maxlength="120" value="${esc(clip.song || '')}" placeholder="Optional track title"></label>
 ${clip.similar?.length ? `<p class="help">Same song in ${clip.similar.length} other clip${clip.similar.length === 1 ? '' : 's'}.</p><ul class="similar-list">${clip.similar.map(m => `<li><button type="button" class="similar-clip" data-open-clip="${esc(m.id)}"><img src="/api/preview/${esc(m.id)}" alt="" loading="lazy"><span>${esc(agendaTitle(m.name))}</span><strong>${m.score}%</strong></button></li>`).join('')}</ul>` : clip.song_clips ? `<p class="help">Named the same as ${clip.song_clips} other clip${clip.song_clips === 1 ? '' : 's'}.</p>` : `<p class="help">${st}</p>`}
 </section>`;
}

/* Footage filmed on its side: Reelflow stands it up on arrival; these buttons put it right by hand. */
function clipTurn(clip) {
  if (clip.edit_of || clip.rebuilding) return clip.rebuilding ? '<p class="help clip-turn">Preparing the footage again…</p>' : '';
  const now = Number(clip.turn) || 0;
  const turnBy = d => (now + d + 360) % 360;
  return `<div class="clip-turn field"><span>Picture on its side?</span>
   <div class="clip-turn-buttons">
    <button type="button" class="button" data-clip-turn="${clip.id}" data-turn="${turnBy(270)}" title="Turn left">${icon('rotate-ccw')}Turn left</button>
    <button type="button" class="button" data-clip-turn="${clip.id}" data-turn="${turnBy(90)}" title="Turn right">${icon('rotate-cw')}Turn right</button>
    ${now ? `<button type="button" class="text-button" data-clip-turn="${clip.id}" data-turn="0">As filmed</button>` : ''}
   </div>
   <small class="help">${now ? `Turned ${now}° from how it was filmed. ` : ''}The clip is prepared again from the original; its caption and queue place stay.</small></div>
  <div class="clip-turn field"><span>Bars around the picture?</span>
   <div class="clip-turn-buttons">
    ${clip.crop ? `<button type="button" class="button" data-clip-bars="${clip.id}" data-bars="keep">${icon('maximize')}Show the whole frame</button>`
      : `<button type="button" class="button" data-clip-bars="${clip.id}" data-bars="cut">${icon('crop')}Cut bars away</button>`}
   </div>
   <small class="help">${clip.crop ? `Bars were cut away: only the picture inside them (${esc(clip.crop.split(':').slice(0, 2).join('×'))}) is posted.` : 'Cuts black or blurred bars off the top and bottom (or the sides), keeping only the real picture.'}</small></div>`;
}

async function openClip(id) {
  let clip = records.find(r => r.id === id);
  if (!clip) { [clip] = await api('/api/clips?only=' + encodeURIComponent(id) + '&limit=1'); }
  if (!clip) return;
  let coverOverride;
  $('#editor-title').textContent = 'Clip details';
  $('#editor-body').innerHTML = `${clipExport(clip)}<p class="editor-name">${esc(clip.name)}</p>${clip.cut ? `<div class="cut-detail">${cutLine(clip.cut)}</div>` : ''}
  <form id="clip-form">
   <label class="field">Caption<textarea name="caption" maxlength="2200" placeholder="Write a caption, or connect AI in Settings.">${esc(clip.caption)}</textarea></label>
   <div class="drawer-actions" style="margin-top:8px">
    <button class="primary" type="submit">Save footage</button>
    <button class="button" type="button" data-regenerate="${clip.id}" ${canRewrite(clip) ? '' : 'disabled'}>${icon('spark')}Rewrite</button>
    ${canRewrite(clip) && clip.status !== 'processing' ? `<button class="button" type="button" data-funny-edit="${clip.id}">${icon('edit')}Funny edit</button>` : ''}
   </div>
   ${clipDestinations(clip)}
   <label class="field" style="margin-top:16px">Facts &amp; context<textarea name="notes" maxlength="3000" placeholder="Venue, track, date, what’s happening…">${esc(clip.notes)}</textarea></label>
   ${canRewrite(clip) ? coverControls(clip) : ''}
   ${clipTiming(clip)}${clipSong(clip)}${clipHistory(clip)}
   <label class="toggle field"><span>Exclude this clip from future posting</span><input type="checkbox" name="disabled" ${clip.disabled ? 'checked' : ''}></label>
   ${clip.error ? `<p class="editor-error">${esc(clip.error)}</p>` : ''}
   ${clip.status === 'error' ? `<button type="button" class="button" data-retry-clip="${clip.id}">Retry preparation</button>` : ''}
   ${clipTurn(clip)}
  </form>`;
  icons();
  $('#clip-form').addEventListener('submit', async e => {
    e.preventDefault(); const form = e.currentTarget;
    await busy(e.submitter, async () => {
      const body = { notes: form.elements.notes.value, disabled: form.elements.disabled.checked, song: form.elements.song.value, kind: form.elements.kind.value };
      const timing = form.elements.timing.value;
      if (timing === 'date' && !form.elements.post_on.value) { toast('Choose a date, or pick “Whenever it fits”.', true); return; }
      Object.assign(body, { post_on: timing === 'date' ? form.elements.post_on.value : '', post_at: timing === 'date' ? form.elements.post_at.value : '', not_before: timing === 'window' ? form.elements.not_before.value : '', not_after: timing === 'window' ? form.elements.not_after.value : '' });
      if (form.elements.caption.value.trim()) body.caption = form.elements.caption.value.trim();
      if (coverOverride !== undefined) body.cover_manual_ms = coverOverride;
      await api('/api/clips/' + clip.id, 'PATCH', body);
      $('#editor').close(); toast('Footage updated.'); await refresh(true);
    });
  });
  const video = $('#editor .clip-export');
  if (video) {
    const label = $('#clip-export-size');
    const pick = $('#clip-cover-pick'), reset = $('#clip-cover-reset'), coverLabel = $('#clip-cover-label'), preview = $('#clip-cover-preview');
    const size = () => {
      if (video.videoWidth && label) label.textContent = `Export: ${video.videoWidth} × ${video.videoHeight}`;
      if (pick) pick.disabled = !Number.isFinite(video.duration);
    };
    preview?.addEventListener('error', () => { preview.hidden = true; });
    pick?.addEventListener('click', () => {
      video.pause();
      coverOverride = Math.max(0, Math.min(Math.floor(video.currentTime * 1000), Math.floor(Math.min(video.duration, clip.duration) * 1000) - 50));
      if (preview) preview.hidden = true;
      coverLabel.textContent = `Selected frame · ${(coverOverride / 1000).toFixed(2)}s · Save to apply`;
      reset.disabled = false;
    });
    reset?.addEventListener('click', () => {
      coverOverride = null;
      if (preview) preview.hidden = true;
      coverLabel.textContent = 'Use cover setting · Save to apply';
      reset.disabled = true;
    });
    video.addEventListener('loadedmetadata', size);
    size();
  }
  document.querySelectorAll('#timing-choice input').forEach(radio => radio.addEventListener('change', () => document.querySelectorAll('.timing-fields').forEach(el => { el.hidden = el.dataset.timing !== radio.value; })));
  if (!$('#editor').open) $('#editor').showModal();
}

/* ============================================================
   GLOBAL EVENT HANDLERS & LIFECYCLE
   ============================================================ */
$('#close-editor')?.addEventListener('click', () => { $('#editor video')?.pause(); $('#editor').close(); });
$('#editor')?.addEventListener('close', () => $('#editor video')?.pause());
$('#editor')?.addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); });
$('#desk-status-btn')?.addEventListener('click', () => { if (state) openDeskStatusSheet(); });
$('#pause-button')?.addEventListener('click', () => { if (state) openDeskStatusSheet(); });
$('#theme-toggle')?.addEventListener('click', () => setUiTheme(document.documentElement.dataset.ui === 'studio' ? 'classic' : 'studio'));
$('#logout')?.addEventListener('click', () => busy($('#logout'), async () => {
  if (state.demo) { toast('This is a local preview. No account is signed in.'); return; }
  await api('/api/logout', 'POST');
  selectedClips.clear(); selectMode = false; guidanceDraft = null; guidanceOpen = false; batchGuidance = ''; captionProgress = ''; state = null;
  showLogin();
}));
$('#login-form')?.addEventListener('submit', async e => {
  e.preventDefault(); const form = e.currentTarget; $('#login-error').textContent = '';
  try { await api('/api/login', 'POST', { password: form.elements.password.value }); form.reset(); await start(); }
  catch (err) { $('#login-error').textContent = err.message; }
});

window.addEventListener('hashchange', () => {
  const dlg = $('#editor');
  if (dlg?.open) dlg.close();
  clearToast();
  offset = 0; filter = 'all';
  if (state) render().catch(e => toast(e.message, true));
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state && !$('#editor')?.open && !dragState && ['queue', 'instagram', 'library', 'activity', 'youtube', 'tiktok'].includes(currentPage)) {
    refresh(true).catch(() => {});
  }
});

document.addEventListener('click', async e => {
  const barsButton = e.target.closest?.('[data-clip-bars]');
  if (barsButton) {
    await busy(barsButton, async () => {
      const bars = barsButton.dataset.bars;
      await api('/api/clips/' + barsButton.dataset.clipBars + '/bars', 'POST', { bars });
      $('#editor').close();
      toast(bars === 'cut' ? 'Cutting the bars away. The clip will be ready again in a minute.' : 'Showing the whole frame again.');
      await refresh(true);
    });
    return;
  }
  const turnButton = e.target.closest?.('[data-clip-turn]');
  if (turnButton) {
    await busy(turnButton, async () => {
      const turn = Number(turnButton.dataset.turn);
      await api('/api/clips/' + turnButton.dataset.clipTurn + '/turn', 'POST', { turn });
      $('#editor').close();
      toast(turn ? `Turning the clip ${turn}°. It will be ready again in a minute.` : 'Putting the clip back as filmed.');
      await refresh(true);
    });
    return;
  }
  if (e.target.closest?.('[data-open-review]')) instagramView = 'review';
  if (e.target.closest?.('[data-open-yt-drafts]')) youtubeView = 'drafts';
  const settingsLink = e.target.closest?.('[data-settings-link]');
  if (settingsLink) { settingsTopic = settingsLink.dataset.settingsLink; return; }

  const tiktokTrigger = e.target.closest?.('[data-tiktok-review]');
  if (tiktokTrigger && !suppressClick) {
    e.stopPropagation();
    const id = tiktokTrigger.dataset.tiktokReview ? Number(tiktokTrigger.dataset.tiktokReview) : null;
    await openTikTokReview(id);
    return;
  }

  const scheduledVideo = e.target.closest?.('[data-schedule-youtube]');
  if (scheduledVideo && !suppressClick) {
    e.preventDefault(); e.stopPropagation();
    await openYoutubeJob(Number(scheduledVideo.dataset.scheduleYoutube));
    return;
  }

  // Whole clip card tap (opens clip or toggles selection in select mode)
  const clipCardEl = e.target.closest?.('[data-clip-card]');
  if (clipCardEl && !e.target.closest('.clip-select') && !suppressClick) {
    const id = clipCardEl.dataset.clipCard;
    if (selectMode || selectedClips.size > 0) {
      const box = clipCardEl.querySelector('[data-caption-select]');
      if (box && !box.disabled) {
        box.checked = !box.checked;
        box.dispatchEvent(new Event('change'));
        return;
      }
    }
    await openClip(id);
    return;
  }

  const target = e.target.closest?.('button');
  if (target) {
    if (target.dataset.channelPause) { await busy(target, () => toggleChannelPause(target.dataset.channelPause)); return; }
    if (target.dataset.instagramView) { instagramView = target.dataset.instagramView; offset = 0; await render(); return; }
    if (target.dataset.settingsTopic) { openSettingsTopic(target.dataset.settingsTopic); return; }
    if (target.hasAttribute('data-open-held')) { trayTab = 'held'; trayMobileOpen = true; queueView = 'arrange'; rerenderSchedule(); $('#tray-search')?.focus(); return; }
    if (target.hasAttribute('data-toggle-mobile-tray')) { trayMobileOpen = !trayMobileOpen; rerenderSchedule(); return; }
    if (target.dataset.queueView) { queueView = target.dataset.queueView; offset = 0; rerenderSchedule(); return; }
    if (target.dataset.route) {
      e.stopPropagation();
      await busy(target, async () => {
        const id = target.dataset.clip, caption = $('#clip-form textarea[name="caption"]');
        if (caption && caption.value.trim() !== caption.defaultValue.trim()) throw new Error('Save the caption before choosing destinations.');
        await chooseDestinations(id, target.dataset.route, target.dataset.platform, target.dataset.platform ? null : () => openClip(id));
      });
      return;
    }
    if (target.dataset.mcYoutube) { youtubeFocus = Number(target.dataset.mcYoutube); youtubeView = 'drafts'; youtubeOffset = 0; location.hash = 'youtube'; return; }
    if (target.dataset.mcJoin) { location.hash = 'multicam/' + target.dataset.mcJoin; return; }
    if (target.dataset.filter) { filter = target.dataset.filter; offset = 0; await render(); return; }
    if (target.dataset.batchAction && captionBatch) {
      await busy(target, async () => {
        captionBatch = await api(`/api/rewrite-batches/${captionBatch.id}/${target.dataset.batchAction}`, 'POST');
        captionProgress = describeBatch(captionBatch); captionControls();
        if (captionBatch.status === 'running') watchBatch(); else if (currentPage === 'library') await refresh(true);
      });
      return;
    }
    if (target.dataset.mcRedo) { openMcRedo(target.dataset.mcRedo); return; }
    if (target.dataset.mcRecut) {
      await busy(target, async () => {
        await api(`/api/multicam/jobs/${target.dataset.mcRecut}/redo`, 'POST', {});
        toast('Cutting it again with what your posts have shown works. The new clips replace these, keeping captions and queue places.');
        await render();
      });
      return;
    }
    if (target.dataset.mcAction) {
      const action = target.dataset.mcAction;
      if (action === 'delete' && !confirm('Delete this edit and its files? Clips already in the library stay.')) return;
      if (action === 'free' && !confirm('Clear this edit’s camera and audio files to free up space? You can still reopen it and add them again later.')) return;
      await busy(target, async () => {
        await api(`/api/multicam/jobs/${target.dataset.id}/${action}`, 'POST');
        toast({ cancel: 'Cancelling the edit.', retry: 'Edit queued again.', delete: 'Edit deleted.', free: 'Camera files cleared.',
          reopen: 'Edit reopened. Add the files, then start it: the new clips replace the earlier ones.' }[action]);
        if (action === 'reopen') { mcLeave(true); location.hash = 'multicam/' + target.dataset.id; }
        await render();
      });
      return;
    }
    if (target.dataset.libraryView) { libraryView = target.dataset.libraryView; offset = 0; await render(); return; }
    if (target.dataset.openClip) { await openClip(target.dataset.openClip); return; }
    if (target.dataset.funnyEdit) { await openEditTool(target.dataset.funnyEdit); return; }
    if (target.dataset.createShort) {
      await busy(target, async () => {
        const result = await api('/api/youtube/shorts', 'POST', { clip_id: target.dataset.createShort });
        $('#editor').close();
        await openYoutubeJob(result.id);
      });
      return;
    }
    if (target.dataset.job) { e.stopPropagation(); await openJob(target.dataset.job); return; }
    if (target.dataset.clip) { e.stopPropagation(); await openClip(target.dataset.clip); return; }
    if (target.dataset.retryClip) { await busy(target, async () => { await api('/api/clips/' + target.dataset.retryClip + '/retry', 'POST'); $('#editor').close(); toast('Preparation retry queued.'); await refresh(true); }); return; }
    if (target.dataset.regenerate) { if (captionBusy) { toast('Wait for the caption operation to finish.'); return; } await busy(target, async () => { await rewriteCaption(target.dataset.regenerate); $('#editor').close(); toast('Fresh caption ready.'); await refresh(true); }); return; }
    if (target.dataset.postNow) {
      const caption = $('#job-form textarea[name="caption"]');
      if (caption && caption.value.trim() !== caption.defaultValue.trim()) { toast('Save your caption changes before posting.', true); return; }
      await busy(target, async () => {
        let job = records.find(j => j.id === Number(target.dataset.postNow));
        if (!job) job = await api('/api/jobs/' + Number(target.dataset.postNow));
        if (job?.lane === 'main') { await chooseDestinations(job.clip_id, 'now', 'instagram', () => openJob(job.id)); return; }
        if (!confirm('Post this Trial Reel to Instagram now?')) return;
        await api('/api/jobs/' + target.dataset.postNow + '/post-now', 'POST');
        toast('Trial Reel post requested.');
        $('#editor').close(); await refresh(true);
      });
      return;
    }
    if (target.dataset.jobAction) {
      await busy(target, async () => {
        await api('/api/jobs/' + target.dataset.id + '/action', 'POST', { action: target.dataset.jobAction, media_id: $('#resolved-media-id')?.value || '' });
        $('#editor').close();
        if (target.dataset.jobAction === 'confirm_removed') { location.hash = 'instagram'; await render(); toast('Reel requeued for review.'); }
        else toast('Post updated.');
        await refresh(true);
      });
      return;
    }
    const a = target.dataset.action;
    if (a) {
      if (a === 'toggle-select') {
        selectMode = !selectMode;
        if (!selectMode && !captionBusy) { selectedClips.clear(); batchGuidance = ''; }
        rerenderLibrary();
        return;
      }
      if (a === 'unblock-trials') { await busy(target, async () => { const r = await api('/api/trials/unblock', 'POST'); toast(`Trial Reels resumed. ${r.requeued} queued again.`); await refresh(true); }); return; }
      if (a === 'suggest-tags') { await busy(target, async () => { const { hashtags } = await api('/api/hashtags/suggest', 'POST', { count: Number($('#suggest-count')?.value || 12) }); tagSuggestions = hashtags; renderSuggestions(); if (!hashtags.length) $('#tag-suggestions').innerHTML = '<p class="help">No new suggestions. Add more context about the account.</p>'; }); return; }
      if (a === 'select-clips' || a === 'clear-clips') {
        if (captionBusy) return;
        if (a === 'clear-clips') { selectedClips.clear(); batchGuidance = ''; selectMode = false; rerenderLibrary(); return; }
        records.filter(canRewrite).forEach(clip => selectedClips.set(clip.id, clip.name));
        captionControls(); return;
      }
      if (a === 'select-all-clips' || a === 'rebuild-clips') {
        if (captionBusy) return;
        captionBusy = true; captionControls();
        try {
          if (a === 'select-all-clips') {
            const clips = await api('/api/clips/caption-selection');
            selectedClips.clear();
            clips.forEach(clip => selectedClips.set(clip.id, clip.name));
            if (!clips.length) toast('No prepared clips are ready to rewrite yet.');
          } else {
            const { count } = await api('/api/clips/rebuild', 'POST');
            selectedClips.clear(); captionProgress = '';
            toast(count ? `Queued ${count} video${count === 1 ? '' : 's'} to rebuild.` : 'No videos to rebuild.');
            await refresh(true);
          }
        } catch (err) { toast(err.message, true); }
        finally { captionBusy = false; captionControls(); }
        return;
      }
      if (a === 'regenerate-clips') { await regenerateSelected(); return; }
      if (a === 'retry-view') { await render(); return; }
      if (a === 'upload') { chooseUpload(); return; }
      if (a === 'next' || a === 'previous') { offset = Math.max(0, offset + (a === 'next' ? 50 : -50)); await render(); return; }
      await busy(target, async () => {
        if (a === 'scan') { const r = await api('/api/scan', 'POST'); toast(r.message); }
        if (a === 'scan-songs') { const r = await api('/api/songs/scan', 'POST'); toast(r.message); }
        if (a === 'rebuild-schedule') { await api('/api/schedule/rebuild', 'POST'); await refresh(true); toast('Queue rebuilt across connected platforms.'); }
        if (a === 'sync-youtube-inline') {
          const r = await api('/api/youtube/sync-grid', 'POST');
          await refresh(true);
          toast(r.linked ? `${r.linked} YouTube Short${r.linked === 1 ? '' : 's'} linked to Instagram Grid Reels.` : 'Synced YouTube with Grid Reels.');
        }
        if (a === 'sync-tiktok-inline') {
          const r = await api('/api/tiktok/sync-grid', 'POST');
          await refresh(true);
          const n = (r.linked || 0) + (r.waiting || 0);
          toast(n ? `${n} TikTok post${n === 1 ? '' : 's'} linked to Instagram Grid Reels.` : 'Synced TikTok with Grid Reels.');
        }
        if (a === 'notify') { const r = await api('/api/notifications/test', 'POST'); toast(r.message); }
        if (a === 'disconnect') { await api('/api/account/disconnect', 'POST'); await refresh(); toast('Account disconnected; posting paused.'); }
        if (a === 'models') {
          const fields = $('#settings-form').elements;
          const custom = fields.caption_provider_mode.value === 'custom';
          const base_url = fields.caption_provider_base.value.trim().replace(/\/+$/, '');
          const ai_key = fields.ai_key.value;
          const providerChanged = custom !== state.ai_provider.custom || (custom && (base_url !== state.ai_provider.base_url || ai_key));
          if (providerChanged) {
            await api('/api/ai/provider', 'PUT', { custom, base_url, key: custom ? ai_key : '' });
            await loadState();
          } else if (!custom && ai_key) {
            await api('/api/keys', 'POST', { ai_key, ntfy_token: '' });
            await loadState();
          }
          loadedModels = await api('/api/models');
          if (!loadedModels.length) { toast('The provider returned no models. Enter a model ID manually.'); return; }
          renderModelPicker('');
          toast(`${loadedModels.length} models loaded. Tap one to select.`);
        }
      });
      return;
    }
  }

  // Whole-row click for agenda & channel rows
  const rowOpen = e.target.closest?.('[data-row-open]');
  if (rowOpen && !e.target.closest('a, button') && !suppressClick) {
    const [kind, id] = rowOpen.dataset.rowOpen.split(':');
    if (kind === 'job') await openJob(Number(id));
    else if (kind === 'youtube') await openYoutubeJob(Number(id));
    else if (kind === 'tiktok') await openTikTokReview(Number(id));
  }
});

async function start() {
  try {
    await loadState();
    $('#login').hidden = true;
    $('#shell').hidden = false;
    await render();
    resumeBatchWatch();
  } catch (e) {
    if (!state) showLogin(); else toast(e.message, true);
  }
}

async function resumeBatchWatch() {
  try {
    const { batch } = await api('/api/rewrite-batches/latest');
    if (batch && ['running', 'paused'].includes(batch.status)) { captionBatch = batch; watchBatch(); }
  } catch {}
}

icons();
start();

setInterval(() => {
  if (document.hidden || !state || $('#editor')?.open || dragState) return;
  if (currentPage === 'queue' && scheduleDraft) return;
  if (currentPage === 'library' && (captionBusy || guidanceDraft !== null || selectMode || selectedClips.size > 0 || libraryQuery.trim() ||
    $('#caption-guidance')?.contains(document.activeElement) || $('#caption-selection')?.contains(document.activeElement))) return;
  if (currentPage === 'youtube' && $('#content')?.contains(document.activeElement)) return;
  if (['queue', 'instagram', 'library', 'activity', 'youtube', 'tiktok'].includes(currentPage)) refresh(true).catch(() => {});
}, 30000);

window.addEventListener('unhandledrejection', event => {
  event.preventDefault();
  toast(event.reason?.message || 'The request could not finish. Check the connection and try again.', true);
});

document.addEventListener('click', e => {
  const link = e.target.closest?.('a[href^="/auth/"]');
  if (!link || !state) return;
  if (state.demo) { e.preventDefault(); toast('Connect accounts in the Docker deployment. Local preview does not store credentials.', true); }
  else if (link.getAttribute('href').includes('instagram') && !state.meta_configured) { e.preventDefault(); toast('Set META_APP_ID, META_APP_SECRET and PUBLIC_URL in compose.yaml, then restart Docker.', true); }
});
