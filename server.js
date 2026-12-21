// Ayanfe MVP v1 — zero-dependency Node server (http + node:sqlite + crypto).
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { openDb } = require('./lib/db');
const Ludo = require('./lib/ludo');
const C = require('./lib/content');

const PORT = process.env.PORT || 4173;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'ayanfe.db');
if (process.env.DATABASE_URL && !process.env.DB_FILE)
  console.warn('[ayanfe] DATABASE_URL set: this MVP build runs SQLite; see README for the Postgres swap. Continuing with SQLite file.');
const db = openDb(DB_FILE);
if (process.env.SEED_DEMO === '1') {
  try { if (require('./lib/seed').seedDemo(db)) console.log('[ayanfe] demo couple seeded (SEED_DEMO=1)'); }
  catch (e) { console.error('[ayanfe] demo seed failed:', e.message); }
}
const PUB = path.join(__dirname, 'public');

// ---------- helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const rand = (n=24) => crypto.randomBytes(n).toString('base64url');
function hashPass(p){ const salt=crypto.randomBytes(16).toString('hex');
  return salt+':'+crypto.scryptSync(p,salt,64).toString('hex'); }
function checkPass(p,stored){ const [salt,h]=stored.split(':');
  return crypto.timingSafeEqual(Buffer.from(h,'hex'), crypto.scryptSync(p,salt,64)); }
function json(res,code,obj,headers={}){ const b=JSON.stringify(obj);
  res.writeHead(code,{'Content-Type':'application/json',...headers}); res.end(b); }
function readBody(req){ return new Promise((resolve,reject)=>{ let d='';
  req.on('data',c=>{ d+=c; if(d.length>1e6) reject(new Error('too large')); });
  req.on('end',()=>{ if(!d) return resolve({});
    if((req.headers['content-type']||'').includes('application/x-www-form-urlencoded'))
      return resolve(Object.fromEntries(new URLSearchParams(d)));
    try{ resolve(JSON.parse(d)); }catch{ reject(new Error('bad json')); } }); }); }
function cookies(req){ return Object.fromEntries((req.headers.cookie||'').split(';').map(s=>s.trim().split(/=(.*)/s).slice(0,2)).filter(x=>x[0])); }
function sessionUser(req){ const t=cookies(req).ay_session; if(!t) return null;
  const s=db.prepare('SELECT * FROM sessions WHERE token_hash=? AND expires>?').get(sha(t),new Date().toISOString());
  if(!s) return null;
  const u=db.prepare('SELECT * FROM users WHERE id=?').get(s.user_id);
  return u?{...u,_csrf:s.csrf}:null; }
function startSession(res,userId,req){ const t=rand(32), csrf=rand(24);
  const exp=new Date(Date.now()+30*864e5).toISOString();
  db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(sha(t),userId,csrf,exp);
  const secure = (process.env.NODE_ENV==='production' || req?.headers['x-forwarded-proto']==='https') ? '; Secure' : '';
  res.setHeader('Set-Cookie',[
    `ay_session=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30*86400}${secure}`,
    `ay_csrf=${csrf}; Path=/; SameSite=Lax; Max-Age=${30*86400}${secure}`]); }
const PLANS={monthly:{id:'monthly',label:'Premium monthly',amount:1000,currency:'NGN',per:'month',days:30},
  yearly:{id:'yearly',label:'Premium yearly',amount:10000,currency:'NGN',per:'year',days:365}};
function premiumUntilFor(u){ if(!u) return null; let until=u.premium_until||null;
  const partner=u.couple_id?db.prepare('SELECT premium_until FROM users WHERE couple_id=? AND id<>?').get(u.couple_id,u.id):null;
  if(partner?.premium_until&&(!until||partner.premium_until>until)) until=partner.premium_until;
  if(u.couple_id){ const g=db.prepare("SELECT MAX(expires_at) e FROM premium_gifts WHERE couple_id=? AND status='active'").get(u.couple_id);
    if(g?.e&&(!until||g.e>until)) until=g.e; }
  return until; }
const pubUser = u => { if(!u) return null; const until=premiumUntilFor(u);
  return {id:u.id,email:u.email,name:u.name,city:u.city,region:u.region||null,country:u.country,tz:u.tz,
  currency:u.currency||'NGN',customLocation:u.lat==null&&!!u.city,hasCoords:u.lat!=null&&u.lon!=null,
  special_name:u.special_name,couple_id:u.couple_id,premiumUntil:until,
  premium:!!(until&&until>new Date().toISOString())}; };
function validTz(tz){ if(!tz||typeof tz!=='string'||tz.length>64) return false;
  try{ new Intl.DateTimeFormat('en',{timeZone:tz}); return true; }catch{ return false; } }
function validCurrency(c){ if(!/^[A-Z]{3}$/.test(c||'')) return false;
  try{ const all=Intl.supportedValuesOf&&Intl.supportedValuesOf('currency');
    return all?all.includes(c):true; }catch{ return true; } }
// Manual location: free-text city/country/region + IANA tz + currency. Coordinates
// only when the city matches the built-in list exactly — never invented.
function parseLocation(body,fallback={}){ const city=String(body.city??fallback.city??'').trim().slice(0,80);
  const known=C.CITIES.find(x=>x.city.toLowerCase()===city.toLowerCase()&&
    (!body.country||x.country.toLowerCase()===String(body.country).trim().toLowerCase()));
  const manual=body.manualLocation===true||body.manual_location===true;
  if(manual||!known){ const country=String(body.country??fallback.country??'').trim().slice(0,80);
    const region=String(body.region??fallback.region??'').trim().slice(0,80)||null;
    const tz=body.tz||fallback.tz||'Africa/Lagos';
    const currency=String(body.currency||fallback.currency||'NGN').toUpperCase();
    if(!city) return {error:'Type your city — anywhere in the world is fine.'};
    if(!country) return {error:'Type your country too, so dates and prices make sense where you are.'};
    if(!validTz(tz)) return {error:'Pick a valid time zone (like Africa/Lagos or America/Toronto).'};
    if(!validCurrency(currency)) return {error:'Pick a valid currency code (like NGN, GBP or USD).'};
    // keep coords only if this manual entry is exactly the known city
    const keep=known&&city===known.city;
    return {city,country,region,tz,currency,lat:keep?known.lat:null,lon:keep?known.lon:null,custom:!keep}; }
  return {city:known.city,country:known.country,region:body.region?String(body.region).slice(0,80):(fallback.region||null),
    tz:known.tz,currency:String(body.currency||fallback.currency||'NGN').toUpperCase(),
    lat:known.lat,lon:known.lon,custom:false}; }
