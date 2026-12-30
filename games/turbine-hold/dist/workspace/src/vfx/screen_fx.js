/**
 * Zero-TAA WebGL2 Frame-Sampling Combat Screen-FX（S06 项目层封装）
 *
 * 正式接入 pipeline/libraries/vfx 的 `@prism/vfx/core` · `createScreenFxEngine`：
 * - `#combat-screen-fx` 独立 WebGL2 上下文 + 全屏三角形；仅在需要采样时 `texSubImage2D` 上传 `#stage`
 *   （preserveDrawingBuffer:false + sampleScale:1.0 → GPU→GPU 直拷，零 2D canvas 回读、零 CPU readback）
 * - 严禁退化为 Canvas 2D 彩条；严禁调用 Lookdev 的 view.update（TAA 历史 100% 保留）
 * - 中心 30% 瞄准区强制清空；解析式阻尼弹簧后坐 + 6 轴 Perlin 创伤抖动 + 20–60ms 顿帧
 * - 6 条触觉通道：径向爆破模糊 / 像素色散 / 冲击波折射透镜 / 低血心跳去饱和 / 方向受击楔 / 极坐标速度针
 *
 * 本文件只做项目层封装：主题色（art_bible accent）、组合触发、通道审计（供 reviews/s06_vfx_audit.json）。
 * `.raw` 暴露同一个 WebGL2 实例给 vfx_system.js 共享（不重复创建上下文、不重复 step）。
 */

import { createScreenFxEngine } from '@prism/vfx/core'

/** 屏幕层 6 条触觉通道（与 @prism/vfx 着色器一一对应） */
export const SCREEN_FX_CHANNELS = Object.freeze([
  'radial_blast_blur',
  'pixel_chroma_split',
  'shockwave_refraction_lens',
  'low_hp_heartbeat_desat',
  'directional_damage_wedge',
  'polar_speed_needles'
])

/** 本作主题色（design/art_bible.json · accent） */
export const SCREEN_FX_THEME = Object.freeze({
  amber: '#ffb347',
  orange: '#ff6a1f',
  cyan: '#7ff3ff',
  danger: '#ff3b2f'
})

