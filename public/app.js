// Ayanfe SPA — vanilla JS, mobile-first.
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let META=null, ME=null, TAB='today', pollTimer=null, GEN=0, _wantFocus=true;
const nextGen=()=>++GEN, isGen=g=>g===GEN;
function focusHeading(force){ if(!force&&!_wantFocus) return; _wantFocus=false;
  const h=document.querySelector('#app h1, #app h2'); if(h){ h.tabIndex=-1; h.focus({preventScroll:true}); } }
const loadingHtml=msg=>header()+`<div class="card" role="status" aria-live="polite"><h2>${esc(msg)}</h2><p class="muted">One moment, my love…</p></div>`;
const errorHtml=(msg)=>header()+`<div class="card" role="alert"><h2>That didn't load</h2>
  <p>${esc(friendlyError(msg))}</p><button type="button" onclick="render()">Try again</button></div>`;
function friendlyError(msg){ const m=String(msg||'Something went wrong.');
  if(/failed to fetch|networkerror|load failed|network request failed/i.test(m))
    return 'You seem to be offline, my love. Check your connection — nothing was lost, and this page will retry when you are back.';
  if(/timed out|timeout|aborted/i.test(m))
    return 'That took too long — the server may be waking up. Give it a moment and try again; nothing was charged or lost.';
  if(/SQUAD|SECRET|_KEY|not configured|checkout wiring|payments? (are )?not/i.test(m))
    return "Payments aren't open just yet — nothing was charged. Your choice is saved as pending, and we'll let you know as soon as checkout opens.";
  return m.replace(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g,'').replace(/\s{2,}/g,' ').trim()||'Something went wrong.'; }
async function copyText(text,okMsg){ try{ await navigator.clipboard.writeText(text); toast(okMsg||'Copied 💌'); return true; }
  catch{ try{ const ta=document.createElement('textarea'); ta.value=text; ta.style.position='fixed'; ta.style.opacity='0';
      document.body.appendChild(ta); ta.select(); const ok=document.execCommand('copy'); ta.remove();
      toast(ok?(okMsg||'Copied 💌'):'Copy failed — long-press the link to copy it.'); return ok; }
    catch{ toast('Copy failed — long-press the link to copy it.'); return false; } } }
window.copyText=copyText;
const fmtDate=v=>{ if(!v) return '—'; const m=String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const d=m?new Date(+m[1],+m[2]-1,+m[3]):new Date(v);
  return isNaN(d)?String(v):d.toLocaleDateString([],{weekday:'short',day:'numeric',month:'short',year:'numeric'}); };
function toast(msg){ if(!msg) return; const t=$('#toast'); t.textContent=msg;
  t.style.visibility='visible'; t.style.opacity='1';
  clearTimeout(t._h); t._h=setTimeout(()=>{ t.style.opacity='0'; t.style.visibility='hidden'; },Math.min(9000,3400+String(msg).length*45)); }
async function api(path,opts={}){ let csrf=document.cookie.match(/ay_csrf=([^;]+)/)?.[1]||'';
  try{ csrf=decodeURIComponent(csrf); }catch{}
  const ctrl=('AbortController' in window)?new AbortController():null;
  const timer=ctrl?setTimeout(()=>ctrl.abort(),60000):null;
  let r;
  try{ r=await fetch(path,{headers:{'Content-Type':'application/json','x-csrf':csrf},...opts,
      signal:ctrl?ctrl.signal:undefined,
      body:opts.body?JSON.stringify(opts.body):undefined}); }
  catch(e){ throw new Error(friendlyError(e&&e.name==='AbortError'?'timed out':(e&&e.message))); }
  finally{ if(timer)clearTimeout(timer); }
  const data=await r.json().catch(()=>({}));
  if(r.status===401&&ME&&ME.user&&!/^\/api\/(login|register|password|me|meta)/.test(path)){
    ME={user:null}; TAB='today'; render();
    toast('Your session ended — log in again, my love.');
    throw new Error(''); }
  if(!r.ok) throw new Error(friendlyError(data.error||'Something went wrong.'));
  return data; }
const post=(p,b)=>api(p,{method:'POST',body:b||{}});
const dayLabel=(when,now=new Date())=>{ const d=new Date(when); if(isNaN(d)) return '';
  const start=x=>new Date(x.getFullYear(),x.getMonth(),x.getDate());
  const days=Math.round((start(d)-start(now))/864e5);
  return days===0?'· today ♥':days===1?'· tomorrow ♥':days>1?`· in ${days} days ♥`:'· done ♥'; };
const partnerName=()=>ME.partner?.special_name||ME.partner?.name||'your love';
// Native shells (Android WebView / iOS WKWebView) have no web PushManager:
// notifications there arrive with the launch push setup, so the button says
// so honestly instead of pretending. Web keeps the real opt-in.
const isNativeShell=()=>!!window.AyanfeNative||!!window.AYANFE_NATIVE
  ||!!(window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.ayanfeAPI)
  ||/AyanfeAndroid|;\s*wv\)/.test(navigator.userAgent||'')
  ||location.protocol==='file:';
const legalUrl=path=>(window.AYANFE_API_BASE||'').replace(/\/$/,'')+path;
const legalLinksHtml=`<p class="muted"><a href="${legalUrl('/privacy')}" target="_blank" rel="noopener">Privacy Policy</a>
  · <a href="${legalUrl('/terms')}" target="_blank" rel="noopener">Terms of Service</a>
  · <a href="mailto:support@ayanfe.app">Support: support@ayanfe.app</a> <span>(placeholder until the domain is live)</span></p>`;
const TZ_LIST=(()=>{ try{ return Intl.supportedValuesOf('timeZone'); }catch{ return ['Africa/Lagos','Africa/Accra','Africa/Nairobi','Europe/London','Europe/Berlin','America/Toronto','America/New_York','America/Chicago','America/Los_Angeles','America/Sao_Paulo','Asia/Kolkata','Asia/Manila','Australia/Sydney','UTC']; } })();
const CUR_LIST=['NGN','GHS','KES','ZAR','GBP','USD','EUR','CAD','AUD','INR','BRL','PHP','AED','JPY','CHF','SEK','NZD'];
const tzOptions=sel=>TZ_LIST.map(t=>`<option ${t===sel?'selected':''}>${esc(t)}</option>`).join('');
const curOptions=sel=>[...new Set([sel,...CUR_LIST].filter(Boolean))].map(c=>`<option ${c===sel?'selected':''}>${esc(c)}</option>`).join('');
// Location picker: country -> state/region -> city, search-as-you-type over
// /api/geo/* (252 countries, every Nigerian state + town, 34k+ world cities).
// Manual free-text remains the fallback for anywhere not listed.
const LOC={}; // pfx -> {country,state,city,results:{}}
const pickerHtml=(pfx,u={})=>`<div id="${pfx}-cityrow">
  <label for="${pfx}-country">Your country</label>
  <input id="${pfx}-country" autocomplete="country-name" autocapitalize="words" spellcheck="false" placeholder="Start typing — e.g. Nigeria, Canada, Ghana"
    value="${esc(!u.customLocation&&u.country?u.country:'')}"
    oninput="geoEdit('${pfx}','country',this.value)" onfocus="geoType('${pfx}','country',this.value)">
  <div id="${pfx}-country-results" class="geo-results"></div>
  <label for="${pfx}-state">Your state / region</label>
  <input id="${pfx}-state" autocomplete="address-level1" autocapitalize="words" spellcheck="false" placeholder="Pick your country first"
    value="${esc(!u.customLocation?(u.state||u.region||''):'')}" disabled
    oninput="geoEdit('${pfx}','state',this.value)" onfocus="geoType('${pfx}','state',this.value)">
  <div id="${pfx}-state-results" class="geo-results"></div>
  <label for="${pfx}-city">Your city / town</label>
  <input id="${pfx}-city" autocomplete="address-level2" autocapitalize="words" spellcheck="false" placeholder="Then your city — e.g. Ibadan, Toronto"
    value="${esc(!u.customLocation&&u.city?u.city:'')}" disabled
    oninput="geoEdit('${pfx}','city',this.value)" onfocus="geoType('${pfx}','city',this.value)">
  <div id="${pfx}-city-results" class="geo-results"></div>
  <p class="muted" id="${pfx}-geo-note">Country first, then state, then city — so we can show your two clocks and the real distance between you.</p></div>`;
function initPicker(pfx,u={}){ LOC[pfx]={country:null,state:null,city:null,results:{},seq:{},
  initial:{country:!u.customLocation?(u.country||''):'',state:!u.customLocation?(u.state||u.region||''):'',
    city:!u.customLocation?(u.city||''):''}};
  if(u&&!u.customLocation&&u.countryCode){ LOC[pfx].country={code:u.countryCode,name:u.country};
    LOC[pfx].state=u.state?{name:u.state}:null;
    if(u.city) LOC[pfx].city={id:u.geoId||undefined,city:u.city,state:u.state,countryCode:u.countryCode};
    const st=$('#'+pfx+'-state'),ct=$('#'+pfx+'-city');
    if(st)st.disabled=false; if(ct)ct.disabled=false; } }
const geoTimers={};
window.geoType=(pfx,kind,q)=>{ clearTimeout(geoTimers[pfx+kind]);
  geoTimers[pfx+kind]=setTimeout(()=>geoSearch(pfx,kind,q.trim()),kind==='city'?220:60); };
// Editing a field invalidates that selection and everything below it, so a
// stale picked city can never be saved under a newly typed country.
window.geoEdit=(pfx,kind,q)=>{ const L=LOC[pfx]||(LOC[pfx]={country:null,state:null,city:null,results:{},seq:{}});
  const clear=(id,disable)=>{ const el=$('#'+pfx+'-'+id); if(el){ el.value=''; if(disable)el.disabled=true; }
    const box=$('#'+pfx+'-'+id+'-results'); if(box)box.innerHTML=''; };
  if(kind==='country'&&L.country&&q.trim().toLowerCase()!==L.country.name.toLowerCase()){
    L.country=null; L.state=null; L.city=null; clear('state',true); clear('city',true); }
  else if(kind==='state'&&q.trim()!=='Any state / region'&&(!L.state||q.trim().toLowerCase()!==L.state.name.toLowerCase())){
    if(L.state||L.city){ L.state=null; L.city=null; clear('city',false); } }
  else if(kind==='city'&&L.city&&q.trim().toLowerCase()!==L.city.city.toLowerCase()){ L.city=null; }
  geoType(pfx,kind,q); };
