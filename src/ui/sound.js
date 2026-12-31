// @ts-check
// One live mix per rendered frame, even when playback runs many physics steps.
import { createAppVisibility } from './app-visibility.js'
import { defaultSoundPreference } from './sound-preference.js'

/** @typedef {import('./app-visibility.js').AppVisibility} AppVisibility */

export function snowMix(s, event) {
  const flow = Math.min(1, (event?.zoom ?? 0) * 0.65)
  const speed = Math.min(1, s.run.speed / 20)
  const edge = Math.sin(s.run.angle) ** 2
  let glide = 0
  let rate = 0.72
  if (s.caught || s.slip !== null) {
    const sliding = s.caught ? (s.caught.impact?.speed ?? 0) : Math.max(0, 1.4 - s.slip) * 2
    glide = Math.min(0.35, sliding * 0.07)
    rate = 0.55
  } else if (!s.turn && !(s.jump?.height > 0)) {
    if (s.downhill) {
      glide = Math.sqrt(speed) * (0.32 + edge * 0.24)
      rate = 0.68 + speed * 0.65 + edge * 0.21
    } else {
      // Stride phase advances by pi between successive ski plants.
      glide = Math.min(1, Math.abs(s.pace)) * (0.035 + 0.2 * Math.sin(s.t) ** 4)
      rate += 0.1 * Math.sin(s.t)
    }
  }
  return { glide, rate, flow }
}

/**
 * @param {object} [deps]
 * @param {AppVisibility} [deps.appVisibility] shared visibility coordinator
 *   (created once in composition.js). When omitted, a private coordinator is created
 *   over the global document.
 * @param {ReturnType<typeof import('./sound-preference.js').createSoundPreference>} [deps.soundPreference]
 *   shared preference store; standalone fixtures use the default app-wide store
 */
export function createSound({ appVisibility, soundPreference = defaultSoundPreference } = {}) {
  const visibility = appVisibility ?? createAppVisibility()
  const button = document.getElementById('soundEffects')
  let enabled = soundPreference.soundEnabled()
  button.setAttribute('aria-checked', String(enabled))
  let context, master, glide, flow, impact
  let audible = false

  function voice(buffer, loop, rate, gain) {
    const source = context.createBufferSource()
    const level = context.createGain()
    source.buffer = buffer
    source.loop = loop
    source.playbackRate.value = rate
    level.gain.value = gain
    source.connect(level).connect(master)
    source.start()
    return { level: level.gain, rate: source.playbackRate }
  }

  async function load(name) {
    const response = await fetch('./assets/audio/' + name + '.wav')
    if (!response.ok) throw new Error('Missing sound effect')
    return context.decodeAudioData(await response.arrayBuffer())
  }

  function unlock() {
    if (!enabled || !window.AudioContext) return
    try {
      if (!context) {
        context = new AudioContext()
        master = context.createGain()
        master.gain.value = 0
        master.connect(context.destination)
        load('glide')
          .then((buffer) => {
            glide = voice(buffer, true, 1, 0)
            flow = voice(buffer, true, 0.21, 0)
          })
          .catch((error) => console.warn('sound_load', 'glide', error))
        load('impact')
          .then((buffer) => {
            impact = buffer
          })
          .catch((error) => console.warn('sound_load', 'impact', error))
      }
      if (context.state !== 'running')
        context.resume().catch(() => {
          // The autoplay policy can still reject resume (no sticky user
          // activation yet); the next unlock gesture retries.
        })
    } catch {
      // Gameplay remains available if the browser blocks audio.
    }
  }
  const unlockTypes = ['pointerdown', 'keydown', 'click']
  for (const type of unlockTypes) {
    document.addEventListener(type, unlock, { capture: true, passive: true })
  }

  function setActive(active) {
    const next = !!(active && enabled && master && !visibility.isHidden())
    if (next === audible) return
    audible = next
    master.gain.setTargetAtTime(next ? 0.8 : 0, context.currentTime, 0.015)
  }
  // Captured so dispose() can unsubscribe; the subscriptions stay active for
  // the app lifetime in production (mirrors the buried-search.js pattern).
  const offVisibilityChange = visibility.onChange((hidden) => {
    if (hidden) setActive(false)
  })
  const offSoundChange = soundPreference.onSoundChange((value) => {
    enabled = value
    button.setAttribute('aria-checked', String(enabled))
    if (enabled) unlock()
    else setActive(false)
  })
  const onButtonClick = () => soundPreference.setSoundEnabled(!enabled)
  button.addEventListener('click', onButtonClick)

  function update(s, event, hit) {
    if (!audible) return
    if (glide) {
      const mix = snowMix(s, event)
      const now = context.currentTime
      glide.level.setTargetAtTime(mix.glide, now, 0.045)
      glide.rate.setTargetAtTime(mix.rate, now, 0.065)
      flow.level.setTargetAtTime(mix.flow * 0.62, now, 0.18)
    }
    if (impact && hit) {
      const fall = hit.kind === 'Fall'
      const gain = Math.min(0.86, (fall ? 0.4 : 0.16) + hit.speed * 0.075)
      voice(impact, false, fall ? 0.83 : 1.12, gain)
    }
  }
  // Final teardown for test fixtures that create fresh mixers per test.
  // Never called in production (the mixer is an app-lifetime singleton);
  // removes the document unlock listeners and the subscriptions registered
  // above so they do not accumulate across tests. Idempotent. Does not close
  // the AudioContext — the browser reclaims it with the page. A privately
  // created visibility coordinator is disposed with it; an injected (shared)
  // one is only unsubscribed.
  const ownsVisibility = !appVisibility
  let disposed = false
  function dispose() {
    if (disposed) return
    disposed = true
    for (const type of unlockTypes) {
      document.removeEventListener(type, unlock, { capture: true })
    }
    offVisibilityChange()
    offSoundChange()
    button.removeEventListener('click', onButtonClick)
    if (ownsVisibility) visibility.dispose()
  }

  return { setActive, update, dispose }
}
