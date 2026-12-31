import { test } from 'node:test'
import assert from 'node:assert/strict'
import worker, { normalizePayload, pruneTelemetry } from '../worker/index.js'
import { createTelemetry } from '../src/ui/telemetry.js'

test('normalizePayload validates session IDs, clamps values, and caps events', () => {
  assert.equal(normalizePayload(null), null)
  assert.equal(normalizePayload({ sessionId: 'short' }), null)
  assert.equal(normalizePayload({ sessionId: 'bad id with spaces' }), null)

  const many = Array.from({ length: 80 }, (_, i) => ({
    type: i % 2 === 0 ? 'avalanche' : 'BAD TYPE!',
    data: { i },
  }))
  const clean = normalizePayload(
    {
      sessionId: 'abc12345-6789-4def-8012-34567890abcd',
      activeSeconds: 9999,
      device: 'phone',
      viewport: '390x844',
      world: 'real:duempfel',
      mode: 'downhill',
      avgFps: 59.8,
      events: many,
    },
    'DE',
  )
  assert.equal(clean.activeSeconds, 300)
  assert.equal(clean.device, 'phone')
  assert.equal(clean.country, 'DE')
  assert.equal(clean.events.length, 25) // 50 sliced, half rejected for invalid type
  assert.equal(clean.events[0].world, 'real:duempfel')
})

test('Worker /api/events validates method, size, JSON and writes batched statements to D1', async () => {
  const batches = []
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...params) {
            return { sql, params }
          },
        }
      },
      async batch(statements) {
        batches.push(statements)
        return statements.map(() => ({ success: true }))
      },
    },
    ASSETS: {
      async fetch(req) {
        return new Response('static:' + new URL(req.url).pathname)
      },
    },
  }

  // Non-API routes delegate to ASSETS
  const assetRes = await worker.fetch(new Request('https://example.com/index.html'), env)
  assert.equal(await assetRes.text(), 'static:/index.html')

  // GET /api/events -> 405
  const getRes = await worker.fetch(new Request('https://example.com/api/events'), env)
  assert.equal(getRes.status, 405)

  // Bad JSON -> 400
  const badRes = await worker.fetch(
    new Request('https://example.com/api/events', { method: 'POST', body: '{oops' }),
    env,
  )
  assert.equal(badRes.status, 400)

  // Oversized payload -> 413
  const bigRes = await worker.fetch(
    new Request('https://example.com/api/events', {
      method: 'POST',
      body: 'x'.repeat(70 * 1024),
    }),
    env,
  )
  assert.equal(bigRes.status, 413)

  // Valid payload -> 204 and 1 session upsert + 2 event inserts in one D1 batch
  const okRes = await worker.fetch(
    new Request('https://example.com/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'sess_12345678',
        activeSeconds: 24.5,
        device: 'desktop',
        viewport: '1440x900',
        world: 'tour',
        mode: 'ascent',
        avgFps: 60,
        events: [
          { type: 'session_start', data: { manual: false } },
          { type: 'avalanche', data: { kind: 'wide', degrees: 38 } },
        ],
      }),
    }),
    env,
  )
  assert.equal(okRes.status, 204)
  assert.equal(batches.length, 2)
  assert.equal(batches[0].length, 3)
  assert.equal(batches[0][0].params[0], 'sess_12345678')
  assert.equal(batches[0][0].params[2], 24.5)
  assert.equal(batches[0][1].params[2], 'session_start')
  assert.equal(batches[0][2].params[2], 'avalanche')
  assert.equal(batches[1].length, 3)
  assert.match(batches[1][0].sql, /DELETE FROM events WHERE received_at < \?1/)
  assert.match(batches[1][2].sql, /DELETE FROM sessions WHERE last_seen_at < \?1/)
})

