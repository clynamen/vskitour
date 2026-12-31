import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarizeSamples, createGpuTimer, createPerf } from '../src/ui/perf.js'

test('summarizeSamples computes percentiles, averages, and bounds', () => {
  const empty = summarizeSamples([])
  assert.equal(empty.count, 0)
  assert.equal(empty.avg, 0)

  const stats = summarizeSamples([20, 10, 30, 15, 25, 12, 18, 40, 11, 19])
  assert.equal(stats.count, 10)
  assert.equal(stats.min, 10)
  assert.equal(stats.max, 40)
  assert.equal(stats.avg, 20)
  assert.ok(stats.p50 >= 15 && stats.p50 <= 20)
  assert.ok(stats.p95 >= 30)
  assert.ok(stats.p99 >= 30)
})

test('createGpuTimer handles non-overlapping async WebGL2 timer queries and disjoint events', () => {
  let nextId = 1
  const results = new Map()
  let disjoint = false
  const deleted = []
  const gl = {
    QUERY_RESULT_AVAILABLE: 1,
    QUERY_RESULT: 2,
    getExtension: (name) =>
      name === 'EXT_disjoint_timer_query_webgl2'
        ? { TIME_ELAPSED_EXT: 10, GPU_DISJOINT_EXT: 11 }
        : null,
    getParameter: (p) => (p === 11 ? disjoint : 0),
    createQuery: () => ({ id: nextId++ }),
    beginQuery: () => {},
    endQuery: () => {},
    getQueryParameter: (q, p) => (p === 1 ? results.has(q.id) : results.get(q.id) || 0),
    deleteQuery: (q) => deleted.push(q.id),
  }
  const timer = createGpuTimer(gl)
  assert.equal(timer.supported, true)

  // Frame 1: two sequential passes; nested call must be rejected.
  timer.nextFrame()
  assert.equal(timer.beginPass('scene'), true)
  assert.equal(timer.beginPass('nested'), false)
  timer.endPass()
  assert.equal(timer.beginPass('glare'), true)
  timer.endPass()

  // Simulate GPU finishing both queries on frame 2.
  results.set(1, 8_500_000) // 8.5 ms
  results.set(2, 1_500_000) // 1.5 ms
  timer.nextFrame()
  const completed = timer.drainCompleted()
  assert.equal(completed.length, 1)
  assert.equal(completed[0].total, 10)
  assert.equal(completed[0].passes.scene, 8.5)
  assert.equal(completed[0].passes.glare, 1.5)
  assert.deepEqual(deleted, [1, 2])

  // Disjoint event drops corrupted GPU results cleanly.
  timer.beginPass('scene')
  timer.endPass()
  disjoint = true
  results.set(3, 999_000_000)
  timer.nextFrame()
  assert.equal(timer.drainCompleted().length, 0)
  timer.dispose()
})

test('createPerf is inert by default and records phases and measure() reports when enabled', async () => {
  const renderer = {
    info: {
      render: { calls: 42, triangles: 12345, points: 0, lines: 0 },
      memory: { geometries: 10, textures: 5 },
      programs: [{}, {}, {}],
    },
    getContext: () => ({ getExtension: () => null }),
    getDrawingBufferSize: (s) => s.set(1280, 720).multiplyScalar(1).floor(),
    getPixelRatio: () => 1.5,
  }
  const perf = createPerf(renderer, { getQuality: () => 'high', getWorld: () => 'real:sudelfeld' })
  assert.equal(perf.active, false)

  // No-op when disabled.
  perf.beginFrame(100)
  perf.beginPhase('simulate')
  perf.endPhase('simulate')
  perf.endFrame(116)
  assert.equal(perf.api.snapshot().frameMs.samples, 0)

  // Active capture.
  perf.setActive(true)
  const pending = perf.api.measure({ frames: 5, warmup: 2, label: 'test-run' })
  let now = 1000
  for (let i = 0; i < 8; i++) {
    now += 16.5
    perf.beginFrame(now)
    perf.beginPhase('simulate')
    perf.endPhase('simulate')
    perf.recordRenderInfo(
      { calls: 40, triangles: 10000, points: 0, lines: 0 },
      { calls: 12, triangles: 12 },
    )
    perf.endFrame(now)
  }
  const report = await pending
  assert.equal(report.label, 'test-run')
  assert.equal(report.quality, 'high')
  assert.equal(report.world, 'real:sudelfeld')
  assert.equal(report.frameMs.samples, 5)
  assert.equal(report.render.sceneCalls, 40)
  assert.equal(report.render.postCalls, 12)
  assert.equal(report.render.width, 1280)
  assert.ok('simulate' in report.cpuPhases)
  perf.dispose()
})
