// Minimal PWA shell cache. API and letters are always network (private/live data).
const CACHE='ayanfe-shell-v3-audit';
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(['/','/styles.css','/app.js','/manifest.webmanifest','/icon.svg'])).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys()
  .then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
  .then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{ const u=new URL(e.request.url);
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/l/')) return;
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request))); });
// Discreet by default: never put private content on a lock screen.
self.addEventListener('push',e=>{ let title='Ayanfe', body='You have something from your love 💌';
  try{ const d=e.data?e.data.json():{}; title=d.title||title; body=d.body||body; }catch{}
  e.waitUntil(self.registration.showNotification(title,
    {body,icon:'/icon.svg',badge:'/icon.svg',tag:'ayanfe'})); });
self.addEventListener('notificationclick',e=>{ e.notification.close();
  e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{
    for(const c of list) if('focus' in c) return c.focus();
    return clients.openWindow('/'); })); });
