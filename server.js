// Ayanfe MVP v1 — zero-dependency Node server (http + node:sqlite + crypto).
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { openDb } = require('./lib/db');
const Ludo = require('./lib/ludo');
const C = require('./lib/content');
const mailer = require('./lib/mailer');
const push = require('./lib/push');
const Geo = require('./lib/geo'); // country -> state -> city picker dataset (GeoNames, CC BY 4.0)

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
// Passwords are NFC-normalized so the same visible password typed on a
// keyboard that emits combining marks (some macOS/iOS layouts) still logs in.
// checkPass also tries the raw form so hashes stored before this change work.
function hashPass(p){ const salt=crypto.randomBytes(16).toString('hex');
  return salt+':'+crypto.scryptSync(p.normalize('NFC'),salt,64).toString('hex'); }
function checkPass(p,stored){ if(typeof p!=='string'||typeof stored!=='string') return false;
  const [salt,h]=stored.split(':'); if(!salt||!h) return false;
  try{ const want=Buffer.from(h,'hex');
    if(crypto.timingSafeEqual(want,crypto.scryptSync(p.normalize('NFC'),salt,64))) return true;
    return p.normalize('NFC')!==p&&
      crypto.timingSafeEqual(want,crypto.scryptSync(p,salt,64)); }
  catch{ return false; } }
const DUMMY_HASH=hashPass(crypto.randomBytes(24).toString('hex')); // login timing: unknown email costs a scrypt too
const SEC_HEADERS={'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'X-Frame-Options':'DENY'};
const trustProxy=()=>process.env.TRUST_PROXY==='1'||process.env.TRUST_PROXY==='true';
function clientIp(req){ if(trustProxy()){ const xff=String(req.headers['x-forwarded-for']||'').split(',')[0].trim();
    if(xff) return xff; } return req.socket?.remoteAddress||''; }
const isProd=()=>process.env.NODE_ENV==='production';
function secHeaders(){ return isProd()?{...SEC_HEADERS,'Strict-Transport-Security':'max-age=31536000; includeSubDomains'}:SEC_HEADERS; }
function json(res,code,obj,headers={}){ const b=JSON.stringify(obj);
  res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store',...secHeaders(),...headers}); res.end(b); }
const isInt=v=>typeof v==='number'&&Number.isInteger(v);
const isSafeId=v=>isInt(v)&&v>0&&Number.isSafeInteger(v);
const envInt=(name,dflt)=>{ const n=parseInt(process.env[name],10); return Number.isInteger(n)&&n>0?n:dflt; };
// User text: NFC, lone surrogates replaced, C0/C1 controls + bidi overrides/
// isolates + BOM stripped (RTL/emoji/ZWJ/combining marks preserved), and
// truncation by grapheme cluster so a cap never slices an emoji in half.
// Returns null for non-strings (objects/arrays are never String()-coerced).
const graphemes=(typeof Intl!=='undefined'&&Intl.Segmenter)
  ?new Intl.Segmenter(undefined,{granularity:'grapheme'}):null;
function cleanText(v,max,{multiline=false,trim=true}={}){
  if(typeof v!=='string') return null;
  let out=[...v.normalize('NFC')]
    .map(ch=>{ const cp=ch.codePointAt(0);
      return cp>=0xD800&&cp<=0xDFFF?'\uFFFD':ch; }).join('')
    .replace(multiline
      ?/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFEFF]/g
      :/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFEFF]/g,'');
  if(trim) out=out.trim();
  if(max&&out.length>max){
    if(graphemes){ let n=0,cut=out.length;
      for(const g of graphemes.segment(out)){ if(++n>max){ cut=g.index; break; } }
      out=out.slice(0,cut); }
    else out=[...out].slice(0,max).join('');
    if(trim) out=out.trimEnd(); }
  return out; }
const cleanOrNull=(v,max,opts)=>{ const t=cleanText(v,max,opts); return t||null; };
// One email identity: trimmed, NFC, lower-cased, no controls/nulls/spaces —
// so composed vs combining-mark spellings cannot create duplicate accounts.
function normalizeEmail(v){ if(typeof v!=='string') return '';
  const e=v.trim().normalize('NFC').toLowerCase();
  return e.length<=254&&/^[^\s@\u0000-\u001F\u007F]+@[^\s@\u0000-\u001F\u007F]+\.[^\s@\u0000-\u001F\u007F]+$/.test(e)?e:''; }
// Body cap is in BYTES (a 400k-emoji pad is 1.6MB, not "800k chars"), chunks
// are concatenated as Buffers before decoding (a multi-byte character split
// across TCP chunks must not become replacement characters), aborted/slow
// bodies settle the promise instead of hanging the handler, and pathological
// nesting/key counts are rejected before anything stringifies them back.
const BODY_LIMIT=1_000_000;
function jsonTooDeep(v){ const stack=[[v,0]]; let nodes=0;
  while(stack.length){ const [cur,d]=stack.pop();
    if(d>64) return true;
    if(cur&&typeof cur==='object'){ if(++nodes>5000) return true;
      for(const k of Object.keys(cur)) stack.push([cur[k],d+1]); } }
  return false; }
function readBodyRaw(req){ return new Promise((resolve,reject)=>{
  const chunks=[]; let bytes=0,tooLarge=false,done=false;
  const fail=e=>{ if(done) return; done=true; clearTimeout(timer); reject(e); };
  const timer=setTimeout(()=>{ req.destroy(); fail(new Error('request timed out')); },
    envInt('BODY_TIMEOUT_MS',60000));
  if(timer.unref) timer.unref();
  req.on('data',c=>{ bytes+=c.length;
    if(bytes>BODY_LIMIT){ tooLarge=true; chunks.length=0; return; } // drain + discard
    if(!tooLarge) chunks.push(c); });
  req.on('aborted',()=>fail(new Error('request aborted')));
  req.on('error',()=>fail(new Error('request aborted')));
  req.on('end',()=>{ if(done) return; done=true; clearTimeout(timer);
    if(tooLarge) return reject(new Error('too large'));
    const d=Buffer.concat(chunks).toString('utf8');
    if(!d) return resolve({body:{},raw:''});
    if((req.headers['content-type']||'').includes('application/x-www-form-urlencoded'))
      return resolve({body:Object.fromEntries(new URLSearchParams(d)),raw:d});
    let body; try{ body=JSON.parse(d); }catch{ return reject(new Error('bad json')); }
    if(jsonTooDeep(body)) return reject(new Error('bad json'));
    resolve({body,raw:d}); }); }); }
async function readBody(req){ return (await readBodyRaw(req)).body; }
function cookies(req){ return Object.fromEntries((req.headers.cookie||'').split(';').map(s=>s.trim().split(/=(.*)/s).slice(0,2)).filter(x=>x[0])); }
function sessionUser(req){ const t=cookies(req).ay_session; if(!t) return null;
  const s=db.prepare('SELECT * FROM sessions WHERE token_hash=? AND expires>?').get(sha(t),new Date().toISOString());
  if(!s) return null;
  const u=db.prepare('SELECT * FROM users WHERE id=?').get(s.user_id);
  return u?{...u,_csrf:s.csrf}:null; }
function startSession(res,userId,req){ const t=rand(32), csrf=rand(24);
  const exp=new Date(Date.now()+30*864e5).toISOString();
  db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(sha(t),userId,csrf,exp);
  db.prepare(`DELETE FROM sessions WHERE user_id=? AND rowid NOT IN
    (SELECT rowid FROM sessions WHERE user_id=? ORDER BY rowid DESC LIMIT 50)`).run(userId,userId);
  const secure = (isProd() || (trustProxy()&&req?.headers['x-forwarded-proto']==='https')) ? '; Secure' : '';
  res.setHeader('Set-Cookie',[
    `ay_session=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30*86400}${secure}`,
    `ay_csrf=${csrf}; Path=/; SameSite=Lax; Max-Age=${30*86400}${secure}`]); }
const PLANS={monthly:{id:'monthly',label:'Premium monthly',amount:1000,currency:'NGN',per:'month',days:30},
  yearly:{id:'yearly',label:'Premium yearly',amount:10000,currency:'NGN',per:'year',days:365}};
// Premium source tracking: premium_until belongs to the PAYER only. A partner
// is covered only by an ACTIVE gift row tied to the CURRENT couple — so on
// unlink the payer keeps solo Premium, the ex loses couple Premium, and a
// new partner never inherits an ex's payment (old gifts have couple_id NULL
// after dissolve and only ever benefit their payer).
function premiumUntilFor(u){ if(!u) return null; let until=u.premium_until||null;
  const now=new Date().toISOString();
  const own=db.prepare("SELECT MAX(expires_at) e FROM premium_gifts WHERE payer_id=? AND status='active' AND expires_at>?").get(u.id,now);
  if(own?.e&&(!until||own.e>until)) until=own.e;
  if(u.couple_id){ const g=db.prepare("SELECT MAX(expires_at) e FROM premium_gifts WHERE couple_id=? AND status='active' AND expires_at>?").get(u.couple_id,now);
    if(g?.e&&(!until||g.e>until)) until=g.e; }
  return until; }
const pubUser = u => { if(!u) return null; const until=premiumUntilFor(u);
  return {id:u.id,email:u.email,name:u.name,city:u.city,region:u.region||u.state||null,
  state:u.state||u.region||null,country:u.country,countryCode:u.country_code||null,tz:u.tz,
  currency:u.currency||'NGN',geoId:u.geo_id||null,locationSource:u.location_source||null,
  lat:u.lat??null,lon:u.lon??null,
  customLocation:u.location_source==='manual'||(u.lat==null&&!!u.city),hasCoords:u.lat!=null&&u.lon!=null,
  special_name:u.special_name,couple_id:u.couple_id,premiumUntil:until,
  premium:!!(until&&until>new Date().toISOString())}; };
// Partner view: never the partner's email or exact centroid coordinates.
const pubPartner=u=>{ if(!u) return null; const p=pubUser(u); delete p.email; delete p.lat; delete p.lon; return p; };
function canonicalTz(tz){ if(!tz||typeof tz!=='string'||tz.length>64) return null;
  const t=tz.trim();
  if(t!=='UTC'&&!/^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+)+$/.test(t)) return null;
  try{ return new Intl.DateTimeFormat('en',{timeZone:t}).resolvedOptions().timeZone; }
  catch{ return null; } }
function validTz(tz){ return !!canonicalTz(tz); }
function validCurrency(c){ if(!/^[A-Z]{3}$/.test(c||'')) return false;
  try{ const all=Intl.supportedValuesOf&&Intl.supportedValuesOf('currency');
    return all?all.includes(c):true; }catch{ return true; } }
// Location: country -> state/region -> city picker over the embedded
// dataset (lib/geo.js), with manual free-text as fallback. Coordinates come
// ONLY from the dataset — client-supplied lat/lon are ignored, manual places
// get no coordinates, and distance hides unless both partners have real
// coords. Accepted shapes:
//   picker:  {geoId} or {countryCode|country, state|region, city}
//   legacy:  {city:'Lagos'} (old 32-city clients, resolved to the same place)
//   manual:  {manualLocation:true, city, region?, country, tz, currency}
//   none:    {} on profile update keeps the stored place.
function parseLocation(body,fallback={}){
  const hasLoc=['geoId','geo_id','city','country','countryCode','country_code','state','region','manualLocation','manual_location']
    .some(k=>body[k]!=null&&body[k]!=='');
  if(!hasLoc&&fallback.city) return {city:fallback.city,region:fallback.region||fallback.state||null,
    state:fallback.state||fallback.region||null,country:fallback.country,countryCode:fallback.country_code||null,
    tz:fallback.tz,currency:fallback.currency||'NGN',lat:fallback.lat??null,lon:fallback.lon??null,
    geoId:fallback.geo_id||null,source:fallback.location_source||(fallback.lat!=null?'picker':'manual')};
  const manual=body.manualLocation===true||body.manual_location===true;
  if(manual){
    const city=cleanText(body.city,80)||'';
    const countryIn=cleanText(body.country??body.countryCode??body.country_code,80)||'';
    const region=cleanOrNull(body.region??body.state,80);
    const tz=canonicalTz(body.tz||fallback.tz||'Africa/Lagos');
    const currency=String(body.currency||fallback.currency||'NGN').toUpperCase();
    if(!city) return {error:'Type your city — anywhere in the world is fine.'};
    if(!countryIn) return {error:'Type your country too, so dates and prices make sense where you are.'};
    if(!tz) return {error:'Pick a valid time zone (like Africa/Lagos or America/Toronto).'};
    if(!validCurrency(currency)) return {error:'Pick a valid currency code (like NGN, GBP or USD).'};
    const known=Geo.findCountry(countryIn);
    return {city,country:known?known.name:countryIn,countryCode:known?known.code:null,
      region,state:region,tz,currency,lat:null,lon:null,geoId:null,source:'manual',custom:true}; }
  const countryIn=body.countryCode??body.country_code??body.country;
  const stateIn=body.state??body.region;
  let resolved;
  if(body.geoId!=null||body.geo_id!=null)
    resolved=Geo.resolveCity({id:body.geoId??body.geo_id,country:countryIn,state:stateIn});
  else if(countryIn)
    resolved=Geo.resolveCity({city:body.city,country:countryIn,state:stateIn});
  else if(body.city){ const legacy=Geo.resolveLegacyCity(body.city);
    resolved=legacy?{city:legacy}:Geo.resolveCity({city:body.city,country:null}); }
  else return {error:'Pick your country first, then your state and city — or type your location manually.'};
  if(resolved.error) return {error:resolved.error};
  const c=resolved.city;
  // Picker place owns tz/currency — client overrides are ignored so a Lagos
  // pick can never claim Toronto time or CAD prices. Manual entry (above)
  // is the only path where the user supplies tz/currency.
  const tz=canonicalTz(c.tz);
  const currency=String(c.currency||'NGN').toUpperCase();
  if(!tz) return {error:'Pick a valid time zone (like Africa/Lagos or America/Toronto).'};
  if(!validCurrency(currency)) return {error:'Pick a valid currency code (like NGN, GBP or USD).'};
  return {city:c.city,country:c.country,countryCode:c.countryCode,region:c.state,state:c.state,
    tz,currency,lat:c.lat,lon:c.lon,geoId:c.id,source:'picker',custom:false}; }
