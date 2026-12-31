import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createWorldSelection } from '../src/ui/world-selection.js'

function fixture(overrides = {}) {
  const selector = { value: 'sudelfeld' },
    mode = {},
    status = {}
  const applied = [],
    requests = []
  const controller = createWorldSelection({
    session: { tour: { real: true, id: 'duempfel' } },
    selector,
    realModeEl: mode,
    mapStatusEl: status,
    applyWorld: (world) => applied.push(world),
    load(map, progress) {
      return new Promise((resolve, reject) => requests.push({ map, progress, resolve, reject }))
    },
    ...overrides,
  })
  return { ...controller, selector, mode, status, applied, requests }
}

test('older loads cannot change the active world or the newer loading HUD', async () => {
  const f = fixture()
  const first = f.selectReal()
  f.selector.value = 'vincent'
  const second = f.selectReal()
  f.status.textContent = 'latest'
  f.requests[0].progress({ fraction: 0.5 })
  f.requests[0].reject(new Error('stale failure'))
  await first
  assert.equal(f.status.textContent, 'latest')
  assert.equal(f.selector.value, 'vincent')
  assert.equal(f.mode.disabled, true)
  f.requests[1].resolve(f.requests[1].map)
  await second
  assert.deepEqual(f.applied, [f.requests[1].map])
  assert.equal(f.mode.disabled, false)
  assert.equal(f.status.hidden, true)
})

test('a late successful map cannot replace a newer real or generated world', async () => {
  const f = fixture()
  const first = f.selectReal()
  f.selector.value = 'vincent'
  const second = f.selectReal()
  f.requests[1].resolve(f.requests[1].map)
  await second
  f.requests[0].resolve(f.requests[0].map)
  await first
  const third = f.selectReal()
  const generated = { seed: 42 }
  f.startWorld(generated)
  assert.equal(f.mode.disabled, false)
  assert.equal(f.status.hidden, true)
  f.requests[2].resolve(f.requests[2].map)
  await third
  assert.deepEqual(f.applied, [f.requests[1].map, generated])
})

test('switching worlds during the boot frame yield cancels the ready map', async () => {
  const stages = []
  const f = fixture({ loader: { setLoad: (percent) => stages.push(percent) } })
  const boot = f.selectReal(true)
  f.requests[0].resolve(f.requests[0].map)
  // Resume the download continuation, before nextFrame can complete.
  await Promise.resolve()
  assert.deepEqual(stages, [85])
  const tutorial = { tutorial: true }
  f.startWorld(tutorial)
  await boot
  assert.deepEqual(f.applied, [tutorial])
  assert.deepEqual(stages, [85])
  assert.equal(f.mode.disabled, false)
  assert.equal(f.status.hidden, true)
})

test('two selections of one shared download start the world only once', async () => {
  let finish
  const shared = new Promise((resolve) => {
    finish = resolve
  })
  const f = fixture({ load: () => shared })
  const first = f.selectReal()
  const second = f.selectReal()
  const tour = { id: f.selector.value, real: true }
  finish(tour)
  await Promise.all([first, second])
  assert.deepEqual(f.applied, [tour])
  assert.equal(f.status.hidden, true)
})

test('a current failure restores the previous map and permits a retry', async (t) => {
  t.mock.method(console, 'error', () => {})
  const f = fixture()
  const failed = f.selectReal()
  f.requests[0].reject(new Error('missing terrain'))
  await failed
  assert.equal(f.selector.value, 'duempfel')
  assert.equal(f.status.hidden, false)
  assert.equal(f.mode.disabled, false)
  const errorMessage = f.status.textContent
  f.requests[0].progress({ fraction: 0.9 })
  assert.equal(f.status.textContent, errorMessage)
  f.selector.value = 'sudelfeld'
  const retry = f.selectReal()
  f.requests[1].resolve(f.requests[1].map)
  await retry
  assert.deepEqual(f.applied, [f.requests[1].map])
  assert.equal(f.status.hidden, true)
})
