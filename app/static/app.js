'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={camera:'M3 7h3l2-3h8l2 3h3v13H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8',list:'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',film:'M4 3h16v18H4zM4 7h16M4 17h16M8 3v4M16 3v4M8 17v4M16 17v4',check:'m5 12 4 4L19 6',chart:'M4 20V4M4 20h17M8 16v-4M13 16V8M18 16V5',activity:'M2 12h4l3-8 5 16 3-8h5',settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M10 2h4l1 3 3 1 3 2-1 4 1 4-3 2-3 1-1 3h-4l-1-3-3-1-3-2 1-4-1-4 3-2 3-1z',pause:'M8 5v14M16 5v14',play:'m8 4 12 8-12 8z',plus:'M12 4v16M4 12h16',upload:'M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5',arrow:'M4 12h16m-6-6 6 6-6 6',refresh:'M20 7a9 9 0 1 0 1 8M20 2v5h-5',x:'M6 6l12 12M18 6 6 18',edit:'m4 16 12-12 4 4L8 20H4zM13 7l4 4',instagram:'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M17 7h.01',clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2',spark:'m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',external:'M14 3h7v7M21 3 10 14M10 3H3v18h18v-7'};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]||paths.film}"/></svg>`;
function icons(){document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));}
let state, currentPage='', filter='all', libraryView='all', setsOpen=false, offset=0, toastTimer, toastTarget, records=[], renderVersion=0, queueView='agenda', scheduleFilter='all', scheduleDraft=null, renderedPage='', libraryToolsOpen=false;
const selectedClips=new Map();
let guidanceDraft=null, guidanceOpen=false, batchGuidance='', captionBusy=false, captionProgress='', captionFailed=false;
let instagramView='upcoming', youtubeData, youtubeView='queue', youtubeOffset=0, youtubeFocus=null, tiktokView='queue', tiktokOffset=0;
const titles={queue:'Schedule',instagram:'Instagram',youtube:'YouTube',tiktok:'TikTok',multicam:'Multicam',library:'Footage library',history:'Published',insights:'Audience & voice',activity:'Activity log',settings:'Settings',connections:'Connections','connect-youtube':'Connections','connect-tiktok':'Connections'};
async function api(path, method='GET', data){
 const headers={}; if(state?.csrf)headers['X-CSRF-Token']=state.csrf;
 if(data && !(data instanceof FormData))headers['Content-Type']='application/json';
 const response=await fetch(path,{method,headers,body:data?(data instanceof FormData?data:JSON.stringify(data)):undefined});
 let body;try{body=await response.json();}catch{body={detail:response.status===524||response.status===504?`The request timed out on the way to Reelflow (HTTP ${response.status}).`:`The server returned an unexpected response (HTTP ${response.status}).`};}
 if(!response.ok){if(response.status===401&&path!='/api/login')showLogin();throw new Error(typeof body.detail==='string'?body.detail:'Check the values and try again.');}return body;
}
async function rewriteCaption(id,instructions){
 let result=await api('/api/clips/'+encodeURIComponent(id)+'/regenerate','POST',instructions?{instructions}:undefined);
 // Slow models finish in the background so a proxy timeout cannot cut the request off.
 for(let waited=0;result.pending;waited+=3){
  if(waited>600)throw new Error('The caption model is taking longer than 10 minutes. Check Activity, then retry.');
  await new Promise(resolve=>setTimeout(resolve,3000));
  result=await api('/api/rewrites/'+encodeURIComponent(result.token));
 }
 if(typeof result.caption!=='string')throw new Error('The server did not return a caption.');
 return result.caption;
}
function toast(message,error=false){const el=$('#editor').open?$('#editor-feedback'):$('#toast');if(toastTarget&&toastTarget!==el)toastTarget.hidden=true;toastTarget=el;el.textContent=message;el.className=error?'error':'';el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,error?9000:5000);}
function date(ts,options={}){return ts?new Intl.DateTimeFormat('en-AU',{timeZone:state?.settings.timezone||'Australia/Perth',...options}).format(new Date(ts*1000)):'Not scheduled';}
function day(ts){return date(ts,{weekday:'short',day:'numeric',month:'short'});}
function clock(ts){return date(ts,{hour:'2-digit',minute:'2-digit',hour12:false});}
const badge=(text,cls='')=>`<span class="badge ${cls}">${esc(text)}</span>`;
const laneTag=lane=>`<span class="lane ${lane}">${lane==='main'?'Grid Reel':'Trial Reel'}</span>`;
const header=(title,desc,actions='')=>`<div class="page-heading"><div><h1>${title}</h1><p>${desc}</p></div><div class="heading-actions">${actions}</div></div>`;
const uploadButton=`<button class="primary" data-action="upload">${icon('plus')}Add footage</button>`;
const empty=(title,body,action='',ico='film')=>`<div class="empty-state">${icon(ico)}<h2>${title}</h2><p>${body}</p>${action}</div>`;
const pager=length=>`<div class="pager"><button class="button small" data-action="previous" ${offset===0?'disabled':''}>Previous</button><span>${offset+1}–${offset+length}</span><button class="button small" data-action="next" ${length<50?'disabled':''}>Next</button></div>`;
function showLogin(){$('#shell').hidden=true;$('#login').hidden=false;$('#login input').focus();}
async function loadState(){state=await api('/api/state');$('#brand-label').textContent=state.settings.brand_name;$('.avatar').textContent=state.settings.brand_name.slice(0,1).toUpperCase();const accountLabel=$('#account-label');accountLabel.textContent=state.account?'@'+state.account.username:'Your workspace';accountLabel.title=accountLabel.textContent;$('#mode-badge').textContent=state.demo?'Local preview':state.settings.dry_run?'Dry run':'Live publishing';$('#mode-badge').className='badge '+(state.settings.dry_run?'':'green');$('#pause-button').innerHTML=icon(state.settings.paused?'play':'pause')+(state.settings.paused?'Resume Instagram':'Pause Instagram');$('#timezone-label').textContent=state.settings.timezone;$('#nav-multicam').hidden=!state.settings.multicam_enabled;const alive=state.heartbeat&&Date.now()/1000-Number(state.heartbeat)<180;$('#worker-label').textContent=alive?'Worker is running':'Worker is offline';$('.worker-indicator').className='worker-indicator'+(alive?' online':'');}
async function refresh(){await loadState();if(!$('#editor').open)await render();}
async function render(){
 const version=++renderVersion;
 const route=location.hash.slice(1)||'queue';
 const page=Object.hasOwn(titles,route)?route:'queue';
 const changed=page!==currentPage;
 currentPage=page;
 const content=$('#content');
 document.querySelectorAll('.sidebar nav a').forEach(link=>{
  const active=(link.dataset.views||link.dataset.page).split(' ').includes(page);
  link.classList.toggle('active',active);
  if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
 });
 $('#breadcrumb').textContent=['instagram','youtube','tiktok'].includes(page)?'Channels':titles[page];
 $('#mode-badge').hidden=page!=='queue'&&page!=='instagram';
 $('#pause-button').hidden=page!=='queue'&&page!=='instagram';
 document.title=titles[page]+' — Reelflow';
 if(changed){
  renderedPage='';
  records=[];
  content.innerHTML=pageFrame(page,header(titles[page],'')+'<p class="loading" role="status">Loading…</p>');
  content.setAttribute('aria-busy','true');
  window.scrollTo?.(0,0);
 }
 try{
  await renderPage(page,version);
  if(version===renderVersion&&changed)content.focus({preventScroll:true});
 }catch(error){
  if(version!==renderVersion||$('#shell').hidden)return;
  if(renderedPage===page){
   toast('Could not refresh '+titles[page]+'. '+error.message,true);
   return;
  }
  content.innerHTML=pageFrame(page,header(titles[page],'')+
   empty('Couldn’t load '+titles[page],esc(error.message),'<button type="button" class="button" data-action="retry-view">Try again</button>','refresh'));
  if(changed)content.focus({preventScroll:true});
 }finally{
  if(version===renderVersion)content.removeAttribute('aria-busy');
 }
}
function pageFrame(page,html){
 const channels=[['instagram','Instagram'],['youtube','YouTube'],['tiktok','TikTok']];
 const logs=[['history','Published'],['insights','Audience & voice'],['activity','Activity log']];
 const settingsViews=['settings','connections','connect-youtube','connect-tiktok'];
 const subnav=channels.some(([id])=>id===page)?['Channels',channels]:logs.some(([id])=>id===page)?['Records',logs]:
  settingsViews.includes(page)?['Settings',[['settings','Workspace'],['connections','Connections']]]:null;
 if(!subnav)return html;
 const [label,links]=subnav;
 return `<nav class="workspace-tabs" aria-label="${label}">${links.map(([id,name])=>`<a href="#${id}" ${(id===page||(id==='connections'&&page.startsWith('connect-')))?'aria-current="page"':''}>${name}</a>`).join('')}</nav>`+html;
}
async function renderPage(page,version){
 const youtubePage=page==='youtube';
 const youtubeSettings=page==='connect-youtube';
 const s=state.settings;
 let html='', nextRecords=[];
 if(page==='queue'){
  const calendar=await api('/api/schedule');
  if(version!==renderVersion)return;
  nextRecords=calendar.days.flatMap(d=>[...d.main,...d.trial]);
  html=scheduleWorkspace(calendar);
 }
 if(page==='instagram'){
  nextRecords=await api(`/api/jobs?status=${instagramView}&lane=${filter==='all'?'':filter}&offset=${offset}&limit=50`);
  if(version!==renderVersion)return;
  const filters=[['all','All Reels'],['main','Grid'],['trial','Trials']];
  html=channelHeader('Instagram','instagram','');
  if(s.trials_blocked)html+=`<aside class="notice trial-blocked"><p><strong>Trial Reels need attention.</strong> ${esc(s.trials_blocked)}</p><button type="button" class="button small" data-action="unblock-trials">Try again</button></aside>`;
  html+=channelQueueHeader('instagram',instagramView,[['upcoming','Queue'],['review','Review'],['scheduled','Scheduled'],['published','History'],['rejected','Rejected']]);
  html+=`<div class="channel-subfilter"><label>Reel type <select id="instagram-lane">${filters.map(([id,label])=>`<option value="${id}" ${filter===id?'selected':''}>${label}</option>`).join('')}</select></label></div>`;
  html+=nextRecords.length?nextRecords.map(jobRow).join('')+pager(nextRecords.length):
   instagramView==='upcoming'?setupStages():empty('Nothing in this view','Switch to Queue to see upcoming Reels.','','film');
 }
 if(page==='library'){
  const [clips,sets]=await Promise.all([api(`/api/clips?offset=${offset}&limit=50&view=${libraryView}`),api('/api/batches')]);
  if(version!==renderVersion)return;
  nextRecords=clips;
  html=header('Footage','',uploadButton);
  const rebuilding=state.rebuilding?`<p class="help">${state.rebuilding} exports rebuilding. <a href="#activity">See activity</a></p>`:'';
  html+=`<details id="library-tools" class="workspace-tools" ${libraryToolsOpen||selectedClips.size||captionBusy?'open':''}>
    <summary>Library tools${selectedClips.size?` <span class="badge">${selectedClips.size} selected</span>`:''}</summary>
    <div class="library-maintenance"><div class="inline-actions"><button class="button small" data-action="scan">${icon('refresh')}Scan folder</button><button type="button" class="button small" data-action="rebuild-clips">Rebuild exports</button></div>
    <p class="help">Watched folder <code>${esc(state.footage_path)}</code></p>${rebuilding}</div>
    ${captionTools()}${setsPanel(sets)}</details>`;
  html+=`<div class="list-filters tabs" role="group" aria-label="Filter footage">${[['all','All footage'],['unposted','Not posted yet'],['posted','Already posted'],['same_song','Same song'],['dated','Dated & windows'],['other','Talking & extras']].map(([x,label])=>`<button class="tab ${libraryView===x?'active':''}" data-library-view="${x}" aria-pressed="${libraryView===x}">${label}</button>`).join('')}</div>`;
  html+=nextRecords.length?`<div class="footage-grid">${nextRecords.map(clipCard).join('')}</div>`+pager(nextRecords.length):libraryView!=='all'?`<p class="empty-filter">${{unposted:'Every clip on this page has been posted at least once.',posted:'Nothing from the library has been posted yet.',same_song:'No repeated songs found yet. Reelflow listens to each prepared clip; matches appear here as they are found.',dated:'No clips have a date or posting window. Open a clip to set one.',other:'No talking, behind-the-scenes or promo clips yet. Choose the type when you upload, or open a clip to change it.'}[libraryView]}</p>`:empty('Start with the good stuff.','Set your watched folder in Docker, then drop in your clips. Or upload a few here to try the workflow.',uploadButton);
  html+=`<div id="drop-zone" class="drop-zone">${icon('upload')}<strong>Drop footage here</strong><p>MP4, MOV, M4V, MKV or WebM · up to 5 GB per input</p><button class="button small" data-action="upload">Browse files</button><p id="upload-progress" role="status"></p></div>`;
 }
 if(page==='history'){
  nextRecords=await api(`/api/jobs?status=${filter==='rejected'?'rejected':'published'}&offset=${offset}&limit=50`);html=header('Published','Instagram posting history.',`<div class="tabs"><button class="tab ${filter!=='rejected'?'active':''}" data-filter="all">Published</button><button class="tab ${filter==='rejected'?'active':''}" data-filter="rejected">Rejected</button></div>`);
  html+=nextRecords.length?nextRecords.map(jobRow).join('')+pager(nextRecords.length):empty(filter==='rejected'?'Nothing rejected.':'Your first Reel starts here.',filter==='rejected'?'Clips you reject from the queue will stay here for reference or restoration.':'Once a Reel publishes, its caption, destination and posting time will appear here.','<a class="button" href="#queue">See upcoming Reels</a>','check');
 }
 if(page==='activity'){
  nextRecords=await api(`/api/events?offset=${offset}&limit=50`);html=header('Activity log','');
  html+=nextRecords.length?nextRecords.map(r=>`<div class="log-row"><time>${day(r.at)}<br>${clock(r.at)}</time><span>${badge(r.level,r.level==='error'?'rust':r.level==='warning'?'rust':'')}</span><p>${esc(r.message)}${r.job_id?' · Post #'+r.job_id:''}</p></div>`).join('')+pager(nextRecords.length):empty('Quiet for now.','Your activity log fills automatically as footage arrives and the worker runs.','','activity');
 }
 if(page==='insights'){
  const data=await api('/api/insights');nextRecords=data.posts;html=header('Audience & voice','');
  html+=`<div class="insights-summary">${icon('spark')}<div><strong>${nextRecords.length?nextRecords.length+' recent posts in your voice reference':'Your account sets the tone.'}</strong><p>${esc(data.note)} Captions use recent posts, available engagement, three silent frames and your notes. No invented crowd, track or venue claims.</p></div>${badge(state.metric_samples+' mature samples',state.metric_samples?'green':'')}</div>`;
  html+=nextRecords.length?`<div class="table-wrap"><table><thead><tr><th>Post / caption</th><th>Date</th><th>Views</th><th>Reach</th><th>Likes</th><th>Saves</th><th>Shares</th></tr></thead><tbody>${nextRecords.map(r=>`<tr><td><span class="caption-cell">${esc(r.caption||'No caption')}${r.permalink?` <a href="${safeLink(r.permalink)}" target="_blank" rel="noopener noreferrer" aria-label="Open Instagram post">↗</a>`:''}</span>${r.metrics_error?'<span class="help">Insights unavailable; check permissions.</span>':''}</td><td>${day(r.timestamp)}</td>${['views','reach','likes','saves','shares'].map(k=>`<td>${r[k]===null?'—':Number(r[k]).toLocaleString()}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:empty('Let your past posts do the talking.','Connect Instagram in Settings. The next worker pass imports recent captions and available performance, so your next post sounds like you.','<a class="button" href="#settings">Connect Instagram</a>','instagram');
 }
 if(youtubePage){
  const data=await api(`/api/youtube?view=${youtubeView}&offset=${youtubeOffset}`);
  if(version!==renderVersion)return;
  youtubeData=data;
  html=youtubeWorkspace(data);
 }
 if(page==='tiktok'){
  const data=await api(`/api/tiktok/jobs?view=${tiktokView}&offset=${tiktokOffset}`);
  if(version!==renderVersion)return;
  html=tiktokWorkspace(data);
 }
 if(page==='settings')html=settingsView();
 if(['connections','connect-youtube','connect-tiktok'].includes(page)){
  if(youtubeSettings){
   const data=await api('/api/youtube');
   if(version!==renderVersion)return;
   youtubeData=data;
  }
  html=connectionWorkspace(page);
 }
 if(page==='multicam'){
  if(!s.multicam_enabled)html=header('Multicam editor','Turn it on in Settings to sync camera angles to a mix and cut a full edit plus social clips.')+empty('The multicam editor is off.','Turn it on under Settings → Multicam editor.',`<a href="#settings" class="button">Open Settings ${icon('arrow')}</a>`,'camera');
  else{const data=await api('/api/multicam');if(version!==renderVersion)return;mcData=data;html=multicamView(data);}
 }
 if(version!==renderVersion)return;
 records=nextRecords;renderedPage=page;
 $('#content').innerHTML=pageFrame(page,html);icons();bindForms();
 if(page==='tiktok'){
  $('#content').querySelectorAll('[data-tiktok-view]').forEach(button=>button.addEventListener('click',()=>{tiktokView=button.dataset.tiktokView;tiktokOffset=0;render().catch(e=>toast(e.message,true));}));
  $('#content').querySelectorAll('[data-tiktok-page]').forEach(button=>button.addEventListener('click',()=>{tiktokOffset=Math.max(0,tiktokOffset+(button.dataset.tiktokPage==='next'?50:-50));render().catch(e=>toast(e.message,true));}));
 }
 if(youtubePage||youtubeSettings){
  bindYoutube();
  if(youtubePage&&youtubeFocus){const id=youtubeFocus;youtubeFocus=null;await openYoutubeJob(id);}
 }
}
const youtubeOptions={
 visibility:[['private','Private'],['unlisted','Unlisted'],['public','Public']],
 category:[['22','People & Blogs'],['10','Music'],['24','Entertainment']],
};
const youtubeStates={draft:'Needs review',queued:'Scheduled',uploading:'Uploading',uploaded:'Uploaded',skipped:'Skipped',failed:'Needs attention',uncertain:'Check YouTube Studio',invalid:'File needs attention'};
const youtubeKind=kind=>kind==='short'?'Short':'Full set';
function youtubeSelect(name,label,options,current){
 return `<label class="field">${label}<select name="${name}">${options.map(([value,text])=>`<option value="${value}" ${current===value?'selected':''}>${text}</option>`).join('')}</select></label>`;
}
function youtubeToggle(name,label,checked,help=''){
 return `<label class="youtube-toggle"><span><strong>${label}</strong>${help?`<small>${help}</small>`:''}</span><input type="checkbox" name="${name}" ${checked?'checked':''}></label>`;
}
function youtubeNumber(name,label,value,max){
 return `<label class="field">${label}<input type="number" name="${name}" min="0" max="${max}" value="${value}" required></label>`;
}
function youtubeSetup(data){
 const account=data.account;
 return `<section class="youtube-panel" aria-labelledby="youtube-channel-title">
   <h2 id="youtube-channel-title">Account setup</h2>
   ${account?.error&&!data.connected?`<p class="editor-error">${esc(account.error)}</p>`:''}
   ${data.client_id?`<div class="inline-actions"><button type="button" class="button" data-yt-control="reconnect">${data.connected||account?.error?'Reconnect Google':'Sign in with Google'}</button>
     ${account?`<button type="button" class="button" data-yt-control="check-connection">Check connection</button>`:''}
     ${data.connected?`<button class="text-button" type="button" data-yt-control="disconnect">Disconnect</button>`:''}</div>`:''}
   <details id="youtube-connection" ${data.client_id?'':'open'}><summary>Google app credentials</summary>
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
     <label class="field">Client secret<input name="client_secret" type="password" maxlength="1000" autocomplete="new-password" ${data.client_id?'':'required'} placeholder="${data.client_id?'Leave blank to keep the saved secret':'Paste the secret from Google Cloud'}"></label>
     <div class="inline-actions"><button class="primary" type="submit">${data.connected?'Reconnect Google':'Save & connect Google'} ${icon('arrow')}</button>
     </div>
    </form>
   </details>
  </section>`;
}
function youtubePreferences(data){
 const p=data.preferences;
 return `<section class="youtube-panel" aria-labelledby="youtube-preferences-title">
 <details id="youtube-preferences"><summary id="youtube-preferences-title">Automation & defaults</summary>
 <form id="youtube-preferences-form">
  ${youtubeToggle('mirror_grid','Post every grid Reel as a Short too',p.mirror_grid,'Each Instagram grid Reel also goes out as a YouTube Short at the same time, with its caption. Move the Reel and the Short follows. Vertical and square clips up to 3 minutes only.')}
  ${youtubeToggle('auto_shorts','Create Short drafts automatically',p.auto_shorts,'Adds eligible square and vertical clips from the Footage library, including existing clips.')}
  ${youtubeToggle('auto_approve','Schedule new drafts automatically',p.auto_approve,'Applies to new folder sets and automatically added Shorts. Existing drafts still need review.')}
  <h3>Upload schedule</h3>
  <p class="help">Times use ${esc(data.timezone)}. Set a frequency to 0 to stop automatic uploads of that type.</p>
  <div class="form-row">${youtubeNumber('shorts_per_day','Shorts per day',p.shorts_per_day,10)}${youtubeNumber('short_hour','First Short hour',p.short_hour,23)}</div>
  <div class="form-row">${youtubeNumber('sets_every_days','Days between sets',p.sets_every_days,90)}${youtubeNumber('set_hour','Set upload hour',p.set_hour,23)}</div>
  <h3>Defaults for new drafts</h3>
  <div class="form-row">${youtubeSelect('visibility','Visibility',youtubeOptions.visibility,p.visibility)}${youtubeSelect('category','Category',youtubeOptions.category,p.category)}</div>
  ${youtubeToggle('made_for_kids','Made for kids',p.made_for_kids)}
  <label class="field">Description footer<textarea name="description_footer" rows="3" maxlength="2000" placeholder="Booking email, links or credits">${esc(p.description_footer)}</textarea></label>
  <button class="primary" type="submit">Save preferences</button>
 </form></details></section>`;
}
function channelPostRow({name,caption='',clipId=null,format,when,status,tone='',detail='',progress=null,actions}){
 return `<article class="channel-post">
  ${clipId?`<img src="/api/preview/${esc(clipId)}" alt="" loading="lazy">`:`<span class="channel-post-placeholder">${icon('film')}</span>`}
  <div class="channel-post-copy"><h3 title="${esc(name)}">${esc(agendaTitle(name))}</h3>
   <p><span>${format}</span>${caption?` · ${esc(caption)}`:''}</p>
   ${progress===null?'':`<progress max="100" value="${progress}" aria-label="Upload progress"></progress>`}</div>
  <div class="channel-post-time">${when?`<strong>${day(when)}</strong><span>${clock(when)}</span>`:'<span>Unscheduled</span>'}</div>
  <div class="channel-post-state">${badge(status,tone)}${detail?`<span>${esc(detail)}</span>`:''}</div>
  <div class="channel-post-actions">${actions||''}</div>
 </article>`;
}
function youtubeQueueRow(job){
 const when=job.uploaded_at||job.scheduled_at;
 const status=job.status==='queued'&&!job.scheduled_at?'Awaiting a slot':job.manual&&job.status==='queued'?'Upload requested':youtubeStates[job.status];
 return channelPostRow({
  name:job.title,caption:job.source_name,clipId:job.kind==='short'?job.source_key:null,format:youtubeKind(job.kind),when,status,
  tone:job.status==='uploaded'?'green':job.error?'rust':'',detail:job.actual_visibility||job.visibility,
  progress:job.status==='uploading'&&job.total_bytes?Math.round(100*job.uploaded_bytes/job.total_bytes):null,
  actions:`<button type="button" class="button small" data-youtube-job="${job.id}" aria-label="Review ${esc(job.title)}">${job.status==='uploaded'?'Details':'Review'}</button>`,
 });
}
function youtubeMirrorSummary(data){
 if(!data.connected)return '';
 if(!data.preferences.mirror_grid)return '<p class="help">Grid Reel mirroring is off. <a href="#connect-youtube">YouTube settings</a></p>';
 const counts=data.mirrors;
 const labels={
  linked:'following grid Reels',
  review:'have a YouTube draft or need attention',
  separate:'already have a separate YouTube entry',
  format:'need a square or vertical export up to 3 minutes',
  preparing:'are still preparing',
  missing:'have missing exports',
  excluded:'have YouTube unchecked in their destinations',
  awaiting_sync:'are waiting for an eligible export to sync',
 };
 const reasons=Object.entries(labels).filter(([key])=>counts[key]).map(([key,label])=>`${counts[key]} ${label}`);
 return `<div class="youtube-panel">
  <h3>Grid Reel mirroring</h3>
  <p class="help">${reasons.length?reasons.join(' · '):'No upcoming grid Reels to mirror.'}</p>
  <button type="button" class="button small" data-yt-control="sync-grid">Sync grid Reels</button>
 </div>`;
}
function youtubeWorkspace(data){
 const controls=`<button class="button" type="button" data-yt-control="build-shorts">Build Short drafts</button><button class="primary" type="button" data-yt-control="upload">${icon('plus')}Add full set</button>`;
 const tabs=[['queue','Queue'],['drafts','Review'],['scheduled','Scheduled'],['uploaded','History'],['skipped','Skipped']];
 const emptyCopy={
  queue:['No uploads in the queue','Add a finished set or open a square or vertical clip in the Footage library to create a Short.'],
  drafts:['Nothing to review','New drafts and uploads that need attention will appear here.'],
  scheduled:['No scheduled uploads','Approve a draft to give it a slot.'],
  uploaded:['No uploads yet','Finished uploads will appear here with their visibility and a link to YouTube Studio.'],
  skipped:['No skipped uploads','You can restore skipped drafts when you’re ready.'],
 }[youtubeView];
 return channelHeader('YouTube','youtube',controls)+`
   <section class="youtube-queue" aria-label="YouTube posts">
    ${channelQueueHeader('youtube',youtubeView,tabs)}
    ${(youtubeView==='scheduled'||youtubeView==='queue')?youtubeMirrorSummary(data):''}
    ${data.jobs.length?data.jobs.map(youtubeQueueRow).join(''):empty(emptyCopy[0],emptyCopy[1],youtubeView==='queue'?'<a class="button" href="#library">Open footage library</a>':'','film')}
    ${youtubeOffset||data.more?`<div class="pager"><button class="button small" data-yt-control="previous" ${youtubeOffset?'':'disabled'}>Previous</button><span>${youtubeOffset+1}–${youtubeOffset+data.jobs.length}</span><button class="button small" data-yt-control="next" ${data.more?'':'disabled'}>Next</button></div>`:''}
   </section>
`;
}
function youtubeEditForm(job){
 const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone;
 const localTime=job.pinned&&job.scheduled_at?new Date((job.scheduled_at*1000)-new Date(job.scheduled_at*1000).getTimezoneOffset()*60000).toISOString().slice(0,16):'';
 return `<form id="youtube-edit">
 <label class="field">Title<input name="title" value="${esc(job.title)}" required maxlength="100"></label>
 <label class="field">Description<textarea name="description" rows="4" maxlength="5000">${esc(job.description)}</textarea></label>
 <div class="form-row">${youtubeSelect('visibility','Visibility',youtubeOptions.visibility,job.visibility)}${youtubeSelect('category','Category',youtubeOptions.category,job.category)}</div>
 ${youtubeToggle('made_for_kids','Made for kids',job.made_for_kids)}
 <label class="field">Choose upload time <span>Optional · ${esc(timezone)}. Leave blank to use the automatic schedule.</span><input type="datetime-local" name="scheduled_at" value="${localTime}"></label>
 <button class="primary" type="submit">Save details</button>
 </form>`;
}
function youtubeJobActions(job){
 const button=(action,label,style='button')=>`<button type="button" class="${style}" data-yt-job-action="${action}">${label}</button>`;
 if(job.status==='draft'||job.status==='queued'){
  return `<div class="inline-actions">${job.status==='draft'?button('approve','Approve for schedule'):button('hold','Hold for review')}
   ${youtubeData.connected?button('upload_now',job.kind==='short'?'Post now…':'Upload now'):''}${button('skip','Skip')}</div>`;
 }
 if(job.status==='invalid')return button('skip','Dismiss');
 if(job.status==='skipped'&&!job.error)return button('restore','Restore draft');
 if(job.status==='failed'||job.status==='uncertain'){
  return `${job.status==='failed'?button('retry','Retry upload'):''}
   ${job.saved_session||job.status==='uncertain'?`<details class="youtube-recovery"><summary>Resolve in YouTube Studio</summary>
    <p class="help">Open YouTube Studio and check whether the video arrived before resetting the upload.</p>
    <a class="button small" href="https://studio.youtube.com/" target="_blank" rel="noopener noreferrer">Open Studio ${icon('external')}</a>
    <label class="field">Video ID if found<input id="youtube-video-id" maxlength="11" pattern="[A-Za-z0-9_-]{11}"></label>
    <div class="inline-actions">${button('confirm_uploaded','Mark as uploaded')}${button('confirm_absent','I checked. Create a new draft.')}</div></details>`:''}`;
 }
 return '';
}
async function openYoutubeJob(id){
 const job=await api('/api/youtube/jobs/'+Number(id));
 if(currentPage!=='youtube')return;
 const dialog=$('#editor');
 $('#editor-title').textContent=youtubeKind(job.kind)+' details';
 const editable=['draft','queued','failed'].includes(job.status)&&!job.saved_session;
 const link=job.video_id?`<a class="button" href="https://studio.youtube.com/video/${encodeURIComponent(job.video_id)}/edit" target="_blank" rel="noopener noreferrer">Open in YouTube Studio ${icon('external')}</a>`:'';
 const when=job.uploaded_at||job.scheduled_at;
 $('#editor-body').innerHTML=`${job.status!=='invalid'?`<video class="editor-video" src="/api/youtube/jobs/${job.id}/video" controls playsinline preload="metadata"></video><p id="youtube-preview-error" class="help" hidden>Preview unavailable. <a download href="/api/youtube/jobs/${job.id}/video">Download the video</a>.</p>`:''}
  <p class="editor-name">${esc(job.source_name)}</p>
  <p class="youtube-drawer-state">${badge(youtubeStates[job.status],job.error?'rust':'')} <span>${esc(job.actual_visibility||job.visibility)}${when?` · ${day(when)} ${clock(when)}`:''}</span></p>
  ${job.error?`<p class="editor-error" role="alert">${esc(job.error)}</p>`:''}
  ${editable?youtubeEditForm(job):`<h3>${esc(job.title)}</h3><p class="youtube-description">${esc(job.description)}</p>`}
  <div class="youtube-drawer-actions">${link}${youtubeJobActions(job)}</div>`;
 const video=$('#editor-body video');
 video?.addEventListener('error',()=>{video.hidden=true;$('#youtube-preview-error').hidden=false;});
 const form=$('#youtube-edit');
 form?.addEventListener('submit',async e=>{
  e.preventDefault();
  const el=e.currentTarget.elements, when=el.scheduled_at.value;
  await busy(e.submitter,async()=>{
   await api('/api/youtube/jobs/'+job.id,'PATCH',{title:el.title.value,description:el.description.value,
    visibility:el.visibility.value,category:el.category.value,made_for_kids:el.made_for_kids.checked,
    scheduled_at:when?new Date(when).getTime()/1000:null,sync_linked:true});
   await render();await openYoutubeJob(job.id);toast('Upload details saved.');
  });
 });
 dialog.querySelectorAll('[data-yt-job-action]').forEach(button=>button.addEventListener('click',()=>busy(button,async()=>{
  const action=button.dataset.ytJobAction;
  if(['approve','upload_now'].includes(action)&&form&&[...form.elements].some(el=>el.name&&(el.type==='checkbox'?el.checked!==el.defaultChecked:el.tagName==='SELECT'?el.value!==[...el.options].find(option=>option.defaultSelected)?.value:el.value!==el.defaultValue))){
   toast('Save your changes before scheduling this upload.',true);return;
  }
  if(action==='upload_now'&&job.kind==='short'){
   await chooseDestinations(job.source_key,'now','youtube',()=>openYoutubeJob(job.id));
   return;
  }
  if(action==='upload_now'&&!window.confirm(`Upload “${job.title}” to YouTube as ${job.visibility} now?`))return;
  if(action==='confirm_absent'&&!window.confirm('Confirm you checked YouTube Studio and this video was absent.'))return;
  const video_id=$('#youtube-video-id')?.value.trim()||'';
  if(action==='confirm_uploaded'&&!/^[A-Za-z0-9_-]{11}$/.test(video_id)){toast('Enter the 11-character YouTube video ID.',true);return;}
  await api('/api/youtube/jobs/'+job.id+'/action','POST',{action,video_id});
  dialog.close();await render();toast(action==='upload_now'?'Upload requested. Track progress in the queue.':'Upload queue updated.');
 })));
 if(!dialog.open)dialog.showModal();
}
function bindYoutube(){
 const prefs=$('#youtube-preferences-form');
 prefs?.addEventListener('submit',async e=>{
  e.preventDefault();
  const elements=e.currentTarget.elements;
  await busy(e.submitter,async()=>{
   const values={...youtubeData.preferences};
   Object.keys(values).forEach(key=>{
    const el=elements[key];
    if(el)values[key]=typeof values[key]==='boolean'?el.checked:typeof values[key]==='number'?Number(el.value):el.value;
   });
   await api('/api/youtube/preferences','PUT',values);
   await refresh();const settings=$('#youtube-preferences');if(settings)settings.open=true;toast('YouTube preferences saved.');
  });
 });
 $('#youtube-credentials')?.addEventListener('submit',async e=>{
  e.preventDefault();
  const el=e.currentTarget.elements;
  await busy(e.submitter,async()=>{
   await api('/api/youtube/credentials','PUT',{client_id:el.client_id.value,client_secret:el.client_secret.value});
   const connection=await api('/api/youtube/connect','POST');
   window.location.assign(connection.url);
  });
 });
 $('#content').querySelectorAll('[data-youtube-job]').forEach(button=>button.addEventListener('click',()=>busy(button,()=>openYoutubeJob(button.dataset.youtubeJob))));
 $('#content').querySelectorAll('[data-youtube-view]').forEach(button=>button.addEventListener('click',()=>{
  youtubeView=button.dataset.youtubeView;youtubeOffset=0;render().catch(e=>toast(e.message,true));
 }));
 $('#content').querySelectorAll('[data-yt-control]').forEach(button=>button.addEventListener('click',()=>busy(button,async()=>{
  switch(button.dataset.ytControl){
  case 'copy': {
   const input=$('#youtube-callback');
   input.select();
   if(navigator.clipboard)await navigator.clipboard.writeText(input.value);
   else if(!document.execCommand('copy'))throw new Error('Copy the selected redirect URI.');
   toast('Redirect URI copied.');break;
  }
  case 'disconnect':
   if(!window.confirm('Disconnect the channel and pause automatic YouTube uploads?'))return;
   await api('/api/youtube/disconnect','POST');await refresh();toast('YouTube disconnected.');break;
  case 'check-connection': {
   try{
    const result=await api('/api/youtube/check-connection','POST');
    await refresh();toast(result.message);
   }catch(error){
    await refresh();throw error;
   }
   break;
  }
  case 'sync-grid': {
   const result=await api('/api/youtube/sync-grid','POST');
   youtubeView='scheduled';youtubeOffset=0;await render();
   toast(result.linked?`${result.linked} upcoming Shorts follow grid Reels.`:'No Shorts linked. See the mirroring details on this page.');
   break;
  }
  case 'upload': chooseUpload('youtube');break;
  case 'build-shorts': {
   const result=await api('/api/youtube/build-shorts','POST');
   youtubeView='drafts';youtubeOffset=0;await render();
   toast(result.created?`${result.created} Short draft${result.created===1?'':'s'} added for review.`:'No new eligible Shorts. Footage must be ready, square or vertical, and at most 3 minutes.');break;
  }
  case 'scan': toast((await api('/api/youtube/scan','POST')).message);break;
  case 'reconnect': {
   const connection=await api('/api/youtube/connect','POST');
   window.location.assign(connection.url);break;
  }
  case 'pause': {
   const paused=!youtubeData.preferences.paused;
   if(!paused&&!window.confirm('Resume scheduled YouTube uploads with their saved visibility?'))return;
   await api('/api/youtube/preferences','PUT',{...youtubeData.preferences,paused});
   await refresh();break;
  }
  case 'next': youtubeOffset+=50;await render();break;
  case 'previous': youtubeOffset=Math.max(0,youtubeOffset-50);await render();break;
  }
 })));
 const error=new URLSearchParams(location.search).get('youtube_error');
 if(error){history.replaceState(null,'',location.pathname+'#youtube');toast(error,true);}
}

const channelNames={instagram:'Instagram',youtube:'YouTube',tiktok:'TikTok'};
const channelLinks={instagram:'#connections',youtube:'#connect-youtube',tiktok:'#connect-tiktok'};
const channelStates={connected:'Connected',paused:'Paused',disconnected:'Sign-in needed',reconnect:'Reconnect required'};
function channelStatus(id){
 return state.channels?.[id]||{name:'',state:'disconnected'};
}
function channelQueueHeader(id,view,tabs){
 return `<div class="section-head channel-queue-head"><div class="tabs" role="group" aria-label="${channelNames[id]} post view">${tabs.map(([key,label])=>`<button type="button" class="tab ${view===key?'active':''}" data-${id}-view="${key}" aria-pressed="${view===key}">${label}</button>`).join('')}</div></div>`;
}
function channelHeader(title,id,actions){
 const {name,state:status}=channelStatus(id);
 return header(title,'',actions)+`<div class="channel-status-line"><strong>${esc(name||title)}</strong>
  ${badge(channelStates[status],status==='connected'?'green':status==='reconnect'?'rust':'')}
  <a class="text-button" href="${channelLinks[id]}">${status==='reconnect'?'Reconnect':status==='disconnected'?'Connect':'Settings'}</a></div>`;
}
function connectionNotices(){
 const issues=Object.keys(channelNames).filter(id=>['disconnected','reconnect'].includes(channelStatus(id).state));
 if(state.demo||!issues.length)return '';
 return `<aside class="schedule-connection-notices" aria-label="Channel connections"><strong>Sign-in needed</strong><div class="inline-actions">${issues.map(id=>`<a href="${channelLinks[id]}">${channelStatus(id).state==='reconnect'?'Reconnect':'Connect'} ${channelNames[id]}</a>`).join('')}</div></aside>`;
}
function scheduleControls(){
 const s={...state.settings,...scheduleDraft};
 return `<form id="schedule-form" class="schedule-controls"><label>Preview days<input name="preview_days" type="number" min="1" max="90" required value="${s.preview_days}"></label><label>Trials per day<input name="trials_per_day" type="number" min="0" max="10" required value="${s.trials_per_day}"></label><label>Grid Reels per day<input name="main_per_day" type="number" min="0" max="10" required value="${s.main_per_day}"></label><button class="primary" type="submit">Save & build</button><a href="#settings" class="button">Posting rules</a><p>Use 0 to turn off a lane. Saving keeps your publishing controls as they are.</p></form>`;
}
function scheduleWorkspace(data){
 const arranging=queueView==='arrange';
 const platforms=[['all','All platforms'],['instagram','Instagram'],['youtube','YouTube'],['tiktok','TikTok']];
 const choices=platforms.filter(([id])=>id==='all'||id==='instagram'||data[id].connected||data.totals[id]);
 if(!choices.some(([id])=>id===scheduleFilter))scheduleFilter='all';
 const total=Object.values(data.totals).reduce((sum,n)=>sum+n,0);
 const holds=data.unscheduled?'<button class="text-button" type="button" data-open-held>On hold &amp; unscheduled</button>':'';
 return header('Schedule','',uploadButton)+connectionNotices()+`
 <div class="schedule-toolbar">
  <p class="schedule-count"><strong>${total} planned</strong> <span>· ${data.days.length} days · ${esc(data.timezone)}</span></p>
  <div class="inline-actions">
   ${!arranging?`<label class="schedule-filter">Platform <select id="schedule-filter">${choices.map(([id,label])=>`<option value="${id}" ${scheduleFilter===id?'selected':''}>${label}</option>`).join('')}</select></label>`:''}
   <button class="button" type="button" data-queue-view="${arranging?'agenda':'arrange'}">${arranging?'Done arranging':icon('edit')+'Arrange posts'}</button>
  </div>
 </div>
 ${data.overdue||data.unscheduled?`<div class="schedule-issues">${data.overdue?`<a href="#instagram" data-open-review>${data.overdue} overdue</a>`:''}${holds}</div>`:''}
 <details class="schedule-rules" ${scheduleDraft?'open':''}><summary>Schedule settings</summary>${scheduleControls()}</details>
 ${arranging?`<div class="schedule-arrange"><section>${scheduleView(data)}</section><aside aria-label="Footage and held posts">${scheduleTray()}</aside></div>`:scheduleAgenda(data)}`;
}
function agendaGroups(entry,platform){
 const groups=new Map();
 for(const lane of ['main','trial','youtube','tiktok']){
  if(platform!=='all'&&platform!==(lane==='main'||lane==='trial'?'instagram':lane))continue;
  for(const job of entry[lane]){
   const at=job.at||job.published_at||job.scheduled_at;
   const clip=job.clip_id||(lane==='youtube'&&job.kind==='short'?job.source_key:null);
   const parent=job.mirror_of&&groups.get('main:'+job.mirror_of);
   const item={lane,job,at};
   if(parent&&Math.abs(parent.at-at)<300)parent.items.push(item);
   else groups.set(lane+':'+job.id,{at,clip,title:job.name||job.title,items:[item]});
  }
 }
 return [...groups.values()].sort((a,b)=>a.at-b.at);
}
function agendaDestination({lane,job}){
 const label={main:'Grid Reel',trial:'Trial Reel',youtube:job.kind==='set'?'YouTube set':'YouTube Short',tiktok:'TikTok'}[lane];
 const posted=['published','uploaded'].includes(job.status);
 const attention=job.error||['failed','uncertain'].includes(job.status);
 const review=!job.approved&&lane!=='youtube'&&!posted&&job.status!=='processing';
 const status=attention?'Needs attention':review?'Review':posted?'Published':['uploading','processing','publishing'].includes(job.status)?'Sending':postingNow(job)||job.manual?'Requested':'';
 const name=status?label+' · '+status:label;
 const cls='agenda-destination'+(attention?' attention':'');
 const action=lane==='youtube'?'data-schedule-youtube':lane==='tiktok'?'data-tiktok-review':'data-job';
 if(lane==='tiktok'&&posted)return job.post_url?`<a class="${cls}" href="${safeLink(job.post_url)}" target="_blank" rel="noopener noreferrer">${name}</a>`:`<span class="${cls}">${name}</span>`;
 if(lane==='tiktok'&&job.status==='processing')return `<span class="${cls}">${name}</span>`;
 return `<button class="${cls}" type="button" ${action}="${job.id}">${name}</button>`;
}
function agendaTitle(title){
 return title.replace(/\.[a-z\d]{2,5}$/i,'').replace(/_/g,' ');
}
function scheduleAgenda(data){
 return `<div class="agenda" aria-label="Upcoming schedule">${data.days.map(entry=>{
  const groups=agendaGroups(entry,scheduleFilter);
  return `<section class="agenda-day"><header class="agenda-heading"><h2>${entry.number===1?'Today':entry.number===2?'Tomorrow':day(entry.timestamp)}</h2>${entry.number<3?`<span>${day(entry.timestamp)}</span>`:''}</header>
   ${groups.length?`<ol class="agenda-list">${groups.map(group=>`<li class="agenda-row">
    <time datetime="${new Date(group.at*1000).toISOString()}">${clock(group.at)}</time>
    ${group.clip?`<img src="/api/preview/${esc(group.clip)}" alt="" loading="lazy">`:`<span class="agenda-placeholder">${icon('film')}</span>`}
    <div class="agenda-copy"><h3 title="${esc(group.title)}">${esc(agendaTitle(group.title))}</h3><div class="agenda-destinations">${group.items.map(agendaDestination).join('')}</div></div>
   </li>`).join('')}</ol>`:'<p class="agenda-empty">Nothing scheduled</p>'}</section>`;
 }).join('')}</div>`;
}
function schedulePost(j){const off=j.lane==='main'?!state.settings.main_per_day:!state.settings.trials_enabled||!state.settings.trials_per_day;const status=j.status==='published'?'Published':postingNow(j)?'Post now requested':off?'Destination switched off':!j.approved?'Needs approval':({queued:'Ready',retry:'Retry pending',processing:'Preparing to publish',publishing:'Publishing',uncertain:'Check Instagram',failed:'Needs attention'}[j.status]||j.status);const movable=['queued','retry','failed'].includes(j.status)&&!postingNow(j);return `<button type="button" class="schedule-post${movable?' draggable':''}" data-job="${j.id}" data-at="${j.published_at||j.scheduled_at}" ${movable?`data-drag-kind="job" data-drag-id="${j.id}"`:''} aria-label="Review ${esc(j.name)}, ${j.lane==='main'?'grid':'Trial'} Reel at ${clock(j.published_at||j.scheduled_at)}"><time>${clock(j.published_at||j.scheduled_at)}</time><img src="/api/preview/${j.clip_id}" alt="" loading="lazy"><span class="schedule-post-copy"><strong>${esc(j.name)}</strong><span class="schedule-caption">${esc(j.caption)}</span><span class="schedule-status ${j.error||!j.approved?'attention':''}">${esc(status)}${j.forced?' · Placed by you':j.pinned?' · Time pinned':''}</span>${KIND_SHORT[j.kind]||(j.post_on&&!j.pinned)?`<span class="clip-flags">${KIND_SHORT[j.kind]?`<span class="flag kind">${esc(KIND_SHORT[j.kind])}</span>`:''}${j.post_on&&!j.pinned?'<span class="flag dated">Dated</span>':''}</span>`:''}</span>${icon('edit')}</button>`;}
const LANE_INFO={trial:['Non-followers first','Trial'],main:['Profile grid + feed','grid'],youtube:['YouTube Shorts','YouTube'],tiktok:['TikTok','TikTok']};
function tiktokPost(t){
 const movable=['queued','failed'].includes(t.status);
 const status=t.status==='published'?'On TikTok':t.status==='processing'?'Uploading':t.status==='failed'?'Needs attention':!t.approved?'TikTok approval required':'Approved';
 return `<div class="schedule-post tiktok-post${movable?' draggable':''}" role="button" tabindex="0" data-tiktok-review="${movable?t.id:''}" data-at="${t.at}" ${movable?`data-drag-kind="tiktok" data-drag-id="${t.id}"`:''} title="${esc(t.error||'')}"><time>${clock(t.at)}</time><img src="/api/preview/${esc(t.clip_id)}" alt="" loading="lazy"><span class="schedule-post-copy"><strong>${esc(t.title)}</strong><span class="schedule-status ${t.error||(!t.approved&&movable)?'attention':''}">${esc(status)}${t.mirror_of?' · Follows its grid Reel':t.forced?' · Placed by you':''}</span>${t.post_url?`<a href="${esc(t.post_url)}" target="_blank" rel="noopener">Open on TikTok</a>`:''}</span></div>`;
}
function youtubePost(y){
 const movable=['queued','failed'].includes(y.status);
 const status=y.status==='uploaded'?'On YouTube':y.status==='uploading'?'Uploading':y.status==='failed'?'Needs attention':'Ready';
 return `<a class="schedule-post youtube-post${movable?' draggable':''}" href="#youtube" data-schedule-youtube="${y.id}" data-at="${y.at}" ${movable?`data-drag-kind="youtube" data-drag-id="${y.id}"`:''}><time>${clock(y.at)}</time>${y.kind==='short'?`<img src="/api/preview/${esc(y.source_key)}" alt="" loading="lazy">`:`<span class="set-thumb">${icon('play')}</span>`}<span class="schedule-post-copy"><strong>${esc(y.title)}</strong><span class="schedule-status ${y.error?'attention':''}">${esc(status)}${y.mirror_of?' · Follows its grid Reel':y.forced?' · Placed by you':''}</span></span>${icon('external')}</a>`;
}
function scheduleView(data){
 const lanes=['trial','main',...(data.youtube?.connected?['youtube']:[]),...(data.tiktok?.connected?['tiktok']:[])];
 const empty=lane=>lane==='youtube'?'No YouTube uploads scheduled.':lane==='tiktok'?'No TikTok posts scheduled.':data.limits[lane]?`No ${lane==='trial'?'Trial':'grid'} Reels scheduled.`:'This destination is switched off.';
 return `<p class="schedule-summary">${data.totals.trial} Trial${data.totals.trial===1?'':'s'} and ${data.totals.main} grid Reel${data.totals.main===1?'':'s'}${data.youtube?.connected?` and ${data.totals.youtube} YouTube upload${data.totals.youtube===1?'':'s'}`:''} planned across ${data.days.length} day${data.days.length===1?'':'s'}. All times in ${esc(data.timezone)}.</p>
 <p class="help drag-hint">Drag posts between days and destinations, drag them onto <strong>On hold</strong> to take them out, or drag footage in. Posts you place go out on that day even past the daily limit.${data.youtube?.connected&&data.youtube.mirror?' Grid Reels also go out as YouTube Shorts at the same time.':''}</p>
 ${data.preparing||data.unscheduled||data.overdue?`<div class="notice"><p>${data.preparing?`${data.preparing} clip${data.preparing===1?' is':'s are'} still preparing or waiting for a caption. `:''}${data.unscheduled?`${data.unscheduled} post${data.unscheduled===1?' has':'s have'} no slot yet, including held posts and switched-off destinations. `:''}${data.overdue?`${data.overdue} older post${data.overdue===1?' needs':'s need'} review in the post list. `:''}</p></div>`:''}
 ${data.days.map(d=>`<section class="schedule-day" aria-label="Day ${d.number}, ${day(d.timestamp)}"><div class="schedule-day-heading"><h3>Day ${d.number}<span>${day(d.timestamp)}</span></h3><span>${d.trial.length} Trial${d.trial.length===1?'':'s'} · ${d.main.length} grid${data.youtube?.connected?` · ${d.youtube.length} YouTube`:''}${data.tiktok?.connected?` · ${d.tiktok.length} TikTok`:''}</span></div><div class="schedule-lanes lanes-${lanes.length}">${lanes.map(lane=>`<div class="schedule-lane"><div class="schedule-lane-heading">${lane==='youtube'?'<span class="lane youtube">YouTube</span>':lane==='tiktok'?'<span class="lane tiktok">TikTok</span>':laneTag(lane)}<span>${LANE_INFO[lane][0]}</span></div><div class="drop-zone-lane" data-drop-lane="${lane}" data-drop-day="${d.date}">${d[lane].length?d[lane].map(lane==='youtube'?youtubePost:lane==='tiktok'?tiktokPost:schedulePost).join(''):`<p class="schedule-empty">${empty(lane)}</p>`}</div></div>`).join('')}</div></section>`).join('')}
 <p class="help">Daily counts are limits, not filler. Available footage, captions, same-clip spacing and conservation can leave gaps. Published posts today remain visible for context.</p>`;
}
let trayData=null,trayTab='footage',trayQuery='',dragState=null;
function trayItems(){
 if(!trayData)return '<p class="help">Loading…</p>';
 const posted=c=>[c.main==='published'?'grid':'',c.trial==='published'?'Trial':'',c.youtube==='uploaded'?'YouTube':'',c.tiktok==='published'?'TikTok':''].filter(Boolean);
 if(trayTab==='held')return trayData.held.length||trayData.drafts.length?`${trayData.held.map(j=>`<div class="tray-item draggable" data-drag-kind="job" data-drag-id="${j.id}"><img src="/api/preview/${esc(j.clip_id)}" alt=""><span><strong>${esc(j.name)}</strong><small>${j.lane==='main'?'Grid':'Trial'} · on hold</small></span><button type="button" class="text-button" data-release-kind="job" data-release-id="${j.id}">Auto</button></div>`).join('')}${trayData.drafts.map(y=>`<div class="tray-item draggable" data-drag-kind="${y.kind==='tiktok'?'tiktok':'youtube'}" data-drag-id="${y.id}">${y.kind!=='set'?`<img src="/api/preview/${esc(y.source_key)}" alt="">`:`<span class="set-thumb">${icon('play')}</span>`}<span><strong>${esc(y.title)}</strong><small>${y.kind==='tiktok'?'TikTok':'YouTube '+(y.kind==='short'?'Short':'set')} · on hold</small></span>${y.kind==='tiktok'?'':`<button type="button" class="text-button" data-release-kind="youtube" data-release-id="${y.id}">Auto</button>`}</div>`).join('')}`:'<p class="help">Nothing on hold. Drag a post here to take it out of the schedule.</p>';
 return trayData.footage.length?trayData.footage.map(c=>`<div class="tray-item draggable" data-drag-kind="clip" data-drag-id="${esc(c.id)}" data-short="${c.short_ok?1:0}"><img src="/api/preview/${esc(c.id)}" alt=""><span><strong>${esc(c.name)}</strong><small>${posted(c).length?'Posted: '+posted(c).join(', '):'Not posted yet'} · ${Math.round(c.duration)}s</small></span></div>`).join(''):'<p class="help">No prepared footage matches.</p>';
}
function scheduleTray(){
 return `<section class="side-section schedule-tray" data-drop-hold="1" aria-label="Drag into the schedule"><h3>Drag in</h3><div class="tabs" role="group"><button type="button" class="tab ${trayTab==='footage'?'active':''}" data-tray-tab="footage">Footage</button><button type="button" class="tab ${trayTab==='held'?'active':''}" data-tray-tab="held">On hold${trayData?` (${trayData.held.length+trayData.drafts.length})`:''}</button></div>${trayTab==='footage'?`<input type="search" id="tray-search" placeholder="Search footage" value="${esc(trayQuery)}" aria-label="Search footage">`:''}<div class="tray-list" id="tray-list">${trayItems()}</div><p class="help tray-drop">Drop a post here to put it on hold.</p></section>`;
}
async function loadTray(){try{trayData=await api('/api/schedule/tray?q='+encodeURIComponent(trayQuery));const list=$('#tray-list');if(list){list.innerHTML=trayItems();icons();}const held=document.querySelector('[data-tray-tab="held"]');if(held)held.textContent=`On hold (${trayData.held.length+trayData.drafts.length})`;}catch(e){}}
function laneTimes(zone,skip){return [...zone.querySelectorAll('[data-at]')].filter(el=>el!==skip).map(el=>({el,at:Number(el.dataset.at)}));}
function dropPosition(zone,y,skip){
 const items=laneTimes(zone,skip);let index=items.length;
 for(let i=0;i<items.length;i++){const r=items[i].el.getBoundingClientRect();if(y<r.top+r.height/2){index=i;break;}}
 return {items,index,after:index>0?items[index-1].at:null,before:index<items.length?items[index].at:null};
}
function endDrag(){if(!dragState)return;cancelAnimationFrame(dragState.frame);dragState.ghost?.remove();dragState.marker?.remove();document.querySelectorAll('.drop-over').forEach(el=>el.classList.remove('drop-over'));dragState.source.classList.remove('dragging-source');document.body.classList.remove('is-dragging');dragState=null;}
function targetAt(x,y){const el=document.elementFromPoint(x,y);return el?.closest('[data-drop-lane],[data-drop-hold]');}
function autoScroll(){
 // Keep scrolling while the pointer rests near the top or bottom edge.
 if(!dragState)return;const y=dragState.y,edge=70;
 const speed=y<edge?-Math.ceil((edge-y)/4):y>window.innerHeight-edge?Math.ceil((y-window.innerHeight+edge)/4):0;
 if(speed){window.scrollBy(0,speed);moveDrag(dragState.x,dragState.y);}
 dragState.frame=requestAnimationFrame(autoScroll);
}
function moveDrag(x,y){
 const d=dragState;d.x=x;d.y=y;d.ghost.style.transform=`translate(${x+12}px,${y+12}px)`;
 document.querySelectorAll('.drop-over').forEach(el=>el.classList.remove('drop-over'));
 const target=targetAt(x,y);d.target=target;
 if(!target){d.marker.remove();return;}
 target.classList.add('drop-over');
 if(target.dataset.dropLane){const pos=dropPosition(target,y,d.source);const ref=pos.items[pos.index]?.el;if(ref)target.insertBefore(d.marker,ref);else target.appendChild(d.marker);}else d.marker.remove();
}
async function finishDrag(x,y){
 const d=dragState;if(!d)return;const target=targetAt(x,y);const kind=d.kind,id=d.id;
 let request=null;
 if(target?.dataset.dropLane){
  const lane=target.dataset.dropLane,pos=dropPosition(target,y,d.source);
  if(lane==='youtube'&&kind==='clip'&&d.source.dataset.short==='0'){endDrag();toast('YouTube Shorts need a square or vertical clip up to 3 minutes.',true);return;}
  request=['/api/schedule/place',{kind,id,lane,day:target.dataset.dropDay,after:pos.after,before:pos.before,sync_linked:true}];
 }else if(target?.dataset.dropHold&&kind!=='clip')request=['/api/schedule/hold',{kind,id}];
 endDrag();
 if(!request)return;
 try{const r=await api(request[0],'POST',request[1]);toast(r.at?`Placed for ${day(r.at)} at ${clock(r.at)}.`:'Put on hold.');await refresh();loadTray();}
 catch(e){toast(e.message,true);}
}
document.addEventListener('pointerdown',e=>{
 const source=e.target.closest('.draggable[data-drag-kind]');if(!source||e.button>0||dragState)return;
 const startX=e.clientX,startY=e.clientY,touch=e.pointerType!=='mouse';let started=false,timer=null;
 const begin=()=>{
  started=true;const r=source.getBoundingClientRect();
  const ghost=document.createElement('div');ghost.className='drag-ghost';const img=source.querySelector('img');
  ghost.innerHTML=(img?`<img src="${img.src}" alt="">`:'')+`<span>${esc(source.querySelector('strong')?.textContent||'Post')}</span>`;document.body.appendChild(ghost);
  const marker=document.createElement('div');marker.className='drop-marker';
  dragState={source,ghost,marker,kind:source.dataset.dragKind,id:source.dataset.dragId};source.classList.add('dragging-source');document.body.classList.add('is-dragging');
  moveDrag(startX,startY);dragState.frame=requestAnimationFrame(autoScroll);if(navigator.vibrate&&touch)navigator.vibrate(15);
 };
 if(touch)timer=setTimeout(begin,350);
 const move=ev=>{
  if(!started){if(Math.hypot(ev.clientX-startX,ev.clientY-startY)>6){if(touch){clearTimeout(timer);cleanup();return;}begin();}else return;}
  ev.preventDefault();moveDrag(ev.clientX,ev.clientY);
 };
 const up=ev=>{clearTimeout(timer);cleanup();if(started){ev.preventDefault();finishDrag(ev.clientX,ev.clientY);suppressClick=true;setTimeout(()=>suppressClick=false,50);}};
 const cleanup=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);document.removeEventListener('pointercancel',cancel);};
 const cancel=()=>{clearTimeout(timer);cleanup();endDrag();};
 document.addEventListener('pointermove',move,{passive:false});document.addEventListener('pointerup',up);document.addEventListener('pointercancel',cancel);
});
// Images inside draggable cards would otherwise start the browser's own drag and cancel ours.
document.addEventListener('dragstart',e=>{if(e.target.closest?.('.draggable'))e.preventDefault();});
document.addEventListener('click',e=>{const card=e.target.closest('[data-tiktok-review]');if(card&&card.dataset.tiktokReview&&!suppressClick)openTikTokReview(Number(card.dataset.tiktokReview));});
let suppressClick=false;
document.addEventListener('click',e=>{if(suppressClick){e.preventDefault();e.stopImmediatePropagation();}},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&dragState)endDrag();});
function captionTools(){
 return `<details id="caption-guidance" class="caption-guidance" ${guidanceOpen?'open':''}>
  <summary>Caption guidance</summary>
  <form id="caption-guidance-form">
   <label class="field">Instructions for the caption model
    <textarea name="caption_instructions" maxlength="4000" placeholder="Example: Use lowercase, keep it to one sentence, and skip the hashtags.">${esc(guidanceDraft??state.settings.caption_instructions)}</textarea>
    <span>Save your tone, preferred wording and phrases to avoid. New captions and rewrites use these instructions. Saving guidance leaves existing captions as they are.</span>
   </label>
   <button class="button" type="submit">Save guidance</button>
  </form>
 </details>
 <section id="caption-selection" class="caption-selection" aria-label="Regenerate captions">
  <div class="caption-actions">
   <strong id="caption-selected-count" aria-live="polite"></strong>
   <button type="button" class="button small" data-action="select-clips">Select page</button>
   <button type="button" class="button small" data-action="select-all-clips">Select all clips</button>
   <button type="button" class="button small" data-action="clear-clips">Clear selection</button>
   <button type="button" class="primary small" data-action="regenerate-clips">${icon('spark')}Regenerate selected</button>
  </div>
  <p class="help" id="caption-selection-help"></p>
  <details class="batch-guidance" ${batchGuidance?'open':''}>
   <summary>One-off guidance</summary>
   <label class="field">Instructions for this selection only
    <textarea id="batch-guidance" maxlength="4000" placeholder="Example: Make these a little more playful.">${esc(batchGuidance)}</textarea>
    <span>These instructions take priority for this batch. Your saved guidance stays the same.</span>
   </label>
  </details>
  <p id="caption-progress" class="help" role="status"></p>
  <div id="caption-batch-actions" class="inline-actions"></div>
 </section>`;
}
const laneName=lane=>lane==='main'?'Grid':'Trial';
const KINDS={performance:'DJ / performance',talking:'Talking to camera',bts:'Behind the scenes',promo:'Promo / announcement'};
const KIND_SHORT={talking:'Talking',bts:'Behind the scenes',promo:'Promo'};
const kindOptions=(selected,inherit)=>(inherit?`<option value="" ${!selected?'selected':''}>Same as its set (${esc(KINDS[inherit]||inherit)})</option>`:'')+Object.entries(KINDS).map(([k,l])=>`<option value="${k}" ${selected===k?'selected':''}>${l}</option>`).join('');
const shortDate=iso=>iso?new Intl.DateTimeFormat('en-AU',{day:'numeric',month:'short'}).format(new Date(iso+'T12:00:00')):'';
function timingSummary(clip){
 if(clip.post_on)return `Dated · ${shortDate(clip.post_on)}${clip.post_at?' '+clip.post_at:''}`;
 if(clip.not_before&&clip.not_after)return `Window · ${shortDate(clip.not_before)}–${shortDate(clip.not_after)}`;
 if(clip.not_before)return `From ${shortDate(clip.not_before)}`;
 if(clip.not_after)return `Until ${shortDate(clip.not_after)}`;
 return '';
}
function postedSummary(clip){
 if(!clip.posts?.length)return '';
 const lanes=[...new Set(clip.posts.map(p=>laneName(p.lane)))].join(' + ');
 return `Posted · ${lanes} · ${day(clip.posts[clip.posts.length-1].published_at)}`;
}
function songSummary(clip){
 if(!clip.song_clips)return '';
 return `Same song · ${clip.song_clips+1} clips${clip.similar?.length?` · ${clip.top_match}% match`:''}`;
}
function setsPanel(sets){
 if(!sets.length)return '';
 return `<details class="sets-panel" ${setsOpen?'open':''}><summary>Sets & mixing <span class="help">${sets.length} set${sets.length===1?'':'s'} · ${sets.filter(x=>x.mode==='mix').length} mixed in</span></summary>
 <p class="help">Each upload or subfolder is a set. Mixed sets spread through the queue so you don’t get the same night back to back. Clips with the same song are kept apart too.</p>
 <div class="sets-list">${sets.map(set=>`<div class="set-row"><div><strong>${esc(set.name)}</strong><span>${set.clips} clip${set.clips===1?'':'s'} · ${set.posted||0} posted · added ${day(set.created_at)}</span></div><div class="set-controls"><select data-set-kind="${esc(set.id)}" aria-label="Clip type for ${esc(set.name)}">${kindOptions(set.kind||'performance')}</select><select data-set-mode="${esc(set.id)}" aria-label="Posting order for ${esc(set.name)}"><option value="mix" ${set.mode==='mix'?'selected':''}>Mix into the queue</option><option value="next" ${set.mode==='next'?'selected':''}>Keep together, post next</option></select></div></div>`).join('')}</div></details>`;
}
function canRewrite(clip){return !clip.rebuilding&&!['processing','error'].includes(clip.status);}
function clipCard(clip){
 const id=esc(clip.id), name=esc(clip.name);
 const status=clip.rebuilding?'Rebuilding video':clip.disabled?'Excluded':({ready:'Ready to rotate',captioning:'Writing caption',needs_caption:'Needs a caption',processing:'Preparing',error:'Needs attention'}[clip.status]||clip.status);
 return `<article class="clip-card">
  <button class="clip-poster" data-clip="${id}" aria-label="Review ${name}">${canRewrite(clip)?`<img src="/api/preview/${id}" alt="" loading="lazy">`:icon('film')}${badge(status,clip.status==='ready'&&!clip.disabled&&!clip.rebuilding?'green':'rust')}<span class="clip-duration">${Math.round(clip.duration)}s</span></button>
  <h3>${name}</h3>${clip.posts?.length||clip.song_clips||KIND_SHORT[clip.kind]||timingSummary(clip)?`<div class="clip-flags">${KIND_SHORT[clip.kind]?`<span class="flag kind">${esc(KIND_SHORT[clip.kind])}</span>`:''}${timingSummary(clip)?`<span class="flag dated">${esc(timingSummary(clip))}</span>`:''}${clip.posts?.length?`<span class="flag posted">${icon('check')}${esc(postedSummary(clip))}</span>`:''}${clip.song_clips?`<span class="flag song">${esc(songSummary(clip))}</span>`:''}</div>`:''}<p class="clip-caption">${esc(clip.caption||clip.category||clip.caption_source||'Waiting for preparation')}</p>
  ${canRewrite(clip)?`<label class="clip-select"><input type="checkbox" data-caption-select="${id}" aria-label="Select ${name} for caption regeneration">Select</label>`:''}
 </article>`;
}
function captionControls(){
 if(!state||!$('#caption-selection'))return;
 const count=selectedClips.size;
 const configured=state.ai_configured&&state.settings.ai_model;
 $('#caption-selected-count').textContent=`${count} selected`;
 $('[data-action="select-clips"]').disabled=captionBusy||!records.some(clip=>canRewrite(clip)&&!selectedClips.has(clip.id));
 $('[data-action="select-all-clips"]').disabled=captionBusy||!!state.rebuilding||!['ready','captioning','needs_caption'].some(k=>state.counts[k]);
 $('[data-action="rebuild-clips"]').disabled=captionBusy||!!state.rebuilding||!Object.values(state.counts).some(Boolean);
 $('[data-action="clear-clips"]').disabled=captionBusy||!count;
 $('[data-action="regenerate-clips"]').disabled=captionBusy||!count||guidanceDraft!==null||!configured;
 $('#caption-selection-help').textContent=guidanceDraft!==null?'Save your caption guidance before regenerating.':!configured?'Connect a caption provider and choose a model in Settings.':state.rebuilding?'Wait for rebuilding to finish to select the whole library.':'Select prepared clips, then regenerate. Select all clips includes every page. Edited post captions and published posts are kept.';
 $('#caption-progress').textContent=captionProgress;
 batchButtons(captionBatch);
 $('#caption-progress').classList.toggle('caption-failed',captionFailed);
 const oneOff=$('#batch-guidance');
 oneOff.disabled=captionBusy;
 if(oneOff.value!==batchGuidance)oneOff.value=batchGuidance;
 $('#caption-guidance-form textarea').disabled=captionBusy;
 $('#caption-guidance-form button').disabled=captionBusy||guidanceDraft===null;
 document.querySelectorAll('[data-caption-select]').forEach(box=>{
  box.checked=selectedClips.has(box.dataset.captionSelect);
  box.disabled=captionBusy;
 });
}
let batchWatch=null, captionBatch=null;
async function regenerateSelected(){
 if(captionBusy||guidanceDraft!==null||!selectedClips.size)return;
 captionBusy=true;captionFailed=false;captionProgress='Starting…';captionControls();
 try{
  captionBatch=await api('/api/rewrite-batches','POST',{clips:[...selectedClips.keys()],instructions:batchGuidance.trim()});
  batchGuidance='';
 }catch(e){captionBusy=false;captionFailed=true;captionProgress=e.message;captionControls();return;}
 watchBatch();
}
function describeBatch(b){
 const finished=b.done+b.failed+b.skipped;
 if(b.status==='running')return `Rewriting on the server: ${b.done} of ${b.total} done${b.failed?`, ${b.failed} failed`:''}.${b.message?' '+b.message:' You can leave this page; it keeps going.'}`;
 if(b.status==='paused')return `${b.done} of ${b.total} done. ${b.message}`;
 if(b.status==='cancelled')return `${b.done} of ${b.total} rewritten before you cancelled.`;
 return b.message||`${finished} of ${b.total} finished.`;
}
function batchButtons(b){
 const box=$('#caption-batch-actions');if(!box)return;
 box.innerHTML=b&&['running','paused'].includes(b.status)?`${b.status==='paused'?'<button type="button" class="button small" data-batch-action="resume">Resume</button>':''}<button type="button" class="text-button" data-batch-action="cancel">Cancel batch</button>`:b&&b.status==='done'&&b.failed?'<button type="button" class="button small" data-batch-action="resume">Retry the failed clips</button>':'';
}
async function watchBatch(){
 if(batchWatch)return;
 batchWatch=true;let misses=0;
 try{
  while(state&&!$('#shell').hidden){
   let b;
   try{b=(await api('/api/rewrite-batches/latest')).batch;misses=0;}
   catch(e){misses++;captionProgress=`Connection to Reelflow lost (${e.message}). The batch keeps running on the server; reconnecting…`;captionControls();await new Promise(r=>setTimeout(r,Math.min(30000,3000*misses)));continue;}
   if(!b)break;
   captionBatch=b;
   for(const item of b.items)if(item.status==='done'||item.status==='skipped')selectedClips.delete(item.clip_id);else if(!selectedClips.has(item.clip_id))selectedClips.set(item.clip_id,item.name||item.clip_id);
   captionBusy=b.status==='running';captionFailed=b.status==='paused'||(b.status==='done'&&b.failed>0);
   captionProgress=describeBatch(b);captionControls();batchButtons(b);
   if(b.status!=='running'){if(currentPage==='library')await refresh();else toast(captionProgress,captionFailed);break;}
   await new Promise(r=>setTimeout(r,3000));
  }
 }finally{batchWatch=null;}
}
function bindCaptionTools(){
 const form=$('#caption-guidance-form');
 if(!form)return;
 $('#caption-guidance').addEventListener('toggle',e=>{guidanceOpen=e.currentTarget.open;});
 const input=form.elements.caption_instructions, oneOff=$('#batch-guidance');
 oneOff.addEventListener('input',()=>{batchGuidance=oneOff.value;});
 input.addEventListener('input',()=>{
  guidanceDraft=input.value===state.settings.caption_instructions?null:input.value;
  captionControls();
 });
 form.addEventListener('submit',async e=>{
  e.preventDefault();
  if(captionBusy||guidanceDraft===null)return;
  captionBusy=true;
  captionControls();
  try{
   await api('/api/settings','PATCH',{values:{caption_instructions:input.value}});
   await loadState();
   guidanceDraft=null;
   toast('Caption guidance saved.');
  }catch(err){toast(err.message,true);}
  finally{captionBusy=false;captionControls();}
 });
 document.querySelectorAll('[data-caption-select]').forEach(box=>box.addEventListener('change',()=>{
  const clip=records.find(r=>r.id===box.dataset.captionSelect);
  if(!clip)return;
  if(box.checked)selectedClips.set(clip.id,clip.name);else selectedClips.delete(clip.id);
  captionControls();
 }));
 captionControls();
}
function safeLink(url){try{const u=new URL(url);return ['https:','http:'].includes(u.protocol)?esc(u.href):'#';}catch{return '#';}}
function postingNow(j){return j.post_now_at&&['queued','retry','processing','publishing'].includes(j.status);}
function jobRow(j){
 const status=j.status==='published'?'Published':j.status==='rejected'?'Rejected':postingNow(j)?'Post now requested':j.disabled?'Clip excluded':
  j.error?'Needs attention':!j.approved?'Needs review':j.status==='queued'?(j.scheduled_at?'Scheduled':'Unscheduled'):j.status;
 return channelPostRow({name:j.name,caption:j.caption,clipId:j.clip_id,format:laneTag(j.lane),
  when:j.published_at||j.scheduled_at,status,tone:j.error?'rust':j.status==='published'?'green':'',detail:j.pinned?'Time pinned':'',
  actions:`<button class="button small" data-job="${j.id}" aria-label="Review ${esc(j.name)}">${j.status==='published'?'Details':'Review'}</button>`});
}
function setupStages(){return `<div class="setup-stage"><span class="stage-circle ${state.account?'done':''}">${state.account?icon('check'):'1'}</span><div><h3>Connect your Instagram</h3><p>Bring your account, previous captions and audience insights.</p></div><a href="#settings" class="button small">${state.account?'Connected':'Connect account'} ${icon('arrow')}</a></div><div class="setup-stage"><span class="stage-circle ${state.ai_configured?'done':''}">${state.ai_configured?icon('check'):'2'}</span><div><h3>Give the desk a voice</h3><p>Sign in with OpenRouter or connect an AI provider for short, footage-aware captions.</p></div><a href="#settings" class="button small">${state.ai_configured?'Configure model':'Set up captions'} ${icon('arrow')}</a></div><div class="setup-stage"><span class="stage-circle">3</span><div><h3>Add your source material</h3><p>Clips become regular and Trial Reels, mixed into a flexible running order.</p></div><button class="button small" data-action="upload">Add footage ${icon('arrow')}</button></div>`;}
function field(name,title,type='text',help='',attrs=''){const val=state.settings[name];return `<label>${title}<input name="${name}" type="${type}" value="${esc(val)}" ${attrs}>${help?`<span>${help}</span>`:''}</label>`;}
function toggle(name,title,help=''){return `<label class="toggle"><div>${title}${help?`<span>${help}</span>`:''}</div><input type="checkbox" name="${name}" ${state.settings[name]?'checked':''}></label>`;}
function settingSelect(name,title,options,help=''){
 return `<label>${title}<select name="${name}">${options.map(([value,label])=>`<option value="${value}" ${state.settings[name]===value?'selected':''}>${label}</option>`).join('')}</select>${help?`<span>${help}</span>`:''}</label>`;
}
function captionRules(s){
 return `<h3>Caption rules</h3>
 <label>Blocked words and phrases<textarea name="caption_blocklist" maxlength="4000" rows="3">${esc(s.caption_blocklist)}</textarea><span>One per line. The app checks whole words and phrases, ignoring case.</span></label>
 <label>Sign-offs<textarea name="caption_signoff" maxlength="132" rows="2">${esc(s.caption_signoff)}</textarea><span>One allowed ending per line. Leave blank to use quoted sign-offs from your guidance.</span></label>
 ${settingSelect('caption_avoid_camera','Camera and editing language',[['guidance','Follow caption guidance'],['avoid','Block it'],['allow','Allow it']])}
 ${toggle('caption_unique','Avoid repeating recent captions','Checks the wording and opening against recent drafts and posts.')}`;
}
let tagGroups=null,tagStats={},tagsDirty=false,tagSuggestions=[];
const TAG_MODES=[['always','Always include'],['pool','AI picks from these'],['never','Never use']];
const fmtReach=n=>n==null?'':n>=1e6?(n/1e6).toFixed(1)+'M':n>=1e3?(n/1e3).toFixed(1)+'k':String(n);
function tagChip(tag,g){
 const st=tagStats[tag.toLowerCase()];
 const info=st?`${st.uses}×${st.avg_reach!=null?' · '+fmtReach(st.avg_reach):''}`:'';
 const title=st?`Posted ${st.uses} time${st.uses===1?'':'s'}${st.avg_reach!=null?`, average reach ${st.avg_reach.toLocaleString()}`:''}${st.last?`, last ${day(st.last)}`:''}`:'Not posted yet';
 return `<span class="lib-tag" data-tag="${esc(tag.toLowerCase())}" title="${esc(title)}">${esc(tag)}${info?`<small>${esc(info)}</small>`:''}<button type="button" aria-label="Remove ${esc(tag)}" data-remove-tag="${g}" data-tag-value="${esc(tag)}">×</button></span>`;
}
function tagGroupCard(group,g){
 const pool=group.mode==='pool';
 const kinds=group.kinds||[];
 return `<div class="tag-group mode-${group.mode}" data-group="${g}">
 <div class="tag-group-head"><input aria-label="Group name" data-group-field="name" maxlength="40" value="${esc(group.name)}"><select aria-label="How ${esc(group.name)} is used" data-group-field="mode">${TAG_MODES.map(([v,l])=>`<option value="${v}" ${group.mode===v?'selected':''}>${l}</option>`).join('')}</select><button type="button" class="icon-button" data-remove-group="${g}" aria-label="Delete ${esc(group.name)}">${icon('x')}</button></div>
 <p class="help">${group.mode==='always'?'Added to every post, before the AI’s picks. Counts toward the five.':group.mode==='never'?'Blocked, even if the AI suggests them.':'The AI picks the tags that fit each clip, within the limits below. Tags it skips rotate in later.'}</p>
 ${pool?`<div class="form-row tag-limits"><label>At least<input type="number" min="0" max="5" data-group-field="min" value="${group.min}"><span>per post</span></label><label>At most<input type="number" min="0" max="5" data-group-field="max" value="${group.max}"><span>per post</span></label></div>`:''}
 <div class="tag-kinds" role="group" aria-label="Clip types for ${esc(group.name)}"><span class="help">Use for</span><label><input type="checkbox" data-group-kind="all" ${!kinds.length?'checked':''}>All clip types</label>${Object.entries(KINDS).map(([k,l])=>`<label><input type="checkbox" data-group-kind="${k}" ${kinds.includes(k)?'checked':''}>${l}</label>`).join('')}</div>
 <div class="tag-tools">${group.tags.length>12?`<input type="search" class="tag-filter" placeholder="Filter ${group.tags.length} tags" aria-label="Filter tags in ${esc(group.name)}">`:''}<span class="help">${group.tags.length} tag${group.tags.length===1?'':'s'}</span>${group.tags.length?`<button type="button" class="text-button" data-sort-group="${g}">Sort by reach</button><button type="button" class="text-button" data-copy-group="${g}">Copy all</button>`:''}</div>
 <div class="lib-tags">${group.tags.map(t=>tagChip(t,g)).join('')||'<p class="help">No tags yet. Paste a list below.</p>'}</div>
 <details class="tag-paste" ${group.tags.length?'':'open'}><summary>Add tags</summary><textarea rows="4" data-paste-text="${g}" placeholder="Paste any list: #a #b, one per line, numbered, or comma separated. An AI’s answer with a sentence on top works too."></textarea><div class="inline-actions"><button type="button" class="button small" data-paste-group="${g}">Add to ${esc(group.name)}</button></div><p class="help" data-paste-result="${g}" role="status"></p></details>
 </div>`;
}
function hashtagLibrary(){
 if(!tagGroups||!tagsDirty)tagGroups=JSON.parse(JSON.stringify(state.settings.hashtag_groups||[]));
 return `<section class="settings-section" id="hashtag-section"><h2>Hashtag library</h2>
 <p>Group your hashtags. Put your own tag in <strong>Always include</strong>, paste your big lists into groups the AI picks from, and block anything you never want.</p>
 <div class="form-row tag-totals">${field('hashtags_per_post','Hashtags per post','number','Instagram allows five. 0 turns hashtags off.','min="0" max="5"')}${field('hashtag_new_max','New tags the AI may add','number','Tags it finds itself, outside your library. 0 keeps to your lists.','min="0" max="5"')}</div>
 <p id="tags-dirty" class="notice-inline" ${tagsDirty?'':'hidden'}>Unsaved hashtag changes. Save settings to apply them.</p>
 <div id="tag-library">${tagGroups.map(tagGroupCard).join('')}</div>
 <div class="inline-actions"><button type="button" class="button small" data-add-group="always">${icon('plus')}Always-include group</button><button type="button" class="button small" data-add-group="pool">${icon('plus')}Group the AI picks from</button><button type="button" class="button small" data-add-group="never">${icon('plus')}Never-use group</button></div>
 <div class="tag-suggest"><h3>Find more with AI</h3><div class="inline-actions"><select id="suggest-count" aria-label="How many suggestions">${[12,30,60].map(n=>`<option value="${n}">${n} suggestions</option>`).join('')}</select><button type="button" class="button small" data-action="suggest-tags">${icon('spark')}Suggest tags</button></div><div id="tag-suggestions" class="tag-suggestions" aria-live="polite"></div></div>
 <p class="help">The model sees each group, your best-reaching tags and what you used recently. Existing captions keep their tags until you use Regenerate selected in the Footage library.</p>
 </section>`;
}
function markTagsDirty(){tagsDirty=true;const note=$('#tags-dirty');if(note)note.hidden=false;}
function renderTagLibrary(){const box=$('#tag-library');if(box)box.innerHTML=tagGroups.map(tagGroupCard).join('');renderSuggestions();}
function renderSuggestions(){
 const box=$('#tag-suggestions');if(!box)return;
 const pools=tagGroups.map((g,i)=>[g,i]).filter(([g])=>g.mode!=='never');
 if(!tagSuggestions.length){box.innerHTML='';return;}
 const inLib=new Set(tagGroups.flatMap(g=>g.tags.map(t=>t.toLowerCase())));
 box.innerHTML=`<p class="help">Click a tag to add it to the selected group, then save settings.</p><div class="inline-actions"><select id="suggest-target" aria-label="Group to add suggestions to">${pools.map(([g,i])=>`<option value="${i}">Add to ${esc(g.name)}</option>`).join('')||'<option value="new">Add to a new group</option>'}</select><button type="button" class="text-button" data-add-all-suggestions>Add all</button></div>${tagSuggestions.map(t=>`<button type="button" class="tag-chip" data-add-tag="${esc(t)}" ${inLib.has(t.toLowerCase())?'disabled':''}>${esc(t)}</button>`).join('')}`;
}
function suggestionTarget(){
 const value=$('#suggest-target')?.value;
 if(value&&value!=='new')return Number(value);
 tagGroups.push({name:'Suggested',mode:'pool',tags:[],min:0,max:5,kinds:[]});return tagGroups.length-1;
}
function addTags(g,tags){
 const have=new Set(tagGroups.flatMap(x=>x.tags.map(t=>t.toLowerCase())));
 const fresh=tags.filter(t=>!have.has(t.toLowerCase())&&(have.add(t.toLowerCase()),true));
 tagGroups[g].tags.push(...fresh);markTagsDirty();return fresh.length;
}
function bindTagLibrary(){
 const section=$('#hashtag-section');if(!section)return;
 tagStats={};api('/api/hashtags/stats').then(data=>{tagStats=data.tags||{};if($('#tag-library'))renderTagLibrary();}).catch(()=>{});
 section.addEventListener('input',e=>{
  const card=e.target.closest('[data-group]');if(!card)return;const g=Number(card.dataset.group);
  if(e.target.classList.contains('tag-filter')){const q=e.target.value.trim().toLowerCase().replace(/^#/,'');card.querySelectorAll('.lib-tag').forEach(chip=>chip.hidden=!!q&&!chip.dataset.tag.includes(q));return;}
  const field=e.target.dataset.groupField;if(!field)return;
  tagGroups[g][field]=field==='min'||field==='max'?Number(e.target.value):e.target.value;markTagsDirty();
  if(field==='mode'){if(e.target.value==='pool'){tagGroups[g].min=tagGroups[g].min||0;tagGroups[g].max=tagGroups[g].max||5;}renderTagLibrary();}
 });
 section.addEventListener('change',e=>{
  const kind=e.target.dataset.groupKind;if(!kind)return;const g=Number(e.target.closest('[data-group]').dataset.group);
  if(kind==='all')tagGroups[g].kinds=[];else{const set=new Set(tagGroups[g].kinds);e.target.checked?set.add(kind):set.delete(kind);tagGroups[g].kinds=[...set];}
  markTagsDirty();renderTagLibrary();
 });
 section.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.removeTag!==undefined){const g=Number(b.dataset.removeTag);tagGroups[g].tags=tagGroups[g].tags.filter(t=>t!==b.dataset.tagValue);markTagsDirty();b.closest('.lib-tag').remove();return;}
  if(b.dataset.removeGroup!==undefined){const g=Number(b.dataset.removeGroup);if(tagGroups[g].tags.length&&!confirm(`Delete “${tagGroups[g].name}” and its ${tagGroups[g].tags.length} tags?`))return;tagGroups.splice(g,1);markTagsDirty();renderTagLibrary();return;}
  if(b.dataset.addGroup){const mode=b.dataset.addGroup;tagGroups.push({name:{always:'Always',pool:'New group',never:'Never use'}[mode],mode,tags:[],min:0,max:mode==='pool'?5:5,kinds:[]});markTagsDirty();renderTagLibrary();$('#tag-library').lastElementChild?.querySelector('[data-group-field=name]')?.focus();return;}
  if(b.dataset.sortGroup!==undefined){const g=Number(b.dataset.sortGroup);const score=t=>tagStats[t.toLowerCase()]?.avg_reach??-1;tagGroups[g].tags.sort((a,c)=>score(c)-score(a));markTagsDirty();renderTagLibrary();return;}
  if(b.dataset.copyGroup!==undefined){const g=Number(b.dataset.copyGroup);try{await navigator.clipboard.writeText(tagGroups[g].tags.join(' '));toast('Copied '+tagGroups[g].tags.length+' tags.');}catch{toast('Copy is blocked in this browser.',true);}return;}
  if(b.dataset.pasteGroup!==undefined){
   const g=Number(b.dataset.pasteGroup);const area=section.querySelector(`[data-paste-text="${g}"]`);if(!area.value.trim())return;
   await busy(b,async()=>{const res=await api('/api/hashtags/parse','POST',{text:area.value});const added=addTags(g,res.tags);const dup=res.tags.length-added;
    renderTagLibrary();const out=section.querySelector(`[data-paste-result="${g}"]`);
    if(out)out.textContent=`Added ${added} tag${added===1?'':'s'}${dup?`, skipped ${dup} already in the library`:''}${res.rejected_count?`, ignored ${res.rejected_count} that aren’t valid hashtags (${res.rejected.slice(0,5).join(', ')}${res.rejected_count>5?'…':''})`:''}. Save settings to apply.`;});
   return;
  }
  if(b.dataset.addTag){const g=suggestionTarget();addTags(g,[b.dataset.addTag]);b.disabled=true;renderTagLibrary();return;}
  if(b.dataset.addAllSuggestions!==undefined){const g=suggestionTarget();const n=addTags(g,tagSuggestions);toast(`Added ${n} tag${n===1?'':'s'} to ${tagGroups[g].name}. Save settings to apply.`);renderTagLibrary();return;}
 });
}
let collabDraft=null,collabSigned=[];
function collabRows(){
 const signed=new Set(collabSigned.map(a=>a.username));
 return collabDraft.length?collabDraft.map((a,i)=>`<li class="collab-row" data-collab="${i}">
  <span class="collab-move"><button type="button" class="icon-button" data-collab-up="${i}" aria-label="Move @${esc(a.username)} up" ${i?'':'disabled'}>↑</button><button type="button" class="icon-button" data-collab-down="${i}" aria-label="Move @${esc(a.username)} down" ${i<collabDraft.length-1?'':'disabled'}>↓</button></span>
  <span class="collab-name">@${esc(a.username)}</span>
  <label class="collab-auto"><input type="checkbox" data-collab-auto="${i}" ${a.auto_accept?'checked':''}>Accept automatically</label>
  ${signed.has(a.username)?`<span class="badge green">Signed in</span><button type="button" class="text-button" data-collab-signout="${esc(a.username)}">Sign out</button>`:`<a class="text-button" href="/auth/instagram/start?collab=1" title="Log in to Instagram as @${esc(a.username)} in this browser first">Sign in as @${esc(a.username)}</a>`}
  <button type="button" class="icon-button" data-collab-remove="${i}" aria-label="Remove @${esc(a.username)}">${icon('x')}</button></li>`).join(''):'<li class="help">No collaborators yet.</li>';
}
function collaboratorSettings(){
 if(!collabDraft)collabDraft=JSON.parse(JSON.stringify(state.settings.collab_accounts||[]));
 const s=state.settings;
 return `<section class="settings-section" id="collab-section"><h2>Collaborators</h2><p>Invite your other Instagram accounts as collaborators on every grid Reel. Accounts you sign in here accept on their own, on your schedule.</p>
 ${toggle('collab_enabled','Invite collaborators on grid Reels','Trial Reels never get collaborators, since they are meant for non-followers.')}
 <ol class="collab-list" id="collab-list">${collabRows()}</ol>
 <div class="collab-add"><input id="collab-new" placeholder="username" maxlength="31" aria-label="Collaborator username"><button type="button" class="button small" data-collab-add>${icon('plus')}Add</button></div>
 <div class="form-row">${settingSelect('collab_per_post','Invite per post',[[1,'1 account'],[2,'2 accounts'],[3,'3 accounts (Instagram’s limit)']].map(([v,l])=>[v,l]),'With more accounts listed, each Reel invites the next ones in turn.')}${settingSelect('collab_order','Accept order',[['listed','In the order above'],['random','Random']])}</div>
 <div class="form-row">${field('collab_first_hours','First accepts after (hours)','number','From when the Reel publishes. 0 = straight away.','min="0" max="1440"')}${field('collab_gap_hours','Then one more every (hours)','number','Between each account accepting.','min="0" max="1440"')}</div>
 <p class="help">To sign in a collaborator, log in to Instagram as that account in this browser, then press its Sign in link. While your Meta app is in development mode, add each account as an Instagram tester in the app first. Accounts that aren’t signed in still get the invite and accept in the Instagram app.</p></section>`;
}
function bindCollaborators(){
 const section=$('#collab-section');if(!section)return;
 api('/api/collaborators').then(r=>{collabSigned=r.connected;const list=$('#collab-list');if(list)list.innerHTML=collabRows();icons();}).catch(()=>{});
 const redraw=()=>{$('#collab-list').innerHTML=collabRows();icons();};
 const add=()=>{const input=$('#collab-new');const name=input.value.trim().replace(/^@/,'').toLowerCase();if(!/^[a-z0-9._]{1,30}$/.test(name)){toast('Enter an Instagram username: letters, numbers, dots and underscores.',true);return;}if(!collabDraft.some(a=>a.username===name))collabDraft.push({username:name,auto_accept:true});input.value='';redraw();};
 section.addEventListener('keydown',e=>{if(e.target.id==='collab-new'&&e.key==='Enter'){e.preventDefault();add();}});
 section.addEventListener('change',e=>{const i=e.target.dataset.collabAuto;if(i!==undefined)collabDraft[Number(i)].auto_accept=e.target.checked;});
 section.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.collabAdd!==undefined)return add();
  const swap=(i,j)=>{[collabDraft[i],collabDraft[j]]=[collabDraft[j],collabDraft[i]];redraw();};
  if(b.dataset.collabUp!==undefined)return swap(Number(b.dataset.collabUp),Number(b.dataset.collabUp)-1);
  if(b.dataset.collabDown!==undefined)return swap(Number(b.dataset.collabDown),Number(b.dataset.collabDown)+1);
  if(b.dataset.collabRemove!==undefined){collabDraft.splice(Number(b.dataset.collabRemove),1);return redraw();}
  if(b.dataset.collabSignout){await busy(b,async()=>{await api(`/api/collaborators/${encodeURIComponent(b.dataset.collabSignout)}/sign-out`,'POST');collabSigned=collabSigned.filter(a=>a.username!==b.dataset.collabSignout);redraw();toast('Signed out.');});}
 });
}
function tiktokWorkspace(data){
 const tabs=[['queue','Queue'],['review','Review'],['scheduled','Scheduled'],['posted','History']];
 return channelHeader('TikTok','tiktok','<a class="primary" href="#library">Choose footage</a>')+`
 <section class="youtube-queue" aria-label="TikTok posts">
 ${channelQueueHeader('tiktok',tiktokView,tabs)}
 <p class="help">Mirrored posts copy the Reel’s time and caption. TikTok requires you to review each video and approve it for posting.</p>
 ${data.jobs.length?data.jobs.map(job=>{
  const status=job.status==='published'?'Published':job.status==='processing'?'Sending':job.error?'Needs attention':
   !job.approved?'TikTok approval required':job.scheduled_at?'Scheduled':'Unscheduled';
  const review=['draft','queued','failed'].includes(job.status);
  const details=job.status==='published'&&job.post_url?`<a class="button small" href="${safeLink(job.post_url)}" target="_blank" rel="noopener noreferrer">Open</a>`:'';
  return channelPostRow({name:job.name,caption:job.caption,clipId:job.clip_id,format:'Video',
   when:job.published_at||job.scheduled_at,status,tone:job.error?'rust':job.status==='published'?'green':'',
   actions:details+(review?`<button type="button" class="button small" data-tiktok-review="${job.id}">Review</button>`:'')+
    (job.status==='queued'?`<button type="button" class="text-button" data-route="now" data-clip="${job.clip_id}" data-platform="tiktok">Post now…</button>`:'')});
 }).join(''):empty(tiktokView==='review'?'Nothing to review':'No TikTok posts here','Choose footage or let grid Reels mirror into this queue.','','play')}
 ${tiktokOffset||data.more?`<div class="pager"><button class="button small" data-tiktok-page="previous" ${tiktokOffset?'':'disabled'}>Previous</button><span>${tiktokOffset+1}–${tiktokOffset+data.jobs.length}</span><button class="button small" data-tiktok-page="next" ${data.more?'':'disabled'}>Next</button></div>`:''}</section>
 `;
}
function tiktokSettingsBody(t){
 const p=t.preferences,acct=t.active_account;
 const tog=(name,label,help='')=>`<label class="toggle"><div>${label}${help?`<span>${help}</span>`:''}</div><input type="checkbox" name="${name}" ${p[name]?'checked':''}></label>`;
 return `<h2>Account setup</h2><details class="platform-credentials" ${acct?'':'open'}><summary>Publishing method and credentials</summary>
 <form id="tiktok-backend-form"><label>Publishing connection<select name="backend"><option value="direct" ${p.backend==='direct'?'selected':''}>My TikTok developer app</option><option value="zernio" ${p.backend==='zernio'?'selected':''}>Zernio</option></select></label><button class="button small" type="submit">Use this connection</button></form>
 ${p.backend==='zernio'?`<div class="connection"><div><strong>${t.zernio.key_set?'Zernio key saved':'Add a Zernio key'}</strong><p>The key is stored encrypted.</p></div></div>
 <form id="zernio-key-form"><label>Zernio API key<input name="api_key" type="password" autocomplete="new-password" required></label><button class="button small" type="submit">Save Zernio key</button></form>
 ${t.zernio.key_set?`<form id="zernio-profile-form"><label>Zernio profile <select name="profile_id" id="zernio-profiles" required><option value="">Load profiles to choose</option></select></label><button class="button small" type="button" data-zernio-profiles>Load profiles</button><button class="button small" type="submit">Use selected profile</button><p class="help">A profile is your Zernio workspace. Choose the one that should hold your TikTok connection; it is separate from your TikTok account.</p></form>
 <div class="inline-actions">${t.zernio.profile_id?`<a class="button" href="/auth/zernio/start">Connect TikTok through Zernio ${icon('arrow')}</a>`:'<span class="help">Choose a profile to connect TikTok.</span>'}<button class="button small" type="button" data-zernio-refresh>Refresh accounts</button></div>
 <label>TikTok account<select id="zernio-accounts"><option value="">Refresh accounts to choose</option></select></label><button class="button small" type="button" data-zernio-select>Use selected account</button><p class="help">${t.zernio.selected_id?'A TikTok account is selected.':'Choose a connected TikTok account.'}</p>`:''}`:`<details class="tiktok-app" ${t.app?'':'open'}><summary>${t.app?'TikTok app saved':'1. Add your TikTok app'}</summary>
 <form id="tiktok-app-form"><p class="help">Create an app at developers.tiktok.com with <strong>Login Kit</strong> and the <strong>Content Posting API</strong> (Direct Post), scopes <code>user.info.basic</code> and <code>video.publish</code>. Set its redirect URI to <code>${esc(t.redirect_uri)}</code>.</p>
 <div class="form-row"><label>Client key<input name="client_key" autocomplete="off" required></label><label>Client secret<input name="client_secret" type="password" autocomplete="new-password" required></label></div>
 <button class="button small" type="submit">Save TikTok app</button></form></details>
 <div class="connection">${icon('play')}<div><strong>${acct?esc(acct.display_name||'TikTok account'):'No TikTok account connected'}</strong><p>${acct?(acct.error?esc(acct.error):'Connected'):'Connect after saving the app.'}</p></div><div class="inline-actions">${t.app?`<a href="/auth/tiktok/start" class="button">${acct?'Reconnect TikTok':'Connect TikTok'} ${icon('arrow')}</a>`:''}${acct?'<button type="button" class="text-button" data-tiktok-disconnect>Disconnect</button>':''}</div></div>`}
 </details>
 ${acct?`<form id="tiktok-prefs-form" class="channel-defaults"><h2>Posting defaults</h2>
 ${tog('paused','Pause TikTok posting','Nothing goes to TikTok while paused, except posts you drag in yourself.')}
 ${tog('mirror_grid','Post every grid Reel to TikTok too','At the same time as Instagram, with its caption. Move the Reel and the TikTok post follows.')}
 <label>Add to every TikTok caption<textarea name="caption_suffix" rows="2" maxlength="300" placeholder="Optional, e.g. a link-in-bio line">${esc(p.caption_suffix)}</textarea></label>
 <button class="button" type="submit">Save TikTok settings</button></form>
 <div class="tiktok-review-cta"><p><strong>${t.counts.waiting||0} TikTok post${t.counts.waiting===1?'':'s'} waiting for your OK.</strong> TikTok needs you to choose who sees each post and confirm it. Approve them one at a time from the schedule, or several at once here.</p><button type="button" class="button small" data-tiktok-review>Review TikTok posts</button></div>`:''}`;
}
const TT_PRIVACY={PUBLIC_TO_EVERYONE:'Everyone',FOLLOWER_OF_CREATOR:'Followers',MUTUAL_FOLLOW_FRIENDS:'Friends',SELF_ONLY:'Only me'};
async function openTikTokReview(focusId){
 $('#editor-title').textContent='Review for TikTok';$('#editor-body').innerHTML='<p class="help">Checking your TikTok account…</p>';
 if(!$('#editor').open)$('#editor').showModal();
 let info,pending;
 let backend;
 try{[info,{posts:pending,backend}]=await Promise.all([api('/api/tiktok/creator'),api('/api/tiktok/pending')]);}
 catch(e){$('#editor-body').innerHTML=`<p class="editor-error">${esc(e.message)}</p>`;return;}
 if(backend==='zernio'&&!focusId){
  const waiting=pending.filter(p=>!p.approved);
  $('#editor-body').innerHTML=waiting.length?`<p class="help">Open each video to check its content and caption before approving it for TikTok.</p><div class="tt-list">${waiting.map(p=>`<button type="button" class="button" data-review-id="${p.id}">${esc(p.name)} · Review video</button>`).join('')}</div>`:'<p class="help">Nothing is waiting for TikTok approval.</p>';
  $('#editor-body').querySelectorAll('[data-review-id]').forEach(b=>b.addEventListener('click',()=>openTikTokReview(Number(b.dataset.reviewId))));
  return;
 }
 const single=focusId?pending.find(p=>p.id===focusId):null;
 if(focusId&&!single){$('#editor-body').innerHTML='<p class="help">This video is no longer in the review queue.</p>';return;}
 const list=single?[single]:pending.filter(p=>!p.approved);
 if(!list.length){$('#editor-body').innerHTML='<p class="help">Nothing is waiting for TikTok approval.</p>';return;}
 const tooLong=p=>p.duration>info.max_seconds;
 const dis=(flag,label)=>flag?`<span class="help">${label} are turned off in this account’s TikTok settings.</span>`:'';
 $('#editor-body').innerHTML=`<div class="tt-creator">${info.avatar?`<img src="${esc(info.avatar)}" alt="">`:''}<div><span class="help">Posting to</span><strong>${esc(info.nickname||'Your TikTok account')}</strong>${info.username?`<span class="help">@${esc(info.username)}</span>`:''}</div></div>
 <form id="tt-review">
 ${single?`<video class="editor-video" src="/api/preview/${single.clip_id}?video=true" poster="/api/preview/${single.clip_id}" controls playsinline preload="metadata"></video>
  <label class="field">Caption<textarea name="caption" maxlength="2200" rows="4">${esc(single.caption)}</textarea></label>
  <p class="help">Posts ${single.scheduled_at?`${day(single.scheduled_at)} at ${clock(single.scheduled_at)}`:'when scheduled'}.</p>`
 :`<p class="help">Choose for these posts. Untick any you want to review on their own.</p><ul class="tt-list">${list.map(p=>`<li><label><input type="checkbox" name="ids" value="${p.id}" ${tooLong(p)?'disabled':'checked'}><img src="/api/preview/${esc(p.clip_id)}" alt=""><span><strong>${esc(p.name)}</strong><small>${p.scheduled_at?`${day(p.scheduled_at)} ${clock(p.scheduled_at)}`:'Not scheduled'}${tooLong(p)?` · over ${info.max_seconds}s, too long for this account`:''}</small></span></label></li>`).join('')}</ul>`}
 ${single&&tooLong(single)?`<p class="editor-error">This video is longer than the ${info.max_seconds} seconds this account can post on TikTok.</p>`:''}
 <label class="field">Who can see this video<select name="privacy" required><option value="" selected disabled>Choose…</option>${info.privacy_options.map(o=>`<option value="${o}">${TT_PRIVACY[o]||o}</option>`).join('')}</select></label>
 <fieldset class="field tt-allow"><legend>Allow users to</legend>
  <label><input type="checkbox" name="comment" ${info.comment_disabled?'disabled':''}>Comment</label>
  <label><input type="checkbox" name="duet" ${info.duet_disabled?'disabled':''}>Duet</label>
  <label><input type="checkbox" name="stitch" ${info.stitch_disabled?'disabled':''}>Stitch</label>
  ${dis(info.comment_disabled,'Comments')}${dis(info.duet_disabled,'Duets')}${dis(info.stitch_disabled,'Stitches')}</fieldset>
 <label class="toggle field"><span>Disclose video content<span class="help">Turn on if this promotes yourself, a brand, product or service.</span></span><input type="checkbox" name="disclose"></label>
 <div class="tt-disclose" hidden>
  <label class="tt-check"><input type="checkbox" name="brand_own"><span><strong>Your brand</strong>You’re promoting yourself or your own business. The video will be labeled “Promotional content”.</span></label>
  <label class="tt-check"><input type="checkbox" name="brand_paid"><span><strong>Branded content</strong>You’re promoting another brand or a third party. The video will be labeled “Paid partnership”. Branded content can’t be private.</span></label>
 </div>
 <p class="help tt-consent" id="tt-consent"></p>
 <div class="drawer-actions"><button class="primary" type="submit" disabled>Approve for TikTok</button></div>
 <p class="help">TikTok can take a few minutes to process a video after it posts.</p></form>`;
 const form=$('#tt-review'),submit=form.querySelector('[type=submit]');
 const update=()=>{
  const disclose=form.elements.disclose.checked,own=form.elements.brand_own.checked,paid=form.elements.brand_paid.checked;
  form.querySelector('.tt-disclose').hidden=!disclose;
  const priv=form.elements.privacy;const selfOnly=priv.querySelector('option[value=SELF_ONLY]');
  if(selfOnly){selfOnly.disabled=disclose&&paid;if(selfOnly.disabled&&priv.value==='SELF_ONLY')priv.value='';}
  $('#tt-consent').innerHTML=disclose&&paid?'By posting, you agree to TikTok’s <a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noopener">Branded Content Policy</a> and <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>.':'By posting, you agree to TikTok’s <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>.';
  const chosen=single?[single.id]:[...form.querySelectorAll('[name=ids]:checked')].map(b=>Number(b.value));
  submit.disabled=!priv.value||!chosen.length||(disclose&&!own&&!paid)||(single&&tooLong(single));
  submit.textContent=single?'Approve for TikTok':`Approve ${chosen.length} for TikTok`;
 };
 form.addEventListener('change',update);form.addEventListener('input',update);update();
 form.addEventListener('submit',async e=>{e.preventDefault();const f=form.elements;
  const ids=single?[single.id]:[...form.querySelectorAll('[name=ids]:checked')].map(b=>Number(b.value));
  await busy(submit,async()=>{await api('/api/tiktok/approve','POST',{ids,privacy:f.privacy.value,comment:f.comment.checked,duet:f.duet.checked,stitch:f.stitch.checked,disclose:f.disclose.checked,brand_own:f.brand_own.checked,brand_paid:f.brand_paid.checked,caption:single?f.caption.value:null});
   $('#editor').close();toast(`Approved ${ids.length} TikTok post${ids.length===1?'':'s'}.`);await refresh();});});
}
async function bindTikTok(){
 const box=$('#tiktok-settings');if(!box)return;
 const draw=t=>{box.innerHTML=tiktokSettingsBody(t);icons();
  $('#tiktok-backend-form')?.addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget;await busy(e.submitter,async()=>{draw(await api('/api/tiktok/preferences','PUT',{...t.preferences,backend:f.elements.backend.value}));toast('TikTok connection changed. Review queued posts again.');await refresh();});});
  $('#zernio-key-form')?.addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget;await busy(e.submitter,async()=>{draw(await api('/api/tiktok/zernio/key','PUT',{api_key:f.elements.api_key.value}));toast('Zernio key saved.');});});
  $('#zernio-profile-form')?.addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget;await busy(e.submitter,async()=>{draw(await api('/api/tiktok/zernio/profile','PUT',{profile_id:f.elements.profile_id.value}));toast('Zernio profile saved.');});});
  box.querySelector('[data-zernio-profiles]')?.addEventListener('click',async e=>{await busy(e.currentTarget,async()=>{const data=await api('/api/tiktok/zernio/profiles');$('#zernio-profiles').innerHTML='<option value="">Choose a profile…</option>'+data.profiles.map(p=>`<option value="${esc(p.id)}" ${p.id===(data.selected_id||t.zernio.profile_id)?'selected':''}>${esc(p.name)}${p.default?' · default':''}</option>`).join('');if(data.profiles.length===1)$('#zernio-profiles').value=data.profiles[0].id;});});
  box.querySelector('[data-zernio-refresh]')?.addEventListener('click',async e=>{await busy(e.currentTarget,async()=>{const data=await api('/api/tiktok/zernio/accounts');$('#zernio-accounts').innerHTML='<option value="">Choose account…</option>'+data.accounts.map(a=>`<option value="${esc(a.id)}" ${a.id===t.zernio.selected_id?'selected':''}>${esc(a.display_name)}${a.username?' (@'+esc(a.username)+')':''}${a.active?'':' · reconnect needed'}</option>`).join('');});});
  box.querySelector('[data-zernio-select]')?.addEventListener('click',async e=>{const id=$('#zernio-accounts')?.value;if(!id)return toast('Choose a TikTok account.',true);await busy(e.currentTarget,async()=>{draw(await api('/api/tiktok/zernio/account','PUT',{account_id:id}));toast('TikTok account selected. Review queued posts again.');await refresh();});});
  $('#tiktok-app-form')?.addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget;await busy(e.submitter,async()=>{draw(await api('/api/tiktok/app','PUT',{client_key:f.elements.client_key.value,client_secret:f.elements.client_secret.value}));toast('TikTok app saved. Now connect your account.');});});
  $('#tiktok-prefs-form')?.addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget;const values={...t.preferences};Object.keys(values).forEach(k=>{const el=f.elements[k];if(el)values[k]=typeof values[k]==='boolean'?el.checked:el.value;});await busy(e.submitter,async()=>{draw(await api('/api/tiktok/preferences','PUT',values));toast('TikTok settings saved.');});});
  box.querySelector('[data-tiktok-review]')?.addEventListener('click',()=>openTikTokReview());
  box.querySelector('[data-tiktok-disconnect]')?.addEventListener('click',async e=>{if(!confirm('Disconnect TikTok? Upcoming TikTok posts that follow Instagram are removed.'))return;await busy(e.currentTarget,async()=>{draw(await api('/api/tiktok/disconnect','POST'));toast('TikTok disconnected.');});});
 };
 try{draw(await api('/api/tiktok'));}catch(e){box.innerHTML=`<h2>TikTok</h2><p class="editor-error">${esc(e.message)}</p>`;}
}
function publicPagesSettings(){
 return `<section class="settings-section"><h2>Public pages</h2><p>TikTok, Meta and Google ask apps for a website, Terms of Service and a Privacy Policy. Reelflow serves them at your address for this private tool: <a href="/about" target="_blank">About</a> · <a href="/legal/terms" target="_blank">Terms</a> · <a href="/legal/privacy" target="_blank">Privacy</a>. They are templates, not legal advice.</p>
 <div class="form-row">${field('legal_name','Name shown on the pages','text','Your name or business, e.g. TRADES.','maxlength="80"')}${field('legal_email','Contact email','email','Shown for questions and deletion requests.','maxlength="120"')}</div>
 <div class="form-row">${field('tiktok_verify_file','TikTok verification file name','text','From TikTok’s URL properties → URL prefix, e.g. tiktokAbC123.txt.','maxlength="100"')}${field('tiktok_verify_text','Its contents','text','Paste the whole line from the file TikTok gives you.','maxlength="400"')}</div></section>`;
}
function multicamSettings(){
 return `<section class="settings-section"><h2>Multicam editor</h2>${toggle('multicam_enabled','Show the Multicam tab','Upload a DJ mix and camera angles; Reelflow syncs them, cuts on the music, and delivers a full edit and social clips.')}</section>`;
}
function contentMix(){
 const mix=state.settings.content_mix||{};
 return `<section class="settings-section"><h2>Content mix</h2><p>DJ footage is the backbone. Other clip types are sprinkled in between, never back to back.</p>
 ${['talking','bts','promo'].map(kind=>{const rule=mix[kind]||{};return `<div class="mix-row"><strong>${KINDS[kind]}</strong><div class="form-row"><label>Post to<select data-mix="${kind}" data-mix-field="lanes">${[['both','Grid and Trials'],['main','Grid only'],['trial','Trials only']].map(([v,l])=>`<option value="${v}" ${rule.lanes===v?'selected':''}>${l}</option>`).join('')}</select></label><label>At most one every<input type="number" min="0" max="30" data-mix="${kind}" data-mix-field="every" value="${rule.every??3}"><span>posts in each lane</span></label></div></div>`;}).join('')}
 <p class="help">Mark clip types when you upload, per set under Footage library → Sets & mixing, or per clip. Footage subfolders named “talking”, “BTS” or “promo” are detected automatically.</p></section>`;
}
function reelPresentation(){
 return `<section class="settings-section"><h2>Reel covers & export</h2>
 ${settingSelect('cover_mode','Cover selection',[['auto','Automatic · clear frames'],['color','Automatic · favour colour'],['instagram','Let Instagram choose']],'Reelflow samples seven frames and prefers clear, well-exposed images. Override the frame for any clip in the Footage library.')}
 ${settingSelect('story_share','Share to Instagram Stories',[['grid','Grid Reels'],['all','Grid and Trial Reels'],['off','Off']],'After a Reel publishes, its video is also posted as a Story (first 59 seconds if longer). Instagram’s API can’t add the Reel sticker. Sharing Trials to Stories shows them to followers.')}
 ${settingSelect('gpu_mode','Video encoding',[['auto','Use the NVIDIA GPU when available'],['off','CPU only']],state.gpu?.nvenc?`GPU found: ${esc(state.gpu.name)}. Clip exports, funny edits and multicam renders encode on it, and fall back to the CPU if it is busy.`:'No NVIDIA GPU is visible to Reelflow, so encoding uses the CPU. To use one (for example a T1000), pass it to the container; see the README.')}
 ${settingSelect('export_quality','Export quality',[['standard','Standard'],['detail','Higher detail']],'Higher detail uses more storage and bandwidth. Use Rebuild all videos to apply it to existing exports. Both profiles preserve the source framing.')}
 </section>`;
}
let settingsTopic='schedule';
function captionProviderFields(s,toggle){
 const p=state.ai_provider;
 return `<h3>Caption provider</h3>
 <label>Connection<select name="caption_provider_mode">
  <option value="deployment" ${p.custom?'':'selected'}>Deployment default</option>
  <option value="custom" ${p.custom?'selected':''}>Custom OpenAI-compatible endpoint</option>
 </select></label>
 <div id="caption-provider-default" ${p.custom?'hidden':''}>
  ${p.custom?'':`<p class="help">${esc(p.base_url)}</p>`}
  ${p.openrouter_login?`<a href="/auth/openrouter/start" class="button">Sign in with OpenRouter ${icon('arrow')}</a>`:''}
 </div>
 <div id="caption-provider-custom" ${p.custom?'':'hidden'}>
  <label>API base URL<input name="caption_provider_base" type="url" maxlength="2048" value="${p.custom?esc(p.base_url):''}" placeholder="http://your-proxy:8317/v1">
  <span>Use an address the ReelFlow server can reach. Include /v1 if your provider uses it.</span></label>
 </div>
 <label>API key<input name="ai_key" type="password" maxlength="1000" autocomplete="new-password" placeholder="${p.configured?'Leave blank to keep the saved key':'Paste the provider’s API key'}">
 <span>Stored encrypted. Enter a key when switching to a new custom endpoint.</span></label>
 <label>Model ID<input name="ai_model" list="model-options" value="${esc(s.ai_model)}" placeholder="Enter the provider’s model ID"><datalist id="model-options"></datalist></label>
 <button type="button" class="button" data-action="models">Load models from saved endpoint</button>
 ${toggle('ai_vision','Use sampled footage frames','Sampled frames go to your selected provider. Use a vision model, or disable this for text-only models.')}`;
}

function settingsView(){
 const s=state.settings;
 const topics=[
  ['schedule','Schedule',`<section class="settings-section"><h2>Posting rules</h2>${field('timezone','Audience timezone','text','Editable until you know where your audience is. Use an IANA name, e.g. Europe/London.')}${toggle('paused','Pause automatic Instagram posting')}${toggle('dry_run','Dry run','Prepare and review the queue without posting to Instagram.')}${toggle('require_approval','Require approval for new posts','Off means fully automatic. Existing approvals stay as they are.')}${toggle('trials_enabled','Publish Trial Reels','Every clip once. Trials stay Trials; automatic graduation is off.')}<div class="form-row">${field('trials_per_day','Trial Reels per day','number','0 switches Trials off.','min="0" max="10"')}${field('main_per_day','Grid Reels per day','number','0 switches grid posts off.','min="0" max="10"')}</div><div class="form-row">${field('preview_days','Schedule preview (days)','number','','min="1" max="90"')}${field('min_gap_days','Same clip, lane gap (days)','number','','min="0" max="90"')}</div>${field('song_gap_days','Days between clips of the same song','number','Applies to automatic scheduling. Manual slots and specific dates can override it.','min="0" max="30"')}<p class="help">Grid Reels are shared to your profile and feed. Trials reach non-followers first and stay off your grid. Trial eligibility is checked by Instagram when publishing. There is no fallback that silently publishes a Trial to your main feed.</p><h3>Posting times</h3><div class="form-row">${field('posting_start_hour','First posting hour','number','24-hour time, in the audience timezone.','min="0" max="22"')}${field('posting_end_hour','Last posting hour','number','Allow at least 90 minutes between posts to the same destination.','min="1" max="23"')}</div>${toggle('learn_timing','Learn posting times from engagement','Off uses your preferred weekday hour and spreads extra posts across your window.')}<h3>Preferred hour by weekday</h3><div class="week-hours">${['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((d,i)=>`<label>${d}<input type="number" name="hour_${i}" min="0" max="23" value="${s.schedule_hours[i]}" aria-label="${d} starting hour"></label>`).join('')}</div><p class="help">24-hour format. One grid slot favours this hour, within your posting window; extra posts and Trials spread across that window. When timing learning is on, five mature same-weekday observations unlock timing choices; every fifth date explores another hour.</p></section>`],
  ['captions','Captions',`<section class="settings-section"><h2>Captions & voice</h2><p>The account’s previous posts lead. These notes steer the result for any artist, business or creator.</p>${field('brand_name','Account / brand name') }<label>What is this account about?<textarea name="business_context">${esc(s.business_context)}</textarea></label><label>Voice & factual guardrails<textarea name="voice_notes" maxlength="4000">${esc(s.voice_notes)}</textarea></label><label>Custom caption instructions<textarea name="caption_instructions" maxlength="4000" placeholder="e.g. Write like us: dry humour, lowercase, no emojis. One short sentence. Never say ‘big things coming’.">${esc(s.caption_instructions)}</textarea><span>Sent to the caption model with every new caption and rewrite. Set tone, wording, hashtags or phrases to avoid. Existing captions stay as they are until you choose Rewrite caption. Factual accuracy and the caption format still apply.</span></label>${captionRules(s)}${captionProviderFields(s,toggle)}</section>${hashtagLibrary()}`],
  ['instagram','Reels',`${collaboratorSettings()}`],
  ['footage','Footage',`${reelPresentation()}${contentMix()}${multicamSettings()}`],
  ['system','System',`<section class="settings-section"><h2>Keep the footage going</h2>${toggle('conserve','Automatically conserve footage','Use the lighter rhythm below when stock is low or a footage break would exhaust the library.')}<div class="form-row">${field('conserve_every_days','Conservation: post every N days','number','','min="2" max="14"')}${field('conserve_main_per_day','Grid Reels per active day','number','Never exceeds your normal daily count.','min="1" max="10"')}</div>${field('conserve_trials_per_day','Trial Reels per active day','number','Never exceeds your normal daily count.','min="1" max="10"')}${field('low_watermark','Low-footage threshold (clips)','number','','min="0" max="365"')}${field('drought_until','No new footage until','date','Clear this date when you are filming again. If your conservation pace still cannot cover the gap, you get an alert.')}<div class="form-row">${field('ntfy_url','ntfy server','url')}${field('ntfy_topic','ntfy topic','text','Use a private topic or an authenticated server.')}</div><label>ntfy access token<input name="ntfy_token" type="password" autocomplete="new-password" placeholder="${state.ntfy_token_set?'Token stored. Leave blank to keep it.':'Optional bearer token'}"></label><button type="button" class="button small" data-action="notify">Send a test notification</button><p class="help">Save changes before testing. Low stock alerts are limited to once per day, failures have durable delivery retries, and post problems include a recovery prompt.</p></section>${publicPagesSettings()}`]
 ];
 return header('Settings','')+`<form id="settings-form" class="workspace-settings">
  <div class="settings-topics" role="group" aria-label="Settings section">${topics.map(([id,label])=>`<button type="button" class="tab" data-settings-topic="${id}" aria-pressed="${settingsTopic===id}">${label}</button>`).join('')}</div>
  ${topics.map(([id,label,content])=>`<section class="settings-topic" aria-label="${label}" data-topic-panel="${id}" ${settingsTopic===id?'':'hidden'}>${content}</section>`).join('')}
  <div class="save-bar"><button class="primary" type="submit">Save settings</button></div>
 </form>`;
}
function instagramConnection(){
 return `<section class="settings-section"><h2>Account setup</h2><div class="inline-actions"><a href="/auth/instagram/start" class="button">${state.account?'Reconnect Instagram':'Connect Instagram'} ${icon('arrow')}</a>${state.account?'<button type="button" data-action="disconnect" class="text-button">Disconnect</button>':''}</div><p class="help">${state.meta_configured?'The Meta app is configured.':'Add META_APP_ID and META_APP_SECRET to compose.yaml, set your public HTTPS URL, and restart Docker. The deployment guide covers the exact redirect URL and permissions.'}</p><p class="help">Redirect URL: <code>${esc(state.public_url)}/auth/instagram/callback</code></p></section>`;
}
function connectionWorkspace(page){
 const id=page==='connect-youtube'?'youtube':page==='connect-tiktok'?'tiktok':'instagram';
 const panels={
  instagram:()=>instagramConnection(),
  youtube:()=>youtubeSetup(youtubeData)+youtubePreferences(youtubeData)+`<section class="youtube-panel youtube-folder"><h2>Watched set folder</h2><code>${esc(youtubeData.folder)}</code><p class="help">Use this folder for large finished sets.</p><div class="inline-actions"><button class="button small" type="button" data-yt-control="scan">Scan sets</button>${youtubeData.connected?`<button type="button" class="button small" data-yt-control="pause">${youtubeData.preferences.paused?'Resume':'Pause'} automatic uploads</button>`:''}</div></section>`,
  tiktok:()=>'<section id="tiktok-settings" class="settings-section"><p class="help">Loading TikTok settings…</p></section>',
 };
 return header('Connections','')+`<div class="connections-list" role="group" aria-label="Channel settings">
 ${Object.entries(channelNames).map(([key,label])=>{const item=channelStatus(key);return `<a href="${channelLinks[key]}" ${id===key?'aria-current="true"':''}><strong>${label}</strong><span>${esc(item.name||channelStates[item.state])}</span>${item.name?badge(channelStates[item.state],item.state==='connected'?'green':item.state==='reconnect'?'rust':''):''}</a>`;}).join('')}
 </div><div class="connection-content" aria-label="${channelNames[id]} settings">${panels[id]()}</div>`;
}
function openSettingsTopic(id){
 settingsTopic=id;
 document.querySelectorAll('[data-settings-topic]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.settingsTopic===id)));
 document.querySelectorAll('[data-topic-panel]').forEach(section=>section.hidden=section.dataset.topicPanel!==id);
}
function bindTray(){
 const tray=$('.schedule-tray');if(!tray)return;
 loadTray();
 let timer;
 tray.addEventListener('input',e=>{if(e.target.id!=='tray-search')return;trayQuery=e.target.value;clearTimeout(timer);timer=setTimeout(loadTray,250);});
 tray.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.trayTab){trayTab=b.dataset.trayTab;tray.outerHTML=scheduleTray();icons();bindTray();return;}
  if(b.dataset.releaseKind){await busy(b,async()=>{await api('/api/schedule/release','POST',{kind:b.dataset.releaseKind,id:b.dataset.releaseId});toast('Handed back to the automatic schedule.');await refresh();});}
 });
}
function bindForms(){
 bindCaptionTools();
 bindTikTok();
 bindCollaborators();
 bindTray();
 bindMulticam();
 bindTagLibrary();
 $('#instagram-lane')?.addEventListener('change',e=>{filter=e.currentTarget.value;offset=0;render();});
 $('#schedule-filter')?.addEventListener('change',e=>{scheduleFilter=e.currentTarget.value;render();});
 const libraryTools=$('#library-tools');
 libraryTools?.addEventListener('toggle',e=>{
  libraryToolsOpen=e.currentTarget.open;
  $('.footage-grid')?.classList.toggle('show-selection',libraryToolsOpen);
 });
 $('#settings-form')?.addEventListener('invalid',e=>{
  const panel=e.target.closest('[data-topic-panel]');
  if(panel?.hidden)openSettingsTopic(panel.dataset.topicPanel);
 },true);
 $('.sets-panel')?.addEventListener('toggle',e=>{setsOpen=e.currentTarget.open;});
 document.querySelectorAll('[data-set-kind]').forEach(select=>select.addEventListener('change',async()=>{select.disabled=true;try{await api('/api/batches/'+encodeURIComponent(select.dataset.setKind),'PATCH',{kind:select.value});toast(`Set marked as ${KINDS[select.value]}. The queue has been rebuilt.`);await refresh();}catch(e){toast(e.message,true);select.disabled=false;}}));
 document.querySelectorAll('[data-set-mode]').forEach(select=>select.addEventListener('change',async()=>{select.disabled=true;try{await api('/api/batches/'+encodeURIComponent(select.dataset.setMode),'PATCH',{mode:select.value});toast(select.value==='next'?'This set posts next, in order. The queue has been rebuilt.':'This set is mixed into the queue.');await refresh();}catch(e){toast(e.message,true);select.disabled=false;}}));
 const scheduleForm=$('#schedule-form');if(scheduleForm){scheduleForm.addEventListener('input',()=>{scheduleDraft=Object.fromEntries(['preview_days','trials_per_day','main_per_day'].map(k=>[k,scheduleForm.elements.namedItem(k).value]));});scheduleForm.addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;await busy(e.submitter,async()=>{const values=Object.fromEntries(['preview_days','trials_per_day','main_per_day'].map(k=>[k,Number(form.elements.namedItem(k).value)]));await api('/api/settings','PATCH',{values});scheduleDraft=null;toast('Schedule rebuilt. Publishing controls are unchanged.');await refresh();});});}
 const form=$('#settings-form');
 const mode=form?.elements.caption_provider_mode;
 mode?.addEventListener('change',()=>{
  const custom=mode.value==='custom';
  $('#caption-provider-default').hidden=custom;
  $('#caption-provider-custom').hidden=!custom;
  $('#model-options').innerHTML='';
 });
 if(form)form.addEventListener('submit',async e=>{e.preventDefault();await busy(e.submitter,async()=>{const fd=new FormData(form);const values={};Object.keys(state.settings).forEach(k=>{if(['schedule_hours','content_mix','hashtag_groups','collab_accounts'].includes(k))return;const el=form.elements.namedItem(k);if(!el)return;const type=typeof state.settings[k];values[k]=type==='boolean'?el.checked:type==='number'?Number(el.value):el.value;});values.schedule_hours=Array.from({length:7},(_,i)=>Number(fd.get('hour_'+i)));if(tagGroups)values.hashtag_groups=tagGroups;if(collabDraft)values.collab_accounts=collabDraft;values.content_mix=Object.fromEntries(['talking','bts','promo'].map(kind=>[kind,{lanes:form.querySelector(`[data-mix="${kind}"][data-mix-field="lanes"]`).value,every:Number(form.querySelector(`[data-mix="${kind}"][data-mix-field="every"]`).value)}]));const custom=fd.get('caption_provider_mode')==='custom';
 const base_url=fd.get('caption_provider_base')?.trim()||'';
 const ai_key=fd.get('ai_key')||'',ntfy_token=fd.get('ntfy_token')||'';
 if(mode&&(custom!==state.ai_provider.custom||(custom&&(base_url!==state.ai_provider.base_url||ai_key)))){
  await api('/api/ai/provider','PUT',{custom,base_url,key:custom?ai_key:''});
 }
 const defaultKey=custom?'':ai_key;
 if(defaultKey||ntfy_token)await api('/api/keys','POST',{ai_key:defaultKey,ntfy_token});
 await api('/api/settings','PATCH',{values});tagsDirty=false;collabDraft=null;scheduleDraft=null;toast('Settings saved. The future queue has been updated.');await refresh();});});
 const zone=$('#drop-zone');if(zone){zone.addEventListener('dragover',e=>{e.preventDefault();zone.classList.add('dragging');});zone.addEventListener('dragleave',()=>zone.classList.remove('dragging'));zone.addEventListener('drop',e=>{e.preventDefault();zone.classList.remove('dragging');uploadDialog(e.dataTransfer.files);});}
}
async function busy(button,fn){if(button)button.disabled=true;try{await fn();}catch(e){toast(e.message,true);}finally{if(button)button.disabled=false;}}
function uploadDialog(files){
 const list=[...files];if(!list.length)return;
 $('#editor-title').textContent='Add footage';
 $('#editor-body').innerHTML=`<form id="upload-form"><p class="editor-name">${list.length} video${list.length===1?'':'s'} · ${(bytes=>bytes>=1e9?(bytes/1e9).toFixed(2)+' GB':Math.max(1,Math.round(bytes/1e6))+' MB')(list.reduce((n,f)=>n+f.size,0))}</p>
 <label class="field">Set name<input name="batch_name" maxlength="80" placeholder="e.g. Mojo's · 14 Nov"><span>Optional. Helps you find this set in the library.</span></label>
 <label class="field">What’s in it?<select name="kind">${kindOptions('performance')}</select><span>Talking, behind-the-scenes and promo clips are sprinkled between DJ clips. Set the spacing in Settings → Content mix.</span></label>
 <fieldset class="field choice"><legend>How should this set post?</legend>
 <label><input type="radio" name="mode" value="mix" checked><span><strong>Mix it in (recommended)</strong>Spread these clips through the queue alongside earlier sets, so followers get a little of each night.</span></label>
 <label><input type="radio" name="mode" value="next"><span><strong>Keep together, post next</strong>Post this set before everything else, in filename order. Good for promoting a recent gig.</span></label></fieldset>
 <div class="drawer-actions"><button class="primary" type="submit">${icon('upload')}Upload ${list.length===1?'video':list.length+' videos'}</button></div></form>`;
 $('#upload-form').addEventListener('submit',e=>{e.preventDefault();const form=e.currentTarget;$('#editor').close();uploadFiles(list,'instagram',{name:form.elements.batch_name.value.trim(),mode:form.elements.mode.value,kind:form.elements.kind.value});});
 $('#editor').showModal();
}
async function uploadFiles(files,destination='instagram',set=null){const batch=destination==='instagram'?Array.from(crypto.getRandomValues(new Uint8Array(10)),b=>b.toString(16).padStart(2,'0')).join(''):'';const query=destination==='youtube'?'?destination=youtube':`?batch=${batch}&mode=${set?.mode||'mix'}&kind=${set?.kind||'performance'}&batch_name=${encodeURIComponent(set?.name||'')}`;for(let i=0;i<files.length;i++){const f=files[i];toast(`Uploading ${i+1}/${files.length}: ${f.name}`);const fd=new FormData();fd.append('file',f);try{await api('/api/upload'+query,'POST',fd);}catch(e){toast(e.message,true);return;}}toast(destination==='youtube'?'Set received. It will appear after intake.':'Footage uploaded. The worker will prepare settled files on its next pass.');location.hash=destination==='youtube'?'youtube':'library';await refresh();}
function chooseUpload(destination='instagram'){let input=document.createElement('input');input.type='file';input.accept='.mp4,.mov,.m4v,.mkv,.webm';input.multiple=true;input.addEventListener('change',()=>destination==='instagram'?uploadDialog(input.files):uploadFiles(input.files,destination));input.click();}
function postNowControl(job){
 if(postingNow(job))return '<p class="notice post-now-tools">Post now requested. Check Activity for the result.</p>';
 if(!['queued','retry'].includes(job.status))return '';
 const disabled=job.lane==='trial'&&state.settings.dry_run;
 const help=disabled?'<p class="help">Turn off Dry run to send a Trial Reel.</p>':'';
 return `<div class="post-now-tools"><button class="primary" type="button" data-post-now="${job.id}" ${disabled?'disabled':''}>Post now…</button>${help}</div>`;
}
function publishedTools(job){
 if(job.status!=='published')return '';
 const url=job.permalink|| (state.account?.username?`https://www.instagram.com/${encodeURIComponent(state.account.username)}/reels/`:'https://www.instagram.com/');
 return `<div class="post-now-tools">
  <a class="button" href="${safeLink(url)}" target="_blank" rel="noopener noreferrer">Open on Instagram ${icon('external')}</a>
  <details class="batch-guidance">
   <summary>Remove & repost</summary>
   <p class="help">Delete the Reel on Instagram, or archive it if Instagram offers that option. Then confirm below to put it back in the queue for review.</p>
   <button class="button" type="button" data-job-action="confirm_removed" data-id="${job.id}">I removed it — requeue</button>
  </details>
 </div>`;
}
async function openJob(id){const job=records.find(r=>r.id===Number(id));if(!job)return;
 $('#editor-title').textContent=job.status==='published'?'Published Reel':'Review Reel';
 const editable=['queued','retry','failed'].includes(job.status);const local=job.scheduled_at?new Date(job.scheduled_at*1000):null;const localValue=local?new Date(local.getTime()-local.getTimezoneOffset()*60000).toISOString().slice(0,16):'';
 $('#editor-body').innerHTML=`<video class="editor-video" src="/api/preview/${job.clip_id}?video=true" poster="/api/preview/${job.clip_id}" controls playsinline preload="metadata"></video><p class="editor-name">${esc(job.name)} · ${laneTag(job.lane)} · Post #${job.id}</p><form id="job-form"><label class="field">Caption<textarea name="caption" maxlength="2200" ${editable?'':'readonly'}>${esc(job.caption)}</textarea></label>${editable?`<label class="field">Posting time (${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)})<input type="datetime-local" name="scheduled_at" value="${localValue}"><span>Changing this pins the time. The queue displays ${esc(state.settings.timezone)}.</span></label><label class="toggle field"><span>Approved for automatic posting</span><input type="checkbox" name="approved" ${job.approved?'checked':''}></label><label class="toggle field"><span>Keep this posting time pinned</span><input type="checkbox" name="pinned" ${job.pinned?'checked':''}></label><div class="drawer-actions"><button class="primary" type="submit">Save changes</button><button class="button danger" type="button" data-job-action="reject" data-id="${job.id}">Reject post</button></div>`:''}${job.error?`<p class="editor-error">${esc(job.error)}</p>`:''}${job.reason?`<p class="editor-help">${esc(job.reason)}</p>`:''}</form>${postNowControl(job)}${job.status==='failed'?`<div class="drawer-actions"><button class="button" data-job-action="retry" data-id="${job.id}">Retry after fixing</button></div>`:''}${job.status==='rejected'?`<button class="button" data-job-action="restore" data-id="${job.id}">Restore to queue</button>`:''}${job.status==='uncertain'?`<div class="notice"><p>Check the Instagram account before choosing. These actions resolve the duplicate-prevention hold.</p></div><label class="field">Instagram media ID (optional)<input id="resolved-media-id" inputmode="numeric"></label><div class="inline-actions"><button class="button" data-job-action="confirm_posted" data-id="${job.id}">I confirmed it posted</button><button class="button danger" data-job-action="confirm_not_posted" data-id="${job.id}">I confirmed it did not post</button></div>`:''}${publishedTools(job)}${job.status==='published'||job.collaborators?`<section class="clip-history" id="job-extras">${job.collaborators?`<h3>Collaborators</h3><p class="help">Invited: ${esc(job.collaborators.split(',').map(u=>'@'+u).join(', '))}</p>`:''}</section>`:''}`;
 if(job.status==='published')api(`/api/jobs/${job.id}/collaborators`).then(({collaborators,story})=>{const box=$('#job-extras');if(!box)return;
  const people=collaborators.length?`<h3>Collaborators</h3><ul>${collaborators.map(c=>`<li><strong>@${esc(c.username)}</strong> <span>${c.status==='accepted'?`Accepted ${day(c.accepted_at)} ${clock(c.accepted_at)}`:c.status==='pending'?`Accepts ${day(c.due_at)} ${clock(c.due_at)}`:c.status==='manual'?esc(c.error||'Accept in the Instagram app'):esc('Not accepted: '+c.error)}</span></li>`).join('')}</ul>`:box.innerHTML;
  const storyLine=story?`<h3>Story</h3><p class="help">${story.status==='published'?'Shared to Stories.':story.status==='failed'?esc('Not shared: '+story.error):'Sharing to Stories…'}</p>`:'';
  box.innerHTML=people+storyLine;}).catch(()=>{});
 $('#job-form')?.addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;await busy(e.submitter,async()=>{const fd=new FormData(form);let data={caption:fd.get('caption'),approved:form.elements.approved.checked,pinned:form.elements.pinned.checked};if(fd.get('scheduled_at')!==localValue&&fd.get('scheduled_at'))data.scheduled_at=new Date(fd.get('scheduled_at')).getTime()/1000;await api('/api/jobs/'+job.id,'PATCH',data);$('#editor').close();toast('Post updated.');await refresh();});});
 $('#editor').showModal();
}
function clipExport(clip){
 if(!canRewrite(clip))return `<div class="empty-state">${icon('film')}${clip.rebuilding?'<p>Rebuilding from the original footage. Check back when the export is ready.</p>':''}</div>`;
 const url='/api/preview/'+encodeURIComponent(clip.id);
 return `<video class="editor-video clip-export" src="${url}?video=true" poster="${url}" controls playsinline preload="metadata"></video>
 <div class="clip-export-tools"><a class="button small" href="${url}?video=true" download="${esc(clip.name.replace(/\.[^.]+$/, '')+'.mp4')}">Download export</a><p class="help" id="clip-export-size">Video file sent to Instagram</p></div>`;
}
function coverControls(clip){
 const mode=state.settings.cover_mode;
 const automatic=mode==='color'?clip.cover_color_ms:mode==='auto'?clip.cover_auto_ms:null;
 const offset=clip.cover_manual_ms??automatic;
 const label=clip.cover_manual_ms!=null?'Selected frame':offset!=null?'Automatic cover':mode==='instagram'?'Instagram chooses the cover':'Automatic cover pending';
 return `<section class="clip-cover" aria-labelledby="clip-cover-heading">
 <h3 id="clip-cover-heading">Reel cover</h3>
 ${offset!=null?`<img id="clip-cover-preview" src="/api/clips/${clip.id}/cover" alt="Saved Reel cover frame">`:''}
 <p id="clip-cover-label" class="help" role="status">${label}${offset!=null?` · ${(offset/1000).toFixed(2)}s`:''}</p>
 <div class="inline-actions"><button type="button" class="button small" id="clip-cover-pick" disabled>Use current frame</button>
 <button type="button" class="button small" id="clip-cover-reset" ${clip.cover_manual_ms==null?'disabled':''}>Use cover setting</button></div>
 <p class="help">Scrub the video to pick a frame, then save footage.</p></section>`;
}
const fmtTime=t=>`${Math.floor(t/60)}:${String(Math.floor(t%60)).padStart(2,'0')}.${Math.floor((t%1)*10)}`;
let mcData=null,mcMix=null,mcCams=[],mcMain=0,mcBusy=false,mcPoll=null,mcDraftId=null;
const AUDIO_EXT=/\.(wav|aiff?|flac|mp3|m4a)$/i,VIDEO_EXT=/\.(mp4|mov)$/i;
const fmtSize=b=>b>=1e9?(b/1e9).toFixed(1)+' GB':Math.max(1,Math.round(b/1e6))+' MB';
const fileName=f=>f.file?f.file.name:f.upload||f.source;
const mcActive=j=>['queued','running','cancelling'].includes(j.status);
function mcInputs(){
 const cam=(c,i)=>`<li class="mc-cam"><label class="mc-main" title="Main camera"><input type="radio" name="mc-main" value="${i}" ${mcMain===i?'checked':''}>Main</label><input class="mc-label" data-mc-label="${i}" maxlength="40" value="${esc(c.label)}" aria-label="Name for camera ${i+1}"><span class="mc-file">${esc(fileName(c))}${c.size?` · ${fmtSize(c.size)}`:''}</span><button type="button" class="icon-button" data-mc-remove="cam:${i}" aria-label="Remove camera ${i+1}">${icon('x')}</button></li>`;
 return `<div class="mc-slot"><strong>Mix</strong>${mcMix?`<span class="mc-file">${esc(fileName(mcMix))}${mcMix.size?` · ${fmtSize(mcMix.size)}`:''}</span><button type="button" class="icon-button" data-mc-remove="mix" aria-label="Remove the mix">${icon('x')}</button>`:'<span class="help">Add the audio of the set: the desk recording or a bounce.</span>'}</div>
 <div class="mc-slot mc-cams"><strong>Cameras</strong>${mcCams.length?`<ol>${mcCams.map(cam).join('')}</ol>`:'<span class="help">Add 1 to 8 camera videos (MP4 or MOV). They sync themselves to the mix, so start times don’t matter.</span>'}</div>`;
}
function mcJob(j){
 const r=j.result||{};const active=mcActive(j);
 const tone=j.status==='done'?'green':['failed','interrupted'].includes(j.status)?'rust':'';
 const label={draft:'Collecting files',queued:'Queued',running:'Working',cancelling:'Cancelling',done:'Finished',failed:'Failed',interrupted:'Interrupted',cancelled:'Cancelled'}[j.status]||j.status;
 const facts=[r.bpm?`${Math.round(r.bpm)} BPM`:'',r.drops?`${r.drops} drop${r.drops===1?'':'s'}`:'',r.clips?.length?`${r.clips.length} clip${r.clips.length===1?'':'s'}`:''].filter(Boolean).join(' · ');
 return `<article class="mc-job" data-mc-job="${j.id}"><div class="mc-job-head"><h3>${esc(j.name)}</h3>${badge(label,tone)}</div>
 ${active?`<p class="help">${esc(j.stage)}</p><progress max="1" value="${j.progress}"></progress><p class="help">${Math.round(j.progress*100)}%</p>`:''}
 ${j.message?`<p class="${['failed','interrupted'].includes(j.status)?'editor-error':'help'}">${esc(j.message)}</p>`:''}
 ${facts?`<p class="help">${esc(facts)}</p>`:''}${r.guide?`<p class="help">AI: ${esc(r.guide)}</p>`:''}
 ${r.clips?.length?`<ul class="mc-clips">${r.clips.map(c=>`<li>${esc(c.title||'Clip')} <span>${Math.round(c.duration||0)}s${c.look&&c.look!=='none'?' · '+esc(c.look):''}</span></li>`).join('')}</ul>`:''}
 <div class="inline-actions">${j.status==='draft'?`<button type="button" class="button small" data-mc-open="${j.id}">Open inputs</button>`:''}${active?`<button type="button" class="text-button" data-mc-action="cancel" data-id="${j.id}">Cancel</button>`:''}${['failed','interrupted','cancelled'].includes(j.status)?`<button type="button" class="button small" data-mc-action="retry" data-id="${j.id}">Retry</button>`:''}${r.full&&!r.youtube&&j.status==='done'?`<a class="button small" href="/api/multicam/jobs/${j.id}/full" download>${icon('upload')}Download full edit</a>`:''}${r.queued?`<a class="text-button" href="#library">See clips in the library</a>`:''}${r.youtube_job_id?`<button type="button" class="text-button" data-mc-youtube="${r.youtube_job_id}">Review full set on YouTube</button>`:r.youtube?'<a class="text-button" href="#youtube">Open YouTube</a>':''}${!active?`<button type="button" class="text-button" data-mc-action="delete" data-id="${j.id}">Delete</button>`:''}</div>
 ${j.log?.length?`<details class="mc-log"><summary>Engine log</summary><pre>${esc(j.log.join('\n'))}</pre></details>`:''}</article>`;
}
function mcJobs(data){return data.jobs.length?data.jobs.map(mcJob).join(''):'<p class="help">Finished edits and their progress appear here.</p>';}
function multicamView(data){
 const sources=data.sources||[];
 const choice=(name,options,checked)=>options.map(([v,l,h])=>`<label><input type="radio" name="${name}" value="${v}" ${v===checked?'checked':''}><span><strong>${l}</strong>${h?esc(h):''}</span></label>`).join('');
 return header('Multicam','Sync camera angles to a mix and create a full set and clips.')+`<div class="mc-layout">
 <form id="mc-form" class="mc-form">
 <section class="mc-step"><h2><span>1</span>The set</h2><label class="field">Name<input name="name" maxlength="80" placeholder="e.g. Mojo’s · 14 Nov" value="${esc(mcData?.draftName||'')}"></label></section>
 <section class="mc-step"><h2><span>2</span>Mix and cameras</h2>
 <div class="mc-shared"><p class="help">${mcDraftId?`Shared edit ${esc(mcDraftId)}. Either of you can open it under Edits after signing in.`:'Want to add files from two computers? Create a shared edit, then open it from either signed-in browser.'}</p><div class="inline-actions">${mcDraftId?`<button type="button" class="button small" data-mc-save>Save selected files</button><button type="button" class="button small" data-mc-refresh>Refresh inputs</button>`:'<button type="button" class="button small" data-mc-create>Create shared edit</button>'}</div></div>
 <div class="mc-drop" id="mc-drop">${icon('upload')}<p><strong>Drop the mix and camera videos here</strong><br>Audio files become the mix; MP4 and MOV files become cameras.</p><button type="button" class="button small" data-mc-pick>Choose files</button><input type="file" id="mc-files" multiple accept=".wav,.aif,.aiff,.flac,.mp3,.m4a,.mp4,.mov" hidden></div>
 ${sources.length?`<details class="mc-sources"><summary>Use files already on the server (${sources.length})</summary><ul>${sources.map(f=>`<li><span>${esc(f.path)} · ${fmtSize(f.size)}</span><button type="button" class="text-button" data-mc-source="${esc(f.path)}" data-kind="${f.kind}">${f.kind==='audio'?'Use as the mix':'Add as a camera'}</button></li>`).join('')}</ul></details>`:`<p class="help">Huge files? Copy them into <code>${esc(data.source_folder)}</code> on the server and pick them here instead of uploading.</p>`}
 <div id="mc-inputs">${mcInputs()}</div></section>
 <section class="mc-step"><h2><span>3</span>What to make</h2>
 <label class="toggle field"><span>Full edit (16:9)</span><input type="checkbox" name="full" checked></label>
 <label class="toggle field"><span>Add the full set to YouTube for review</span><input type="checkbox" name="youtube" checked></label>
 <label class="field">Social clips (9:16)<select name="clips">${[[12,'12 clips'],[6,'6 clips'],[20,'20 clips'],[30,'30 clips'],[0,'As many as the music offers'],[-1,'None']].map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select><span>Whole musical phrases: build-up and drop, drop, groove and breakdown moments that start on a bar line and land on the downbeat.</span></label>
 <label class="toggle field"><span>Add the clips to the Instagram queue</span><input type="checkbox" name="queue" checked></label>
 <label class="toggle field"><span>Remove spoken gaps from the full edit and clips</span><input type="checkbox" name="trim_talk" checked></label><p class="help">Reelflow removes sustained gaps it can identify confidently. Review the finished edit before publishing.</p>
 <label class="field">Spoken ranges to remove from both outputs<textarea name="remove_ranges" rows="3" placeholder="12:30-13:15&#10;28:00-28:40"></textarea><span>Optional. One start–end range per line, measured from the beginning of the mix. Use this for gaps the automatic pass misses.</span></label>
 <label class="field">In the queue<select name="mode"><option value="mix">Mix them in with everything else</option><option value="next">Keep together, post next</option></select></label></section>
 <section class="mc-step"><h2><span>4</span>Style</h2>
 <fieldset class="field choice compact"><legend>Pace</legend>${choice('pace',[['chilled','Chilled','Longer holds, fewer cuts.'],['balanced','Balanced','Follows the music: quick in drops, long in breakdowns.'],['energetic','Energetic','More cuts, still on the beat.']],'balanced')}</fieldset>
 <fieldset class="field choice compact"><legend>Looks on the clips</legend>${choice('looks',[['auto','Mix it up','About a third in black and white, the rest rotating warm, vivid, vintage and film looks.'],['off','Natural colour','']],'auto')}</fieldset>
 <label class="field">Quality<select name="quality"><option value="1080">1080p · fastest</option><option value="2160">4K · slower, for big screens</option></select></label>
 <label class="field">Notes for the AI (optional)<textarea name="notes" maxlength="2000" rows="3" placeholder="e.g. The big drop is at 42:10. Skip the first five minutes. Stay on the booth camera from 1:05:00 to 1:06:30."></textarea><span>Your caption AI turns these into settings: drops, parts to keep out of clips and camera preferences. The engine still makes every cut on the music. Facts here also go to the clip captions.</span></label></section>
 <div class="drawer-actions"><button class="primary" type="submit" id="mc-start">${icon('spark')}Make the edit</button></div>
 <progress id="mc-upload" max="1" value="0" hidden></progress><p id="mc-status" class="help" role="status"></p>
 </form>
 <aside class="mc-side"><h2>Edits</h2><div id="mc-jobs">${mcJobs(data)}</div>
 <section class="side-section"><h3>How it cuts</h3><p>Every camera syncs to the mix by its sound. Cuts land on bar lines and phrase starts, always on a drop’s first downbeat: quick through drops, building through build-ups, long in breakdowns, and never a rigid back-and-forth.</p><p class="help">Each clip opens on a different camera, so two clips from one song never look the same.</p></section></aside></div>`;
}
function mcAddFiles(files){
 let skipped=0;
 for(const file of files){
  if(AUDIO_EXT.test(file.name))mcMix={file,size:file.size};
  else if(VIDEO_EXT.test(file.name)&&mcCams.length<8)mcCams.push({file,size:file.size,label:'Camera '+String.fromCharCode(65+mcCams.length)});
  else skipped++;
 }
 if(skipped)toast(`Skipped ${skipped} file${skipped===1?'':'s'}: use WAV, AIFF, FLAC, MP3 or M4A for the mix and MP4 or MOV for cameras (up to 8).`,true);
 $('#mc-inputs').innerHTML=mcInputs();icons();
}
async function mcUpload(jobId,file,onProgress){
 const chunk=mcData.chunk||64*1024*1024;let offset=0,name=file.name;
 const uploadName=crypto.randomUUID().slice(0,8)+'-'+file.name;
 while(true){
  const end=Math.min(file.size,offset+chunk),final=end>=file.size;let tries=0,res;
  for(;;){
   try{
    const r=await fetch(`/api/multicam/jobs/${jobId}/upload?name=${encodeURIComponent(uploadName)}&offset=${offset}&final=${final}`,{method:'POST',headers:{'X-CSRF-Token':state.csrf,'Content-Type':'application/octet-stream'},body:file.slice(offset,end)});
    res=await r.json().catch(()=>({detail:`Upload failed (HTTP ${r.status}).`}));
    if(!r.ok)throw new Error(typeof res.detail==='string'?res.detail:'Upload failed.');
    break;
   }catch(e){if(++tries>=5)throw e;await new Promise(r=>setTimeout(r,2000*tries));}
  }
  if(res.resend_from!==undefined){offset=res.resend_from;continue;}
  offset=end;onProgress(offset);if(res.name)name=res.name;
  if(final)return name;
 }
}
async function mcOpenDraft(id){
 const data=await api(`/api/multicam/jobs/${id}/inputs`);
 const keepLocal=id===mcDraftId,localMix=keepLocal&&mcMix?.file?mcMix:null,localCams=keepLocal?mcCams.filter(x=>x.file):[];
 mcDraftId=id;
 const mix=data.inputs.find(x=>x.kind==='audio');mcMix=localMix||(mix?{upload:mix.name,size:mix.size}:null);
 mcCams=[...data.inputs.filter(x=>x.kind==='video').map((x,i)=>({upload:x.name,size:x.size,label:'Camera '+String.fromCharCode(65+i)})),...localCams].slice(0,8);mcMain=0;
 await render();
}
async function mcSaveInputs(){
 if(!mcDraftId)return;
 const files=[mcMix,...mcCams].filter(x=>x?.file);
 if(!files.length){toast('Choose an audio or camera file first.',true);return;}
 const status=$('#mc-status'),bar=$('#mc-upload');bar.hidden=false;
 const total=files.reduce((n,x)=>n+x.file.size,0)||1;let done=0;
 try{
  for(const item of files){
   status.textContent=`Uploading ${item.file.name}…`;
   const base=done;const name=await mcUpload(mcDraftId,item.file,sent=>{bar.value=(base+sent)/total;});
   done+=item.file.size;delete item.file;item.upload=name;
  }
  status.textContent='Files saved. Your collaborator can refresh this edit to see them.';
  toast('Files saved to the shared edit.');
  $('#mc-inputs').innerHTML=mcInputs();icons();
 }catch(e){status.textContent=e.message;toast(e.message,true);}
 finally{bar.hidden=true;}
}
async function mcSubmit(form){
 if(mcBusy)return;
 if(!mcMix){toast('Add the mix (an audio file).',true);return;}
 if(!mcCams.length){toast('Add at least one camera video.',true);return;}
 const fd=new FormData(form);const clips=Number(fd.get('clips'));
 if(!form.elements.full.checked&&clips<0){toast('Make a full edit, social clips or both.',true);return;}
 mcBusy=true;$('#mc-start').disabled=true;const bar=$('#mc-upload'),status=$('#mc-status');
 try{
  const id=mcDraftId||(await api('/api/multicam/jobs','POST',{name:fd.get('name')||''})).id;
  mcDraftId=id;
  const uploads=[mcMix,...mcCams].filter(x=>x.file);const total=uploads.reduce((n,x)=>n+x.file.size,0)||1;let done=0;
  bar.hidden=!uploads.length;
  for(const item of uploads){
   status.textContent=`Uploading ${item.file.name}…`;
   const base=done;item.upload=await mcUpload(id,item.file,sent=>{bar.value=(base+sent)/total;status.textContent=`Uploading ${item.file.name} · ${Math.round(bar.value*100)}%`;});
   done+=item.file.size;
  }
  const ref=x=>x.upload?{upload:x.upload}:{source:x.source};
  status.textContent='Starting the edit…';
  await api(`/api/multicam/jobs/${id}/start`,'POST',{audio:ref(mcMix),cameras:mcCams.map(cam=>({...ref(cam),label:cam.label})),main:Math.min(mcMain,mcCams.length-1),
   clips,full:form.elements.full.checked,youtube:form.elements.youtube.checked,queue:form.elements.queue.checked,mode:fd.get('mode'),
   pace:fd.get('pace'),looks:fd.get('looks'),quality:fd.get('quality'),notes:fd.get('notes')||'',
   trim_talk:form.elements.trim_talk.checked,remove_ranges:fd.get('remove_ranges')||''});
  mcMix=null;mcCams=[];mcMain=0;mcDraftId=null;status.textContent='';bar.hidden=true;
  toast('Edit started. You can leave this page; it keeps going on the server.');
  await render();
 }catch(e){status.textContent=e.message;toast(e.message,true);}
 finally{mcBusy=false;const b=$('#mc-start');if(b)b.disabled=false;}
}
function bindMulticam(){
 const form=$('#mc-form');if(!form)return;
 const input=$('#mc-files'),zone=$('#mc-drop');
 input.addEventListener('change',()=>{mcAddFiles(input.files);input.value='';});
 zone.addEventListener('dragover',e=>{e.preventDefault();zone.classList.add('dragging');});
 zone.addEventListener('dragleave',()=>zone.classList.remove('dragging'));
 zone.addEventListener('drop',e=>{e.preventDefault();zone.classList.remove('dragging');mcAddFiles(e.dataTransfer.files);});
 form.addEventListener('input',e=>{if(e.target.dataset.mcLabel!==undefined)mcCams[Number(e.target.dataset.mcLabel)].label=e.target.value;if(e.target.name==='name')mcData.draftName=e.target.value;});
 form.addEventListener('change',e=>{if(e.target.name==='mc-main')mcMain=Number(e.target.value);});
 form.addEventListener('submit',e=>{e.preventDefault();mcSubmit(form);});
 form.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.mcCreate!==undefined){busy(b,async()=>{const {id}=await api('/api/multicam/jobs','POST',{name:form.elements.name.value||''});mcDraftId=id;toast('Shared edit created. Add files from either signed-in browser.');await render();});return;}
  if(b.dataset.mcSave!==undefined){busy(b,mcSaveInputs);return;}
  if(b.dataset.mcRefresh!==undefined){busy(b,()=>mcOpenDraft(mcDraftId));return;}
  if(b.dataset.mcPick!==undefined){input.click();return;}
  if(b.dataset.mcRemove){const [kind,i]=b.dataset.mcRemove.split(':');if(kind==='mix')mcMix=null;else{mcCams.splice(Number(i),1);if(mcMain>=mcCams.length)mcMain=0;}$('#mc-inputs').innerHTML=mcInputs();icons();return;}
  if(b.dataset.mcSource){const path=b.dataset.mcSource;if(b.dataset.kind==='audio')mcMix={source:path};else if(mcCams.length<8&&!mcCams.some(c=>c.source===path))mcCams.push({source:path,label:'Camera '+String.fromCharCode(65+mcCams.length)});$('#mc-inputs').innerHTML=mcInputs();icons();}
 });
 clearInterval(mcPoll);
 mcPoll=setInterval(async()=>{
  if(currentPage!=='multicam'||!$('#mc-jobs')){clearInterval(mcPoll);return;}
  if(!mcData?.jobs.some(mcActive))return;
  try{const data=await api('/api/multicam');mcData={...data,draftName:mcData.draftName};const open=[...document.querySelectorAll('.mc-log[open]')].map(d=>d.closest('[data-mc-job]').dataset.mcJob);$('#mc-jobs').innerHTML=mcJobs(data);open.forEach(id=>{const d=document.querySelector(`[data-mc-job="${id}"] .mc-log`);if(d)d.open=true;});icons();}catch{}
 },3000);
}
async function openEditTool(id){
 let clip=records.find(r=>r.id===id);if(!clip)[clip]=await api('/api/clips?only='+encodeURIComponent(id)+'&limit=1');if(!clip)return;
 const url='/api/preview/'+encodeURIComponent(id);
 $('#editor-title').textContent='Funny edit';
 $('#editor-body').innerHTML=`<p class="editor-name">${esc(clip.name)}</p>
 <div class="edit-stage"><video id="edit-video" src="${url}?video=true" poster="${url}" playsinline preload="auto"></video><canvas id="edit-canvas" aria-label="Video frame. Drag a box around the person to follow."></canvas></div>
 <div class="edit-transport"><button type="button" class="icon-button" id="edit-play" aria-label="Play">${icon('play')}</button><input type="range" id="edit-seek" min="0" max="${clip.duration}" step="0.033" value="0" aria-label="Position in the clip"><span id="edit-time" class="help">0:00.0</span></div>
 <p class="help" id="edit-hint" role="status">Pause on the moment, then drag a box around the person’s head. Tap a dashed box to use a detected face.</p>
 <form id="edit-form">
 <fieldset class="field edit-effects"><legend>Effects</legend>
 ${[['arrow','Arrow',true],['circle','Circle',true],['spotlight','Spotlight',false],['zoom','Zoom punch-in',false]].map(([v,l,on])=>`<label><input type="checkbox" name="effects" value="${v}" ${on?'checked':''}>${l}</label>`).join('')}
 </fieldset>
 <label class="field">Label<input name="label" maxlength="40" placeholder="e.g. this guy"><span>Optional. Shown by the arrow in bold capitals.</span></label>
 <label class="field">How long<select name="effect_length"><option value="3">3 seconds</option><option value="5" selected>5 seconds</option><option value="8">8 seconds</option><option value="12">12 seconds</option><option value="0">Until the end</option></select></label>
 <label class="toggle field"><span>Replace the original in the queue</span><input type="checkbox" name="replace" checked></label><p class="help">The original is excluded from future posting. Its file and history stay.</p>
 <div class="drawer-actions"><button class="primary" type="submit" id="edit-render" disabled>${icon('spark')}Render edit</button><button class="button" type="button" data-open-clip="${clip.id}">Back</button></div>
 <progress id="edit-progress" max="1" value="0" hidden></progress>
 </form>`;
 const video=$('#edit-video'),canvas=$('#edit-canvas'),seek=$('#edit-seek'),hint=$('#edit-hint'),render=$('#edit-render'),play=$('#edit-play');
 let box=null,boxAt=0,faces=[],drag=null,faceTimer;
 const rect=()=>{const w=video.clientWidth,h=video.clientHeight,vw=video.videoWidth||9,vh=video.videoHeight||16;const s=Math.min(w/vw,h/vh);return {x:(w-vw*s)/2,y:(h-vh*s)/2,w:vw*s,h:vh*s};};
 const toFrame=(px,py)=>{const r=rect();return {x:Math.min(1,Math.max(0,(px-r.x)/r.w)),y:Math.min(1,Math.max(0,(py-r.y)/r.h))};};
 function paint(){
  const dpr=window.devicePixelRatio||1;canvas.width=video.clientWidth*dpr;canvas.height=video.clientHeight*dpr;
  const g=canvas.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,canvas.width,canvas.height);const r=rect();
  const outline=(b,style,dash)=>{g.setLineDash(dash);g.lineWidth=2.5;g.strokeStyle=style;g.strokeRect(r.x+b.x*r.w,r.y+b.y*r.h,b.w*r.w,b.h*r.h);};
  if(!box)faces.forEach(f=>outline(f,'rgba(255,255,255,.9)',[6,5]));
  if(box){g.fillStyle='rgba(164,52,33,.18)';g.fillRect(r.x+box.x*r.w,r.y+box.y*r.h,box.w*r.w,box.h*r.h);outline(box,'#e8382b',[]);}
 }
 function setBox(b){box=b;boxAt=video.currentTime;render.disabled=!box;hint.textContent=box?`Following from ${fmtTime(boxAt)}. Drag again to redo, or render.`:'Pause on the moment, then drag a box around the person’s head. Tap a dashed box to use a detected face.';paint();}
 async function findFaces(){
  faces=[];paint();if(!video.paused)return;
  try{const t=video.currentTime;const data=await api(`/api/clips/${encodeURIComponent(id)}/faces?t=${t.toFixed(2)}`);if(Math.abs(video.currentTime-t)<.05&&video.paused){faces=data.faces;if(!box&&faces.length)hint.textContent=`${faces.length} face${faces.length===1?'':'s'} found. Tap one, or drag your own box.`;paint();}}catch{}
 }
 const moved=()=>{seek.value=video.currentTime;$('#edit-time').textContent=fmtTime(video.currentTime);if(box&&Math.abs(video.currentTime-boxAt)>.04)setBox(null);};
 video.addEventListener('timeupdate',moved);video.addEventListener('seeked',()=>{moved();clearTimeout(faceTimer);faceTimer=setTimeout(findFaces,250);});
 video.addEventListener('loadeddata',()=>{paint();findFaces();});video.addEventListener('pause',()=>{play.innerHTML=icon('play');play.setAttribute('aria-label','Play');findFaces();});
 video.addEventListener('play',()=>{play.innerHTML=icon('pause');play.setAttribute('aria-label','Pause');faces=[];setBox(null);});
 play.addEventListener('click',()=>video.paused?video.play():video.pause());
 seek.addEventListener('input',()=>{video.pause();video.currentTime=Number(seek.value);});
 window.addEventListener('resize',paint);
 canvas.addEventListener('pointerdown',e=>{video.pause();const b=canvas.getBoundingClientRect();drag={start:toFrame(e.clientX-b.left,e.clientY-b.top)};drag.end=drag.start;canvas.setPointerCapture(e.pointerId);});
 canvas.addEventListener('pointermove',e=>{if(!drag)return;const b=canvas.getBoundingClientRect();drag.end=toFrame(e.clientX-b.left,e.clientY-b.top);const a=drag.start,z=drag.end;box={x:Math.min(a.x,z.x),y:Math.min(a.y,z.y),w:Math.abs(z.x-a.x),h:Math.abs(z.y-a.y)};paint();});
 canvas.addEventListener('pointerup',()=>{if(!drag)return;const a=drag.start,z=drag.end;drag=null;const r=rect();
  if(Math.abs(z.x-a.x)*r.w<12&&Math.abs(z.y-a.y)*r.h<12){
   const hit=faces.find(f=>a.x>=f.x&&a.x<=f.x+f.w&&a.y>=f.y&&a.y<=f.y+f.h);
   if(hit)return setBox({...hit});
   const side=Math.min(r.w,r.h)*.18,w=side/r.w,h=side/r.h;return setBox({x:Math.min(Math.max(0,a.x-w/2),1-w),y:Math.min(Math.max(0,a.y-h/2),1-h),w,h});
  }
  setBox({x:Math.min(a.x,z.x),y:Math.min(a.y,z.y),w:Math.max(.02,Math.abs(z.x-a.x)),h:Math.max(.02,Math.abs(z.y-a.y))});
 });
 canvas.addEventListener('keydown',e=>{if(e.key===' '){e.preventDefault();play.click();}});
 $('#edit-form').addEventListener('submit',async e=>{
  e.preventDefault();const form=e.currentTarget;const effects=[...form.querySelectorAll('[name=effects]:checked')].map(x=>x.value);
  if(!box){toast('Mark the person first.',true);return;}if(!effects.length){toast('Choose at least one effect.',true);return;}
  const progress=$('#edit-progress');
  await busy(e.submitter,async()=>{
   const {id:editId}=await api(`/api/clips/${encodeURIComponent(id)}/edits`,'POST',{start:boxAt,box:{x:box.x,y:box.y,w:Math.min(box.w,1-box.x),h:Math.min(box.h,1-box.y)},effects,label:form.elements.label.value.trim(),length:Number(form.elements.effect_length.value),replace:form.elements.replace.checked});
   progress.hidden=false;hint.textContent='Tracking and rendering… keep this open or come back later; the edit saves to the library either way.';
   for(;;){
    await new Promise(resolve=>setTimeout(resolve,1500));
    const status=await api('/api/edits/'+editId);progress.value=status.progress;
    if(status.status==='done'){$('#editor').close();toast('Edit saved to the library. It joins the queue once prepared, usually within a couple of minutes.');await refresh();return;}
    if(status.status==='error')throw new Error(status.message);
    if(!$('#editor').open)return;
   }
  });
 });
 if(!$('#editor').open)$('#editor').showModal();
}
function clipTiming(clip){
 const mode=clip.post_on?'date':(clip.not_before||clip.not_after)?'window':'any';
 return `<section class="clip-timing"><h3>Type & timing</h3>
 <label class="field">Clip type<select name="kind">${kindOptions(clip.own_kind||'',clip.set_kind||'performance')}</select><span>Talking, behind-the-scenes and promo clips follow Settings → Content mix.</span></label>
 <fieldset class="field choice compact" id="timing-choice"><legend>When should it post?</legend>
 <label><input type="radio" name="timing" value="any" ${mode==='any'?'checked':''}><span><strong>Whenever it fits</strong>Mixed into the queue like everything else.</span></label>
 <label><input type="radio" name="timing" value="date" ${mode==='date'?'checked':''}><span><strong>On a specific date</strong>For announcements and anything tied to a day.</span></label>
 <label><input type="radio" name="timing" value="window" ${mode==='window'?'checked':''}><span><strong>Between two dates</strong>For example, promo for a gig that stops once the gig is over.</span></label></fieldset>
 <div class="timing-fields" data-timing="date" ${mode==='date'?'':'hidden'}><div class="form-row"><label class="field">Date<input type="date" name="post_on" value="${esc(clip.post_on||'')}" min="${new Date().toISOString().slice(0,10)}"></label><label class="field">Time (optional)<input type="time" name="post_at" value="${esc(clip.post_at||'')}"></label></div><p class="help">Times are ${esc(state.settings.timezone)}. Leave the time blank to use that day’s best slot. Daily limits still apply.</p></div>
 <div class="timing-fields" data-timing="window" ${mode==='window'?'':'hidden'}><div class="form-row"><label class="field">Not before<input type="date" name="not_before" value="${esc(clip.not_before||'')}"></label><label class="field">Not after<input type="date" name="not_after" value="${esc(clip.not_after||'')}"></label></div><p class="help">Leave either side blank for an open-ended window.</p></div>
 </section>`;
}
function clipHistory(clip){
 const posts=clip.posts||[];
 return `<section class="clip-history"><h3>Posting history</h3>${posts.length?`<ul>${posts.map(p=>`<li>${laneTag(p.lane)} <span>${day(p.published_at)} · ${clock(p.published_at)}</span>${p.permalink?` <a href="${esc(p.permalink)}" target="_blank" rel="noopener">Open on Instagram</a>`:''}</li>`).join('')}</ul>`:'<p class="help">Not posted yet.</p>'}</section>`;
}
async function chooseDestinations(clipId, action, platform, back){
 const [clip]=await api('/api/clips?only='+encodeURIComponent(clipId)+'&limit=1');
 if(!clip||clip.status!=='ready'||clip.disabled||clip.rebuilding)throw new Error('Finish preparing this footage first.');
 const immediate=action==='now';
 const choices=[
  ['instagram','Instagram grid',true,!!state.account&&!state.settings.dry_run],
  ['youtube','YouTube Short',clip.duration>0&&clip.duration<=180&&clip.width<=clip.height,state.youtube_connected],
  ['tiktok','TikTok',clip.duration>=3&&clip.duration<=600,state.tiktok_connected],
 ];
 const defaults=choices.filter(([, ,eligible,connected])=>eligible&&connected).map(([id])=>id);
 const selected=immediate?(platform?[platform]:defaults):clip.destinations||defaults;
 const body=$('#editor-body'),dialog=$('#editor');
 $('#editor-title').textContent=immediate?'Post now':'Choose destinations';
 body.innerHTML=`<p class="editor-name">${esc(clip.name)}</p>
 <form id="publishing-form"><fieldset class="field publishing-choices"><legend>Platforms</legend>
 ${choices.map(([id,label,eligible,connected])=>{
  const enabled=eligible&&(!immediate||connected);
  const note=!eligible?'Format or duration is ineligible':immediate&&!connected?'Live posting is unavailable':id==='tiktok'?'Review and privacy approval required':'';
  return `<label class="toggle field"><span>${label}${note?`<small> · ${note}</small>`:''}</span><input type="checkbox" name="platform" value="${id}" ${enabled&&selected.includes(id)?'checked':''} ${enabled?'':'disabled'}></label>`;
 }).join('')}</fieldset>
 <div class="drawer-actions"><button class="primary" type="submit">${immediate?'Send to selected platforms':'Save destinations'}</button><button type="button" class="button" id="publishing-back">Back</button></div>
 </form>`;
 body.querySelector('#publishing-back').addEventListener('click',()=>back?back():dialog.close());
 body.querySelector('#publishing-form').addEventListener('submit',e=>{
  e.preventDefault();
  const destinations=new FormData(e.currentTarget).getAll('platform');
  busy(e.submitter,async()=>{
   if(!destinations.length)throw new Error('Choose at least one platform.');
   const result=await api('/api/clips/'+encodeURIComponent(clipId)+'/destinations','POST',{destinations,action});
   dialog.close();
   if(immediate&&result.tiktok_review_required){
    await openTikTokReview(result.tiktok_id);
    toast('TikTok needs your approval. Other selected platforms are queued to send now.');
   }else{
    await refresh();
    toast(immediate?'Posting requested. Check the platform queue for progress.':'Destinations saved.');
   }
  });
 });
 if(!dialog.open)dialog.showModal();
}
function clipDestinations(clip){
 if(clip.status!=='ready'||clip.disabled||clip.rebuilding)return '';
 const names={instagram:'Instagram',youtube:'YouTube',tiktok:'TikTok'};
 return `<section class="clip-destinations"><h3>Destinations</h3>
 <p class="help">${clip.destinations?clip.destinations.map(id=>names[id]).filter(Boolean).join(', '):'Uses your connected platforms and their automation settings.'}</p>
 <div class="inline-actions"><button type="button" class="button" data-route="queue" data-clip="${clip.id}">Choose destinations</button><button type="button" class="primary" data-route="now" data-clip="${clip.id}">Post now…</button></div></section>`;
}
function clipSong(clip){
 const state_=!state.song_matching?'Audio matching needs FFmpeg with Chromaprint. Name songs here to keep them apart.':clip.audio_state===2?'No usable audio in this clip.':clip.audio_state===0?'Listening for repeats once the clip is prepared.':clip.similar?.length?'':'No other clip plays this song so far.';
 return `<section class="clip-song"><h3>Song</h3>
 <label class="field">Song name<input name="song" maxlength="120" value="${esc(clip.song||'')}" placeholder="Optional · e.g. the track title"><span>Clips with the same name are treated as one song. Give a clip its own name to split it from a wrong match.</span></label>
 ${clip.similar?.length?`<p class="help">Same song in ${clip.similar.length} other clip${clip.similar.length===1?'':'s'}. Reelflow keeps them apart in the queue.</p><ul class="similar-list">${clip.similar.map(m=>`<li><button type="button" class="similar-clip" data-open-clip="${esc(m.id)}"><img src="/api/preview/${esc(m.id)}" alt="" loading="lazy"><span>${esc(m.name)}</span><strong>${m.score}%</strong></button></li>`).join('')}</ul><p class="help">Percentages are audio-fingerprint matches. Around 100% is the same moment of the track; lower scores are a repeated loop or section.</p>`:clip.song_clips?`<p class="help">Named the same as ${clip.song_clips} other clip${clip.song_clips===1?'':'s'}.</p>`:`<p class="help">${state_}</p>`}
 </section>`;
}
async function openClip(id){let clip=records.find(r=>r.id===id);if(!clip){[clip]=await api('/api/clips?only='+encodeURIComponent(id)+'&limit=1');}if(!clip)return;let coverOverride;$('#editor-title').textContent='Source material';$('#editor-body').innerHTML=`${clipExport(clip)}${canRewrite(clip)?coverControls(clip):''}<p class="editor-name">${esc(clip.name)}</p><form id="clip-form"><label class="field">Facts & context<textarea name="notes" maxlength="3000" placeholder="Only facts the caption writer should know: venue, track, date, what is happening…">${esc(clip.notes)}</textarea></label><label class="field">Caption<textarea name="caption" maxlength="2200" placeholder="Write a caption, or connect AI in Settings.">${esc(clip.caption)}</textarea><span>Manual captions make prepared footage ready. Upcoming posts with edited captions keep their own version.</span></label>${clipTiming(clip)}${clipSong(clip)}${clipHistory(clip)}<label class="toggle field"><span>Exclude this clip from future posting</span><input type="checkbox" name="disabled" ${clip.disabled?'checked':''}></label><div class="drawer-actions"><button class="primary" type="submit">Save footage</button><button class="button" type="button" data-regenerate="${clip.id}" ${canRewrite(clip)?'':'disabled'}>${icon('spark')}Rewrite caption</button>${canRewrite(clip)&&clip.status!=='processing'?`<button class="button" type="button" data-funny-edit="${clip.id}">${icon('edit')}Funny edit</button>`:''}</div>${clipDestinations(clip)}${clip.error?`<p class="editor-error">${esc(clip.error)}</p>`:''}${clip.status==='error'?`<button type="button" class="button" data-retry-clip="${clip.id}">Retry preparation</button>`:''}</form>`;$('#clip-form').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;await busy(e.submitter,async()=>{let body={notes:form.elements.notes.value,disabled:form.elements.disabled.checked,song:form.elements.song.value,kind:form.elements.kind.value};const timing=form.elements.timing.value;if(timing==='date'&&!form.elements.post_on.value){toast('Choose a date, or pick “Whenever it fits”.',true);return;}Object.assign(body,{post_on:timing==='date'?form.elements.post_on.value:'',post_at:timing==='date'?form.elements.post_at.value:'',not_before:timing==='window'?form.elements.not_before.value:'',not_after:timing==='window'?form.elements.not_after.value:''});if(form.elements.caption.value.trim())body.caption=form.elements.caption.value.trim();if(coverOverride!==undefined)body.cover_manual_ms=coverOverride;await api('/api/clips/'+clip.id,'PATCH',body);$('#editor').close();toast('Footage updated.');await refresh();});});const video=$('#editor .clip-export');
 if(video){
  const label=$('#clip-export-size');
  const pick=$('#clip-cover-pick'), reset=$('#clip-cover-reset'), coverLabel=$('#clip-cover-label'), preview=$('#clip-cover-preview');
  const size=()=>{
   if(video.videoWidth)label.textContent=`Export: ${video.videoWidth} × ${video.videoHeight}`;
   pick.disabled=!Number.isFinite(video.duration);
  };
  preview?.addEventListener('error',()=>{preview.hidden=true;});
  pick.addEventListener('click',()=>{
   video.pause();
   coverOverride=Math.max(0,Math.min(Math.floor(video.currentTime*1000),Math.floor(Math.min(video.duration,clip.duration)*1000)-50));
   if(preview)preview.hidden=true;
   coverLabel.textContent=`Selected frame · ${(coverOverride/1000).toFixed(2)}s · Save footage to apply`;
   reset.disabled=false;
  });
  reset.addEventListener('click',()=>{
   coverOverride=null;
   if(preview)preview.hidden=true;
   coverLabel.textContent='Use cover setting · Save footage to apply';
   reset.disabled=true;
  });
  video.addEventListener('loadedmetadata',size);
  size();
 }
 document.querySelectorAll('#timing-choice input').forEach(radio=>radio.addEventListener('change',()=>document.querySelectorAll('.timing-fields').forEach(el=>el.hidden=el.dataset.timing!==radio.value)));
 if(!$('#editor').open)$('#editor').showModal();}