async function geoSearch(pfx,kind,q){ const L=LOC[pfx]||(LOC[pfx]={country:null,state:null,city:null,results:{},seq:{}});
  const box=$('#'+pfx+'-'+kind+'-results'); if(!box) return;
  L.seq=L.seq||{}; const seq=(L.seq[kind]=(L.seq[kind]||0)+1);
  const stale=()=>seq!==L.seq[kind]||!document.body.contains(box);
  try{ let items=[],label,limit=40,rawCount=0;
    if(kind==='country'){ const d=await api('/api/geo/countries?limit=40&q='+encodeURIComponent(q));
      if(stale())return; items=d.countries; rawCount=items.length;
      if(!q){ const first=['NG','GH','KE','ZA','GB','US','CA','IN'];
        items=[...items].sort((a,b)=>(first.indexOf(a.code)+99)%99-(first.indexOf(b.code)+99)%99); }
      label=c=>`${esc(c.name)} <span class="muted">${esc(c.code)} · ${c.cityCount} towns/cities</span>`; }
    else if(kind==='state'){ if(!L.country){ box.innerHTML=''; return; }
      limit=80; const d=await api('/api/geo/states?limit=80&country='+L.country.code+'&q='+encodeURIComponent(q));
      if(stale())return; rawCount=d.states.length;
      items=[{name:'Any state / region',code:null,any:true},...d.states];
      label=st=>st.any?'<b>Any state / region</b> <span class="muted">search every city</span>'
        :`${esc(st.name)} <span class="muted">${st.cityCount} towns/cities</span>`; }
    else { if(!L.country){ box.innerHTML=''; return; }
      const st=L.state&&L.state.code?('&state='+encodeURIComponent(L.state.code)):'';
      const d=await api('/api/geo/cities?limit=40&country='+L.country.code+st+'&q='+encodeURIComponent(q));
      if(stale())return; items=d.cities; rawCount=items.length;
      label=c=>`${esc(c.city)}${c.state?' <span class="muted">'+esc(c.state)+'</span>':''} <span class="muted">· ${esc(c.tz)}</span>`; }
    L.results[kind]=items;
    box.innerHTML=(items.length?items.map((it,i)=>
      `<button type="button" class="geo-opt" onclick="geoPick('${pfx}','${kind}',${i})">${label(it)}</button>`).join('')
      +(rawCount>=limit?`<p class="muted">Showing the first ${limit} — keep typing to narrow it down.</p>`:'')
      :`<p class="muted">Nothing listed matches — check the spelling, or type your location manually below.</p>`);
  }catch(e){ if(!stale()) box.innerHTML=`<p class="muted">${esc(e.message)}</p>`; } }
window.geoPick=(pfx,kind,i)=>{ const L=LOC[pfx],it=L.results[kind][i]; if(!it)return;
  const focusNext=id=>{ const el=$('#'+pfx+'-'+id); if(el&&!el.disabled) el.focus({preventScroll:true}); };
  $('#'+pfx+'-'+kind+'-results').innerHTML='';
  if(kind==='country'){ L.country=it; L.state=null; L.city=null;
    $('#'+pfx+'-country').value=it.name;
    const st=$('#'+pfx+'-state'),ct=$('#'+pfx+'-city');
    st.value=''; st.disabled=it.stateCount===0;
    st.placeholder=it.stateCount===0?'No states/regions listed — go straight to your city':'Start typing — e.g. Oyo, Ontario';
    ct.value=''; ct.disabled=false; ct.placeholder='Start typing your city / town';
    $('#'+pfx+'-geo-note').textContent=it.name+' — now your state/region (or any), then your city. Time zone and currency come with your city.';
    if(it.stateCount>0){ geoSearch(pfx,'state',''); focusNext('state'); } else focusNext('city'); }
  else if(kind==='state'){ L.state=it.any?null:it; L.city=null;
    $('#'+pfx+'-state').value=it.any?'Any state / region':it.name;
    const ct=$('#'+pfx+'-city'); ct.value=''; ct.disabled=false; geoSearch(pfx,'city',''); focusNext('city'); }
  else { L.city=it; $('#'+pfx+'-city').value=it.city;
    if(it.state&&!L.state){ L.state={name:it.state,code:it.stateCode}; $('#'+pfx+'-state').value=it.state; }
    $('#'+pfx+'-geo-note').textContent=`${it.city}${it.state?', '+it.state:''}, ${it.country} · ${it.tz} · ${it.currency||''} — distance to your love will be real kilometres.`;
    focusNext('city'); } };
// Manual location fields, shared by signup + profile. Prefix keeps ids unique.
const manualLocHtml=(pfx,u={})=>`<div id="${pfx}-manual" style="display:none">
  <label for="${pfx}-mcity">Your city (type it — anywhere in the world)</label><input id="${pfx}-mcity" autocomplete="address-level2" autocapitalize="words" value="${esc(u.customLocation?u.city||'':'')}" placeholder="e.g. Osogbo, Stoke-on-Trent, Kingston">
  <div class="row"><div><label for="${pfx}-mregion">State / region (optional)</label><input id="${pfx}-mregion" autocomplete="address-level1" autocapitalize="words" value="${esc(u.region||'')}" placeholder="e.g. Osun"></div>
  <div><label for="${pfx}-mcountry">Country</label><input id="${pfx}-mcountry" autocomplete="country-name" autocapitalize="words" value="${esc(u.customLocation?u.country||'':'')}" placeholder="e.g. Nigeria"></div></div>
  <label for="${pfx}-mtz">Your time zone</label><select id="${pfx}-mtz">${tzOptions(u.tz||Intl.DateTimeFormat().resolvedOptions().timeZone)}</select>
  <label for="${pfx}-mcurr">Your currency</label><select id="${pfx}-mcurr">${curOptions(u.currency||'NGN')}</select>
  <p class="muted">Manual places get both clocks and local dates. Kilometres are shown only when both places are known — we never invent distance.</p></div>`;
// Returns the location payload, or null when the picker is incomplete.
const readLoc=pfx=>{ const manual=$('#'+pfx+'-manual')?.style.display!=='none';
  if(manual) return {manualLocation:true,city:$('#'+pfx+'-mcity').value,region:$('#'+pfx+'-mregion').value,
    country:$('#'+pfx+'-mcountry').value,tz:$('#'+pfx+'-mtz').value,currency:$('#'+pfx+'-mcurr').value};
  const L=LOC[pfx];
  if(!L||!L.country||!L.city) return null;
  return {geoId:L.city.id||undefined,countryCode:L.country.code,state:L.city.state||L.state?.name||undefined,city:L.city.city}; };
window.toggleManual=pfx=>{ const el=$('#'+pfx+'-manual'); const show=el.style.display==='none';
  el.style.display=show?'':'none'; const sel=$('#'+pfx+'-cityrow'); if(sel) sel.style.display=show?'none':'';
  const btn=$('#'+pfx+'-manual-toggle');
  if(btn){ btn.setAttribute('aria-expanded',String(show));
    btn.textContent=show?'Use the country / state / city picker instead':'Type your location manually'; } };

async function boot(){ $('#app').innerHTML='<div class="card" role="status"><h1>Ayanfe</h1><p>Loading Ayanfe…</p></div>';
  if('serviceWorker' in navigator&&location.protocol!=='file:'){
    const hadController=!!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('/sw.js').then(reg=>{
      reg.addEventListener('updatefound',()=>{ const sw=reg.installing;
        if(sw&&hadController) sw.addEventListener('statechange',()=>{
          if(sw.state==='activated') toast('A fresh version of Ayanfe is ready — it will greet you next time you open the app 💌'); }); });
    }).catch(()=>{}); }
  const waking=setTimeout(()=>{ const el=document.querySelector('#app .card p');
    if(el&&el.textContent.startsWith('Loading')) el.textContent='Still opening — the server may be waking up. One moment, my love…'; },4000);
  try{ [META,ME]=await Promise.all([api('/api/meta'),api('/api/me')]); }
  finally{ clearTimeout(waking); }
  try{ history.replaceState({tab:TAB},'',location.pathname+location.search); }catch{}
  render();
  try{ window.AyanfeNative&&window.AyanfeNative.onReady&&window.AyanfeNative.onReady(); }catch{} }
const TAB_LABELS={today:'Today',goals:'Goals',dates:'Dates',letters:'Letters',ludo:'Ludo',care:'Care',us:'Us'};
function render(){ clearInterval(pollTimer); nextGen();
  document.title=(ME&&ME.user?TAB_LABELS[TAB]+' · ':'')+'Ayanfe — for the one you chose';
  if(!ME.user) return authView();
  const tabs=[['today','☀','Today'],['goals','◎','Goals'],['dates','♥','Dates'],['letters','💌','Letters'],['ludo','🎲','Ludo'],['care','🌙','Care'],['us','À','Us']];
  const nav=$('#nav'); nav.hidden=false;
  nav.setAttribute('aria-label','Main');
  nav.innerHTML=tabs.map(([id,icon,label])=>`<button type="button" class="${TAB===id?'on':''}" ${TAB===id?'aria-current="page"':''} aria-label="${label}" onclick="go('${id}')"><span aria-hidden="true">${icon}</span><span>${label}</span></button>`).join('');
  ({today:todayView,goals:goalsView,dates:datesView,letters:lettersView,ludo:ludoView,care:careView,us:usView}[TAB])();
}
window.go=t=>{ if(t===TAB&&ME&&ME.user){ window.scrollTo(0,0); return; }
  TAB=t; _wantFocus=true;
  try{ history.pushState({tab:t},'',location.pathname); }catch{}
  render(); };
window.addEventListener('popstate',e=>{ const t=e.state&&e.state.tab;
  if(t&&TAB_LABELS[t]&&ME&&ME.user){ TAB=t; _wantFocus=true; render(); } });
// Offline -> online: recover an error screen by itself, no tap needed.
window.addEventListener('offline',()=>toast('You are offline, my love. Ayanfe will reconnect when you are back.'));
window.addEventListener('online',()=>{ toast('Back online ♥');
  if(document.querySelector('#app [role="alert"]')) render(); });
const needPartner=()=>{ if(ME.partner) return false;
  const invite=new URLSearchParams(location.search).get('invite')||'';
  $('#app').innerHTML=`<div class="brand"><div class="seal">À</div><h1>Ayanfe</h1>
  <p class="tag">For the one you chose.</p></div>
  <div class="card"><h2>Connect your one person</h2>
  <p>Create an invite code and send it to your love — or enter theirs.</p>
  <button type="button" onclick="makeInvite()">Create invite code</button><div id="inviteOut"></div>
  <form onsubmit="event.preventDefault();acceptInvite()">
  <label for="code">Their invite code</label>
  <input id="code" required maxlength="16" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="text" value="${esc(invite)}" placeholder="e.g. AB12CD34">
  ${invite?'<p class="muted">Your invite code is filled in — just connect when you are ready ♥</p>':''}
  <label for="startDate">Relationship start date</label><input id="startDate" type="date" max="${new Date().toISOString().slice(0,10)}" autocomplete="off">
  <button type="submit">Connect us ♥</button></form></div>`; focusHeading(); return true; };
window.makeInvite=async()=>{ try{ const d=await post('/api/couple/invite');
  const link=location.origin+'/?invite='+encodeURIComponent(d.code);
  window._inviteLink=link; window._inviteCode=d.code;
  $('#inviteOut').innerHTML=`<p class="big">Your code: <b>${esc(d.code)}</b></p>
  <p class="muted url">${esc(link)}</p>
  <p class="muted">Send it to your love. They register, then the code is filled in for them. One partner only — that's the point.</p>
  <div class="row"><button type="button" class="small" onclick="copyText(window._inviteLink,'Invite link copied — send it to your love 💌')">Copy invite link</button>
  <button type="button" class="small" onclick="shareInvite()">Share invite</button></div>`; }
  catch(e){ toast(e.message); } };