const blockedPair=(a,b)=>!!db.prepare(
  'SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)')
  .get(a,b,b,a);
function partnerOf(u){ if(!u||!u.couple_id) return null;
  return db.prepare('SELECT * FROM users WHERE couple_id=? AND id<>?').get(u.couple_id,u.id)||null; }
function dayInTz(tz){ try{ return new Intl.DateTimeFormat('en-CA',{timeZone:tz||'UTC'}).format(new Date()); }
  catch{ return new Date().toISOString().slice(0,10); } }
// One couple, one day: the daily question is keyed to the UTC date so both
// partners always see the same question and reveal together, whatever their
// local calendar says (Lagos/Toronto, or Kiritimati/Niue where dates always
// differ). Local clocks still show each partner's own time.
const coupleDay=()=>new Date().toISOString().slice(0,10);
const loginAttempts = new Map();
let lastPrune=0;
function pruneAttempts(now=Date.now()){ if(now-lastPrune<60e3&&loginAttempts.size<10000) return;
  lastPrune=now;
  for(const [k,arr] of loginAttempts){ const live=arr.filter(t=>now-t<3600e3);
    if(live.length) loginAttempts.set(k,live); else loginAttempts.delete(k); }
  // hard cap: drop oldest-inserted keys so the map itself cannot be the DoS
  while(loginAttempts.size>20000) loginAttempts.delete(loginAttempts.keys().next().value); }
function rateLimited(key,limit=10,windowMs=15*60e3){ const now=Date.now(); pruneAttempts(now);
  const arr=(loginAttempts.get(key)||[]).filter(t=>now-t<windowMs);
  if(arr.length) loginAttempts.set(key,arr); else loginAttempts.delete(key);
  return arr.length>=limit; }
function noteAttempt(key){ pruneAttempts();
  (loginAttempts.get(key)||loginAttempts.set(key,[]).get(key)).push(Date.now()); }
// Unlink/delete: shared couple data is deleted with the couple record (as the
// UI promises). Financial records (gifts/contributions) keep their payer but
// lose the couple link. Without this, SQLite rowid reuse could surface a
// previous couple's goals/dates/answers to a brand-new couple.
let txDepth=0;
function tx(fn){ if(txDepth>0) return fn();
  db.exec('BEGIN IMMEDIATE'); txDepth++;
  try{ const r=fn(); db.exec('COMMIT'); txDepth--; return r; }
  catch(e){ txDepth--; try{ db.exec('ROLLBACK'); }catch{} throw e; } }
function dissolveCouple(coupleId){ if(!coupleId) return; return tx(()=>{
  const memberIds=db.prepare('SELECT id FROM users WHERE couple_id=?').all(coupleId).map(u=>u.id);
  for(const uid of memberIds) db.prepare('DELETE FROM invites WHERE from_user=? AND used_by IS NULL').run(uid);
  // Pending couple payments die with the couple; active gifts keep payer-only
  // benefit via payer_id once couple_id is nulled below.
  db.prepare("UPDATE premium_gifts SET status='cancelled',renewal='none' WHERE couple_id=? AND status='pending_payment'").run(coupleId);
  const goalIds=db.prepare('SELECT id FROM goals WHERE couple_id=?').all(coupleId).map(g=>g.id);
  for(const gid of goalIds) db.prepare('DELETE FROM goal_checkins WHERE goal_id=?').run(gid);
  for(const t of ['goals','weekly_reviews','date_plans','daily_answers','ludo_games','memories'])
    db.prepare(`DELETE FROM ${t} WHERE couple_id=?`).run(coupleId);
  db.prepare('UPDATE premium_gifts SET couple_id=NULL WHERE couple_id=?').run(coupleId);
  db.prepare('UPDATE contributions SET couple_id=NULL WHERE couple_id=?').run(coupleId);
  db.prepare('UPDATE users SET couple_id=NULL WHERE couple_id=?').run(coupleId);
  db.prepare('DELETE FROM couples WHERE id=?').run(coupleId); }); }

function validStartDate(v){ if(v==null||v==='') return {value:null};
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)) return {error:'Pick a real start date (YYYY-MM-DD).'};
  const d=new Date(v+'T12:00:00Z');
  if(isNaN(d)||d.toISOString().slice(0,10)!==v) return {error:'Pick a real start date.'};
  if(v>new Date().toISOString().slice(0,10)) return {error:'Your start date cannot be in the future.'};
  if(v<'1900-01-01') return {error:'Pick a real start date.'};
  return {value:v}; }
// Reset links are built ONLY from APP_ORIGIN — never Host / x-forwarded-*
// (host-header poisoning would mail victims attacker-domain links).
function appOrigin(){ const raw=process.env.APP_ORIGIN; if(!raw) return null;
  try{ const u=new URL(raw);
    if(u.username||u.password) return null;
    if(u.protocol==='https:') return u.origin;
    if(u.protocol==='http:'&&['localhost','127.0.0.1','::1'].includes(u.hostname)) return u.origin;
    return null; }catch{ return null; } }

// ---------- letter public page (viral loop, no account needed) ----------
const LETTER_CSS=`body{margin:0;background:#2b0f1c;color:#f7ead9;font-family:Outfit,system-ui,sans-serif;min-height:100vh}
.wrap{max-width:560px;margin:0 auto;padding:28px 18px 60px}.card{background:#fff8ec;color:#3d1428;border-radius:22px;padding:34px 26px;box-shadow:0 24px 60px #0008;position:relative}
.seal{width:74px;height:74px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#a63d5e,#6d1f3c 70%);color:#f3d9a4;display:grid;place-items:center;font-family:'Cormorant Garamond',serif;font-size:34px;margin:-64px auto 14px;border:3px solid #d9a441;box-shadow:0 8px 20px #0006}
h1{font-family:'Cormorant Garamond',serif;font-size:40px;margin:.1em 0;text-align:center}
.intro{text-align:center;font-style:italic;font-family:'Cormorant Garamond',serif;font-size:21px;color:#7a4059}
.body{white-space:pre-wrap;line-height:1.65}label{display:block;font-weight:600;margin:20px 0 6px}
textarea,input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #e3cdb4;border-radius:12px;font:inherit;background:#fff;color:#3d1428}
button,.cta{display:block;width:100%;box-sizing:border-box;text-align:center;text-decoration:none;margin-top:24px;padding:15px;border:0;border-radius:999px;background:#6d1f3c;color:#f7ead9;font:600 17px Outfit,system-ui,sans-serif;cursor:pointer}
button:disabled{opacity:.55;cursor:wait}
.foot{text-align:center;opacity:.75;font-size:13px;margin-top:22px}.gold{color:#d9a441}
.hint{text-align:center;opacity:.75;font-size:14px}`;
function letterShell(title,inner,ogDesc){
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)} — Ayanfe</title>
<meta name="description" content="${esc(ogDesc||'Someone chose you. Open your letter.')}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Ayanfe">
<meta property="og:title" content="${esc(title)} 💌">
<meta property="og:description" content="${esc(ogDesc||'Someone chose you. Open your letter.')}">
<meta property="og:image" content="/og-image.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)} 💌">
<meta name="twitter:description" content="${esc(ogDesc||'Someone chose you. Open your letter.')}">
<meta name="twitter:image" content="/og-image.png">
<meta name="theme-color" content="#2b0f1c"><meta name="robots" content="noindex, nofollow">
<link rel="icon" href="/icon-192.png"><link rel="apple-touch-icon" href="/icon-192.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Outfit:wght@400;500;600&display=swap" rel="stylesheet">
<style>${LETTER_CSS}</style></head>
<body><div class="wrap"><div style="height:44px"></div><div class="card"><div class="seal" aria-hidden="true">À</div>
${inner}
</div><p class="foot">Made with <span class="gold">Ayanfe</span> — for the one you chose.</p></div></body></html>`;
}
function letterPage(letter, done=false){
  const qs=JSON.parse(letter.questions);
  const inner=`<h1>${esc(letter.title)}</h1><p class="intro">${esc(letter.intro||'')}</p>
${letter.body?`<p class="body">${esc(letter.body)}</p>`:''}
${done?`<p class="intro">Sealed and sent back with love. 💌<br>They will see your answers inside Ayanfe.</p>
<a class="cta" href="/">Open Ayanfe — make a home for two ♥</a>
<p class="hint">A private home for two: a daily question, shared goals, dates, letters and romantic Ludo.</p>`
:`<form method="post" action="/l/${esc(letter.slug)}/answer" id="letterForm">
<label for="from_name">Your name</label><input id="from_name" name="from_name" maxlength="60" autocomplete="name" placeholder="So they know it's you">
<p class="hint">Ayanfe is for adults (18+). Answer as many as you like — at least one. The rest can stay blank.</p>
${qs.map((q,i)=>`<label for="a${i}">${esc(q)}</label><textarea id="a${i}" name="a${i}" rows="3" maxlength="2000"></textarea>`).join('')}
<button type="submit" id="letterSubmit">Seal it &amp; send it back 💌</button></form>
<script>document.getElementById('letterForm').addEventListener('submit',function(e){
  var b=document.getElementById('letterSubmit');
  if(b.disabled){e.preventDefault();return;}
  var any=false;document.querySelectorAll('textarea').forEach(function(t){if(t.value.trim())any=true;});
  if(!any){e.preventDefault();alert('Write at least one answer before sealing it 💌');return;}
  b.disabled=true;b.textContent='Sealing it with love…';});</script>`}`;
  return letterShell(letter.title,inner);
}
function letterError(title,message){
  return letterShell(title,`<h1>${esc(title)}</h1><p class="intro">${esc(message)}</p>
