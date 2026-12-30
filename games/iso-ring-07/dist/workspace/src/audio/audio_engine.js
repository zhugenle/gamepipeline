/**
 * ISO-RING 07 // 隔离环七号 — 4-Layer Spatial WebAudio Engine (S02B)
 *
 * 设计要点（与 pipeline/stages/s07_audio/check-audio.mjs 及 S06 收敛门禁对齐）：
 *  1. 枪械四层叠音：瞬态机械 transient + 低频冲击 punch + 中频主体 body + 空间尾音 tail，
 *     叠加题材甜味层（脉冲激光 / 火舌 / 等离子），3–5 变体轮询 + ±4% 音高微抖，消除机枪疲劳；
 *  2. HRTF 3D 空间化：敌方嘶鸣 / 酸液 / 爆炸 / 哨戒机枪 / 巢核全部走 PannerNode(HRTF)，
 *     听者位姿由 updateListener() 每帧同步（AudioParam 优先，兼容旧式 setPosition）；
 *  3. 动态战斗配乐状态机：menu → explore → alert → combat → boss → victory / defeat，
 *     跨状态交叉淡化、爆炸与母皇咆哮侧链闪避（Ducking）、总线限幅器防爆音；
 *  4. 清单驱动：读取 assets/audio/audio_manifest.json，按 event / layer / id 组织音轨，
 *     支持按事件懒加载与预热（preloadCore / preloadCombat），缺失音轨绝不阻塞或崩溃；
 *  5. 叙事与引导声学：舱务 AI 通讯咔哒 / 继电器、追踪脉冲声呐、引导完成提示、目标更新、
 *     低血量心跳、寄生巢核与酸液池空间循环。
 *  6. 叙事节拍 / 引导节拍 / 情景提示配方表（STORY_BEATS / ONBOARDING_BEATS / CONTEXT_PROMPTS）：
 *     与 design/world_story.json 的 in_game_delivery.narrative_beats[*].trigger、
 *     design/controls_onboarding.json 的 onboarding_flow.guided_beats[*].id 一一对应，
 *     并可被 audio_manifest.json 的 storyCues / onboardingCues / contextPromptCues 覆盖。
 *
 * 依赖：仅标准 WebAudio + fetch，无第三方库。资源根路径与 asset_loader.resolveProjectUrl 语义一致
 * （window.__FPS_ASSET_BASE__ || '..'），本文件自带实现以便与 S04 脚手架解耦并行。
 */

export const BGM_STATES = Object.freeze(['menu', 'explore', 'alert', 'combat', 'boss', 'victory', 'defeat'])

/** 各状态配乐优先级（本作题材 CC0 曲目优先，沉淀库曲目兜底） */
export const BGM_TRACKS = Object.freeze({
  menu: ['bgm_menu_captains_log', 'bgm_explore'],
  explore: ['bgm_explore_surreal_truth', 'bgm_explore'],
  alert: ['bgm_alert_infestation', 'bgm_alert'],
  combat: ['bgm_combat', 'bgm_combat_cryptid'],
  boss: ['bgm_boss_depths_of_hell', 'bgm_boss_epic', 'bgm_boss'],
  victory: ['bgm_victory'],
  defeat: ['bgm_defeat']
})

/** 三武装四层叠音配置（与 design/game_spec.json 的 wpn_* / gadget_* 一一对应） */
export const WEAPON_PROFILES = Object.freeze({
  wpn_pulse_rifle: {
    layers: [
      { event: 'weapon_primary_fire', layer: 'transient', gain: 0.78 },
      { event: 'weapon_primary_fire', layer: 'punch', gain: 0.95 },
      { event: 'weapon_primary_fire', layer: 'body', gain: 0.9 },
      { event: 'weapon_primary_fire', layer: 'tail', gain: 0.58 }
    ],
    sweeteners: [
      { event: 'pulse_sweetener', gain: 0.4 },
      { event: 'secondary_fire', gain: 0.26 }
    ],
    tailEvery: 2,
    pitchJitter: 0.04,
    gain: 1.0,
    spatial: false
  },
  wpn_thermal_scatter: {
    layers: [
      { event: 'scattergun_transient', layer: null, gain: 0.85 },
      { event: 'scattergun_punch', layer: null, gain: 1.0 },
      { event: 'scattergun_body', layer: null, gain: 0.95 },
      { event: 'scattergun_tail', layer: null, gain: 0.7 }
    ],
    sweeteners: [
      { event: 'fire_burst', gain: 0.24 },
      { event: 'enemy_torch_ignite', gain: 0.34 }
    ],
    tailEvery: 1,
    pitchJitter: 0.05,
    gain: 1.05,
    spatial: false
  },
  gadget_sentry_turret: {
    layers: [
      { event: 'carbine_transient', layer: null, gain: 0.7 },
      { event: 'carbine_punch', layer: null, gain: 0.8 },
      { event: 'carbine_body', layer: null, gain: 0.75 },
      { event: 'carbine_tail', layer: null, gain: 0.42 }
    ],
    sweeteners: [],
    tailEvery: 3,
    pitchJitter: 0.05,
    gain: 0.8,
    spatial: true
  }
})

export const RELOAD_EVENTS = Object.freeze({
  wpn_pulse_rifle: 'weapon_primary_reload',
  wpn_thermal_scatter: 'scattergun_reload',
  gadget_sentry_turret: 'weapon_secondary_reload'
})

/** 敌人声学映射（kind 与 design/game_spec.json 的 enemies[*].id 对应） */
export const ENEMY_VOICES = Object.freeze({
  larva: { idle: 'larva_chitter', telegraph: 'larva_telegraph', attack: 'larva_pounce', pain: 'larva_pain', death: 'larva_death', attach: 'parasite_attach' },
  stalker: { idle: 'stalker_screech', telegraph: 'stalker_screech', attack: 'stalker_spit', pain: 'stalker_pain', death: 'stalker_death' },
  breaker: { idle: 'breaker_growl', telegraph: 'breaker_charge', attack: 'breaker_charge', pain: 'breaker_pain', death: 'breaker_death', step: 'breaker_step' },
  matriarch: { idle: 'matriarch_growl', telegraph: 'matriarch_screech', attack: 'matriarch_roar', pain: 'matriarch_growl', death: 'matriarch_death', entrance: 'matriarch_entrance' }
})