window.shareInvite=async()=>{ const text='Join me on Ayanfe — for the one I chose. Invite code: '+(window._inviteCode||'');
  if(navigator.share){ try{ await navigator.share({title:'Ayanfe',text,url:window._inviteLink}); return; }catch(e){ if(e&&e.name==='AbortError')return; } }
  await copyText(window._inviteLink,'Invite link copied — send it to your love 💌'); };
window.acceptInvite=async()=>{ try{ await post('/api/couple/accept',{code:$('#code').value,start_date:$('#startDate').value||null});
  ME=await api('/api/me'); toast('Connected. Welcome home, you two. ♥'); render(); }catch(e){ toast(e.message); } };

function authView(){ $('#nav').hidden=true;
  const params=new URLSearchParams(location.search);
  const invite=params.get('invite')||'';
  if(params.get('reset')){ $('#app').innerHTML=`<div class="brand"><div class="seal">À</div><h1>Ayanfe</h1>
  <p class="tag">For the one you chose.</p></div>
  <div class="card"><h2>Choose a new password</h2>
  <form onsubmit="event.preventDefault();doReset()">
  <label for="newPassword">New password</label>
  <input id="newPassword" type="password" required minlength="8" maxlength="128" autocomplete="new-password" placeholder="8+ characters">
  <button type="submit">Set my new password</button></form>
  <p class="muted">This signs out every device. Then log in with your new password.</p></div>`;
    focusHeading(); return; }
  $('#app').innerHTML=`<div class="brand"><div class="seal">À</div><h1>Ayanfe</h1>
  <p class="tag">Àyànfẹ́ — the one I specifically chose to love.</p></div>
  <div class="card"><h2 id="authTitle">Welcome home</h2>
  <form onsubmit="event.preventDefault();doAuth()">
  <div id="nameRow"><label for="name">Your name</label><input id="name" required maxlength="80" autocomplete="name" autocapitalize="words" placeholder="Tunde"></div>
  <label for="email">Email</label><input id="email" type="email" required maxlength="254" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="you@example.com">
  <label for="password">Password</label><input id="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password" placeholder="8+ characters">
  <div id="cityRow">${pickerHtml('reg')}
  <p class="muted">Not listed? <button type="button" class="linklike" id="reg-manual-toggle" aria-expanded="false" aria-controls="reg-manual" onclick="toggleManual('reg')">Type your location manually</button> — any city, country, time zone and currency.</p>
  ${manualLocHtml('reg')}</div>
  <div id="ageRow"><label class="choice" for="ageConfirmed"><input type="checkbox" id="ageConfirmed" required> I confirm I am 18 or older</label>
  <p class="muted">By creating an account you agree to our <a href="${legalUrl('/terms')}" target="_blank" rel="noopener">Terms of Service</a>
  and <a href="${legalUrl('/privacy')}" target="_blank" rel="noopener">Privacy Policy</a>.
  Support: <a href="mailto:support@ayanfe.app">support@ayanfe.app</a> (placeholder until the domain is live).</p></div>
  <button id="authBtn" type="submit">Create our home</button></form>
  <p class="muted"><a href="#" onclick="toggleAuth(event)" id="toggle">Already have an account? Log in</a>
  · <a href="#" onclick="forgotPassword(event)">Forgot password?</a></p>
  ${invite?`<p class="pill">Invite code ${esc(invite)} ready — connect after signing up</p>`:''}
  <p class="muted">18+ only. Private by design: exactly two people, no strangers, no ads.</p></div>`;
  window._mode='register'; initPicker('reg'); focusHeading(); }
window.toggleAuth=e=>{ e.preventDefault(); window._mode=window._mode==='register'?'login':'register';
  const reg=window._mode==='register';
  $('#nameRow').style.display=reg?'':'none'; $('#cityRow').style.display=reg?'':'none';
  $('#ageRow').style.display=reg?'':'none';
  $('#name').required=reg; $('#ageConfirmed').required=reg;
  $('#password').autocomplete=reg?'new-password':'current-password';
  $('#authBtn').textContent=reg?'Create our home':'Log in';
  $('#toggle').textContent=reg?'Already have an account? Log in':'New here? Create an account'; };
window.forgotPassword=async e=>{ e.preventDefault();
  const email=$('#email').value.trim();
  if(!email) return toast('Type your email first, then tap Forgot password.');
  try{ const d=await post('/api/password/forgot',{email}); toast(d.message); }
  catch(err){ toast(err.message); } };
window.doReset=async()=>{ try{
  const token=new URLSearchParams(location.search).get('reset');
  const d=await post('/api/password/reset',{token,newPassword:$('#newPassword').value});
  toast(d.message); history.replaceState(null,'','/'); render();
  }catch(e){ toast(e.message); } };
window.doAuth=async()=>{ try{
  if(window._mode==='register'){ const loc=readLoc('reg');
    if(!loc) throw new Error('Pick your country, then state, then city — or type your location manually.');
    if(!$('#ageConfirmed').checked) throw new Error('Ayanfe is 18+ — please confirm your age.');
    await post('/api/register',{name:$('#name').value,email:$('#email').value,password:$('#password').value,ageConfirmed:true,...loc}); }
  else await post('/api/login',{email:$('#email').value,password:$('#password').value});
  ME=await api('/api/me');
  const invite=new URLSearchParams(location.search).get('invite');
  if(invite&&!ME.partner){ TAB='today'; }
  render(); }catch(e){ toast(e.message); } };

const header=()=>`<div class="row" style="align-items:baseline"><h1 style="flex:2">Àyanfe</h1>
<span class="pill">${ME.daysTogether!=null?ME.daysTogether+' days together ♥':'us ♥'}</span></div>
<p class="muted">${esc(ME.user.special_name||ME.user.name)} &amp; ${esc(ME.partner?.special_name||ME.partner?.name||'—')}
${ME.distanceKm!=null?` · ${ME.distanceKm.toLocaleString()} km apart. Still us.`:(ME.partner?' · two clocks, one home ♥':'')}
<br>${esc(ME.user.city||'')}${ME.user.state||ME.user.region?', '+esc(ME.user.state||ME.user.region):''}${ME.user.country?', '+esc(ME.user.country):''} (<span data-clock-tz="${esc(ME.user.tz||'')}">${new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',timeZone:ME.user.tz})}</span>)
${ME.partner?` · ${esc(ME.partner.city||'')}${ME.partner.state||ME.partner.region?', '+esc(ME.partner.state||ME.partner.region):''}${ME.partner.country?', '+esc(ME.partner.country):''} (<span data-clock-tz="${esc(ME.partner.tz||'')}">${new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',timeZone:ME.partner.tz})}</span>)`:''}</p>`;
setInterval(()=>{ document.querySelectorAll('[data-clock-tz]').forEach(el=>{
  try{ el.textContent=new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',
    timeZone:el.dataset.clockTz||undefined}); }catch{} }); },30000);

async function todayView(){ if(needPartner())return; const gen=GEN;
  $('#app').innerHTML=loadingHtml('Loading today…');
  try{ const d=await api('/api/today'); if(!isGen(gen))return;
    const rhythm=d.streak>1?`🔥 ${d.streak}-day rhythm, you two`
      :d.streak===1?'🌱 Your rhythm starts today — no pressure, just us'
      :'🌱 A gentle start today — no pressure, just us';
    $('#app').innerHTML=header()+`<div class="card"><span class="pill">Question of the day · ${rhythm}</span>
    <p class="big">${esc(d.question)}</p>
    ${d.myAnswer?`<h3>You said</h3><p>${esc(d.myAnswer)}</p>`:
      `<form onsubmit="event.preventDefault();answerToday()">
       <label for="ans">Your answer</label><p class="muted" id="ansHint">Sealed until you both answer — then you reveal together.</p>
       <textarea id="ans" rows="4" required maxlength="2000" aria-describedby="ansHint" placeholder="Answer honestly — ${esc(partnerName())} sees it only after you both answer."></textarea>
       <button type="submit">Seal my answer</button></form>`}
    ${d.partnerAnswer?`<h3>${esc(partnerName())} said</h3><p class="big">“${esc(d.partnerAnswer)}”</p>`
      :`<p class="muted">${d.partnerAnswered?esc(partnerName())+' has answered — your turn to unlock both.':'Waiting for '+esc(partnerName())+' to answer too. Both answer, then reveal.'}</p>`}
    </div>
    <div class="card"><h2>Tonight?</h2><p>One game of Ludo settles who makes tea.</p>
    <button type="button" class="small" onclick="go('ludo')">Play Ludo 🎲</button>
    <button type="button" class="small" onclick="go('letters')">Send a letter 💌</button></div>`;
    focusHeading(true);
  }catch(e){ if(isGen(gen)) $('#app').innerHTML=errorHtml(e.message); } }
window.answerToday=async()=>{ try{ await post('/api/today/answer',{answer:$('#ans').value}); render(); }catch(e){ toast(e.message); } };

