// Minimal PWA shell cache. API and letters are always network (private/live data).
const CACHE='ayanfe-shell-v1';
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(['/','/styles.css','/app.js','/manifest.webmanifest','/icon.svg'])).then(()=>self.skipWaiting())));
self.addEventListener('fetch',e=>{ const u=new URL(e.request.url);
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/l/')) return;
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request))); });