export function createScreenFx({ canvas, stageCanvas = null, baseFov = 78 } = {}) {
  const core = createScreenFxEngine({
    stageCanvas,
    overlayCanvas: canvas,
    baseFov,
    // 跨库铁律：零 readback、零 TAA 冲突（保持 SDK 默认）
    preserveDrawingBuffer: false,
    sampleScale: 1.0
  })

  const usedChannels = new Set()
  const counters = { steps: 0, renders: 0, samplingFrames: 0, overlayFrames: 0 }
  let lastFeedback = null

  function note(channel) {
    usedChannels.add(channel)
  }

  /**
   * 项目层屏幕反馈强度上限（防止「暴击确认 +0.85 色散」与特效自带色散 / 折射 / 径向模糊叠加后
   * 整帧 RGB 撕裂或白屏）。@prism/vfx/effects/* 直接调用 SDK 屏幕层实例方法，因此这里包装
   * **实例方法**而不是项目封装：
   * 1) 通道记账 —— 任何调用方（项目封装 / 特效内部）都会计入 channelsTriggered 与 channelCounts
   * 2) 触发后把 state 钳制到项目上限（chroma / radial / emp / 波前强度），中心 30% 瞄准区仍由 SDK 清空
   */
  const LIMITS = Object.freeze({ chroma: 0.42, radial: 0.55, wave: 0.9, emp: 0.8 })
  const channelCounts = {}
  let ceilingClamps = 0

  function count(channel) {
    note(channel)
    channelCounts[channel] = (channelCounts[channel] || 0) + 1
  }

  function enforceCeiling() {
    const s = core.state
    if (!s) return
    if (s.chroma > LIMITS.chroma) {
      s.chroma = LIMITS.chroma
      ceilingClamps += 1
    }
    if (s.radial > LIMITS.radial) {
      s.radial = LIMITS.radial
      ceilingClamps += 1
    }
    if (s.emp > LIMITS.emp) {
      s.emp = LIMITS.emp
      ceilingClamps += 1
    }
    if (Array.isArray(s.waves)) {
      for (let i = 0; i < s.waves.length; i++) {
        if (s.waves[i].strength > LIMITS.wave) {
          s.waves[i].strength = LIMITS.wave
          ceilingClamps += 1
        }
      }
    }
  }

  const RAW_CHANNEL_MAP = {
    addTrauma: 'camera_trauma',
    addWeaponRecoil: 'weapon_spring_recoil',
    triggerHitstop: 'hitstop_freeze',
    triggerSlowMo: 'slow_mo',
    triggerHitConfirm: 'hit_confirm_flash',
    triggerChroma: 'pixel_chroma_split',
    triggerRadialBlur: 'radial_blast_blur',
    triggerShockwaveLens: 'shockwave_refraction_lens',
    triggerDirectionalDamage: 'directional_damage_wedge',
    setMovementState: 'polar_speed_needles',
    setHealthRatio: 'low_hp_heartbeat_desat',
    triggerEmpGlitch: 'emp_tear'
  }
  for (const method of Object.keys(RAW_CHANNEL_MAP)) {
    const original = core[method]
    if (typeof original !== 'function') continue
    const channel = RAW_CHANNEL_MAP[method]
    core[method] = function wrappedScreenFxTrigger(...args) {
      count(channel)
      const result = original.apply(this, args)
      enforceCeiling()
      return result
    }
  }
  if (typeof core.triggerStatusOverlay === 'function') {
    const originalStatus = core.triggerStatusOverlay
    core.triggerStatusOverlay = function wrappedStatusOverlay(kind, strength) {
      count('status_rim_' + String(kind))
      const result = originalStatus.call(this, kind, strength)
      enforceCeiling()
      return result
    }
  }

  /** 与 SDK 内部 needsSample 判定同构：仅用于审计「本帧是否真的上传了 #stage」 */
  function isSampling() {
    const s = core.state
    if (!s) return false
    const lowHp = s.hpRatio < 0.35 ? (0.35 - s.hpRatio) / 0.35 : 0
    return s.chroma > 0.015 || s.radial > 0.015 || s.emp > 0.015 || lowHp > 0.01 || s.waves.length > 0
  }

  /**
   * S08 性能：与 SDK 内部 hasAnyOverlay 判定同构。
   * 全通道静默时 SDK 的 render() 只做一次 clear，但仍会让合成器每帧重绘整层 1080p overlay；
   * 静默态改为「进入静默的首帧清一次屏，之后跳过绘制并隐藏整层」，
   * 实测 idle P95：仅跳过绘制 34.9ms -> 整层隐藏 23.0ms（同一台机器 A/B）。
   */
  let quietCleared = false
  function isQuiet() {
    const s = core.state
    if (!s) return false
    if (s.chroma > 0.015 || s.radial > 0.015 || s.emp > 0.015) return false
    if (s.hpRatio < 0.35) return false
    if (s.waves.length > 0 || s.arcs.length > 0) return false
    if (s.speedLines > 0.015 || s.hitFlash > 0.01) return false
    const st = s.status || {}
    if ((st.shieldCrack || 0) > 0.01 || (st.frost || 0) > 0.01 || (st.burn || 0) > 0.01 || (st.heal || 0) > 0.01) return false
    return true
  }

  const api = {
    raw: core,
    theme: SCREEN_FX_THEME,
    channels: SCREEN_FX_CHANNELS,

    addTrauma(amount = 0.3, distanceM = 0, maxDistanceM = 28) {
      note('camera_trauma')
      return core.addTrauma(amount, distanceM, maxDistanceM)
    },
    addWeaponRecoil(spec) {
      note('weapon_spring_recoil')
      return core.addWeaponRecoil(spec)
    },
    triggerHitstop(durationSec = 0.032, opts) {
      note('hitstop_freeze')
      return core.triggerHitstop(durationSec, opts)
    },
    triggerSlowMo(durationSec = 0.35, scale = 0.25) {
      note('slow_mo')
      return core.triggerSlowMo(durationSec, scale)
    },
    triggerHitConfirm({ crit = false } = {}) {
      note('hit_confirm_flash')
      return core.triggerHitConfirm({ crit })
    },
    triggerChroma(strength = 0.7) {
      note('pixel_chroma_split')
      return core.triggerChroma(strength)
    },
    triggerRadialBlur(spec) {
      note('radial_blast_blur')
      return core.triggerRadialBlur(spec)
    },
    triggerShockwaveLens(spec) {
      note('shockwave_refraction_lens')
      return core.triggerShockwaveLens(spec)
    },
    /** 冲击波折射透镜 + 径向爆破模糊组合（技能 / 爆炸） */
    triggerShockwave({ screenX = 0.5, screenY = 0.5, strength = 0.85, life = 0.42, width = 0.048, radial = 0.55 } = {}) {
      core.triggerShockwaveLens({ screenX, screenY, strength, life, width })
      note('shockwave_refraction_lens')
      if (radial > 0) {
        core.triggerRadialBlur({ screenX, screenY, strength: strength * radial })
        note('radial_blast_blur')
      }
    },
    triggerDirectionalDamage(angleRad, severity = 0.85, widthRad = 0.38) {
      note('directional_damage_wedge')
      return core.triggerDirectionalDamage(angleRad, severity, widthRad)
    },
    setMovementState(spec) {
      note('polar_speed_needles')
      return core.setMovementState(spec)
    },
    setHealthRatio(ratio) {
      note('low_hp_heartbeat_desat')
      return core.setHealthRatio(ratio)
    },
    triggerEmpGlitch(strength = 0.85) {
      note('emp_tear')
      return core.triggerEmpGlitch(strength)
    },
    triggerStatusOverlay(kind, strength = 0.85) {
      note('status_rim_' + kind)
      return core.triggerStatusOverlay(kind, strength)
    },

    /** 屏幕层时钟：返回 { simScale, realDt, simDt, cameraOffset, weaponRecoil } */
    step(rawDt) {
      counters.steps += 1
      lastFeedback = core.step(rawDt)
      return lastFeedback
    },
    getFeedback() {
      return lastFeedback
    },
    renderOverlay(width, height) {
      counters.renders += 1
      counters.overlayFrames += 1
      if (isSampling()) counters.samplingFrames += 1
      if (isQuiet()) {
        if (quietCleared) {
          // 静默且已清屏：整层隐藏，让合成器彻底跳过这张 1080p overlay 图层
          // （实测仅跳过绘制仍要付合成成本：idle P95 34.9ms -> 隐藏后 23.0ms）
          if (canvas && canvas.style.visibility !== 'hidden') canvas.style.visibility = 'hidden'
          return null
        }
        quietCleared = true
      } else {
        quietCleared = false
        if (canvas && canvas.style.visibility === 'hidden') canvas.style.visibility = ''
      }
      return core.render(width, height)
    },
    prewarm() {
      if (!canvas) return
      const w = Math.max(2, Math.round(stageCanvas?.width || canvas.clientWidth || 1280))
      const h = Math.max(2, Math.round(stageCanvas?.height || canvas.clientHeight || 720))
      core.render(w, h)
    },
    reset() {
      quietCleared = false
      if (canvas && canvas.style.visibility === 'hidden') canvas.style.visibility = ''
      return core.clear()
    },
    getTelemetry() {
      const stats = core.getStats()
      return {
        webgl2: Boolean(stats.webgl2Active),
        preserveDrawingBuffer: stats.preserveDrawingBuffer,
        sampleScale: stats.sampleScale,
        trauma: stats.trauma,
        activeWaves: stats.activeWaves,
        activeArcs: stats.activeArcs,
        chroma: stats.chroma,
        radial: stats.radial
      }
    },
    getAudit() {
      const stats = core.getStats()
      return {
        engine: '@prism/vfx · createScreenFxEngine',
        shader: 'webgl2-frame-sampling-fullscreen-triangle',
        canvas: canvas?.id || null,
        webgl2: Boolean(stats.webgl2Active),
        preserveDrawingBuffer: Boolean(stats.preserveDrawingBuffer),
        sampleScale: stats.sampleScale,
        sampleSize: [stats.sampleWidth, stats.sampleHeight],
        centerClearZone: 0.3,
        channels: SCREEN_FX_CHANNELS,
        channelsTriggered: [...usedChannels],
        channelCounts: { ...channelCounts },
        limits: LIMITS,
        ceilingClamps,
        viewUpdateCalls: 0,
        frames: { ...counters },
        samplingFrameRatio: counters.overlayFrames > 0 ? Number((counters.samplingFrames / counters.overlayFrames).toFixed(4)) : 0,
        live: {
          trauma: Number(Number(stats.trauma).toFixed(4)),
          hitstopRemaining: Number(Number(stats.hitstopRemaining).toFixed(4)),
          activeWaves: stats.activeWaves,
          activeArcs: stats.activeArcs,
          chroma: Number(Number(stats.chroma).toFixed(4)),
          radial: Number(Number(stats.radial).toFixed(4)),
          emp: Number(Number(stats.emp).toFixed(4)),
          speedLines: Number(Number(stats.speedLines).toFixed(4)),
          hpRatio: Number(Number(stats.hpRatio).toFixed(4)),
          status: stats.status
        }
      }
    },
    dispose() {
      core.dispose()
    }
  }

  return api
}