async function goalsView(){ if(needPartner())return; const gen=GEN;
  $('#app').innerHTML=loadingHtml('Loading our goals…');
  let d; try{ d=await api('/api/goals'); }catch(e){ if(isGen(gen))$('#app').innerHTML=errorHtml(e.message); return; }
  if(!isGen(gen))return;
  d.goals.forEach(g=>window._titles['goal:'+g.id]=g.title);
  $('#app').innerHTML=header()+`<div class="card"><h2>Our goals</h2>
  <p class="muted">Free keeps 3 active goals. <span class="gold">Premium</span> unlocks unlimited.</p>
  ${d.goals.map(g=>{ const mine=g.checkins.find(c=>c.user_id===ME.user.id);
    const theirs=g.checkins.find(c=>c.user_id!==ME.user.id);
    const side=(who,c)=>`<div class="goal-side"><b>${esc(who)}</b>
      ${c?`<div class="progress" role="progressbar" aria-label="${esc(who)} progress" aria-valuenow="${Math.max(0,Math.min(100,Number(c.progress)||0))}" aria-valuemin="0" aria-valuemax="100" style="margin:8px 0"><i style="width:${Math.max(0,Math.min(100,Number(c.progress)||0))}%"></i></div>
        <div class="muted">${Number(c.progress)||0}%${c.note?' · '+esc(c.note):''}</div>`
      :'<div class="muted">No check-in yet</div>'}</div>`;
    return `<div style="border-top:1px solid #e3cdb4;padding:12px 0">
    <span class="pill">${esc(g.category)}</span> <b>${esc(g.title)}</b> ${g.done?'✅':''}
    ${g.target?`<div class="muted">Target: ${esc(g.target)}</div>`:''}
    <div class="goal-sides">${side('You',mine)}${side(partnerName(),theirs)}</div>
    ${g.done?'':`<form onsubmit="event.preventDefault();checkin(${g.id})">
    <div class="row"><div><label for="prog-${g.id}">My progress %</label>
    <input id="prog-${g.id}" type="number" required min="0" max="100" inputmode="numeric" placeholder="0–100"></div>
    <div><label for="note-${g.id}">Note</label><input id="note-${g.id}" maxlength="500" placeholder="Note"></div></div>
    <button type="submit" class="small">Check in</button>
    <button type="button" class="small" onclick="doneGoal(${g.id})">Mark done 🎉</button>
    <button type="button" class="small" onclick="contribute('goal',${g.id})">Put money toward this goal ♥</button></form>`}</div>`; }).join('')||'<p>No goals yet. Start with a template below.</p>'}
  </div>
  <div class="card"><h2>New goal</h2>
  <form onsubmit="event.preventDefault();addGoal()">
  <label for="tpl">Template</label><select id="tpl" onchange="useTpl()"><option value="">— custom —</option>
  ${META.goalTemplates.map((t,i)=>`<option value="${i}">${esc(t.category)}: ${esc(t.title)}</option>`).join('')}</select>
  <label for="gcat">Category</label><select id="gcat">${META.categories.map(c=>`<option>${esc(c)}</option>`).join('')}</select>
  <label for="gtitle">Title</label><input id="gtitle" required maxlength="200" autocapitalize="sentences">
  <label for="gtarget">Target (optional)</label><input id="gtarget" maxlength="200" placeholder="e.g. ₦500,000 by December">
  <button type="submit">Add our goal</button></form></div>
  <div class="card"><h2>Weekly review</h2>
  <form onsubmit="event.preventDefault();weeklyReview()">
  <label for="wr-g">Grateful for</label><input id="wr-g" maxlength="1000" autocapitalize="sentences">
  <label for="wr-h">Hard this week</label><input id="wr-h" maxlength="1000" autocapitalize="sentences">
  <label for="wr-ho">Hopeful about</label><input id="wr-ho" maxlength="1000" autocapitalize="sentences">
  <button type="submit">Save review</button></form>
  ${d.reviews.map(r=>`<p class="muted">${r.user_id===ME.user.id?'You':esc(partnerName())} · grateful: ${esc(r.grateful||'—')} · hard: ${esc(r.hard||'—')} · hopeful: ${esc(r.hopeful||'—')}</p>`).join('')}
  </div>`; focusHeading(true); }
window.useTpl=()=>{ const t=META.goalTemplates[$('#tpl').value]; if(t){ $('#gtitle').value=t.title; $('#gcat').value=t.category; } };
window.addGoal=async()=>{ try{ await post('/api/goals',{category:$('#gcat').value,title:$('#gtitle').value,target:$('#gtarget').value}); render(); }catch(e){ toast(e.message); } };
window.checkin=async id=>{ try{ await post(`/api/goals/${id}/checkin`,{progress:+$(`#prog-${id}`).value,note:$(`#note-${id}`).value}); render(); }catch(e){ toast(e.message); } };
window.doneGoal=async id=>{ if(!confirm('Mark this goal done? You two did that 🎉'))return;
  try{ await post(`/api/goals/${id}/done`); toast('Goal done. Celebrate properly 🎉'); render(); }catch(e){ toast(e.message); } };
window.weeklyReview=async()=>{ try{ await post('/api/weekly-review',{grateful:$('#wr-g').value,hard:$('#wr-h').value,hopeful:$('#wr-ho').value}); render(); }catch(e){ toast(e.message); } };

async function datesView(){ if(needPartner())return; const gen=GEN;
  $('#app').innerHTML=loadingHtml('Loading our dates…');
  let d; try{ d=await api('/api/dates'); }catch(e){ if(isGen(gen))$('#app').innerHTML=errorHtml(e.message); return; }
  if(!isGen(gen))return;
  d.plans.forEach(pn=>window._titles['date:'+pn.id]=pn.title);
  const tzFmt=(iso,tz)=>{ try{ return new Date(iso).toLocaleString([],{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:tz}); }catch{ return new Date(iso).toLocaleString(); } };
  $('#app').innerHTML=header()+`<div class="card"><h2>Date jar 🫙</h2><p class="big" id="jarIdea" aria-live="polite">${esc(d.jar)}</p>
  <button type="button" class="small" id="jarBtn" onclick="shakeJar()">Shake the jar again</button></div>
  <div class="card"><h2>Planned dates</h2>
  ${d.plans.map(pn=>{
    return `<p><b>${esc(pn.title)}</b> ${pn.place?'· '+esc(pn.place):''}<br>
    <span class="muted">${pn.when_at?`Your time (${esc(ME.user.tz||'local')}): ${esc(tzFmt(pn.when_at,ME.user.tz))}<br>${esc(partnerName())}'s time (${esc(ME.partner.tz||'local')}): ${esc(tzFmt(pn.when_at,ME.partner.tz))}`:''}
    ${pn.when_at?dayLabel(pn.when_at):''}
    ${pn.budget?`· budget ${esc(pn.currency)} ${(Number(pn.budget)||0).toLocaleString()}`:''} ${esc(pn.note||'')}</span>
    <br><button type="button" class="small" onclick="contribute('date',${pn.id})">Cover this date ♥</button>
    <button type="button" class="small" onclick="deleteDate(${pn.id})">Remove</button></p>`; }).join('')||'<p>Nothing planned. Fix that below.</p>'}
  </div>
  <div class="card"><h2>Plan a date</h2>
  <form onsubmit="event.preventDefault();addDate()">
  <label for="dtitle">Title</label><input id="dtitle" required maxlength="200" autocapitalize="sentences" placeholder="Suya & a film / video-call dinner">
  <label for="dplace">Place</label><input id="dplace" maxlength="200" autocapitalize="words" placeholder="Where — either city, or online">
  <label for="dwhen">When (your time — ${esc(ME.user.tz||'your time zone')})</label><input id="dwhen" type="datetime-local">
  <p class="muted">We show ${esc(partnerName())} the same moment in their time (${esc(ME.partner.tz||'their time zone')}).</p>
  <div class="row"><div><label for="dbudget">Budget</label><input id="dbudget" type="number" min="0" step="any" inputmode="decimal"></div>
  <div><label for="dcurr">Currency</label><select id="dcurr">${curOptions(ME.user.currency||'NGN')}</select></div></div>
  <label for="dnote">Note</label><input id="dnote" maxlength="500" autocapitalize="sentences">
  <button type="submit">Plan it ♥</button></form></div>`; focusHeading(true); }
window.shakeJar=async()=>{ const btn=$('#jarBtn'); if(btn)btn.disabled=true;
  const y=window.scrollY;
  try{ const d=await api('/api/dates'); const el=$('#jarIdea'); if(el)el.textContent=d.jar; }
  catch(e){ toast(e.message); }
  finally{ if(btn)btn.disabled=false; window.scrollTo(0,y); } };
// Titles are never interpolated into inline handlers (stored-XSS via a title
// containing a quote); the prompt looks the title up from the last fetch.
window._titles={};
window.contribute=async(kind,id)=>{ const title=window._titles[kind+':'+id]||(kind==='goal'?'this goal':'this date');
  const amt=prompt(`How much (${ME.user.currency||'NGN'}) are you covering for “${title}”?\nThis records your pledge here — you send the money to ${partnerName()} directly. Ayanfe holds no money and charges nothing.`);
  if(!amt) return; try{ const d=await post('/api/contributions',{kind,ref_id:id,amount:+amt,currency:ME.user.currency||'NGN'});
  toast(d.note); }catch(e){ toast(e.message); } };
window.deleteDate=async id=>{ if(!confirm('Remove this planned date?'))return;
  try{ await api(`/api/dates/${id}`,{method:'DELETE',body:{}}); render(); }catch(e){ toast(e.message); } };
window.addDate=async()=>{ try{ await post('/api/dates',{title:$('#dtitle').value,place:$('#dplace').value,
  when_at:$('#dwhen').value?new Date($('#dwhen').value).toISOString():null,budget:$('#dbudget').value,
  currency:$('#dcurr').value,note:$('#dnote').value}); render(); }catch(e){ toast(e.message); } };

async function lettersView(){ if(!ME.user)return; const gen=GEN;
  $('#app').innerHTML=loadingHtml('Loading our letters…');
  let d; try{ d=await api('/api/letters'); }catch(e){ if(isGen(gen))$('#app').innerHTML=errorHtml(e.message); return; }
  if(!isGen(gen))return;
  $('#app').innerHTML=header()+`<div class="card"><h2>Send a letter 💌</h2>
  <p class="muted">They open it in any browser — no account needed. Their answers come back here.</p>
  <form onsubmit="event.preventDefault();makeLetter()">
  <label for="ltpl">Template</label><select id="ltpl">${Object.entries(META.letterTemplates).map(([k,t])=>`<option value="${k}">${esc(t.title)}</option>`).join('')}</select>
  <label for="lbody">Your words (optional)</label><textarea id="lbody" rows="4" maxlength="5000" autocapitalize="sentences" placeholder="Write it like you mean it…"></textarea>
  <label for="lqs">Your own questions (optional, one per line — replaces template questions)</label>
  <textarea id="lqs" rows="3" maxlength="1800" autocapitalize="sentences" placeholder="Puzzle-lite: What colour was the sky the day we met?"></textarea>
  <button type="submit">Create letter &amp; link</button></form><div id="lout"></div></div>
  <div class="card"><h2>My letters &amp; answers</h2>
  ${d.letters.map(l=>`<div style="border-top:1px solid #e3cdb4;padding:12px 0"><b>${esc(l.title)}</b>
    <div class="muted">Share: <a class="url" href="${esc(String(l.link||'').startsWith('/l/')?l.link:'#')}" target="_blank" rel="noopener noreferrer">${location.origin}${esc(l.link)}</a>
    <button type="button" class="small" data-link="${esc(l.link)}" onclick="copyText(location.origin+this.dataset.link,'Link copied — send it to your love 💌')">Copy link</button></div>
    <div>${l.closed_at?'<span class="muted">Closed — no new answers.</span>':`<button type="button" class="small" onclick="closeLetter(${l.id})">Close letter</button>`}
    <button type="button" class="small" onclick="deleteLetter(${l.id})">Delete letter</button></div>
    ${l.answers.map(a=>`<p><b>${esc(a.from_name||'Your love')} replied:</b> <button type="button" class="small" onclick="reportContent('letter_answer:${l.id}:${a.id}')">Report</button><br>
      ${a.answers.map(x=>`<span class="muted">${esc(x.q)}</span><br>“${esc(x.a)}”`).join('<br>')}</p>`).join('')||'<p class="muted">No answers yet.</p>'}
    </div>`).join('')||'<p>No letters yet.</p>'}</div>`; focusHeading(true); }
window.closeLetter=async id=>{ if(!confirm('Close this letter? No new answers can be added.'))return;
  try{ await post(`/api/letters/${id}/close`,{}); render(); }catch(e){ toast(e.message); } };
window.deleteLetter=async id=>{ if(!confirm('Delete this letter and its answers? The link stops working.'))return;
  try{ await api(`/api/letters/${id}`,{method:'DELETE',body:{}}); render(); }catch(e){ toast(e.message); } };
