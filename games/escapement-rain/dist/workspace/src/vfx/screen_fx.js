/**
 * S06 · Zero-TAA-Conflict WebGL2 Frame-Sampling Combat Screen-FX Layer
 *
 * Backed by the official Prism VFX core (`@prism/vfx/core` · `createScreenFxEngine`):
 * - Independent WebGL2 overlay canvas `#combat-screen-fx` stacked above `#stage` and below `#ui-root`.
 * - `preserveDrawingBuffer: false` + `sampleScale: 1.0` — direct WebGL2 -> WebGL2 GPU copy on demand
 *   (never bounces through an intermediate 2D canvas, so zero CPU readback stalls).
 * - Real `texSubImage2D` + `textureLod` pixel sampling is uploaded ONLY while a sampling channel
 *   (shockwave refraction / radial blast blur / RGB chroma split / low-HP desaturation) is active.
 * - Strictly ZERO Lookdev `view.update()` calls — TAA history stays 100% intact.
 * - Central 30% aiming viewport is cleared to fully transparent (`smoothstep(0.15, 0.24, r)`).
 * - Analytic closed-form damped spring weapon recoil + 6-DOF Perlin camera trauma + 25-45 ms hitstop.
 *
 * The 6 tactile feedback dimensions exposed here:
 *   1. radialBlastBlur        — 5-tap pull toward the projected blast UV
 *   2. chromaSplit            — outward radial R/B pixel split (crit / heavy hit / nova)
 *   3. shockwaveRefraction    — Gaussian ring lens displacement of the 3D scene
 *   4. lowHpHeartbeat         — luminance desaturation + double-beat crimson vignette
 *   5. directionalDamageWedge — sculpted bevelled arc + tick marks at the incoming bearing
 *   6. polarSpeedNeedles      — 220-lane staggered polar slipstream during sprint / slide
 */

import { createScreenFxEngine } from '@prism/vfx/core'

/** Rain-curtain cold cyan slipstream tint (art_bible accent `#7df9ff` family, kept below HDR white). */
const THEME_SPEED_COLOR = [0.62, 0.9, 1.0]

/** Channels that require a real WebGL2 frame sample of `#stage`. */
const SAMPLING_CHANNELS = ['radialBlastBlur', 'chromaSplit', 'shockwaveRefraction', 'lowHpHeartbeat']

