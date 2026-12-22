// PWA shell cache, stale-while-revalidate: serve the cached shell instantly,
// refresh it from the network in the background for next time.
// API and letters are always network (private/live data).
const CACHE='ayanfe-shell-v5-swr';
const SHELL=['/','/styles.css','/app.js','/manifest.webmanifest','/icon.svg','/icon-192.png','/icon-512.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys()
  .then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
  .then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{ const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==self.location.origin) return;
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/l/')||u.pathname==='/privacy'||u.pathname==='/terms') return;
  const network=caches.open(CACHE).then(cache=>fetch(e.request).then(r=>{
      if(r&&r.ok) cache.put(e.request,r.clone());
      return r;
    })).catch(()=>null);
  e.waitUntil(network); // keep the worker alive to finish revalidating
  e.respondWith(caches.open(CACHE).then(async cache=>{
    const cached=await cache.match(e.request);
    if(cached) return cached; // stale, revalidating in the background
    const fresh=await network;
    if(fresh) return fresh;
    // Offline with nothing cached for this URL: fall back to the shell.
    return (await cache.match('/'))||Response.error();
  })); });
// Discreet by default: never put private content on a lock screen.
self.addEventListener('push',e=>{ let title='Ayanfe', body='You have something from your love 💌';
  try{ const d=e.data?e.data.json():{}; title=d.title||title; body=d.body||body; }catch{}
  e.waitUntil(self.registration.showNotification(title,
    {body,icon:'/icon-192.png',badge:'/icon-192.png',tag:'ayanfe'})); });
self.addEventListener('notificationclick',e=>{ e.notification.close();
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
    for(const c of list) if('focus' in c) return c.focus();
    return clients.openWindow('/'); })); });