/** design/game_spec.json 的 enemies[*].id / boss_id → 引擎短名归一（防止 Boss 落到幼体声线） */
export const ENEMY_ALIASES = Object.freeze({
  enemy_parasite_larva: 'larva',
  parasite_larva: 'larva',
  larva: 'larva',
  enemy_acid_stalker: 'stalker',
  acid_stalker: 'stalker',
  stalker: 'stalker',
  enemy_shell_breaker: 'breaker',
  shell_breaker: 'breaker',
  breaker: 'breaker',
  boss_matriarch: 'matriarch',
  the_matriarch: 'matriarch',
  matriarch: 'matriarch'
})

export function resolveEnemyKind(kind) {
  const key = String(kind || '').trim().toLowerCase()
  if (ENEMY_ALIASES[key]) return ENEMY_ALIASES[key]
  return ENEMY_VOICES[key] ? key : 'larva'
}

const CORE_EVENTS = Object.freeze([
  'weapon_primary_fire', 'pulse_sweetener', 'secondary_fire',
  'scattergun_transient', 'scattergun_punch', 'scattergun_body', 'scattergun_tail',
  'carbine_transient', 'carbine_punch', 'carbine_body', 'carbine_tail',
  'weapon_primary_reload', 'scattergun_reload', 'weapon_secondary_reload',
  'weapon_switch', 'weapon_empty', 'ads_focus', 'shell_casing',
  'hitmarker', 'headshot_crit', 'kill_confirm', 'armor_break', 'impact_metal', 'flesh_impact',
  'footstep_metal', 'footstep_wet', 'jump', 'land', 'slide', 'dash',
  'ui_click', 'ui_hover', 'ui_confirm', 'ui_back', 'ui_alert', 'objective', 'ui_skill_ready',
  'pause_open', 'pause_close', 'radio_squelch', 'relay_horn_short', 'sonar_ping',
  'heartbeat', 'player_damage',
  'ambient_alien_bed', 'amb_steam', 'ambience_reactor_hum', 'amb_drip_a'
])

const COMBAT_EVENTS = Object.freeze([
  'larva_chitter', 'larva_telegraph', 'larva_pounce', 'larva_pain', 'larva_death', 'parasite_attach',
  'stalker_screech', 'stalker_spit', 'stalker_pain', 'stalker_death',
  'breaker_growl', 'breaker_charge', 'breaker_pain', 'breaker_death', 'breaker_step',
  'matriarch_roar', 'matriarch_screech', 'matriarch_growl', 'matriarch_death', 'matriarch_entrance',
  'acid_splash', 'biomass_burst', 'acid_pool_loop', 'nest_core_loop',
  'explosion', 'boss_phase', 'boss_slam', 'boss_sweep', 'boss_overload', 'boss_roar', 'collapse',
  'enemy_fire', 'enemy_mortar', 'steam_burst', 'metal_groan', 'mech_step_heavy',
  'drone_rotor_loop', 'fire_burst', 'enemy_torch_ignite', 'arc_loop', 'ambient_space_gust'
])

const AMBIENT_ONE_SHOTS = Object.freeze(['metal_groan', 'ambient_space_gust', 'steam_burst'])

const DEFAULT_AMBIENCE = Object.freeze([
  { event: 'ambient_alien_bed', gain: 0.5 },
  { event: 'amb_steam', gain: 0.34 },
  { event: 'ambience_reactor_hum', gain: 0.42 },
  { event: 'amb_drip_a', gain: 0.26 }
])

const UI_EVENTS = Object.freeze({
  click: 'ui_click',
  hover: 'ui_hover',
  confirm: 'ui_confirm',
  back: 'ui_back',
  alert: 'ui_alert',
  objective: 'objective',
  skill_ready: 'ui_skill_ready',
  pause_open: 'pause_open',
  pause_close: 'pause_close',
  empty: 'weapon_empty',
  switch: 'weapon_switch'
})

/**
 * 叙事节拍声学配方（键 = world_story.json · in_game_delivery.narrative_beats[*].trigger）
 * 通讯咔哒 / 继电器 = 舱务 AI「环务」；频段劫持 = 母皇生物电杂音；每条节拍可附带配乐状态迁移。
 */
export const STORY_BEATS = Object.freeze({
  loading_dossier: {
    label: '舱务广播 · 泄漏等级 4',
    music: 'menu',
    cues: [
      { event: 'radio_squelch', bus: 'ui', gain: 0.55, delay: 0 },
      { event: 'relay_horn_short', bus: 'ui', gain: 0.42, delay: 0.22 }
    ]
  },
  main_menu_brief: {
    label: '任务简报 · 三处气闸封死',
    music: 'menu',
    cues: [
      { event: 'relay_horn_short', bus: 'ui', gain: 0.4, delay: 0 },
      { event: 'radio_squelch', bus: 'ui', gain: 0.5, delay: 0.3 }
    ]
  },
  opening_wake: {
    label: '唤醒完成 · 追踪雷达接入面罩',
    music: 'explore',
    cues: [
      { event: 'radio_squelch', bus: 'ui', gain: 0.55, delay: 0 },
      { event: 'relay_horn_short', bus: 'ui', gain: 0.4, delay: 0.2 },
      { event: 'sonar_ping', bus: 'ui', gain: 0.6, delay: 0.9 },
      { event: 'ui_skill_ready', bus: 'ui', gain: 0.35, delay: 1.05 }
    ]
  },
  wave_1_start: {
    label: '第一波 · 通风管异动',
    music: 'alert',
    cues: [
      { event: 'radio_squelch', bus: 'ui', gain: 0.5, delay: 0 },
      { event: 'ui_alert', bus: 'ui', gain: 0.6, delay: 0.25 }
    ]
  },
  nest_core_destroyed: {
    label: '巢核清除 · 气闸解锁 · 改装协议授权',
    music: null,
    cues: [
      { event: 'objective', bus: 'ui', gain: 0.65, delay: 0 },
      { event: 'relay_horn_long', bus: 'ui', gain: 0.42, delay: 0.35 },
      { event: 'ui_skill_ready', bus: 'ui', gain: 0.4, delay: 1.1 }
    ]
  },
  boss_entrance: {
    label: '母皇破塔 · 通讯频段被生物电劫持',
    music: 'boss',
    special: 'boss_entrance',
    cues: [
      { event: 'alarm_buzzer', bus: 'ui', gain: 0.55, delay: 0 },
      { event: 'arc_loop', bus: 'ui', gain: 0.35, delay: 0.15 },
      { event: 'radio_squelch', bus: 'ui', gain: 0.55, delay: 0.3 }
    ]
  },
  boss_weakpoint_destroyed: {
    label: '酸囊击毁 · 胸甲崩开',
    music: null,
    cues: [
      { event: 'armor_break', bus: 'sfx', gain: 0.9, delay: 0 },
      { event: 'ui_alert', bus: 'ui', gain: 0.55, delay: 0.15 },
      { event: 'relay_horn_short', bus: 'ui', gain: 0.4, delay: 0.6 }
    ]
  },
  victory_finale: {
    label: '母皇消亡 · 逃生舱解锁 · 值更记录归档',
    music: 'victory',
    cues: [
      { event: 'relay_horn_long', bus: 'ui', gain: 0.45, delay: 0 },
      { event: 'objective', bus: 'ui', gain: 0.6, delay: 0.5 },
      { event: 'ui_confirm', bus: 'ui', gain: 0.5, delay: 1.2 }
    ]
  }
})