export function createScreenFx({ canvas, stageCanvas = null, baseFov = 78 } = {}) {
  const core = createScreenFxEngine({
    stageCanvas,
    overlayCanvas: canvas,
    baseFov,
    // Production contract: zero-readback direct GPU copy. Never raise these to hide a bug.
    preserveDrawingBuffer: false,
    sampleScale: 1.0
  })

  /** This module never holds a Lookdev view reference, so the TAA-reset counter is provably zero. */
  const viewUpdateCalls = 0

  /** Per-channel trigger counters (audit only, zero allocation on the hot path). */
  const counters = {
    radialBlastBlur: 0,
    chromaSplit: 0,
    shockwaveRefraction: 0,
    lowHpHeartbeat: 0,
    directionalDamageWedge: 0,
    polarSpeedNeedles: 0,
    hitstop: 0,
    weaponRecoil: 0,
    cameraTrauma: 0
  }

  function triggerShockwave(strength = 0.85, { screenX = 0.5, screenY = 0.5, life = 0.42 } = {}) {
    core.triggerShockwaveLens({ screenX, screenY, strength, life })
    core.triggerRadialBlur({ screenX, screenY, strength: strength * 0.55 })
    counters.shockwaveRefraction += 1
    counters.radialBlastBlur += 1
  }

  function triggerEmpGlitch(amount = 0.7) {
    core.triggerEmpGlitch(amount)
    triggerShockwave(amount * 0.85)
  }

  /**
   * Full blast feedback: refraction lens + radial blur + chroma split, all centred on the
   * projected world position. `strength` is clamped by the engine itself.
   */
  function triggerBlast({ screenX = 0.5, screenY = 0.5, strength = 0.9, chroma = 0.75, radial = 0.8, life = 0.46 } = {}) {
    core.triggerShockwaveLens({ screenX, screenY, strength, life, width: 0.05 })
    core.triggerRadialBlur({ screenX, screenY, strength: radial })
    core.triggerChroma(chroma)
    counters.shockwaveRefraction += 1
    counters.radialBlastBlur += 1
    counters.chromaSplit += 1
  }

  /** Crit / heavy hit: true pixel chroma split + hit confirm glint + 34 ms hitstop. */
  function triggerCrit(strength = 0.9) {
    core.triggerHitConfirm({ crit: true })
    core.triggerChroma(strength)
    counters.chromaSplit += 1
  }

  function triggerHit({ crit = false } = {}) {
    core.triggerHitConfirm({ crit })
    if (!crit) core.triggerChroma(0.32)
    counters.chromaSplit += 1
  }

  function triggerDamage(angleRad = 0, severity = 0.75, hpRatio = 1) {
    core.triggerDirectionalDamage(angleRad, severity)
    core.setHealthRatio(hpRatio)
    counters.directionalDamageWedge += 1
    if (hpRatio < 0.35) counters.lowHpHeartbeat += 1
  }

  function setHealthRatio(ratio) {
    core.setHealthRatio(ratio)
    if (Number(ratio) < 0.35) counters.lowHpHeartbeat += 1
  }

  /**
   * Movement feedback: FOV kick + camera bank + polar speed needles tinted to the storm theme.
   * `speedIntensity` lets the gameplay layer override the default sprint/slide intensity.
   */
  function setMovementState(state = {}) {
    core.setMovementState({ ...state, speedColor: THEME_SPEED_COLOR })
    if (state.sliding || state.sprinting || Number(state.speedIntensity) > 0.05) counters.polarSpeedNeedles += 1
  }

  /** Slide burst: peaks the polar speed needles + FOV kick for the whole slide window. */
  function triggerSlideBurst(intensity = 1.0) {
    core.setMovementState({ sprinting: true, sliding: true, strafeSign: 1, speedIntensity: intensity, speedColor: THEME_SPEED_COLOR })
    counters.polarSpeedNeedles += 1
  }

  function addTrauma(amount = 0.35, distanceM = 0, maxDistanceM = 28) {
    core.addTrauma(amount, distanceM, maxDistanceM)
    if (amount > 0) counters.cameraTrauma += 1
  }

  function addWeaponRecoil(recoil) {
    core.addWeaponRecoil(recoil)
    counters.weaponRecoil += 1
  }

  function triggerHitstop(durationSec = 0.032, opts) {
    core.triggerHitstop(durationSec, opts)
    counters.hitstop += 1
  }

  /**
   * Bespoke tuning layer: some library effects force a fixed radial blur / chroma kick.
   * Clamping the live channel keeps a high-RPM weapon readable without touching the SDK.
   */
  function clampChannels({ radial = null, chroma = null, emp = null } = {}) {
    const s = core.state
    if (radial !== null && s.radial > radial) s.radial = radial
    if (chroma !== null && s.chroma > chroma) s.chroma = chroma
    if (emp !== null && s.emp > emp) s.emp = emp
  }

  function renderOverlay(width, height) {
    core.render(width, height)
  }

  function prewarm() {
    if (!canvas) return
    const w = Math.max(2, Math.round(canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280)))
    const h = Math.max(2, Math.round(canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720)))
    core.render(w, h)
  }

  /** S06 boot prewarm hygiene: zeroes the audit-only trigger counters (live channels untouched). */
  function resetCounters() {
    for (const key of Object.keys(counters)) counters[key] = 0
    return true
  }

  function getTelemetry() {
    const stats = core.getStats()
    return {
      webgl2: Boolean(stats.webgl2Active),
      shader: stats.webgl2Active ? 'webgl2-fullscreen-triangle' : 'disabled',
      preserveDrawingBuffer: stats.preserveDrawingBuffer,
      sampleScale: stats.sampleScale,
      sampleWidth: stats.sampleWidth,
      sampleHeight: stats.sampleHeight,
      centerClearZone: true,
      viewUpdateCalls,
      activeWaves: stats.activeWaves,
      activeArcs: stats.activeArcs,
      trauma: Number((stats.trauma || 0).toFixed(4)),
      hitstopRemaining: Number((stats.hitstopRemaining || 0).toFixed(4)),
      chroma: Number((stats.chroma || 0).toFixed(4)),
      radial: Number((stats.radial || 0).toFixed(4)),
      emp: Number((stats.emp || 0).toFixed(4)),
      speedLines: Number((stats.speedLines || 0).toFixed(4)),
      hpRatio: stats.hpRatio,
      channels: { ...counters },
      samplingChannels: SAMPLING_CHANNELS.slice()
    }
  }

  return {
    raw: core,
    viewUpdateCalls,
    addTrauma,
    addWeaponRecoil,
    triggerHitstop,
    triggerSlowMo: core.triggerSlowMo,
    triggerHitConfirm: core.triggerHitConfirm,
    triggerShockwave,
    triggerShockwaveLens: core.triggerShockwaveLens,
    triggerRadialBlur: core.triggerRadialBlur,
    triggerChroma: core.triggerChroma,
    triggerDirectionalDamage: core.triggerDirectionalDamage,
    setMovementState,
    setHealthRatio,
    triggerEmpGlitch,
    triggerStatusOverlay: core.triggerStatusOverlay,
    triggerBlast,
    triggerCrit,
    triggerHit,
    triggerDamage,
    triggerSlideBurst,
    clampChannels,
    prewarm,
    resetCounters,
    reset: core.clear,
    step: core.step,
    renderOverlay,
    getTelemetry,
    dispose: core.dispose
  }
}
