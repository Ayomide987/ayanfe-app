// Ayanfe SPA — vanilla JS, mobile-first.
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let META=null, ME=null, TAB='today', pollTimer=null, GEN=0, _wantFocus=true;
const nextGen=()=>++GEN, isGen=g=>g===GEN;
function focusHeading(force){ if(!force&&!_wantFocus) return; _wantFocus=false;
  const h=document.querySelector('#app h1, #app h2'); if(h){ h.tabIndex=-1; h.focus({preventScroll:true}); } }
const loadingHtml=msg=>header()+`<div class="card" role="status" aria-live="polite"><h2>${esc(msg)}</h2><p class="muted">One moment, my love…</p></div>`;
const errorHtml=(msg)=>header()+`<div class="card" role="alert" data-load-error="1"><h2>That didn't load</h2>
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
  catch{ try{ const prevFocus=document.activeElement;
      const ta=document.createElement('textarea'); ta.value=text; ta.style.position='fixed'; ta.style.opacity='0';
      ta.setAttribute('aria-hidden','true'); ta.tabIndex=-1;
      document.body.appendChild(ta); ta.select(); const ok=document.execCommand('copy'); ta.remove();
      if(prevFocus&&document.body.contains(prevFocus)) prevFocus.focus({preventScroll:true});
      toast(ok?(okMsg||'Copied 💌'):'Copy failed — long-press the link to copy it.'); return ok; }
    catch{ toast('Copy failed — long-press the link to copy it.'); return false; } } }
window.copyText=copyText;
const fmtDate=v=>{ if(!v) return '—'; const m=String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const d=m?new Date(+m[1],+m[2]-1,+m[3]):new Date(v);
  return isNaN(d)?String(v):d.toLocaleDateString([],{weekday:'short',day:'numeric',month:'short',year:'numeric'}); };
function toast(msg){ if(!msg) return; const t=$('#toast');
  if(t.textContent===msg) t.textContent=''; // same text again must re-announce
  t.textContent=msg;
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
// Local (device) calendar today for date-input max: toISOString() is UTC, so
// a user at UTC+14 could not pick their own today until UTC caught up.
const todayLocal=(now=new Date())=>now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')
  +'-'+String(now.getDate()).padStart(2,'0');
// A stored time zone the runtime does not recognise must never crash render.
const clockIn=tz=>{ try{ return new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',timeZone:tz||undefined}); }
  catch{ return new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}); } };
// Convert a datetime-local wall time in the PROFILE time zone (what the label
// promises) to the UTC instant. new Date(value) would use the DEVICE zone,
// shifting the date whenever the two differ (travel, second phone).
function tzWallToUtc(value,tz){ const m=String(value||'').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if(!m) return null;
  const wall=Date.UTC(+m[1],+m[2]-1,+m[3],+m[4],+m[5]);
  if(!tz) return new Date(wall).toISOString();
  try{ let guess=wall;
    for(let i=0;i<3;i++){ const parts=new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',
        year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'})
        .formatToParts(new Date(guess));
      const o={}; parts.forEach(x=>o[x.type]=x.value);
      const seen=Date.UTC(+o.year,+o.month-1,+o.day,+o.hour%24,+o.minute,+o.second);
      const next=guess+(wall-seen); if(next===guess) break; guess=next; }
    return new Date(guess).toISOString(); }
  catch{ return new Date(value).toISOString(); } }
// An async handler finishing after the user moved tabs must not re-render
// (and wipe a half-typed form on) the tab they are now looking at.
const renderIfTab=tab=>{ if(TAB===tab) render(); };
// Invite codes are 8 chars; cap anything arriving in the URL so a crafted
// link cannot paint a giant code across the auth/connect screens.
const inviteParam=()=>(new URLSearchParams(location.search).get('invite')||'').slice(0,16);
const stripInviteParam=()=>{ try{ const u=new URL(location.href);
  if(u.searchParams.has('invite')){ u.searchParams.delete('invite');
    history.replaceState(history.state,'',u.pathname+u.search); } }catch{} };
const wantsEmailPrefs=()=>new URLSearchParams(location.search).get('email-preferences')==='1';
const stripEmailPrefsParam=()=>{ try{ const u=new URL(location.href);
  if(u.searchParams.has('email-preferences')){ u.searchParams.delete('email-preferences');
    history.replaceState(history.state,'',u.pathname+u.search); } }catch{} };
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
  · <a href="mailto:ayanfe.app@outlook.com">Support: ayanfe.app@outlook.com</a></p>`;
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
    role="combobox" aria-expanded="false" aria-controls="${pfx}-country-results" aria-autocomplete="list"
    value="${esc(!u.customLocation&&u.country?u.country:'')}"
    oninput="geoEdit('${pfx}','country',this.value)" onfocus="geoType('${pfx}','country',this.value)"
    onkeydown="geoKeys(event,'${pfx}','country')">
  <div id="${pfx}-country-results" class="geo-results" role="listbox" aria-label="Countries"></div>
  <label for="${pfx}-state">Your state / region</label>
  <input id="${pfx}-state" autocomplete="address-level1" autocapitalize="words" spellcheck="false" placeholder="Pick your country first"
    role="combobox" aria-expanded="false" aria-controls="${pfx}-state-results" aria-autocomplete="list"
    value="${esc(!u.customLocation?(u.state||u.region||''):'')}" disabled
    oninput="geoEdit('${pfx}','state',this.value)" onfocus="geoType('${pfx}','state',this.value)"
    onkeydown="geoKeys(event,'${pfx}','state')">
  <div id="${pfx}-state-results" class="geo-results" role="listbox" aria-label="States and regions"></div>
  <label for="${pfx}-city">Your city / town</label>
  <input id="${pfx}-city" autocomplete="address-level2" autocapitalize="words" spellcheck="false" placeholder="Then your city — e.g. Ibadan, Toronto"
    role="combobox" aria-expanded="false" aria-controls="${pfx}-city-results" aria-autocomplete="list"
    value="${esc(!u.customLocation&&u.city?u.city:'')}" disabled
    oninput="geoEdit('${pfx}','city',this.value)" onfocus="geoType('${pfx}','city',this.value)"
    onkeydown="geoKeys(event,'${pfx}','city')">
  <div id="${pfx}-city-results" class="geo-results" role="listbox" aria-label="Cities and towns"></div>
  <p class="muted" id="${pfx}-geo-note" role="status" aria-live="polite">Country first, then state, then city — so we can show your two clocks and the real distance between you.</p></div>`;
function initPicker(pfx,u={}){ LOC[pfx]={country:null,state:null,city:null,results:{},seq:{},
  initial:{country:!u.customLocation?(u.country||''):'',state:!u.customLocation?(u.state||u.region||''):'',
    city:!u.customLocation?(u.city||''):''}};
  if(u&&!u.customLocation&&u.countryCode){ LOC[pfx].country={code:u.countryCode,name:u.country};
    LOC[pfx].state=u.state?{name:u.state}:null;
    if(u.city) LOC[pfx].city={id:u.geoId||undefined,city:u.city,state:u.state,countryCode:u.countryCode};
    const st=$('#'+pfx+'-state'),ct=$('#'+pfx+'-city');
    if(st){ st.disabled=false; st.placeholder='Start typing — e.g. Oyo, Ontario'; }
    if(ct){ ct.disabled=false; ct.placeholder='Start typing your city / town'; } } }
const geoTimers={};
window.geoType=(pfx,kind,q)=>{ clearTimeout(geoTimers[pfx+kind]);
  geoTimers[pfx+kind]=setTimeout(()=>geoSearch(pfx,kind,q.trim()),kind==='city'?220:60); };
// Editing a field invalidates that selection and everything below it, so a
// stale picked city can never be saved under a newly typed country.
window.geoEdit=(pfx,kind,q)=>{ const L=LOC[pfx]||(LOC[pfx]={country:null,state:null,city:null,results:{},seq:{}});
  const clear=(id,disable)=>{ const el=$('#'+pfx+'-'+id); if(el){ el.value=''; if(disable)el.disabled=true;
      el.setAttribute('aria-expanded','false'); }
    const box=$('#'+pfx+'-'+id+'-results'); if(box)box.innerHTML='';
    L.seq=L.seq||{}; L.seq[id]=(L.seq[id]||0)+1; }; // in-flight results die too
  if(kind==='country'&&L.country&&q.trim().toLowerCase()!==L.country.name.toLowerCase()){
    L.country=null; L.state=null; L.city=null; clear('state',true); clear('city',true); }
  else if(kind==='state'&&q.trim()!=='Any state / region'&&(!L.state||q.trim().toLowerCase()!==L.state.name.toLowerCase())){
    if(L.state||L.city){ L.state=null; L.city=null; clear('city',false); } }
  else if(kind==='city'&&L.city&&q.trim().toLowerCase()!==L.city.city.toLowerCase()){ L.city=null; }
  geoType(pfx,kind,q); };
async function geoSearch(pfx,kind,q){ const L=LOC[pfx]||(LOC[pfx]={country:null,state:null,city:null,results:{},seq:{}});
  const box=$('#'+pfx+'-'+kind+'-results'); if(!box) return;
  L.seq=L.seq||{}; const seq=(L.seq[kind]=(L.seq[kind]||0)+1);
  const ctxCountry=L.country?L.country.code:null;
  const ctxState=L.state&&L.state.code?L.state.code:null;
  const stale=()=>seq!==L.seq[kind]||!document.body.contains(box)
    ||(kind!=='country'&&(L.country?L.country.code:null)!==ctxCountry)
    ||(kind==='city'&&(L.state&&L.state.code?L.state.code:null)!==ctxState);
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
      `<button type="button" class="geo-opt" role="option" aria-selected="false" tabindex="-1" onkeydown="geoKeys(event,'${pfx}','${kind}')" onclick="geoPick('${pfx}','${kind}',${i})">${label(it)}</button>`).join('')
      +(rawCount>=limit?`<p class="muted">Showing the first ${limit} — keep typing to narrow it down.</p>`:'')
      :`<p class="muted">Nothing listed matches — check the spelling, or type your location manually below.</p>`);
    const input=$('#'+pfx+'-'+kind);
    if(input) input.setAttribute('aria-expanded',String(items.length>0));
  }catch(e){ if(!stale()) box.innerHTML=`<p class="muted">${esc(e.message)}</p>`; } }
// Combobox keys: Down into the list, Up/Down/Home/End within it, Escape
// closes, Enter picks the first match instead of submitting the whole form.
// Options are tabindex=-1 so Tab never walks 40-80 results.
window.geoKeys=(e,pfx,kind)=>{ const box=$('#'+pfx+'-'+kind+'-results'); if(!box)return;
  const opts=[...box.querySelectorAll('.geo-opt')];
  const input=$('#'+pfx+'-'+kind);
  const close=()=>{ box.innerHTML=''; if(input){ input.setAttribute('aria-expanded','false');
    input.focus({preventScroll:true}); } };
  if(e.key==='Escape'&&opts.length){ e.preventDefault(); close(); return; }
  if(e.key==='Enter'&&document.activeElement===input&&opts.length){
    e.preventDefault(); opts[0].click(); return; }
  if(!opts.length) return;
  const idx=opts.indexOf(document.activeElement);
  if(e.key==='ArrowDown'){ e.preventDefault();
    (idx<0?opts[0]:opts[Math.min(opts.length-1,idx+1)]).focus({preventScroll:true}); }
  else if(e.key==='ArrowUp'){ e.preventDefault();
    if(idx<=0){ if(input)input.focus({preventScroll:true}); } else opts[idx-1].focus({preventScroll:true}); }
  else if(e.key==='Home'&&idx>=0){ e.preventDefault(); opts[0].focus({preventScroll:true}); }
  else if(e.key==='End'&&idx>=0){ e.preventDefault(); opts[opts.length-1].focus({preventScroll:true}); } };

window.geoPick=(pfx,kind,i)=>{ const L=LOC[pfx],it=L.results[kind][i]; if(!it)return;
  const focusNext=id=>{ const el=$('#'+pfx+'-'+id); if(el&&!el.disabled) el.focus({preventScroll:true}); };
  $('#'+pfx+'-'+kind+'-results').innerHTML='';
  $('#'+pfx+'-'+kind)?.setAttribute('aria-expanded','false');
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
  if(manual){ const city=$('#'+pfx+'-mcity').value.trim(),country=$('#'+pfx+'-mcountry').value.trim();
    if(!city||!country) return null; // incomplete manual place: caller explains
    return {manualLocation:true,city,region:$('#'+pfx+'-mregion').value.trim(),
      country,tz:$('#'+pfx+'-mtz').value,currency:$('#'+pfx+'-mcurr').value}; }
  const L=LOC[pfx];
  if(!L||!L.country||!L.city) return null;
  return {geoId:L.city.id||undefined,countryCode:L.country.code,state:L.city.state||L.state?.name||undefined,city:L.city.city}; };
window.toggleManual=pfx=>{ const el=$('#'+pfx+'-manual'); const show=el.style.display==='none';
  el.style.display=show?'':'none'; const sel=$('#'+pfx+'-cityrow'); if(sel) sel.style.display=show?'none':'';
  const btn=$('#'+pfx+'-manual-toggle');
  if(btn){ btn.setAttribute('aria-expanded',String(show));
    btn.textContent=show?'Use the country / state / city picker instead':'Type your location manually'; }
  const first=$(show?'#'+pfx+'-mcity':'#'+pfx+'-country');
  if(first&&document.activeElement===btn) first.focus({preventScroll:true}); };

async function boot(){ const main=$('#app'); if(main) main.tabIndex=-1;
  $('#app').innerHTML='<div class="card" role="status"><h1>Ayanfe</h1><p>Loading Ayanfe…</p></div>';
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
  const tabParam=new URLSearchParams(location.search).get('tab');
  if(ME&&ME.user&&tabParam&&TAB_LABELS[tabParam]) TAB=tabParam;
  // Every email footer links to /?email-preferences=1 (lib/email-templates.js).
  // Logged in: land on Us and scroll to the card. Logged out: keep the param
  // in the address bar so doAuth can honour it right after sign-in.
  if(ME&&ME.user&&wantsEmailPrefs()){ TAB='us'; window._focusEmailPrefs=true; }
  try{ history.replaceState({tab:TAB},'',location.pathname+location.search); }catch{}
  render();
  checkPremiumReturn().catch(()=>{});
  try{ window.AyanfeNative&&window.AyanfeNative.onReady&&window.AyanfeNative.onReady(); }catch{} }
const TAB_LABELS={today:'Today',goals:'Goals',dates:'Dates',letters:'Letters',ludo:'Games',care:'Care',us:'Us'};
function render(){ clearInterval(pollTimer); nextGen();
  const skip=document.querySelector('.skip');
  if(skip){ const loggedIn=!!(ME&&ME.user);
    skip.setAttribute('href',loggedIn?'#nav':'#app');
    skip.textContent=loggedIn?'Skip to menu':'Skip to sign in'; }
  document.title=(ME&&ME.user?TAB_LABELS[TAB]+' · ':'')+'Ayanfe — for the one you chose';
  if(!ME.user) return authView();
  const tabs=[['today','☀','Today'],['goals','◎','Goals'],['dates','♥','Dates'],['letters','💌','Letters'],['ludo','🎲','Games'],['care','🌙','Care'],['us','À','Us']];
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
  if(ME&&META&&document.querySelector('#app [data-load-error]')) render(); });
const needPartner=()=>{ if(ME.partner) return false;
  const invite=inviteParam();
  $('#app').innerHTML=`<div class="brand"><div class="seal" aria-hidden="true">À</div><h1>Ayanfe</h1>
  <p class="tag">For the one you chose.</p></div>
  <div class="card"><h2>Connect your one person</h2>
  <p>Create an invite code and send it to your love — or enter theirs.</p>
  <button type="button" onclick="makeInvite()">Create invite code</button><div id="inviteOut" role="status" aria-live="polite"></div>
  <form onsubmit="event.preventDefault();acceptInvite()">
  <label for="code">Their invite code</label>
  <input id="code" required maxlength="16" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="text" value="${esc(invite)}" placeholder="e.g. AB12CD34">
  ${invite?'<p class="muted">Your invite code is filled in — just connect when you are ready ♥</p>':''}
  <label for="startDate">Relationship start date (optional)</label><input id="startDate" type="date" max="${todayLocal()}" autocomplete="off">
  <button type="submit">Connect us ♥</button></form></div>`; focusHeading(); return true; };
window.makeInvite=async()=>{ try{ const d=await post('/api/couple/invite');
  const link=location.origin+'/?invite='+encodeURIComponent(d.code);
  window._inviteLink=link; window._inviteCode=d.code;
  $('#inviteOut').innerHTML=`<p class="big">Your code: <b>${esc(d.code)}</b></p>
  <p class="muted url">${esc(link)}</p>
  <p class="muted">Send it to your love. They register, then the code is filled in for them. One partner only — that's the point.${d.expiresAt?` This code works until ${esc(fmtDate(d.expiresAt))}.`:''}</p>
  <div class="row"><button type="button" class="small" onclick="copyText(window._inviteLink,'Invite link copied — send it to your love 💌')">Copy invite link</button>
  <button type="button" class="small" onclick="shareInvite()">Share invite</button></div>`; }
  catch(e){ toast(e.message); } };
window.shareInvite=async()=>{ const text='Join me on Ayanfe — for the one I chose. Invite code: '+(window._inviteCode||'');
  if(navigator.share){ try{ await navigator.share({title:'Ayanfe',text,url:window._inviteLink}); return; }catch(e){ if(e&&e.name==='AbortError')return; } }
  await copyText(window._inviteLink,'Invite link copied — send it to your love 💌'); };
window.acceptInvite=async()=>{ try{ let code=$('#code').value.trim();
  const pasted=code.match(/[?&]invite=([^&\s]+)/); // a pasted link works too
  if(pasted){ try{ code=decodeURIComponent(pasted[1]); }catch{ code=pasted[1]; } }
  await post('/api/couple/accept',{code,start_date:$('#startDate').value||null});
  ME=await api('/api/me'); stripInviteParam();
  toast('Connected. Welcome home, you two. ♥'); render(); }catch(e){ toast(e.message); } };

function authView(){ $('#nav').hidden=true;
  const params=new URLSearchParams(location.search);
  const invite=inviteParam();
  if(params.get('reset')){ $('#app').innerHTML=`<div class="brand"><div class="seal" aria-hidden="true">À</div><h1>Ayanfe</h1>
  <p class="tag">For the one you chose.</p></div>
  <div class="card"><h2>Choose a new password</h2>
  <form onsubmit="event.preventDefault();doReset()">
  <label for="newPassword">New password</label>
  <input id="newPassword" type="password" required minlength="8" maxlength="128" autocomplete="new-password" placeholder="8+ characters">
  <button type="button" class="small ghost-dark" aria-pressed="false" onclick="togglePassword('newPassword',this)">Show password</button>
  <button type="submit">Set my new password</button></form>
  <p class="muted">This signs out every device. Then log in with your new password.</p>
  <p class="muted"><a href="#" onclick="backToLogin(event)">Back to log in</a> — if this link has expired, request a fresh one there.</p></div>`;
    focusHeading(); return; }
  $('#app').innerHTML=`<div class="brand"><div class="seal" aria-hidden="true">À</div><h1>Ayanfe</h1>
  <p class="tag">Àyànfẹ́ — the one I specifically chose to love.</p></div>
  <div class="card"><h2 id="authTitle">Welcome home</h2>
  <form onsubmit="event.preventDefault();doAuth()">
  <div id="nameRow"><label for="name">Your name</label><input id="name" required maxlength="80" autocomplete="name" autocapitalize="words" placeholder="Tunde"></div>
  <label for="email">Email</label><input id="email" type="email" required maxlength="254" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" placeholder="you@example.com">
  <label for="password">Password</label><input id="password" type="password" required minlength="8" maxlength="128" autocomplete="new-password" placeholder="8+ characters">
  <button type="button" class="small ghost-dark" aria-pressed="false" onclick="togglePassword('password',this)">Show password</button>
  <div id="cityRow">${pickerHtml('reg')}
  <p class="muted">Not listed? <button type="button" class="linklike" id="reg-manual-toggle" aria-expanded="false" aria-controls="reg-manual" onclick="toggleManual('reg')">Type your location manually</button> — any city, country, time zone and currency.</p>
  ${manualLocHtml('reg')}</div>
  <div id="ageRow"><label class="choice" for="ageConfirmed"><input type="checkbox" id="ageConfirmed" required> I confirm I am 18 or older</label>
  <label class="choice pref" for="emailLifecycleOptIn"><input type="checkbox" id="emailLifecycleOptIn" aria-describedby="emailOptInDesc">
  <span><b>Email me a gentle “we miss you” if our home goes quiet</b>
  <span class="pref-desc" id="emailOptInDesc">Optional, and off unless you tick it. Account and payment email always sends;
  daily-question and weekly-review reminders can be changed any time in Us → Email preferences. No spam, nothing sold.</span></span></label>
  <p class="muted">By creating an account you agree to our <a href="${legalUrl('/terms')}" target="_blank" rel="noopener">Terms of Service</a>
  and <a href="${legalUrl('/privacy')}" target="_blank" rel="noopener">Privacy Policy</a>.
  Support: <a href="mailto:ayanfe.app@outlook.com">ayanfe.app@outlook.com</a>.</p></div>
  <button id="authBtn" type="submit">Create our home</button></form>
  <p class="muted"><a href="#" onclick="toggleAuth(event)" id="toggle">Already have an account? Log in</a>
  · <a href="#" onclick="forgotPassword(event)">Forgot password?</a></p>
  ${invite?`<p class="pill">Invite code ${esc(invite)} ready — connect after signing up</p>`:''}
  <p class="muted">18+ only. Private by design: exactly two people, no strangers, no ads.</p></div>`;
  window._mode='register'; initPicker('reg'); focusHeading(); }
window.togglePassword=(id,btn)=>{ const el=document.getElementById(id); if(!el)return;
  const show=el.type==='password'; el.type=show?'text':'password';
  btn.setAttribute('aria-pressed',String(show));
  btn.textContent=show?'Hide password':'Show password'; el.focus({preventScroll:true}); };
window.backToLogin=e=>{ e.preventDefault();
  try{ history.replaceState(null,'','/'); }catch{} render(); };
window.toggleAuth=e=>{ e.preventDefault(); window._mode=window._mode==='register'?'login':'register';
  const reg=window._mode==='register';
  $('#nameRow').style.display=reg?'':'none'; $('#cityRow').style.display=reg?'':'none';
  $('#ageRow').style.display=reg?'':'none';
  $('#name').required=reg; $('#ageConfirmed').required=reg;
  $('#password').autocomplete=reg?'new-password':'current-password';
  $('#authBtn').textContent=reg?'Create our home':'Log in';
  const title=$('#authTitle'); if(title) title.textContent=reg?'Welcome home':'Welcome back';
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
    if(!loc) throw new Error($('#reg-manual')?.style.display!=='none'
      ?'Type your city and country — or use the country / state / city picker.'
      :'Pick your country, then state, then city — or type your location manually.');
    if(!$('#ageConfirmed').checked) throw new Error('Ayanfe is 18+ — please confirm your age.');
    if(!$('#name').value.trim()) throw new Error('Tell us your name, my love.');
    await post('/api/register',{name:$('#name').value.trim(),email:$('#email').value.trim(),password:$('#password').value,ageConfirmed:true,
      emailLifecycleOptIn:$('#emailLifecycleOptIn')?.checked===true,...loc}); }
  else await post('/api/login',{email:$('#email').value.trim(),password:$('#password').value});
  ME=await api('/api/me');
  if(inviteParam()&&!ME.partner){ TAB='today'; } else stripInviteParam();
  // Arrived from an email's "Manage email preferences" link while logged out.
  if(wantsEmailPrefs()){ TAB='us'; window._focusEmailPrefs=true; }
  render(); }catch(e){ toast(e.message); } };

const header=()=>`<div class="row" style="align-items:baseline"><h1 style="flex:2">Àyanfe</h1>
<span class="pill">${ME.daysTogether!=null?ME.daysTogether+' days together ♥':'us ♥'}</span></div>
<p class="muted">${esc(ME.user.special_name||ME.user.name)} &amp; ${esc(ME.partner?.special_name||ME.partner?.name||'—')}
${ME.distanceKm!=null&&isFinite(Number(ME.distanceKm))?` · ${Number(ME.distanceKm).toLocaleString()} km apart. Still us.`:(ME.partner?' · two clocks, one home ♥':'')}
<br>${esc(ME.user.city||'')}${ME.user.state||ME.user.region?', '+esc(ME.user.state||ME.user.region):''}${ME.user.country?', '+esc(ME.user.country):''} (<span data-clock-tz="${esc(ME.user.tz||'')}">${clockIn(ME.user.tz)}</span>)
${ME.partner?` · ${esc(ME.partner.city||'')}${ME.partner.state||ME.partner.region?', '+esc(ME.partner.state||ME.partner.region):''}${ME.partner.country?', '+esc(ME.partner.country):''} (<span data-clock-tz="${esc(ME.partner.tz||'')}">${clockIn(ME.partner.tz)}</span>)`:''}</p>`;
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
    ${d.myAnswer?`<h3>You said</h3><p>${esc(d.myAnswer)}</p>
      <div id="editAnswerBox"><button type="button" class="small" onclick="editAnswer()">Edit my answer</button></div>`:
      `<form onsubmit="event.preventDefault();answerToday()">
       <label for="ans">Your answer</label><p class="muted" id="ansHint">Sealed until you both answer — then you reveal together.</p>
       <textarea id="ans" rows="4" required maxlength="2000" aria-describedby="ansHint" placeholder="Answer honestly — ${esc(partnerName())} sees it only after you both answer."></textarea>
       <button type="submit">Seal my answer</button></form>`}
    ${d.partnerAnswer?`<h3>${esc(partnerName())} said</h3><p class="big">“${esc(d.partnerAnswer)}”</p>`
      :`<p class="muted">${d.partnerAnswered?esc(partnerName())+' has answered — your turn to unlock both.':'Waiting for '+esc(partnerName())+' to answer too. Both answer, then reveal.'}</p>`}
    </div>
    <div class="card"><h2>Tonight?</h2><p>Ludo, Shed &amp; Spark or Word Arch — one game settles who makes tea.</p>
    <button type="button" class="small" onclick="window._gameKind='ludo';go('ludo')">Play Ludo 🎲</button>
    <button type="button" class="small" onclick="window._gameKind='cards';go('ludo')">Shed &amp; Spark 🃏</button>
    <button type="button" class="small" onclick="window._gameKind='words';go('ludo')">Word Arch 🔤</button>
    <button type="button" class="small" onclick="go('letters')">Send a letter 💌</button></div>`;
    window._myAnswer=d.myAnswer||'';
    focusHeading(true);
  }catch(e){ if(isGen(gen)) $('#app').innerHTML=errorHtml(e.message); } }
