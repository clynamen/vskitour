// @ts-check

// Created on first activation. The profiler supplies reports and owns capture.
export function createPerfHud(api) {
  let stats = null
  let lastPaint = 0
  let disposed = false

  const root = document.createElement('aside')
  root.id = 'perfHud'
  root.setAttribute('aria-label', 'Performance monitor')
  root.style.cssText = [
    'position:fixed',
    'left:244px',
    'top:18px',
    'z-index:1200',
    'width:272px',
    'padding:10px 12px',
    'border-radius:14px',
    'background:rgba(10,22,36,0.88)',
    'color:#e6f2fc',
    'border:1px solid rgba(255,255,255,0.16)',
    'box-shadow:0 12px 34px rgba(0,0,0,0.42)',
    'backdrop-filter:blur(12px)',
    'font:11.5px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace',
    'pointer-events:auto',
    'user-select:text',
  ].join(';')
  const header = document.createElement('div')
  header.style.cssText =
    'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;font-weight:700;letter-spacing:.4px'
  const headerTitle = document.createElement('span')
  headerTitle.textContent = 'PERF · STATS.JS + GL2'
  header.append(headerTitle)
  const btnRow = document.createElement('div')
  btnRow.style.cssText = 'display:flex;gap:4px'
  const mkBtn = (text, title, fn) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = text
    b.title = title
    b.style.cssText =
      'width:auto;height:22px;padding:0 7px;border-radius:6px;background:rgba(255,255,255,0.12);color:#e6f2fc;font:600 10.5px inherit;cursor:pointer'
    b.onclick = fn
    return b
  }
  btnRow.append(
    mkBtn('Bench', 'Run benchmark across presets', async () => {
      hudBody.textContent = 'Running benchmark… check console for JSON'
      const res = await api.runSuite({ frames: 60, warmup: 15 })
      console.table(
        res.map((r) => ({
          label: r.label,
          fps: r.fps,
          frameAvg: r.frameMs.avg,
          frameP95: r.frameMs.p95,
          cpuAvg: r.cpuMs.avg,
          gpuAvg: r.gpuMs?.avg ?? 'n/a',
          calls: r.render.sceneCalls + '+' + r.render.postCalls,
          trisK: Math.round((r.render.sceneTriangles + r.render.postTriangles) / 1000),
        })),
      )
      console.log('VSkitour benchmark JSON:', res)
    }),
    mkBtn('Reset', 'Reset rolling stats', api.reset),
    mkBtn('×', 'Close HUD', () => api.setActive(false)),
  )
  header.append(btnRow)

  const statsHost = document.createElement('div')
  statsHost.style.cssText = 'display:flex;gap:6px;margin-bottom:8px;min-height:48px'

  const hudBody = document.createElement('pre')
  hudBody.style.cssText = 'margin:0;white-space:pre-wrap;font:inherit;color:#cde4f7'
  hudBody.textContent = 'Collecting samples…'

  root.append(header, statsHost, hudBody)
  document.body.append(root)

  async function loadStats() {
    try {
      const { default: Stats } = await import('three/addons/libs/stats.module.js')
      if (disposed) return
      stats = new Stats()
      stats.dom.style.cssText = 'position:static;cursor:pointer;opacity:0.95'
      statsHost.append(stats.dom)
    } catch (err) {
      console.warn('Could not load stats.js:', err)
    }
  }
  loadStats()

  function paintHud() {
    const s = api.snapshot('live')
    const topCpu = Object.entries(s.cpuPhases)
      .filter(([k]) => !k.startsWith('pass:'))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([k, v]) => `  ${k.padEnd(13)} ${v.toFixed(2)} ms`)
    const gpuLines = s.gpuMs
      ? [
          `GPU  ${s.gpuMs.avg.toFixed(2)} ms (p95 ${s.gpuMs.p95.toFixed(2)})`,
          ...Object.entries(s.gpuPasses).map(([k, v]) => `  ${k.padEnd(13)} ${v.toFixed(2)} ms`),
        ]
      : [`GPU  ${s.gpuTimerSupported ? 'warming up…' : 'timer query unavailable'}`]
    hudBody.textContent = [
      `${(s.quality || '?').toUpperCase()} · ${s.render.width}×${s.render.height} (dpr ${s.render.pixelRatio.toFixed(2)})`,
      `FPS  ${s.fps}  frame ${s.frameMs.avg}ms (p95 ${s.frameMs.p95})`,
      `CPU  ${s.cpuMs.avg.toFixed(2)} ms (p95 ${s.cpuMs.p95.toFixed(2)})`,
      ...topCpu,
      ...gpuLines,
      `DRAW ${s.render.sceneCalls}+${s.render.postCalls} calls · ${((s.render.sceneTriangles + s.render.postTriangles) / 1000).toFixed(1)}k tris`,
      `MEM  ${s.render.geometries} geo · ${s.render.textures} tex · ${s.render.programs} prog`,
    ].join('\n')
  }

  return {
    setVisible(visible) {
      root.hidden = !visible
    },
    beginFrame() {
      stats?.begin()
    },
    endFrame() {
      stats?.end()
    },
    refresh(now) {
      if (now - lastPaint < 250) return
      lastPaint = now
      paintHud()
    },
    dispose() {
      disposed = true
      root.remove()
    },
  }
}
