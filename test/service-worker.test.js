import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { LEGAL_FILES } from '../source/manifest.mjs'

const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8')
const origin = 'https://ski.example'

function loadWorker(caches, fetch, options = {}) {
  const { version = 'test', manifest = [], dev = false, self: selfOverrides = {} } = options
  const listeners = {}
  // Dev mode leaves the build placeholders unsubstituted, so PRECACHE stays a
  // string and IS_DEV is true — the path every unbuilt local dev server hits.
  // This harness never substitutes __MAPS_VERSION__ in either mode (real builds
  // do, in source/build.mjs), so the maps cache keeps its literal placeholder
  // name in these tests.
  const script = dev
    ? source
    : source
        .replace("'__PRECACHE_MANIFEST__'", JSON.stringify(manifest))
        .replace("'__CACHE_VERSION__'", JSON.stringify(version))
  runInNewContext(script, {
    URL,
    Request,
    Response,
    caches,
    fetch,
    self: {
      location: { origin },
      clients: { claim() {}, matchAll: async () => [] },
      skipWaiting() {},
      addEventListener(type, fn) {
        listeners[type] = fn
      },
      ...selfOverrides,
    },
  })
  return listeners
}

function worker(caches, fetch) {
  const listeners = loadWorker(caches, fetch)
  return (path, method = 'GET') => {
    let result
    listeners.fetch({
      request: new Request(origin + path, { method }),
      respondWith(response) {
        result = response
      },
    })
    return result
  }
}

test('a failed cache write preserves the network body for maps and runtime requests', async () => {
  const writes = []
  const request = worker(
    {
      async open(name) {
        return {
          async match() {},
          async put(_request, response) {
            writes.push(name)
            await response.text()
            throw new Error('QuotaExceededError')
          },
        }
      },
    },
    async () => new Response('downloaded'),
  )
  for (const path of ['/assets/vincent/height.bin', '/extra.js']) {
    const response = await request(path)
    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'downloaded')
  }
  assert.match(writes[0], /^vskitour-maps-/)
  assert.match(writes[1], /^vskitour-runtime-/)
})

test('unavailable storage falls back to the network and cached maps still work offline', async () => {
  const path = '/assets/vincent/height.bin'
  const online = worker(
    {
      async open() {
        throw new Error('storage unavailable')
      },
    },
    async () => new Response('online'),
  )
  assert.equal(await (await online(path)).text(), 'online')
  const offline = worker(
    {
      async open(name) {
        return {
          async match() {
            if (name.startsWith('vskitour-maps-')) return new Response('cached')
          },
        }
      },
    },
    () => assert.fail('unexpected fetch'),
  )
  assert.equal(await (await offline(path)).text(), 'cached')
})

test('a failed precache lookup still allows an offline map hit', async () => {
  const request = worker(
    {
      async open(name) {
        return {
          async match() {
            if (name.startsWith('vskitour-precache-')) throw new Error('unreadable cache')
            if (name.startsWith('vskitour-maps-')) return new Response('terrain')
          },
        }
      },
    },
    () => assert.fail('cache hit must avoid the network'),
  )
  assert.equal(await (await request('/assets/sudelfeld/height.bin')).text(), 'terrain')
})

test('a failed HTTP response is returned uncached and a later successful retry is reusable', async () => {
  const saved = new Map()
  let attempts = 0
  const request = worker(
    {
      async open(name) {
        return {
          async match(req) {
            return saved.get(name + req.url)?.clone()
          },
          async put(req, response) {
            saved.set(name + req.url, response)
          },
        }
      },
    },
    async () =>
      ++attempts === 1 ? new Response('unavailable', { status: 503 }) : new Response('downloaded'),
  )
  const path = '/assets/vincent/height.bin'
  const failure = await request(path)
  assert.equal(failure.status, 503)
  assert.equal(saved.size, 0)
  assert.equal(await (await request(path)).text(), 'downloaded')
  assert.equal(await (await request(path)).text(), 'downloaded')
  assert.equal(attempts, 2)
})

test('telemetry and multiplayer requests bypass the service worker', () => {
  const request = worker({ open: () => assert.fail('unexpected cache lookup') }, () =>
    assert.fail('unexpected interception'),
  )
  assert.equal(request('/api/events', 'POST'), undefined)
  assert.equal(request('/api/events'), undefined)
  assert.equal(request('/api/multiplayer?map=real:sudelfeld'), undefined)
})