$('#close-editor').addEventListener('click',()=>{$('#editor video')?.pause();$('#editor').close();});
$('#editor').addEventListener('close',()=>$('#editor video')?.pause());
$('#pause-button').addEventListener('click',e=>busy(e.currentTarget,async()=>{await api('/api/settings','PATCH',{values:{paused:!state.settings.paused}});await refresh();toast(state.settings.paused?'Instagram paused.':'Instagram resumed'+(state.settings.dry_run?' in dry-run mode.':'.'));}));
$('#logout').addEventListener('click',()=>busy($('#logout'),async()=>{if(state.demo){toast('This is a local preview. No account is signed in.');return;}await api('/api/logout','POST');selectedClips.clear();guidanceDraft=null;guidanceOpen=false;batchGuidance='';captionProgress='';state=null;showLogin();}));
$('#login-form').addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget;$('#login-error').textContent='';try{await api('/api/login','POST',{password:form.elements.password.value});form.reset();await start();}catch(err){$('#login-error').textContent=err.message;}});
window.addEventListener('hashchange',()=>{offset=0;filter='all';if(state)render().catch(e=>toast(e.message,true));});
document.addEventListener('click',async e=>{
 if(e.target.closest('[data-open-review]'))instagramView='review';
 const settingsLink=e.target.closest('[data-settings-link]');
 if(settingsLink){settingsTopic=settingsLink.dataset.settingsLink;return;}
 const scheduledVideo=e.target.closest('[data-schedule-youtube]');
 if(scheduledVideo&&!suppressClick){
  e.preventDefault();youtubeFocus=Number(scheduledVideo.dataset.scheduleYoutube);
  youtubeView='queue';youtubeOffset=0;location.hash='youtube';return;
 }
 const target=e.target.closest('button');if(!target)return;
 if(target.dataset.instagramView){instagramView=target.dataset.instagramView;offset=0;await render();return;}
 if(target.dataset.settingsTopic){openSettingsTopic(target.dataset.settingsTopic);return;}
 if(target.hasAttribute('data-open-held')){trayTab='held';queueView='arrange';await render();$('#tray-search')?.focus();return;}
 if(target.dataset.queueView){queueView=target.dataset.queueView;offset=0;await render();return;}
 if(target.dataset.route){await busy(target,async()=>{
  const id=target.dataset.clip,caption=$('#clip-form textarea[name="caption"]');
  if(caption&&caption.value.trim()!==caption.defaultValue.trim())throw new Error('Save the caption before choosing destinations.');
  await chooseDestinations(id,target.dataset.route,target.dataset.platform,target.dataset.platform?null:()=>openClip(id));
 });return;}
 if(target.dataset.mcYoutube){youtubeFocus=Number(target.dataset.mcYoutube);youtubeView='drafts';youtubeOffset=0;location.hash='youtube';return;}
 if(target.dataset.mcOpen){await busy(target,()=>mcOpenDraft(target.dataset.mcOpen));return;}
 if(target.dataset.filter){filter=target.dataset.filter;offset=0;await render();return;}if(target.dataset.batchAction&&captionBatch){await busy(target,async()=>{captionBatch=await api(`/api/rewrite-batches/${captionBatch.id}/${target.dataset.batchAction}`,'POST');captionProgress=describeBatch(captionBatch);captionControls();if(captionBatch.status==='running')watchBatch();else if(currentPage==='library')await refresh();});return;}if(target.dataset.mcAction){const action=target.dataset.mcAction;if(action==='delete'&&!confirm('Delete this edit and its files? Clips already in the library stay.'))return;await busy(target,async()=>{await api(`/api/multicam/jobs/${target.dataset.id}/${action}`,'POST');toast({cancel:'Cancelling the edit.',retry:'Edit queued again.',delete:'Edit deleted.'}[action]);await render();});return;}if(target.dataset.libraryView){libraryView=target.dataset.libraryView;offset=0;await render();return;}if(target.dataset.openClip){await openClip(target.dataset.openClip);return;}if(target.dataset.funnyEdit){await openEditTool(target.dataset.funnyEdit);return;}
 if(target.dataset.createShort){await busy(target,async()=>{
  const result=await api('/api/youtube/shorts','POST',{clip_id:target.dataset.createShort});
  $('#editor').close();
  youtubeFocus=result.id;youtubeView='queue';youtubeOffset=0;location.hash='youtube';
 });return;}
 if(target.dataset.job){await openJob(target.dataset.job);return;}
 if(target.dataset.clip){await openClip(target.dataset.clip);return;}
 if(target.dataset.retryClip){await busy(target,async()=>{await api('/api/clips/'+target.dataset.retryClip+'/retry','POST');$('#editor').close();toast('Preparation will retry on the next worker pass.');await refresh();});return;}
 if(target.dataset.regenerate){if(captionBusy){toast('Wait for the caption operation to finish.');return;}await busy(target,async()=>{await rewriteCaption(target.dataset.regenerate);$('#editor').close();toast('A fresh caption is ready.');await refresh();});return;}
 if(target.dataset.postNow){
  const caption=$('#job-form textarea[name="caption"]');
  if(caption&&caption.value.trim()!==caption.defaultValue.trim()){
   toast('Save your caption changes before posting.',true);return;
  }
  await busy(target,async()=>{
   const job=records.find(j=>j.id===Number(target.dataset.postNow));
   if(job?.lane==='main'){
    await chooseDestinations(job.clip_id,'now','instagram',()=>openJob(job.id));
    return;
   }
   if(!confirm('Post this Trial Reel to Instagram now?'))return;
   await api('/api/jobs/'+target.dataset.postNow+'/post-now','POST');
   toast('Trial Reel post requested. Check Activity for the result.');
   $('#editor').close();await refresh();
  });
  return;
 }
 if(target.dataset.jobAction){await busy(target,async()=>{await api('/api/jobs/'+target.dataset.id+'/action','POST',{action:target.dataset.jobAction,media_id:$('#resolved-media-id')?.value||''});$('#editor').close();if(target.dataset.jobAction==='confirm_removed'){location.hash='instagram';await render();toast('Reel requeued for review. Use Post now when you’re ready.');}else toast('Post state updated.');await refresh();});return;}
 const a=target.dataset.action;if(!a)return;
 if(a==='unblock-trials'){await busy(target,async()=>{const r=await api('/api/trials/unblock','POST');toast(`Trial Reels resumed. ${r.requeued} refused Trial${r.requeued===1?'':'s'} queued again.`);await refresh();});return;}
 if(a==='suggest-tags'){await busy(target,async()=>{const {hashtags}=await api('/api/hashtags/suggest','POST',{count:Number($('#suggest-count')?.value||12)});tagSuggestions=hashtags;renderSuggestions();if(!hashtags.length)$('#tag-suggestions').innerHTML='<p class="help">No new suggestions. Add more context about the account, then try again.</p>';});return;}
 if(a==='select-clips'||a==='clear-clips'){
  if(captionBusy)return;
  if(a==='clear-clips'){selectedClips.clear();batchGuidance='';}
  else records.filter(canRewrite).forEach(clip=>selectedClips.set(clip.id,clip.name));
  captionControls();return;
 }
 if(a==='select-all-clips'||a==='rebuild-clips'){
  if(captionBusy)return;
  captionBusy=true;captionControls();
  try{
   if(a==='select-all-clips'){
    const clips=await api('/api/clips/caption-selection');
    selectedClips.clear();
    clips.forEach(clip=>selectedClips.set(clip.id,clip.name));
    if(!clips.length)toast('No prepared clips are ready to rewrite yet.');
   }else{
    const {count}=await api('/api/clips/rebuild','POST');
    selectedClips.clear();captionProgress='';
    toast(count?`Queued ${count} video${count===1?'':'s'} to rebuild from the originals.`:'No videos to rebuild.');
    await refresh();
   }
  }catch(err){toast(err.message,true);}
  finally{captionBusy=false;captionControls();}
  return;
 }
 if(a==='regenerate-clips'){await regenerateSelected();return;}
 if(a==='retry-view'){await render();return;}
 if(a==='upload'){chooseUpload();return;}
 if(a==='next'||a==='previous'){offset=Math.max(0,offset+(a==='next'?50:-50));await render();return;}
 await busy(target,async()=>{
  if(a==='scan'){const r=await api('/api/scan','POST');toast(r.message);}
  if(a==='notify'){const r=await api('/api/notifications/test','POST');toast(r.message);}
  if(a==='disconnect'){await api('/api/account/disconnect','POST');await refresh();toast('Account disconnected; posting is paused.');}
  if(a==='models'){
   const fields=$('#settings-form').elements;
   const custom=fields.caption_provider_mode.value==='custom';
   if(custom!==state.ai_provider.custom||(custom&&fields.caption_provider_base.value.trim().replace(/\/+$/,'')!==state.ai_provider.base_url)||fields.ai_key.value)
    throw new Error('Save your provider settings before loading its models.');
   const models=await api('/api/models');
   $('#model-options').innerHTML=models.filter(m=>!fields.ai_vision.checked||m.vision!==false).map(m=>`<option value="${esc(m.id)}">${esc(m.name)}${m.vision?' · images':''}</option>`).join('');
   toast(models.length?`${models.length} models loaded. Type a name in the Model ID field.`:'The provider returned no models. Enter a model ID manually.');
  }
 });
});
async function start(){try{await loadState();$('#login').hidden=true;$('#shell').hidden=false;await render();resumeBatchWatch();}catch(e){if(!state)showLogin();else toast(e.message,true);}}
async function resumeBatchWatch(){try{const {batch}=await api('/api/rewrite-batches/latest');if(batch&&['running','paused'].includes(batch.status)){captionBatch=batch;watchBatch();}}catch{}}
icons();start();setInterval(()=>{if(!state||$('#editor').open||dragState)return;
 if(currentPage==='queue'&&scheduleDraft)return;
 if(currentPage==='library'&&(captionBusy||guidanceDraft!==null||$('#caption-guidance')?.contains(document.activeElement)||
  $('#caption-selection')?.contains(document.activeElement)||document.activeElement?.matches('[data-caption-select]')))return;
 if(currentPage==='youtube'&&($('#content').contains(document.activeElement)||$('#youtube-preferences')?.open||
  (youtubeData?.connected&&$('#youtube-connection')?.open)))return;
 if(['queue','instagram','library','activity','youtube','tiktok'].includes(currentPage))refresh().catch(e=>toast(e.message,true));},30000);

window.addEventListener('unhandledrejection',event=>{event.preventDefault();toast(event.reason?.message||'The request could not finish. Check the connection and try again.',true);});

document.addEventListener('click',e=>{
 const link=e.target.closest('a[href^="/auth/"]');if(!link||!state)return;
 if(state.demo){e.preventDefault();toast('Connect accounts in the Docker deployment. This local preview does not store credentials.',true);}
 else if(link.getAttribute('href').includes('instagram')&&!state.meta_configured){e.preventDefault();toast('Set the Meta app ID, app secret and public HTTPS URL in compose.yaml, then restart Docker. See the deployment guide.',true);}
});