test('createTelemetry counts only active seconds and disables silently on 404', async () => {
  const sent = []
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) })
    return { status: sent.length === 1 ? 204 : 404 }
  }
  try {
    const t = createTelemetry({ device: () => 'desktop', flushSeconds: 10 })
    t.setContext({ world: 'tour', mode: 'ascent' })
    t.tick(5, true)
    t.tick(5, false) // paused: should not add to activeSeconds, triggers flush at 10s
    assert.equal(sent.length, 1)
    assert.equal(sent[0].body.activeSeconds, 5)

    t.track('avalanche', { kind: 'wide' })
    t.flush() // triggers 404 -> disables future sends
    await new Promise((r) => setTimeout(r, 0))
    t.tick(20, true)
    t.flush()
    assert.equal(sent.length, 2)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('pruneTelemetry deletes D1 events and sessions older than retentionDays', async () => {
  const batches = []
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...params) {
            return { sql, params }
          },
        }
      },
      async batch(statements) {
        batches.push(statements)
        return statements.map(() => ({ success: true }))
      },
    },
  }
  const nowMs = Date.parse('2026-12-29T12:00:00.000Z')
  const expectedCutoff = new Date(nowMs - 90 * 86400 * 1000).toISOString()
  const ok = await pruneTelemetry(env, 90, nowMs)
  assert.equal(ok, true)
  assert.equal(batches.length, 1)
  assert.equal(batches[0].length, 3)
  assert.match(batches[0][0].sql, /DELETE FROM events WHERE received_at < \?1/)
  assert.equal(batches[0][0].params[0], expectedCutoff)
  assert.match(batches[0][2].sql, /DELETE FROM sessions WHERE last_seen_at < \?1/)
  assert.equal(batches[0][2].params[0], expectedCutoff)
})

test('worker scheduled handler runs the retention prune on the cron trigger', async () => {
  const batches = []
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...params) {
            return { sql, params }
          },
        }
      },
      async batch(statements) {
        batches.push(statements)
        return statements.map(() => ({ success: true }))
      },
    },
  }
  const waited = []
  const ctx = {
    waitUntil(promise) {
      waited.push(promise)
    },
  }
  await worker.scheduled({}, env, ctx)
  assert.equal(batches.length, 1)
  assert.equal(batches[0].length, 3)
  assert.match(batches[0][0].sql, /DELETE FROM events WHERE received_at < \?1/)
  assert.match(batches[0][2].sql, /DELETE FROM sessions WHERE last_seen_at < \?1/)
  assert.equal(waited.length, 1)

  // Without a D1 binding the handler is a no-op, not an error.
  await worker.scheduled({}, {}, ctx)
  assert.equal(batches.length, 1)
})

test('createTelemetry stops sending immediately when opted out', () => {
  const sent = []
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) })
    return { status: 204 }
  }
  try {
    const t = createTelemetry({ device: () => 'desktop', flushSeconds: 5 })
    assert.equal(t.isOptedOut(), false)
    t.setOptOut(true)
    assert.equal(t.isOptedOut(), true)
    t.track('avalanche', { kind: 'wide' })
    t.tick(10, true)
    t.flush()
    assert.equal(sent.length, 0)
    t.setOptOut(false)
    t.tick(10, true)
    assert.equal(sent.length, 1)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('createTelemetry with startPaused sends nothing until start(), and never sends if opted out before start()', () => {
  const sent = []
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) })
    return { status: 204 }
  }
  try {
    // Opted out before start: zero requests before or after start()
    const a = createTelemetry({ device: () => 'desktop', flushSeconds: 5, startPaused: true })
    a.track('world_start', { world: 'real:sudelfeld' })
    a.tick(10, true)
    a.flush()
    assert.equal(sent.length, 0)
    a.setOptOut(true)
    a.start()
    a.track('session_start', { world: 'real:sudelfeld' })
    a.tick(10, true)
    a.flush()
    assert.equal(sent.length, 0)

    // Enabled before start: zero requests while paused, starts sending only after start()
    const b = createTelemetry({ device: () => 'desktop', flushSeconds: 5, startPaused: true })
    b.track('world_start', { world: 'real:sudelfeld' })
    b.tick(10, true)
    b.flush()
    assert.equal(sent.length, 0)
    b.start()
    b.track('session_start', { world: 'real:sudelfeld' })
    b.tick(5, true)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].body.events.length, 1)
    assert.equal(sent[0].body.events[0].type, 'session_start')
  } finally {
    globalThis.fetch = origFetch
  }
})

test('createTelemetry preserves and migrates legacy opt-out storage', () => {
  const values = new Map([['vtour.telemetryOptOut', '1']])
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: (key) => values.delete(key),
    },
  })
  try {
    const t = createTelemetry({ startPaused: true })
    assert.equal(t.isOptedOut(), true)
    t.setOptOut(true)
    assert.equal(values.get('vskitour.telemetryOptOut'), '1')
    assert.equal(values.has('vtour.telemetryOptOut'), false)

    // An explicit opt-in must clear both keys so the legacy choice cannot return.
    values.set('vtour.telemetryOptOut', '1')
    t.setOptOut(false)
    assert.equal(values.has('vskitour.telemetryOptOut'), false)
    assert.equal(values.has('vtour.telemetryOptOut'), false)
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  }
})

