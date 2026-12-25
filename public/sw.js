// PWA shell cache, stale-while-revalidate: serve the cached shell instantly,
// refresh it from the network in the background for next time.
// ONLY the allowlisted shell files are ever cached. API, letters, legal
// pages and any URL with a query string (invite codes, password-reset
// tokens) are always network and never touch Cache Storage.
const CACHE='ayanfe-shell-v8-swr';
const SHELL=['/','/styles.css','/app.js','/manifest.webmanifest','/icon.svg','/icon-192.png','/icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys()
  .then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
  .then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{ const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==self.location.origin) return;
  if(e.request.headers.get('range')) return;
  // Navigations (including /?invite=… and /?reset=…): serve the cached
  // shell so the app opens offline; the query stays in the address bar for
  // the app to read, and is never stored. Revalidate '/' in background.
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/l/')
     ||u.pathname==='/privacy'||u.pathname==='/terms') return;
  if(e.request.mode==='navigate'){
    const network=fetch('/').then(r=>{
      if(r&&r.ok) return caches.open(CACHE).then(c=>c.put('/',r.clone())).then(()=>r);
      return r; }).catch(()=>null);
    e.waitUntil(network);
    e.respondWith(caches.open(CACHE).then(async cache=>{
      const cached=await cache.match('/');
      if(cached) return cached;
      const fresh=await network;
      return fresh||Response.error();
    }));
    return;
  }
  if(!SHELL.includes(u.pathname)||u.search) return; // everything else: network
  const network=caches.open(CACHE).then(cache=>fetch(e.request).then(r=>{
      if(r&&r.ok&&r.type==='basic') cache.put(e.request,r.clone());
      return r;
    })).catch(()=>null);
  e.waitUntil(network); // keep the worker alive to finish revalidating
  e.respondWith(caches.open(CACHE).then(async cache=>{
    const cached=await cache.match(e.request);
    if(cached) return cached; // stale, revalidating in the background
    const fresh=await network;
    return fresh||Response.error();
  })); });
// Discreet by default: never put private content on a lock screen.
self.addEventListener('push',e=>{ let title='Ayanfe', body='You have something from your love 💌', url='/';
  try{ const d=e.data?e.data.json():{}; title=d.title||title; body=d.body||body;
    // Only same-origin app paths may ride a notification — never an
    // attacker-supplied absolute/protocol-relative URL.
    if(typeof d.url==='string'&&/^\/(?![/\\])/.test(d.url)) url=d.url; }catch{}
  e.waitUntil(self.registration.showNotification(title,
    {body,icon:'/icon-192.png',badge:'/icon-192.png',tag:'ayanfe',data:{url}})); });
self.addEventListener('notificationclick',e=>{ e.notification.close();
  const target=(e.notification.data&&e.notification.data.url)||'/';
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(async list=>{
    for(const c of list){ if('focus' in c){ await c.focus();
      if(target!=='/'&&'navigate' in c){ try{ await c.navigate(target); }catch{} }
      return; } }
    return clients.openWindow(target); })); });
