// VSkitour service worker — offline support via precache + runtime caching.
// The build script (source/build.mjs) replaces __PRECACHE_MANIFEST__ and
// __CACHE_VERSION__ with the content-hashed URL list and a build fingerprint.
// In dev (no build), the placeholders stay as-is and the worker stays passive
// (cleaning up any stale dev runtime cache instead of serving cached files).

const CACHE_VERSION = '__CACHE_VERSION__'
const MAPS_VERSION = '__MAPS_VERSION__'
const PRECACHE = '__PRECACHE_MANIFEST__'
const IS_DEV = !Array.isArray(PRECACHE)
const SHELL_CACHE = 'vskitour-precache-' + CACHE_VERSION
const RUNTIME_CACHE = 'vskitour-runtime-' + CACHE_VERSION
// Tour map assets get their own cache, versioned by map content (see
// build.mjs) instead of by app build, so played maps stay available
// offline across app deploys instead of being wiped with each update.
const MAPS_CACHE = 'vskitour-maps-' + MAPS_VERSION

// URLs that must never be intercepted — always go to the network.
const NETWORK_ONLY = ['/api/events', '/api/multiplayer']

// Keep in sync with LEGAL_FILES in source/manifest.mjs. These files can be
// opened as new-tab navigations, so they need a precache path before the
// generic offline index.html fallback below.
const PUBLIC_NOTICE_PATHS = new Set([
  '/LICENSE',
  '/THREE-LICENSE.txt',
  '/FEATHER-LICENSE.txt',
  '/RESOURCES.md',
])

function isApiRequest(url) {
  return NETWORK_ONLY.some((path) => url.pathname.startsWith(path))
}

self.addEventListener('install', (event) => {
  if (IS_DEV) {
    // In unbuilt local dev (no content hashes), upgrade immediately so any
    // previously installed dev SW stops serving stale cached CSS/JS.
    event.waitUntil(self.skipWaiting())
    return
  }
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE)
      // Commit the boot shell atomically. A failed download or quota error
      // rejects installation so the current worker and its cache stay usable.
      const required = []
      const optional = []
      for (const url of PRECACHE) {
        const isOptional = /^\/assets\/(?:audio\/|icon-|summits\.json)/.test(url)
        // Unversioned URLs may still be fresh in the previous build's HTTP cache.
        const request = url.includes('?v=')
          ? url
          : new Request(new URL(url, self.location.origin), { cache: 'reload' })
        ;(isOptional ? optional : required).push(request)
      }
      await cache.addAll(required)
      await Promise.allSettled(optional.map((request) => cache.add(request)))
      // No skipWaiting() here — the client shows an "Update available" button
      // and sends SKIP_WAITING when the user chooses to update.
    })(),
  )
})

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  if (IS_DEV) {
    event.waitUntil(
      (async () => {
        let clearedStale = false
        // Dev never reads or writes CacheStorage (install only skips waiting,
        // fetch bypasses caches entirely), so clear every vskitour- cache —
        // including literal-placeholder names left behind by dev workers from
        // before the pass-through change (e.g. vskitour-maps-__MAPS_VERSION__).
        for (const name of await caches.keys()) {
          if (name.startsWith('vskitour-')) {
            if (await caches.delete(name)) clearedStale = true
          }
        }
        await self.clients.claim()
        if (clearedStale) {
          for (const client of await self.clients.matchAll({ type: 'window' })) {
            client.postMessage({ type: 'DEV_CACHE_CLEARED' })
          }
        }
      })(),
    )
    return
  }
  event.waitUntil(
    (async () => {
      const keep = [SHELL_CACHE, RUNTIME_CACHE, MAPS_CACHE]
      for (const name of await caches.keys()) {
        if (name.startsWith('vskitour-') && !keep.includes(name)) {
          await caches.delete(name)
        }
      }
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (isApiRequest(url)) return // never cache API calls

  if (IS_DEV) {
    // In unbuilt dev servers (e.g. python3 -m http.server without Cache-Control),
    // bypass the SW runtime cache and revalidate JS/CSS with the server so
    // heuristic browser caching cannot pair fresh HTML with stale scripts/styles.
    if (request.mode !== 'navigate' && !url.pathname.startsWith('/assets/')) {
      event.respondWith(fetch(request.url, { cache: 'no-cache', credentials: 'same-origin' }))
    }
    return
  }

  // License/register links may be opened in a new tab. Serve their static
  // precached bodies instead of treating them as app-shell navigations.
  if (request.mode === 'navigate' && PUBLIC_NOTICE_PATHS.has(url.pathname)) {
    event.respondWith(
      (async () => {
        try {
          const cache = await caches.open(SHELL_CACHE)
          const cached = await cache.match(url.pathname)
          if (cached) return cached
        } catch {
          // Storage can be unavailable; the network fallback below still applies.
        }
        return fetch(request)
      })(),
    )
    return
  }

  // Navigation requests: serve cached index.html when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request)
        } catch {
          const cache = await caches.open(SHELL_CACHE)
          return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error()
        }
      })(),
    )
    return
  }

  // Static assets: shell precache first, then the persistent maps cache
  // for tour assets, then the runtime cache, then network. Fetched tour
  // assets are stored in the maps cache so they work offline once played.
  event.respondWith(
    (async () => {
      const destination = url.pathname.startsWith('/assets/') ? MAPS_CACHE : RUNTIME_CACHE
      let cache
      for (const name of [SHELL_CACHE, MAPS_CACHE, RUNTIME_CACHE]) {
        if (name === MAPS_CACHE && destination !== MAPS_CACHE) continue
        try {
          const store = await caches.open(name)
          const cached = await store.match(request)
          if (cached) return cached
          if (name === destination) cache = store
        } catch {
          // Storage may be unavailable even when the network is working.
        }
      }

      const response = await fetch(request)
      if (response.ok && cache) {
        try {
          await cache.put(request, response.clone())
        } catch {
          // A quota error must not discard the successful network response.
        }
      }
      return response
    })(),
  )
})