/** 引导节拍完成声学（键 = controls_onboarding.json · onboarding_flow.guided_beats[*].id） */
export const ONBOARDING_BEATS = Object.freeze({
  beat_wake_move: {
    cues: [
      { event: 'ui_confirm', bus: 'ui', gain: 0.5, delay: 0 },
      { event: 'sonar_ping', bus: 'ui', gain: 0.55, delay: 0.25 },
      { event: 'ui_skill_ready', bus: 'ui', gain: 0.35, delay: 0.45 }
    ]
  },
  beat_tracker_ping: {
    cues: [
      { event: 'sonar_ping', bus: 'ui', gain: 0.65, delay: 0 },
      { event: 'ui_skill_ready', bus: 'ui', gain: 0.4, delay: 0.12 },
      { event: 'larva_chitter', bus: 'sfx', gain: 0.5, delay: 0.6, spatial: true }
    ]
  },
  beat_pulse_first_blood: {
    cues: [
      { event: 'hitmarker', bus: 'ui', gain: 0.7, delay: 0 },
      { event: 'kill_confirm', bus: 'ui', gain: 0.7, delay: 0.08 }
    ]
  },
  beat_thermal_switch: {
    cues: [
      { event: 'fire_burst', bus: 'sfx', gain: 0.7, delay: 0 },
      { event: 'enemy_torch_ignite', bus: 'sfx', gain: 0.6, delay: 0.15 },
      { event: 'ui_confirm', bus: 'ui', gain: 0.45, delay: 0.5 }
    ]
  },
  beat_sentry_deploy: {
    cues: [
      { event: 'weapon_switch', bus: 'sfx', gain: 0.6, delay: 0 },
      { event: 'mech_step_heavy', bus: 'sfx', gain: 0.65, delay: 0.18 },
      { event: 'ui_confirm', bus: 'ui', gain: 0.5, delay: 0.35 },
      { event: 'sonar_ping', bus: 'ui', gain: 0.5, delay: 0.7 }
    ]
  }
})

/** 情景提示声学（键 = controls_onboarding.json · objective_and_spatial_guidance.contextual_prompts[*].id） */
export const CONTEXT_PROMPTS = Object.freeze({
  low_ammo: { cues: [{ event: 'weapon_empty', bus: 'ui', gain: 0.5, delay: 0 }] },
  sentry_under_attack: { cues: [{ event: 'ui_alert', bus: 'ui', gain: 0.55, delay: 0 }] },
  nest_core_shielded: {
    cues: [
      { event: 'ui_alert', bus: 'ui', gain: 0.5, delay: 0 },
      { event: 'weapon_switch', bus: 'sfx', gain: 0.4, delay: 0.15 }
    ]
  },
  mod_draft: {
    cues: [
      { event: 'ui_skill_ready', bus: 'ui', gain: 0.5, delay: 0 },
      { event: 'objective', bus: 'ui', gain: 0.45, delay: 0.2 }
    ]
  },
  boss_weakpoint: {
    cues: [
      { event: 'ui_alert', bus: 'ui', gain: 0.55, delay: 0 },
      { event: 'sonar_ping', bus: 'ui', gain: 0.5, delay: 0.2 }
    ]
  },
  escape_pod: {
    cues: [
      { event: 'objective', bus: 'ui', gain: 0.6, delay: 0 },
      { event: 'relay_horn_long', bus: 'ui', gain: 0.4, delay: 0.3 }
    ]
  }
})