<a class="cta" href="/">Open Ayanfe ♥</a>`,message);
}

// ---------- privacy / terms pages ----------
// Source of truth is launch/PRIVACY-POLICY.md + launch/TERMS.md; byte-identical
// copies ship in app/legal/ so the deploy tarball / Docker image can serve
// them without the launch folder. Bracketed placeholders ([legal company
// name], [ayanfe.app], [support@ayanfe.app]) stay visible until launch fills
// them — never invented here. The internal "Publication note" box is not
// rendered.
function legalMarkdown(file){
  for(const dir of [path.join(__dirname,'legal'),path.join(__dirname,'..','launch')]){
    try{ return fs.readFileSync(path.join(dir,file),'utf8'); }catch{} }
  return null;
}
function renderMarkdown(md){
  const inline=t=>esc(t)
    .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
    .replace(/`([^`]+)`/g,'<code>$1</code>');
  const out=[]; let list=false;
  const closeList=()=>{ if(list){ out.push('</ul>'); list=false; } };
  for(const raw of md.split(/\r?\n/)){
    const line=raw.trim();
    if(!line){ closeList(); continue; }
    if(line.startsWith('>')) continue; // publication note: internal only
    let m;
    if(m=line.match(/^###\s+(.*)/)){ closeList(); out.push(`<h3>${inline(m[1])}</h3>`); }
    else if(m=line.match(/^##\s+(.*)/)){ closeList(); out.push(`<h2>${inline(m[1])}</h2>`); }
    else if(m=line.match(/^#\s+(.*)/)){ closeList(); out.push(`<h1>${inline(m[1])}</h1>`); }
    else if(m=line.match(/^[-*]\s+(.*)/)){ if(!list){ out.push('<ul>'); list=true; }
      out.push(`<li>${inline(m[1])}</li>`); }
    else { closeList(); out.push(`<p>${inline(line)}</p>`); } }
  closeList(); return out.join('\n');
}
function legalPage(file,title){
  const md=legalMarkdown(file);
  if(!md) return null;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)} — Ayanfe</title>
<meta name="description" content="Ayanfe ${esc(title.toLowerCase())} — for the one you chose.">
<meta property="og:type" content="website"><meta property="og:site_name" content="Ayanfe">
<meta property="og:title" content="${esc(title)} — Ayanfe">
<meta property="og:image" content="/og-image.png">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="/og-image.png">
<meta name="theme-color" content="#2b0f1c">
<link rel="icon" href="/icon-192.png"><link rel="apple-touch-icon" href="/icon-192.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Outfit:wght@400;500;600&display=swap" rel="stylesheet">
<style>body{margin:0;background:#2b0f1c;color:#f7ead9;font-family:Outfit,system-ui,sans-serif;line-height:1.65}
.wrap{max-width:760px;margin:0 auto;padding:28px 18px 60px}
.card{background:#fff8ec;color:#3d1428;border-radius:22px;padding:30px 26px;box-shadow:0 24px 60px #0008}
h1,h2{font-family:'Cormorant Garamond',serif;color:#6d1f3c}h1{font-size:40px;margin:.1em 0}h2{font-size:28px;margin:1.1em 0 .3em}
a{color:#a63d5e;font-weight:600}.foot{text-align:center;opacity:.75;font-size:13px;margin-top:22px}
.nav{display:flex;gap:16px;flex-wrap:wrap;margin-bottom:18px}.nav a{color:#f3d9a4}</style></head>
<body><div class="wrap"><nav class="nav"><a href="/">Ayanfe home</a><a href="/privacy">Privacy Policy</a><a href="/terms">Terms of Service</a><a href="mailto:support@ayanfe.app">Support: support@ayanfe.app (placeholder until the domain is live)</a></nav>
<main class="card">${renderMarkdown(md)}</main>
<p class="foot">Ayanfe — for the one you chose.</p></div></body></html>`;
}

// ---------- API ----------
async function api(req,res,url){
  const p=url.pathname, m=req.method;
  const parsed = ['POST','PATCH','PUT','DELETE'].includes(m)
    ? await readBodyRaw(req).catch(e=>({__err:e.message})) : {body:{},raw:''};
  if(parsed.__err) return json(res,400,{error:parsed.__err});
  const body=parsed.body, rawBody=parsed.raw;
  if(!body||typeof body!=='object'||Array.isArray(body))
    return json(res,400,{error:'Send a JSON object, please.'});
  if((p==='/api/health')&&m==='GET'){ try{ db.prepare('SELECT 1').get();
      return json(res,200,{ok:true,service:'ayanfe',env:process.env.NODE_ENV||'development',time:new Date().toISOString()}); }
    catch(e){ return json(res,503,{ok:false,error:'db unavailable'}); } }
  const user=sessionUser(req);
  const needAuth=()=>{ if(!user){ json(res,401,{error:'Please log in.'}); return false; }
    if(m!=='GET' && req.headers['x-csrf']!==user._csrf){ json(res,403,{error:'CSRF check failed — refresh and try again.'}); return false; }
    return true; };
  const needCouple=()=>{ if(!needAuth()) return false;
    if(!user.couple_id||!partnerOf(user)){ json(res,409,{error:'Connect with your partner first (Us tab).'}); return false; } return true; };

  // --- location picker (public: needed at signup, before an account exists) ---
  // GET /api/geo/countries?q=nig · /api/geo/states?country=NG&q=oy
  // GET /api/geo/cities?country=NG&state=Oyo&q=iba · /api/geo/search?q=osogbo
  if(p.startsWith('/api/geo/')&&m==='GET'){
    const q=url.searchParams.get('q')||'', limit=url.searchParams.get('limit');
    if(q.length>100||String(url.searchParams.get('country')||'').length>80||
       String(url.searchParams.get('state')||url.searchParams.get('region')||'').length>80)
      return json(res,400,{error:'That search is too long — type a few letters.'});
    const geoKey='geo:'+clientIp(req);
    if(rateLimited(geoKey,envInt('GEO_RATE_LIMIT',600),5*60e3))
      return json(res,429,{error:'Too many location searches. Wait a little, love.'});
    noteAttempt(geoKey);
    const cache={'Cache-Control':'public, max-age=86400'};
    if(p==='/api/geo/meta') return json(res,200,{counts:Geo.counts,source:Geo.META.source,
      licence:Geo.META.licence,built:Geo.META.built,selection:Geo.META.selection,
      flow:'country -> state/region -> city, search-as-you-type; manual entry is the fallback'},cache);
    if(p==='/api/geo/countries') return json(res,200,{countries:Geo.searchCountries(q,limit)},cache);
    if(p==='/api/geo/states'||p==='/api/geo/regions'){
      const r=Geo.searchStates(url.searchParams.get('country'),q,limit);
      if(!r) return json(res,400,{error:'Pick a valid country first (code like NG, or name).'});
      return json(res,200,r,cache); }
    if(p==='/api/geo/cities'){
      const r=Geo.searchCities({country:url.searchParams.get('country'),
        state:url.searchParams.get('state')||url.searchParams.get('region'),q,limit});
      if(!r) return json(res,400,{error:'Pick a valid country first (code like NG, or name).'});
      if(r.invalidState) return json(res,400,{error:'That state/region is not in '+r.country.name+'.'});
      return json(res,200,r,cache); }
    if(p==='/api/geo/search') return json(res,200,{cities:Geo.searchCitiesGlobal(q,limit)},cache);
    return json(res,404,{error:'Not found.'}); }

  if(p==='/api/meta'&&m==='GET') return json(res,200,{cities:C.CITIES,categories:C.GOAL_CATEGORIES,
    goalTemplates:C.GOAL_TEMPLATES,letterTemplates:C.LETTER_TEMPLATES,dateJar:C.DATE_JAR,
    plans:Object.values(PLANS),romanticLines:C.ROMANTIC_LINES,gameStakes:C.GAME_STAKES,
    gift:{modes:['us','gift'],reveals:['surprise','quiet'],renewals:['payer','partner','none'],
      rules:'One pays, both unlock. A gift is one payment for the chosen period — your partner is never charged. '+
        'Renewal stays with the payer unless your partner personally accepts taking it over. '+
        'Cancel stops renewal; Premium already paid for runs to its expiry. Refunds follow the payment provider/store policy.'},
    location:{picker:'country -> state/region -> city',counts:Geo.counts,
      endpoints:{countries:'/api/geo/countries?q=',states:'/api/geo/states?country=NG&q=',
        cities:'/api/geo/cities?country=NG&state=Oyo&q=',search:'/api/geo/search?q='},
      source:Geo.META.source,licence:Geo.META.licence,manual:true,
      note:'Pick your country, then state/region, then city (search as you type), or type your location manually. '+
      'Distance in km is shown only when both places have known coordinates — never estimated.'}});

  if(p==='/api/register'&&m==='POST'){
    const regKey='register:'+clientIp(req);
    if(rateLimited(regKey,envInt('REGISTER_RATE_LIMIT',30),3600e3))
      return json(res,429,{error:'Too many sign-ups from here. Wait a little, love.'});
    noteAttempt(regKey);
    const {password}=body;
    const name=cleanText(body.name,80), email=normalizeEmail(body.email);
    if(!name||!email||typeof password!=='string'||
       [...password].length<8||[...password].length>128)
      return json(res,400,{error:'Name, a valid email and a password of 8–128 characters, please.'});
    if(body.ageConfirmed!==true)
      return json(res,400,{error:'Ayanfe is for adults — you must confirm you are 18 or older.'});
    const hasLoc=body.city||body.geoId||body.geo_id||body.country||body.countryCode||body.manualLocation;
    const loc=hasLoc?parseLocation(body):{city:null,country:null,countryCode:null,region:null,state:null,tz:'Africa/Lagos',currency:'NGN',lat:null,lon:null,geoId:null,source:null};
    if(loc.error) return json(res,400,{error:loc.error});
    try{ const uid=tx(()=>{ const r=db.prepare(`INSERT INTO users(email,name,pass,city,region,state,country,country_code,tz,lat,lon,currency,geo_id,location_source,age_confirmed_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(email,name,hashPass(password),loc.city,loc.region,loc.state,loc.country,loc.countryCode,loc.tz,loc.lat,loc.lon,loc.currency,loc.geoId,loc.source,
        new Date().toISOString());
      startSession(res,r.lastInsertRowid,req); return r.lastInsertRowid; });
      return json(res,201,{user:pubUser(db.prepare('SELECT * FROM users WHERE id=?').get(uid))});
    }catch(e){ if(/UNIQUE/.test(e.message)) return json(res,409,{error:'That email already has an account — log in.'}); throw e; } }

  if(p==='/api/login'&&m==='POST'){
    const emailIn=normalizeEmail(body.email);
    const key=clientIp(req)+':'+(emailIn||String(body.email||'').trim().toLowerCase().slice(0,254));
    if(rateLimited(key)) return json(res,429,{error:'Too many attempts. Wait 15 minutes, love.'});
    const u=emailIn?db.prepare('SELECT * FROM users WHERE email=?').get(emailIn):null;
    const passOk=checkPass(typeof body.password==='string'&&[...body.password].length<=128?body.password:'',u?u.pass:DUMMY_HASH);
    if(!u||!passOk){ noteAttempt(key);
      return json(res,401,{error:'Email or password not right.'}); }
    loginAttempts.delete(key); startSession(res,u.id,req);
    return json(res,200,{user:pubUser(u)}); }

  if(p==='/api/logout'&&m==='POST'){ if(!needAuth())return;
    db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha(cookies(req).ay_session||''));
    res.setHeader('Set-Cookie',['ay_session=; Path=/; Max-Age=0','ay_csrf=; Path=/; Max-Age=0']);
    return json(res,200,{ok:true}); }

  // --- password reset (token + expiry live; email provider is launch-week
  // wiring in lib/mailer.js — generic response, no account enumeration) ---
  if(p==='/api/password/forgot'&&m==='POST'){
    const message='If that email has an Ayanfe home, a reset link is on its way. It expires in 1 hour.';
    const email=normalizeEmail(body.email);
    const key='forgot:'+clientIp(req)+':'+email;
    if(rateLimited(key,5)) return json(res,429,{error:'Too many reset requests. Wait a little, love.'});
    noteAttempt(key);
    const u=email?db.prepare('SELECT * FROM users WHERE email=?').get(email):null;
    if(u){ const origin=appOrigin();
      if(!origin) console.warn('[ayanfe] APP_ORIGIN unset/invalid — password-reset mail NOT sent (host headers are never trusted for reset links).');
      else { // Never invalidate a live token: repeat requests are a no-op
        // until it expires or is used, so nobody can DoS a victim's link.
        const live=db.prepare('SELECT token_hash FROM password_resets WHERE user_id=? AND used_at IS NULL AND expires>?')
          .get(u.id,new Date().toISOString());
        if(!live){ const token=rand(32);
          db.prepare('DELETE FROM password_resets WHERE user_id=? AND used_at IS NULL').run(u.id);
          db.prepare('INSERT INTO password_resets(token_hash,user_id,expires) VALUES(?,?,?)')
            .run(sha(token),u.id,new Date(Date.now()+3600e3).toISOString());
          await mailer.sendPasswordReset(u.email,`${origin}/?reset=${token}`); } } }
    return json(res,200,{ok:true,message}); }
  if(p==='/api/password/reset'&&m==='POST'){
    if(typeof body.newPassword!=='string'||[...body.newPassword].length<8||[...body.newPassword].length>128)
      return json(res,400,{error:'Choose a password of 8+ characters.'});
    const row=typeof body.token==='string'
      ?db.prepare('SELECT * FROM password_resets WHERE token_hash=? AND used_at IS NULL AND expires>?')
        .get(sha(body.token),new Date().toISOString()):null;
    if(!row) return json(res,400,{error:'That reset link is not valid anymore — request a fresh one.'});
    try{ tx(()=>{ // single-use claim first: a replayed token changes nothing
      const claim=db.prepare('UPDATE password_resets SET used_at=CURRENT_TIMESTAMP WHERE token_hash=? AND used_at IS NULL')
        .run(row.token_hash);
      if(!claim.changes) throw Object.assign(new Error('used'),{code:'RESET_USED'});
      db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPass(body.newPassword),row.user_id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.user_id); }); }
    catch(e){ if(e.code!=='RESET_USED') throw e;
      return json(res,400,{error:'That reset link is not valid anymore — request a fresh one.'}); }
    return json(res,200,{ok:true,message:'Password changed. Log in with your new password, my love.'}); }

  // --- push subscriptions (storage live; sender FCM-ready, honest stub) ---
  if(p==='/api/push/config'&&m==='GET'){ if(!needAuth())return;
    return json(res,200,push.publicConfig()); }
  if(p==='/api/push/subscriptions'&&m==='GET'){ if(!needAuth())return;
    return json(res,200,{subscriptions:db.prepare(
      'SELECT id,platform,created_at FROM push_subscriptions WHERE user_id=?').all(user.id)}); }
  if(p==='/api/push/subscribe'&&(m==='POST'||m==='DELETE')){ if(!needAuth())return;
    const endpoint=typeof body.endpoint==='string'?body.endpoint.trim():'';
    const platform=['web','fcm','apns'].includes(body.platform)?body.platform:'web';
    if(m==='DELETE'){ db.prepare('DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?')
        .run(user.id,endpoint); return json(res,200,{ok:true}); }
    let valid=false;
    if(platform==='web'){ try{ const u=new URL(endpoint);
        const host=u.hostname.toLowerCase();
        const v4=host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
        const privateV4=v4&&(+v4[1]===10||+v4[1]===127||+v4[1]===0||
          (+v4[1]===172&&+v4[2]>=16&&+v4[2]<=31)||(+v4[1]===192&&+v4[2]===168)||
          (+v4[1]===169&&+v4[2]===254)||+v4[1]>=224);
        valid=u.protocol==='https:'&&!u.username&&!u.password&&
          (!u.port||u.port==='443')&&host.includes('.')&&
          host!=='localhost'&&!host.endsWith('.local')&&!host.endsWith('.internal')&&
          !privateV4&&host!=='::1'&&!(host.includes(':')&&(host.startsWith('fe80:')||host.startsWith('fc')||host.startsWith('fd')));
      }catch{ valid=false; } }
    else valid=/^[A-Za-z0-9_\-:.]{16,1000}$/.test(endpoint);
    if(!valid||endpoint.length>1000) return json(res,400,{error:'That push endpoint does not look right.'});
    const existing=db.prepare('SELECT id FROM push_subscriptions WHERE user_id=? AND endpoint=?').get(user.id,endpoint);
    if(!existing&&db.prepare('SELECT COUNT(*) n FROM push_subscriptions WHERE user_id=?').get(user.id).n>=10)
      return json(res,429,{error:'Too many devices subscribed — remove an old one first.'});
    let keysJson=null;
    if(body.keys!==undefined&&body.keys!==null){
      if(typeof body.keys!=='object'||Array.isArray(body.keys)||
         Object.keys(body.keys).length>8||
         !Object.values(body.keys).every(v=>typeof v==='string'&&v.length<=500))
        return json(res,400,{error:'That push endpoint does not look right.'});
      keysJson=JSON.stringify(body.keys); }
    db.prepare(`INSERT INTO push_subscriptions(user_id,endpoint,keys_json,platform) VALUES(?,?,?,?)
      ON CONFLICT(user_id,endpoint) DO UPDATE SET keys_json=excluded.keys_json,platform=excluded.platform`)
      .run(user.id,endpoint,keysJson,platform);
    return json(res,201,{ok:true,configured:push.configured()}); }

  if(p==='/api/me'&&m==='GET'){ if(!user) return json(res,200,{user:null});
    const partner=partnerOf(user);
    const couple=user.couple_id?db.prepare('SELECT * FROM couples WHERE id=?').get(user.couple_id):null;
    const days=couple?.start_date?Math.max(0,Math.round((Date.parse(coupleDay()+'T12:00:00Z')-Date.parse(couple.start_date+'T12:00:00Z'))/864e5)):null;
    const dist=(partner&&user.lat!=null&&partner.lat!=null)?C.distanceKm(user,partner):null;
    return json(res,200,{user:pubUser(user),partner:pubPartner(partner),couple,daysTogether:days,distanceKm:dist,
      distanceNote:dist!=null?null:(partner?'Distance hidden: one of you has a manual location without known coordinates. Pick country, state and city in your profile to show it. Both clocks still work — Ayanfe never invents kilometres.':null)}); }

  if(p==='/api/profile'&&m==='PATCH'){ if(!needAuth())return;
    const hasLoc=['geoId','geo_id','city','country','countryCode','country_code','state','region','manualLocation','manual_location']
      .some(k=>body[k]!=null&&body[k]!=='');
    // No location fields = keep whatever is stored (including no city yet).
    const loc=hasLoc?parseLocation(body,user)
      :{city:user.city,region:user.region,state:user.state,country:user.country,
        countryCode:user.country_code,tz:user.tz,currency:user.currency,lat:user.lat,lon:user.lon,
        geoId:user.geo_id,source:user.location_source};
    if(loc.error) return json(res,400,{error:loc.error});
    const name=cleanOrNull(body.name,80);
    const special=body.special_name==null?user.special_name
      :cleanOrNull(body.special_name,60);
    db.prepare(`UPDATE users SET name=COALESCE(?,name),special_name=?,city=?,region=?,state=?,country=?,
        country_code=?,tz=?,lat=?,lon=?,currency=?,geo_id=?,location_source=? WHERE id=?`)
      .run(name,special,loc.city,loc.region,loc.state,loc.country,
        loc.countryCode,loc.tz,loc.lat,loc.lon,loc.currency,loc.geoId,loc.source,user.id);
    return json(res,200,{user:pubUser(db.prepare('SELECT * FROM users WHERE id=?').get(user.id))}); }

  // --- couple connect ---
  if(p==='/api/couple/invite'&&m==='POST'){ if(!needAuth())return;
    if(partnerOf(user)) return json(res,409,{error:'You already have your one person connected.'});
    const invKey='invite-create:'+user.id;
    if(rateLimited(invKey,30,3600e3)) return json(res,429,{error:'Too many invite codes. Wait a little, love.'});
    noteAttempt(invKey);
    const expiresAt=new Date(Date.now()+7*864e5).toISOString();
    const code=tx(()=>{ db.prepare('DELETE FROM invites WHERE from_user=? AND used_by IS NULL').run(user.id); // new code revokes the old
      for(let attempt=0;attempt<10;attempt++){ // a code collision must retry, never 500
        let c=rand(9).replace(/[-_]/g,'').toUpperCase();
        while(c.length<8) c+=rand(3).replace(/[-_]/g,'').toUpperCase();
        c=c.slice(0,8);
        try{ db.prepare('INSERT INTO invites(code,from_user,expires_at) VALUES(?,?,?)').run(c,user.id,expiresAt);
          return c; }catch(e){ if(!/UNIQUE|PRIMARY KEY/.test(e.message)) throw e; } }
      throw new Error('invite code generation failed'); });
    return json(res,201,{code,link:`/?invite=${code}`,expiresAt}); }
  if(p==='/api/couple/accept'&&m==='POST'){ if(!needAuth())return;
    if(partnerOf(user)) return json(res,409,{error:'You already have your one person connected.'});
    const key='accept:'+user.id;
    if(rateLimited(key,20)) return json(res,429,{error:'Too many code attempts. Wait a little, love.'});
    const codeIn=typeof body.code==='string'
      ?body.code.normalize('NFC').replace(/[\s-]+/g,'').toUpperCase().slice(0,32):'';
    const inv=db.prepare(`SELECT * FROM invites WHERE code=? AND used_by IS NULL
      AND (expires_at IS NULL OR expires_at>?) AND created_at>datetime('now','-7 days')`)
      .get(codeIn,new Date().toISOString());
    if(!inv){ noteAttempt(key);
      return json(res,404,{error:'That invite code is not valid (or already used or expired).'}); }
    if(inv.from_user===user.id){ noteAttempt(key);
      return json(res,400,{error:'That is your own code — send it to your love.'}); }
    const sd=validStartDate(body.start_date);
    if(sd.error){ noteAttempt(key); return json(res,400,{error:sd.error}); }
    const other=db.prepare('SELECT * FROM users WHERE id=?').get(inv.from_user);
    if(!other||partnerOf(other)||blockedPair(user.id,other.id)){ noteAttempt(key); // generic: no code-validity/block oracle
      return json(res,404,{error:'That invite code is not valid (or already used or expired).'}); }
    let claimed=false;
    try{ tx(()=>{ const cid=db.prepare('INSERT INTO couples(start_date) VALUES(?)').run(sd.value).lastInsertRowid;
      const u=db.prepare('UPDATE users SET couple_id=? WHERE id IN (?,?) AND couple_id IS NULL')
        .run(cid,user.id,other.id);
      const i=db.prepare('UPDATE invites SET used_by=? WHERE code=? AND used_by IS NULL')
        .run(user.id,inv.code);
      if(u.changes!==2||i.changes!==1) throw Object.assign(new Error('raced'),{code:'ACCEPT_RACED'});
      claimed=true; }); }
    catch(e){ if(e.code!=='ACCEPT_RACED') throw e; }
    if(!claimed){ noteAttempt(key);
      return json(res,404,{error:'That invite code is not valid (or already used or expired).'}); }
    return json(res,200,{ok:true,partner:pubPartner(other)}); }
  if(p==='/api/couple'&&m==='PATCH'){ if(!needCouple())return;
    const sd=validStartDate(body.start_date);
    if(sd.error) return json(res,400,{error:sd.error});
    db.prepare('UPDATE couples SET start_date=? WHERE id=?').run(sd.value,user.couple_id);
    return json(res,200,{ok:true}); }
  if(p==='/api/couple/unlink'&&m==='POST'){ if(!needAuth())return;
    if(body.confirm!=='UNLINK') return json(res,400,{error:'Type UNLINK to confirm.'});
    dissolveCouple(user.couple_id);
    return json(res,200,{ok:true,note:'Unlinked. Shared couple data is deleted with the couple record; your own account and letters remain.'}); }

  // --- safety: report + block (never paywalled, partner is not notified) ---
  const REPORT_REASONS=['harassment','coercion_or_control','impersonation',
    'sexual_content','threats_or_safety','spam_or_scam','other'];
  if(p==='/api/safety/report'&&m==='POST'){ if(!needAuth())return;
    const target=body.target==='content'?'content':'partner';
    const reason=typeof body.reason==='string'?body.reason:'';
    if(!REPORT_REASONS.includes(reason))
      return json(res,400,{error:'Pick a reason for the report.'});
    const details=cleanText(body.details,1000,{multiline:true})||'';
    const targetRef=cleanOrNull(body.target_ref,120);
    if(target==='content'&&!details)
      return json(res,400,{error:'Tell us briefly what content you are reporting.'});
    const partner=partnerOf(user);
    if(target==='partner'&&!partner)
      return json(res,409,{error:'You are not connected to a partner right now. You can still report content, or email support.'});
    const repKey='report:'+user.id;
    if(rateLimited(repKey,envInt('REPORT_RATE_LIMIT',5),3600e3))
      return json(res,429,{error:'You have sent several reports already — we have them. Wait a little, or email support if it is urgent.'});
    noteAttempt(repKey);
    const id=db.prepare(`INSERT INTO reports(reporter_id,reported_user_id,couple_id,target_type,target_ref,reason,details)
      VALUES(?,?,?,?,?,?,?)`)
      .run(user.id,partner?partner.id:null,user.couple_id||null,target,targetRef,reason,details||null).lastInsertRowid;
    return json(res,201,{ok:true,reportId:id,status:'open',
      note:'Report received and stored for review. Your partner is not notified.',
      suggestion:partner?'If you do not feel safe, you can unlink now (shared couple data is deleted) or block them below — blocking unlinks you and stops them reconnecting with you.':null,
      canUnlink:!!partner,canBlock:!!partner}); }
  if(p==='/api/safety/reports'&&m==='GET'){ if(!needAuth())return;
    return json(res,200,{reports:db.prepare(
      'SELECT id,target_type,reason,status,created_at FROM reports WHERE reporter_id=? ORDER BY id DESC').all(user.id)}); }
  if(p==='/api/safety/block'&&m==='POST'){ if(!needAuth())return;
    if(body.confirm!=='BLOCK') return json(res,400,{error:'Type BLOCK to confirm.'});
    const partner=partnerOf(user);
    if(!partner) return json(res,409,{error:'You are not connected to a partner right now.'});
    tx(()=>{ db.prepare('INSERT OR IGNORE INTO blocks(blocker_id,blocked_id) VALUES(?,?)').run(user.id,partner.id);
      dissolveCouple(user.couple_id); }); // block = unlink + no reconnect (checked on invite accept)
    return json(res,200,{ok:true,blocked:true,
      note:'Blocked and unlinked. Shared couple data is deleted, and this person cannot reconnect with you. You can undo this in the Us tab.'}); }
  if(p==='/api/safety/blocks'&&m==='GET'){ if(!needAuth())return;
    return json(res,200,{blocks:db.prepare(
      `SELECT b.blocked_id AS userId,u.name,b.created_at FROM blocks b
       LEFT JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=? ORDER BY b.created_at DESC`).all(user.id)}); }
  if(p==='/api/safety/block'&&m==='DELETE'){ if(!needAuth())return;
    if(!isSafeId(body.userId)) return json(res,400,{error:'Pick who to unblock.'});
    const r=db.prepare('DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?').run(user.id,body.userId);
    if(!r.changes) return json(res,404,{error:'That person is not blocked by you.'});
    return json(res,200,{ok:true,note:'Unblocked. Nothing reconnects automatically — connecting again needs a fresh invite code.'}); }

  // --- today ---
  if(p==='/api/today'&&m==='GET'){ if(!needCouple())return;
    const day=coupleDay();
    const coupleRow=db.prepare('SELECT * FROM couples WHERE id=?').get(user.couple_id);
    const question=C.questionForDay(user.couple_id+':'+(coupleRow?.created_at||''),day,coupleRow?.created_at);
    const rows=db.prepare('SELECT * FROM daily_answers WHERE couple_id=? AND day=?').all(user.couple_id,day);
    const mine=rows.find(r=>r.user_id===user.id), theirs=rows.find(r=>r.user_id!==user.id);
    // streak: consecutive days (ending today or yesterday) where both
    // answered — one indexed query, however long the streak runs.
    const bothDays=new Set(db.prepare(`SELECT day FROM daily_answers WHERE couple_id=?
      GROUP BY day HAVING COUNT(DISTINCT user_id)>=2`).all(user.couple_id).map(r=>r.day));
    let streak=0; const d=new Date(day+'T12:00:00Z');
    if(!bothDays.has(day)) d.setUTCDate(d.getUTCDate()-1); // today still open
    while(bothDays.has(d.toISOString().slice(0,10))){ streak++; d.setUTCDate(d.getUTCDate()-1); }
    return json(res,200,{day,question,myAnswer:mine?.answer||null,
      partnerAnswered:!!theirs,partnerAnswer:(mine&&theirs)?theirs.answer:null,streak}); }
  if(p==='/api/today/answer'&&m==='POST'){ if(!needCouple())return;
    const answer=cleanText(body.answer,2000,{multiline:true});
    if(!answer) return json(res,400,{error:'Write something, even one line.'});
    const day=coupleDay();
    const sealed=tx(()=>{ // seal check + write atomically
      const rows=db.prepare('SELECT user_id FROM daily_answers WHERE couple_id=? AND day=?').all(user.couple_id,day);
      if(rows.length>=2&&rows.some(r=>r.user_id===user.id)) return true;
      const coupleRow=db.prepare('SELECT * FROM couples WHERE id=?').get(user.couple_id);
      const question=C.questionForDay(user.couple_id+':'+(coupleRow?.created_at||''),day,coupleRow?.created_at);
      db.prepare('INSERT INTO daily_answers(couple_id,user_id,day,question,answer) VALUES(?,?,?,?,?) ON CONFLICT(couple_id,user_id,day) DO UPDATE SET answer=excluded.answer')
        .run(user.couple_id,user.id,day,question,answer);
      return false; });
    if(sealed) return json(res,409,{error:'You have both answered — today\'s answers are sealed with love.'});
    return json(res,200,{ok:true}); }

  // --- goals ---
  if(p==='/api/goals'&&m==='GET'){ if(!needCouple())return;
    const goals=db.prepare('SELECT * FROM goals WHERE couple_id=? ORDER BY id DESC').all(user.couple_id);
    for(const g of goals) g.checkins=db.prepare('SELECT * FROM goal_checkins WHERE goal_id=? ORDER BY id DESC LIMIT 10').all(g.id);
    const reviews=db.prepare('SELECT * FROM weekly_reviews WHERE couple_id=? ORDER BY id DESC LIMIT 8').all(user.couple_id);
    return json(res,200,{goals,reviews}); }
  if(p==='/api/goals'&&m==='POST'){ if(!needCouple())return;
    const goalTitle=cleanText(body.title,200);
    if(!goalTitle) return json(res,400,{error:'Give the goal a title.'});
    if(db.prepare('SELECT COUNT(*) n FROM goals WHERE couple_id=?').get(user.couple_id).n>=1000)
      return json(res,429,{error:'That is a lifetime of goals, love — celebrate some first.'});
    if(body.category!=null&&!C.GOAL_CATEGORIES.includes(body.category))
      return json(res,400,{error:'Pick one of the ten goal categories.'});
    const premium=pubUser(user).premium;
    const id=tx(()=>{ // slot check + insert atomically; couple re-verified
      const me=db.prepare('SELECT couple_id FROM users WHERE id=?').get(user.id);
      if(!me||me.couple_id!==user.couple_id) return -1;
      const active=db.prepare('SELECT COUNT(*) n FROM goals WHERE couple_id=? AND done=0').get(user.couple_id).n;
      if(active>=3&&!premium) return 0;
      return db.prepare('INSERT INTO goals(couple_id,category,title,target,created_by) VALUES(?,?,?,?,?)')
        .run(user.couple_id,body.category||'communication',goalTitle,
          cleanOrNull(body.target,200),user.id).lastInsertRowid; });
    if(id===-1) return json(res,409,{error:'Connect with your partner first (Us tab).'});
    if(id===0) return json(res,402,{error:'Free keeps 3 active goals. Premium unlocks unlimited goals.',premium:true});
    return json(res,201,{id}); }
  const gm=p.match(/^\/api\/goals\/(\d{1,15})\/(checkin|done)$/);
  if(gm&&m==='POST'){ if(!needCouple())return;
    const g=db.prepare('SELECT * FROM goals WHERE id=? AND couple_id=?').get(+gm[1],user.couple_id);
    if(!g) return json(res,404,{error:'Goal not found.'});
    if(gm[2]==='done'){ db.prepare('UPDATE goals SET done=1 WHERE id=?').run(g.id); return json(res,200,{ok:true}); }
    if(g.done) return json(res,409,{error:'That goal is done — celebrate it, then set the next one.'});
    if(typeof body.progress!=='number'||!Number.isFinite(body.progress))
      return json(res,400,{error:'Progress is a number from 0 to 100.'});
    if(db.prepare("SELECT COUNT(*) n FROM goal_checkins WHERE user_id=? AND date(created_at)=date('now')").get(user.id).n>=50)
      return json(res,429,{error:'That is plenty of check-ins for today, love.'});
    const prog=Math.max(0,Math.min(100,Math.round(body.progress)));
    db.prepare('INSERT INTO goal_checkins(goal_id,user_id,progress,note) VALUES(?,?,?,?)')
      .run(g.id,user.id,prog,cleanOrNull(body.note,500,{multiline:true}));
    return json(res,201,{ok:true}); }
  if(p==='/api/weekly-review'&&m==='POST'){ if(!needCouple())return;
    const fields=['grateful','hard','hopeful'].map(k=>
      cleanOrNull(body[k],1000,{multiline:true}));
    if(fields.every(f=>!f)) return json(res,400,{error:'Write at least one line — grateful, hard, or hopeful.'});
    const nowD=new Date(); const monday=new Date(Date.UTC(nowD.getUTCFullYear(),nowD.getUTCMonth(),nowD.getUTCDate()));
    monday.setUTCDate(monday.getUTCDate()-((monday.getUTCDay()+6)%7));
    const nextMonday=new Date(monday); nextMonday.setUTCDate(nextMonday.getUTCDate()+7);
    const duplicate=tx(()=>{ // one-per-week check + insert atomically
      if(db.prepare('SELECT id FROM weekly_reviews WHERE couple_id=? AND created_at>=? AND created_at<?')
          .get(user.couple_id,monday.toISOString().slice(0,19).replace('T',' '),
            nextMonday.toISOString().slice(0,19).replace('T',' '))) return true;
      db.prepare('INSERT INTO weekly_reviews(couple_id,user_id,grateful,hard,hopeful) VALUES(?,?,?,?,?)')
        .run(user.couple_id,user.id,...fields);
      return false; });
    if(duplicate)
      return json(res,409,{error:'This week\'s review is already written — one per week, together.'});
    return json(res,201,{ok:true}); }

  // --- dates ---
  if(p==='/api/dates'&&m==='GET'){ if(!needCouple())return;
    return json(res,200,{plans:db.prepare('SELECT * FROM date_plans WHERE couple_id=? ORDER BY when_at').all(user.couple_id),
      jar:C.DATE_JAR[Math.floor(Math.random()*C.DATE_JAR.length)]}); }
  const validDateFields=(b,partial)=>{ // returns {error} or cleaned fields
    const out={};
    if(!partial||b.title!==undefined){ const t=cleanText(b.title,200);
        if(!t) return {error:'Name the date.'}; out.title=t; }
    if(b.place!==undefined) out.place=cleanOrNull(b.place,200);
    if(b.when_at!==undefined){
      if(b.when_at===null||b.when_at==='') out.when_at=null;
      else { // strict ISO; Date.parse alone rolls 2026-02-30 into March
        const m=typeof b.when_at==='string'&&b.when_at.match(
          /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?)?$/);
        const d=m?new Date(b.when_at.length===10?b.when_at+'T12:00:00Z':b.when_at):null;
        const real=m&&!isNaN(d)&&+m[1]>=1900&&+m[1]<=2200&&+m[2]>=1&&+m[2]<=12&&
          +m[3]>=1&&+m[3]<=new Date(Date.UTC(+m[1],+m[2],0)).getUTCDate()&&
          (m[4]===undefined||(+m[4]<=23&&+m[5]<=59&&(+m[6]||0)<=59));
        if(!real) return {error:'Pick a real date and time.'};
        out.when_at=d.toISOString(); } }
    if(b.budget!==undefined&&b.budget!==''&&b.budget!==null){
      const n=(typeof b.budget==='number'||typeof b.budget==='string')?Number(b.budget):NaN;
      if(!Number.isFinite(n)||n<0||n>1e12) return {error:'Budget cannot be negative.'};
      out.budget=Math.round(n*100+1e-9)/100; } // epsilon: 2500.555*100 is 250055.4999… in float
    else if(b.budget!==undefined) out.budget=null;
    if(b.currency!==undefined){ const cur=String(b.currency||'NGN').toUpperCase();
      if(!validCurrency(cur)) return {error:'Pick a valid currency code.'}; out.currency=cur; }
    if(b.note!==undefined) out.note=cleanOrNull(b.note,500,{multiline:true});
    return out; };
  if(p==='/api/dates'&&m==='POST'){ if(!needCouple())return;
    if(db.prepare('SELECT COUNT(*) n FROM date_plans WHERE couple_id=?').get(user.couple_id).n>=500)
      return json(res,429,{error:'That is plenty of date plans, love — delete an old one first.'});
    const f=validDateFields(body,false); if(f.error) return json(res,400,{error:f.error});
    const id=db.prepare('INSERT INTO date_plans(couple_id,title,place,when_at,budget,currency,note,created_by) VALUES(?,?,?,?,?,?,?,?)')
      .run(user.couple_id,f.title,f.place??null,f.when_at??null,f.budget??null,
        f.currency||user.currency||'NGN',f.note??null,user.id).lastInsertRowid;
    return json(res,201,{id}); }
  const dm=p.match(/^\/api\/dates\/(\d{1,15})$/);
  if(dm&&(m==='PATCH'||m==='DELETE')){ if(!needCouple())return;
    const plan=db.prepare('SELECT * FROM date_plans WHERE id=? AND couple_id=?').get(+dm[1],user.couple_id);
    if(!plan) return json(res,404,{error:'Date not found.'});
    if(m==='DELETE'){ tx(()=>{ // its pledges go too: a recycled rowid must
        // never re-attach an old pledge to an unrelated new date
        db.prepare("DELETE FROM contributions WHERE couple_id=? AND kind='date' AND ref_id=?")
          .run(user.couple_id,plan.id);
        db.prepare('DELETE FROM date_plans WHERE id=?').run(plan.id); });
      return json(res,200,{ok:true}); }
    const f=validDateFields(body,true); if(f.error) return json(res,400,{error:f.error});
    const next={...plan,...f};
    db.prepare('UPDATE date_plans SET title=?,place=?,when_at=?,budget=?,currency=?,note=? WHERE id=?')
      .run(next.title,next.place,next.when_at,next.budget,next.currency,next.note,plan.id);
    return json(res,200,{plan:db.prepare('SELECT * FROM date_plans WHERE id=?').get(plan.id)}); }

  // --- letters ---
  if(p==='/api/letters'&&m==='GET'){ if(!needAuth())return;
    const letters=db.prepare('SELECT * FROM letters WHERE creator_id=? ORDER BY id DESC').all(user.id);
    for(const l of letters){ l.questions=JSON.parse(l.questions);
      l.answerCount=db.prepare('SELECT COUNT(*) n FROM letter_answers WHERE letter_id=?').get(l.id).n;
      l.answers=db.prepare('SELECT * FROM letter_answers WHERE letter_id=? ORDER BY id DESC LIMIT 20').all(l.id)
        .map(a=>({...a,answers:JSON.parse(a.answers)})); l.link=`/l/${l.slug}`; }
    return json(res,200,{letters}); }
  const letterMatch=p.match(/^\/api\/letters\/(\d{1,15})(\/close)?$/);
  if(letterMatch&&(m==='DELETE'||(m==='POST'&&letterMatch[2]))){ if(!needAuth())return;
    const letter=db.prepare('SELECT * FROM letters WHERE id=? AND creator_id=?').get(+letterMatch[1],user.id);
    if(!letter) return json(res,404,{error:'Letter not found.'});
    if(m==='DELETE'){ tx(()=>{ db.prepare('DELETE FROM letter_answers WHERE letter_id=?').run(letter.id);
      db.prepare('DELETE FROM letters WHERE id=?').run(letter.id); });
      return json(res,200,{ok:true,note:'Letter deleted — its link no longer opens.'}); }
    if(letter.closed_at) return json(res,200,{ok:true,closed:true,note:'Already closed.'});
    db.prepare('UPDATE letters SET closed_at=CURRENT_TIMESTAMP WHERE id=?').run(letter.id);
    return json(res,200,{ok:true,closed:true,note:'Letter closed — no new answers can be added.'}); }
  if(p==='/api/letters'&&m==='POST'){ if(!needAuth())return;
    if(db.prepare('SELECT COUNT(*) n FROM letters WHERE creator_id=?').get(user.id).n>=200)
      return json(res,429,{error:'That is a lot of letters, love — delete an old one first.'});
    const t=(typeof body.template==='string'&&Object.hasOwn(C.LETTER_TEMPLATES,body.template))
      ?C.LETTER_TEMPLATES[body.template]:C.LETTER_TEMPLATES['just-because'];
    const custom=Array.isArray(body.questions)
      ?body.questions.map(q=>cleanText(q,300)).filter(Boolean).slice(0,6):[];
    const questions=custom.length?custom:t.questions;
    const title=cleanText(body.title,120)||t.title;
    const intro=cleanText(body.intro,300)||t.intro;
    const letterBody=cleanOrNull(body.body,5000,{multiline:true,trim:false});
    let slug=null;
    for(let attempt=0;attempt<10&&!slug;attempt++){ const candidate=rand(9);
      try{ db.prepare('INSERT INTO letters(slug,creator_id,template,title,intro,body,questions) VALUES(?,?,?,?,?,?,?)')
        .run(candidate,user.id,(typeof body.template==='string'&&Object.hasOwn(C.LETTER_TEMPLATES,body.template))?body.template:'just-because',
          title,intro,letterBody,JSON.stringify(questions));
        slug=candidate; }
      catch(e){ if(!/UNIQUE/.test(e.message)) throw e; } } // slug collision: retry, never 500
    if(!slug) return json(res,500,{error:'Something broke on our side.'});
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
    const latest=[...allMoments].sort((x,y)=>String(x.at||'').localeCompare(String(y.at||''))||x.gameId-y.gameId).slice(-5);
    return json(res,200,{games,played:games.length,wins,
      winStreak:streak?{who:streakWho,whoName:nameOf(streakWho),count:streak}:null,
      bestMoments:{captures:allMoments.filter(mo=>mo.type==='capture').length,latest},
      memories:db.prepare('SELECT * FROM memories WHERE couple_id=? ORDER BY id DESC LIMIT 20').all(user.couple_id)}); }
  if(p==='/api/memories'&&m==='GET'){ if(!needCouple())return;
    return json(res,200,{memories:db.prepare('SELECT * FROM memories WHERE couple_id=? ORDER BY id DESC').all(user.couple_id)}); }
  if(p==='/api/ludo'&&m==='POST'){ if(!needCouple())return;
    const existing=currentGame();
    if(existing){ const es=JSON.parse(existing.state);
      if(es.winner===null) return json(res,409,{error:'A game is already in play — finish it first, my love.'});
      return json(res,409,{error:'That game is finished — ask for a rematch so your love can accept it.'}); }
    const partner=partnerOf(user);
    const stake=cleanOrNull(body.stake,140);
    const id=db.prepare("INSERT INTO ludo_games(couple_id,p0,p1,state,stake,status) VALUES(?,?,?,?,?,'playing')")
      .run(user.couple_id,user.id,partner.id,JSON.stringify(Ludo.newGame()),stake).lastInsertRowid;
    return json(res,201,{game:gameView(db.prepare('SELECT * FROM ludo_games WHERE id=?').get(id))}); }
  if(p==='/api/ludo/rematch'&&m==='POST'){ if(!needCouple())return;
    const g=currentGame(); if(!g) return json(res,404,{error:'No game yet — start one.'});
    const s=JSON.parse(g.state);
    if(s.winner===null) return json(res,409,{error:'Finish this game first, my love. Then rematch.'});
    if(g.rematch_by&&g.rematch_by!==user.id) return json(res,409,{error:'Your love already asked for a rematch — accept it below.'});
    db.prepare('UPDATE ludo_games SET rematch_by=?,rematch_stake=?,rematch_loser_first=? WHERE id=?')
      .run(user.id,cleanOrNull(body.stake,140)||g.stake||null,body.loserFirst===false?0:1,g.id);
    return json(res,200,{game:gameView(db.prepare('SELECT * FROM ludo_games WHERE id=?').get(g.id)),
      note:'Rematch asked. It starts when your love accepts — nobody is dragged into a game.'}); }
  if(p==='/api/ludo/rematch/accept'&&m==='POST'){ if(!needCouple())return;
    const g=currentGame(); if(!g||!g.rematch_by) return json(res,409,{error:'No rematch waiting.'});
    if(g.rematch_by===user.id) return json(res,403,{error:'Your love has to accept your rematch — that is the romance of it.'});
    const s=JSON.parse(g.state); const loser=s.winner===null?null:1-s.winner;
    const fresh=Ludo.newGame();
    if(g.rematch_loser_first!==0&&loser!==null) fresh.turn=loser; // loser goes first
    let id; try{ id=tx(()=>{ const claim=db.prepare(
        'UPDATE ludo_games SET rematch_by=NULL WHERE id=? AND rematch_by=?').run(g.id,g.rematch_by);
      if(!claim.changes) throw Object.assign(new Error('raced'),{code:'REMATCH_RACED'});
      return db.prepare("INSERT INTO ludo_games(couple_id,p0,p1,state,stake,status,rematch_of) VALUES(?,?,?,?,?,'playing',?)")
        .run(user.couple_id,g.p0,g.p1,JSON.stringify(fresh),g.rematch_stake||g.stake||null,g.id).lastInsertRowid; }); }
    catch(e){ if(e.code!=='REMATCH_RACED') throw e;
      return json(res,409,{error:'No rematch waiting.'}); }
    return json(res,201,{game:gameView(db.prepare('SELECT * FROM ludo_games WHERE id=?').get(id))}); }
  if(p==='/api/ludo/rematch/decline'&&m==='POST'){ if(!needCouple())return;
    const g=currentGame();
    if(!g||!g.rematch_by) return json(res,409,{error:'No rematch waiting to decline.'});
    const mine=g.rematch_by===user.id;
    db.prepare('UPDATE ludo_games SET rematch_by=NULL WHERE id=?').run(g.id);
    return json(res,200,{game:gameView(currentGame()),
      note:mine?'Rematch request withdrawn.':'Rematch declined kindly. The winner keeps bragging rights — for now.'}); }
  if(p==='/api/ludo/save-memory'&&m==='POST'){ if(!needCouple())return;
    const g=currentGame(); if(!g) return json(res,404,{error:'No game to save.'});
    const s=JSON.parse(g.state); if(s.winner===null) return json(res,409,{error:'Finish the game first, then save the memory.'});
    const already=db.prepare('SELECT * FROM memories WHERE game_id=?').get(g.id);
    if(already) return json(res,409,{error:'That game is already saved in your memories.',memory:already});
    const winnerId=s.winner===0?g.p0:g.p1;
    const title=`Ludo night — ${nameOf(winnerId)} won${g.stake?` (${g.stake})`:''}`;
    const bodyText=cleanText(body.note,500,{multiline:true})||
      `${nameOf(winnerId)} brought all four pieces home. Score ${JSON.stringify(scoreOf(s).home)} pieces home. Still us.`;
    const id=db.prepare("INSERT INTO memories(couple_id,kind,title,body,game_id,created_by) VALUES(?,'game',?,?,?,?)")
      .run(user.couple_id,title,bodyText,g.id,user.id).lastInsertRowid;
    return json(res,201,{memory:db.prepare('SELECT * FROM memories WHERE id=?').get(id)}); }
  if((p==='/api/ludo/roll'||p==='/api/ludo/move'||p==='/api/ludo/taunt'||p==='/api/ludo/line')&&m==='POST'){ if(!needCouple())return;
    return tx(()=>{ // state read-modify-write atomically (no lost taunts/moves)
    const g=currentGame(); if(!g) return json(res,404,{error:'No game yet — start one.'});
    const me=user.id===g.p0?0:1; let s=JSON.parse(g.state);
    try{
      if(p.endsWith('taunt')||p.endsWith('line')){ const messages=JSON.parse(g.taunts||'[]');
        let text=cleanText(body.text,200)||'',
          category=(typeof body.category==='string'&&Object.hasOwn(C.ROMANTIC_LINES,body.category))?body.category:'free';
        if(body.category!==undefined&&body.index!==undefined){ const lines=category!=='free'?C.ROMANTIC_LINES[category]:null;
          if(!lines||!isInt(body.index)||body.index<0||body.index>=lines.length)
            return json(res,400,{error:'Pick one of the romantic lines, or write your own.'});
          text=lines[body.index]; }
        if(!text) return json(res,400,{error:'Say something sweet first.'});
        messages.push({by:user.special_name||user.name,byId:user.id,text,category,at:new Date().toISOString()});
        db.prepare('UPDATE ludo_games SET taunts=? WHERE id=?').run(JSON.stringify(messages.slice(-50)),g.id);
      } else if(p.endsWith('roll')){ if(s.turn!==me) return json(res,409,{error:"Your love's turn."});
        s=Ludo.roll(s).state;
        db.prepare('UPDATE ludo_games SET state=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(JSON.stringify(s),g.id);
      } else { if(!isInt(body.piece)||body.piece<0||body.piece>3)
          return json(res,400,{error:'Pick a piece (0–3).'});
        const before=s.pieces[me][body.piece];
        const result=Ludo.move(s,me,body.piece); s=result.state;
        const moments=JSON.parse(g.moments||'[]');
        if(result.captured.length) moments.push({type:'capture',by:user.id,byName:user.special_name||user.name,
          text:`${user.special_name||user.name} captured ${result.captured.length} piece${result.captured.length>1?'s':''} — and already had the heart.`,
          at:new Date().toISOString()});
        if(s.pieces[me][body.piece]===56&&before!==56) moments.push({type:'home',by:user.id,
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
    return json(res,200,{game:gameView(db.prepare('SELECT * FROM ludo_games WHERE id=?').get(g.id))}); }); }

  // --- care (default private; partner sees only what is shared) ---
  const careView=(uid)=>{ const raw=db.prepare('SELECT * FROM care_settings WHERE user_id=?').get(uid)
      ||{sharing:'private',cycle_len:28,period_len:5};
    const set={...raw,
      cycle_len:(isInt(raw.cycle_len)&&raw.cycle_len>=15&&raw.cycle_len<=60)?raw.cycle_len:28,
      period_len:(isInt(raw.period_len)&&raw.period_len>=1&&raw.period_len<=14)?raw.period_len:5};
    const logs=db.prepare('SELECT * FROM care_logs WHERE user_id=? ORDER BY start_date DESC').all(uid);
    let predictions=[];
    if(logs.length){ const last=new Date(logs[0].start_date+'T12:00:00Z');
      const today=new Date().toISOString().slice(0,10);
      // Roll forward past stale cycles (arithmetically — a log from 2000
      // is ~490 cycles): predictions are always upcoming, never a loop.
      let first=new Date(last); first.setUTCDate(first.getUTCDate()+set.cycle_len);
      const overdue=Math.floor((Date.parse(today+'T12:00:00Z')-first.getTime())/864e5);
      if(overdue>=0) first.setUTCDate(first.getUTCDate()+
        set.cycle_len*(Math.floor(overdue/set.cycle_len)+1));
      for(let i=0;i<3;i++){ const d=new Date(first); d.setUTCDate(d.getUTCDate()+set.cycle_len*i);
        predictions.push(d.toISOString().slice(0,10)); } }
    return {settings:set,logs,predictions,estimateNote:'Estimate only — bodies vary. Not medical or contraception advice.'}; };
  if(p==='/api/care'&&m==='GET'){ if(!needAuth())return; return json(res,200,careView(user.id)); }
  if(p==='/api/care/log'&&m==='POST'){ if(!needAuth())return;
    const consent=db.prepare('SELECT consent_at FROM care_settings WHERE user_id=?').get(user.id);
    if(!consent?.consent_at){ if(body.consent!==true)
        return json(res,400,{error:'Care needs your explicit consent first — tick the consent box to log your first period start.',needsConsent:true});
      db.prepare(`INSERT INTO care_settings(user_id,sharing,cycle_len,period_len,consent_at)
        VALUES(?,'private',28,5,CURRENT_TIMESTAMP) ON CONFLICT(user_id) DO UPDATE SET consent_at=CURRENT_TIMESTAMP`).run(user.id); }
    const sd=typeof body.start_date==='string'?body.start_date:'';
    const parsed=/^\d{4}-\d{2}-\d{2}$/.test(sd)?new Date(sd+'T12:00:00Z'):null;
    if(!parsed||isNaN(parsed)||parsed.toISOString().slice(0,10)!==sd)
      return json(res,400,{error:'Pick a real start date.'});
    if(sd>new Date(Date.now()+864e5).toISOString().slice(0,10))
      return json(res,400,{error:'That date is in the future — log it when it starts.'});
    if(sd<'2000-01-01') return json(res,400,{error:'Pick a real start date.'});
    if(db.prepare('SELECT id FROM care_logs WHERE user_id=? AND start_date=?').get(user.id,sd))
      return json(res,409,{error:'That start date is already logged.'});
    if(db.prepare('SELECT COUNT(*) n FROM care_logs WHERE user_id=?').get(user.id).n>=1000)
      return json(res,429,{error:'That is a lifetime of logs, love — delete an old one first.'});
    db.prepare('INSERT INTO care_logs(user_id,start_date,note) VALUES(?,?,?)')
      .run(user.id,sd,cleanOrNull(body.note,500,{multiline:true}));
    return json(res,201,careView(user.id)); }
  const clm=p.match(/^\/api\/care\/log\/(\d{1,15})$/);
  if(clm&&m==='DELETE'){ if(!needAuth())return;
    const r=db.prepare('DELETE FROM care_logs WHERE id=? AND user_id=?').run(+clm[1],user.id);
    if(!r.changes) return json(res,404,{error:'Log not found.'});
    return json(res,200,careView(user.id)); }
  if(p==='/api/care/all'&&m==='DELETE'){ if(!needAuth())return;
    if(body.confirm!=='DELETE') return json(res,400,{error:'Type DELETE to withdraw Care consent and erase all Care data.'});
    tx(()=>{ db.prepare('DELETE FROM care_logs WHERE user_id=?').run(user.id);
      db.prepare('DELETE FROM care_settings WHERE user_id=?').run(user.id); });
    return json(res,200,{ok:true,note:'All Care logs and settings erased; consent withdrawn.'}); }
  if(p==='/api/care/settings'&&m==='PATCH'){ if(!needAuth())return;
    const cur=db.prepare('SELECT * FROM care_settings WHERE user_id=?').get(user.id)
      ||{sharing:'private',cycle_len:28,period_len:5};
    // Partial PATCH: omitted fields keep their current values.
    let sharing=cur.sharing, cycle=cur.cycle_len, period=cur.period_len;
    if(body.sharing!==undefined){ if(!['private','dates','reminders'].includes(body.sharing))
        return json(res,400,{error:'Sharing can be private, dates, or reminders.'});
      sharing=body.sharing; }
    if(body.cycle_len!==undefined){ if(!isInt(body.cycle_len))
        return json(res,400,{error:'Cycle length is a whole number of days.'});
      cycle=Math.max(15,Math.min(60,body.cycle_len)); }
    if(body.period_len!==undefined){ if(!isInt(body.period_len))
        return json(res,400,{error:'Period length is a whole number of days.'});
      period=Math.max(1,Math.min(14,body.period_len)); }
    db.prepare(`INSERT INTO care_settings(user_id,sharing,cycle_len,period_len) VALUES(?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET sharing=excluded.sharing,cycle_len=excluded.cycle_len,period_len=excluded.period_len`)
      .run(user.id,sharing,cycle,period);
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
  const giftExpired=g=>g.status==='active'&&g.expires_at&&g.expires_at<=new Date().toISOString();
  const giftView=(g,viewer)=>{ const payer=db.prepare('SELECT name,special_name FROM users WHERE id=?').get(g.payer_id);
    const recip=g.recipient_id?db.prepare('SELECT name,special_name FROM users WHERE id=?').get(g.recipient_id):null;
    return {id:g.id,kind:g.kind,plan:g.plan,amount:g.amount,currency:g.currency,
      // Message is the payer's until the gift is ACTIVE: a quiet pending
      // gift must not leak its letter before payment lands.
      message:(viewer.id===g.payer_id||(viewer.id===g.recipient_id&&g.status==='active'))?g.message:null,
      reveal:g.reveal,renewal:g.renewal,status:g.status,startsAt:g.starts_at,expiresAt:g.expires_at,
      seen:!!g.seen_at,createdAt:g.created_at,
      payerName:payer?.special_name||payer?.name||null,recipientName:recip?.special_name||recip?.name||null,
      mine:g.payer_id===viewer.id,forMe:g.recipient_id===viewer.id}; };
  if(p==='/api/premium'&&m==='GET'){ if(!needAuth())return;
    const all=db.prepare('SELECT * FROM premium_gifts WHERE payer_id=? OR recipient_id=? ORDER BY id DESC').all(user.id,user.id);
    // A pending surprise stays hidden from the recipient until payment activates it.
    const visible=all.filter(g=>g.payer_id===user.id||
      (user.couple_id&&g.couple_id===user.couple_id&&(g.status==='active'||g.reveal==='quiet')));
    return json(res,200,{premium:pubUser(user).premium,premiumUntil:premiumUntilFor(user),
      plans:Object.values(PLANS),romanticLines:C.ROMANTIC_LINES,gameStakes:C.GAME_STAKES,gifts:visible.map(g=>giftView(g,user)),
      paymentsConfigured:!!process.env.SQUAD_SECRET_KEY}); }
  if(p==='/api/premium/checkout'&&m==='POST'){ if(!needAuth())return;
    const plan=(typeof body.plan==='string'&&Object.hasOwn(PLANS,body.plan))?PLANS[body.plan]:null;
    if(!plan) return json(res,400,{error:'Choose monthly (₦1,000) or yearly (₦10,000).'});
    const mode=body.mode==='gift'?'gift':'us';
    const partner=partnerOf(user);
    if(mode==='gift'&&!partner) return json(res,409,{error:'Connect with your partner first, then you can gift them Premium.'});
    // Pay-for-us is never a secret from the partner; only gifts can surprise.
    const reveal=mode==='us'?'quiet':(body.reveal==='quiet'?'quiet':'surprise');
    let renewal=['payer','partner','none'].includes(body.renewal)?body.renewal:'payer';
    if(renewal==='partner'&&mode!=='gift') return json(res,400,{error:'Partner renewal only applies to a gift — and only if they personally accept it later. Nobody is charged without their own consent.'});
    // Payer may ASK partner to take over renewal; it only becomes 'partner'
    // when the recipient personally accepts via the renewal endpoint.
    if(renewal==='partner') renewal='partner_pending';
    const message=cleanOrNull(body.message,500,{multiline:true});
    const gift=tx(()=>{ // pending cap + insert atomically
      if(db.prepare("SELECT COUNT(*) n FROM premium_gifts WHERE payer_id=? AND status='pending_payment'").get(user.id).n>=10)
        return null;
      const giftId=db.prepare(`INSERT INTO premium_gifts(couple_id,kind,payer_id,recipient_id,plan,amount,currency,message,reveal,renewal,status,provider)
        VALUES(?,?,?,?,?,?,?,?,?,?,'pending_payment','squad')`)
        .run(user.couple_id||null,mode,user.id,partner?partner.id:null,plan.id,plan.amount,plan.currency,message,reveal,renewal).lastInsertRowid;
      return db.prepare('SELECT * FROM premium_gifts WHERE id=?').get(giftId); });
    if(!gift) return json(res,429,{error:'Too many unpaid checkouts waiting — cancel one first.'});
    if(!process.env.SQUAD_SECRET_KEY) return json(res,501,{error:'Payments are not configured yet (SQUAD_SECRET_KEY missing). Nothing was charged and Premium is not active yet — your '+(mode==='gift'?'gift':'payment')+' is saved as pending.',configured:false,gift:giftView(gift,user)});
    // Real Squad init goes here once keys exist (POST https://api-d.squadco.com/transaction/initiate
    // with Bearer SQUAD_SECRET_KEY, amount in kobo: monthly 100000, yearly 1000000,
    // metadata {gift_id, payer_id, recipient_id, plan} so the webhook can activate both partners).
    return json(res,501,{error:'Squad keys present but checkout wiring is pending verification against Squad docs/sandbox. Nothing was charged.',configured:true,gift:giftView(gift,user)}); }
  const giftMatch=p.match(/^\/api\/premium\/gifts\/(\d{1,15})\/(cancel|seen|renewal)$/);
  if(giftMatch&&m==='POST'){ if(!needAuth())return;
    const g=db.prepare('SELECT * FROM premium_gifts WHERE id=?').get(+giftMatch[1]);
    if(!g||(g.payer_id!==user.id&&g.recipient_id!==user.id)) return json(res,404,{error:'Gift not found.'});
    const isRecipient=g.recipient_id===user.id&&g.payer_id!==user.id;
    // Pending surprise: recipient must not even learn it exists.
    if(isRecipient&&g.status==='pending_payment'&&g.reveal==='surprise')
      return json(res,404,{error:'Gift not found.'});
    // Ex-partner revoked: recipient rights live only inside the current couple.
    const stillPartner=isRecipient&&user.couple_id&&g.couple_id===user.couple_id&&
      partnerOf(user)?.id===g.payer_id;
    if(isRecipient&&!stillPartner) return json(res,404,{error:'Gift not found.'});
    const expired=giftExpired(g);
    if(giftMatch[2]==='seen'){
      if(g.recipient_id!==user.id) return json(res,403,{error:'Only the person who received the gift can open the reveal.'});
      if(g.kind!=='gift'||g.status!=='active'||expired)
        return json(res,409,{error:'This gift is not ready to open.'});
      db.prepare('UPDATE premium_gifts SET seen_at=CURRENT_TIMESTAMP WHERE id=?').run(g.id); }
    else if(giftMatch[2]==='cancel'){ if(g.payer_id!==user.id) return json(res,403,{error:'Only the payer can cancel renewal.'});
      if(!['pending_payment','active'].includes(g.status)||expired)
        return json(res,409,{error:'This gift is already '+(expired?'expired':g.status)+'.'});
      // Pending cancels now; active keeps access to expiry, renewal stops.
      db.prepare("UPDATE premium_gifts SET status=?,renewal='none' WHERE id=?")
        .run(g.status==='pending_payment'?'cancelled':'active',g.id); }
    else { const want=body.renewal;
      if(!['payer','partner','none'].includes(want)) return json(res,400,{error:'Renewal can be payer, partner, or none.'});
      if(g.status!=='active'||expired)
        return json(res,409,{error:'Renewal can only change on an active gift.'});
      if(want==='partner'&&g.kind!=='gift')
        return json(res,403,{error:'Pay-for-us renewal stays with the payer — partner takeover is for gifts only.'});
      if(want==='partner'&&g.recipient_id!==user.id)
        return json(res,403,{error:'Your partner can only take over renewal by accepting it themselves — nobody is charged without their own consent.'});
      if(want==='payer'&&g.payer_id!==user.id) return json(res,403,{error:'Only the payer can put renewal back on themselves.'});
      if(want==='none'&&g.kind!=='gift'&&g.payer_id!==user.id)
        return json(res,403,{error:'Only the payer can stop pay-for-us renewal.'});
      if(want==='none'&&g.payer_id!==user.id&&g.recipient_id!==user.id) return json(res,403,{error:'Not yours to change.'});
      db.prepare('UPDATE premium_gifts SET renewal=? WHERE id=?').run(want,g.id); }
    return json(res,200,{gift:giftView(db.prepare('SELECT * FROM premium_gifts WHERE id=?').get(g.id),user)}); }
  if(p==='/api/premium/webhook'&&m==='POST'){
    if(!process.env.SQUAD_WEBHOOK_SECRET) return json(res,501,{error:'Webhook secret not configured.'});
    // HMAC over the RAW request bytes — re-serialised JSON is not the signed body.
    const sig=String(req.headers['x-squad-encrypted-body']||'').toUpperCase();
    const expect=crypto.createHmac('sha512',process.env.SQUAD_WEBHOOK_SECRET).update(rawBody).digest('hex').toUpperCase();
    if(sig.length!==expect.length||!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(expect)))
      return json(res,401,{error:'Bad signature.'});
    const data=(body.data&&typeof body.data==='object'&&!Array.isArray(body.data))?body.data:body;
    const meta=(data.metadata&&typeof data.metadata==='object')?data.metadata:
      ((data.meta&&typeof data.meta==='object')?data.meta:{});
    const gidRaw=meta.gift_id!==undefined?meta.gift_id:data.gift_id;
    const giftId=isInt(gidRaw)?gidRaw:(typeof gidRaw==='string'&&/^\d+$/.test(gidRaw)?+gidRaw:0);
    // Exact success allowlist — 'unsuccessful' must never match /success/.
    const SUCCESS=new Set(['charge_success','success','successful','transaction_success',
      'payment_success','charge.success','payment.successful']);
    const states=[body.event,data.transaction_status,data.status]
      .filter(v=>typeof v==='string').map(v=>v.trim().toLowerCase());
    const ok=states.some(v=>SUCCESS.has(v))&&
      !states.some(v=>/fail|unsuccess|declin|revers|refund|cancel|pending|abandon/.test(v));
    const no=(note)=>json(res,200,{ok:true,activated:false,note});
    if(!ok||!giftId) return no('Signature verified; not a success event for a gift.');
    const g=db.prepare("SELECT * FROM premium_gifts WHERE id=? AND status='pending_payment'").get(giftId);
    if(!g) return no('Signature verified; no pending gift matched this event.');
    // Amount in kobo ONLY, currency NGN, both required.
    if(!isInt(data.amount)||data.amount!==g.amount*100) return no('Amount mismatch (kobo).');
    if(String(data.currency||'').toUpperCase()!=='NGN') return no('Currency mismatch.');
    // Metadata, when present, must name this gift's people/plan.
    if(meta.payer_id!==undefined&&+meta.payer_id!==g.payer_id) return no('Payer mismatch.');
    if(meta.recipient_id!==undefined&&+meta.recipient_id!==(g.recipient_id||0)) return no('Recipient mismatch.');
    if(meta.plan!==undefined&&meta.plan!==g.plan) return no('Plan mismatch.');
    if(meta.couple_id!==undefined&&+meta.couple_id!==(g.couple_id||0)) return no('Couple mismatch.');
    const ref=String(data.transaction_ref||data.reference||'').trim();
    if(!ref||ref.length>200) return no('Missing provider reference.');
    if(db.prepare('SELECT id FROM premium_gifts WHERE provider_ref=? AND id<>?').get(ref,g.id))
      return no('Provider reference already used.');
    // Dissolved couple: a couple payment cannot activate after unlink/delete.
    const payer=db.prepare('SELECT * FROM users WHERE id=?').get(g.payer_id);
    if(!payer) return no('Payer account gone.');
    if(g.recipient_id){ const recip=db.prepare('SELECT * FROM users WHERE id=?').get(g.recipient_id);
      if(!recip||!g.couple_id||payer.couple_id!==g.couple_id||recip.couple_id!==g.couple_id)
        return no('Couple no longer together — gift not activated.'); }
    else if(g.couple_id&&payer.couple_id!==g.couple_id) return no('Couple dissolved — not activated.');
    const plan=PLANS[g.plan]; const now=new Date();
    // Stack, never downgrade: extend from current entitlement if it runs later.
    const base=premiumUntilFor(payer);
    const start=base&&base>now.toISOString()?new Date(base):now;
    const expires=new Date(start.getTime()+plan.days*864e5).toISOString();
    let activated=false;
    try{ tx(()=>{ const claim=db.prepare("UPDATE premium_gifts SET status='active',starts_at=?,expires_at=?,paid_at=CURRENT_TIMESTAMP,provider_ref=? WHERE id=? AND status='pending_payment'")
          .run(start.toISOString(),expires,ref,g.id);
        if(!claim.changes) throw Object.assign(new Error('raced'),{code:'GIFT_RACED'});
        // premium_until is payer-owned; partner coverage comes from the gift row.
        db.prepare('UPDATE users SET premium_until=? WHERE id=? AND (premium_until IS NULL OR premium_until<?)')
          .run(expires,g.payer_id,expires);
        activated=true; }); }
    catch(e){ return no('Provider reference already used.'); }
    if(!activated) return no('Gift already activated.');
    return json(res,200,{ok:true,activated:true,giftId:g.id,expiresAt:expires}); }

  // --- cover a date / put money toward a goal (pledge tracking; Ayanfe holds no money) ---
  if(p==='/api/contributions'&&m==='GET'){ if(!needCouple())return;
    return json(res,200,{contributions:db.prepare('SELECT * FROM contributions WHERE couple_id=? ORDER BY id DESC').all(user.couple_id),
      note:'Pledges are tracked here; money moves partner-to-partner outside Ayanfe until a licensed payment partner is live. Ayanfe holds no money.'}); }
  if(p==='/api/contributions'&&m==='POST'){ if(!needCouple())return;
    const kind=body.kind; if(!['date','goal'].includes(kind)) return json(res,400,{error:'Contribute to a date or a goal.'});
    if(!isSafeId(body.ref_id)) return json(res,400,{error:'Pick the date or goal.'});
    const ref=kind==='date'
      ?db.prepare('SELECT * FROM date_plans WHERE id=? AND couple_id=?').get(body.ref_id,user.couple_id)
      :db.prepare('SELECT * FROM goals WHERE id=? AND couple_id=?').get(body.ref_id,user.couple_id);
    if(!ref) return json(res,404,{error:(kind==='date'?'Date':'Goal')+' not found.'});
    if(kind==='goal'&&ref.done) return json(res,409,{error:'That goal is done — celebrate it instead.'});
    if(typeof body.amount!=='number'||!Number.isFinite(body.amount)||body.amount<1||body.amount>1e9||
       Math.abs(body.amount*100-Math.round(body.amount*100))>1e-6)
      return json(res,400,{error:'Enter the amount you are covering (at least 1, to the nearest kobo/cent).'});
    const amount=Math.round(body.amount*100)/100;
    if(db.prepare('SELECT COUNT(*) n FROM contributions WHERE couple_id=?').get(user.couple_id).n>=2000)
      return json(res,429,{error:'That is plenty of pledges, love.'});
    const currency=String(body.currency||(kind==='date'?ref.currency:user.currency)||'NGN').toUpperCase();
    if(!validCurrency(currency)) return json(res,400,{error:'Pick a valid currency code.'});
    if(kind==='date'&&currency!==String(ref.currency||'NGN').toUpperCase())
      return json(res,400,{error:'That date is budgeted in '+(ref.currency||'NGN')+' — pledge in the same currency.'});
    const id=db.prepare('INSERT INTO contributions(couple_id,payer_id,kind,ref_id,amount,currency,note) VALUES(?,?,?,?,?,?,?)')
      .run(user.couple_id,user.id,kind,ref.id,amount,currency,cleanOrNull(body.note,200)).lastInsertRowid;
    return json(res,201,{contribution:db.prepare('SELECT * FROM contributions WHERE id=?').get(id),
      note:'Pledge recorded — nothing was charged. Send it to your love directly; Ayanfe holds no money yet.'}); }
  const cm=p.match(/^\/api\/contributions\/(\d{1,15})$/);
  if(cm&&m==='PATCH'){ if(!needCouple())return;
    const row=db.prepare('SELECT * FROM contributions WHERE id=? AND couple_id=?').get(+cm[1],user.couple_id);
    if(!row) return json(res,404,{error:'Pledge not found.'});
    if(!['pledged','settled'].includes(body.status))
      return json(res,400,{error:'Status can be pledged or settled.'});
    if(row.payer_id!==user.id) return json(res,403,{error:'Only the person who pledged can mark it settled.'});
    if(row.status==='settled'&&body.status==='pledged')
      return json(res,409,{error:'A settled pledge cannot be unsettled.'});
    db.prepare('UPDATE contributions SET status=? WHERE id=?').run(body.status,row.id);
    return json(res,200,{contribution:db.prepare('SELECT * FROM contributions WHERE id=?').get(row.id)}); }

  // --- privacy ---
  if(p==='/api/export'&&m==='GET'){ if(!needAuth())return;
    // Same visibility rule as /api/premium: a pending surprise gift must not
    // leak through the recipient's export.
    const gifts=db.prepare('SELECT * FROM premium_gifts WHERE payer_id=? OR recipient_id=?').all(user.id,user.id)
      .filter(g=>g.payer_id===user.id||
        (user.couple_id&&g.couple_id===user.couple_id&&(g.status==='active'||g.reveal==='quiet')))
      .map(g=>giftView(g,user)); // redacted view, never raw rows/messages
    const data={user:pubUser(user),exportedAt:new Date().toISOString(),
      answers:db.prepare('SELECT * FROM daily_answers WHERE user_id=?').all(user.id),
      goals:user.couple_id?db.prepare('SELECT * FROM goals WHERE couple_id=?').all(user.couple_id):[],
      goalCheckins:user.couple_id
        ?db.prepare(`SELECT gc.* FROM goal_checkins gc JOIN goals g ON g.id=gc.goal_id WHERE g.couple_id=?`).all(user.couple_id)
        :db.prepare('SELECT * FROM goal_checkins WHERE user_id=?').all(user.id),
      weeklyReviews:user.couple_id
        ?db.prepare('SELECT * FROM weekly_reviews WHERE couple_id=?').all(user.couple_id)
        :db.prepare('SELECT * FROM weekly_reviews WHERE user_id=?').all(user.id),
      dates:user.couple_id?db.prepare('SELECT * FROM date_plans WHERE couple_id=?').all(user.couple_id):[],
      letters:db.prepare('SELECT * FROM letters WHERE creator_id=?').all(user.id),
      letterAnswers:db.prepare(`SELECT la.* FROM letter_answers la JOIN letters l ON l.id=la.letter_id
        WHERE l.creator_id=?`).all(user.id),
      care:careView(user.id),
      premiumGifts:gifts,
      contributions:user.couple_id
        ?db.prepare('SELECT * FROM contributions WHERE couple_id=? OR payer_id=?').all(user.couple_id,user.id)
        :db.prepare('SELECT * FROM contributions WHERE payer_id=?').all(user.id),
      pushSubscriptions:db.prepare('SELECT id,platform,created_at FROM push_subscriptions WHERE user_id=?').all(user.id),
      safetyReports:db.prepare('SELECT id,target_type,reason,details,status,created_at FROM reports WHERE reporter_id=?').all(user.id),
      blocks:db.prepare('SELECT blocked_id,created_at FROM blocks WHERE blocker_id=?').all(user.id),
      memories:user.couple_id?db.prepare('SELECT * FROM memories WHERE couple_id=?').all(user.couple_id):[],
      couple:user.couple_id?db.prepare('SELECT id,start_date,created_at FROM couples WHERE id=?').get(user.couple_id):null,
      ludoGames:user.couple_id?db.prepare('SELECT id,p0,p1,stake,status,winner_id,score,moments,taunts,finished_at,rematch_of FROM ludo_games WHERE couple_id=?').all(user.couple_id):[]};
    return json(res,200,data,{'Content-Disposition':'attachment; filename="ayanfe-export.json"'}); }
  if(p==='/api/account'&&m==='DELETE'){ if(!needAuth())return;
    if(body.confirm!=='DELETE') return json(res,400,{error:'Type DELETE to confirm.'});
    tx(()=>{ dissolveCouple(user.couple_id); // frees partner, deletes shared data
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM password_resets WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM push_subscriptions WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM invites WHERE from_user=?').run(user.id);
    db.prepare('DELETE FROM care_logs WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM care_settings WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM daily_answers WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM goal_checkins WHERE user_id=?').run(user.id);
    db.prepare('DELETE FROM weekly_reviews WHERE user_id=?').run(user.id);
    db.prepare(`DELETE FROM letter_answers WHERE letter_id IN
      (SELECT id FROM letters WHERE creator_id=?)`).run(user.id);
    db.prepare('DELETE FROM letters WHERE creator_id=?').run(user.id);
    db.prepare('UPDATE premium_gifts SET payer_id=NULL,message=NULL WHERE payer_id=?').run(user.id); // anonymised payment ledger retained
    db.prepare('UPDATE premium_gifts SET recipient_id=NULL WHERE recipient_id=?').run(user.id);
    db.prepare('DELETE FROM contributions WHERE payer_id=?').run(user.id);
    db.prepare('DELETE FROM blocks WHERE blocker_id=? OR blocked_id=?').run(user.id,user.id);
    db.prepare('UPDATE reports SET reporter_id=NULL WHERE reporter_id=?').run(user.id);
    db.prepare('UPDATE reports SET reported_user_id=NULL WHERE reported_user_id=?').run(user.id);
    db.prepare('DELETE FROM users WHERE id=?').run(user.id); });
    res.setHeader('Set-Cookie',['ay_session=; Path=/; Max-Age=0','ay_csrf=; Path=/; Max-Age=0']);
    return json(res,200,{ok:true}); }

  return json(res,404,{error:'Not found.'});
}

// ---------- server ----------
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'};
const server=http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://x');
    if(url.pathname==='/healthz'){ try{ db.prepare('SELECT 1').get();
        res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store',...secHeaders()}); return res.end(JSON.stringify({ok:true,service:'ayanfe'})); }
      catch(e){ res.writeHead(503,{'Content-Type':'application/json'}); return res.end(JSON.stringify({ok:false})); } }
    if(url.pathname==='/privacy'||url.pathname==='/terms'){
      const page=url.pathname==='/privacy'
        ?legalPage('PRIVACY-POLICY.md','Privacy Policy')
        :legalPage('TERMS.md','Terms of Service');
      if(!page){ res.writeHead(503,{'Content-Type':'text/html','Cache-Control':'no-store',...secHeaders()});
        return res.end(letterError('Not available yet','This page is being prepared. Please try again soon.')); }
      res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'public, max-age=3600',...secHeaders()});
      return res.end(page); }
    if(url.pathname==='/support'||url.pathname==='/delete-account'){
      const isDel=url.pathname==='/delete-account';
      const inner=isDel
        ?`<h1>Delete your Ayanfe account</h1><p class="intro">In the app: Us tab → Delete my account → type DELETE. Shared couple data is deleted, your partner is freed, and an anonymised payment record is kept where the law requires it.</p><p class="body">Cannot open the app? Email <a href="mailto:support@ayanfe.app">support@ayanfe.app</a> from your account email with subject "Delete my account" and we will verify and delete it. Support inbox is a placeholder until the ayanfe.app domain is live.</p><a class="cta" href="/">Open Ayanfe</a>`
        :`<h1>Ayanfe support</h1><p class="intro">For the one you chose — and for when something needs fixing.</p><p class="body">Email <a href="mailto:support@ayanfe.app">support@ayanfe.app</a> (placeholder until the ayanfe.app domain is live). Safety: report or block in the app (Us tab); reports are reviewed within 24 hours. Child safety: Ayanfe is 18+ only; report any suspected underage use immediately. Privacy: <a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms</a> · <a href="/delete-account">Delete account</a>.</p><a class="cta" href="/">Open Ayanfe</a>`;
      res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'public, max-age=3600',...secHeaders()});
      return res.end(letterShell(isDel?'Delete account':'Support',inner)); }
    const lm=url.pathname.match(/^\/l\/([\w-]+)(\/answer)?$/);
    if(lm){ const letter=db.prepare('SELECT * FROM letters WHERE slug=?').get(lm[1]);
      const htmlHead={'Content-Type':'text/html','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow',...secHeaders()};
      if(!letter){ res.writeHead(404,htmlHead);
        return res.end(letterError('This letter could not be found','The link may be mistyped, or the letter may have been deleted by its writer.')); }
      if(letter.closed_at){ res.writeHead(410,htmlHead);
        return res.end(letterError('This letter has been closed','Its writer closed it, so no new answers can be added. 💌')); }
      if(lm[2]&&req.method==='POST'){ const body=await readBody(req).catch(()=>null);
        const fresh=db.prepare('SELECT * FROM letters WHERE slug=?').get(lm[1]);
        if(!fresh){ res.writeHead(404,htmlHead);
          return res.end(letterError('This letter could not be found','The link may be mistyped, or the letter may have been deleted by its writer.')); }
        if(fresh.closed_at){ res.writeHead(410,htmlHead);
          return res.end(letterError('This letter has been closed','Its writer closed it, so no new answers can be added. 💌')); }
        if(!body){ res.writeHead(400,htmlHead);
          return res.end(letterError('That answer was too long','Shorten it a little, love, then seal it again. 💌')); }
        const key='letter:'+clientIp(req)+':'+letter.slug;
        if(rateLimited(key,20,3600e3)){ res.writeHead(429,htmlHead);
          return res.end(letterError('Too many answers','Wait a little, love, then try again.')); }
        noteAttempt(key);
        const qs=JSON.parse(letter.questions);
        const answers=qs.map((q,i)=>({q,a:cleanText(body['a'+i],2000,{multiline:true})||''}));
        if(!answers.some(x=>x.a)){ res.writeHead(400,htmlHead);
          return res.end(letterError('One answer is enough','Write at least one answer before sealing it — the rest can stay blank. 💌')); }
        const fromName=cleanOrNull(body.from_name,60);
        const answersJson=JSON.stringify(answers);
        // Double-submit guard: an identical answer set from the same name
        // within 10 minutes is the same tap/retry, not a second answer.
        const outcome=tx(()=>{ // dup + cap + insert atomically, letter re-verified
          const cur=db.prepare('SELECT closed_at FROM letters WHERE id=?').get(letter.id);
          if(!cur) return 'gone'; if(cur.closed_at) return 'closed';
          const dup=db.prepare(`SELECT id FROM letter_answers WHERE letter_id=? AND answers=?
            AND IFNULL(from_name,'')=IFNULL(?,'') AND created_at>datetime('now','-10 minutes')`)
            .get(letter.id,answersJson,fromName);
          if(dup) return 'dup';
          if(db.prepare('SELECT COUNT(*) n FROM letter_answers WHERE letter_id=?').get(letter.id).n>=100)
            return 'full';
          db.prepare('INSERT INTO letter_answers(letter_id,answers,from_name) VALUES(?,?,?)')
            .run(letter.id,answersJson,fromName);
          return 'ok'; });
        if(outcome==='gone'){ res.writeHead(404,htmlHead);
          return res.end(letterError('This letter could not be found','The link may be mistyped, or the letter may have been deleted by its writer.')); }
        if(outcome==='closed'){ res.writeHead(410,htmlHead);
          return res.end(letterError('This letter has been closed','Its writer closed it, so no new answers can be added. 💌')); }
        if(outcome==='full'){ res.writeHead(429,htmlHead);
          return res.end(letterError('This letter is full','It has received plenty of answers already. 💌')); }
        res.writeHead(200,htmlHead); return res.end(letterPage(letter,true)); }
      res.writeHead(200,htmlHead); return res.end(letterPage(letter)); }
    if(url.pathname.startsWith('/l/')){ res.writeHead(404,{'Content-Type':'text/html','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow',...secHeaders()});
      return res.end(letterError('This letter could not be found','The link may be mistyped, or the letter may have been deleted by its writer.')); }
    if(url.pathname.startsWith('/api/')) return await api(req,res,url);
    let file=url.pathname==='/'?'index.html':url.pathname.slice(1);
    if(!/^[\w./-]+$/.test(file)||file.includes('..')) file='index.html';
    const fp=path.join(PUB,file);
    if(fs.existsSync(fp)&&fs.statSync(fp).isFile()){
      res.writeHead(200,{'Content-Type':MIME[path.extname(fp)]||'application/octet-stream',
        ...secHeaders(),'Cache-Control':['sw.js','app.js','styles.css','index.html'].includes(file)?'no-cache':'public, max-age=3600'});
      return res.end(fs.readFileSync(fp)); }
    res.writeHead(200,{'Content-Type':'text/html',...secHeaders()});
    res.end(fs.readFileSync(path.join(PUB,'index.html')));
  }catch(e){ console.error(e); json(res,500,{error:'Something broke on our side.'}); }
});
server.headersTimeout=envInt('HEADERS_TIMEOUT_MS',30000);
server.requestTimeout=envInt('REQUEST_TIMEOUT_MS',120000);
server.keepAliveTimeout=5000;
server.maxConnections=envInt('MAX_CONNECTIONS',1000);
if(require.main===module){ server.listen(PORT,HOST,()=>console.log(`Ayanfe running on ${HOST}:${PORT} env=${process.env.NODE_ENV||'development'} (db: ${DB_FILE})`));
  for(const sig of ['SIGTERM','SIGINT']) process.on(sig,()=>{ console.log(`[ayanfe] ${sig}, shutting down`);
    server.close(()=>process.exit(0)); setTimeout(()=>process.exit(0),5000).unref(); }); }
module.exports={server,db};