function partnerOf(u){ if(!u.couple_id) return null;
  return db.prepare('SELECT * FROM users WHERE couple_id=? AND id<>?').get(u.couple_id,u.id)||null; }
function dayInTz(tz){ try{ return new Intl.DateTimeFormat('en-CA',{timeZone:tz||'UTC'}).format(new Date()); }
  catch{ return new Date().toISOString().slice(0,10); } }
const loginAttempts = new Map();
function rateLimited(key){ const now=Date.now(); const arr=(loginAttempts.get(key)||[]).filter(t=>now-t<15*60e3);
  loginAttempts.set(key,arr); return arr.length>=10; }

// ---------- letter public page (viral loop, no account needed) ----------
function letterPage(letter, done=false){
  const qs=JSON.parse(letter.questions);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(letter.title)} — Ayanfe</title>
<meta property="og:title" content="${esc(letter.title)} 💌"><meta property="og:description" content="Someone chose you. Open your letter.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Outfit:wght@400;500;600&display=swap" rel="stylesheet">
<style>body{margin:0;background:#2b0f1c;color:#f7ead9;font-family:Outfit,sans-serif;min-height:100vh}
.wrap{max-width:560px;margin:0 auto;padding:28px 18px 60px}.card{background:#fff8ec;color:#3d1428;border-radius:22px;padding:34px 26px;box-shadow:0 24px 60px #0008;position:relative}
.seal{width:74px;height:74px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#a63d5e,#6d1f3c 70%);color:#f3d9a4;display:grid;place-items:center;font-family:'Cormorant Garamond',serif;font-size:34px;margin:-64px auto 14px;border:3px solid #d9a441;box-shadow:0 8px 20px #0006}
h1{font-family:'Cormorant Garamond',serif;font-size:40px;margin:.1em 0;text-align:center}
.intro{text-align:center;font-style:italic;font-family:'Cormorant Garamond',serif;font-size:21px;color:#7a4059}
.body{white-space:pre-wrap;line-height:1.65}label{display:block;font-weight:600;margin:20px 0 6px}
textarea,input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #e3cdb4;border-radius:12px;font:inherit;background:#fff}
button{width:100%;margin-top:24px;padding:15px;border:0;border-radius:999px;background:#6d1f3c;color:#f7ead9;font:600 17px Outfit;cursor:pointer}
.foot{text-align:center;opacity:.75;font-size:13px;margin-top:22px}.gold{color:#d9a441}</style></head>
<body><div class="wrap"><div style="height:44px"></div><div class="card"><div class="seal">À</div>
<h1>${esc(letter.title)}</h1><p class="intro">${esc(letter.intro||'')}</p>
${letter.body?`<p class="body">${esc(letter.body)}</p>`:''}
${done?`<p class="intro">Sealed and sent back with love. 💌<br>They will see your answers inside Ayanfe.</p>`
:`<form method="post" action="/l/${esc(letter.slug)}/answer">
<label>Your name</label><input name="from_name" maxlength="60" placeholder="So they know it's you">
${qs.map((q,i)=>`<label>${esc(q)}</label><textarea name="a${i}" rows="3" maxlength="2000" required></textarea>`).join('')}
<button>Seal it &amp; send it back 💌</button></form>`}
</div><p class="foot">Made with <span class="gold">Ayanfe</span> — for the one you chose.</p></div></body></html>`;
}

// ---------- API ----------
async function api(req,res,url){
  const p=url.pathname, m=req.method;
  const body = ['POST','PATCH','PUT','DELETE'].includes(m) ? await readBody(req).catch(e=>({__err:e.message})) : {};
  if(body.__err) return json(res,400,{error:body.__err});
  if((p==='/api/health')&&m==='GET'){ try{ db.prepare('SELECT 1').get();
      return json(res,200,{ok:true,service:'ayanfe',env:process.env.NODE_ENV||'development',time:new Date().toISOString()}); }
    catch(e){ return json(res,503,{ok:false,error:'db unavailable'}); } }
  const user=sessionUser(req);
  const needAuth=()=>{ if(!user){ json(res,401,{error:'Please log in.'}); return false; }
    if(m!=='GET' && req.headers['x-csrf']!==user._csrf){ json(res,403,{error:'CSRF check failed — refresh and try again.'}); return false; }
    return true; };
  const needCouple=()=>{ if(!needAuth()) return false;
    if(!user.couple_id||!partnerOf(user)){ json(res,409,{error:'Connect with your partner first (Us tab).'}); return false; } return true; };

  if(p==='/api/meta'&&m==='GET') return json(res,200,{cities:C.CITIES,categories:C.GOAL_CATEGORIES,
    goalTemplates:C.GOAL_TEMPLATES,letterTemplates:C.LETTER_TEMPLATES,dateJar:C.DATE_JAR,
    plans:Object.values(PLANS),romanticLines:C.ROMANTIC_LINES,gameStakes:C.GAME_STAKES,
    gift:{modes:['us','gift'],reveals:['surprise','quiet'],renewals:['payer','partner','none'],
      rules:'One pays, both unlock. A gift is one payment for the chosen period — your partner is never charged. '+
        'Renewal stays with the payer unless your partner personally accepts taking it over. '+
        'Cancel stops renewal; Premium already paid for runs to its expiry. Refunds follow the payment provider/store policy.'},
    location:{manual:true,note:'Pick a listed city or type your own city, country and region, with your time zone and currency. '+
      'Distance in km is shown only when both places have known coordinates — never estimated.'}});

  if(p==='/api/register'&&m==='POST'){
    const {name,email,password}=body;
    if(!name||!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email||'')||(password||'').length<8)
      return json(res,400,{error:'Name, a valid email and a password of 8+ characters, please.'});
    const loc=body.city?parseLocation(body):{city:null,country:null,region:null,tz:'Africa/Lagos',currency:'NGN',lat:null,lon:null};
    if(loc.error) return json(res,400,{error:loc.error});
    try{ const r=db.prepare('INSERT INTO users(email,name,pass,city,region,country,tz,lat,lon,currency) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(email.toLowerCase(),name.trim(),hashPass(password),loc.city,loc.region,loc.country,loc.tz,loc.lat,loc.lon,loc.currency);
      startSession(res,r.lastInsertRowid,req);
      return json(res,201,{user:pubUser(db.prepare('SELECT * FROM users WHERE id=?').get(r.lastInsertRowid))});
    }catch(e){ if(/UNIQUE/.test(e.message)) return json(res,409,{error:'That email already has an account — log in.'}); throw e; } }

  if(p==='/api/login'&&m==='POST'){
    const key=(req.socket.remoteAddress||'')+':'+(body.email||'').toLowerCase();
    if(rateLimited(key)) return json(res,429,{error:'Too many attempts. Wait 15 minutes, love.'});
    const u=db.prepare('SELECT * FROM users WHERE email=?').get((body.email||'').toLowerCase());
    if(!u||!checkPass(body.password||'',u.pass)){ loginAttempts.get(key).push(Date.now());
      return json(res,401,{error:'Email or password not right.'}); }
    loginAttempts.delete(key); startSession(res,u.id,req);
    return json(res,200,{user:pubUser(u)}); }

  if(p==='/api/logout'&&m==='POST'){ if(!needAuth())return;
    db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(cookies(req).ay_session||''));
    res.setHeader('Set-Cookie',['ay_session=; Path=/; Max-Age=0','ay_csrf=; Path=/; Max-Age=0']);
    return json(res,200,{ok:true}); }

  if(p==='/api/me'&&m==='GET'){ if(!user) return json(res,200,{user:null});
    const partner=partnerOf(user);
    const couple=user.couple_id?db.prepare('SELECT * FROM couples WHERE id=?').get(user.couple_id):null;
    const days=couple?.start_date?Math.max(0,Math.floor((Date.now()-new Date(couple.start_date))/864e5)):null;
    const dist=(partner&&user.lat!=null&&partner.lat!=null)?C.distanceKm(user,partner):null;
    return json(res,200,{user:pubUser(user),partner:pubUser(partner),couple,daysTogether:days,distanceKm:dist,
      distanceNote:dist!=null?null:(partner?'Distance hidden: one of you typed a manual location without known coordinates. Both clocks still work — Ayanfe never invents kilometres.':null)}); }

  if(p==='/api/profile'&&m==='PATCH'){ if(!needAuth())return;
    const loc=parseLocation(body,user);
    if(loc.error) return json(res,400,{error:loc.error});
    db.prepare('UPDATE users SET name=COALESCE(?,name),special_name=?,city=?,region=?,country=?,tz=?,lat=?,lon=?,currency=? WHERE id=?')
      .run(body.name||null,body.special_name??user.special_name,loc.city,loc.region,loc.country,loc.tz,loc.lat,loc.lon,loc.currency,user.id);
    return json(res,200,{user:pubUser(db.prepare('SELECT * FROM users WHERE id=?').get(user.id))}); }

  // --- couple connect ---
  if(p==='/api/couple/invite'&&m==='POST'){ if(!needAuth())return;
    if(partnerOf(user)) return json(res,409,{error:'You already have your one person connected.'});
    const code=rand(6).replace(/[-_]/g,'').slice(0,8).toUpperCase();
    db.prepare('INSERT INTO invites(code,from_user) VALUES(?,?)').run(code,user.id);
    return json(res,201,{code,link:`/?invite=${code}`}); }
  if(p==='/api/couple/accept'&&m==='POST'){ if(!needAuth())return;
    if(partnerOf(user)) return json(res,409,{error:'You already have your one person connected.'});
    const inv=db.prepare('SELECT * FROM invites WHERE code=? AND used_by IS NULL').get((body.code||'').trim().toUpperCase());
    if(!inv) return json(res,404,{error:'That invite code is not valid (or already used).'});
    if(inv.from_user===user.id) return json(res,400,{error:'That is your own code — send it to your love.'});
    const other=db.prepare('SELECT * FROM users WHERE id=?').get(inv.from_user);
    if(partnerOf(other)) return json(res,409,{error:'They are already connected to someone.'});
    const cid=db.prepare('INSERT INTO couples(start_date) VALUES(?)').run(body.start_date||null).lastInsertRowid;
    db.prepare('UPDATE users SET couple_id=? WHERE id IN (?,?)').run(cid,user.id,other.id);
    db.prepare('UPDATE invites SET used_by=? WHERE code=?').run(user.id,inv.code);
    return json(res,200,{ok:true,partner:pubUser(other)}); }
  if(p==='/api/couple'&&m==='PATCH'){ if(!needCouple())return;
    db.prepare('UPDATE couples SET start_date=? WHERE id=?').run(body.start_date||null,user.couple_id);
    return json(res,200,{ok:true}); }
  if(p==='/api/couple/unlink'&&m==='POST'){ if(!needAuth())return;
    if(body.confirm!=='UNLINK') return json(res,400,{error:'Type UNLINK to confirm.'});
    if(user.couple_id){ db.prepare('UPDATE users SET couple_id=NULL WHERE couple_id=?').run(user.couple_id);
      db.prepare('DELETE FROM couples WHERE id=?').run(user.couple_id); }
    return json(res,200,{ok:true,note:'Unlinked. Shared couple data stays deleted with the couple record; your own account and letters remain.'}); }

  // --- today ---
  if(p==='/api/today'&&m==='GET'){ if(!needCouple())return;
    const day=dayInTz(user.tz);
    const idx=parseInt(sha(user.couple_id+day).slice(0,8),16)%C.QUESTIONS.length;
    const rows=db.prepare('SELECT * FROM daily_answers WHERE couple_id=? AND day=?').all(user.couple_id,day);
    const mine=rows.find(r=>r.user_id===user.id), theirs=rows.find(r=>r.user_id!==user.id);
    // streak: consecutive days (ending today or yesterday) where both answered
    let streak=0; const d=new Date(day+'T12:00:00Z');
    for(let i=0;i<365;i++){ const ds=d.toISOString().slice(0,10);
      const n=db.prepare('SELECT COUNT(DISTINCT user_id) n FROM daily_answers WHERE couple_id=? AND day=?').get(user.couple_id,ds).n;
      if(n>=2) streak++; else if(i>0) break; d.setUTCDate(d.getUTCDate()-1); }
    return json(res,200,{day,question:C.QUESTIONS[idx],myAnswer:mine?.answer||null,
      partnerAnswered:!!theirs,partnerAnswer:(mine&&theirs)?theirs.answer:null,streak}); }
  if(p==='/api/today/answer'&&m==='POST'){ if(!needCouple())return;
    if(!body.answer?.trim()) return json(res,400,{error:'Write something, even one line.'});
    const day=dayInTz(user.tz);
    const idx=parseInt(sha(user.couple_id+day).slice(0,8),16)%C.QUESTIONS.length;
    db.prepare('INSERT INTO daily_answers(couple_id,user_id,day,question,answer) VALUES(?,?,?,?,?) ON CONFLICT(couple_id,user_id,day) DO UPDATE SET answer=excluded.answer')
      .run(user.couple_id,user.id,day,C.QUESTIONS[idx],body.answer.trim());
    return json(res,200,{ok:true}); }

  // --- goals ---
  if(p==='/api/goals'&&m==='GET'){ if(!needCouple())return;
    const goals=db.prepare('SELECT * FROM goals WHERE couple_id=? ORDER BY id DESC').all(user.couple_id);
    for(const g of goals) g.checkins=db.prepare('SELECT * FROM goal_checkins WHERE goal_id=? ORDER BY id DESC LIMIT 10').all(g.id);
    const reviews=db.prepare('SELECT * FROM weekly_reviews WHERE couple_id=? ORDER BY id DESC LIMIT 8').all(user.couple_id);
    return json(res,200,{goals,reviews}); }
  if(p==='/api/goals'&&m==='POST'){ if(!needCouple())return;
    if(!body.title?.trim()) return json(res,400,{error:'Give the goal a title.'});
    const active=db.prepare('SELECT COUNT(*) n FROM goals WHERE couple_id=? AND done=0').get(user.couple_id).n;
    if(active>=3&&!pubUser(user).premium) return json(res,402,{error:'Free keeps 3 active goals. Premium unlocks unlimited goals.',premium:true});
    const id=db.prepare('INSERT INTO goals(couple_id,category,title,target,created_by) VALUES(?,?,?,?,?)')
      .run(user.couple_id,C.GOAL_CATEGORIES.includes(body.category)?body.category:'communication',body.title.trim(),body.target||null,user.id).lastInsertRowid;
    return json(res,201,{id}); }
  const gm=p.match(/^\/api\/goals\/(\d+)\/(checkin|done)$/);
  if(gm&&m==='POST'){ if(!needCouple())return;
    const g=db.prepare('SELECT * FROM goals WHERE id=? AND couple_id=?').get(+gm[1],user.couple_id);
    if(!g) return json(res,404,{error:'Goal not found.'});
    if(gm[2]==='done'){ db.prepare('UPDATE goals SET done=1 WHERE id=?').run(g.id); return json(res,200,{ok:true}); }
    const prog=Math.max(0,Math.min(100,+body.progress||0));
    db.prepare('INSERT INTO goal_checkins(goal_id,user_id,progress,note) VALUES(?,?,?,?)').run(g.id,user.id,prog,body.note||null);
    return json(res,201,{ok:true}); }
  if(p==='/api/weekly-review'&&m==='POST'){ if(!needCouple())return;
    db.prepare('INSERT INTO weekly_reviews(couple_id,user_id,grateful,hard,hopeful) VALUES(?,?,?,?,?)')
      .run(user.couple_id,user.id,body.grateful||null,body.hard||null,body.hopeful||null);
    return json(res,201,{ok:true}); }

  // --- dates ---
  if(p==='/api/dates'&&m==='GET'){ if(!needCouple())return;
    return json(res,200,{plans:db.prepare('SELECT * FROM date_plans WHERE couple_id=? ORDER BY when_at').all(user.couple_id),
      jar:C.DATE_JAR[Math.floor(Math.random()*C.DATE_JAR.length)]}); }
  if(p==='/api/dates'&&m==='POST'){ if(!needCouple())return;
    if(!body.title?.trim()) return json(res,400,{error:'Name the date.'});
    const id=db.prepare('INSERT INTO date_plans(couple_id,title,place,when_at,budget,currency,note,created_by) VALUES(?,?,?,?,?,?,?,?)')
      .run(user.couple_id,body.title.trim(),body.place||null,body.when_at||null,+body.budget||null,body.currency||'NGN',body.note||null,user.id).lastInsertRowid;
    return json(res,201,{id}); }

  // --- letters ---
  if(p==='/api/letters'&&m==='GET'){ if(!needAuth())return;
    const letters=db.prepare('SELECT * FROM letters WHERE creator_id=? ORDER BY id DESC').all(user.id);
    for(const l of letters){ l.questions=JSON.parse(l.questions);
      l.answers=db.prepare('SELECT * FROM letter_answers WHERE letter_id=? ORDER BY id DESC').all(l.id)
        .map(a=>({...a,answers:JSON.parse(a.answers)})); l.link=`/l/${l.slug}`; }
    return json(res,200,{letters}); }
  if(p==='/api/letters'&&m==='POST'){ if(!needAuth())return;
    const t=C.LETTER_TEMPLATES[body.template]||C.LETTER_TEMPLATES['just-because'];
    const questions=(Array.isArray(body.questions)&&body.questions.filter(q=>q.trim()).length)
      ? body.questions.filter(q=>q.trim()).slice(0,6) : t.questions;
    const slug=rand(9);
    db.prepare('INSERT INTO letters(slug,creator_id,template,title,intro,body,questions) VALUES(?,?,?,?,?,?,?)')
      .run(slug,user.id,body.template||'just-because',(body.title||t.title).slice(0,120),body.intro||t.intro,body.body||null,JSON.stringify(questions));
    return json(res,201,{slug,link:`/l/${slug}`}); }

  // --- ludo: romantic, not normal ---
  const currentGame=()=>db.prepare('SELECT * FROM ludo_games WHERE couple_id=? ORDER BY id DESC LIMIT 1').get(user.couple_id);
  const scoreOf=s=>({home:s.pieces.map(ps=>ps.filter(x=>x===56).length),
    progress:s.pieces.map(ps=>ps.reduce((a,x)=>a+Math.max(0,x),0))});
  const gameView=g=>{ if(!g) return null; const s=JSON.parse(g.state);
    const messages=JSON.parse(g.taunts||'[]');
    return {id:g.id,p0:g.p0,p1:g.p1,state:s,messages,taunts:messages,
      stake:g.stake||null,status:g.status||(s.winner!==null?'finished':'playing'),
      winnerId:g.winner_id||(s.winner!==null?(s.winner===0?g.p0:g.p1):null),
      score:g.score?JSON.parse(g.score):scoreOf(s),moments:JSON.parse(g.moments||'[]'),
      finishedAt:g.finished_at||null,rematchOf:g.rematch_of||null,
      rematch:g.rematch_by?{requestedBy:g.rematch_by,stake:g.rematch_stake||g.stake||null,
        loserFirst:g.rematch_loser_first!==0}:null,
      myPlayer:user.id===g.p0?0:1,legalMoves:s.dice!=null&&s.turn===(user.id===g.p0?0:1)?Ludo.legalMoves(s,s.turn,s.dice):[]}; };
  const nameOf=id=>{ const u=db.prepare('SELECT name,special_name FROM users WHERE id=?').get(id);
    return u?.special_name||u?.name||'Your love'; };
  if(p==='/api/ludo/current'&&m==='GET'){ if(!needCouple())return;
    return json(res,200,{game:gameView(currentGame())}); }
  if(p==='/api/ludo/history'&&m==='GET'){ if(!needCouple())return;
    const rows=db.prepare("SELECT * FROM ludo_games WHERE couple_id=? AND (status='finished' OR winner_id IS NOT NULL) ORDER BY id DESC").all(user.couple_id);
    const partner=partnerOf(user);
    const games=rows.map(g=>{ const v=gameView(g);
      return {id:g.id,winnerId:v.winnerId,winnerName:nameOf(v.winnerId),iWon:v.winnerId===user.id,
        stake:v.stake,score:v.score,moments:v.moments,finishedAt:v.finishedAt,rematchOf:v.rematchOf,
        messages:v.messages.slice(-3)}; });
    const wins={[user.id]:games.filter(g=>g.winnerId===user.id).length,
      [partner.id]:games.filter(g=>g.winnerId===partner.id).length};
    let streak=0,streakWho=null;
    for(const g of games){ if(streakWho===null){streakWho=g.winnerId;streak=1;}
      else if(g.winnerId===streakWho) streak++; else break; }
    const allMoments=games.flatMap(g=>g.moments.map(mo=>({...mo,gameId:g.id})));
    return json(res,200,{games,played:games.length,wins,
      winStreak:streak?{who:streakWho,whoName:nameOf(streakWho),count:streak}:null,
      bestMoments:{captures:allMoments.filter(mo=>mo.type==='capture').length,
        latest:allMoments.slice(-5)},
      memories:db.prepare('SELECT * FROM memories WHERE couple_id=? ORDER BY id DESC LIMIT 20').all(user.couple_id)}); }
  if(p==='/api/memories'&&m==='GET'){ if(!needCouple())return;
    return json(res,200,{memories:db.prepare('SELECT * FROM memories WHERE couple_id=? ORDER BY id DESC').all(user.couple_id)}); }
  if(p==='/api/ludo'&&m==='POST'){ if(!needCouple())return;
    const partner=partnerOf(user);
    const stake=String(body.stake||'').trim().slice(0,140)||null;
    const id=db.prepare("INSERT INTO ludo_games(couple_id,p0,p1,state,stake,status) VALUES(?,?,?,?,?,'playing')")
      .run(user.couple_id,user.id,partner.id,JSON.stringify(Ludo.newGame()),stake).lastInsertRowid;
    return json(res,201,{game:gameView(db.prepare('SELECT * FROM ludo_games WHERE id=?').get(id))}); }
  if(p==='/api/ludo/rematch'&&m==='POST'){ if(!needCouple())return;
    const g=currentGame(); if(!g) return json(res,404,{error:'No game yet — start one.'});
    const s=JSON.parse(g.state);
    if(s.winner===null) return json(res,409,{error:'Finish this game first, my love. Then rematch.'});
    if(g.rematch_by&&g.rematch_by!==user.id) return json(res,409,{error:'Your love already asked for a rematch — accept it below.'});
    db.prepare('UPDATE ludo_games SET rematch_by=?,rematch_stake=?,rematch_loser_first=? WHERE id=?')
      .run(user.id,String(body.stake||g.stake||'').trim().slice(0,140)||null,body.loserFirst===false?0:1,g.id);
    return json(res,200,{game:gameView(db.prepare('SELECT * FROM ludo_games WHERE id=?').get(g.id)),
      note:'Rematch asked. It starts when your love accepts — nobody is dragged into a game.'}); }
  if(p==='/api/ludo/rematch/accept'&&m==='POST'){ if(!needCouple())return;
    const g=currentGame(); if(!g||!g.rematch_by) return json(res,409,{error:'No rematch waiting.'});
    if(g.rematch_by===user.id) return json(res,403,{error:'Your love has to accept your rematch — that is the romance of it.'});
    const s=JSON.parse(g.state); const loser=s.winner===null?null:1-s.winner;
    const fresh=Ludo.newGame();
    if(g.rematch_loser_first!==0&&loser!==null) fresh.turn=loser; // loser goes first
    const id=db.prepare("INSERT INTO ludo_games(couple_id,p0,p1,state,stake,status,rematch_of) VALUES(?,?,?,?,?,'playing',?)")
      .run(user.couple_id,g.p0,g.p1,JSON.stringify(fresh),g.rematch_stake||g.stake||null,g.id).lastInsertRowid;
    db.prepare('UPDATE ludo_games SET rematch_by=NULL WHERE id=?').run(g.id);
    return json(res,201,{game:gameView(db.prepare('SELECT * FROM ludo_games WHERE id=?').get(id))}); }
  if(p==='/api/ludo/rematch/decline'&&m==='POST'){ if(!needCouple())return;
    const g=currentGame(); if(g) db.prepare('UPDATE ludo_games SET rematch_by=NULL WHERE id=?').run(g.id);
    return json(res,200,{game:gameView(currentGame()),note:'Rematch declined kindly. The winner keeps bragging rights — for now.'}); }
  if(p==='/api/ludo/save-memory'&&m==='POST'){ if(!needCouple())return;
    const g=currentGame(); if(!g) return json(res,404,{error:'No game to save.'});
    const s=JSON.parse(g.state); if(s.winner===null) return json(res,409,{error:'Finish the game first, then save the memory.'});
    const winnerId=s.winner===0?g.p0:g.p1;
    const title=`Ludo night — ${nameOf(winnerId)} won${g.stake?` (${g.stake})`:''}`;
    const bodyText=String(body.note||'').trim().slice(0,500)||
      `${nameOf(winnerId)} brought all four pieces home. Score ${JSON.stringify(scoreOf(s).home)} pieces home. Still us.`;
    const id=db.prepare("INSERT INTO memories(couple_id,kind,title,body,game_id,created_by) VALUES(?,'game',?,?,?,?)")
      .run(user.couple_id,title,bodyText,g.id,user.id).lastInsertRowid;
    return json(res,201,{memory:db.prepare('SELECT * FROM memories WHERE id=?').get(id)}); }
  if((p==='/api/ludo/roll'||p==='/api/ludo/move'||p==='/api/ludo/taunt'||p==='/api/ludo/line')&&m==='POST'){ if(!needCouple())return;
    const g=currentGame(); if(!g) return json(res,404,{error:'No game yet — start one.'});
    const me=user.id===g.p0?0:1; let s=JSON.parse(g.state);
    try{
      if(p.endsWith('taunt')||p.endsWith('line')){ const messages=JSON.parse(g.taunts||'[]');
        let text=String(body.text||'').trim().slice(0,200), category=body.category||'free';
        if(body.category&&body.index!=null){ const lines=C.ROMANTIC_LINES[body.category];
          if(!lines||!lines[+body.index]) return json(res,400,{error:'Pick one of the romantic lines, or write your own.'});
          text=lines[+body.index]; }
        if(!text) return json(res,400,{error:'Say something sweet first.'});
        messages.push({by:user.special_name||user.name,byId:user.id,text,category,at:new Date().toISOString()});
        db.prepare('UPDATE ludo_games SET taunts=? WHERE id=?').run(JSON.stringify(messages.slice(-50)),g.id);
      } else if(p.endsWith('roll')){ if(s.turn!==me) return json(res,409,{error:"Your love's turn."});
        s=Ludo.roll(s).state;
        db.prepare('UPDATE ludo_games SET state=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(JSON.stringify(s),g.id);
      } else { const before=s.pieces[me][+body.piece];
        const result=Ludo.move(s,me,+body.piece); s=result.state;
        const moments=JSON.parse(g.moments||'[]');
        if(result.captured.length) moments.push({type:'capture',by:user.id,byName:user.special_name||user.name,
          text:`${user.special_name||user.name} captured ${result.captured.length} piece${result.captured.length>1?'s':''} — and already had the heart.`,
          at:new Date().toISOString()});
        if(s.pieces[me][+body.piece]===56&&before!==56) moments.push({type:'home',by:user.id,
          byName:user.special_name||user.name,text:`${user.special_name||user.name} brought a piece home.`,
          at:new Date().toISOString()});
        if(s.winner!==null){ const winnerId=s.winner===0?g.p0:g.p1;
          moments.push({type:'win',by:winnerId,byName:nameOf(winnerId),
            text:`${nameOf(winnerId)} won${g.stake?` — stake: ${g.stake}`:''}.`,at:new Date().toISOString()});
          db.prepare(`UPDATE ludo_games SET state=?,moments=?,status='finished',winner_id=?,score=?,
            finished_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
            .run(JSON.stringify(s),JSON.stringify(moments.slice(-50)),winnerId,JSON.stringify(scoreOf(s)),g.id);
        } else db.prepare('UPDATE ludo_games SET state=?,moments=?,updated_at=CURRENT_TIMESTAMP WHERE id=?')
            .run(JSON.stringify(s),JSON.stringify(moments.slice(-50)),g.id); }
    }catch(e){ return json(res,409,{error:e.message}); }
    return json(res,200,{game:gameView(db.prepare('SELECT * FROM ludo_games WHERE id=?').get(g.id))}); }

  // --- care (default private; partner sees only what is shared) ---
  const careView=(uid)=>{ const set=db.prepare('SELECT * FROM care_settings WHERE user_id=?').get(uid)
      ||{sharing:'private',cycle_len:28,period_len:5};
    const logs=db.prepare('SELECT * FROM care_logs WHERE user_id=? ORDER BY start_date DESC').all(uid);
    let predictions=[];
    if(logs.length){ const last=new Date(logs[0].start_date+'T12:00:00Z');
      for(let i=1;i<=3;i++){ const d=new Date(last); d.setUTCDate(d.getUTCDate()+set.cycle_len*i);
        predictions.push(d.toISOString().slice(0,10)); } }
    return {settings:set,logs,predictions,estimateNote:'Estimate only — bodies vary. Not medical or contraception advice.'}; };
  if(p==='/api/care'&&m==='GET'){ if(!needAuth())return; return json(res,200,careView(user.id)); }
  if(p==='/api/care/log'&&m==='POST'){ if(!needAuth())return;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(body.start_date||'')) return json(res,400,{error:'Pick the start date.'});
    db.prepare('INSERT INTO care_logs(user_id,start_date,note) VALUES(?,?,?)').run(user.id,body.start_date,body.note||null);
    return json(res,201,careView(user.id)); }
  if(p==='/api/care/settings'&&m==='PATCH'){ if(!needAuth())return;
    const sharing=['private','dates','reminders'].includes(body.sharing)?body.sharing:'private';
    db.prepare(`INSERT INTO care_settings(user_id,sharing,cycle_len,period_len) VALUES(?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET sharing=excluded.sharing,cycle_len=excluded.cycle_len,period_len=excluded.period_len`)
      .run(user.id,sharing,Math.max(20,Math.min(45,+body.cycle_len||28)),Math.max(2,Math.min(10,+body.period_len||5)));
    return json(res,200,careView(user.id)); }
  if(p==='/api/care/partner'&&m==='GET'){ if(!needCouple())return;
    const partner=partnerOf(user); const v=careView(partner.id);
    if(v.settings.sharing==='private') return json(res,200,{sharing:'private',note:'Your partner keeps this private. That is respected here.'});
    if(v.settings.sharing==='dates') return json(res,200,{sharing:'dates',nextExpected:v.predictions[0]||null,estimateNote:v.estimateNote});
    return json(res,200,{sharing:'reminders',nextExpected:v.predictions[0]||null,
      reminder:'A gentle week to show up soft: her favourite snack, patience, no big asks.',estimateNote:v.estimateNote}); }

  // --- premium: pay for us, or gift Premium to your partner ---
  // Squad stubbed cleanly, NO fake success. In-app store builds must use Play
  // Billing / Apple IAP for in-app purchase; gift checkout runs on web (Squad
  // in Nigeria) inside store rules — no steering/loophole copy in store apps.
  const giftView=(g,viewer)=>{ const payer=db.prepare('SELECT name,special_name FROM users WHERE id=?').get(g.payer_id);
    const recip=g.recipient_id?db.prepare('SELECT name,special_name FROM users WHERE id=?').get(g.recipient_id):null;
    return {id:g.id,kind:g.kind,plan:g.plan,amount:g.amount,currency:g.currency,
      message:viewer.id===g.payer_id||g.status==='active'?g.message:null,
      reveal:g.reveal,renewal:g.renewal,status:g.status,startsAt:g.starts_at,expiresAt:g.expires_at,
      seen:!!g.seen_at,createdAt:g.created_at,
      payerName:payer?.special_name||payer?.name||null,recipientName:recip?.special_name||recip?.name||null,
      mine:g.payer_id===viewer.id,forMe:g.recipient_id===viewer.id}; };
  if(p==='/api/premium'&&m==='GET'){ if(!needAuth())return;
    const all=db.prepare('SELECT * FROM premium_gifts WHERE payer_id=? OR recipient_id=? ORDER BY id DESC').all(user.id,user.id);
    // A pending surprise stays hidden from the recipient until payment activates it.
    const visible=all.filter(g=>g.payer_id===user.id||g.status==='active'||g.reveal==='quiet');
    return json(res,200,{premium:pubUser(user).premium,premiumUntil:premiumUntilFor(user),
      plans:Object.values(PLANS),romanticLines:C.ROMANTIC_LINES,gameStakes:C.GAME_STAKES,gifts:visible.map(g=>giftView(g,user)),
      paymentsConfigured:!!process.env.SQUAD_SECRET_KEY}); }
  if(p==='/api/premium/checkout'&&m==='POST'){ if(!needAuth())return;
    const plan=PLANS[body.plan]; if(!plan) return json(res,400,{error:'Choose monthly (₦1,000) or yearly (₦10,000).'});
    const mode=body.mode==='gift'?'gift':'us';
    const partner=partnerOf(user);
    if(mode==='gift'&&!partner) return json(res,409,{error:'Connect with your partner first, then you can gift them Premium.'});
    const reveal=body.reveal==='quiet'?'quiet':'surprise';
    const renewal=['payer','partner','none'].includes(body.renewal)?body.renewal:'payer';
    if(renewal==='partner'&&mode!=='gift') return json(res,400,{error:'Partner renewal only applies to a gift — and only if they personally accept it later. Nobody is charged without their own consent.'});
    const message=String(body.message||'').trim().slice(0,500)||null;
    const giftId=db.prepare(`INSERT INTO premium_gifts(couple_id,kind,payer_id,recipient_id,plan,amount,currency,message,reveal,renewal,status,provider)
      VALUES(?,?,?,?,?,?,?,?,?,?,'pending_payment','squad')`)
      .run(user.couple_id||null,mode,user.id,partner?partner.id:null,plan.id,plan.amount,plan.currency,message,reveal,renewal).lastInsertRowid;
    const gift=db.prepare('SELECT * FROM premium_gifts WHERE id=?').get(giftId);
    if(!process.env.SQUAD_SECRET_KEY) return json(res,501,{error:'Payments are not configured yet (SQUAD_SECRET_KEY missing). Nothing was charged and Premium is not active yet — your '+(mode==='gift'?'gift':'payment')+' is saved as pending.',configured:false,gift:giftView(gift,user)});
    // Real Squad init goes here once keys exist (POST https://api-d.squadco.com/transaction/initiate
    // with Bearer SQUAD_SECRET_KEY, amount in kobo: monthly 100000, yearly 1000000,
    // metadata {gift_id, payer_id, recipient_id, plan} so the webhook can activate both partners).
    return json(res,501,{error:'Squad keys present but checkout wiring is pending verification against Squad docs/sandbox. Nothing was charged.',configured:true,gift:giftView(gift,user)}); }
  const giftMatch=p.match(/^\/api\/premium\/gifts\/(\d+)\/(cancel|seen|renewal)$/);
  if(giftMatch&&m==='POST'){ if(!needAuth())return;
    const g=db.prepare('SELECT * FROM premium_gifts WHERE id=?').get(+giftMatch[1]);
    if(!g||(g.payer_id!==user.id&&g.recipient_id!==user.id)) return json(res,404,{error:'Gift not found.'});
    if(giftMatch[2]==='seen'){ if(g.recipient_id!==user.id) return json(res,403,{error:'Only the person who received the gift can open the reveal.'});
      db.prepare('UPDATE premium_gifts SET seen_at=CURRENT_TIMESTAMP WHERE id=?').run(g.id); }
    else if(giftMatch[2]==='cancel'){ if(g.payer_id!==user.id) return json(res,403,{error:'Only the payer can cancel renewal.'});
      if(!['pending_payment','active'].includes(g.status)) return json(res,409,{error:'This gift is already '+g.status+'.'});
      // Pending cancels now; active keeps access to expiry, renewal stops.
      db.prepare("UPDATE premium_gifts SET status=?,renewal='none' WHERE id=?")
        .run(g.status==='pending_payment'?'cancelled':'active',g.id); }
    else { const want=body.renewal;
      if(!['payer','partner','none'].includes(want)) return json(res,400,{error:'Renewal can be payer, partner, or none.'});
      if(want==='partner'&&g.recipient_id!==user.id)
        return json(res,403,{error:'Your partner can only take over renewal by accepting it themselves — nobody is charged without their own consent.'});
      if(want==='payer'&&g.payer_id!==user.id) return json(res,403,{error:'Only the payer can put renewal back on themselves.'});
      if(want==='none'&&g.payer_id!==user.id&&g.recipient_id!==user.id) return json(res,403,{error:'Not yours to change.'});
      db.prepare('UPDATE premium_gifts SET renewal=? WHERE id=?').run(want,g.id); }
    return json(res,200,{gift:giftView(db.prepare('SELECT * FROM premium_gifts WHERE id=?').get(g.id),user)}); }
  if(p==='/api/premium/webhook'&&m==='POST'){
    if(!process.env.SQUAD_WEBHOOK_SECRET) return json(res,501,{error:'Webhook secret not configured.'});
    const sig=req.headers['x-squad-encrypted-body']||'';
    const expect=crypto.createHmac('sha512',process.env.SQUAD_WEBHOOK_SECRET).update(JSON.stringify(body)).digest('hex').toUpperCase();
    if(sig.toUpperCase()!==expect) return json(res,401,{error:'Bad signature.'});
    // Activation only on a verified success event naming a pending gift.
    // Payload shape to re-verify in Squad sandbox before live keys.
    const data=body.data||body; const meta=data.metadata||data.meta||{};
    const giftId=+(meta.gift_id||data.gift_id||0);
    const ok=/success/i.test(String(body.event||data.transaction_status||data.status||''));
    if(ok&&giftId){ const g=db.prepare("SELECT * FROM premium_gifts WHERE id=? AND status='pending_payment'").get(giftId);
      if(g){ const plan=PLANS[g.plan]; const now=new Date();
        const base=g.couple_id?premiumUntilFor(db.prepare('SELECT * FROM users WHERE id=?').get(g.payer_id)):null;
        const start=base&&base>now.toISOString()?new Date(base):now;
        const expires=new Date(start.getTime()+plan.days*864e5).toISOString();
        db.prepare("UPDATE premium_gifts SET status='active',starts_at=?,expires_at=?,paid_at=CURRENT_TIMESTAMP,provider_ref=? WHERE id=?")
          .run(start.toISOString(),expires,String(data.transaction_ref||data.reference||'')||null,g.id);
        if(g.couple_id) db.prepare('UPDATE users SET premium_until=? WHERE couple_id=? AND (premium_until IS NULL OR premium_until<?)')
          .run(expires,g.couple_id,expires);
        else db.prepare('UPDATE users SET premium_until=? WHERE id=?').run(expires,g.payer_id);
        return json(res,200,{ok:true,activated:true,giftId:g.id,expiresAt:expires}); } }
    return json(res,200,{ok:true,activated:false,note:'Signature verified; no pending gift matched this event.'}); }

  // --- cover a date / put money toward a goal (pledge tracking; Ayanfe holds no money) ---
  if(p==='/api/contributions'&&m==='GET'){ if(!needCouple())return;
    return json(res,200,{contributions:db.prepare('SELECT * FROM contributions WHERE couple_id=? ORDER BY id DESC').all(user.couple_id),
      note:'Pledges are tracked here; money moves partner-to-partner outside Ayanfe until a licensed payment partner is live. Ayanfe holds no money.'}); }
  if(p==='/api/contributions'&&m==='POST'){ if(!needCouple())return;
    const kind=body.kind; if(!['date','goal'].includes(kind)) return json(res,400,{error:'Contribute to a date or a goal.'});
    const ref=kind==='date'
      ?db.prepare('SELECT * FROM date_plans WHERE id=? AND couple_id=?').get(+body.ref_id,user.couple_id)
      :db.prepare('SELECT * FROM goals WHERE id=? AND couple_id=?').get(+body.ref_id,user.couple_id);
    if(!ref) return json(res,404,{error:(kind==='date'?'Date':'Goal')+' not found.'});
    const amount=+body.amount; if(!(amount>0)||amount>1e9) return json(res,400,{error:'Enter the amount you are covering.'});
    const currency=String(body.currency||user.currency||'NGN').toUpperCase();
    if(!validCurrency(currency)) return json(res,400,{error:'Pick a valid currency code.'});
    const id=db.prepare('INSERT INTO contributions(couple_id,payer_id,kind,ref_id,amount,currency,note) VALUES(?,?,?,?,?,?,?)')
      .run(user.couple_id,user.id,kind,ref.id,amount,currency,String(body.note||'').slice(0,200)||null).lastInsertRowid;
    return json(res,201,{contribution:db.prepare('SELECT * FROM contributions WHERE id=?').get(id),
      note:'Pledge recorded — nothing was charged. Send it to your love directly; Ayanfe holds no money yet.'}); }

  // --- privacy ---
  if(p==='/api/export'&&m==='GET'){ if(!needAuth())return;
    const data={user:pubUser(user),
      answers:db.prepare('SELECT * FROM daily_answers WHERE user_id=?').all(user.id),
      letters:db.prepare('SELECT * FROM letters WHERE creator_id=?').all(user.id),
      care:careView(user.id),
      premiumGifts:db.prepare('SELECT * FROM premium_gifts WHERE payer_id=? OR recipient_id=?').all(user.id,user.id),
      contributions:db.prepare('SELECT * FROM contributions WHERE payer_id=?').all(user.id),
      memories:user.couple_id?db.prepare('SELECT * FROM memories WHERE couple_id=?').all(user.couple_id):[]};
    return json(res,200,data,{'Content-Disposition':'attachment; filename="ayanfe-export.json"'}); }
  if(p==='/api/account'&&m==='DELETE'){ if(!needAuth())return;
    if(body.confirm!=='DELETE') return json(res,400,{error:'Type DELETE to confirm.'});
    if(user.couple_id){ db.prepare('UPDATE users SET couple_id=NULL WHERE couple_id=?').run(user.couple_id);
      db.prepare('DELETE FROM couples WHERE id=?').run(user.couple_id); }
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM care_logs WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM care_settings WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM daily_answers WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM letters WHERE creator_id=?').run(user.id);
    db.prepare('DELETE FROM premium_gifts WHERE payer_id=? OR recipient_id=?').run(user.id,user.id);
    db.prepare('DELETE FROM contributions WHERE payer_id=?').run(user.id);
    db.prepare('DELETE FROM users WHERE id=?').run(user.id);
    return json(res,200,{ok:true}); }

  return json(res,404,{error:'Not found.'});
}

