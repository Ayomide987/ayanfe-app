// Ayanfe SPA — vanilla JS, mobile-first.
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let META=null, ME=null, TAB='today', pollTimer=null;
function toast(msg){ const t=$('#toast'); t.textContent=msg; t.style.display='block';
  clearTimeout(t._h); t._h=setTimeout(()=>t.style.display='none',3400); }
async function api(path,opts={}){ const csrf=document.cookie.match(/ay_csrf=([^;]+)/)?.[1]||'';
  const r=await fetch(path,{headers:{'Content-Type':'application/json','x-csrf':decodeURIComponent(csrf)},...opts,
    body:opts.body?JSON.stringify(opts.body):undefined});
  const data=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(data.error||'Something went wrong.');
  return data; }
const post=(p,b)=>api(p,{method:'POST',body:b||{}});
const partnerName=()=>ME.partner?.special_name||ME.partner?.name||'your love';
const TZ_LIST=(()=>{ try{ return Intl.supportedValuesOf('timeZone'); }catch{ return ['Africa/Lagos','Africa/Accra','Africa/Nairobi','Europe/London','Europe/Berlin','America/Toronto','America/New_York','America/Chicago','America/Los_Angeles','America/Sao_Paulo','Asia/Kolkata','Asia/Manila','Australia/Sydney','UTC']; } })();
const CUR_LIST=['NGN','GHS','KES','ZAR','GBP','USD','EUR','CAD','AUD','INR','BRL','PHP','AED','JPY','CHF','SEK','NZD'];
const tzOptions=sel=>TZ_LIST.map(t=>`<option ${t===sel?'selected':''}>${esc(t)}</option>`).join('');
const curOptions=sel=>[...new Set([sel,...CUR_LIST].filter(Boolean))].map(c=>`<option ${c===sel?'selected':''}>${esc(c)}</option>`).join('');
// Location picker: country -> state/region -> city, search-as-you-type over
// /api/geo/* (252 countries, every Nigerian state + town, 34k+ world cities).
// Manual free-text remains the fallback for anywhere not listed.
const LOC={}; // pfx -> {country,state,city,results:{}}
const pickerHtml=(pfx,u={})=>`<div id="${pfx}-cityrow">
  <label>Your country</label>
  <input id="${pfx}-country" autocomplete="off" placeholder="Start typing — e.g. Nigeria, Canada, Ghana"
    value="${esc(!u.customLocation&&u.country?u.country:'')}"
    oninput="geoType('${pfx}','country',this.value)" onfocus="geoType('${pfx}','country',this.value)">
  <div id="${pfx}-country-results" class="geo-results"></div>
  <label>Your state / region</label>
  <input id="${pfx}-state" autocomplete="off" placeholder="Pick your country first"
    value="${esc(!u.customLocation?(u.state||u.region||''):'')}" disabled
    oninput="geoType('${pfx}','state',this.value)" onfocus="geoType('${pfx}','state',this.value)">
  <div id="${pfx}-state-results" class="geo-results"></div>
  <label>Your city / town</label>
  <input id="${pfx}-city" autocomplete="off" placeholder="Then your city — e.g. Ibadan, Toronto"
    value="${esc(!u.customLocation&&u.city?u.city:'')}" disabled
    oninput="geoType('${pfx}','city',this.value)" onfocus="geoType('${pfx}','city',this.value)">
  <div id="${pfx}-city-results" class="geo-results"></div>
  <p class="muted" id="${pfx}-geo-note">Country first, then state, then city — so we can show your two clocks and the real distance between you.</p></div>`;
function initPicker(pfx,u={}){ LOC[pfx]={country:null,state:null,city:null,results:{}};
  if(u&&!u.customLocation&&u.countryCode){ LOC[pfx].country={code:u.countryCode,name:u.country};
    LOC[pfx].state=u.state?{name:u.state}:null;
    if(u.city) LOC[pfx].city={id:u.geoId||undefined,city:u.city,state:u.state,countryCode:u.countryCode};
    const st=$('#'+pfx+'-state'),ct=$('#'+pfx+'-city');
    if(st)st.disabled=false; if(ct)ct.disabled=false; } }
const geoTimers={};
window.geoType=(pfx,kind,q)=>{ clearTimeout(geoTimers[pfx+kind]);
  geoTimers[pfx+kind]=setTimeout(()=>geoSearch(pfx,kind,q.trim()),kind==='city'?220:60); };
