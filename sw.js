/* Epitaph — offline copy for the author's browser only.
 * Registered by assets/epitaph-mode.js when isAuthor() is true; readers never get it, and turning author mode off removes it.
 *
 *   On install    each page is fetched once, and the scripts, styles and libraries it names are saved, so every page opens offline.
 *   Our own files network first: online you always get the newest version (new chapters, new code); the saved copy is only
 *                 used when there is no connection. Anything opened once (the Atlas's earth data, renders, figures) is saved then.
 *   Libraries     GSAP, three.js and Google Fonts (version-pinned addresses) come from the saved copy first.
 *
 * Bump VERSION only when this file's own behaviour changes; site updates need no bump, because our files are network first.
 */
'use strict';
const VERSION = 'epitaph-offline-v1';
const PAGES = ['./', 'index.html', 'dossier.html', 'atlas-3d.html', 'read.html', 'powers.html', 'muses.html',
  'sites/aurelia.html', 'sites/hollow-reach.html', '404.html'];
const EXTRA = ['favicon.svg', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'chapters/index.json', 'published/epitaph-data.js'];
const LIBS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net', 'cdnjs.cloudflare.com'];
const NAV_TIMEOUT = 6000;   // a page waits this long for the network before falling back to the saved copy (weak signal)

// src="…" / href="…" in a page that are scripts, styles, data or icons we should keep
function refsIn(html, pageUrl) {
  const out = new Set();
  const re = /\b(?:src|href)\s*=\s*["']([^"'#]+)["']/g;
  let m;
  while ((m = re.exec(html))) {
    let u; try { u = new URL(m[1], pageUrl); } catch (e) { continue; }
    if (u.origin === self.location.origin) {
      if (/\.(js|mjs|css|json|svg|webmanifest)$/i.test(u.pathname)) out.add(u.href);
    } else if (LIBS.includes(u.hostname)) out.add(u.href);
  }
  return out;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    const want = new Set(EXTRA.map(p => new URL(p, self.registration.scope).href));
    await Promise.allSettled(PAGES.map(async p => {
      const url = new URL(p, self.registration.scope).href;
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) return;
      await cache.put(url, res.clone());
      refsIn(await res.text(), url).forEach(u => want.add(u));
    }));
    await Promise.allSettled([...want].map(async u => {
      const cross = new URL(u).origin !== self.location.origin;
      const res = await fetch(u, cross ? { mode: 'cors', credentials: 'omit' } : { cache: 'no-cache' });
      if (res.ok) await cache.put(u, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('epitaph-offline-') && k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

// Never caches.open() outside install: if author mode was switched off, the page deleted the copy, and this worker (still running
// until the page closes) must not create it again.
async function fromCache(req) {
  return (await caches.match(req, { cacheName: VERSION })) || (await caches.match(req, { cacheName: VERSION, ignoreSearch: true }));
}
async function save(req, res) {
  if (!res || !(res.ok || res.type === 'opaque')) return;
  try { if (await caches.has(VERSION)) await (await caches.open(VERSION)).put(req, res); } catch (e) { /* storage full: carry on */ }
}

async function networkFirst(event) {
  const req = event.request;
  const isPage = req.mode === 'navigate';
  try {
    const net = fetch(req);
    const res = isPage
      ? await Promise.race([net, new Promise((_, no) => setTimeout(() => no(new Error('slow')), NAV_TIMEOUT))])
      : await net;
    event.waitUntil(save(req, res.clone()));
    return res;
  } catch (e) {
    const hit = await fromCache(req);
    if (hit) return hit;
    if (isPage) {
      const home = await fromCache(new Request(new URL('index.html', self.registration.scope).href));
      if (home) return home;
    }
    return new Response('Offline, and this file has not been saved yet. Open it once while online.', {
      status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

async function cacheFirst(event) {
  const req = event.request;
  const hit = await fromCache(req);
  if (hit) return hit;
  const res = await fetch(req);
  event.waitUntil(save(req, res.clone()));
  return res;
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (!url.href.startsWith(self.registration.scope)) return;
    event.respondWith(networkFirst(event));
  } else if (LIBS.includes(url.hostname)) {
    event.respondWith(cacheFirst(event));
  }
});