// ---------- server ----------
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'};
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://x');
    if(url.pathname==='/healthz'){ try{ db.prepare('SELECT 1').get();
        res.writeHead(200,{'Content-Type':'application/json'}); return res.end(JSON.stringify({ok:true,service:'ayanfe'})); }
      catch(e){ res.writeHead(503,{'Content-Type':'application/json'}); return res.end(JSON.stringify({ok:false})); } }
    const lm=url.pathname.match(/^\/l\/([\w-]+)(\/answer)?$/);
    if(lm){ const letter=db.prepare('SELECT * FROM letters WHERE slug=?').get(lm[1]);
      if(!letter){ res.writeHead(404,{'Content-Type':'text/html'}); return res.end('<h1>This letter could not be found.</h1>'); }
      if(lm[2]&&req.method==='POST'){ const body=await readBody(req);
        const qs=JSON.parse(letter.questions);
        const answers=qs.map((q,i)=>({q,a:String(body['a'+i]||'').slice(0,2000)}));
        db.prepare('INSERT INTO letter_answers(letter_id,answers,from_name) VALUES(?,?,?)')
          .run(letter.id,JSON.stringify(answers),String(body.from_name||'').slice(0,60)||null);
        res.writeHead(200,{'Content-Type':'text/html'}); return res.end(letterPage(letter,true)); }
      res.writeHead(200,{'Content-Type':'text/html'}); return res.end(letterPage(letter)); }
    if(url.pathname.startsWith('/api/')) return await api(req,res,url);
    let file=url.pathname==='/'?'index.html':url.pathname.slice(1);
    if(!/^[\w./-]+$/.test(file)||file.includes('..')) file='index.html';
    const fp=path.join(PUB,file);
    if(fs.existsSync(fp)&&fs.statSync(fp).isFile()){
      res.writeHead(200,{'Content-Type':MIME[path.extname(fp)]||'application/octet-stream',
        'Cache-Control':file==='sw.js'?'no-cache':'public, max-age=3600'});
      return res.end(fs.readFileSync(fp)); }
    res.writeHead(200,{'Content-Type':'text/html'}); res.end(fs.readFileSync(path.join(PUB,'index.html')));
  }catch(e){ console.error(e); json(res,500,{error:'Something broke on our side.'}); }
});
if(require.main===module){ server.listen(PORT,HOST,()=>console.log(`Ayanfe running on ${HOST}:${PORT} env=${process.env.NODE_ENV||'development'} (db: ${DB_FILE})`));
  for(const sig of ['SIGTERM','SIGINT']) process.on(sig,()=>{ console.log(`[ayanfe] ${sig}, shutting down`);
    server.close(()=>process.exit(0)); setTimeout(()=>process.exit(0),5000).unref(); }); }
module.exports={server,db};
