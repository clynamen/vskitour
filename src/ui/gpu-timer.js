// @ts-check
// Asynchronous WebGL2 GPU timer using EXT_disjoint_timer_query_webgl2.
// Queries are strictly non-overlapping (one active query at a time per context)
// and read back on later frames to avoid stalling the GPU pipeline.
export function createGpuTimer(gl) {
  const ext = gl?.getExtension?.('EXT_disjoint_timer_query_webgl2') || null
  const pending = []
  let activePass = null
  let activeQuery = null
  let lastFrameTotal = null
  let lastFramePasses = {}
  let frameAccumulator = new Map()

  function poll() {
    if (!ext || !pending.length) return
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT)
    let remaining = 0
    for (let i = 0; i < pending.length; i++) {
      const item = pending[i]
      const available = gl.getQueryParameter(item.query, gl.QUERY_RESULT_AVAILABLE)
      if (!available) {
        pending[remaining++] = item
        continue
      }
      if (!disjoint) {
        const ms = gl.getQueryParameter(item.query, gl.QUERY_RESULT) / 1e6
        if (item.frameId !== lastCompletedFrame) {
          if (lastCompletedFrame !== -1) flushCompleted()
          lastCompletedFrame = item.frameId
        }
        frameAccumulator.set(item.pass, (frameAccumulator.get(item.pass) || 0) + ms)
      }
      gl.deleteQuery(item.query)
    }
    pending.length = remaining
    if (disjoint) {
      frameAccumulator.clear()
    }
  }

  let frameSeq = 0
  let lastCompletedFrame = -1
  const completedFrames = []

  function flushCompleted() {
    let total = 0
    const passes = {}
    for (const [name, ms] of frameAccumulator) {
      passes[name] = ms
      total += ms
    }
    lastFrameTotal = total
    lastFramePasses = passes
    completedFrames.push({ total, passes })
    if (completedFrames.length > 240) completedFrames.shift()
    frameAccumulator.clear()
  }

  function nextFrame() {
    frameSeq++
    poll()
    // If all queries for the previous frame finished in this poll, flush now.
    if (frameAccumulator.size && !pending.some((p) => p.frameId === lastCompletedFrame)) {
      flushCompleted()
      lastCompletedFrame = -1
    }
  }

  function beginPass(name) {
    if (!ext || activeQuery) return false
    const query = gl.createQuery()
    if (!query) return false
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
    activePass = name
    activeQuery = query
    return true
  }

  function endPass() {
    if (!ext || !activeQuery) return
    gl.endQuery(ext.TIME_ELAPSED_EXT)
    pending.push({ pass: activePass, query: activeQuery, frameId: frameSeq })
    activePass = null
    activeQuery = null
  }

  function dispose() {
    if (!ext) return
    if (activeQuery) {
      try {
        gl.endQuery(ext.TIME_ELAPSED_EXT)
      } catch {
        // endQuery throws when no query is active (e.g. the context was lost
        // mid-frame); teardown continues with deleteQuery below.
      }
      gl.deleteQuery(activeQuery)
      activeQuery = null
      activePass = null
    }
    for (const item of pending) gl.deleteQuery(item.query)
    pending.length = 0
    frameAccumulator.clear()
    completedFrames.length = 0
  }

  return {
    supported: !!ext,
    nextFrame,
    beginPass,
    endPass,
    drainCompleted() {
      const out = completedFrames.splice(0, completedFrames.length)
      return out
    },
    get lastTotal() {
      return lastFrameTotal
    },
    get lastPasses() {
      return lastFramePasses
    },
    dispose,
  }
}
