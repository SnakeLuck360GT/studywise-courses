// The website's service worker (built into out/web/sw.js by vite.mobile.config.ts,
// which fills in BUILD and FILES). It makes the site open like an app once it's on
// the home screen, and open at all with no connection:
//  - pages: the network first, so a new version shows straight away; offline, the
//    last copy of the app.
//  - /assets/*: their names carry a hash, so a copy kept once is good for ever.
//    The ones a page has loaded are kept (the page sends their list); the rest as used.
//  - /api/* and everything off this site: never touched.
// Each build is a new worker, which drops kept files the build no longer has.

const BUILD = '__BUILD__'
const FILES = new Set(__FILES__)
const PAGES = 'studywise-pages'
const ASSETS = 'studywise-assets'

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(PAGES)
      .then((c) => c.add(new Request('/', { cache: 'reload' })))
      .catch(() => {})
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== PAGES && name !== ASSETS) await caches.delete(name)
      const assets = await caches.open(ASSETS)
      for (const req of await assets.keys()) if (!FILES.has(new URL(req.url).pathname)) await assets.delete(req)
      await self.clients.claim()
    })()
  )
})

// The page lists what it loaded before this worker was looking after it.
self.addEventListener('message', (event) => {
  const data = event.data
  if (!data || data.type !== 'keep' || !Array.isArray(data.urls)) return
  event.waitUntil(
    caches.open(ASSETS).then(async (c) => {
      for (const u of data.urls) {
        const path = new URL(u, self.location.origin).pathname
        if (!FILES.has(path) || (await c.match(path))) continue
        await c.add(path).catch(() => {})
      }
    })
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return

  if (req.mode === 'navigate') {
    // The code add-ons' frame (/coderun.html) and the study timer (/timer) are pages of
    // their own: kept under their own names, not as the app.
    const own = { '/coderun.html': '/coderun.html', '/timer': '/timer', '/timer/': '/timer', '/timer.html': '/timer' }
    const key = own[url.pathname] ?? '/'
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.status === 200) {
            const copy = res.clone()
            caches.open(PAGES).then((c) => c.put(key, copy)).catch(() => {})
          }
          return res
        })
        .catch(async () => (await caches.match(key, { cacheName: PAGES })) ?? Response.error())
    )
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(ASSETS).then(async (c) => {
        const hit = await c.match(url.pathname)
        if (hit) return hit
        const res = await fetch(req)
        if (res.status === 200 && res.type === 'basic' && FILES.has(url.pathname)) c.put(url.pathname, res.clone()).catch(() => {})
        return res
      })
    )
  }
})

void BUILD