window.reportContent=async ref=>{ const details=prompt('Report this content — what is wrong with it?'); if(!details)return;
  try{ await post('/api/safety/report',{target:'content',target_ref:ref,reason:'other',details});
    toast('Report received. Thank you — we review within 24 hours.'); }catch(e){ toast(e.message); } };
window.makeLetter=async()=>{ try{ const d=await post('/api/letters',{template:$('#ltpl').value,body:$('#lbody').value,
  questions:$('#lqs').value.split('\n').filter(Boolean)});
  window._lastLetterLink=location.origin+d.link;
  if(TAB!=='letters'){ toast('Letter created 💌 — find it in Letters.'); return; }
  await lettersView(); // refresh the list so the new letter shows below too
  const out=$('#lout'); if(out) out.innerHTML=`<p class="big">Your letter: <a class="url" href="${esc(String(d.link||'').startsWith('/l/')?d.link:'#')}" target="_blank" rel="noopener noreferrer">${location.origin}${esc(d.link)}</a></p>
  <button type="button" class="small" id="copyLetterBtn" onclick="copyText(window._lastLetterLink,'Copied 💌')">Copy &amp; send on WhatsApp</button>`;
  toast('Letter created 💌'); $('#copyLetterBtn')?.focus({preventScroll:true});
  }catch(e){ toast(e.message); } };

// ---------- Ludo ----------
const TRACK_RAW=[[6,0],[6,1],[6,2],[6,3],[6,4],[6,5],[5,6],[4,6],[3,6],[2,6],[1,6],[0,6],[0,7],[0,8],[1,8],[2,8],[3,8],[4,8],[5,8],[6,9],[6,10],[6,11],[6,12],[6,13],[6,14],[7,14],[8,14],[8,13],[8,12],[8,11],[8,10],[8,9],[9,8],[10,8],[11,8],[12,8],[13,8],[14,8],[14,7],[14,6],[13,6],[12,6],[11,6],[10,6],[9,6],[8,5],[8,4],[8,3],[8,2],[8,1],[8,0],[7,0]];
const TRACK=[...TRACK_RAW.slice(1),TRACK_RAW[0]]; // abs 0 = (6,1) start, abs 26 opposite
const SAFE=new Set([0,8,21,34,26,47]); const STARTS=[0,26];
function pieceCell(player,progress,idx){
  if(progress===-1) return player===0?[[2,2],[2,3],[3,2],[3,3]][idx]:[[11,11],[11,12],[12,11],[12,12]][idx];
  if(progress===56) return [7,7];
  if(progress>50) return player===0?[7,progress-50]:[7,14-(progress-50)];
  return TRACK[(STARTS[player]+progress)%52]; }
async function ludoView(){ if(needPartner())return; const gen=GEN;
  $('#app').innerHTML=loadingHtml('Setting up our board…');
  let d,h; try{ [d,h]=await Promise.all([api('/api/ludo/current'),api('/api/ludo/history').catch(()=>null)]); }
  catch(e){ if(isGen(gen))$('#app').innerHTML=errorHtml(e.message); return; }
  if(!isGen(gen)||TAB!=='ludo')return;
  window._history=h; drawLudo(d.game);
  pollTimer=setInterval(async()=>{ if(TAB!=='ludo'||!isGen(gen))return clearInterval(pollTimer);
    if(window._ludoBusy||document.hidden) return;
    try{ const nd=await api('/api/ludo/current');
      if(TAB!=='ludo'||!isGen(gen))return;
      if(JSON.stringify(nd.game)!==JSON.stringify(window._game)){
        const nh=await api('/api/ludo/history').catch(()=>window._history); window._history=nh;
        if(TAB==='ludo'&&isGen(gen)) drawLudo(nd.game); } }catch{} },3000); }
async function ludoAction(fn){ if(window._ludoBusy) return; window._ludoBusy=true;
  document.querySelectorAll('#app button').forEach(b=>{ if(!b.disabled){b.disabled=true;b.dataset.wasEnabled='1';} });
  try{ await fn(); } finally{ window._ludoBusy=false;
    document.querySelectorAll('#app button[data-was-enabled]').forEach(b=>{b.disabled=false;delete b.dataset.wasEnabled;}); } }
const stakePicker=(id,current)=>`<label for="${id}">Romantic stake (winner's prize)</label>
  <select id="${id}"><option value="">Just for love</option>
  ${META.gameStakes.map(st=>`<option ${st===current?'selected':''}>${esc(st)}</option>`).join('')}</select>`;
function historyHtml(){ const h=window._history; if(!h||!h.played) return '';
  return `<div class="card"><h2>Our game library 🏆</h2>
  <p><span class="pill">${h.played} game${h.played>1?'s':''} finished</span>
  <span class="pill">You ${h.wins[ME.user.id]||0} — ${h.wins[ME.partner.id]||0} ${esc(partnerName())}</span>
  ${h.winStreak&&h.winStreak.count>1?`<span class="pill">🔥 ${esc(h.winStreak.whoName)} on a ${h.winStreak.count}-win streak</span>`:''}</p>
  <p class="muted">${h.bestMoments.captures} capture${h.bestMoments.captures===1?'':'s'} in our history. Every one forgiven. Mostly.</p>
  ${h.games.slice(0,8).map(g=>`<p class="muted">${g.finishedAt?new Date(g.finishedAt).toLocaleDateString():''} ·
    <b>${esc(g.winnerName)}</b> won ${g.score?`(${g.score.home.join('–')} pieces home)`:''}
    ${g.stake?`· stake: ${esc(g.stake)}`:''}${g.rematchOf?' · rematch':''}</p>`).join('')}
  ${h.memories?.length?`<h3>Saved memories 💌</h3>${h.memories.slice(0,5).map(mo=>
    `<p class="muted"><b>${esc(mo.title)}</b><br>${esc(mo.body||'')}</p>`).join('')}`:''}</div>`; }
function drawLudo(g){ window._game=g;
  // Preserve a half-typed romantic line, focus, stake choices, the open
  // fresh-game panel and scroll across poll redraws — a partner's move
  // must never yank the controls out from under the person holding them.
  const oldTaunt=$('#taunt'); const tauntVal=oldTaunt?oldTaunt.value:'';
  const tauntFocus=document.activeElement===oldTaunt;
  const tauntSel=oldTaunt?[oldTaunt.selectionStart,oldTaunt.selectionEnd]:null;
  const ae=document.activeElement;
  const keyOf=el=>[el.tagName,el.id||'',el.getAttribute('onclick')||'',
    el.getAttribute('aria-label')||'',el.dataset?.cat||'',
    el.textContent.trim().slice(0,40)].join('|');
  const focusKey=ae&&ae!==document.body&&ae!==oldTaunt&&document.querySelector('#app')?.contains(ae)
    ?keyOf(ae):null;
  const stakeVals={}; document.querySelectorAll('#app select[id$="Stake"],#stake')
    .forEach(sel=>stakeVals[sel.id]=sel.value);
  const freshOpen=!!document.querySelector('#freshGame:not([hidden])');
  const scrollY=window.scrollY;
  const restoreTaunt=()=>{ const t=$('#taunt'); if(t){ t.value=tauntVal;
      if(tauntFocus){ t.focus({preventScroll:true});
        try{ t.setSelectionRange(tauntSel[0],tauntSel[1]); }catch{} } }
    Object.entries(stakeVals).forEach(([id,v])=>{ const sel=document.getElementById(id);
      if(sel&&[...sel.options].some(o=>o.value===v)) sel.value=v; });
    if(freshOpen){ const fg=$('#freshGame'); if(fg) fg.hidden=false;
      const btn=document.querySelector('[aria-controls="freshGame"]');
      if(btn) btn.setAttribute('aria-expanded','true'); }
    if(focusKey&&document.activeElement===document.body){
      const el=[...document.querySelectorAll('#app button,#app select,#app input')]
        .find(x=>keyOf(x)===focusKey);
      if(el) el.focus({preventScroll:true}); }
    if(Math.abs(window.scrollY-scrollY)>2) window.scrollTo(0,scrollY); };
  if(!g){ $('#app').innerHTML=header()+`<div class="card"><h2>Ludo, but romantic 🎲💌</h2>
    <p>Two phones, one board, real rules — and lines like “you captured my piece, but you already captured my heart.”</p>
    ${stakePicker('stake')}<button type="button" onclick="newGame('stake')">Start a game vs ${esc(partnerName())}</button></div>`+historyHtml();
    restoreTaunt(); focusHeading(); return; }
  const s=g.state, myTurn=s.turn===g.myPlayer&&s.winner===null;
  const cells={};
  s.pieces.forEach((ps,pl)=>ps.forEach((prog,i)=>{ const [r,c]=pieceCell(pl,prog,i);
    (cells[r+','+c]=cells[r+','+c]||[]).push({pl,i,legal:g.legalMoves.includes(i)&&pl===g.myPlayer}); }));
  let board='';
  for(let r=0;r<15;r++)for(let c=0;c<15;c++){
    let cls='cell';
    if(r<6&&c<6)cls+=' base0'; if(r>8&&c>8)cls+=' base1';
    if(r===7&&c>0&&c<6)cls+=' home0'; if(r===7&&c>8&&c<14)cls+=' home1';
    if(r>=6&&r<=8&&c>=6&&c<=8)cls+=' centre';
    const abs=TRACK.findIndex(([tr,tc])=>tr===r&&tc===c);
    if(abs>=0&&SAFE.has(abs))cls+=' safe';
    const here=cells[r+','+c]||[];
    const colour=pl=>pl===0?'red':'blue';
    const who=pl=>pl===g.myPlayer?'your':esc(partnerName())+"'s";
    board+=`<div class="${cls}">${here.map((x,xi)=>`<button type="button" class="piece p${x.pl} ${x.legal?'legal':''} ${here.length>1?'stacked':''}"
      style="--stack:${xi}" ${x.legal?`onclick="movePiece(${x.i})"`:'disabled'}
      aria-label="${x.legal?`Move ${who(x.pl)} ${colour(x.pl)} piece ${x.i+1}`:`${who(x.pl)} ${colour(x.pl)} piece ${x.i+1}${here.length>1?`, one of ${here.length} pieces here`:''}`}">${x.i+1}</button>`).join('')
      +(here.length>1?`<span class="stack-badge" aria-hidden="true">×${here.length}</span>`:'')
      ||(abs>=0&&SAFE.has(abs)?'★':'')}</div>`; }
  const diceFace=['⚀','⚁','⚂','⚃','⚄','⚅'];
  const cat=window._lineCat||'flirty';
  const winnerName=g.winnerId===ME.user.id?'You':partnerName();
  $('#app').innerHTML=header()+`
  ${s.winner!==null?`<div class="card gift-reveal hearts"><div class="seal-sm">À</div>
    <h2>${g.winnerId===ME.user.id?'You win, my champion 🏆💌':esc(partnerName())+' wins 🏆💌'}</h2>
    <p class="big">${g.winnerId===ME.user.id
      ?'You won the board. You already had the heart — now you have both.'
      :'Defeated by my own love. There are worse fates, and none of them look this good.'}</p>
    ${g.stake?`<p><span class="pill">Stake: ${esc(g.stake)}</span></p>
    <p class="muted">${esc(winnerName)} collect${g.winnerId===ME.user.id?'':'s'} the prize. A promise is a promise.</p>`:''}
    <p class="muted">Final score: ${g.score?g.score.home.join(' – '):''} pieces home.</p>
    ${g.rematch?(g.rematch.requestedBy===ME.user.id
      ?`<p class="muted">Rematch asked — waiting for ${esc(partnerName())} to accept. Loser goes first.</p>`
      :`<p class="big">${esc(partnerName())} wants a rematch 💌</p>
        ${g.rematch.stake?`<p class="muted">Stake: ${esc(g.rematch.stake)} · loser goes first</p>`:''}
        <div class="row"><button type="button" onclick="acceptRematch()">Accept rematch ♥</button>
        <button type="button" class="small" onclick="declineRematch()">Not tonight</button></div>`)
    :`<div class="row"><div>${stakePicker('rematchStake',g.stake)}</div></div>
      <button type="button" onclick="askRematch()">Rematch — loser goes first 🎲</button>
      <div>${stakePicker('freshStake','')}</div>
      <button type="button" class="small" onclick="newGame('freshStake')">Start a fresh game instead</button>`}
    <button type="button" class="small" onclick="saveGameMemory()">Save this night to Memories 💌</button></div>`:''}
  <div class="card"><h2>Ludo 🎲</h2>
  ${g.stake?`<p><span class="pill">Playing for: ${esc(g.stake)}</span></p>`:''}
  <p role="status" aria-live="polite">${s.winner!==null?'Game finished — saved to your library below.'
    :myTurn?(s.dice?`You rolled ${s.dice} — tap a glowing piece, my love.`:'Your turn — roll, fine thing!')
    :esc(partnerName())+"'s turn… (this page updates itself)"}
  <span class="muted">You are ${g.myPlayer===0?'red':'blue'}.</span></p>
  <div class="board" role="group" aria-label="Ludo board">${board}</div>
  ${myTurn&&s.dice&&g.legalMoves.length?`<div class="row legal-moves" role="group" aria-label="Pieces you can move">
    ${g.legalMoves.map(i=>`<button type="button" class="small" onclick="movePiece(${i})">Move piece ${i+1}</button>`).join('')}</div>`:''}
  <div class="row" style="align-items:center"><span class="dice" aria-hidden="true">${s.dice?diceFace[s.dice-1]:'🎲'}</span>
  <button type="button" ${myTurn&&!s.dice?'':'disabled'} onclick="rollDice()">Roll dice</button>
  ${s.winner===null?'<button type="button" class="small" aria-expanded="false" aria-controls="freshGame" onclick="toggleFreshGame(this)">New game</button>':''}</div>
  ${s.winner===null?`<div id="freshGame" hidden>${stakePicker('freshStake','')}
    <p class="muted">Starting fresh ends this game for both of you.</p>
    <button type="button" class="small" onclick="newGame('freshStake',true)">Start fresh game</button></div>`:''}
  <h3>Say it romantically 💌</h3>
  <div class="row chips">${Object.keys(META.romanticLines).map(c=>
    `<button type="button" class="small ${c===cat?'':'ghost-dark'}" aria-pressed="${c===cat}" data-cat="${esc(c)}" onclick="window._lineCat=this.dataset.cat;drawLudo(window._game)">${esc(c)}</button>`).join('')}</div>
  <div>${META.romanticLines[cat].map((line,i)=>
    `<button type="button" class="small line-chip" data-cat="${esc(cat)}" onclick="sendLine(this.dataset.cat,${i})">“${esc(line)}”</button>`).join('')}</div>
  <form class="row" onsubmit="event.preventDefault();sendTaunt()">
    <div><label for="taunt" class="sr-only">Write your own romantic line</label>
    <input id="taunt" maxlength="200" autocomplete="off" autocapitalize="sentences" placeholder="Or write your own line…"></div>
    <button type="submit" class="small" style="flex:0 0 auto">Send</button></form>
  ${(g.messages||[]).slice(-8).map(t=>`<p class="muted">💌 ${esc(t.by)}: “${esc(t.text)}”</p>`).join('')}
  <div class="log" aria-label="Game log">${s.log.slice(-8).map(line=>{
    const named=String(line).replace(/^Player (\d)\b/,(m,n)=>{
      const pl=+n-1; return pl===g.myPlayer?'You':partnerName(); });
    return esc(named); }).join('<br>')}</div></div>`+historyHtml();
  restoreTaunt(); focusHeading(); }