test('precached public notices survive offline new-tab navigation', async () => {
  const manifest = LEGAL_FILES.map((file) => '/' + file)
  const listeners = loadWorker(
    {
      async open(name) {
        assert.match(name, /^vskitour-precache-/)
        return {
          async match(path) {
            const pathname = typeof path === 'string' ? path : new URL(path.url).pathname
            return new Response('notice:' + pathname)
          },
        }
      },
    },
    () => assert.fail('a precached notice must not require the network'),
    { manifest },
  )
  for (const path of manifest) {
    let pending
    listeners.fetch({
      request: { method: 'GET', url: origin + path, mode: 'navigate' },
      respondWith(response) {
        pending = response
      },
    })
    assert.equal(await (await pending).text(), 'notice:' + path)
  }
})

test('only a complete replacement shell can activate and retire the previous offline build', async () => {
  const script = '/src/main.js?v=abcd'
  const manifest = ['/index.html', script, '/assets/tourer.glb', '/assets/audio/glide.wav']
  const stores = new Map()
  let failure
  const path = (req) => (typeof req === 'string' ? req : new URL(req.url).pathname)
  const caches = {
    keys: () => [...stores.keys()],
    delete: (name) => stores.delete(name),
    open(name) {
      if (!stores.has(name)) stores.set(name, new Map())
      const store = stores.get(name)
      return {
        async addAll(requests) {
          const paths = requests.map(path)
          if (paths.includes(failure)) throw Error('failed download: ' + failure)
          if (failure === 'quota') throw Error('quota')
          for (const p of paths) store.set(p, new Response(name))
        },
        async add(req) {
          assert.equal(path(req), '/assets/audio/glide.wav')
          throw Error('optional audio unavailable')
        },
        match: (req) => store.get(path(req))?.clone(),
      }
    },
  }
  async function update(version) {
    const listeners = loadWorker(caches, () => Promise.reject(Error('offline')), {
      version,
      manifest,
    })
    for (const event of ['install', 'activate']) {
      let pending
      listeners[event]({
        waitUntil(p) {
          pending = p
        },
      })
      await pending
    }
    return async () => {
      let response
      listeners.fetch({
        request: { method: 'GET', url: origin + '/', mode: 'navigate' },
        respondWith(p) {
          response = p
        },
      })
      return (await response).text()
    }
  }
  const offline = await update('good')
  for (failure of ['/index.html', script, '/assets/tourer.glb', 'quota']) {
    await assert.rejects(update('replacement'), /failed download|quota/)
    assert.equal(await offline(), 'vskitour-precache-good')
  }
  failure = null
  const next = await update('replacement')
  assert.equal(await next(), 'vskitour-precache-replacement')
  assert.equal(stores.has('vskitour-precache-good'), false)
})

test('only the tab that chose to install an update reloads on controllerchange', async () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find((m) =>
    m[1].includes('SKIP_WAITING'),
  )[1]
  const messages = []
  const registration = {
    waiting: { postMessage: (msg) => messages.push(msg) },
    update: async () => {},
    addEventListener() {},
  }
  function tab() {
    const listeners = {}
    const listen = (type, fn) => {
      listeners[type] = fn
    }
    const button = { addEventListener: listen, hidden: true }
    let reloads = 0
    runInNewContext(script, {
      document: { getElementById: () => button },
      window: { addEventListener: listen },
      navigator: {
        serviceWorker: {
          controller: {},
          register: async () => registration,
          addEventListener: listen,
        },
      },
      location: { reload: () => reloads++ },
    })
    listeners.load()
    return { listeners, button, reloads: () => reloads }
  }
  const a = tab()
  const b = tab()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(b.button.hidden, false)
  a.listeners.click()
  assert.deepEqual(messages, ['SKIP_WAITING'])
  a.listeners.controllerchange()
  a.listeners.controllerchange()
  b.listeners.controllerchange()
  assert.equal(a.reloads(), 1)
  assert.equal(b.reloads(), 0)
  assert.equal(b.button.hidden, true)
})

// --- Unbuilt dev mode (IS_DEV): placeholders stay unsubstituted ---
//
// loadWorker({ dev: true }) runs sw.js exactly as an unbuilt local dev server
// serves it: PRECACHE remains the '__PRECACHE_MANIFEST__' string, so IS_DEV is
// true and the worker takes the dev branches instead of the precache paths.