async function geoSearch(pfx,kind,q){ const L=LOC[pfx]||(LOC[pfx]={country:null,state:null,city:null,results:{}});
  const box=$('#'+pfx+'-'+kind+'-results'); if(!box) return;
  try{ let items=[],label;
    if(kind==='country'){ const d=await api('/api/geo/countries?limit=40&q='+encodeURIComponent(q));
      items=d.countries;
      if(!q){ const first=['NG','GH','KE','ZA','GB','US','CA','IN'];
        items=[...items].sort((a,b)=>(first.indexOf(a.code)+99)%99-(first.indexOf(b.code)+99)%99); }
      label=c=>`${esc(c.name)} <span class="muted">${esc(c.code)} · ${c.cityCount} towns/cities</span>`; }
    else if(kind==='state'){ if(!L.country){ box.innerHTML=''; return; }
      const d=await api('/api/geo/states?limit=80&country='+L.country.code+'&q='+encodeURIComponent(q));
      items=[{name:'Any state / region',code:null,any:true},...d.states];
      label=st=>st.any?'<b>Any state / region</b> <span class="muted">search every city</span>'
        :`${esc(st.name)} <span class="muted">${st.cityCount} towns/cities</span>`; }
    else { if(!L.country){ box.innerHTML=''; return; }
      const st=L.state&&L.state.code?('&state='+encodeURIComponent(L.state.code)):'';
      const d=await api('/api/geo/cities?limit=40&country='+L.country.code+st+'&q='+encodeURIComponent(q));
      items=d.cities;
      label=c=>`${esc(c.city)}${c.state?' <span class="muted">'+esc(c.state)+'</span>':''} <span class="muted">· ${esc(c.tz)}</span>`; }
    L.results[kind]=items;
    box.innerHTML=items.length?items.map((it,i)=>
      `<button type="button" class="geo-opt" onclick="geoPick('${pfx}','${kind}',${i})">${label(it)}</button>`).join('')
      :`<p class="muted">Nothing listed matches — check the spelling, or type your location manually below.</p>`;
  }catch(e){ box.innerHTML=`<p class="muted">${esc(e.message)}</p>`; } }
window.geoPick=(pfx,kind,i)=>{ const L=LOC[pfx],it=L.results[kind][i]; if(!it)return;
  $('#'+pfx+'-'+kind+'-results').innerHTML='';
  if(kind==='country'){ L.country=it; L.state=null; L.city=null;
    $('#'+pfx+'-country').value=it.name;
    const st=$('#'+pfx+'-state'),ct=$('#'+pfx+'-city');
    st.value=''; st.disabled=it.stateCount===0;
    st.placeholder=it.stateCount===0?'No states/regions listed — go straight to your city':'Start typing — e.g. Oyo, Ontario';
    ct.value=''; ct.disabled=false; ct.placeholder='Start typing your city / town';
    $('#'+pfx+'-geo-note').textContent=it.name+' — now your state/region (or any), then your city. Time zone and currency come with your city.';
    if(it.stateCount>0) geoSearch(pfx,'state',''); }
  else if(kind==='state'){ L.state=it.any?null:it; L.city=null;
    $('#'+pfx+'-state').value=it.any?'Any state / region':it.name;
    const ct=$('#'+pfx+'-city'); ct.value=''; ct.disabled=false; geoSearch(pfx,'city',''); }
  else { L.city=it; $('#'+pfx+'-city').value=it.city;
    if(it.state&&!L.state){ L.state={name:it.state,code:it.stateCode}; $('#'+pfx+'-state').value=it.state; }
    $('#'+pfx+'-geo-note').textContent=`${it.city}${it.state?', '+it.state:''}, ${it.country} · ${it.tz} · ${it.currency||''} — distance to your love will be real kilometres.`; } };
// Manual location fields, shared by signup + profile. Prefix keeps ids unique.
const manualLocHtml=(pfx,u={})=>`<div id="${pfx}-manual" style="display:none">
  <label>Your city (type it — anywhere in the world)</label><input id="${pfx}-mcity" value="${esc(u.customLocation?u.city||'':'')}" placeholder="e.g. Osogbo, Stoke-on-Trent, Kingston">
  <div class="row"><div><label>State / region (optional)</label><input id="${pfx}-mregion" value="${esc(u.region||'')}" placeholder="e.g. Osun"></div>
  <div><label>Country</label><input id="${pfx}-mcountry" value="${esc(u.customLocation?u.country||'':'')}" placeholder="e.g. Nigeria"></div></div>
  <label>Your time zone</label><select id="${pfx}-mtz">${tzOptions(u.tz||Intl.DateTimeFormat().resolvedOptions().timeZone)}</select>
  <label>Your currency</label><select id="${pfx}-mcurr">${curOptions(u.currency||'NGN')}</select>
  <p class="muted">Manual places get both clocks and local dates. Kilometres are shown only when both places are known — we never invent distance.</p></div>`;
// Returns the location payload, or null when the picker is incomplete.
const readLoc=pfx=>{ const manual=$('#'+pfx+'-manual')?.style.display!=='none';
  if(manual) return {manualLocation:true,city:$('#'+pfx+'-mcity').value,region:$('#'+pfx+'-mregion').value,
    country:$('#'+pfx+'-mcountry').value,tz:$('#'+pfx+'-mtz').value,currency:$('#'+pfx+'-mcurr').value};
  const L=LOC[pfx];
  if(!L||!L.country||!L.city) return null;
  return {geoId:L.city.id||undefined,countryCode:L.country.code,state:L.city.state||L.state?.name||undefined,city:L.city.city}; };
window.toggleManual=pfx=>{ const el=$('#'+pfx+'-manual'); const show=el.style.display==='none';
  el.style.display=show?'':'none'; const sel=$('#'+pfx+'-cityrow'); if(sel) sel.style.display=show?'none':''; };