test('world time follows context changes within and across batches', () => {
  const sent = []
  const original = globalThis.fetch
  globalThis.fetch = async (_url, init) => {
    sent.push(JSON.parse(init.body))
    return { status: 204 }
  }
  try {
    const t = createTelemetry({ flushSeconds: 10000 })
    t.setContext({ world: 'tour' })
    t.tick(1200, true)
    t.setContext({ world: 'practice' })
    t.tick(1, true)
    t.flush()
    t.setContext({ world: 'tour' })
    t.tick(2, true)
    t.flush()
    assert.deepEqual(sent[0].activeByWorld, [
      { world: 'tour', seconds: 1200 },
      { world: 'practice', seconds: 1 },
    ])
    assert.deepEqual(sent[1].activeByWorld, [{ world: 'tour', seconds: 2 }])
  } finally {
    globalThis.fetch = original
  }
})

test('SQLite upgrade and retention tolerate skew and preserve correct world totals', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const { readFileSync } = await import('node:fs')
  const { QUERIES } = await import('../analytics/server.mjs')
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(readFileSync(new URL('../migrations/0001_telemetry.sql', import.meta.url), 'utf8'))
  db.exec(`INSERT INTO sessions(id,last_seen_at,active_seconds,last_world) VALUES
    ('old', '2026-01-03T00:00:00.000Z', 30, 'practice'),
    ('live', '2026-01-05T00:00:00.000Z', 1201, 'practice');
    INSERT INTO events(session_id,ts,type) VALUES ('old','2026-01-05T00:00:00.000Z','old'),
      ('live','2020-01-01T00:00:00.000Z','legacy');`)
  db.exec(
    readFileSync(
      new URL('../migrations/0002_telemetry_receipts_worlds.sql', import.meta.url),
      'utf8',
    ),
  )
  db.exec(`INSERT INTO session_world_time VALUES ('live','tour',1200),('live','practice',1);
    INSERT INTO events(session_id,ts,type,received_at) VALUES
      ('live','2030-01-01T00:00:00.000Z','expired','2026-01-03T00:00:00.000Z'),
      ('live','2020-01-01T00:00:00.000Z','fresh','2026-01-05T00:00:00.000Z');`)
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...params) {
            return { sql, params }
          },
        }
      },
      async batch(statements) {
        db.exec('BEGIN')
        try {
          for (const { sql, params } of statements)
            db.prepare(sql).run(Object.fromEntries(params.map((value, i) => [`?${i + 1}`, value])))
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
    },
  }
  const legacyRows = db.prepare(QUERIES.worlds().sql).all()
  assert.ok(legacyRows.some((row) => row.world === '__unallocated__' && row.minutes === 0.5))
  for (const activeByWorld of [
    [
      { world: 'tour', seconds: 20 },
      { world: 'practice', seconds: 1 },
    ],
    [{ world: 'tour', seconds: 2 }],
  ]) {
    const activeSeconds = activeByWorld.reduce((sum, item) => sum + item.seconds, 0)
    const response = await worker.fetch(
      new Request('https://example.com/api/events', {
        method: 'POST',
        body: JSON.stringify({ sessionId: 'session_1234', activeSeconds, activeByWorld }),
      }),
      env,
    )
    assert.equal(response.status, 204)
  }
  assert.deepEqual(
    db
      .prepare(
        "SELECT world, active_seconds FROM session_world_time WHERE session_id = 'session_1234' ORDER BY world",
      )
      .all()
      .map((row) => [row.world, row.active_seconds]),
    [
      ['practice', 1],
      ['tour', 22],
    ],
  )
  await pruneTelemetry(env, 1, Date.parse('2026-01-05T00:00:00.000Z'))
  assert.deepEqual(
    db
      .prepare('SELECT type FROM events ORDER BY type')
      .all()
      .map((r) => r.type),
    ['fresh', 'legacy'],
  )
  const worlds = db.prepare(QUERIES.worlds().sql).all()
  assert.deepEqual(
    worlds.map((r) => [r.world, r.minutes]),
    [
      ['tour', 20.4],
      ['practice', 0],
    ],
  )
  db.close()
})