window.editAnswer=()=>{ const box=$('#editAnswerBox'); if(!box)return;
  box.innerHTML=`<form onsubmit="event.preventDefault();answerToday()">
    <label for="ans">Your answer</label>
    <textarea id="ans" rows="4" required maxlength="2000">${esc(window._myAnswer||'')}</textarea>
    <button type="submit">Save my answer</button></form>`;
  $('#ans')?.focus({preventScroll:true}); };
window.answerToday=async()=>{ const tab=TAB; try{
  if(!$('#ans').value.trim()) throw new Error('Write a little something first, my love.');
  await post('/api/today/answer',{answer:$('#ans').value}); renderIfTab(tab); }catch(e){ toast(e.message); } };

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
    <input id="prog-${g.id}" type="number" required min="0" max="100" step="1" inputmode="numeric" placeholder="0–100" value="${mine?Math.max(0,Math.min(100,Number(mine.progress)||0)):''}"></div>
    <div><label for="note-${g.id}">Note</label><input id="note-${g.id}" maxlength="500" placeholder="Note" value="${mine?esc(mine.note||''):''}"></div></div>
    <button type="submit" class="small" aria-label="Check in on ${esc(g.title)}">Check in</button>
    <button type="button" class="small" aria-label="Mark ${esc(g.title)} done" onclick="doneGoal(${g.id})">Mark done 🎉</button>
    <button type="button" class="small" aria-label="Put money toward ${esc(g.title)}" onclick="contribute('goal',${g.id})">Put money toward this goal ♥</button></form>`}</div>`; }).join('')||'<p>No goals yet. Start with a template below.</p>'}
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
window.addGoal=async()=>{ const tab=TAB; try{
  if(!$('#gtitle').value.trim()) throw new Error('Give your goal a title, my love.');
  await post('/api/goals',{category:$('#gcat').value,title:$('#gtitle').value.trim(),target:$('#gtarget').value.trim()});
  renderIfTab(tab); }catch(e){ toast(e.message); } };