async function boot(){ META=await api('/api/meta'); ME=await api('/api/me');
  if('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>{});
  render(); }
function render(){ clearInterval(pollTimer);
  if(!ME.user) return authView();
  const tabs=[['today','☀ Today'],['goals','◎ Goals'],['dates','♥ Dates'],['letters','💌 Letters'],['ludo','🎲 Ludo'],['care','🌙 Care'],['us','À Us']];
  const nav=$('#nav'); nav.hidden=false;
  nav.innerHTML=tabs.map(([id,label])=>`<button class="${TAB===id?'on':''}" onclick="go('${id}')">${label}</button>`).join('');
  ({today:todayView,goals:goalsView,dates:datesView,letters:lettersView,ludo:ludoView,care:careView,us:usView}[TAB])();
}
window.go=t=>{ TAB=t; render(); };
const needPartner=()=>{ if(ME.partner) return false;
  $('#app').innerHTML=`<div class="brand"><div class="seal">À</div><h1>Ayanfe</h1>
  <p class="tag">For the one you chose.</p></div>
  <div class="card"><h2>Connect your one person</h2>
  <p>Create an invite code and send it to your love — or enter theirs.</p>
  <button onclick="makeInvite()">Create invite code</button><div id="inviteOut"></div>
  <label>Their invite code</label><input id="code" placeholder="e.g. AB12CD34">
  <label>Relationship start date</label><input id="startDate" type="date">
  <button onclick="acceptInvite()">Connect us ♥</button></div>`; return true; };
window.makeInvite=async()=>{ try{ const d=await post('/api/couple/invite');
  $('#inviteOut').innerHTML=`<p class="big">Your code: <b>${esc(d.code)}</b></p>
  <p class="muted">Send it to your love. They register, then enter it here. One partner only — that's the point.</p>`; }
  catch(e){ toast(e.message); } };
window.acceptInvite=async()=>{ try{ await post('/api/couple/accept',{code:$('#code').value,start_date:$('#startDate').value||null});
  ME=await api('/api/me'); toast('Connected. Welcome home, you two. ♥'); render(); }catch(e){ toast(e.message); } };

function authView(){ $('#nav').hidden=true;
  const params=new URLSearchParams(location.search);
  const invite=params.get('invite')||'';
  if(params.get('reset')){ $('#app').innerHTML=`<div class="brand"><div class="seal">À</div><h1>Ayanfe</h1>
  <p class="tag">For the one you chose.</p></div>
  <div class="card"><h2>Choose a new password</h2>
  <label>New password</label><input id="newPassword" type="password" autocomplete="new-password" placeholder="8+ characters">
  <button onclick="doReset()">Set my new password</button>
  <p class="muted">This signs out every device. Then log in with your new password.</p></div>`;
    return; }
  $('#app').innerHTML=`<div class="brand"><div class="seal">À</div><h1>Ayanfe</h1>
  <p class="tag">Àyànfẹ́ — the one I specifically chose to love.</p></div>
  <div class="card"><h2 id="authTitle">Welcome home</h2>
  <div id="nameRow"><label>Your name</label><input id="name" autocomplete="name" placeholder="Tunde"></div>
  <label>Email</label><input id="email" type="email" autocomplete="email" placeholder="you@example.com">
  <label>Password</label><input id="password" type="password" autocomplete="current-password" placeholder="8+ characters">
  <div id="cityRow">${pickerHtml('reg')}
  <p class="muted">Not listed? <a href="#" onclick="event.preventDefault();toggleManual('reg')">Type your location manually</a> — any city, country, time zone and currency.</p>
  ${manualLocHtml('reg')}</div>
  <div id="ageRow"><label class="choice"><input type="checkbox" id="ageConfirmed"> I confirm I am 18 or older</label></div>
  <button id="authBtn" onclick="doAuth()">Create our home</button>
  <p class="muted"><a href="#" onclick="toggleAuth(event)" id="toggle">Already have an account? Log in</a>
  · <a href="#" onclick="forgotPassword(event)">Forgot password?</a></p>
  ${invite?`<p class="pill">Invite code ${esc(invite)} ready — connect after signing up</p>`:''}
  <p class="muted">18+ only. Private by design: exactly two people, no strangers, no ads.</p></div>`;
  window._mode='register'; initPicker('reg'); }
window.toggleAuth=e=>{ e.preventDefault(); window._mode=window._mode==='register'?'login':'register';
  const reg=window._mode==='register';
  $('#nameRow').style.display=reg?'':'none'; $('#cityRow').style.display=reg?'':'none';
  $('#ageRow').style.display=reg?'':'none';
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
<br>${esc(ME.user.city||'')}${ME.user.state||ME.user.region?', '+esc(ME.user.state||ME.user.region):''}${ME.user.country?', '+esc(ME.user.country):''} (${new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',timeZone:ME.user.tz})})
${ME.partner?` · ${esc(ME.partner.city||'')}${ME.partner.state||ME.partner.region?', '+esc(ME.partner.state||ME.partner.region):''}${ME.partner.country?', '+esc(ME.partner.country):''} (${new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',timeZone:ME.partner.tz})})`:''}</p>`;

async function todayView(){ if(needPartner())return;
  $('#app').innerHTML=header()+'<div class="card">Loading today…</div>';
  try{ const d=await api('/api/today');
    $('#app').innerHTML=header()+`<div class="card"><span class="pill">Question of the day · 🔥 ${d.streak} day streak</span>
    <p class="big">${esc(d.question)}</p>
    ${d.myAnswer?`<label>You said</label><p>${esc(d.myAnswer)}</p>`:
      `<textarea id="ans" rows="4" placeholder="Answer honestly — ${esc(ME.partner.name)} sees it only after you both answer."></textarea>
       <button onclick="answerToday()">Seal my answer</button>`}
    ${d.partnerAnswer?`<label>${esc(ME.partner.name)} said</label><p class="big">“${esc(d.partnerAnswer)}”</p>`
      :`<p class="muted">${d.partnerAnswered?esc(ME.partner.name)+' has answered — your turn to unlock both.':'Waiting for '+esc(ME.partner.name)+' to answer too. Both answer, then reveal.'}</p>`}
    </div>
    <div class="card"><h2>Tonight?</h2><p>One game of Ludo settles who makes tea.</p>
    <button class="small" onclick="go('ludo')">Play Ludo 🎲</button>
    <button class="small" onclick="go('letters')">Send a letter 💌</button></div>`;
  }catch(e){ toast(e.message); } }
window.answerToday=async()=>{ try{ await post('/api/today/answer',{answer:$('#ans').value}); render(); }catch(e){ toast(e.message); } };

async function goalsView(){ if(needPartner())return;
  const d=await api('/api/goals').catch(e=>({goals:[],reviews:[],err:e.message}));
  d.goals.forEach(g=>window._titles['goal:'+g.id]=g.title);
  $('#app').innerHTML=header()+`<div class="card"><h2>Our goals</h2>
  <p class="muted">Free keeps 3 active goals. <span class="gold">Premium</span> unlocks unlimited.</p>
  ${d.goals.map(g=>{ const last=g.checkins[0]; return `<div style="border-top:1px solid #e3cdb4;padding:12px 0">
    <span class="pill">${esc(g.category)}</span> <b>${esc(g.title)}</b> ${g.done?'✅':''}
    ${g.target?`<div class="muted">Target: ${esc(g.target)}</div>`:''}
    <div class="progress" style="margin:8px 0"><i style="width:${last?last.progress:0}%"></i></div>
    <div class="muted">${g.checkins.map(c=>`${c.user_id===ME.user.id?'You':esc(ME.partner.name)}: ${c.progress}% ${esc(c.note||'')}`).join(' · ')||'No check-ins yet — both of you check in.'}</div>
    ${g.done?'':`<div class="row"><input id="prog-${g.id}" type="number" min="0" max="100" placeholder="My progress %">
    <input id="note-${g.id}" placeholder="Note"></div>
    <button class="small" onclick="checkin(${g.id})">Check in</button>
    <button class="small" onclick="doneGoal(${g.id})">Mark done 🎉</button>
    <button class="small" onclick="contribute('goal',${g.id})">Put money toward this goal ♥</button>`}</div>`; }).join('')||'<p>No goals yet. Start with a template below.</p>'}
  </div>
  <div class="card"><h2>New goal</h2>
  <label>Template</label><select id="tpl" onchange="useTpl()"><option value="">— custom —</option>
  ${META.goalTemplates.map((t,i)=>`<option value="${i}">${esc(t.category)}: ${esc(t.title)}</option>`).join('')}</select>
  <label>Category</label><select id="gcat">${META.categories.map(c=>`<option>${esc(c)}</option>`).join('')}</select>
  <label>Title</label><input id="gtitle"><label>Target (optional)</label><input id="gtarget" placeholder="e.g. ₦500,000 by December">
  <button onclick="addGoal()">Add our goal</button></div>
  <div class="card"><h2>Weekly review</h2>
  <label>Grateful for</label><input id="wr-g"><label>Hard this week</label><input id="wr-h"><label>Hopeful about</label><input id="wr-ho">
  <button onclick="weeklyReview()">Save review</button>
  ${d.reviews.map(r=>`<p class="muted">${r.user_id===ME.user.id?'You':esc(ME.partner.name)} · grateful: ${esc(r.grateful||'—')} · hard: ${esc(r.hard||'—')} · hopeful: ${esc(r.hopeful||'—')}</p>`).join('')}
  </div>`; }
window.useTpl=()=>{ const t=META.goalTemplates[$('#tpl').value]; if(t){ $('#gtitle').value=t.title; $('#gcat').value=t.category; } };
window.addGoal=async()=>{ try{ await post('/api/goals',{category:$('#gcat').value,title:$('#gtitle').value,target:$('#gtarget').value}); render(); }catch(e){ toast(e.message); } };
window.checkin=async id=>{ try{ await post(`/api/goals/${id}/checkin`,{progress:+$(`#prog-${id}`).value,note:$(`#note-${id}`).value}); render(); }catch(e){ toast(e.message); } };
window.doneGoal=async id=>{ try{ await post(`/api/goals/${id}/done`); toast('Goal done. Celebrate properly 🎉'); render(); }catch(e){ toast(e.message); } };
window.weeklyReview=async()=>{ try{ await post('/api/weekly-review',{grateful:$('#wr-g').value,hard:$('#wr-h').value,hopeful:$('#wr-ho').value}); render(); }catch(e){ toast(e.message); } };

async function datesView(){ if(needPartner())return;
  const d=await api('/api/dates');
  d.plans.forEach(pn=>window._titles['date:'+pn.id]=pn.title);
  $('#app').innerHTML=header()+`<div class="card"><h2>Date jar 🫙</h2><p class="big">${esc(d.jar)}</p>
  <button class="small" onclick="render()">Shake the jar again</button></div>
  <div class="card"><h2>Planned dates</h2>
  ${d.plans.map(pn=>{ const days=pn.when_at?Math.ceil((new Date(pn.when_at)-Date.now())/864e5):null;
    return `<p><b>${esc(pn.title)}</b> ${pn.place?'· '+esc(pn.place):''}<br>
    <span class="muted">${pn.when_at?new Date(pn.when_at).toLocaleString():''} ${days!=null?(days>=0?`· in ${days} day${days===1?'':'s'} ♥`:'· done ♥'):''}
    ${pn.budget?`· budget ${esc(pn.currency)} ${(+pn.budget).toLocaleString()}`:''} ${esc(pn.note||'')}</span>
    <br><button class="small" onclick="contribute('date',${pn.id})">Cover this date ♥</button>
    <button class="small" onclick="deleteDate(${pn.id})">Remove</button></p>`; }).join('')||'<p>Nothing planned. Fix that below.</p>'}
  </div>
  <div class="card"><h2>Plan a date</h2>
  <label>Title</label><input id="dtitle" placeholder="Suya & a film / video-call dinner">
  <label>Place</label><input id="dplace" placeholder="Where — either city, or online">
  <label>When</label><input id="dwhen" type="datetime-local">
  <div class="row"><div><label>Budget</label><input id="dbudget" type="number"></div>
  <div><label>Currency</label><select id="dcurr">${curOptions(ME.user.currency||'NGN')}</select></div></div>
  <label>Note</label><input id="dnote"><button onclick="addDate()">Plan it ♥</button></div>`; }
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

async function lettersView(){ if(!ME.user)return;
  const d=await api('/api/letters');
  $('#app').innerHTML=header()+`<div class="card"><h2>Send a letter 💌</h2>
  <p class="muted">They open it in any browser — no account needed. Their answers come back here.</p>
  <label>Template</label><select id="ltpl">${Object.entries(META.letterTemplates).map(([k,t])=>`<option value="${k}">${esc(t.title)}</option>`).join('')}</select>
  <label>Your words (optional)</label><textarea id="lbody" rows="4" placeholder="Write it like you mean it…"></textarea>
  <label>Your own questions (optional, one per line — replaces template questions)</label>
  <textarea id="lqs" rows="3" placeholder="Puzzle-lite: What colour was the sky the day we met?"></textarea>
  <button onclick="makeLetter()">Create letter &amp; link</button><div id="lout"></div></div>
  <div class="card"><h2>My letters &amp; answers</h2>
  ${d.letters.map(l=>`<div style="border-top:1px solid #e3cdb4;padding:12px 0"><b>${esc(l.title)}</b>
    <div class="muted">Share: <a href="${esc(l.link)}" target="_blank">${location.origin}${esc(l.link)}</a>
    <button class="small" onclick="navigator.clipboard.writeText(location.origin+'${esc(l.link)}');toast('Link copied — send it to your love 💌')">Copy link</button></div>
    ${l.answers.map(a=>`<p><b>${esc(a.from_name||'Your love')} replied:</b><br>
      ${a.answers.map(x=>`<span class="muted">${esc(x.q)}</span><br>“${esc(x.a)}”`).join('<br>')}</p>`).join('')||'<p class="muted">No answers yet.</p>'}
    </div>`).join('')||'<p>No letters yet.</p>'}</div>`; }
window.makeLetter=async()=>{ try{ const d=await post('/api/letters',{template:$('#ltpl').value,body:$('#lbody').value,
  questions:$('#lqs').value.split('\n').filter(Boolean)});
  $('#lout').innerHTML=`<p class="big">Your letter: <a href="${esc(d.link)}" target="_blank">${location.origin}${esc(d.link)}</a></p>
  <button class="small" onclick="navigator.clipboard.writeText(location.origin+'${esc(d.link)}');toast('Copied 💌')">Copy &amp; send on WhatsApp</button>`;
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
async function ludoView(){ if(needPartner())return;
  const [d,h]=await Promise.all([api('/api/ludo/current'),api('/api/ludo/history').catch(()=>null)]);
  window._history=h; drawLudo(d.game);
  pollTimer=setInterval(async()=>{ if(TAB!=='ludo')return clearInterval(pollTimer);
    try{ const nd=await api('/api/ludo/current');
      if(JSON.stringify(nd.game)!==JSON.stringify(window._game)){
        const nh=await api('/api/ludo/history').catch(()=>window._history); window._history=nh;
        drawLudo(nd.game); } }catch{} },3000); }
const stakePicker=(id,current)=>`<label>Romantic stake (winner's prize)</label>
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
  if(!g){ $('#app').innerHTML=header()+`<div class="card"><h2>Ludo, but romantic 🎲💌</h2>
    <p>Two phones, one board, real rules — and lines like “you captured my piece, but you already captured my heart.”</p>
    ${stakePicker('stake')}<button onclick="newGame()">Start a game vs ${esc(partnerName())}</button></div>`+historyHtml(); return; }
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
    board+=`<div class="${cls}">${here.map(x=>`<span class="piece p${x.pl} ${x.legal?'legal':''}"
      ${x.legal?`onclick="movePiece(${x.i})" title="Move"`:''}>${x.i+1}</span>`).join('')||(abs>=0&&SAFE.has(abs)?'★':'')}</div>`; }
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
        <div class="row"><button onclick="acceptRematch()">Accept rematch ♥</button>
        <button class="small" onclick="declineRematch()">Not tonight</button></div>`)
    :`<div class="row"><div>${stakePicker('rematchStake',g.stake)}</div></div>
      <button onclick="askRematch()">Rematch — loser goes first 🎲</button>`}
    <button class="small" onclick="saveGameMemory()">Save this night to Memories 💌</button></div>`:''}
  <div class="card"><h2>Ludo 🎲</h2>
  ${g.stake?`<p><span class="pill">Playing for: ${esc(g.stake)}</span></p>`:''}
  <p>${s.winner!==null?'Game finished — saved to your library below.'
    :myTurn?(s.dice?`You rolled ${s.dice} — tap a glowing piece, my love.`:'Your turn — roll, fine thing!')
    :esc(partnerName())+"'s turn… (this page updates itself)"}
  <span class="muted">You are ${g.myPlayer===0?'red':'blue'}.</span></p>
  <div class="board">${board}</div>
  <div class="row" style="align-items:center"><span class="dice">${s.dice?diceFace[s.dice-1]:'🎲'}</span>
  <button ${myTurn&&!s.dice?'':'disabled'} onclick="rollDice()">Roll dice</button>
  ${s.winner===null?'<button class="small" onclick="newGame()">New game</button>':''}</div>
  <h3>Say it romantically 💌</h3>
  <div class="row">${Object.keys(META.romanticLines).map(c=>
    `<button class="small ${c===cat?'':'ghost-dark'}" onclick="window._lineCat='${c}';drawLudo(window._game)">${esc(c)}</button>`).join('')}</div>
  <div>${META.romanticLines[cat].map((line,i)=>
    `<button class="small line-chip" onclick="sendLine('${cat}',${i})">“${esc(line)}”</button>`).join('')}</div>
  <div class="row"><input id="taunt" placeholder="Or write your own line…"><button class="small" onclick="sendTaunt()">Send</button></div>
  ${(g.messages||[]).slice(-8).map(t=>`<p class="muted">💌 ${esc(t.by)}: “${esc(t.text)}”</p>`).join('')}
  <div class="log">${s.log.slice(-8).map(esc).join('<br>')}</div></div>`+historyHtml(); }
window.newGame=async()=>{ try{ const d=await post('/api/ludo',{stake:$('#stake')?.value||''});
  window._history=await api('/api/ludo/history').catch(()=>window._history); drawLudo(d.game); }catch(e){ toast(e.message); } };
window.rollDice=async()=>{ try{ const d=await post('/api/ludo/roll'); drawLudo(d.game); }catch(e){ toast(e.message); render(); } };
window.movePiece=async i=>{ try{ const d=await post('/api/ludo/move',{piece:i});
  if(d.game.state.winner!==null) window._history=await api('/api/ludo/history').catch(()=>window._history);
  drawLudo(d.game); }catch(e){ toast(e.message); } };
window.sendTaunt=async()=>{ try{ const d=await post('/api/ludo/line',{text:$('#taunt').value}); drawLudo(d.game); }catch(e){ toast(e.message); } };
window.sendLine=async(category,index)=>{ try{ const d=await post('/api/ludo/line',{category,index}); drawLudo(d.game); }catch(e){ toast(e.message); } };
window.askRematch=async()=>{ try{ const d=await post('/api/ludo/rematch',{stake:$('#rematchStake')?.value||'',loserFirst:true});
  toast(d.note); drawLudo(d.game); }catch(e){ toast(e.message); } };
window.acceptRematch=async()=>{ try{ const d=await post('/api/ludo/rematch/accept');
  toast('Rematch on. Loser goes first — show them mercy, or don\'t. 💌'); drawLudo(d.game); }catch(e){ toast(e.message); } };
window.declineRematch=async()=>{ try{ const d=await post('/api/ludo/rematch/decline'); toast(d.note); drawLudo(d.game); }catch(e){ toast(e.message); } };
window.saveGameMemory=async()=>{ const note=prompt('One line to remember this night by (optional):')||'';
  try{ await post('/api/ludo/save-memory',{note});
  window._history=await api('/api/ludo/history').catch(()=>window._history);
  toast('Saved to Memories 💌'); drawLudo(window._game); }catch(e){ toast(e.message); } };

// ---------- Care ----------
async function careView(){ const mine=await api('/api/care');
  let partnerHtml='';
  if(ME.partner){ const pv=await api('/api/care/partner').catch(()=>null);
    if(pv) partnerHtml=`<div class="card"><h2>${esc(ME.partner.name)}'s care</h2>
      ${pv.sharing==='private'?`<p>${esc(pv.note)}</p>`
      :`<p>Next expected: <b>${esc(pv.nextExpected||'—')}</b> <span class="muted">(${esc(pv.estimateNote)})</span></p>
        ${pv.reminder?`<p>🌙 ${esc(pv.reminder)}</p>`:''}`}</div>`; }
  $('#app').innerHTML=header()+`<div class="card"><h2>My cycle 🌙</h2>
  <p class="muted">Private by default. You choose exactly what your partner sees — change it any time.
  ${esc(mine.estimateNote)}</p>
  <label>Period started</label><input id="careDate" type="date">
  <button onclick="logCare()">Log start</button>
  <p>${mine.logs.map(l=>`• ${esc(l.start_date)} <button class="small" onclick="deleteCareLog(${l.id})">delete</button>`).join('<br>')||'No logs yet.'}</p>
  ${mine.predictions.length?`<p>Next expected (estimate): <b>${mine.predictions.map(esc).join(' · ')}</b></p>`:''}
  <label>What my partner sees</label>
  <select id="sharing">
    <option value="private" ${mine.settings.sharing==='private'?'selected':''}>Nothing (private)</option>
    <option value="dates" ${mine.settings.sharing==='dates'?'selected':''}>Next expected date only</option>
    <option value="reminders" ${mine.settings.sharing==='reminders'?'selected':''}>Date + gentle reminders for them</option></select>
  <div class="row"><div><label>Cycle length (days)</label><input id="cycleLen" type="number" value="${mine.settings.cycle_len}"></div>
  <div><label>Period length</label><input id="periodLen" type="number" value="${mine.settings.period_len}"></div></div>
  <button onclick="saveCare()">Save sharing</button></div>${partnerHtml}`; }
window.logCare=async()=>{ try{ await post('/api/care/log',{start_date:$('#careDate').value}); render(); }catch(e){ toast(e.message); } };
window.deleteCareLog=async id=>{ if(!confirm('Delete this log?'))return;
  try{ await api(`/api/care/log/${id}`,{method:'DELETE',body:{}}); render(); }catch(e){ toast(e.message); } };
window.saveCare=async()=>{ try{ await api('/api/care/settings',{method:'PATCH',body:{sharing:$('#sharing').value,cycle_len:+$('#cycleLen').value,period_len:+$('#periodLen').value}});
  toast('Saved. Your body, your rules. 🌙'); render(); }catch(e){ toast(e.message); } };

// ---------- Us / Premium / privacy ----------
async function usView(){ const u=ME.user;
  const prem=ME.partner?await api('/api/premium').catch(()=>({gifts:[]})):{gifts:[]};
  const reveal=prem.gifts.find(g=>g.forMe&&g.status==='active'&&g.reveal==='surprise'&&!g.seen);
  const giftRows=prem.gifts.map(g=>`<p class="muted">${g.mine?(g.kind==='gift'?`You gifted ${esc(g.recipientName||partnerName())}`:'You paid for us')
      :`${esc(g.payerName||partnerName())} ${g.kind==='gift'?'gifted you Premium':'paid for you both'}`}
    · ${g.plan} · ${esc(g.currency)} ${g.amount.toLocaleString()} · <b>${esc(g.status.replace('_',' '))}</b>
    ${g.expiresAt?`· until ${new Date(g.expiresAt).toLocaleDateString()}`:''} · renewal: ${esc(g.renewal==='partner_pending'?'asking partner (only if they accept)':g.renewal)}
    ${g.mine&&['pending_payment','active'].includes(g.status)?`<button class="small" onclick="cancelGift(${g.id})">${g.status==='pending_payment'?'Cancel':'Stop renewal'}</button>`:''}
    ${g.forMe&&g.renewal!=='partner'&&g.status==='active'?`<button class="small" onclick="takeOverRenewal(${g.id})">I'll renew it next time ♥</button>`:''}</p>`).join('');
  $('#app').innerHTML=header()+`
  ${reveal?`<div class="card gift-reveal"><div class="seal-sm">À</div><h2>For you, ${esc(u.special_name||u.name)} 💌</h2>
    <p class="big">${esc(reveal.payerName||partnerName())} gifted you Ayanfe Premium ${esc(reveal.plan)}.</p>
    ${reveal.message?`<p class="big">“${esc(reveal.message)}”</p>`:''}
    <p class="muted">Both of you are unlocked${reveal.expiresAt?` until ${new Date(reveal.expiresAt).toLocaleDateString()}`:''}. You were charged nothing — this was a gift.</p>
    <button onclick="seenGift(${reveal.id})">Open our home ♥</button></div>`:''}
  <div class="card"><h2>Us</h2>
  <label>My name</label><input id="pname" value="${esc(u.name)}">
  <label>What my love calls me (special name)</label><input id="pspecial" value="${esc(u.special_name||'')}" placeholder="e.g. My Chosen One">
  ${pickerHtml('prof',u)}
  <p class="muted">${u.city?`Your place: <b>${esc(u.city)}${u.state||u.region?', '+esc(u.state||u.region):''}, ${esc(u.country||'')}</b> · ${esc(u.tz)} · ${esc(u.currency)}${u.customLocation?' · manual (no kilometres until you pick country/state/city)':''}<br>`:''}
  Not listed, or moved? <a href="#" onclick="event.preventDefault();toggleManual('prof')">Type your location manually</a></p>
  ${manualLocHtml('prof',u)}
  <label>Relationship start date</label><input id="pstart" type="date" value="${esc(ME.couple?.start_date||'')}">
  <button onclick="saveProfile()">Save</button></div>
  <div class="card"><h2>Ayanfe Premium <span class="gold">✦</span></h2>
  <p><b>₦1,000/month</b> or <b>₦10,000/year</b> — one pays, both unlock. Pay for you both, or gift it to ${esc(partnerName())}.</p>
  <p class="muted">Unlimited goals, unlimited letters &amp; templates, all games as they land, city date library, themes.
  Free stays genuinely fun: Ludo, daily question, letters, 3 goals. Safety, privacy, export and unlink are never paywalled.</p>
  <p>${u.premium?`<span class="pill">Premium active ✦${u.premiumUntil?' until '+new Date(u.premiumUntil).toLocaleDateString():''}</span>`:'<span class="pill">Free plan</span>'}</p>
  <label>Who is this for?</label>
  <div class="row"><label class="choice"><input type="radio" name="paymode" value="us" checked> Pay for us</label>
  <label class="choice"><input type="radio" name="paymode" value="gift"> Gift Premium to ${esc(partnerName())} 💌</label></div>
  <div id="giftFields">
  <label>Gift message (optional)</label><textarea id="giftMsg" rows="2" maxlength="500" placeholder="For the one I chose — this year is ours."></textarea>
  <div class="row"><div><label>Reveal</label><select id="giftReveal">
    <option value="surprise">Surprise letter reveal 💌</option><option value="quiet">Quiet — just unlock us</option></select></div>
  <div><label>When it ends</label><select id="giftRenewal">
    <option value="payer">I renew it</option><option value="none">One period only, no renewal</option>
    <option value="partner">Ask ${esc(partnerName())} to take over (only if they accept)</option></select></div></div></div>
  <div class="row"><button onclick="checkout('monthly')">₦1,000 / month</button>
  <button onclick="checkout('yearly')">₦10,000 / year</button></div>
  <p class="muted">A gift is one payment for the period you choose. ${esc(partnerName())} is never charged, and renewal only moves to them if they personally accept it. Cancel stops renewal; time already paid for runs to its expiry. Refunds follow the payment provider/store policy.</p>
  ${giftRows?`<h3>Payments &amp; gifts</h3>${giftRows}`:''}</div>
  <div class="card"><h2>Privacy</h2>
  <p class="muted">City-level location only, no GPS tracking, care data private by default, nothing sold, no ads in your home.</p>
  <button class="small" onclick="enableNotifications()">Turn on notifications 🔔</button>
  <button class="small" onclick="location.href='/api/export'">Export my data</button>
  ${ME.partner?`<button class="small" onclick="unlink()">Unlink partner</button>`:''}
  <button class="small" onclick="deleteAccount()">Delete my account</button>
  <button class="small" onclick="logout()">Log out</button></div>`;
  initPicker('prof',u); if(u.customLocation) toggleManual('prof');
  if(!ME.partner){ const keep=$('#app').innerHTML; needPartner();
    $('#app').innerHTML+='<div class="dark">'+keep+'</div>'; } }
window.saveProfile=async()=>{ try{ const loc=readLoc('prof');
  if(!loc) throw new Error('Pick your country, then state, then city — or type your location manually.');
  await api('/api/profile',{method:'PATCH',body:{name:$('#pname').value,special_name:$('#pspecial').value,...loc}});
  if(ME.couple) await api('/api/couple',{method:'PATCH',body:{start_date:$('#pstart').value||null}});
  ME=await api('/api/me'); toast('Saved ♥'); render(); }catch(e){ toast(e.message); } };
window.checkout=async plan=>{ const mode=document.querySelector('input[name=paymode]:checked')?.value||'us';
  try{ const d=await post('/api/premium/checkout',{plan,mode,message:$('#giftMsg')?.value||'',
    reveal:$('#giftReveal')?.value,renewal:$('#giftRenewal')?.value});
    toast(d.note||'Premium is on its way ♥'); ME=await api('/api/me'); render(); }
  catch(e){ toast(e.message); render(); } };
window.cancelGift=async id=>{ try{ await post(`/api/premium/gifts/${id}/cancel`);
  toast('Done. Paid time runs to its expiry; nothing renews.'); render(); }catch(e){ toast(e.message); } };
window.seenGift=async id=>{ try{ await post(`/api/premium/gifts/${id}/seen`); render(); }catch(e){ toast(e.message); } };
window.takeOverRenewal=async id=>{ if(!confirm('Take over renewing Premium next time? You will only be charged when you pay then — nothing today.'))return;
  try{ await post(`/api/premium/gifts/${id}/renewal`,{renewal:'partner'});
  toast('Noted, with love. You renew next time ♥'); render(); }catch(e){ toast(e.message); } };
window.unlink=async()=>{ if(prompt('Type UNLINK to disconnect from your partner. Shared couple data is deleted.')!=='UNLINK')return;
  try{ await post('/api/couple/unlink',{confirm:'UNLINK'}); ME=await api('/api/me'); render(); }catch(e){ toast(e.message); } };
window.deleteAccount=async()=>{ if(prompt('Type DELETE to permanently delete your account and data.')!=='DELETE')return;
  try{ await api('/api/account',{method:'DELETE',body:{confirm:'DELETE'}}); location.reload(); }catch(e){ toast(e.message); } };
window.logout=async()=>{ try{ await post('/api/logout'); }catch{} location.reload(); };
// Push: subscription is stored server-side now; sending switches on when
// FCM/VAPID keys land in launch week (server says so honestly via config).
window.enableNotifications=async()=>{ try{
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
  }catch(e){ toast(e.message); } };

boot().catch(e=>{ $('#app').innerHTML='<div class="card">Could not load Ayanfe. '+esc(e.message)+'</div>'; });