test('dashboard explicit sources override either default', async () => {
  const { selectSource } = await import('../analytics/server.mjs')
  for (const fallback of ['local', 'remote']) {
    assert.equal(selectSource('local', fallback), 'local')
    assert.equal(selectSource('remote', fallback), 'remote')
    assert.equal(selectSource(null, fallback), fallback)
  }
})

test('dashboard ignores an older refresh that resolves after a source switch', async () => {
  const { readFileSync } = await import('node:fs')
  const vm = await import('node:vm')
  const html = readFileSync(new URL('../analytics/index.html', import.meta.url), 'utf8')
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]
  // Serializing mini-DOM (same design as analytics/test-dashboard.mjs): the
  // dashboard script builds panels with createElement/replaceChildren, and
  // the assertions below read innerHTML/textContent, which this stub provides
  // by serializing the constructed tree. addEventListener keeps the
  // this[type] = cb convention so element('sourceSeg').click(...) still
  // invokes the registered handler.
  class TextNode {
    constructor(text) {
      this.text = text
    }
  }
  class El {
    constructor(tag, id) {
      this.tagName = tag
      this.id = id || ''
      this.children = []
      this.attributes = new Map()
      this.dataset = {}
      this.checked = false
      this.style = {}
      this.classList = { toggle: () => {} }
    }
    get className() {
      return this.attributes.get('class') || ''
    }
    set className(v) {
      this.attributes.set('class', String(v))
    }
    get textContent() {
      return this.children.map((c) => (c instanceof TextNode ? c.text : c.textContent)).join('')
    }
    set textContent(v) {
      this.children = [new TextNode(String(v))]
    }
    append(...nodes) {
      for (const n of nodes.flat()) {
        if (n == null) continue
        this.children.push(n instanceof El || n instanceof TextNode ? n : new TextNode(String(n)))
      }
    }
    replaceChildren(...nodes) {
      this.children = []
      this.append(...nodes)
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v))
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null
    }
    addEventListener(type, cb) {
      this[type] = cb
    }
    querySelectorAll() {
      return []
    }
    closest() {
      return null
    }
    get innerHTML() {
      return serializeChildren(this)
    }
  }
  function escapeText(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  }
  function escapeAttr(s) {
    return escapeText(s).replace(/"/g, '&quot;')
  }
  function serializeEl(el) {
    let attrs = ''
    for (const [k, v] of el.attributes) attrs += ' ' + k + '="' + escapeAttr(v) + '"'
    if (!el.attributes.has('style')) {
      const entries = Object.entries(el.style)
      if (entries.length)
        attrs += ' style="' + escapeAttr(entries.map(([k, v]) => k + ':' + v).join(';')) + '"'
    }
    return '<' + el.tagName + attrs + '>' + serializeChildren(el) + '</' + el.tagName + '>'
  }
  function serializeChildren(el) {
    return el.children
      .map((c) => (c instanceof TextNode ? escapeText(c.text) : serializeEl(c)))
      .join('')
  }
  const elements = new Map()
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, new El('div', id))
    return elements.get(id)
  }
  const requests = []
  const context = {
    document: {
      getElementById: element,
      querySelectorAll: () => [],
      createElement: (tag) => new El(tag),
      createElementNS: (ns, tag) => new El(tag),
    },
    URLSearchParams,
    setInterval,
    clearInterval,
    fetch(url) {
      return new Promise((resolve) => requests.push({ url, resolve }))
    },
  }
  vm.runInNewContext(script, context)
  element('sourceSeg').click({ target: { closest: () => ({ dataset: { source: 'local' } }) } })
  const resolveSource = async (source) => {
    for (const request of requests.filter((r) => r.url.includes(`source=${source}`))) {
      const edge = request.url.includes('edge-traffic')
      const rows = request.url.includes('overview')
        ? [{ sessions: source === 'local' ? 22 : 99 }]
        : []
      request.resolve({
        ok: true,
        json: async () => ({ source: edge ? 'cloudflare-edge' : source, rows }),
      })
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await resolveSource('local')
  assert.match(element('cards').innerHTML, /22/)
  assert.match(element('statusText').textContent, /local dev D1/)
  await resolveSource('remote')
  assert.match(element('cards').innerHTML, /22/)
  assert.doesNotMatch(element('cards').innerHTML, /99/)
  assert.match(element('statusText').textContent, /local dev D1/)
})