export function resolveProjectUrl(relPath) {
  const clean = String(relPath || '').replace(/^\.?\//, '').replace(/^(\.\.\/)+/, '')
  const hasBase = typeof window !== 'undefined' && window.__FPS_ASSET_BASE__ !== undefined && window.__FPS_ASSET_BASE__ !== null
  const base = hasBase ? String(window.__FPS_ASSET_BASE__) : '..'
  return base.replace(/\/+$/, '') + '/' + clean
}

function dbToGain(db) {
  const v = Number(db)
  if (!Number.isFinite(v)) return 1
  return Math.pow(10, v / 20)
}

export function createAudioEngine(options = {}) {
  const cfg = {
    manifestPath: options.manifestPath || 'assets/audio/audio_manifest.json',
    maxVoicesPerEvent: options.maxVoicesPerEvent || 6,
    concurrency: options.concurrency || 6,
    bgmTracks: options.bgmTracks || BGM_TRACKS
  }

  let ctx = null
  let masterGain = null
  let limiter = null
  let sfxBus = null
  let uiBus = null
  let bgmBus = null
  let ambientBus = null

  const tracks = new Map() // id -> meta
  const byEvent = new Map() // event -> [meta]
  const buffers = new Map() // id -> AudioBuffer
  const pending = new Map() // id -> Promise<AudioBuffer|null>
  const banks = new Map() // event -> { all, byLayer, cursor, layerCursor, active, lastAt }
  const loadErrors = []

  let storyCues = STORY_BEATS
  let onboardingCues = ONBOARDING_BEATS
  let contextPromptCues = CONTEXT_PROMPTS

  const volumes = { master: 0.85, sfx: 1.0, ui: 0.8, bgm: 0.42, ambient: 0.3 }
  const fireCounters = new Map()
  const loops = new Set()

  let activeBgmState = null
  let activeBgmTrackId = null
  let activeBgmNode = null
  let bgmToken = 0
  let ambientHandles = []
  let ambientTimer = null
  let heartbeatNode = null
  let listenerPos = { x: 0, y: 0, z: 0 }
  let spatialVoices = 0
  let manifestLoaded = false

  function ensureContext() {
    if (ctx) {
      if (ctx.state === 'suspended' && !paused) ctx.resume().catch(() => {})
      return ctx
    }
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!AudioCtx) return null
    ctx = new AudioCtx()

    limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -3
    limiter.knee.value = 6
    limiter.ratio.value = 10
    limiter.attack.value = 0.003
    limiter.release.value = 0.14

    masterGain = ctx.createGain()
    masterGain.gain.value = volumes.master

    sfxBus = ctx.createGain()
    sfxBus.gain.value = volumes.sfx
    uiBus = ctx.createGain()
    uiBus.gain.value = volumes.ui
    bgmBus = ctx.createGain()
    bgmBus.gain.value = volumes.bgm
    ambientBus = ctx.createGain()
    ambientBus.gain.value = volumes.ambient

    sfxBus.connect(limiter)
    uiBus.connect(limiter)
    bgmBus.connect(limiter)
    ambientBus.connect(limiter)
    limiter.connect(masterGain)
    masterGain.connect(ctx.destination)
    return ctx
  }

  let paused = false

  function resume() {
    const audioCtx = ensureContext()
    if (!audioCtx) return false
    paused = false
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {})
    return true
  }

  function setPaused(flag) {
    paused = Boolean(flag)
    if (!ctx) return
    if (paused && ctx.state === 'running') ctx.suspend().catch(() => {})
    else if (!paused && ctx.state === 'suspended') ctx.resume().catch(() => {})
  }

  // ---------------------------------------------------------------- manifest

  async function loadManifest({ onProgress } = {}) {
    const url = resolveProjectUrl(cfg.manifestPath)
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) throw new Error('audio_manifest 读取失败：' + res.status)
    const manifest = await res.json()
    tracks.clear()
    byEvent.clear()
    for (const t of manifest.tracks || []) {
      if (!t || !t.id || !t.path) continue
      const meta = {
        id: t.id,
        event: t.event || t.role || t.id,
        layer: t.layer || null,
        path: t.path,
        gain: dbToGain(t.gainDb ?? 0),
        loopable: Boolean(t.loopable),
        role: t.role || null
      }
      tracks.set(meta.id, meta)
      if (!byEvent.has(meta.event)) byEvent.set(meta.event, [])
      byEvent.get(meta.event).push(meta)
    }
    if (manifest.storyCues && typeof manifest.storyCues === 'object') storyCues = { ...STORY_BEATS, ...manifest.storyCues }
    if (manifest.onboardingCues && typeof manifest.onboardingCues === 'object') onboardingCues = { ...ONBOARDING_BEATS, ...manifest.onboardingCues }
    if (manifest.contextPromptCues && typeof manifest.contextPromptCues === 'object') contextPromptCues = { ...CONTEXT_PROMPTS, ...manifest.contextPromptCues }
    manifestLoaded = true
    if (typeof onProgress === 'function') onProgress({ phase: 'manifest', tracks: tracks.size })
    return tracks.size
  }

  function loadTrack(id) {
    if (buffers.has(id)) return Promise.resolve(buffers.get(id))
    if (pending.has(id)) return pending.get(id)
    const meta = tracks.get(id)
    if (!meta) return Promise.resolve(null)
    const audioCtx = ensureContext()
    if (!audioCtx) return Promise.resolve(null)
    const job = fetch(resolveProjectUrl(meta.path))
      .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('HTTP ' + r.status))))
      .then(buf => audioCtx.decodeAudioData(buf))
      .then(decoded => {
        buffers.set(id, decoded)
        registerInBank(meta, decoded)
        return decoded
      })
      .catch(err => {
        loadErrors.push(id + ' · ' + (err && err.message ? err.message : String(err)))
        return null
      })
      .finally(() => pending.delete(id))
    pending.set(id, job)
    return job
  }

  function registerInBank(meta, buffer) {
    let bank = banks.get(meta.event)
    if (!bank) {
      bank = { all: [], byLayer: new Map(), cursor: 0, layerCursor: new Map(), active: 0, lastAt: -1 }
      banks.set(meta.event, bank)
    }
    if (bank.all.some(e => e.id === meta.id)) return
    const entry = { id: meta.id, buffer, gain: meta.gain, loopable: meta.loopable, layer: meta.layer }
    bank.all.push(entry)
    if (meta.layer) {
      if (!bank.byLayer.has(meta.layer)) bank.byLayer.set(meta.layer, [])
      bank.byLayer.get(meta.layer).push(entry)
    }
  }

  async function loadEvent(event) {
    const list = byEvent.get(event)
    if (!list || !list.length) return 0
    let n = 0
    for (const meta of list) {
      const buf = await loadTrack(meta.id)
      if (buf) n++
    }
    return n
  }

  async function preloadEvents(events, { onProgress } = {}) {
    const ids = []
    for (const ev of events) {
      const list = byEvent.get(ev)
      if (list) for (const m of list) ids.push(m.id)
    }
    let done = 0
    let cursor = 0
    const worker = async () => {
      while (cursor < ids.length) {
        const id = ids[cursor++]
        await loadTrack(id)
        done++
        if (typeof onProgress === 'function') onProgress({ phase: 'audio', done, total: ids.length })
      }
    }
    const pool = []
    for (let i = 0; i < cfg.concurrency; i++) pool.push(worker())
    await Promise.all(pool)
    return done
  }

  async function preloadCore(opts) {
    return preloadEvents(CORE_EVENTS, opts)
  }

  async function preloadCombat(opts) {
    return preloadEvents(COMBAT_EVENTS, opts)
  }

  function ensureEvent(event) {
    const bank = banks.get(event)
    if (bank && bank.all.length) return Promise.resolve(bank)
    return loadEvent(event).then(() => banks.get(event) || null)
  }

  // ---------------------------------------------------------------- playback

  function pickEntry(event, layer) {
    const bank = banks.get(event)
    if (!bank || !bank.all.length) return null
    if (layer) {
      const list = bank.byLayer.get(layer)
      if (list && list.length) {
        const i = bank.layerCursor.get(layer) || 0
        bank.layerCursor.set(layer, (i + 1) % list.length)
        return list[i % list.length]
      }
      return null
    }
    const i = bank.cursor
    bank.cursor = (i + 1) % bank.all.length
    return bank.all[i % bank.all.length]
  }

  function startVoice(entry, { gain = 1, position = null, pitchJitter = 0.04, loop = false, bus = sfxBus, delay = 0, playbackRate = 1 } = {}) {
    const audioCtx = ensureContext()
    if (!audioCtx || !entry || !entry.buffer) return null
    const src = audioCtx.createBufferSource()
    src.buffer = entry.buffer
    src.loop = Boolean(loop)
    const jitter = pitchJitter > 0 ? 1 + (Math.random() * 2 - 1) * pitchJitter : 1
    src.playbackRate.value = Math.max(0.4, Math.min(2.5, playbackRate * jitter))

    const gainNode = audioCtx.createGain()
    gainNode.gain.value = Math.max(0, gain * entry.gain)

    src.connect(gainNode)
    let panner = null
    if (position) {
      panner = audioCtx.createPanner()
      panner.panningModel = 'HRTF'
      panner.distanceModel = 'inverse'
      panner.refDistance = 4
      panner.maxDistance = 90
      panner.rolloffFactor = 1.2
      if (panner.positionX) {
        panner.positionX.value = position.x
        panner.positionY.value = position.y
        panner.positionZ.value = position.z
      } else {
        panner.setPosition(position.x, position.y, position.z)
      }
      gainNode.connect(panner)
      panner.connect(bus)
      spatialVoices++
    } else {
      gainNode.connect(bus)
    }

    const voice = { src, gain: gainNode, panner, event: entry.id, loop: Boolean(loop) }
    src.onended = () => {
      if (panner) spatialVoices = Math.max(0, spatialVoices - 1)
      loops.delete(voice)
      try { gainNode.disconnect() } catch {}
    }
    if (loop) loops.add(voice)
    src.start(audioCtx.currentTime + Math.max(0, delay))
    return voice
  }

  function play(event, opts = {}) {
    const { minInterval = 0, force = false, layer = null } = opts
    const bank = banks.get(event)
    if (!bank || !bank.all.length) {
      ensureEvent(event).then(loaded => {
        if (loaded) play(event, opts)
      })
      return null
    }
    const now = ctx ? ctx.currentTime : 0
    if (minInterval > 0 && bank.lastAt >= 0 && now - bank.lastAt < minInterval) return null
    if (!force && !opts.loop && bank.active >= cfg.maxVoicesPerEvent) return null
    const entry = pickEntry(event, layer)
    if (!entry) return null
    const voice = startVoice(entry, opts)
    if (!voice) return null
    bank.lastAt = now
    if (!opts.loop) {
      bank.active++
      voice.src.onended = () => { bank.active = Math.max(0, bank.active - 1) }
    }
    return voice
  }

  function playLoop(event, opts = {}) {
    return play(event, { ...opts, loop: true, force: true })
  }

  function stopVoice(voice, fadeSec = 0.25) {
    if (!voice || !ctx) return
    try {
      const now = ctx.currentTime
      voice.gain.gain.cancelScheduledValues(now)
      voice.gain.gain.setValueAtTime(voice.gain.gain.value, now)
      voice.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec)
      voice.src.stop(now + fadeSec + 0.05)
    } catch {}
  }

  // ---------------------------------------------------------------- weapons

  function playWeaponFire(weaponId = 'wpn_pulse_rifle', { position = null, gain = 1 } = {}) {
    const profile = WEAPON_PROFILES[weaponId] || WEAPON_PROFILES.wpn_pulse_rifle
    const shot = (fireCounters.get(weaponId) || 0) + 1
    fireCounters.set(weaponId, shot)
    const usePosition = profile.spatial ? position : null
    let played = 0
    for (let i = 0; i < profile.layers.length; i++) {
      const l = profile.layers[i]
      if (l.layer === 'tail' && profile.tailEvery > 1 && shot % profile.tailEvery !== 0) continue
      const v = play(l.event, {
        layer: l.layer,
        gain: l.gain * profile.gain * gain,
        pitchJitter: profile.pitchJitter,
        position: usePosition,
        force: i < 2
      })
      if (v) played++
    }
    for (const s of profile.sweeteners) {
      const v = play(s.event, { gain: s.gain * profile.gain * gain, pitchJitter: profile.pitchJitter + 0.02, position: usePosition })
      if (v) played++
    }
    if (!played) {
      // 兜底：任意可用枪声事件，保证开火永不发闷
      const fallbacks = ['weapon_secondary_fire', 'enemy_fire', 'hitmarker']
      for (const ev of fallbacks) {
        if (play(ev, { gain: 0.7 * gain, position: usePosition })) break
      }
    }
    return played
  }

  function playWeaponReload(weaponId = 'wpn_pulse_rifle', { gain = 0.9 } = {}) {
    const ev = RELOAD_EVENTS[weaponId] || 'weapon_primary_reload'
    play(ev, { gain, pitchJitter: 0.02 })
    if (weaponId === 'wpn_pulse_rifle') play('shell_casing', { gain: 0.45 * gain, delay: 0.9, pitchJitter: 0.08 })
    if (weaponId === 'wpn_thermal_scatter') play('shotgun_pump', { gain: 0.5 * gain, pitchJitter: 0.03 })
  }

  function playWeaponSwitch(gain = 0.7) {
    play('weapon_switch', { gain, pitchJitter: 0.03 })
  }

  function playWeaponEmpty() {
    play('weapon_empty', { gain: 0.7, minInterval: 0.12 })
  }

  function playAds(entering = true) {
    play('ads_focus', { gain: entering ? 0.5 : 0.35, pitchJitter: 0.02 })
  }

  // ---------------------------------------------------------------- combat feedback

  function playHit({ crit = false, kill = false, armorBreak = false, gain = 1 } = {}) {
    play('hitmarker', { bus: uiBus, gain: 0.8 * gain, pitchJitter: 0.05, minInterval: 0.03 })
    if (crit) play('headshot_crit', { bus: uiBus, gain: 0.75 * gain, pitchJitter: 0.03, minInterval: 0.05 })
    if (armorBreak) play('armor_break', { gain: 0.9 * gain, pitchJitter: 0.04, minInterval: 0.08 })
    if (kill) play('kill_confirm', { bus: uiBus, gain: 0.7 * gain, pitchJitter: 0.02, minInterval: 0.05 })
  }

  function playImpact({ surface = 'metal', position = null, gain = 0.8 } = {}) {
    const ev = surface === 'flesh' ? 'flesh_impact' : surface === 'crystal' ? 'impact_crystal' : 'impact_metal'
    play(ev, { position, gain, pitchJitter: 0.08, minInterval: 0.02 })
  }

  function duckBgm(depth = 0.4, attack = 0.04, release = 0.9) {
    if (!ctx || !bgmBus) return
    const now = ctx.currentTime
    const base = volumes.bgm
    bgmBus.gain.cancelScheduledValues(now)
    bgmBus.gain.setValueAtTime(bgmBus.gain.value, now)
    bgmBus.gain.linearRampToValueAtTime(Math.max(0.0001, base * depth), now + attack)
    bgmBus.gain.exponentialRampToValueAtTime(Math.max(0.0001, base), now + attack + release)
  }

  function playExplosion(position = null, gain = 1) {
    play('explosion', { position, gain, pitchJitter: 0.06, force: true })
    play('boss_slam', { position, gain: 0.55 * gain, pitchJitter: 0.05, minInterval: 0.1 })
    duckBgm(0.35, 0.04, 0.95)
  }

  function playPlayerDamage({ gain = 0.9 } = {}) {
    play('player_damage', { bus: uiBus, gain, pitchJitter: 0.05, minInterval: 0.12 })
  }

  function setLowHealth(flag) {
    if (flag && !heartbeatNode) {
      heartbeatNode = playLoop('heartbeat', { bus: uiBus, gain: 0.55, pitchJitter: 0 })
    } else if (!flag && heartbeatNode) {
      stopVoice(heartbeatNode, 0.4)
      heartbeatNode = null
    }
  }

  // ---------------------------------------------------------------- enemies & boss

  function playEnemyVoice(kind, phase = 'idle', position = null, { gain = 0.85 } = {}) {
    const map = ENEMY_VOICES[resolveEnemyKind(kind)]
    const ev = map[phase] || map.idle
    return play(ev, { position, gain, pitchJitter: 0.07, minInterval: 0.06 })
  }

  function playEnemyDeath(kind, position = null, { gain = 0.95 } = {}) {
    const resolved = resolveEnemyKind(kind)
    const map = ENEMY_VOICES[resolved]
    play(map.death, { position, gain, pitchJitter: 0.06, force: true })
    if (resolved !== 'matriarch') play('biomass_burst', { position, gain: 0.6 * gain, pitchJitter: 0.08, minInterval: 0.05 })
  }

  function playBossEvent(name, { position = null, gain = 1 } = {}) {
    switch (name) {
      case 'entrance':
        play('matriarch_entrance', { position, gain: 1.0 * gain, pitchJitter: 0.02, force: true })
        play('boss_phase', { position, gain: 0.7 * gain, pitchJitter: 0.02, delay: 0.35, force: true })
        duckBgm(0.3, 0.05, 2.2)
        break
      case 'roar':
        play('matriarch_roar', { position, gain: 0.95 * gain, pitchJitter: 0.05, force: true })
        duckBgm(0.5, 0.05, 1.2)
        break
      case 'screech':
        play('matriarch_screech', { position, gain: 0.9 * gain, pitchJitter: 0.05 })
        break
      case 'growl':
        play('matriarch_growl', { position, gain: 0.7 * gain, pitchJitter: 0.06, minInterval: 0.4 })
        break
      case 'phase':
        play('boss_phase', { position, gain: 0.9 * gain, pitchJitter: 0.02, force: true })
        play('matriarch_roar', { position, gain: 0.85 * gain, pitchJitter: 0.04, delay: 0.2, force: true })
        duckBgm(0.35, 0.05, 1.6)
        break
      case 'slam':
        play('boss_slam', { position, gain: 0.95 * gain, pitchJitter: 0.05, force: true })
        break
      case 'sweep':
        play('boss_sweep', { position, gain: 0.85 * gain, pitchJitter: 0.05 })
        break
      case 'overload':
        play('boss_overload', { position, gain: 0.8 * gain, pitchJitter: 0.02, force: true })
        break
      case 'death':
        play('matriarch_death', { position, gain: 1.0 * gain, pitchJitter: 0.01, force: true })
        play('collapse', { position, gain: 0.8 * gain, pitchJitter: 0.02, delay: 1.1, force: true })
        play('biomass_burst', { position, gain: 0.7 * gain, pitchJitter: 0.06, delay: 0.5 })
        duckBgm(0.25, 0.05, 2.6)
        break
      default:
        play('matriarch_growl', { position, gain: 0.7 * gain })
    }
  }

  // ---------------------------------------------------------------- acid / nest / sentry

  function playAcid(name, position = null, { gain = 0.85 } = {}) {
    if (name === 'splash') return play('acid_splash', { position, gain, pitchJitter: 0.08, minInterval: 0.04 })
    if (name === 'burst') return play('biomass_burst', { position, gain, pitchJitter: 0.08, minInterval: 0.04 })
    if (name === 'pool') return playLoop('acid_pool_loop', { position, gain: 0.7 * gain, pitchJitter: 0 })
    return play('acid_splash', { position, gain })
  }

  function playNestCore(name, position = null, { gain = 0.9 } = {}) {
    if (name === 'loop') return playLoop('nest_core_loop', { position, gain: 0.75 * gain, pitchJitter: 0 })
    if (name === 'hit') {
      play('biomass_burst', { position, gain: 0.8 * gain, pitchJitter: 0.08, minInterval: 0.05 })
      play('flesh_impact', { position, gain: 0.6 * gain, pitchJitter: 0.08, minInterval: 0.05 })
      return null
    }
    if (name === 'destroyed') {
      playExplosion(position, 0.95)
      play('biomass_burst', { position, gain: 0.9 * gain, pitchJitter: 0.05, force: true })
      play('collapse', { position, gain: 0.6 * gain, pitchJitter: 0.03, delay: 0.25 })
    }
    return null
  }

  function playSentry(name, position = null, { gain = 0.85 } = {}) {
    if (name === 'deploy') {
      play('weapon_switch', { position, gain: 0.7 * gain, pitchJitter: 0.02 })
      play('mech_step_heavy', { position, gain: 0.7 * gain, pitchJitter: 0.04, delay: 0.18 })
      play('ui_confirm', { bus: uiBus, gain: 0.5 * gain, pitchJitter: 0 })
      return null
    }
    if (name === 'idle') return playLoop('drone_rotor_loop', { position, gain: 0.4 * gain, pitchJitter: 0 })
    if (name === 'fire') return playWeaponFire('gadget_sentry_turret', { position, gain })
    if (name === 'destroyed') {
      playExplosion(position, 0.7)
      return null
    }
    return null
  }

  // ---------------------------------------------------------------- ui / comms / onboarding

  function playUi(name = 'click', { gain = 0.6 } = {}) {
    const ev = UI_EVENTS[name] || 'ui_click'
    play(ev, { bus: uiBus, gain, pitchJitter: 0.02, minInterval: 0.03 })
  }

  function playComms(name = 'squelch', { gain = 0.55 } = {}) {
    if (name === 'relay') play('relay_horn_short', { bus: uiBus, gain: 0.45 * gain, pitchJitter: 0.02 })
    else if (name === 'hijack') {
      play('arc_loop', { bus: uiBus, gain: 0.35 * gain, pitchJitter: 0.05 })
      play('radio_squelch', { bus: uiBus, gain: 0.5 * gain, pitchJitter: 0.05, delay: 0.12 })
    } else play('radio_squelch', { bus: uiBus, gain, pitchJitter: 0.04, minInterval: 0.05 })
  }

  function playTrackerPing({ gain = 0.6 } = {}) {
    play('sonar_ping', { bus: uiBus, gain, pitchJitter: 0.02, minInterval: 0.2 })
    play('ui_skill_ready', { bus: uiBus, gain: 0.35 * gain, pitchJitter: 0, delay: 0.08 })
  }

  function playOnboarding(name = 'step_done', { gain = 0.6 } = {}) {
    if (name === 'step_done') {
      play('ui_confirm', { bus: uiBus, gain, pitchJitter: 0 })
      play('objective', { bus: uiBus, gain: 0.5 * gain, pitchJitter: 0, delay: 0.14 })
    } else if (name === 'objective') {
      play('objective', { bus: uiBus, gain, pitchJitter: 0 })
    } else if (name === 'radar') {
      playTrackerPing({ gain })
    } else if (name === 'skip') {
      play('ui_back', { bus: uiBus, gain, pitchJitter: 0 })
    } else if (name === 'alert') {
      play('ui_alert', { bus: uiBus, gain, pitchJitter: 0 })
    } else {
      play('ui_click', { bus: uiBus, gain, pitchJitter: 0 })
    }
  }

  function playAlarm({ gain = 0.5 } = {}) {
    play('alarm_loop', { bus: uiBus, gain, pitchJitter: 0, loop: true, force: true })
  }

  function playCueRecipe(recipe, { position = null, gain = 1 } = {}) {
    if (!recipe || !Array.isArray(recipe.cues)) return 0
    let played = 0
    for (const cue of recipe.cues) {
      if (!cue || !cue.event) continue
      const bus = cue.bus === 'ui' ? uiBus : cue.bus === 'ambient' ? ambientBus : cue.bus === 'bgm' ? bgmBus : sfxBus
      const voice = play(cue.event, {
        bus,
        gain: (cue.gain ?? 0.6) * gain,
        delay: cue.delay || 0,
        pitchJitter: cue.pitchJitter ?? 0.02,
        position: cue.spatial ? position : null,
        minInterval: cue.minInterval ?? 0,
        force: true
      })
      if (voice) played++
    }
    return played
  }

  function playStoryBeat(trigger, { position = null, gain = 1, applyMusic = true } = {}) {
    const recipe = storyCues[String(trigger || '')]
    if (!recipe) return { played: 0, musicState: activeBgmState, special: null, known: false }
    let played = playCueRecipe(recipe, { position, gain })
    if (recipe.special === 'boss_entrance') {
      playBossEvent('entrance', { position, gain })
      played += 2
    }
    if (applyMusic && recipe.music) setCombatMusicState(recipe.music)
    return { played, musicState: recipe.music || activeBgmState, special: recipe.special || null, known: true }
  }

  function playOnboardingBeat(beatId, { position = null, gain = 1 } = {}) {
    return playCueRecipe(onboardingCues[String(beatId || '')], { position, gain })
  }

  function playContextPrompt(id, { gain = 1 } = {}) {
    return playCueRecipe(contextPromptCues[String(id || '')], { gain })
  }

  // ---------------------------------------------------------------- movement

  function playFootstep({ surface = 'metal', gain = 0.5 } = {}) {
    const ev = surface === 'wet' ? 'footstep_wet' : 'footstep_metal'
    play(ev, { gain, pitchJitter: 0.08, minInterval: 0.12 })
  }

  function playMove(kind = 'jump', { gain = 0.55 } = {}) {
    const ev = kind === 'land' ? 'land' : kind === 'slide' ? 'slide' : kind === 'dash' ? 'dash' : 'jump'
    play(ev, { gain, pitchJitter: 0.05, minInterval: 0.08 })
  }

  // ---------------------------------------------------------------- ambience

  async function startAmbience(layers = DEFAULT_AMBIENCE) {
    if (ambientHandles.length) return ambientHandles.length
    const audioCtx = ensureContext()
    if (!audioCtx) return 0
    for (const layer of layers) {
      const bank = await ensureEvent(layer.event)
      if (!bank) continue
      const entry = pickEntry(layer.event, null)
      const voice = startVoice(entry, { bus: ambientBus, gain: layer.gain, pitchJitter: 0, loop: true })
      if (voice) ambientHandles.push(voice)
    }
    if (typeof setInterval === 'function' && !ambientTimer) {
      ambientTimer = setInterval(() => {
        if (!ctx || ctx.state !== 'running') return
        const ev = AMBIENT_ONE_SHOTS[Math.floor(Math.random() * AMBIENT_ONE_SHOTS.length)]
        const angle = Math.random() * Math.PI * 2
        const dist = 8 + Math.random() * 16
        play(ev, {
          position: { x: listenerPos.x + Math.cos(angle) * dist, y: listenerPos.y + 1 + Math.random() * 3, z: listenerPos.z + Math.sin(angle) * dist },
          gain: 0.35 + Math.random() * 0.25,
          pitchJitter: 0.1,
          minInterval: 1.5
        })
      }, 6500)
    }
    return ambientHandles.length
  }

  function stopAmbience(fadeSec = 0.8) {
    for (const v of ambientHandles) stopVoice(v, fadeSec)
    ambientHandles = []
    if (ambientTimer && typeof clearInterval === 'function') {
      clearInterval(ambientTimer)
      ambientTimer = null
    }
  }

  // ---------------------------------------------------------------- dynamic BGM state machine

  async function setCombatMusicState(nextState, fadeSec = 0.8) {
    if (!BGM_STATES.includes(nextState)) return false
    if (nextState === activeBgmState) return true
    activeBgmState = nextState
    const token = ++bgmToken
    const wanted = cfg.bgmTracks[nextState] || []
    const ids = []
    for (const id of wanted) {
      if (tracks.has(id)) { ids.push(id); continue }
      // 事件名兜底：按 event 解析到该事件首条音轨（如 bgm_boss_epic → bgm_boss_epic_loop）
      const byEv = byEvent.get(id)
      if (byEv && byEv.length) ids.push(byEv[0].id)
    }
    let buffer = null
    let usedId = null
    for (const id of ids) {
      const buf = await loadTrack(id)
      if (buf) { buffer = buf; usedId = id; break }
    }
    if (token !== bgmToken) return false
    const audioCtx = ensureContext()
    if (!audioCtx || !buffer) { activeBgmTrackId = null; return false }
    const now = audioCtx.currentTime
    if (activeBgmNode) {
      const old = activeBgmNode
      try {
        old.gain.gain.cancelScheduledValues(now)
        old.gain.gain.setValueAtTime(old.gain.gain.value, now)
        old.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec)
        old.src.stop(now + fadeSec + 0.05)
      } catch {}
      activeBgmNode = null
    }
    const meta = tracks.get(usedId)
    const src = audioCtx.createBufferSource()
    src.buffer = buffer
    src.loop = !['victory', 'defeat'].includes(nextState)
    const gainNode = audioCtx.createGain()
    gainNode.gain.value = 0.0001
    src.connect(gainNode)
    gainNode.connect(bgmBus)
    src.start(now)
    gainNode.gain.linearRampToValueAtTime(meta ? meta.gain : 1, now + fadeSec)
    activeBgmNode = { src, gain: gainNode }
    activeBgmTrackId = usedId
    return true
  }

  function stopMusic(fadeSec = 0.6) {
    bgmToken++
    activeBgmState = null
    activeBgmTrackId = null
    if (activeBgmNode) {
      stopVoice(activeBgmNode, fadeSec)
      activeBgmNode = null
    }
  }

  // ---------------------------------------------------------------- listener & volumes

  function updateListener(position, forward, up) {
    if (position) listenerPos = { x: position.x, y: position.y, z: position.z }
    if (!ctx || !ctx.listener) return
    const l = ctx.listener
    const f = forward || { x: 0, y: 0, z: -1 }
    const u = up || { x: 0, y: 1, z: 0 }
    if (l.positionX) {
      l.positionX.value = position.x
      l.positionY.value = position.y
      l.positionZ.value = position.z
      l.forwardX.value = f.x
      l.forwardY.value = f.y
      l.forwardZ.value = f.z
      l.upX.value = u.x
      l.upY.value = u.y
      l.upZ.value = u.z
    } else if (l.setPosition) {
      l.setPosition(position.x, position.y, position.z)
      l.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z)
    }
  }

  function setMasterVolume(vol) {
    volumes.master = Math.max(0, Math.min(1, Number(vol) || 0))
    if (masterGain && ctx) masterGain.gain.setTargetAtTime(volumes.master, ctx.currentTime, 0.03)
  }

  function setBusVolume(bus, vol) {
    const key = bus === 'ui' || bus === 'bgm' || bus === 'ambient' ? bus : 'sfx'
    volumes[key] = Math.max(0, Math.min(1.5, Number(vol) || 0))
    const node = key === 'ui' ? uiBus : key === 'bgm' ? bgmBus : key === 'ambient' ? ambientBus : sfxBus
    if (node && ctx) node.gain.setTargetAtTime(volumes[key], ctx.currentTime, 0.03)
  }

  function listEvents() {
    const out = []
    for (const [ev, list] of byEvent.entries()) out.push({ event: ev, tracks: list.length, loaded: banks.has(ev) })
    return out
  }

  function getAudit() {
    return {
      contextState: ctx ? ctx.state : 'uninitialized',
      manifestLoaded,
      manifestTracks: tracks.size,
      loadedTracks: buffers.size,
      pendingTracks: pending.size,
      bankCount: banks.size,
      activeBgmState,
      activeBgmTrackId,
      hrtfEnabled: true,
      spatialVoices,
      ambientLayers: ambientHandles.length,
      loopVoices: loops.size,
      loadErrors: loadErrors.slice(0, 8)
    }
  }

  function dispose() {
    stopAmbience(0.05)
    stopMusic(0.05)
    setLowHealth(false)
    if (ctx) {
      ctx.close().catch(() => {})
      ctx = null
    }
    buffers.clear()
    banks.clear()
    pending.clear()
  }

  return {
    // lifecycle
    ensureContext,
    resume,
    setPaused,
    loadManifest,
    loadTrack,
    loadEvent,
    preloadEvents,
    preloadCore,
    preloadCombat,
    ensureEvent,
    dispose,
    // generic
    play,
    playLoop,
    stopVoice,
    // weapons
    playWeaponFire,
    playWeaponReload,
    playWeaponSwitch,
    playWeaponEmpty,
    playAds,
    // combat feedback
    playHit,
    playImpact,
    playExplosion,
    playPlayerDamage,
    setLowHealth,
    // enemies & boss
    playEnemyVoice,
    playEnemyDeath,
    playBossEvent,
    // acid / nest / sentry
    playAcid,
    playNestCore,
    playSentry,
    // ui / comms / onboarding
    playUi,
    playComms,
    playTrackerPing,
    playOnboarding,
    playAlarm,
    playCueRecipe,
    playStoryBeat,
    playOnboardingBeat,
    playContextPrompt,
    // movement
    playFootstep,
    playMove,
    // ambience & music
    startAmbience,
    stopAmbience,
    setCombatMusicState,
    stopMusic,
    duckBgm,
    // listener & volumes
    updateListener,
    setMasterVolume,
    setBusVolume,
    // telemetry
    listEvents,
    getAudit
  }
}