window.toggleFreshGame=btn=>{ const el=$('#freshGame'); if(!el)return;
  el.hidden=!el.hidden; btn.setAttribute('aria-expanded',String(!el.hidden)); };
window.newGame=(stakeId,confirmFirst)=>{ const active=window._game&&window._game.state.winner===null;
  if((confirmFirst||active)&&window._game&&!confirm('Start a fresh game? This ends the current game for both of you.'))return;
  return ludoAction(async()=>{ try{ const d=await post('/api/ludo',{stake:$('#'+(stakeId||'stake'))?.value||''});
    window._history=await api('/api/ludo/history').catch(()=>window._history); drawLudo(d.game); }catch(e){ toast(e.message); } }); };
window.rollDice=()=>ludoAction(async()=>{ try{ const d=await post('/api/ludo/roll'); drawLudo(d.game); }catch(e){ toast(e.message); render(); } });
window.movePiece=i=>ludoAction(async()=>{ try{ const d=await post('/api/ludo/move',{piece:i});
  if(d.game.state.winner!==null) window._history=await api('/api/ludo/history').catch(()=>window._history);
  drawLudo(d.game); }catch(e){ toast(e.message); } });
window.sendTaunt=()=>ludoAction(async()=>{ const text=$('#taunt')?.value||''; if(!text.trim())return;
  try{ const d=await post('/api/ludo/line',{text}); const t=$('#taunt'); if(t)t.value=''; drawLudo(d.game); }catch(e){ toast(e.message); } });
window.sendLine=(category,index)=>ludoAction(async()=>{ try{ const d=await post('/api/ludo/line',{category,index}); drawLudo(d.game); }catch(e){ toast(e.message); } });
window.askRematch=()=>ludoAction(async()=>{ try{ const d=await post('/api/ludo/rematch',{stake:$('#rematchStake')?.value||'',loserFirst:true});
  toast(d.note); drawLudo(d.game); }catch(e){ toast(e.message); } });
window.acceptRematch=()=>ludoAction(async()=>{ try{ const d=await post('/api/ludo/rematch/accept');
  toast('Rematch on. Loser goes first — show them mercy, or don\'t. 💌'); drawLudo(d.game); }catch(e){ toast(e.message); } });
window.declineRematch=()=>ludoAction(async()=>{ try{ const d=await post('/api/ludo/rematch/decline'); toast(d.note); drawLudo(d.game); }catch(e){ toast(e.message); } });
window.saveGameMemory=async()=>{ const note=prompt('One line to remember this night by (optional):')||'';
  try{ await post('/api/ludo/save-memory',{note});
  window._history=await api('/api/ludo/history').catch(()=>window._history);
  toast('Saved to Memories 💌'); drawLudo(window._game); }catch(e){ toast(e.message); } };

// ---------- Care ----------
async function careView(){ const gen=GEN;
  $('#app').innerHTML=loadingHtml('Loading care…');
  let mine; try{ mine=await api('/api/care'); }catch(e){ if(isGen(gen))$('#app').innerHTML=errorHtml(e.message); return; }
  if(!isGen(gen))return;
  let partnerHtml='';
  if(ME.partner){ const pv=await api('/api/care/partner').catch(()=>null); if(!isGen(gen))return;
    if(pv) partnerHtml=`<div class="card"><h2>${esc(partnerName())}'s care</h2>
      ${pv.sharing==='private'?`<p>${esc(pv.note)}</p>`
      :`<p>Next expected: <b>${esc(fmtDate(pv.nextExpected))}</b> <span class="muted">(${esc(pv.estimateNote)})</span></p>
        ${pv.reminder?`<p>🌙 ${esc(pv.reminder)}</p>`:''}`}</div>`; }
  $('#app').innerHTML=header()+`<div class="card"><h2>My cycle 🌙</h2>
  <p class="muted">Private by default. You choose exactly what your partner sees — change it any time.
  ${esc(mine.estimateNote)}</p>
  ${mine.settings.consent_at?'':`<label class="choice" for="careConsent"><input type="checkbox" id="careConsent">
    I consent to Ayanfe storing my period dates (health data), private by default. I can withdraw and erase everything below at any time.</label>`}
  <form onsubmit="event.preventDefault();logCare()">
  <label for="careDate">Period started</label><input id="careDate" type="date" required max="${new Date().toISOString().slice(0,10)}">
  <button type="submit">Log start</button></form>
  <p>${mine.logs.map(l=>`• ${esc(fmtDate(l.start_date))} <button type="button" class="small" onclick="deleteCareLog(${l.id})">delete</button>`).join('<br>')||'No logs yet.'}</p>
  ${mine.predictions.length?`<p>Next expected (estimate): <b>${mine.predictions.map(d=>esc(fmtDate(d))).join(' · ')}</b></p>`:''}
  <form onsubmit="event.preventDefault();saveCare()">
  <label class="choice" for="hideCycle"><input type="checkbox" id="hideCycle" ${mine.settings.sharing==='private'?'checked':''}
    onchange="document.querySelector('#sharing').value=this.checked?'private':'dates'">
    Hide my cycle from my partner (opt out of sharing)</label>
  <label for="sharing">What my partner sees</label>
  <select id="sharing" onchange="document.querySelector('#hideCycle').checked=this.value==='private'">
    <option value="private" ${mine.settings.sharing==='private'?'selected':''}>Nothing (private)</option>
    <option value="dates" ${mine.settings.sharing==='dates'?'selected':''}>Next expected date only</option>
    <option value="reminders" ${mine.settings.sharing==='reminders'?'selected':''}>Date + gentle reminders for them</option></select>
  <div class="row"><div><label for="cycleLen">Cycle length (days)</label><input id="cycleLen" type="number" required min="15" max="60" inputmode="numeric" value="${mine.settings.cycle_len}"></div>
  <div><label for="periodLen">Period length</label><input id="periodLen" type="number" required min="1" max="14" inputmode="numeric" value="${mine.settings.period_len}"></div></div>
  <button type="submit">Save sharing</button></form>
  <p class="muted">Opting out hides everything from your partner straight away when you save. Your own logs stay here for you — delete any log above whenever you like.</p>
  <button type="button" class="small" onclick="deleteAllCare()">Withdraw consent &amp; erase all Care data</button></div>${partnerHtml}`;
  focusHeading(true); }
