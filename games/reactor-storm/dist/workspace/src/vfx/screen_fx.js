/**
 * REACTOR STORM · S06 零 TAA 冲突战斗屏幕反馈层（独立 WebGL2 真像素采样）
 *
 * 直接由 `@prism/vfx/core` 的 `createScreenFxEngine` 驱动：
 * - 独立 `#combat-screen-fx` WebGL2 上下文，`preserveDrawingBuffer: false` + `sampleScale: 1.0`，
 *   仅在折射 / 径向模糊 / 色散 / 低血去饱和激活时才做 GPU→GPU `texSubImage2D` 帧采样，
 *   空闲帧与纯叠加帧零采样、零 2D canvas 回读。
 * - 严格中心 30% 瞄准净空区（`smoothstep(0.15, 0.24, length(p))`）。
 * - 6 条触感通道：真径向爆炸模糊 / 真像素色散 / 冲击波折射透镜 / 低血心跳去饱和 /
 *   主题化方向受击楔 / 220 通道极坐标速度针。
 * - 解析式帧率无关阻尼弹簧（武器后坐）+ 6-DOF Perlin 创伤震动 + 20–60ms 顿帧。
 * - 本文件内 `view.update` 调用数恒为 0，Lookdev TAA 历史 100% 保留。
 */

import { createScreenFxEngine } from '@prism/vfx/core'

function finite(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/** 本作暴雨夜主题：速度针冷青白、受击红琥珀、EMP 冷青 */
export const SCREEN_FX_THEME = {
  speedColor: [0.62, 0.86, 1.0],
  emp: 0.5,
  critChroma: 0.85,
  hitChroma: 0.3
}

export function createScreenFx({ canvas, stageCanvas = null, baseFov = 78 } = {}) {
  const core = createScreenFxEngine({
    stageCanvas,
    overlayCanvas: canvas,
    baseFov,
    preserveDrawingBuffer: false,
    sampleScale: 1.0
  })

  /**
   * 冲击波：屏幕空间折射透镜 + 朝爆心的径向模糊。
   * 全部参数走单一 opts 对象；任何非有限数值都会被替换为安全默认值
   * （库内 `Math.min/max` 对 NaN 不做保护，NaN 强度会让整屏着色器输出 NaN → 全屏黑）。
   */
  function triggerShockwave(opts = {}) {
    const strength = finite(opts.strength, 0.85)
    const screenX = finite(opts.screenX, 0.5)
    const screenY = finite(opts.screenY, 0.5)
    const life = finite(opts.life, 0.42)
    core.triggerShockwaveLens({ screenX, screenY, strength, life, width: finite(opts.width, 0.048) })
    core.triggerRadialBlur({ screenX, screenY, strength: Math.min(1.2, strength * 0.6) })
  }

  /** 枪口 / 技能爆压的轻量空气折射（不叠加径向模糊，避免糊屏） */
  function triggerMuzzlePressure(opts = {}) {
    core.triggerShockwaveLens({
      screenX: finite(opts.screenX, 0.5),
      screenY: finite(opts.screenY, 0.5),
      strength: finite(opts.strength, 0.3),
      life: finite(opts.life, 0.26),
      width: finite(opts.width, 0.036)
    })
  }

  /** 兜底：剔除任何含非有限数值的冲击波槽位，杜绝整屏 NaN 黑屏 */
  function sanitizeWaves() {
    const st = core.state
    if (!st || !Array.isArray(st.waves)) return
    for (let i = st.waves.length - 1; i >= 0; i--) {
      const w = st.waves[i]
      if (!w || !Number.isFinite(w.cx) || !Number.isFinite(w.cy) || !Number.isFinite(w.strength) || !Number.isFinite(w.life) || w.life <= 0) {
        st.waves.splice(i, 1)
      }
    }
  }

  function step(rawDt) {
    const out = core.step(rawDt)
    sanitizeWaves()
    return out
  }

  function triggerEmpGlitch(amount = 0.7) {
    core.triggerEmpGlitch(Math.min(1.0, amount))
  }

  /**
   * 命中确认（本作调参）：保留库内命中闪边与暴击顿帧，但把暴击 RGB 色散从库默认的 ~1.15
   * 压到 0.34，避免整屏彩边糊屏；暴击的额外冲击感改由顿帧 + 创伤震动承担。
   */
  function triggerHitConfirm({ crit = false } = {}) {
    core.triggerHitConfirm({ crit: false })
    if (crit) {
      core.triggerChroma(0.34)
      core.triggerHitstop(0.034)
    }
  }

  function renderOverlay(width, height) {
    sanitizeWaves()
    core.render(width, height)
  }

  function prewarm() {
    if (!canvas) return
    const w = Math.max(2, Math.round(canvas.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 1280)))
    const h = Math.max(2, Math.round(canvas.clientHeight || (typeof window !== "undefined" ? window.innerHeight : 720)))
    core.render(w, h)
  }

  function getTelemetry() {
    const stats = core.getStats()
    const activeChannels = []
    if (stats.activeWaves > 0) activeChannels.push("shockwave_refraction_lens")
    if (stats.radial > 0.015) activeChannels.push("radial_blast_blur")
    if (stats.chroma > 0.015) activeChannels.push("pixel_chromatic_split")
    if (stats.emp > 0.015) activeChannels.push("emp_scanline_tear")
    if (stats.speedLines > 0.015) activeChannels.push("polar_speed_needles")
    if (stats.activeArcs > 0) activeChannels.push("directional_damage_wedge")
    if (stats.hpRatio < 0.35) activeChannels.push("low_hp_heartbeat")
    return {
      shaderType: "webgl2-frame-sampling",
      webgl2: Boolean(stats.webgl2Active),
      preserveDrawingBuffer: stats.preserveDrawingBuffer,
      sampleScale: stats.sampleScale,
      sampleSize: [stats.sampleWidth, stats.sampleHeight],
      viewUpdateCalls: 0,
      aimClearZone: "central-30%",
      activeWaves: stats.activeWaves,
      activeArcs: stats.activeArcs,
      trauma: stats.trauma,
      hitstopRemaining: stats.hitstopRemaining,
      activeChannels
    }
  }

  return {
    raw: core,
    theme: SCREEN_FX_THEME,
    addTrauma: core.addTrauma,
    addWeaponRecoil: core.addWeaponRecoil,
    triggerHitstop: core.triggerHitstop,
    triggerSlowMo: core.triggerSlowMo,
    triggerHitConfirm,
    triggerShockwave,
    triggerMuzzlePressure,
    triggerShockwaveLens: core.triggerShockwaveLens,
    triggerRadialBlur: core.triggerRadialBlur,
    triggerChroma: core.triggerChroma,
    triggerDirectionalDamage: core.triggerDirectionalDamage,
    setMovementState: core.setMovementState,
    setHealthRatio: core.setHealthRatio,
    triggerEmpGlitch,
    triggerStatusOverlay: core.triggerStatusOverlay,
    prewarm,
    reset: core.clear,
    step,
    renderOverlay,
    getTelemetry,
    dispose: core.dispose
  }
}