test('dev mode install skips the precache and upgrades immediately', async () => {
  let skipWaiting = 0
  const listeners = loadWorker(
    { open: () => assert.fail('dev install must not open the precache') },
    () => assert.fail('dev install must not fetch'),
    {
      dev: true,
      self: {
        skipWaiting: () => {
          skipWaiting++
        },
      },
    },
  )
  let pending
  listeners.install({
    waitUntil(p) {
      pending = p
    },
  })
  await pending
  assert.equal(skipWaiting, 1)
})

test('dev mode activate clears all vskitour caches and notifies window clients', async () => {
  const deleted = []
  const messages = []
  let claimCount = 0
  let matchAllOptions
  const listeners = loadWorker(
    {
      keys: async () => [
        'vskitour-precache-__CACHE_VERSION__',
        'vskitour-runtime-old',
        // Literal-placeholder names left by pre-pass-through dev workers are
        // cleared too: dev never reads CacheStorage, so nothing is preserved.
        'vskitour-maps-__MAPS_VERSION__',
        'unrelated-cache',
      ],
      delete: async (name) => {
        deleted.push(name)
        return true
      },
      open: () => assert.fail('dev activate must not open caches'),
    },
    () => assert.fail('dev activate must not fetch'),
    {
      dev: true,
      self: {
        clients: {
          claim: async () => {
            claimCount++
          },
          matchAll: async (options) => {
            matchAllOptions = options
            return [{ postMessage: (message) => messages.push(message) }]
          },
        },
      },
    },
  )
  let pending
  listeners.activate({
    waitUntil(p) {
      pending = p
    },
  })
  await pending
  assert.deepEqual(deleted.sort(), [
    'vskitour-maps-__MAPS_VERSION__',
    'vskitour-precache-__CACHE_VERSION__',
    'vskitour-runtime-old',
  ])
  assert.equal(claimCount, 1)
  // Objects created inside the vm realm fail deepStrictEqual's prototype
  // check, so compare outer-realm copies of the recorded arguments.
  assert.deepEqual({ ...matchAllOptions }, { type: 'window' })
  assert.deepEqual(
    messages.map((message) => ({ ...message })),
    [{ type: 'DEV_CACHE_CLEARED' }],
  )
})

test('dev mode activate without stale caches claims clients without a reload notice', async () => {
  const messages = []
  let matchAllCalls = 0
  const listeners = loadWorker(
    {
      // No vskitour- prefixed cache exists, so there is nothing to clear.
      keys: async () => ['unrelated-cache'],
      delete: () => assert.fail('nothing stale to delete'),
      open: () => assert.fail('dev activate must not open caches'),
    },
    () => assert.fail('dev activate must not fetch'),
    {
      dev: true,
      self: {
        clients: {
          claim() {},
          matchAll: async () => {
            matchAllCalls++
            return [{ postMessage: (message) => messages.push(message) }]
          },
        },
      },
    },
  )
  let pending
  listeners.activate({
    waitUntil(p) {
      pending = p
    },
  })
  await pending
  assert.equal(matchAllCalls, 0)
  assert.deepEqual(messages, [])
})

test('dev mode fetch revalidates scripts with no-cache and bypasses caches entirely', async () => {
  const fetched = []
  const listeners = loadWorker(
    { open: () => assert.fail('dev fetch must not open caches') },
    async (url, options) => {
      fetched.push({ url, options })
      return new Response('fresh')
    },
    { dev: true },
  )
  const dispatch = (request) => {
    let pending
    listeners.fetch({
      request,
      respondWith(p) {
        pending = p
      },
    })
    return pending
  }

  // A classic script/stylesheet request revalidates against the dev server.
  const script = dispatch({ method: 'GET', url: origin + '/src/main.js', mode: 'same-origin' })
  assert.equal(await (await script).text(), 'fresh')
  assert.equal(fetched.length, 1)
  assert.equal(fetched[0].url, origin + '/src/main.js')
  // See the vm-realm note above: compare an outer-realm copy of the options.
  assert.deepEqual({ ...fetched[0].options }, { cache: 'no-cache', credentials: 'same-origin' })

  // Navigations and map assets fall through to the browser's own handling.
  assert.equal(dispatch({ method: 'GET', url: origin + '/', mode: 'navigate' }), undefined)
  assert.equal(
    dispatch({ method: 'GET', url: origin + '/assets/vincent/height.bin', mode: 'same-origin' }),
    undefined,
  )
  assert.equal(fetched.length, 1)
})