window.logCare=async()=>{ try{ await post('/api/care/log',{start_date:$('#careDate').value,consent:$('#careConsent')?.checked===true}); render(); }catch(e){ toast(e.message); } };
window.deleteAllCare=async()=>{ const c=prompt('Withdraw Care consent and erase ALL Care logs/settings? Type DELETE'); if(c!=='DELETE')return;
  try{ await api('/api/care/all',{method:'DELETE',body:{confirm:'DELETE'}}); toast('Care data erased. Consent withdrawn.'); render(); }catch(e){ toast(e.message); } };
window.deleteCareLog=async id=>{ if(!confirm('Delete this log?'))return;
  try{ await api(`/api/care/log/${id}`,{method:'DELETE',body:{}}); render(); }catch(e){ toast(e.message); } };
window.saveCare=async()=>{ try{ await api('/api/care/settings',{method:'PATCH',body:{sharing:$('#hideCycle')?.checked?'private':$('#sharing').value,cycle_len:+$('#cycleLen').value,period_len:+$('#periodLen').value}});
  toast('Saved. Your body, your rules. 🌙'); render(); }catch(e){ toast(e.message); } };

// ---------- Us / Premium / privacy ----------
async function usView(){ const u=ME.user; const gen=GEN;
  $('#app').innerHTML=loadingHtml('Loading us…');
  const [prem,safety]=await Promise.all([
    ME.partner?api('/api/premium').catch(()=>({gifts:[]})):Promise.resolve({gifts:[]}),
    api('/api/safety/blocks').catch(()=>({blocks:[]}))]);
  if(!isGen(gen))return;
  const reveal=prem.gifts.find(g=>g.forMe&&g.status==='active'&&g.reveal==='surprise'&&!g.seen);
  const giftRows=prem.gifts.map(g=>`<p class="muted">${g.mine?(g.kind==='gift'?`You gifted ${esc(g.recipientName||partnerName())}`:'You paid for us')
      :`${esc(g.payerName||partnerName())} ${g.kind==='gift'?'gifted you Premium':'paid for you both'}`}
    · ${esc(g.plan)} · ${esc(g.currency)} ${(Number(g.amount)||0).toLocaleString()} · <b>${esc(String(g.status||'').replace('_',' '))}</b>
    ${g.expiresAt?`· until ${new Date(g.expiresAt).toLocaleDateString()}`:''} · renewal: ${esc(g.renewal==='partner_pending'?'asking partner (only if they accept)':g.renewal)}
    ${g.kind==='gift'?` <span class="pill">${g.reveal==='surprise'?(g.seen?'💌 Surprise reveal opened':'💌 Surprise reveal — not opened yet'):'Quiet unlock'}</span>`:''}
    ${g.mine&&['pending_payment','active'].includes(g.status)?`<button type="button" class="small" onclick="cancelGift(${g.id})">${g.status==='pending_payment'?'Cancel':'Stop renewal'}</button>`:''}
    ${g.forMe&&g.renewal!=='partner'&&g.status==='active'?`<button type="button" class="small" onclick="takeOverRenewal(${g.id})">I'll renew it next time ♥</button>`:''}</p>`).join('');
  const profileHtml=`
  ${reveal?`<div class="card gift-reveal"><span class="pill">💌 Surprise reveal</span><div class="seal-sm">À</div><h2>For you, ${esc(u.special_name||u.name)} 💌</h2>
    <p class="big">${esc(reveal.payerName||partnerName())} gifted you Ayanfe Premium ${esc(reveal.plan)}.</p>
    ${reveal.message?`<p class="big">“${esc(reveal.message)}”</p>`:''}
    <p class="muted">Both of you are unlocked${reveal.expiresAt?` until ${new Date(reveal.expiresAt).toLocaleDateString()}`:''}. You were charged nothing — this was a gift.</p>
    <button type="button" onclick="seenGift(${reveal.id})">Open our home ♥</button></div>`:''}
  <div class="card"><h2>Us</h2>
  <form onsubmit="event.preventDefault();saveProfile()">
  <label for="pname">My name</label><input id="pname" required maxlength="80" autocomplete="name" autocapitalize="words" value="${esc(u.name)}">
  <label for="pspecial">What my love calls me (special name)</label><input id="pspecial" maxlength="60" autocomplete="nickname" autocapitalize="words" value="${esc(u.special_name||'')}" placeholder="e.g. My Chosen One">
  ${pickerHtml('prof',u)}
  <p class="muted">${u.city?`Your place: <b>${esc(u.city)}${u.state||u.region?', '+esc(u.state||u.region):''}, ${esc(u.country||'')}</b> · ${esc(u.tz)} · ${esc(u.currency)}${u.customLocation?' · manual (no kilometres until you pick country/state/city)':''}<br>`:''}
  Not listed, or moved? <button type="button" class="linklike" id="prof-manual-toggle" aria-expanded="false" aria-controls="prof-manual" onclick="toggleManual('prof')">Type your location manually</button></p>
  ${manualLocHtml('prof',u)}
  <label for="pstart">Relationship start date</label><input id="pstart" type="date" max="${new Date().toISOString().slice(0,10)}" value="${esc(ME.couple?.start_date||'')}">
  <button type="submit">Save</button></form></div>`;
  const premiumHtml=ME.partner?`<div class="card"><h2>Ayanfe Premium <span class="gold">✦</span></h2>
  <p><b>₦1,000/month</b> or <b>₦10,000/year</b> — one pays, both unlock. Pay for you both, or gift it to ${esc(partnerName())}.</p>
  <p class="muted">Premium today unlocks <b>unlimited active goals</b> (free keeps 3) — and the option to gift that to your love.
  Everything else you see here — Ludo, the daily question, letters, dates and care — stays free for both of you.
  Safety, privacy, export and unlink are never paywalled.</p>
  <p>${u.premium?`<span class="pill">Premium active ✦${u.premiumUntil?' until '+new Date(u.premiumUntil).toLocaleDateString():''}</span>`:'<span class="pill">Free plan</span>'}</p>
  <fieldset class="plain"><legend>Who is this for?</legend>
  <div class="row"><label class="choice"><input type="radio" name="paymode" value="us" checked onchange="syncGiftFields()"> Pay for us</label>
  <label class="choice"><input type="radio" name="paymode" value="gift" onchange="syncGiftFields()"> Gift Premium to ${esc(partnerName())} 💌</label></div></fieldset>
  <div id="giftFields" hidden>
  <label for="giftMsg">Gift message (optional)</label><textarea id="giftMsg" rows="2" maxlength="500" autocapitalize="sentences" placeholder="For the one I chose — this year is ours."></textarea>
  <div class="row"><div><label for="giftReveal">Reveal</label><select id="giftReveal">
    <option value="surprise">Surprise letter reveal 💌</option><option value="quiet">Quiet — just unlock us</option></select></div>
  <div><label for="giftRenewal">When it ends</label><select id="giftRenewal">
    <option value="payer">I renew it</option><option value="none">One period only, no renewal</option>
    <option value="partner">Ask ${esc(partnerName())} to take over (only if they accept)</option></select></div></div></div>
  <div class="row"><button type="button" class="checkout-btn" onclick="checkout('monthly')">₦1,000 / month</button>
  <button type="button" class="checkout-btn" onclick="checkout('yearly')">₦10,000 / year</button></div>
  <div id="checkoutConfirm" aria-live="polite"></div>
  <p class="muted">A gift is one payment for the period you choose. ${esc(partnerName())} is never charged, and renewal only moves to them if they personally accept it. Cancel stops renewal; time already paid for runs to its expiry. Refunds follow the payment provider/store policy.</p>
  ${giftRows?`<h3>Payments &amp; gifts</h3>${giftRows}`:''}
  ${legalLinksHtml}</div>`:'';
  const blockedRows=(safety.blocks||[]).map(b=>`<p class="muted">Blocked: <b>${esc(b.name||'Former partner')}</b>
    <button type="button" class="small" onclick="unblockPartner(${Number(b.userId)})">Unblock</button></p>`).join('');
  const safetyHtml=`<div class="card"><h2>Safety</h2>
  ${ME.partner?`<p class="muted">If something feels wrong, you can report ${esc(partnerName())} or content they shared.
  Reports are stored for review and your partner is <b>not</b> notified. Reporting does not unlink you —
  if you do not feel safe, unlink or block below.</p>
  <form onsubmit="event.preventDefault();submitReport()">
  <label for="reportTarget">What are you reporting?</label>
  <select id="reportTarget"><option value="partner">My partner</option><option value="content">Content they shared</option></select>
  <label for="reportReason">Reason</label>
  <select id="reportReason">
    <option value="harassment">Harassment or abuse</option>
    <option value="coercion_or_control">Coercion or controlling behaviour</option>
    <option value="threats_or_safety">Threats or safety concern</option>
    <option value="sexual_content">Unwanted sexual content</option>
    <option value="impersonation">Impersonation</option>
    <option value="spam_or_scam">Spam or scam</option>
    <option value="other">Something else</option></select>
  <label for="reportDetails">Details (optional for partner reports)</label>
  <textarea id="reportDetails" rows="3" maxlength="1000" autocapitalize="sentences" placeholder="What happened? Only the Ayanfe team reviewing reports sees this."></textarea>
  <button type="submit" class="small">Send report</button></form>
  <p class="muted">Blocking unlinks you, deletes shared couple data, and stops this person reconnecting with you.</p>
  <button type="button" class="small" onclick="blockPartner()">Block ${esc(partnerName())}</button>`
  :`<p class="muted">You are not connected to a partner. If someone pressures you to connect, do not enter their code —
  and you can report content or email support below.</p>
  <form onsubmit="event.preventDefault();submitReport()">
  <input type="hidden" id="reportTarget" value="content">
  <label for="reportReason">Report content — reason</label>
  <select id="reportReason">
    <option value="harassment">Harassment or abuse</option>
    <option value="coercion_or_control">Coercion or controlling behaviour</option>
    <option value="threats_or_safety">Threats or safety concern</option>
    <option value="sexual_content">Unwanted sexual content</option>
    <option value="impersonation">Impersonation</option>
    <option value="spam_or_scam">Spam or scam</option>
    <option value="other">Something else</option></select>
  <label for="reportDetails">Details</label>
  <textarea id="reportDetails" rows="3" maxlength="1000" autocapitalize="sentences" placeholder="What content, and where did you see it?"></textarea>
  <button type="submit" class="small">Send report</button></form>`}
  ${blockedRows}
  ${legalLinksHtml}</div>`;
  const privacyHtml=`<div class="card"><h2>Privacy</h2>
  <p class="muted">City-level location only, no GPS tracking, care data private by default, nothing sold, no ads in your home. Place names from GeoNames (CC BY 4.0).</p>
  ${isNativeShell()
    ?`<button type="button" class="small" id="notifBtn" disabled>Notifications in the app — coming with launch setup 🔔</button>
      <p class="muted">Push inside the installed app switches on when our launch notification setup is live.
      Nothing is broken and there is nothing for you to do — discreet web notifications work in your browser meanwhile.</p>`
    :`<button type="button" class="small" id="notifBtn" onclick="enableNotifications()">Turn on notifications 🔔</button>`}
  <button type="button" class="small" onclick="location.href='/api/export'">Export my data</button>
  ${ME.partner?`<button type="button" class="small" onclick="unlink()">Unlink partner</button>`:''}
  <button type="button" class="small" onclick="deleteAccount()">Delete my account</button>
  <button type="button" class="small" onclick="logout()">Log out</button>
  ${legalLinksHtml}</div>`;
  if(ME.partner){ $('#app').innerHTML=header()+profileHtml+premiumHtml+safetyHtml+privacyHtml; }
  else { needPartner(); $('#app').innerHTML+='<div class="dark">'+profileHtml+safetyHtml+privacyHtml+'</div>'; }
  initPicker('prof',u); if(u.customLocation) toggleManual('prof');
  syncGiftFields(); updateNotifBtn(); focusHeading(true); }
window.syncGiftFields=()=>{ const mode=document.querySelector('input[name=paymode]:checked')?.value||'us';
  const el=$('#giftFields'); if(el) el.hidden=mode!=='gift';
  const box=$('#checkoutConfirm'); if(box) box.innerHTML=''; window._pendingCheckout=null; };
async function updateNotifBtn(){ const btn=$('#notifBtn'); if(!btn)return;
  if(isNativeShell()){ btn.textContent='Notifications in the app — coming with launch setup 🔔';
    btn.disabled=true; return; }
  if(!('Notification' in window)||!('serviceWorker' in navigator)||!('PushManager' in window)){
    btn.textContent='Notifications need the installed app'; btn.disabled=true; return; }
  if(Notification.permission==='denied'){
    btn.textContent='Notifications blocked — allow them in browser settings 🔕'; btn.disabled=true; return; }
  try{ const reg=await navigator.serviceWorker.ready;
    const sub=await reg.pushManager.getSubscription();
    if(sub&&Notification.permission==='granted'){ btn.textContent='Notifications on 🔔'; btn.disabled=true; return; }
  }catch{}
  btn.textContent='Turn on notifications 🔔'; btn.disabled=false; }
window.saveProfile=async()=>{ try{ let loc=readLoc('prof');
  if(!loc){ // Name-only save: allowed when location was not touched.
    const init=LOC.prof?.initial||{};
    const touched=($('#prof-country')?.value||'')!==(init.country||'')
      ||($('#prof-state')?.value||'')!==(init.state||'')
      ||($('#prof-city')?.value||'')!==(init.city||'')
      ||($('#prof-manual')?.style.display!=='none'&&!ME.user.customLocation
        &&($('#prof-mcity')?.value||$('#prof-mcountry')?.value));
    if(touched) throw new Error('Finish picking your country, then state, then city to change your place — your name is not saved yet.');
    loc={}; }
  await api('/api/profile',{method:'PATCH',body:{name:$('#pname').value,special_name:$('#pspecial').value,...loc}});
  if(ME.couple) await api('/api/couple',{method:'PATCH',body:{start_date:$('#pstart').value||null}});
  ME=await api('/api/me'); toast('Saved ♥'); render(); }catch(e){ toast(e.message); } };
window.checkout=plan=>{ const mode=document.querySelector('input[name=paymode]:checked')?.value||'us';
  const price=plan==='yearly'?'₦10,000 for one year':'₦1,000 for one month';
  window._pendingCheckout={plan,mode,message:mode==='gift'?($('#giftMsg')?.value||''):'' ,
    reveal:mode==='gift'?$('#giftReveal')?.value:undefined,
    renewal:mode==='gift'?$('#giftRenewal')?.value:undefined};
  const box=$('#checkoutConfirm'); if(!box)return;
  box.innerHTML=`<div class="card confirm-card"><h3>Just to confirm, my love</h3>
    <p>${mode==='gift'?`Gift Premium to <b>${esc(partnerName())}</b>`:'Pay for <b>you both</b>'} — <b>${price}</b>.
    Premium unlocks unlimited active goals for both of you. ${mode==='gift'?esc(partnerName())+' is never charged.':''}</p>
    ${window._pendingCheckout.message?`<p class="muted">Your message: “${esc(window._pendingCheckout.message)}”</p>`:''}
    <div class="row"><button type="button" id="confirmCheckoutBtn" onclick="confirmCheckout()">Yes, continue ♥</button>
    <button type="button" class="small" onclick="document.querySelector('#checkoutConfirm').innerHTML=''">Not yet</button></div></div>`;
  $('#confirmCheckoutBtn')?.focus(); };
window.confirmCheckout=async()=>{ const c=window._pendingCheckout; if(!c||window._checkoutBusy)return;
  window._checkoutBusy=true;
  document.querySelectorAll('.checkout-btn,#confirmCheckoutBtn').forEach(b=>b.disabled=true);
  try{ const d=await post('/api/premium/checkout',c);
    toast(d.note||'Premium is on its way ♥'); ME=await api('/api/me'); render(); }
  catch(e){ // Keep every field exactly as typed — no re-render on error.
    toast(friendlyError(e.message));
    const box=$('#checkoutConfirm');
    if(box) box.innerHTML=`<div class="card confirm-card" role="alert"><h3>Not charged, my love</h3>
      <p>${esc(friendlyError(e.message))}</p>
      <p class="muted">Your choices above are kept just as you left them.</p></div>`;
    box.querySelector('[role="alert"]')?.setAttribute('tabindex','-1');
    box.querySelector('[role="alert"]')?.focus({preventScroll:true});
  } finally{ window._checkoutBusy=false;
    document.querySelectorAll('.checkout-btn,#confirmCheckoutBtn').forEach(b=>b.disabled=false); } };
window.cancelGift=async id=>{ try{ await post(`/api/premium/gifts/${id}/cancel`);
  toast('Done. Paid time runs to its expiry; nothing renews.'); render(); }catch(e){ toast(e.message); } };
window.seenGift=async id=>{ try{ await post(`/api/premium/gifts/${id}/seen`); render(); }catch(e){ toast(e.message); } };
window.takeOverRenewal=async id=>{ if(!confirm('Take over renewing Premium next time? You will only be charged when you pay then — nothing today.'))return;
  try{ await post(`/api/premium/gifts/${id}/renewal`,{renewal:'partner'});
  toast('Noted, with love. You renew next time ♥'); render(); }catch(e){ toast(e.message); } };
window.unlink=async()=>{ if(prompt('Type UNLINK to disconnect from your partner. Shared couple data is deleted.')!=='UNLINK')return;
  try{ await post('/api/couple/unlink',{confirm:'UNLINK'}); ME=await api('/api/me'); render(); }catch(e){ toast(e.message); } };
window.submitReport=async()=>{ try{
  const d=await post('/api/safety/report',{target:$('#reportTarget').value,
    reason:$('#reportReason').value,details:$('#reportDetails').value});
  toast(d.note||'Report received.');
  if(d.suggestion&&ME.partner&&confirm(d.suggestion+'\n\nUnlink now?')){
    if(prompt('Type UNLINK to disconnect from your partner. Shared couple data is deleted.')==='UNLINK'){
      await post('/api/couple/unlink',{confirm:'UNLINK'}); ME=await api('/api/me'); } }
  render(); }catch(e){ toast(e.message); } };
window.blockPartner=async()=>{ if(prompt('Type BLOCK to block '+partnerName()+'. This unlinks you, deletes shared couple data, and stops them reconnecting with you.')!=='BLOCK')return;
  try{ const d=await post('/api/safety/block',{confirm:'BLOCK'});
    toast(d.note||'Blocked and unlinked.'); ME=await api('/api/me'); render(); }catch(e){ toast(e.message); } };
window.unblockPartner=async id=>{ if(!confirm('Unblock this person? Nothing reconnects automatically — connecting again needs a fresh invite code.'))return;
  try{ const d=await api('/api/safety/block',{method:'DELETE',body:{userId:id}});
    toast(d.note||'Unblocked.'); render(); }catch(e){ toast(e.message); } };
window.deleteAccount=async()=>{ if(prompt('Type DELETE to permanently delete your account and data.')!=='DELETE')return;
  try{ await api('/api/account',{method:'DELETE',body:{confirm:'DELETE'}}); location.reload(); }catch(e){ toast(e.message); } };
window.logout=async()=>{ try{ await post('/api/logout'); }catch{} location.reload(); };
// Push: subscription is stored server-side now; sending switches on when
// FCM/VAPID keys land in launch week (server says so honestly via config).
window.enableNotifications=async()=>{ try{
  if(isNativeShell()) return toast('Notifications inside the app switch on with our launch setup — nothing for you to do yet.');
  if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window))
    return toast('Notifications need the installed app on this device.');
  const cfg=await api('/api/push/config');
  if(!cfg.vapidPublicKey) return toast('Notifications are being wired up — your home is saved, nothing to do yet.');
  const perm=await Notification.requestPermission();
  if(perm!=='granted') return toast('No problem — notifications stay off.');
  const reg=await navigator.serviceWorker.ready;
  const key=Uint8Array.from(atob(cfg.vapidPublicKey.replace(/-/g,'+').replace(/_/g,'/')),
    c=>c.charCodeAt(0));
  const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  await post('/api/push/subscribe',{endpoint:sub.endpoint,keys:sub.toJSON().keys,platform:'web'});
  toast('Notifications on 🔔 Discreet ones: “You have something from your love.”');
  updateNotifBtn();
  }catch(e){ toast(e.message); updateNotifBtn(); } };