window.checkin=async id=>{ const tab=TAB; try{ await post(`/api/goals/${id}/checkin`,{progress:+$(`#prog-${id}`).value,note:$(`#note-${id}`).value}); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.doneGoal=async id=>{ if(!confirm('Mark this goal done? You two did that 🎉'))return;
  const tab=TAB;
  try{ await post(`/api/goals/${id}/done`); toast('Goal done. Celebrate properly 🎉'); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.weeklyReview=async()=>{ const tab=TAB; try{
  if(![$('#wr-g').value,$('#wr-h').value,$('#wr-ho').value].some(v=>v.trim()))
    throw new Error('Write at least one line for your review, my love.');
  await post('/api/weekly-review',{grateful:$('#wr-g').value,hard:$('#wr-h').value,hopeful:$('#wr-ho').value});
  renderIfTab(tab); }catch(e){ toast(e.message); } };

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
    <br><button type="button" class="small" aria-label="Cover ${esc(pn.title)}" onclick="contribute('date',${pn.id})">Cover this date ♥</button>
    <button type="button" class="small" aria-label="Remove ${esc(pn.title)}" onclick="deleteDate(${pn.id})">Remove</button></p>`; }).join('')||'<p>Nothing planned. Fix that below.</p>'}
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
window.shakeJar=async()=>{ const btn=$('#jarBtn'); const hadFocus=document.activeElement===btn;
  if(btn)btn.disabled=true;
  const y=window.scrollY;
  try{ const d=await api('/api/dates'); const el=$('#jarIdea'); if(el)el.textContent=d.jar; }
  catch(e){ toast(e.message); }
  finally{ if(btn){ btn.disabled=false;
      if(hadFocus&&document.body.contains(btn)) btn.focus({preventScroll:true}); }
    window.scrollTo(0,y); } };
// Titles are never interpolated into inline handlers (stored-XSS via a title
// containing a quote); the prompt looks the title up from the last fetch.
window._titles={};
window.contribute=async(kind,id)=>{ const title=window._titles[kind+':'+id]||(kind==='goal'?'this goal':'this date');
  const amt=prompt(`How much (${ME.user.currency||'NGN'}) are you covering for “${title}”?\nThis records your pledge here — you send the money to ${partnerName()} directly. Ayanfe holds no money and charges nothing.`);
  if(!amt) return;
  const amount=Number(String(amt).replace(/[\s,]/g,''));
  if(!isFinite(amount)||amount<=0) return toast('Type an amount like 5000 — just the number, my love.');
  try{ const d=await post('/api/contributions',{kind,ref_id:id,amount,currency:ME.user.currency||'NGN'});
  toast(d.note); }catch(e){ toast(e.message); } };
window.deleteDate=async id=>{ if(!confirm('Remove this planned date?'))return;
  const tab=TAB;
  try{ await api(`/api/dates/${id}`,{method:'DELETE',body:{}}); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.addDate=async()=>{ const tab=TAB; try{
  if(!$('#dtitle').value.trim()) throw new Error('Give your date a title, my love.');
  await post('/api/dates',{title:$('#dtitle').value.trim(),place:$('#dplace').value.trim(),
  when_at:$('#dwhen').value?tzWallToUtc($('#dwhen').value,ME.user.tz):null,budget:$('#dbudget').value,
  currency:$('#dcurr').value,note:$('#dnote').value.trim()}); renderIfTab(tab); }catch(e){ toast(e.message); } };

async function lettersView(){ if(!ME.user)return; const gen=GEN;
  $('#app').innerHTML=loadingHtml('Loading our letters…');
  let d; try{ d=await api('/api/letters'); }catch(e){ if(isGen(gen))$('#app').innerHTML=errorHtml(e.message); return; }
  if(!isGen(gen))return;
  $('#app').innerHTML=header()+`<div class="card"><h2>Send a letter 💌</h2>
  <p class="muted">They open it in any browser — no account needed. Their answers come back here.</p>
  <form onsubmit="event.preventDefault();makeLetter()">
  <label for="ltpl">Template</label><select id="ltpl">${Object.entries(META.letterTemplates).map(([k,t])=>`<option value="${esc(k)}">${esc(t.title)}</option>`).join('')}</select>
  <label for="lbody">Your words (optional)</label><textarea id="lbody" rows="4" maxlength="5000" autocapitalize="sentences" placeholder="Write it like you mean it…"></textarea>
  <label for="lqs">Your own questions (optional, one per line — replaces template questions)</label>
  <textarea id="lqs" rows="3" maxlength="1800" autocapitalize="sentences" placeholder="Puzzle-lite: What colour was the sky the day we met?"></textarea>
  <button type="submit">Create letter &amp; link</button></form><div id="lout"></div></div>
  <div class="card"><h2>My letters &amp; answers</h2>
  ${d.letters.map(l=>`<div style="border-top:1px solid #e3cdb4;padding:12px 0"><b>${esc(l.title)}</b>
    <div class="muted">Share: <a class="url" href="${esc(String(l.link||'').startsWith('/l/')?l.link:'#')}" target="_blank" rel="noopener noreferrer">${location.origin}${esc(l.link)}</a>
    <button type="button" class="small" data-link="${esc(l.link)}" onclick="copyText(location.origin+this.dataset.link,'Link copied — send it to your love 💌')">Copy link</button></div>
    <div>${l.closed_at?`<span class="muted">Closed — no new answers.</span> <button type="button" class="small" aria-label="Reopen letter ${esc(l.title)}" onclick="reopenLetter(${l.id})">Reopen letter</button>`:`<button type="button" class="small" aria-label="Close letter ${esc(l.title)}" onclick="closeLetter(${l.id})">Close letter</button>`}
    <button type="button" class="small" aria-label="Delete letter ${esc(l.title)}" onclick="deleteLetter(${l.id})">Delete letter</button></div>
    ${l.answers.map(a=>`<p><b>${esc(a.from_name||'Your love')} replied:</b> <button type="button" class="small" aria-label="Report answer from ${esc(a.from_name||'your love')}" onclick="reportContent('letter_answer:${l.id}:${a.id}')">Report</button> <button type="button" class="small" aria-label="Delete answer from ${esc(a.from_name||'your love')}" onclick="deleteLetterAnswer(${l.id},${a.id})">Delete answer</button><br>
      ${a.answers.map(x=>`<span class="muted">${esc(x.q)}</span><br>“${esc(x.a)}”`).join('<br>')}</p>`).join('')||'<p class="muted">No answers yet.</p>'}
    </div>`).join('')||'<p>No letters yet.</p>'}</div>`; focusHeading(true); }
window.closeLetter=async id=>{ if(!confirm('Close this letter? No new answers can be added.'))return;
  const tab=TAB;
  try{ await post(`/api/letters/${id}/close`,{}); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.reopenLetter=async id=>{ const tab=TAB;
  try{ await post(`/api/letters/${id}/reopen`,{}); toast('Letter reopened 💌'); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.deleteLetterAnswer=async(letterId,answerId)=>{ if(!confirm('Delete this answer?'))return;
  const tab=TAB;
  try{ await api(`/api/letters/${letterId}/answers/${answerId}`,{method:'DELETE',body:{}}); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.deleteLetter=async id=>{ if(!confirm('Delete this letter and its answers? The link stops working.'))return;
  const tab=TAB;
  try{ await api(`/api/letters/${id}`,{method:'DELETE',body:{}}); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.reportContent=async ref=>{ const details=prompt('Report this content — what is wrong with it?');
  if(!details||!details.trim())return;
  try{ await post('/api/safety/report',{target:'content',target_ref:ref,reason:'other',details:details.trim()});
    toast('Report received. Thank you — we review within 24 hours.'); }catch(e){ toast(e.message); } };
window.makeLetter=async()=>{ try{ const questions=$('#lqs').value.split('\n').map(q=>q.trim()).filter(Boolean);
  if(questions.length>6) throw new Error('Six questions at most, my love — trim the list a little.');
  const d=await post('/api/letters',{template:$('#ltpl').value,body:$('#lbody').value,questions});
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
async function ludoView(){ const kind=window._gameKind||'ludo';
  if(kind==='cards'||kind==='words') return coupleGameView(kind);
  if(needPartner())return; const gen=GEN;
  $('#app').innerHTML=loadingHtml('Setting up our board…');
  let d,h; try{ [d,h]=await Promise.all([api('/api/ludo/current'),api('/api/ludo/history').catch(()=>null)]); }
  catch(e){ if(isGen(gen))$('#app').innerHTML=errorHtml(e.message); return; }
  if(!isGen(gen)||TAB!=='ludo')return;
  window._history=h; drawLudo(d.game);
  window._pollBusy=false; window._pollFails=0;
  pollTimer=setInterval(async()=>{ if(TAB!=='ludo'||!isGen(gen))return clearInterval(pollTimer);
    if(window._ludoBusy||window._pollBusy||document.hidden) return;
    window._pollBusy=true;
    try{ const nd=await api('/api/ludo/current');
      if(window._pollFails>=3) toast('Back in touch with the board ♥');
      window._pollFails=0;
      if(TAB!=='ludo'||!isGen(gen))return;
      if(JSON.stringify(nd.game)!==JSON.stringify(window._game)){
        const nh=await api('/api/ludo/history').catch(()=>window._history); window._history=nh;
        if(TAB==='ludo'&&isGen(gen)) drawLudo(nd.game); } }
    catch{ window._pollFails=(window._pollFails||0)+1;
      if(window._pollFails===3&&TAB==='ludo'&&isGen(gen))
        toast('The board cannot reach the server just now — it will catch up by itself.'); }
    finally{ window._pollBusy=false; } },3000); }
async function ludoAction(fn){ if(window._ludoBusy) return; window._ludoBusy=true;
  window._ludoHadFocus=!!(document.activeElement
    &&document.querySelector('#app')?.contains(document.activeElement));
  document.querySelectorAll('#app button').forEach(b=>{ if(!b.disabled){b.disabled=true;b.dataset.wasEnabled='1';} });
  try{ await fn(); } finally{ window._ludoBusy=false;
    document.querySelectorAll('#app button[data-was-enabled]').forEach(b=>{b.disabled=false;delete b.dataset.wasEnabled;}); } }
const stakePicker=(id,current)=>`<label for="${id}">Romantic stake (winner's prize)</label>
  <select id="${id}"><option value="">Just for love</option>
  ${[...new Set([current,...META.gameStakes].filter(Boolean))]
    .map(st=>`<option ${st===current?'selected':''}>${esc(st)}</option>`).join('')}</select>`;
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
    if(document.activeElement===document.body&&(focusKey||window._ludoHadFocus)){
      const el=[...document.querySelectorAll('#app button:not(:disabled),#app select,#app input')]
        .find(x=>focusKey&&keyOf(x)===focusKey)
        ||document.querySelector('.legal-moves button:not(:disabled)')
        ||document.querySelector('#ludoStatus');
      if(el){ if(el.id==='ludoStatus') el.tabIndex=-1; el.focus({preventScroll:true}); } }
    window._ludoHadFocus=false;
    if(Math.abs(window.scrollY-scrollY)>2) window.scrollTo(0,scrollY); };
  if(!g){ $('#app').innerHTML=header()+gamesNav()+`<div class="card"><h2>Ludo, but romantic 🎲💌</h2>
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
  $('#app').innerHTML=header()+gamesNav()+`
  ${s.winner!==null?`<div class="card gift-reveal hearts"><div class="seal-sm" aria-hidden="true">À</div>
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
  <p id="ludoStatus" role="status" aria-live="polite">${s.winner!==null?'Game finished — saved to your library below.'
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
  <div class="log" tabindex="0" role="region" aria-label="Game log">${s.log.slice(-8).map(line=>{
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
window.saveGameMemory=async()=>{ const note=prompt('One line to remember this night by (optional):');
  if(note===null) return; // Cancel means cancel — do not save anyway
  try{ await post('/api/ludo/save-memory',{note});
  window._history=await api('/api/ludo/history').catch(()=>window._history);
  toast('Saved to Memories 💌'); drawLudo(window._game); }catch(e){ toast(e.message); } };


// ---------- Shed & Spark + Word Arch ----------
const GAME_LABELS={ludo:'Ludo 🎲',cards:'Shed & Spark 🃏',words:'Word Arch 🔤'};
function gamesNav(){ const kind=window._gameKind||'ludo';
  return `<div class="card games-nav"><h2>Our games</h2><div class="row chips" role="group" aria-label="Choose a game">
  ${Object.entries(GAME_LABELS).map(([k,label])=>
    `<button type="button" class="small ${k===kind?'':'ghost-dark'}" aria-pressed="${k===kind}" onclick="switchGame('${k}')">${label}</button>`).join('')}
  </div></div>`; }
window.switchGame=kind=>{ window._gameKind=kind; window._placed=[]; window._selTile=null;
  window._exchangeSel=[]; render(); };
async function coupleGameView(kind){ if(needPartner())return; const gen=GEN;
  $('#app').innerHTML=loadingHtml('Setting up our game…');
  let d,h; try{ [d,h]=await Promise.all([api(`/api/games/${kind}/current`),
    api(`/api/games/${kind}/history`).catch(()=>null)]); }
  catch(e){ if(isGen(gen))$('#app').innerHTML=errorHtml(e.message); return; }
  if(!isGen(gen)||TAB!=='ludo')return;
  window._gHistory=h; drawCoupleGame(kind,d.game);
  window._pollBusy=false; window._pollFails=0;
  pollTimer=setInterval(async()=>{ if(TAB!=='ludo'||!isGen(gen))return clearInterval(pollTimer);
    if(window._ludoBusy||window._pollBusy||document.hidden) return;
    window._pollBusy=true;
    try{ const nd=await api(`/api/games/${kind}/current`);
      window._pollFails=0;
      if(TAB!=='ludo'||!isGen(gen))return;
      if(JSON.stringify(nd.game)!==JSON.stringify(window._cgame)){
        const nh=await api(`/api/games/${kind}/history`).catch(()=>window._gHistory);
        window._gHistory=nh;
        if(TAB==='ludo'&&isGen(gen)) drawCoupleGame(kind,nd.game); } }
    catch{ window._pollFails=(window._pollFails||0)+1; }
    finally{ window._pollBusy=false; } },3000); }
function gameHistoryHtml(kind){ const h=window._gHistory; if(!h||!h.played) return '';
  const scoreText=g=>kind==='words'&&g.score?`(${g.score.points.join('–')})`
    :kind==='cards'&&g.score?`(hand values ${g.score.handValues.join('–')})`:'';
  return `<div class="card"><h2>Our ${esc(GAME_LABELS[kind].replace(/ [^ ]+$/,''))} library 🏆</h2>
  <p><span class="pill">${h.played} game${h.played>1?'s':''} finished</span>
  <span class="pill">You ${h.wins[ME.user.id]||0} — ${h.wins[ME.partner.id]||0} ${esc(partnerName())}</span>
  ${h.winStreak&&h.winStreak.count>1?`<span class="pill">🔥 ${esc(h.winStreak.whoName)} on a ${h.winStreak.count}-win streak</span>`:''}</p>
  ${h.games.slice(0,8).map(g=>`<p class="muted">${g.finishedAt?new Date(g.finishedAt).toLocaleDateString():''} ·
    ${g.draw?'A perfect draw':`<b>${esc(g.winnerName)}</b> won`} ${scoreText(g)}
    ${g.stake?`· stake: ${esc(g.stake)}`:''}${g.rematchOf?' · rematch':''}</p>`).join('')}
  ${h.memories?.length?`<h3>Saved memories 💌</h3>${h.memories.slice(0,5).map(mo=>
    `<p class="muted"><b>${esc(mo.title)}</b><br>${esc(mo.body||'')}</p>`).join('')}`:''}</div>`; }
function linesHtml(kind,g){ const cat=window._lineCat||'flirty';
  return `<h3>Say it romantically 💌</h3>
  <div class="row chips">${Object.keys(META.romanticLines).map(c=>
    `<button type="button" class="small ${c===cat?'':'ghost-dark'}" aria-pressed="${c===cat}" data-cat="${esc(c)}" onclick="window._lineCat=this.dataset.cat;drawCoupleGame('${kind}',window._cgame)">${esc(c)}</button>`).join('')}</div>
  <div>${META.romanticLines[cat].map((line,i)=>
    `<button type="button" class="small line-chip" data-cat="${esc(cat)}" onclick="sendGameLine('${kind}',this.dataset.cat,${i})">“${esc(line)}”</button>`).join('')}</div>
  <form class="row" onsubmit="event.preventDefault();sendGameTaunt('${kind}')">
    <div><label for="gtaunt" class="sr-only">Write your own romantic line</label>
    <input id="gtaunt" maxlength="200" autocomplete="off" autocapitalize="sentences" placeholder="Or write your own line…"></div>
    <button type="submit" class="small" style="flex:0 0 auto">Send</button></form>
  ${(g.messages||[]).slice(-8).map(t=>`<p class="muted">💌 ${esc(t.by)}: “${esc(t.text)}”</p>`).join('')}`; }
function finishedHtml(kind,g,scoreLine){ const s=g.state;
  const iWon=g.winnerId===ME.user.id;
  return `<div class="card gift-reveal hearts"><div class="seal-sm" aria-hidden="true">À</div>
  <h2>${g.draw?'A perfect draw 🏆💌':iWon?'You win, my champion 🏆💌':esc(partnerName())+' wins 🏆💌'}</h2>
  <p class="big">${g.draw?'Perfectly matched, as always.'
    :iWon?'You won the game. You already had the heart — now you have both.'
    :'Defeated by my own love. There are worse fates, and none of them look this good.'}</p>
  ${g.stake?`<p><span class="pill">Stake: ${esc(g.stake)}</span></p>`:''}
  <p class="muted">${esc(scoreLine)}</p>
  ${g.rematch?(g.rematch.requestedBy===ME.user.id
    ?`<p class="muted">Rematch asked — waiting for ${esc(partnerName())} to accept. Loser goes first.</p>`
    :`<p class="big">${esc(partnerName())} wants a rematch 💌</p>
      ${g.rematch.stake?`<p class="muted">Stake: ${esc(g.rematch.stake)} · loser goes first</p>`:''}
      <div class="row"><button type="button" onclick="acceptGameRematch('${kind}')">Accept rematch ♥</button>
      <button type="button" class="small" onclick="declineGameRematch('${kind}')">Not tonight</button></div>`)
  :`<div>${stakePicker(kind+'RematchStake',g.stake)}</div>
    <button type="button" onclick="askGameRematch('${kind}')">Rematch — loser goes first</button>
    <div>${stakePicker(kind+'FreshStake','')}</div>
    <button type="button" class="small" onclick="newCoupleGame('${kind}','${kind}FreshStake')">Start a fresh game instead</button>`}
  <button type="button" class="small" onclick="saveCoupleGameMemory('${kind}')">Save this night to Memories 💌</button></div>`; }
const SUIT_ICON={arch:'⌒',star:'★',moon:'☾',heart:'♥',spark:'✦'};
function cardHtml(c,opts={}){ return `<button type="button" class="play-card suit-${esc(c.suit)} ${opts.legal?'legal':''} ${opts.selected?'selected':''}"
  ${opts.onclick?`onclick="${opts.onclick}"`:'disabled'}
  aria-label="${esc(c.suit==='spark'?'Spark, wild card':c.n+' of '+c.suit+'s')}${opts.legal?', playable':''}">
  <span class="card-n">${c.suit==='spark'?'✦':c.n}</span><span class="card-suit">${SUIT_ICON[c.suit]||''} ${esc(c.suit)}</span></button>`; }
function drawCards(g){ const s=g.state, myTurn=s.turn===g.myPlayer&&s.winner===null;
  const oppCount=s.handCounts[1-g.myPlayer];
  return `${s.winner!==null?finishedHtml('cards',g,
    `Final hand values: ${g.score.handValues.join(' – ')} (lower is better).`):''}
  <div class="card"><h2>Shed &amp; Spark 🃏</h2>
  ${g.stake?`<p><span class="pill">Playing for: ${esc(g.stake)}</span></p>`:''}
  <p role="status" aria-live="polite">${s.winner!==null?'Game finished — saved to your library below.'
    :myTurn?(s.pendingDraw?`Pick ${s.pendingDraw} is on you — answer with a 2 or 5, or draw.`
      :'Your turn — match the suit or number, my love.')
    :esc(partnerName())+"'s turn… (this page updates itself)"}</p>
  <div class="cards-table">
    <div><p class="muted">${esc(partnerName())}: ${oppCount} card${oppCount===1?'':'s'}</p>
    <div class="card-backs" aria-hidden="true">${'🂠'.repeat(Math.min(oppCount,10))}</div></div>
    <div class="cards-centre"><div><p class="muted">Top card · ${esc(s.activeSuit)}s active</p>
      ${cardHtml(s.top)}</div>
      <div><p class="muted">Deck: ${s.deckCount}</p>
      <button type="button" class="play-card back" ${myTurn?'':'disabled'} onclick="gameAction('cards',{type:'draw'})"
        aria-label="Draw ${s.pendingDraw?s.pendingDraw+' cards':'a card'}">🂠<span class="card-suit">draw${s.pendingDraw?' '+s.pendingDraw:''}</span></button></div>
    </div>
    <div><p class="muted">Your hand (${s.myHand.length})</p>
    <div class="hand">${s.myHand.map(c=>cardHtml(c,{
      legal:myTurn&&s.legalCards.includes(c.id),
      onclick:myTurn&&s.legalCards.includes(c.id)?`playCard('${c.id}')`:null})).join('')}</div></div>
  </div>
  <p class="muted">1 plays again · 2 pick two · 5 pick three · 8 skip · 14 Market · ✦ Spark is wild, name the suit. First to shed every card wins.</p>
  ${s.winner===null?`<div class="row"><button type="button" class="small" onclick="newCoupleGame('cards',null,true)">New game</button>
  <button type="button" class="small" onclick="concedeGame('cards')">Concede</button></div>`:''}
  ${linesHtml('cards',g)}
  <div class="log" tabindex="0" role="region" aria-label="Game log">${s.log.slice(-8).map(line=>
    esc(String(line).replace(/^Player (\d)\b/,(m,n)=>+n-1===g.myPlayer?'You':partnerName()))).join('<br>')}</div></div>`; }
function drawWords(g){ const s=g.state, myTurn=s.turn===g.myPlayer&&s.winner===null;
  const placed=window._placed||[];
  const placedAt={}; placed.forEach((p,i)=>placedAt[p.r+','+p.c]={...p,i});
  let board='';
  for(let r=0;r<11;r++)for(let c=0;c<11;c++){
    const cell=s.board[r][c], fresh=placedAt[r+','+c];
    const prem=s.premium[r+','+c];
    board+=`<button type="button" class="wcell ${prem?'prem-'+prem:''} ${cell?'filled':''} ${fresh?'fresh':''} ${r===5&&c===5?'centre':''}"
      ${myTurn&&!cell?'':'disabled'} onclick="tapWordCell(${r},${c})"
      aria-label="${cell?esc(cell.l.toUpperCase())+' tile':fresh?'Placed '+esc(fresh.letter.toUpperCase())+', tap to remove':'Empty square '+(r+1)+','+(c+1)+(prem?', '+prem:'')}">
      ${cell?`<span class="wtile ${cell.blank?'blank':''}">${esc(cell.l.toUpperCase())}<sub>${cell.blank?0:s.values[cell.l]}</sub></span>`
        :fresh?`<span class="wtile fresh-tile">${esc(fresh.letter.toUpperCase())}<sub>${fresh.blank?0:s.values[fresh.letter]}</sub></span>`
        :`<span class="prem-label">${r===5&&c===5?'⌒':prem||''}</span>`}</button>`; }
  const rackUsed=new Set(placed.map(p=>p.rackIndex));
  return `${s.winner!==null?finishedHtml('words',g,
    `Final score: ${s.scores.join(' – ')}.`):''}
  <div class="card"><h2>Word Arch 🔤</h2>
  ${g.stake?`<p><span class="pill">Playing for: ${esc(g.stake)}</span></p>`:''}
  <p><span class="pill">You ${s.scores[g.myPlayer]}</span>
  <span class="pill">${esc(partnerName())} ${s.scores[1-g.myPlayer]}</span>
  <span class="pill">Bag: ${s.bagCount}</span></p>
  <p role="status" aria-live="polite">${s.winner!==null?'Game finished — saved to your library below.'
    :myTurn?'Your turn — tap a tile, then a square. First word covers the centre ⌒.'
    :esc(partnerName())+"'s turn… (this page updates itself)"}
  ${s.lastMove&&s.lastMove.words?.length?`<span class="muted">Last: ${esc(s.lastMove.words.join(' + ').toUpperCase())} for ${s.lastMove.score}.</span>`:''}</p>
  <div class="wboard" role="group" aria-label="Word Arch board">${board}</div>
  <div><p class="muted">Your rack — tap a tile, then the board. Tap placed tiles to take them back.</p>
  <div class="rack">${s.myRack.map((t,i)=>`<button type="button" class="wtile rack-tile ${window._selTile===i?'selected':''} ${rackUsed.has(i)?'used':''}"
    ${myTurn&&!rackUsed.has(i)?'':'disabled'} onclick="selectTile(${i})"
    aria-label="Tile ${t==='?'?'blank':t.toUpperCase()}">${t==='?'?'✦':esc(t.toUpperCase())}<sub>${t==='?'?0:s.values[t]}</sub></button>`).join('')}</div></div>
  ${myTurn?`<div class="row">
    <button type="button" ${placed.length?'':'disabled'} onclick="submitWord()">Play word</button>
    <button type="button" class="small" ${placed.length?'':'disabled'} onclick="window._placed=[];drawCoupleGame('words',window._cgame)">Clear</button>
    <button type="button" class="small" onclick="gameAction('words',{type:'pass'})">Pass</button></div>
  <div class="row"><div><label for="exchangeLetters">Exchange tiles (letters, ? for blank)</label>
    <input id="exchangeLetters" maxlength="7" autocomplete="off" autocapitalize="characters" placeholder="e.g. QZ?"></div>
    <button type="button" class="small" style="flex:0 0 auto" onclick="exchangeTiles()">Exchange</button></div>`:''}
  <p class="muted">Every word formed must be a real dictionary word. DW/TW multiply the word, DL/TL the letter. All 7 tiles in one play: +35.</p>
  ${s.winner===null?`<div class="row"><button type="button" class="small" onclick="newCoupleGame('words',null,true)">New game</button>
  <button type="button" class="small" onclick="concedeGame('words')">Concede</button></div>`:''}
  ${linesHtml('words',g)}
  <div class="log" tabindex="0" role="region" aria-label="Game log">${s.log.slice(-8).map(line=>
    esc(String(line).replace(/^Player (\d)\b/,(m,n)=>+n-1===g.myPlayer?'You':partnerName()))).join('<br>')}</div></div>`; }
function drawCoupleGame(kind,g){ window._cgame=g;
  const taunt=$('#gtaunt'), tauntVal=taunt?taunt.value:'';
  if(!g){ $('#app').innerHTML=header()+gamesNav()+`<div class="card">
    <h2>${kind==='cards'?'Shed &amp; Spark 🃏':'Word Arch 🔤'}</h2>
    <p>${kind==='cards'
      ?'Our own shedding card game: match suit or number, drop pick-twos and Markets on your love, shed every card first.'
      :'Our own tile-word game on an 11×11 arch board: real dictionary words, premium squares, seven tiles each.'}</p>
    ${stakePicker(kind+'Stake')}
    <button type="button" onclick="newCoupleGame('${kind}','${kind}Stake')">Start a game vs ${esc(partnerName())}</button></div>`
    +gameHistoryHtml(kind); focusHeading(); return; }
  $('#app').innerHTML=header()+gamesNav()+
    (kind==='cards'?drawCards(g):drawWords(g))+gameHistoryHtml(kind);
  const t=$('#gtaunt'); if(t&&tauntVal) t.value=tauntVal;
  focusHeading(); }
window.newCoupleGame=(kind,stakeId,fresh)=>{ if(fresh&&!confirm('Start a fresh game? This ends the current game for both of you.'))return;
  return ludoAction(async()=>{ try{
    const d=await post(`/api/games/${kind}`,{stake:stakeId?($('#'+stakeId)?.value||''):'',fresh:!!fresh});
    window._placed=[]; window._selTile=null;
    window._gHistory=await api(`/api/games/${kind}/history`).catch(()=>window._gHistory);
    drawCoupleGame(kind,d.game); }catch(e){ toast(e.message); } }); };
window.gameAction=(kind,body)=>ludoAction(async()=>{ try{
  const d=await post(`/api/games/${kind}/action`,body);
  window._placed=[]; window._selTile=null;
  if(d.game.state.winner!==null)
    window._gHistory=await api(`/api/games/${kind}/history`).catch(()=>window._gHistory);
  drawCoupleGame(kind,d.game); }catch(e){ toast(e.message); } });
window.playCard=cardId=>{ const card=(window._cgame?.state.myHand||[]).find(c=>c.id===cardId);
  let suit;
  if(card&&card.suit==='spark'){
    suit=(prompt('Spark! Name the suit: arch, star, moon or heart','heart')||'').trim().toLowerCase();
    if(!['arch','star','moon','heart'].includes(suit)){ toast('Name a suit: arch, star, moon or heart.'); return; } }
  return gameAction('cards',{type:'play',cardId,suit}); };
window.concedeGame=kind=>{ if(!confirm('Concede this game to your love?'))return;
  return gameAction(kind,{type:'concede'}); };
window.selectTile=i=>{ window._selTile=window._selTile===i?null:i;
  drawCoupleGame('words',window._cgame); };
window.tapWordCell=(r,c)=>{ const g=window._cgame; if(!g)return;
  window._placed=window._placed||[];
  const existing=window._placed.findIndex(p=>p.r===r&&p.c===c);
  if(existing>=0){ window._placed.splice(existing,1); drawCoupleGame('words',g); return; }
  const i=window._selTile;
  if(i===null||i===undefined){ toast('Tap one of your tiles first, my love.'); return; }
  const tile=g.state.myRack[i]; let letter=tile, blank=false;
  if(tile==='?'){ letter=(prompt('Blank tile — which letter does it become?','A')||'').trim().toLowerCase();
    if(!/^[a-z]$/.test(letter)){ toast('One letter, a-z.'); return; } blank=true; }
  window._placed.push({r,c,letter,blank,rackIndex:i});
  window._selTile=null; drawCoupleGame('words',g); };
window.submitWord=()=>gameAction('words',{type:'play',
  placements:(window._placed||[]).map(({r,c,letter,blank})=>({r,c,letter,blank}))});
window.exchangeTiles=()=>{ const raw=($('#exchangeLetters')?.value||'').toLowerCase().replace(/[^a-z?]/g,'');
  if(!raw){ toast('Type the letters to exchange.'); return; }
  return gameAction('words',{type:'exchange',letters:[...raw]}); };
window.sendGameLine=(kind,category,index)=>ludoAction(async()=>{ try{
  const d=await post(`/api/games/${kind}/line`,{category,index});
  drawCoupleGame(kind,d.game); }catch(e){ toast(e.message); } });
window.sendGameTaunt=kind=>ludoAction(async()=>{ const text=$('#gtaunt')?.value||'';
  if(!text.trim())return;
  try{ const d=await post(`/api/games/${kind}/line`,{text});
    drawCoupleGame(kind,d.game); }catch(e){ toast(e.message); } });
window.askGameRematch=kind=>ludoAction(async()=>{ try{
  const d=await post(`/api/games/${kind}/rematch`,
    {stake:$('#'+kind+'RematchStake')?.value||'',loserFirst:true});
  toast(d.note); drawCoupleGame(kind,d.game); }catch(e){ toast(e.message); } });
window.acceptGameRematch=kind=>ludoAction(async()=>{ try{
  const d=await post(`/api/games/${kind}/rematch/accept`);
  window._placed=[]; toast('Rematch on. Loser goes first — show them mercy, or don\'t. 💌');
  drawCoupleGame(kind,d.game); }catch(e){ toast(e.message); } });
window.declineGameRematch=kind=>ludoAction(async()=>{ try{
  const d=await post(`/api/games/${kind}/rematch/decline`);
  toast(d.note); drawCoupleGame(kind,d.game); }catch(e){ toast(e.message); } });
window.saveCoupleGameMemory=kind=>{ const note=prompt('One line to remember this night by (optional):');
  if(note===null) return;
  return ludoAction(async()=>{ try{ await post(`/api/games/${kind}/save-memory`,{note});
    window._gHistory=await api(`/api/games/${kind}/history`).catch(()=>window._gHistory);
    toast('Saved to Memories 💌'); drawCoupleGame(kind,window._cgame);
  }catch(e){ toast(e.message); } }); };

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
  <label for="careDate">Period started</label><input id="careDate" type="date" required max="${todayLocal()}">
  <button type="submit">Log start</button></form>
  <p>${mine.logs.map(l=>`• ${esc(fmtDate(l.start_date))} <button type="button" class="small" aria-label="Delete log for ${esc(fmtDate(l.start_date))}" onclick="deleteCareLog(${l.id})">delete</button>`).join('<br>')||'No logs yet.'}</p>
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
  <div class="row"><div><label for="cycleLen">Cycle length (days)</label><input id="cycleLen" type="number" required min="15" max="60" step="1" inputmode="numeric" value="${Number(mine.settings.cycle_len)||28}"></div>
  <div><label for="periodLen">Period length</label><input id="periodLen" type="number" required min="1" max="14" step="1" inputmode="numeric" value="${Number(mine.settings.period_len)||5}"></div></div>
  <button type="submit">Save sharing</button></form>
  <p class="muted">Opting out hides everything from your partner straight away when you save. Your own logs stay here for you — delete any log above whenever you like.</p>
  <button type="button" class="small" onclick="deleteAllCare()">Withdraw consent &amp; erase all Care data</button></div>${partnerHtml}`;
  focusHeading(true); }
window.logCare=async()=>{ const tab=TAB; try{
  const consentBox=$('#careConsent');
  if(consentBox&&!consentBox.checked){
    consentBox.focus({preventScroll:true});
    throw new Error('Tick the consent box first — your health data, your explicit say-so.'); }
  await post('/api/care/log',{start_date:$('#careDate').value,consent:consentBox?.checked===true});
  renderIfTab(tab); }catch(e){ toast(e.message); } };
window.deleteAllCare=async()=>{ const c=prompt('Withdraw Care consent and erase ALL Care logs/settings? Type DELETE'); if(c!=='DELETE')return;
  const tab=TAB;
  try{ await api('/api/care/all',{method:'DELETE',body:{confirm:'DELETE'}}); toast('Care data erased. Consent withdrawn.'); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.deleteCareLog=async id=>{ if(!confirm('Delete this log?'))return;
  const tab=TAB;
  try{ await api(`/api/care/log/${id}`,{method:'DELETE',body:{}}); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.saveCare=async()=>{ const tab=TAB; try{ await api('/api/care/settings',{method:'PATCH',body:{sharing:$('#hideCycle')?.checked?'private':$('#sharing').value,cycle_len:+$('#cycleLen').value,period_len:+$('#periodLen').value}});
  toast('Saved. Your body, your rules. 🌙'); renderIfTab(tab); }catch(e){ toast(e.message); } };

// ---------- Us / Premium / privacy ----------
async function usView(){ const u=ME.user; const gen=GEN;
  $('#app').innerHTML=loadingHtml('Loading us…');
  const [prem,safety,myReports]=await Promise.all([
    ME.partner?api('/api/premium').catch(()=>({gifts:[]})):Promise.resolve({gifts:[]}),
    api('/api/safety/blocks').catch(()=>({blocks:[]})),
    api('/api/safety/reports').catch(()=>({reports:[]}))]);
  if(!isGen(gen))return;
  const reveal=prem.gifts.find(g=>g.forMe&&g.status==='active'&&g.reveal==='surprise'&&!g.seen);
  const giftRows=prem.gifts.map(g=>`<p class="muted">${g.mine?(g.kind==='gift'?`You gifted ${esc(g.recipientName||partnerName())}`:'You paid for us')
      :`${esc(g.payerName||partnerName())} ${g.kind==='gift'?'gifted you Premium':'paid for you both'}`}
    · ${esc(g.plan)} · ${esc(g.currency)} ${(Number(g.amount)||0).toLocaleString()} · <b>${esc(String(g.status||'').replace('_',' '))}</b>
    ${g.expiresAt?`· until ${new Date(g.expiresAt).toLocaleDateString()}`:''} · renewal: ${esc(g.renewal==='partner_pending'?'asking partner (only if they accept)':g.renewal)}
    ${g.kind==='gift'?` <span class="pill">${g.reveal==='surprise'?(g.seen?'💌 Surprise reveal opened':'💌 Surprise reveal — not opened yet'):'Quiet unlock'}</span>`:''}
    ${g.mine&&g.status==='pending_payment'?`<button type="button" class="small" onclick="verifyGift(${g.id})">I have paid — check ♥</button>`:''}
    ${g.mine&&['pending_payment','active'].includes(g.status)?`<button type="button" class="small" aria-label="${g.status==='pending_payment'?'Cancel':'Stop renewal for'} Premium ${esc(g.plan)}" onclick="cancelGift(${g.id})">${g.status==='pending_payment'?'Cancel':'Stop renewal'}</button>`:''}
    ${g.forMe&&g.renewal!=='partner'&&g.status==='active'?`<button type="button" class="small" aria-label="Take over renewing Premium ${esc(g.plan)}" onclick="takeOverRenewal(${g.id})">I'll renew it next time ♥</button>`:''}</p>`).join('');
  const profileHtml=`
  ${reveal?`<div class="card gift-reveal"><span class="pill">💌 Surprise reveal</span><div class="seal-sm" aria-hidden="true">À</div><h2>For you, ${esc(u.special_name||u.name)} 💌</h2>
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
  <label for="pstart">Relationship start date</label><input id="pstart" type="date" max="${todayLocal()}" value="${esc(ME.couple?.start_date||'')}">
  <button type="submit">Save</button></form></div>`;
  window._premPlans=prem.plans||META.plans||[];
  const planOf=id=>(window._premPlans).find(pl=>pl.id===id)
    ||{amount:id==='yearly'?10000:1000,currency:'NGN',per:id==='yearly'?'year':'month'};
  const planPrice=id=>{ const pl=planOf(id);
    const sym=pl.currency==='NGN'?'₦':esc(pl.currency)+' ';
    return sym+(Number(pl.amount)||0).toLocaleString(); };
  const fnd=prem.founding||u.founding||null;
  const fOffer=prem.foundingOffer||META.founding||null;
  const foundingHtml=fnd?`<p><span class="pill">✦ Founding Couple #${Number(fnd.rank)} of ${Number(fnd.cap)}</span></p>
  <p class="muted">${fnd.priceLock.active
    ?`Your yearly price is locked at <b>₦${Number(fnd.priceLock.amount).toLocaleString()}/year</b> while your Premium stays active. If it lapses, the lock ends.`
    :fnd.priceLock.lost?'Your founding badge is yours to keep. The price-lock ended when Premium lapsed, so yearly renewals use the current price.'
    :'Your founding badge is yours to keep, and your yearly price-lock applies while Premium stays active.'}</p>
  <form onsubmit="event.preventDefault();saveRollCall()">
  <label class="choice"><input type="checkbox" id="rollCallOptIn" ${fnd.rollCall.optIn?'checked':''} onchange="document.getElementById('rollCallNameWrap').hidden=!this.checked"> Show us on the founding roll-call</label>
  <div id="rollCallNameWrap" ${fnd.rollCall.optIn?'':'hidden'}>
  <label for="rollCallName">Name to show (your two first names is perfect)</label>
  <input id="rollCallName" maxlength="80" autocomplete="off" value="${esc(fnd.rollCall.name||'')}" placeholder="e.g. Tunde &amp; Amara"></div>
  <p class="muted">Opt-in only. Either of you can remove your names any time; your badge and price-lock do not change.</p>
  <button type="submit" class="small">Save roll-call choice</button></form>`
  :(fOffer&&fOffer.remaining>0?`<p class="muted"><b>Founding Couples:</b> the first ${Number(fOffer.cap)} paying couples keep the ₦${Number(fOffer.lockAmount).toLocaleString()}/year price locked while Premium stays active, with a founding badge. ${Number(fOffer.remaining)} of ${Number(fOffer.cap)} places remain.</p>`
  :fOffer?`<p class="muted">All ${Number(fOffer.cap)} Founding Couple places have been claimed.</p>`:'');
  const premiumHtml=ME.partner?`<div class="card"><h2>Ayanfe Premium <span class="gold">✦</span></h2>
  ${foundingHtml}
  <p><b>${planPrice('monthly')}/month</b> or <b>${planPrice('yearly')}/year</b> — one pays, both unlock. Pay for you both, or gift it to ${esc(partnerName())}.</p>
  <p class="muted">Premium today unlocks <b>unlimited active goals</b> (free keeps 3) — and the option to gift that to your love.
  Everything else you see here — Ludo, the daily question, letters, dates and care — stays free for both of you.
  Safety, privacy, export and unlink are never paywalled.</p>
  <p>${u.premium?`<span class="pill">Premium active ✦${u.premiumUntil?' until '+new Date(u.premiumUntil).toLocaleDateString():''}</span>`:'<span class="pill">Free plan</span>'}</p>
  <fieldset class="plain"><legend>Who is this for?</legend>
  <div class="row"><label class="choice"><input type="radio" name="paymode" value="us" checked onchange="syncGiftFields()"> Pay for us</label>
  <label class="choice"><input type="radio" name="paymode" value="gift" onchange="syncGiftFields()"> Gift Premium to ${esc(partnerName())} 💌</label></div></fieldset>
  <div id="giftFields" hidden>
  <label for="giftMsg">Gift message (optional)</label><textarea id="giftMsg" rows="2" maxlength="500" autocapitalize="sentences" oninput="clearCheckoutConfirm()" placeholder="For the one I chose — this year is ours."></textarea>
  <div class="row"><div><label for="giftReveal">Reveal</label><select id="giftReveal" onchange="clearCheckoutConfirm()">
    <option value="surprise">Surprise letter reveal 💌</option><option value="quiet">Quiet — just unlock us</option></select></div>
  <div><label for="giftRenewal">When it ends</label><select id="giftRenewal" onchange="clearCheckoutConfirm()">
    <option value="payer">I renew it</option><option value="none">One period only, no renewal</option>
    <option value="partner">Ask ${esc(partnerName())} to take over (only if they accept)</option></select></div></div></div>
  <div class="row"><button type="button" class="checkout-btn" data-plan="monthly" onclick="checkout('monthly')">${planPrice('monthly')} / month</button>
  <button type="button" class="checkout-btn" data-plan="yearly" onclick="checkout('yearly')">${planPrice('yearly')} / year</button></div>
  <div id="checkoutConfirm" aria-live="polite"></div>
  <p class="muted">A gift is one payment for the period you choose. ${esc(partnerName())} is never charged, and renewal only moves to them if they personally accept it. Cancel stops renewal; time already paid for runs to its expiry. Refunds follow the payment provider/store policy.</p>
  ${giftRows?`<h3>Payments &amp; gifts</h3>${giftRows}`:''}
  ${legalLinksHtml}</div>`:'';
  const blockedRows=(safety.blocks||[]).map(b=>`<p class="muted">Blocked: <b>${esc(b.name||'Former partner')}</b>
    <button type="button" class="small" aria-label="Unblock ${esc(b.name||'former partner')}" onclick="unblockPartner(${Number(b.userId)})">Unblock</button></p>`).join('');
  const reportRows=(myReports.reports||[]).map(r=>`<p class="muted">Report sent ${esc(fmtDate(r.created_at))}
    · ${esc(String(r.reason||'').replace(/_/g,' '))} · <b>${esc(String(r.status||'open').replace(/_/g,' '))}</b></p>`).join('');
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
  ${reportRows?`<h3>Reports you have sent</h3>${reportRows}`:''}
  ${blockedRows}
  ${legalLinksHtml}</div>`;
  const notificationsHtml=`<div class="card"><h2>Notifications 🔔</h2>
  <p class="muted">Discreet by design: a notification only ever says “You have something from your love 💌” —
  never the private words themselves, and never on show for anyone holding your phone.</p>
  <div id="notifBox"><p class="muted" role="status" aria-live="polite">Checking this device…</p></div></div>`;
  const emailPrefsHtml=`<div class="card" id="emailPrefsCard"><h2 id="emailPrefsTitle" tabindex="-1">Email preferences 💌</h2>
  <p class="muted">For ${esc(u.email||'your email')}. Changes save straight away, one tap at a time.</p>
  <div id="emailPrefsBox"><p class="muted" role="status">Loading your email choices…</p></div></div>`;
  const privacyHtml=`<div class="card"><h2>Privacy</h2>
  <p class="muted">City-level location only, no GPS tracking, care data private by default, nothing sold, no ads in your home. Place names from GeoNames (CC BY 4.0).</p>
  <form onsubmit="event.preventDefault();changePassword()">
  <label for="curPass">Current password</label><input id="curPass" type="password" autocomplete="current-password" required>
  <label for="newPass">New password</label><input id="newPass" type="password" autocomplete="new-password" minlength="8" required>
  <button type="submit" class="small">Change password</button></form>
  <button type="button" class="small" onclick="exportData()">Export my data</button>
  ${ME.partner?`<button type="button" class="small" onclick="unlink()">Unlink partner</button>`:''}
  <button type="button" class="small" onclick="deleteAccount()">Delete my account</button>
  <button type="button" class="small" onclick="logout()">Log out</button>
  ${legalLinksHtml}</div>`;
  if(ME.partner){ $('#app').innerHTML=header()+profileHtml+premiumHtml+notificationsHtml+emailPrefsHtml+safetyHtml+privacyHtml; }
  else { needPartner(); $('#app').innerHTML+='<div class="dark">'+profileHtml+notificationsHtml+emailPrefsHtml+safetyHtml+privacyHtml+'</div>'; }
  initPicker('prof',u); if(u.customLocation) toggleManual('prof');
  syncGiftFields(); updateNotifBtn();
  const prefsReady=loadEmailPrefs();
  if(window._focusEmailPrefs){ window._focusEmailPrefs=false; stripEmailPrefsParam();
    // Arrived from an email footer: take them to the card, not the top.
    prefsReady.finally(()=>{ const card=$('#emailPrefsCard');
      if(!card||TAB!=='us') return;
      const reduce=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
      card.scrollIntoView({behavior:reduce?'auto':'smooth',block:'start'});
      $('#emailPrefsTitle')?.focus({preventScroll:true}); });
  } else focusHeading(true); }
window.changePassword=async()=>{ try{
  const d=await post('/api/password/change',{currentPassword:$('#curPass').value,newPassword:$('#newPass').value});
  toast(d.note||'Password changed ❤️'); $('#curPass').value=''; $('#newPass').value='';
  }catch(e){ toast(e.message); } };
window.clearCheckoutConfirm=()=>{ const box=$('#checkoutConfirm');
  if(box&&box.innerHTML){ box.innerHTML=''; window._pendingCheckout=null; } };
window.syncGiftFields=()=>{ const mode=document.querySelector('input[name=paymode]:checked')?.value||'us';
  const el=$('#giftFields'); if(el) el.hidden=mode!=='gift';
  const box=$('#checkoutConfirm'); if(box) box.innerHTML=''; window._pendingCheckout=null; };
// ---------- Email preferences (GET/PUT /api/email/preferences) ----------
// Categories mirror lib/email-automation.js: nudges on by default, lifecycle
// and care opt-in only, transactional always (account/payment mail).
const EMAIL_PREF_ROWS=[
  ['nudges','Daily question & weekly review reminders',
   'A gentle nudge when your love has answered and you have not, plus the weekly review. Quiet hours 22:00–08:00 your time, and every email has a one-click unsubscribe.'],
  ['care','Care reminders',
   'A discreet reminder to be extra gentle — only if your partner chose to share reminders in Care. Never includes dates or details.'],
  ['lifecycle','“We miss you” email',
   'An occasional gentle email if your home goes quiet for a while. Off unless you opt in here or ticked it at sign-up.']];
function renderEmailPrefs(prefs,note){ const box=$('#emailPrefsBox'); if(!box)return;
  box.innerHTML=`<fieldset class="plain"><legend class="sr-only">Choose which optional email Ayanfe sends you</legend>
  ${EMAIL_PREF_ROWS.map(([key,title,desc])=>`<label class="choice pref" for="pref-${key}">
    <input type="checkbox" id="pref-${key}" aria-describedby="pref-${key}-desc"
      ${prefs[key]?'checked':''} onchange="saveEmailPref('${key}',this)">
    <span><b>${esc(title)}</b><span class="pref-desc" id="pref-${key}-desc">${esc(desc)}</span></span></label>`).join('')}
  </fieldset>
  <p class="muted"><span class="pill">Always on</span> Account &amp; payment email — welcome, partner connected,
  letter answers, gift/receipt, renewal/expiry and password reset. That is your account mail, so it cannot be switched off.</p>
  <div class="row"><button type="button" class="small ghost-dark" onclick="turnOffAllEmail()">Turn off all optional email</button></div>
  <p class="muted" id="emailPrefsStatus" role="status" aria-live="polite">${esc(note||'')}</p>`; }
async function loadEmailPrefs(){ const box=$('#emailPrefsBox'); if(!box)return;
  try{ const d=await api('/api/email/preferences');
    if($('#emailPrefsBox')) renderEmailPrefs(d.preferences||{});
  }catch(e){ const b=$('#emailPrefsBox'); if(!b)return;
    b.innerHTML=`<p role="alert">${esc(e.message||'Your email choices did not load.')}</p>
      <button type="button" class="small" onclick="loadEmailPrefs()">Try again</button>`; } }
window.loadEmailPrefs=loadEmailPrefs;
window.saveEmailPref=async(key,input)=>{ const want=input.checked;
  const status=$('#emailPrefsStatus');
  input.disabled=true; if(status)status.textContent='Saving…';
  try{ const d=await api('/api/email/preferences',{method:'PUT',body:{[key]:want}});
    // Server is the truth: re-render from its response, keep focus on the toggle.
    renderEmailPrefs(d.preferences||{},'Saved ♥');
    $('#pref-'+key)?.focus({preventScroll:true});
  }catch(e){ input.checked=!want; input.disabled=false;
    if(status)status.textContent='';
    toast(e.message||'That did not save — your choice is unchanged.'); } };
window.turnOffAllEmail=async()=>{ try{
  const d=await api('/api/email/preferences',{method:'PUT',
    body:{lifecycle:false,nudges:false,care:false}});
  renderEmailPrefs(d.preferences||{},'All optional email is off. Account & payment email still sends.');
  toast('Optional email off 💌');
  }catch(e){ toast(e.message); } };

// ---------- Push notifications ----------
// Backend (checked): GET /api/push/config {configured,fcmConfigured,
// vapidPublicKey}, POST/DELETE /api/push/subscribe, GET
// /api/push/subscriptions (id/platform/created_at only — no endpoint, so
// other devices can be counted but not revoked from here). Subscription
// storage + web-push sending (RFC 8291/VAPID) are live in code; copy
// below promises delivery only when cfg.webPushConfigured is true.
const vapidKeyBytes=b64url=>{ const b64=b64url.replace(/-/g,'+').replace(/_/g,'/');
  return Uint8Array.from(atob(b64+'='.repeat((4-b64.length%4)%4)),c=>c.charCodeAt(0)); };
const subKeyMatches=(sub,vapidPublicKey)=>{ try{
    const have=sub&&sub.options&&sub.options.applicationServerKey;
    if(!have||!vapidPublicKey) return false;
    const a=new Uint8Array(have), b=vapidKeyBytes(vapidPublicKey);
    return a.length===b.length&&a.every((v,i)=>v===b[i]); }catch{ return false; } };
async function pushDeviceCount(){ try{
    const d=await api('/api/push/subscriptions');
    return Array.isArray(d.subscriptions)?d.subscriptions.length:null;
  }catch{ return null; } }

// Native (Android FCM) bridge: MainActivity exposes requestPush /
// getPushState / getPushToken and fires 'ayanfe-push-state'. Builds
// without google-services.json report fcm-not-configured and the UI
// above stays honest. Token registers only after user opt-in (or when
// permission was already granted and a token exists — self-heal).
function nativePushState(){ try{
  const raw=window.AyanfeNative&&window.AyanfeNative.getPushState
    &&window.AyanfeNative.getPushState();
  return raw?JSON.parse(raw):null; }catch{ return null; } }
async function registerNativeToken(){ const token=window.AyanfeNative
  &&window.AyanfeNative.getPushToken&&window.AyanfeNative.getPushToken();
  if(!token) return false;
  await post('/api/push/subscribe',{endpoint:token,platform:'fcm'});
  return true; }
window.enableNativeNotifications=async()=>{ try{
  window.AyanfeNative.requestPush();
  const onState=async e=>{ const st=e.detail||nativePushState();
    if(st&&st.state==='ready'){ window.removeEventListener('ayanfe-push-state',onState);
      try{ await registerNativeToken(); toast('Notifications on 🔔'); }
      catch(err){ toast(err.message); }
      updateNotifBtn(); }
    else if(st&&st.state==='permission-needed'){
      window.removeEventListener('ayanfe-push-state',onState);
      toast('Notifications are off for Ayanfe in your phone settings — allow them there, then tap again.');
      updateNotifBtn(); } };
  window.addEventListener('ayanfe-push-state',onState);
  setTimeout(()=>window.removeEventListener('ayanfe-push-state',onState),60000);
  updateNotifBtn(); }catch(e){ toast(e.message); } };
async function updateNotifBtn(){ const box=$('#notifBox'); if(!box)return;
  const set=html=>{ const b=$('#notifBox'); if(b)b.innerHTML=html; };
  if(isNativeShell()){ const st=nativePushState();
    if(!st||st.state==='fcm-not-configured'){ set(`<button type="button" class="small" id="notifBtn" disabled>Notifications in the app — coming with launch setup 🔔</button>
    <p class="muted" role="status">Push inside the installed app switches on when our launch notification setup is live.
    Nothing is broken and there is nothing for you to do — email reminders below work meanwhile.</p>`); return; }
    if(st.state==='ready'){ registerNativeToken().catch(()=>{});
      set(`<p role="status"><span class="pill">Notifications on for this device 🔔</span></p>
      <p class="muted" role="status">Discreet notifications are live in the app. Turn them off any time in your phone's app settings.</p>`); return; }
    set(`<button type="button" class="small" id="notifBtn" onclick="enableNativeNotifications()">Turn on notifications 🔔</button>
    <p class="muted" role="status">${st.state==='awaiting-token'?'Almost there — finishing notification setup on this device…':'One tap, this device only. Your phone will ask permission; discreet copy only, never your private words.'}</p>`);
    return; }
  if(!('Notification' in window)||!('serviceWorker' in navigator)||!('PushManager' in window)){
    set(`<button type="button" class="small" id="notifBtn" disabled>Notifications need the installed app</button>
    <p class="muted" role="status">This browser cannot do push. Add Ayanfe to your Home Screen (or open the installed app),
    then turn notifications on here. Email reminders below work meanwhile.</p>`); return; }
  if(Notification.permission==='denied'){
    set(`<button type="button" class="small" id="notifBtn" disabled>Notifications blocked 🔕</button>
    <p class="muted" role="status">Your browser is blocking Ayanfe notifications. Allow them in your browser/site settings,
    then come back here. Email reminders below work meanwhile.</p>`); return; }
  let cfg=null,sub=null;
  try{ const reg=await navigator.serviceWorker.ready;
    sub=await reg.pushManager.getSubscription(); }catch{}
  try{ cfg=await api('/api/push/config'); }catch{}
  if(sub&&Notification.permission==='granted'){
    if(cfg&&cfg.vapidPublicKey&&!subKeyMatches(sub,cfg.vapidPublicKey)){
      set(`<p role="status"><span class="pill">Needs a refresh</span></p>
      <p class="muted" role="status">This device subscribed with an older key, so notifications cannot reach it.
      Tap below to re-subscribe this device — no new permission prompt.</p>
      <button type="button" class="small" id="notifBtn" onclick="enableNotifications()">Refresh notifications 🔔</button>
      <button type="button" class="small ghost-dark" onclick="disableNotifications()">Turn off on this device</button>`);
      return; }
    // Self-heal once per session: the browser subscription exists but the
    // server row may not (account switch on this device, restored backup).
    // Re-registering is idempotent server-side. Only ever for a granted,
    // already-subscribed device — never a silent new opt-in.
    if(window._pushHealedFor!==sub.endpoint){ window._pushHealedFor=sub.endpoint;
      try{ await post('/api/push/subscribe',{endpoint:sub.endpoint,keys:sub.toJSON().keys,platform:'web'}); }
      catch{ window._pushHealedFor=null; } }
    const n=await pushDeviceCount();
    set(`<p role="status"><span class="pill">Notifications on for this device 🔔</span></p>
    <p class="muted" role="status">Your subscription is saved${n!=null?` — ${n} device${n===1?'':'s'} subscribed in total`:''}.
    ${cfg&&cfg.webPushConfigured?'Discreet notifications are live for this device.':'Your subscription is saved for discreet notifications.'}
    ${n!=null&&n>1?'To turn off another device, open Ayanfe on that device and turn it off there.':''}</p>
    <button type="button" class="small ghost-dark" id="notifBtn" onclick="disableNotifications()">Turn off on this device</button>`);
    return; }
  if(cfg&&!cfg.vapidPublicKey){
    const n=await pushDeviceCount();
    set(`<button type="button" class="small" id="notifBtn" disabled>Notifications on this device 🔔</button>
    <p class="muted" role="status">Email reminders below keep you close meanwhile.
    ${n?`You already have ${n} device${n===1?'':'s'} subscribed from before. `:''}Email reminders below work meanwhile.</p>`);
    return; }
  set(`<button type="button" class="small" id="notifBtn" onclick="enableNotifications()">Turn on notifications 🔔</button>
  <p class="muted" role="status">One tap, this device only. You can turn it off here any time.</p>`); }
window.saveProfile=async()=>{ const tab=TAB; try{
  if(!$('#pname').value.trim()) throw new Error('Your name cannot be blank, my love.');
  let loc=readLoc('prof');
  if(!loc){ // Name-only save: allowed when location was not touched.
    const init=LOC.prof?.initial||{};
    const touched=($('#prof-country')?.value||'')!==(init.country||'')
      ||($('#prof-state')?.value||'')!==(init.state||'')
      ||($('#prof-city')?.value||'')!==(init.city||'')
      ||($('#prof-manual')?.style.display!=='none'&&!ME.user.customLocation
        &&($('#prof-mcity')?.value||$('#prof-mcountry')?.value));
    if(touched) throw new Error($('#prof-manual')?.style.display!=='none'
      ?'Type your city and country to change your place — your name is not saved yet.'
      :'Finish picking your country, then state, then city to change your place — your name is not saved yet.');
    loc={}; }
  await api('/api/profile',{method:'PATCH',body:{name:$('#pname').value.trim(),special_name:$('#pspecial').value.trim(),...loc}});
  if(ME.couple) await api('/api/couple',{method:'PATCH',body:{start_date:$('#pstart').value||null}});
  ME=await api('/api/me'); toast('Saved ♥'); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.saveRollCall=async()=>{ const tab=TAB;
  try{ const optIn=$('#rollCallOptIn')?.checked===true;
    const d=await post('/api/premium/founding/roll-call',
      {optIn,name:optIn?($('#rollCallName')?.value||'').trim():undefined});
    toast(d.note||'Saved ♥'); renderIfTab(tab); }
  catch(e){ toast(friendlyError(e.message)); } };
window.checkout=plan=>{ const mode=document.querySelector('input[name=paymode]:checked')?.value||'us';
  const pl=(window._premPlans||META.plans||[]).find(x=>x.id===plan);
  const price=pl?((pl.currency==='NGN'?'₦':esc(pl.currency)+' ')
    +(Number(pl.amount)||0).toLocaleString()+' for one '+pl.per)
    :(plan==='yearly'?'₦10,000 for one year':'₦1,000 for one month');
  window._pendingCheckout={plan,mode,message:mode==='gift'?($('#giftMsg')?.value||''):'' ,
    reveal:mode==='gift'?$('#giftReveal')?.value:undefined,
    renewal:mode==='gift'?$('#giftRenewal')?.value:undefined};
  const box=$('#checkoutConfirm'); if(!box)return;
  box.innerHTML=`<div class="card confirm-card"><h3>Just to confirm, my love</h3>
    <p>${mode==='gift'?`Gift Premium to <b>${esc(partnerName())}</b>`:'Pay for <b>you both</b>'} — <b>${price}</b>.
    Premium unlocks unlimited active goals for both of you. ${mode==='gift'?esc(partnerName())+' is never charged.':''}</p>
    ${window._pendingCheckout.message?`<p class="muted">Your message: “${esc(window._pendingCheckout.message)}”</p>`:''}
    <div class="row"><button type="button" id="confirmCheckoutBtn" onclick="confirmCheckout()">Yes, continue ♥</button>
    <button type="button" class="small" onclick="cancelCheckoutConfirm()">Not yet</button></div></div>`;
  $('#confirmCheckoutBtn')?.focus(); };
window.cancelCheckoutConfirm=()=>{ const plan=window._pendingCheckout?.plan;
  window._pendingCheckout=null;
  const box=$('#checkoutConfirm'); if(box) box.innerHTML='';
  document.querySelector(`.checkout-btn[data-plan="${plan||'monthly'}"]`)
    ?.focus({preventScroll:true}); };
window.confirmCheckout=async()=>{ const c=window._pendingCheckout; if(!c||window._checkoutBusy)return;
  const tab=TAB;
  window._checkoutBusy=true;
  document.querySelectorAll('.checkout-btn,#confirmCheckoutBtn').forEach(b=>b.disabled=true);
  try{ const d=await post('/api/premium/checkout',c);
    if(d.gift&&d.gift.id) rememberPendingGift(d.gift.id);
    if(d.checkoutUrl&&/^https:\/\//.test(d.checkoutUrl)){
      toast(d.note||'Taking you to secure checkout ♥');
      window.location.href=d.checkoutUrl; return; }
    toast(d.note||'Premium is on its way ♥'); ME=await api('/api/me'); renderIfTab(tab); }
  catch(e){ // Keep every field exactly as typed — no re-render on error.
    toast(friendlyError(e.message));
    const box=$('#checkoutConfirm');
    if(box) box.innerHTML=`<div class="card confirm-card" role="alert"><h3>Not charged, my love</h3>
      <p>${esc(friendlyError(e.message))}</p>
      <p class="muted">Your choices above are kept just as you left them.</p></div>`;
    if(box){ box.querySelector('[role="alert"]')?.setAttribute('tabindex','-1');
      box.querySelector('[role="alert"]')?.focus({preventScroll:true}); }
  } finally{ window._checkoutBusy=false;
    document.querySelectorAll('.checkout-btn,#confirmCheckoutBtn').forEach(b=>b.disabled=false); } };

// Checkout return: Squad redirects back to /?premium=return, but the
// redirect itself never unlocks Premium — only the verified webhook or
// this server-side verify-poll does. Remember the pending gift across
// the redirect (sessionStorage survives same-tab navigation) and poll
// verify with backoff; transfers can settle late, so a pending answer
// is honest, not a failure. Manual "I have paid — check" uses same path.
const PENDING_GIFT_KEY='ayanfe_pending_gift';
function rememberPendingGift(id){ try{ sessionStorage.setItem(PENDING_GIFT_KEY,String(id)); }catch{} }
function forgetPendingGift(){ try{ sessionStorage.removeItem(PENDING_GIFT_KEY); }catch{} }
function pendingGiftId(){ try{ const n=Number(sessionStorage.getItem(PENDING_GIFT_KEY));
  return Number.isInteger(n)&&n>0?n:null; }catch{ return null; } }
window.verifyGift=async(id,quiet)=>{ const tab=TAB;
  try{ const d=await post(`/api/premium/gifts/${id}/verify`);
    if(d.activated||d.alreadyActive){ forgetPendingGift();
      ME=await api('/api/me');
      toast('Premium is active for you both ✦'); renderIfTab(tab); return 'active'; }
    if(d.status&&!['pending_payment','expired'].includes(d.status)){
      forgetPendingGift(); if(!quiet) toast(d.note||'That payment is '+d.status+'.');
      renderIfTab(tab); return d.status; }
    if(!quiet) toast('Payment not confirmed yet, my love — if you paid by transfer it can take a little while. Nothing is lost; tap check again soon.');
    return 'pending'; }
  catch(e){ if(!quiet) toast(friendlyError(e.message)); return 'error'; } };
async function checkPremiumReturn(){
  const params=new URLSearchParams(location.search);
  const returning=params.get('premium')==='return';
  if(returning){ try{ const u=new URL(location.href);
    u.searchParams.delete('premium');
    history.replaceState(history.state,'',u.pathname+u.search); }catch{} }
  const id=pendingGiftId();
  if(!id||!ME||!ME.user) return;
  if(returning) toast('Welcome back, my love — checking your payment…');
  // Poll: now, then 4s/10s/25s/60s. Webhook usually beats us; verify is
  // the safety net, and both activate exactly once server-side.
  for(const delay of [0,4000,10000,25000,60000]){
    if(delay) await new Promise(r=>setTimeout(r,delay));
    if(pendingGiftId()!==id) return; // resolved or replaced meanwhile
    const outcome=await window.verifyGift(id,true);
    if(outcome!=='pending') return; }
  toast('Payment still confirming, my love. If you paid, Premium unlocks the moment it lands — check again from Us → Payments & gifts.'); }
window.cancelGift=async id=>{ if(!confirm('Cancel this Premium? Paid time runs to its expiry and nothing renews.'))return;
  const tab=TAB;
  try{ await post(`/api/premium/gifts/${id}/cancel`);
  toast('Done. Paid time runs to its expiry; nothing renews.'); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.seenGift=async id=>{ const tab=TAB;
  try{ await post(`/api/premium/gifts/${id}/seen`); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.takeOverRenewal=async id=>{ if(!confirm('Take over renewing Premium next time? You will only be charged when you pay then — nothing today.'))return;
  const tab=TAB;
  try{ await post(`/api/premium/gifts/${id}/renewal`,{renewal:'partner'});
  toast('Noted, with love. You renew next time ♥'); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.unlink=async()=>{ if(prompt('Type UNLINK to disconnect from your partner. Shared couple data is deleted.')!=='UNLINK')return;
  try{ await post('/api/couple/unlink',{confirm:'UNLINK'}); ME=await api('/api/me'); render(); }catch(e){ toast(e.message); } };
window.submitReport=async()=>{ const tab=TAB; try{
  if($('#reportTarget').value==='content'&&!$('#reportDetails').value.trim())
    throw new Error('Tell us what content, and where you saw it — details help us act.');
  const d=await post('/api/safety/report',{target:$('#reportTarget').value,
    reason:$('#reportReason').value,details:$('#reportDetails').value.trim()});
  toast(d.note||'Report received.');
  let unlinked=false;
  if(d.suggestion&&ME.partner&&confirm(d.suggestion+'\n\nUnlink now?')){
    if(prompt('Type UNLINK to disconnect from your partner. Shared couple data is deleted.')==='UNLINK'){
      await post('/api/couple/unlink',{confirm:'UNLINK'}); ME=await api('/api/me'); unlinked=true; } }
  if(unlinked) render(); else renderIfTab(tab); }catch(e){ toast(e.message); } };
window.blockPartner=async()=>{ if(prompt('Type BLOCK to block '+partnerName()+'. This unlinks you, deletes shared couple data, and stops them reconnecting with you.')!=='BLOCK')return;
  try{ const d=await post('/api/safety/block',{confirm:'BLOCK'});
    toast(d.note||'Blocked and unlinked.'); ME=await api('/api/me'); render(); }catch(e){ toast(e.message); } };
window.unblockPartner=async id=>{ if(!confirm('Unblock this person? Nothing reconnects automatically — connecting again needs a fresh invite code.'))return;
  const tab=TAB;
  try{ const d=await api('/api/safety/block',{method:'DELETE',body:{userId:id}});
    toast(d.note||'Unblocked.'); renderIfTab(tab); }catch(e){ toast(e.message); } };
window.exportData=async()=>{ if(isNativeShell()){ location.href='/api/export'; return; }
  try{ const data=await api('/api/export');
    const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a'); a.href=url; a.download='ayanfe-my-data.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),4000);
    toast('Your data is downloading 💌'); }
  catch(e){ if(e.message) toast(e.message); } };
window.deleteAccount=async()=>{ if(prompt('Type DELETE to permanently delete your account and data.')!=='DELETE')return;
  try{ await api('/api/account',{method:'DELETE',body:{confirm:'DELETE'}}); location.reload(); }catch(e){ toast(e.message); } };
window.logout=async()=>{ try{ await post('/api/logout'); }
  catch{ toast('Could not log out — check your connection and try again. You are still signed in.');
    return; }
  location.reload(); };
// Push: subscription is stored server-side now; web sending switches on
// with the launch setup (lib/push.js) — copy stays honest about that.
window.enableNotifications=async()=>{ let created=null; try{
  if(isNativeShell()) return toast('Notifications inside the app switch on with our launch setup — nothing for you to do yet.');
  if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window))
    return toast('Notifications need the installed app on this device.');
  const cfg=await api('/api/push/config');
  if(!cfg.vapidPublicKey) return toast('Notifications are being wired up — your home is saved, nothing to do yet.');
  const perm=await Notification.requestPermission();
  if(perm!=='granted'){ toast('No problem — notifications stay off.'); updateNotifBtn(); return; }
  const reg=await navigator.serviceWorker.ready;
  let sub=await reg.pushManager.getSubscription();
  if(sub&&!subKeyMatches(sub,cfg.vapidPublicKey)){
    // Key rotated: subscribing over a stale-key subscription throws, so
    // drop it first (permission is already granted, no new prompt).
    await sub.unsubscribe().catch(()=>{}); sub=null; }
  if(!sub){ sub=await reg.pushManager.subscribe(
      {userVisibleOnly:true,applicationServerKey:vapidKeyBytes(cfg.vapidPublicKey)});
    created=sub; }
  await post('/api/push/subscribe',{endpoint:sub.endpoint,keys:sub.toJSON().keys,platform:'web'});
  window._pushHealedFor=sub.endpoint;
  toast('Notifications saved for this device 🔔 Discreet ones only — they start arriving when launch sending switches on.');
  updateNotifBtn();
  }catch(e){
    // Server never stored it: undo a brand-new browser subscription so the
    // device and the server cannot disagree about "on".
    if(created) await created.unsubscribe().catch(()=>{});
    toast(friendlyError(e.message)); updateNotifBtn(); } };
window.disableNotifications=async()=>{ try{
  if(!('serviceWorker' in navigator)||!('PushManager' in window))
    return toast('Notifications are not available on this device.');
  const reg=await navigator.serviceWorker.ready;
  const sub=await reg.pushManager.getSubscription();
  if(!sub){ toast('Notifications are already off on this device.'); updateNotifBtn(); return; }
  const endpoint=sub.endpoint;
  // Local first: if the server call then fails, the dead endpoint can never
  // be resurrected by the self-heal in updateNotifBtn.
  await sub.unsubscribe();
  window._pushHealedFor=null;
  try{ await api('/api/push/subscribe',{method:'DELETE',body:{endpoint}});
    toast('Notifications off on this device 🔕 Email choices below are unchanged.');
  }catch(e){ toast('Off on this device 🔕 We could not reach the server to tidy its record — the subscription itself is gone.'); }
  updateNotifBtn();
  }catch(e){ toast(friendlyError(e.message)); updateNotifBtn(); } };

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
 'contribute','makeLetter','closeLetter','reopenLetter','deleteLetter','deleteLetterAnswer','reportContent','changePassword','logCare','deleteCareLog','deleteAllCare','saveCare','saveProfile',
 'cancelGift','seenGift','takeOverRenewal','unlink','submitReport','blockPartner',
 'unblockPartner','deleteAccount','logout','enableNotifications','disableNotifications','saveGameMemory','exportData',
 'saveEmailPref','turnOffAllEmail','loadEmailPrefs',
 'shakeJar'].forEach(n=>{ if(typeof window[n]==='function'){
   const f=window[n]; window[n]=once(n,(...a)=>f(...a)); } });

boot().catch(e=>{ $('#app').innerHTML=`<div class="card" role="alert"><h1>Ayanfe</h1>
  <p>Could not load Ayanfe. ${esc(friendlyError(e.message))}</p>
  <button type="button" onclick="location.reload()">Try again</button></div>`;
  try{ window.AyanfeNative&&window.AyanfeNative.onBootError
    &&window.AyanfeNative.onBootError(friendlyError(e.message)); }catch{} });