// Double-tap guard: a second tap/Enter while a request is in flight joins
// the first instead of creating a duplicate goal/date/letter/report/invite.
// The tapped button disables meanwhile so the state is visible too.
const _inFlight={};
function once(key,fn){ return (...args)=>{ const k=key+':'+(args[0]??'');
  if(_inFlight[k]) return _inFlight[k];
  const btn=document.activeElement&&document.activeElement.tagName==='BUTTON'
    ?document.activeElement:null;
  if(btn) btn.disabled=true;
  _inFlight[k]=(async()=>{ try{ return await fn(...args); }
    finally{ delete _inFlight[k];
      if(btn&&document.body.contains(btn)) btn.disabled=false; } })();
  return _inFlight[k]; }; }
['doAuth','doReset','forgotPassword','makeInvite','shareInvite','acceptInvite',
 'answerToday','addGoal','checkin','doneGoal','weeklyReview','addDate','deleteDate',
 'contribute','makeLetter','closeLetter','deleteLetter','reportContent','logCare','deleteCareLog','deleteAllCare','saveCare','saveProfile',
 'cancelGift','seenGift','takeOverRenewal','unlink','submitReport','blockPartner',
 'unblockPartner','deleteAccount','logout','enableNotifications','saveGameMemory',
 'shakeJar'].forEach(n=>{ if(typeof window[n]==='function'){
   const f=window[n]; window[n]=once(n,(...a)=>f(...a)); } });

boot().catch(e=>{ $('#app').innerHTML=`<div class="card" role="alert"><h1>Ayanfe</h1>
  <p>Could not load Ayanfe. ${esc(friendlyError(e.message))}</p>
  <button type="button" onclick="location.reload()">Try again</button></div>`;
  try{ window.AyanfeNative&&window.AyanfeNative.onBootError
    &&window.AyanfeNative.onBootError(friendlyError(e.message)); }catch{} });
