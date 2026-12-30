/**
 * 《擒纵之雨 · ESCAPEMENT RAIN》S07 · 工业级 WebAudio 四层立体混音引擎
 *
 * 架构：
 *   voices ─┬─ sfxBus ──────────────┐
 *           ├─ ambienceBus ──────────┤
 *           ├─ uiBus ────────────────┼─► MasterGain ─► DynamicsCompressor ─► destination
 *           └─ bgmSlot(gain) ─► bgmFilter(lowpass muffler) ─► bgmDuck(sidechain) ─► bgmPause ─► bgmBus ─┘
 *
 * 关键工程点：
 * - 枪械四层同步叠音（transient + punch + body + tail）+ 装饰层（棱镜泛音 / 游丝击钉 / 弹壳落响）
 * - shuffle/no-repeat 变体轮询 + ±4% playbackRate 音高微抖 + 低通/带通滤波微抖，消除机枪机械感
 * - HRTF 3D 空间化（createPanner + panningModel='HRTF' + inverse 衰减）覆盖全部世界空间事件
 * - 6 态动态战斗 BGM 状态机（explore/alert/combat/boss/victory/defeat）+ 等功率 crossfade + 暂停低通压暗
 * - 爆炸 / Boss 咆哮侧链闪避（Sidechain Ducking）压低 BGM 突出爆发冲击力
 * - Autoplay 策略：解码走 OfflineAudioContext（不触发自动播放限制），真实 AudioContext 在首次用户手势后懒创建
 * - 帧循环零分配：updateListener / syncEnemyLoops 只写 AudioParam.value，不 new THREE.Vector3
 */

import { resolveProjectUrl } from '../scene/asset_loader.js'

export const BGM_STATES = Object.freeze(['explore', 'alert', 'combat', 'boss', 'victory', 'defeat'])

const ONE_SHOT_BGM = new Set(['victory', 'defeat'])

// ---------------------------------------------------------------- 等功率 crossfade 曲线（模块级预分配，零重复分配）
const XFADE_STEPS = 32
const FADE_IN_CURVE = new Float32Array(XFADE_STEPS)
const FADE_OUT_CURVE = new Float32Array(XFADE_STEPS)
const FADE_SCRATCH = new Float32Array(XFADE_STEPS)
for (let i = 0; i < XFADE_STEPS; i++) {
  const t = i / (XFADE_STEPS - 1)
  FADE_IN_CURVE[i] = Math.sin((t * Math.PI) / 2)
  FADE_OUT_CURVE[i] = Math.cos((t * Math.PI) / 2)
}

// ---------------------------------------------------------------- 枪械四层叠音表（4 核心层同步触发）
const WEAPON_LAYERS = {
  prism: [
    { bank: 'prism_transient', gain: 0.82, jitter: 0.04, type: 'highpass', cutoff: 1700, fj: 0.06, delay: 0 },
    { bank: 'prism_punch', gain: 1.0, jitter: 0.03, type: 'lowpass', cutoff: 230, fj: 0.05, delay: 0 },
    { bank: 'prism_body', gain: 0.86, jitter: 0.04, type: 'bandpass', cutoff: 1150, fj: 0.07, delay: 0 },
    { bank: 'prism_tail', gain: 0.56, jitter: 0.05, type: 'lowpass', cutoff: 5200, fj: 0.08, delay: 0 }
  ],
  nailer: [
    { bank: 'nailer_transient', gain: 0.9, jitter: 0.04, type: 'highpass', cutoff: 2600, fj: 0.06, delay: 0 },
    { bank: 'nailer_punch', gain: 0.78, jitter: 0.03, type: 'lowpass', cutoff: 320, fj: 0.05, delay: 0 },
    { bank: 'nailer_body', gain: 0.8, jitter: 0.04, type: 'bandpass', cutoff: 2100, fj: 0.07, delay: 0 },
    { bank: 'nailer_tail', gain: 0.42, jitter: 0.05, type: 'lowpass', cutoff: 6400, fj: 0.08, delay: 0 }
  ]
}

/** 装饰层（与四核心层叠加，塑造三把武器的鲜明听感差异） */
const WEAPON_EXTRAS = {
  prism: [
    // 棱镜晶脆高频泛音
    { bank: 'prism_shimmer', gain: 0.44, jitter: 0.06, type: 'highpass', cutoff: 4200, fj: 0.08, delay: 0.018 },
    // 金属弹壳落响
    { bank: 'prism_shell', gain: 0.34, jitter: 0.08, type: 'bandpass', cutoff: 3200, fj: 0.1, delay: 0.42 }
  ],
  nailer: [
    // 游丝弹响 / 金属击钉
    { bank: 'nailer_rivet', gain: 0.52, jitter: 0.05, type: 'highpass', cutoff: 3000, fj: 0.08, delay: 0.02 }
  ]
}

const WEAPON_ALIASES = { primary_rifle: 'nailer', secondary_shotgun: 'prism', melee_blade: 'blade', blade: 'blade' }
const WEAPON_CORE_LAYERS = 4

/** 复合事件：一个逻辑事件叠加多层音色 */
const COMPOSITES = {
  headshot_crit: [['headshot_crit', 1.0], ['impact_crystal', 0.55]],
  armor_break: [['armor_break', 1.0], ['impact_metal', 0.6]],
  refraction_chain: [['impact_crystal', 0.75], ['nailer_rivet', 0.3]],
  parry: [['parry', 1.0], ['blade_hit_metal', 0.5]],
  melee_swing: [['melee_swing', 1.0]],
  kill_confirm: [['kill_confirm', 1.0]],
  mortar_warning: [['ui_alert', 0.55], ['tension_tick', 0.6]]
}

/** 三层环境音（暴雨 / 钟表机芯 / 穹顶），全部走 HRTF 定位 */
const AMBIENCE_LAYERS = [
  { bank: 'ambience_rain', gain: 0.5, x: 0, y: 26, z: -5, ref: 16, rolloff: 0.6 },
  { bank: 'ambience_clockwork', gain: 0.46, x: 0, y: 4, z: 0, ref: 8, rolloff: 1.0 },
  { bank: 'ambience_dome', gain: 0.32, x: 0, y: 24, z: 0, ref: 20, rolloff: 0.5 }
]

const ENEMY_LOOP_POOL = 6
const MAX_VOICES = 44
const BGM_BASE_GAIN = 0.5
const AMBIENCE_BASE_GAIN = 0.5
const UI_BASE_GAIN = 0.7
// 4 concurrent fetches: the S09 / QA static server is a Python ThreadingHTTPServer with a 5-slot
// accept queue, and on Windows a full queue answers new connections with ERR_CONNECTION_REFUSED
// (one manifest track was silently lost this way). 4 keeps the queue below its limit.
const LOAD_CONCURRENCY = 4

/** 优先加载的 bank（保证开火 / 命中 / UI / 环境 / BGM 首帧即可用） */
const PRIORITY_BANKS = [
  'ui_click', 'ui_hover', 'ui_confirm', 'ui_back', 'weapon_switch', 'weapon_empty',
  'prism_transient', 'prism_punch', 'prism_body', 'prism_tail', 'prism_shimmer', 'prism_shell',
  'nailer_transient', 'nailer_punch', 'nailer_body', 'nailer_tail', 'nailer_rivet',
  'melee_swing', 'hitmarker', 'headshot_crit', 'impact_metal', 'impact_crystal',
  'ambience_rain', 'ambience_clockwork', 'ambience_dome', 'bgm_explore', 'footstep_metal'
]

export function createAudioEngine() {
  // ---------------------------------------------------------------- state
  let ctx = null
  let decodeCtx = null
  let decodeState = 'idle'
  let masterGain = null
  let limiter = null
  let sfxBus = null
  let ambienceBus = null
  let uiBus = null
  let bgmBus = null
  let bgmFilter = null
  let bgmDuck = null
  let bgmPause = null

  const banks = new Map() // bankKey -> { variants:[{buffer,gain,rate,id}], order:Int16Array, cursor, last }
  const failedTracks = []
  let manifestTrackCount = 0
  let loadedTrackCount = 0
  let activeBgmState = 'explore'
  let bgmActiveSlot = -1
  let bgmWanted = false
  const bgmSlots = [
    { src: null, gain: null, key: '' },
    { src: null, gain: null, key: '' }
  ]
  let ambienceWanted = false
  let ambienceStarted = false
  const ambienceVoices = []
  const enemyLoops = []
  let enemyLoopsReady = false
  let activeWeaponId = 'prism'
  let activeVoices = 0
  let paused = false
  let unlockInstalled = false
  let masterVolume = 0.8
  let musicVolume = 0.65
  let listenerPos = null
  let duckValue = 1
  const triggered = new Set()
  let triggeredCount = 0

  // ---------------------------------------------------------------- helpers
  function note(key) {
    triggered.add(key)
    triggeredCount++
  }

  function firstBuffer(bankKey) {
    const bank = banks.get(bankKey)
    return bank && bank.variants.length ? bank.variants[0].buffer : null
  }

  function pickVariant(bankKey) {
    const bank = banks.get(bankKey)
    if (!bank || !bank.variants.length) return null
    const n = bank.variants.length
    if (n === 1) return bank.variants[0]
    if (bank.cursor >= n) {
      // Fisher-Yates 重新洗牌，并保证首项不等于上一轮末项（shuffle + no-repeat）
      for (let i = n - 1; i > 0; i--) {
        const j = (Math.random() * (i + 1)) | 0
        const tmp = bank.order[i]
        bank.order[i] = bank.order[j]
        bank.order[j] = tmp
      }
      if (bank.order[0] === bank.last) {
        const tmp = bank.order[0]
        bank.order[0] = bank.order[n - 1]
        bank.order[n - 1] = tmp
      }
      bank.cursor = 0
    }
    const idx = bank.order[bank.cursor++]
    bank.last = idx
    return bank.variants[idx]
  }

  function createHrtfPanner(refDistance, maxDistance, rolloff) {
    const p = ctx.createPanner()
    p.panningModel = 'HRTF'
    p.distanceModel = 'inverse'
    p.refDistance = refDistance
    p.maxDistance = maxDistance
    p.rolloffFactor = rolloff
    return p
  }

  /**
   * 启动一个 voice。事件路径（非帧循环）允许分配节点；位置参数直接读 .x/.y/.z，零向量分配。
   */
  function startVoice(variant, bus, gain, rateMul, jitter, filterType, cutoff, filterJitter, pos, delay, loop, refDist, maxDist, rolloff) {
    if (!ctx || !variant || activeVoices >= MAX_VOICES) return null
    const src = ctx.createBufferSource()
    src.buffer = variant.buffer
    src.loop = loop === true
    const base = variant.rate * rateMul
    src.playbackRate.value = jitter > 0 ? base * (1 + (Math.random() * 2 - 1) * jitter) : base

    let node = src
    if (filterType) {
      const f = ctx.createBiquadFilter()
      f.type = filterType
      f.frequency.value = filterJitter > 0 ? cutoff * (1 + (Math.random() * 2 - 1) * filterJitter) : cutoff
      f.Q.value = 0.7
      node.connect(f)
      node = f
    }

    const g = ctx.createGain()
    g.gain.value = gain * variant.gain
    node.connect(g)

    let out = g
    if (pos) {
      const p = createHrtfPanner(refDist, maxDist, rolloff)
      p.positionX.value = pos.x
      p.positionY.value = pos.y
      p.positionZ.value = pos.z
      g.connect(p)
      out = p
    }
    out.connect(bus)

    activeVoices++
    src.onended = () => {
      activeVoices = Math.max(0, activeVoices - 1)
      try {
        out.disconnect()
        g.disconnect()
      } catch {
        // 节点已随 context 释放
      }
    }
    src.start(ctx.currentTime + (delay > 0 ? delay : 0))
    return src
  }

  // ---------------------------------------------------------------- context / graph
  function buildGraph() {
    limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -10
    limiter.knee.value = 8
    limiter.ratio.value = 12
    limiter.attack.value = 0.003
    limiter.release.value = 0.25

    masterGain = ctx.createGain()
    masterGain.gain.value = masterVolume

    sfxBus = ctx.createGain()
    sfxBus.gain.value = 1.0
    ambienceBus = ctx.createGain()
    ambienceBus.gain.value = AMBIENCE_BASE_GAIN
    uiBus = ctx.createGain()
    uiBus.gain.value = UI_BASE_GAIN

    bgmBus = ctx.createGain()
    bgmBus.gain.value = BGM_BASE_GAIN * musicVolume
    bgmPause = ctx.createGain()
    bgmPause.gain.value = 1
    bgmDuck = ctx.createGain()
    bgmDuck.gain.value = 1
    bgmFilter = ctx.createBiquadFilter()
    bgmFilter.type = 'lowpass'
    bgmFilter.frequency.value = 20000
    bgmFilter.Q.value = 0.7

    bgmFilter.connect(bgmDuck)
    bgmDuck.connect(bgmPause)
    bgmPause.connect(bgmBus)

    sfxBus.connect(masterGain)
    ambienceBus.connect(masterGain)
    uiBus.connect(masterGain)
    bgmBus.connect(masterGain)
    masterGain.connect(limiter)
    limiter.connect(ctx.destination)
  }

  function ensureContext() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      return ctx
    }
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!AudioCtx) return null
    try {
      ctx = new AudioCtx({ latencyHint: 'interactive' })
    } catch {
      try {
        ctx = new AudioCtx()
      } catch {
        return null
      }
    }
    buildGraph()
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
    // 解锁后补播：环境音与已请求的 BGM 状态
    if (ambienceWanted) startAmbience()
    if (bgmWanted) applyBgmState(activeBgmState, 0.8)
    return ctx
  }

  /** 首次用户手势解锁（Autoplay 策略） */
  function unlock() {
    const c = ensureContext()
    if (c && c.state === 'suspended') c.resume().catch(() => {})
    return c
  }

  function installUnlock() {
    if (unlockInstalled || typeof window === 'undefined') return false
    unlockInstalled = true
    const handler = () => {
      unlock()
      if (ctx && ctx.state === 'running') {
        window.removeEventListener('pointerdown', handler, true)
        window.removeEventListener('keydown', handler, true)
        window.removeEventListener('mousedown', handler, true)
        window.removeEventListener('touchstart', handler, true)
      }
    }
    window.addEventListener('pointerdown', handler, true)
    window.addEventListener('keydown', handler, true)
    window.addEventListener('mousedown', handler, true)
    window.addEventListener('touchstart', handler, true)
    return true
  }

  // ---------------------------------------------------------------- decode / load
  function ensureDecodeContext() {
    if (decodeCtx) return decodeCtx
    const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext
    if (!Offline) return null
    try {
      decodeCtx = new Offline(2, 1, 44100)
    } catch {
      decodeCtx = null
    }
    return decodeCtx
  }

  async function decodeArrayBuffer(arrayBuffer) {
    const dc = ensureDecodeContext()
    if (dc) return await dc.decodeAudioData(arrayBuffer)
    // 降级：无 OfflineAudioContext 时等真实 context
    const c = ensureContext()
    if (!c) throw new Error('no-audio-context')
    return await c.decodeAudioData(arrayBuffer)
  }

  function registerVariant(bankKey, buffer, track) {
    let bank = banks.get(bankKey)
    if (!bank) {
      bank = { variants: [], order: null, cursor: 0, last: -1 }
      banks.set(bankKey, bank)
    }
    const mix = track.mix || {}
    bank.variants.push({
      buffer,
      gain: typeof mix.gain === 'number' ? mix.gain : 1,
      rate: typeof mix.rate === 'number' ? mix.rate : 1,
      id: track.id
    })
    bank.order = new Int16Array(bank.variants.length)
    for (let i = 0; i < bank.order.length; i++) bank.order[i] = i
    bank.cursor = bank.order.length // 首次取用时洗牌
  }

  async function loadTrack(track) {
    const bankKey = track.bank || track.event || track.role
    if (!bankKey || !track.path) return false
    // A refused / reset connection is transient (server accept-queue overflow); retry it twice so a
    // single lost socket can never cost the game one of its 157 curated tracks.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(resolveProjectUrl(track.path))
        if (!res.ok) {
          failedTracks.push(track.id || track.path)
          return false
        }
        const arr = await res.arrayBuffer()
        const buffer = await decodeArrayBuffer(arr)
        registerVariant(bankKey, buffer, track)
        loadedTrackCount++
        return true
      } catch {
        if (attempt === 2) {
          failedTracks.push(track.id || track.path)
          return false
        }
      }
    }
    return false
  }

  /**
   * 异步懒加载清单全部音轨（并发受限、失败优雅降级、零 404 风险：只请求清单登记路径）。
   */
  async function loadManifest(relPath = 'assets/audio/audio_manifest.json') {
    decodeState = 'loading'
    let manifest = null
    try {
      const res = await fetch(resolveProjectUrl(relPath), { cache: 'no-store' })
      if (!res.ok) {
        decodeState = 'failed'
        return { loaded: 0, failed: 0, total: 0 }
      }
      manifest = await res.json()
    } catch {
      decodeState = 'failed'
      return { loaded: 0, failed: 0, total: 0 }
    }

    const tracks = Array.isArray(manifest.tracks) ? manifest.tracks : []
    manifestTrackCount = tracks.length
    if (!tracks.length) {
      decodeState = 'failed'
      return { loaded: 0, failed: 0, total: 0 }
    }

    // 优先级排序：关键 bank 先解码，其余后台补齐
    const ordered = tracks.slice().sort((a, b) => {
      const pa = PRIORITY_BANKS.indexOf(a.bank || a.event || a.role)
      const pb = PRIORITY_BANKS.indexOf(b.bank || b.event || b.role)
      const ra = pa === -1 ? 999 : pa
      const rb = pb === -1 ? 999 : pb
      return ra - rb
    })

    let cursor = 0
    const worker = async () => {
      while (cursor < ordered.length) {
        const track = ordered[cursor++]
        await loadTrack(track)
      }
    }
    const workers = []
    for (let i = 0; i < LOAD_CONCURRENCY; i++) workers.push(worker())
    await Promise.all(workers)

    decodeState = failedTracks.length ? 'partial' : 'ready'
    return { loaded: loadedTrackCount, failed: failedTracks.length, total: manifestTrackCount }
  }

  /** 手动注册一组 URL 到指定 bank（保留模板能力，运行时极少使用） */
  async function loadBank(bankKey, urls = []) {
    let n = 0
    for (const url of urls) {
      try {
        const res = await fetch(url)
        if (!res.ok) continue
        const buffer = await decodeArrayBuffer(await res.arrayBuffer())
        registerVariant(bankKey, buffer, { id: url })
        loadedTrackCount++
        n++
      } catch {
        // 单条失败不影响游戏启动
      }
    }
    return n
  }

  // ---------------------------------------------------------------- weapon fire
  function playWeaponFire({ weaponPrefix = 'prism', position = null } = {}) {
    const key = WEAPON_ALIASES[weaponPrefix] || weaponPrefix
    activeWeaponId = key
    note('weapon_fire:' + key)
    if (!ctx) return 0
    if (key === 'blade') {
      playSpatialSfx('melee_swing', position, 0.95)
      return 1
    }
    const layers = WEAPON_LAYERS[key]
    if (!layers) return 0
    let played = 0
    for (let i = 0; i < layers.length; i++) {
      const L = layers[i]
      const variant = pickVariant(L.bank)
      if (!variant) continue
      note(L.bank)
      startVoice(variant, sfxBus, L.gain, 1, L.jitter, L.type, L.cutoff, L.fj, position, L.delay, false, 6, 90, 1.1)
      played++
    }
    const extras = WEAPON_EXTRAS[key]
    if (extras) {
      for (let i = 0; i < extras.length; i++) {
        const L = extras[i]
        const variant = pickVariant(L.bank)
        if (!variant) continue
        note(L.bank)
        startVoice(variant, sfxBus, L.gain, 1, L.jitter, L.type, L.cutoff, L.fj, null, L.delay, false, 6, 90, 1.1)
      }
    }
    return played
  }

  // ---------------------------------------------------------------- one-shots
  function playBankOnce(bankKey, position, gain) {
    const variant = pickVariant(bankKey)
    if (!variant) return false
    note(bankKey)
    const isUi = bankKey.startsWith('ui_') || bankKey === 'objective' || bankKey === 'pause_open' || bankKey === 'pause_close'
    const bus = isUi ? uiBus : sfxBus
    startVoice(variant, bus, gain, 1, 0.04, null, 0, 0, position, 0, false, isUi ? 4 : 6, 90, isUi ? 0.8 : 1.15)
    return true
  }

  function resolveAlias(eventKey) {
    if (eventKey === 'weapon_reload') return activeWeaponId === 'nailer' ? 'reload_nailer' : 'reload_prism'
    return eventKey
  }

  /**
   * 世界空间 / 玩家贴身单发音效。position 为 THREE.Vector3 时走 HRTF 定位。
   */
  function playSpatialSfx(eventKey, position = null, gain = 0.9) {
    const key = resolveAlias(eventKey)
    note(key)
    const composite = COMPOSITES[key]
    if (composite) {
      let played = 0
      for (let i = 0; i < composite.length; i++) {
        if (playBankOnce(composite[i][0], position, gain * composite[i][1])) played++
      }
      return played
    }
    return playBankOnce(key, position, gain) ? 1 : 0
  }

  /** UI 机械按键 / 悬停反馈（走独立 uiBus，不参与空间化） */
  function playUi(eventKey, gain = 0.8) {
    note(eventKey)
    const variant = pickVariant(eventKey)
    if (!variant || !ctx) return false
    startVoice(variant, uiBus, gain, 1, 0.02, null, 0, 0, null, 0, false, 4, 40, 0.8)
    return true
  }

  /** 分材质脚步：metal / crystal / wet */
  function playFootstep(surface = 'metal', gain = 0.5) {
    const key = 'footstep_' + (surface === 'crystal' || surface === 'wet' ? surface : 'metal')
    note(key)
    const variant = pickVariant(key) || pickVariant('footstep_metal')
    if (!variant || !ctx) return false
    startVoice(variant, sfxBus, gain, 1, 0.07, null, 0, 0, null, 0, false, 4, 40, 0.8)
    return true
  }

  /** 侧链闪避：压低 BGM 突出爆发冲击力 */
  function duckBgm(amount = 0.6, attack = 0.04, release = 0.9) {
    if (!ctx || !bgmDuck) return
    const now = ctx.currentTime
    const g = bgmDuck.gain
    g.cancelScheduledValues(now)
    g.setValueAtTime(duckValue, now)
    duckValue = Math.max(0.05, 1 - amount)
    g.linearRampToValueAtTime(duckValue, now + attack)
    g.setTargetAtTime(1, now + attack, release / 3)
    duckValue = 1
  }

  function playExplosion(position = null, gain = 1.0) {
    const n = playSpatialSfx('explosion', position, gain)
    note('sidechain_duck')
    duckBgm(0.62, 0.03, 1.1)
    return n
  }

  function playBossRoar(position = null, gain = 1.0) {
    const n = playSpatialSfx('boss_roar', position, gain)
    note('sidechain_duck')
    duckBgm(0.7, 0.05, 1.6)
    return n
  }

  // ---------------------------------------------------------------- ambience
  function startAmbience() {
    ambienceWanted = true
    if (!ctx || ambienceStarted) return false
    for (let i = 0; i < AMBIENCE_LAYERS.length; i++) {
      const L = AMBIENCE_LAYERS[i]
      const variant = pickVariant(L.bank)
      if (!variant) continue
      note(L.bank)
      const src = ctx.createBufferSource()
      src.buffer = variant.buffer
      src.loop = true
      const g = ctx.createGain()
      g.gain.value = L.gain * variant.gain
      const p = createHrtfPanner(L.ref, 400, L.rolloff)
      p.positionX.value = L.x
      p.positionY.value = L.y
      p.positionZ.value = L.z
      src.connect(g)
      g.connect(p)
      p.connect(ambienceBus)
      src.start()
      ambienceVoices.push({ src, gain: g, panner: p, bank: L.bank })
    }
    ambienceStarted = ambienceVoices.length > 0
    return ambienceStarted
  }

  function stopAmbience() {
    ambienceWanted = false
    for (let i = 0; i < ambienceVoices.length; i++) {
      try {
        ambienceVoices[i].src.stop()
        ambienceVoices[i].panner.disconnect()
      } catch {
        // 已停止
      }
    }
    ambienceVoices.length = 0
    ambienceStarted = false
  }

  /** 覆盖三层环境音的 HRTF 发射点（世界坐标数值，零分配） */
  function configureAmbience(rain, clockwork, dome) {
    if (rain) {
      AMBIENCE_LAYERS[0].x = rain[0]
      AMBIENCE_LAYERS[0].y = rain[1]
      AMBIENCE_LAYERS[0].z = rain[2]
    }
    if (clockwork) {
      AMBIENCE_LAYERS[1].x = clockwork[0]
      AMBIENCE_LAYERS[1].y = clockwork[1]
      AMBIENCE_LAYERS[1].z = clockwork[2]
    }
    if (dome) {
      AMBIENCE_LAYERS[2].x = dome[0]
      AMBIENCE_LAYERS[2].y = dome[1]
      AMBIENCE_LAYERS[2].z = dome[2]
    }
    for (let i = 0; i < ambienceVoices.length && i < AMBIENCE_LAYERS.length; i++) {
      const L = AMBIENCE_LAYERS[i]
      const p = ambienceVoices[i].panner
      p.positionX.value = L.x
      p.positionY.value = L.y
      p.positionZ.value = L.z
    }
    return true
  }

  // ---------------------------------------------------------------- enemy HRTF loops
  function ensureEnemyLoops() {
    if (enemyLoopsReady || !ctx) return
    const variant = pickVariant('enemy_wasp_loop')
    if (!variant) return
    enemyLoopsReady = true
    for (let i = 0; i < ENEMY_LOOP_POOL; i++) {
      const g = ctx.createGain()
      g.gain.value = 0
      const p = createHrtfPanner(5, 120, 1.2)
      g.connect(p)
      p.connect(sfxBus)
      enemyLoops.push({ buffer: variant.buffer, src: null, gain: g, panner: p, started: false, target: 0, rate: 1 })
    }
  }

  /**
   * 每帧同步机械蜂振翅 HRTF 循环（零分配：只写 AudioParam.value）。
   * units 为稳定数组引用，count 为其长度；槽位按索引映射。
   */
  function syncEnemyLoops(units, count) {
    if (!ctx) return
    ensureEnemyLoops()
    if (!enemyLoopsReady) return
    for (let i = 0; i < enemyLoops.length; i++) {
      const slot = enemyLoops[i]
      const unit = i < count ? units[i] : null
      const alive = Boolean(unit && unit.state !== 'dead' && unit.position)
      if (alive) {
        slot.panner.positionX.value = unit.position.x
        slot.panner.positionY.value = unit.position.y
        slot.panner.positionZ.value = unit.position.z
        const rate = unit.isBoss ? 0.62 : 1
        const target = unit.isBoss ? 0.5 : 0.34
        if (!slot.started) {
          slot.started = true
          slot.rate = rate
          const src = ctx.createBufferSource()
          src.buffer = slot.buffer
          src.loop = true
          src.playbackRate.value = rate
          src.connect(slot.gain)
          src.start()
          slot.src = src
          note('enemy_wasp_loop')
        } else if (slot.rate !== rate) {
          slot.rate = rate
          slot.src.playbackRate.value = rate
        }
        if (slot.target !== target) {
          slot.target = target
          slot.gain.gain.value = target
        }
      } else if (slot.started) {
        slot.started = false
        slot.target = 0
        slot.gain.gain.value = 0
        if (slot.src) {
          try {
            slot.src.stop()
            slot.src.disconnect()
          } catch {
            // 已停止
          }
          slot.src = null
        }
      }
    }
  }

  // ---------------------------------------------------------------- BGM state machine
  /** 打断进行中的自动化并把参数冻结在 now（Chrome 支持 cancelAndHoldAtTime） */
  function holdParam(param, now) {
    if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now)
    else param.cancelScheduledValues(now)
  }

  function stopSlot(slot) {
    if (slot.src) {
      try {
        slot.src.stop()
        slot.src.disconnect()
      } catch {
        // 已停止
      }
      slot.src = null
    }
    if (slot.gain) {
      try {
        slot.gain.disconnect()
      } catch {
        // 已断开
      }
      slot.gain = null
    }
    slot.key = ''
  }

  function applyBgmState(next, fadeSec) {
    if (!ctx) return false
    const buffer = firstBuffer('bgm_' + next)
    if (!buffer) return false
    const now = ctx.currentTime
    const oldIdx = bgmActiveSlot
    const newIdx = oldIdx === 0 ? 1 : 0
    const old = oldIdx >= 0 ? bgmSlots[oldIdx] : null
    if (old && old.src && old.gain) {
      const staleSrc = old.src
      const staleGain = old.gain
      holdParam(staleGain.gain, now)
      const cur = Math.max(0, Math.min(1, staleGain.gain.value))
      for (let i = 0; i < XFADE_STEPS; i++) FADE_SCRATCH[i] = FADE_OUT_CURVE[i] * cur
      try {
        staleGain.gain.setValueCurveAtTime(FADE_SCRATCH, now, fadeSec)
      } catch {
        try {
          staleGain.gain.linearRampToValueAtTime(0, now + fadeSec)
        } catch {
          // 参数已被占用：直接静音
          staleGain.gain.value = 0
        }
      }
      try {
        staleSrc.stop(now + fadeSec + 0.05)
      } catch {
        // 已停止
      }
      // 槽位引用立即清空：后续复用本槽位时不会被旧定时器误杀
      old.src = null
      old.gain = null
      old.key = ''
      setTimeout(() => {
        try {
          staleSrc.disconnect()
          staleGain.disconnect()
        } catch {
          // 已释放
        }
      }, Math.ceil((fadeSec + 0.2) * 1000))
    }

    const slot = bgmSlots[newIdx]
    stopSlot(slot)
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.loop = !ONE_SHOT_BGM.has(next)
    const g = ctx.createGain()
    g.gain.value = 0
    src.connect(g)
    g.connect(bgmFilter)
    src.start(now)
    holdParam(g.gain, now)
    g.gain.setValueAtTime(0, now)
    try {
      g.gain.setValueCurveAtTime(FADE_IN_CURVE, now, fadeSec)
    } catch {
      g.gain.linearRampToValueAtTime(1, now + fadeSec)
    }
    slot.src = src
    slot.gain = g
    slot.key = next
    bgmActiveSlot = newIdx
    return true
  }

  function setCombatMusicState(nextState, fadeSec = 1.2) {
    if (!BGM_STATES.includes(nextState)) return false
    bgmWanted = true
    if (nextState === activeBgmState && bgmActiveSlot >= 0) return true
    activeBgmState = nextState
    note('bgm:' + nextState)
    return applyBgmState(nextState, fadeSec)
  }

  /** 暂停自动压暗 + 低通 muffler */
  function setPaused(flag) {
    paused = Boolean(flag)
    if (!ctx) return paused
    const now = ctx.currentTime
    bgmFilter.frequency.cancelScheduledValues(now)
    bgmFilter.frequency.setTargetAtTime(paused ? 420 : 20000, now, paused ? 0.08 : 0.16)
    bgmPause.gain.cancelScheduledValues(now)
    bgmPause.gain.setTargetAtTime(paused ? 0.5 : 1, now, 0.1)
    ambienceBus.gain.cancelScheduledValues(now)
    ambienceBus.gain.setTargetAtTime(paused ? AMBIENCE_BASE_GAIN * 0.45 : AMBIENCE_BASE_GAIN, now, 0.12)
    return paused
  }

  // ---------------------------------------------------------------- volumes
  function clamp01(v) {
    const n = Number(v)
    if (!Number.isFinite(n)) return 0
    return Math.max(0, Math.min(1, n))
  }

  function setMasterVolume(percent) {
    masterVolume = clamp01(percent / 100)
    if (ctx && masterGain) masterGain.gain.setTargetAtTime(masterVolume, ctx.currentTime, 0.03)
    return masterVolume
  }

  function setMusicVolume(percent) {
    musicVolume = clamp01(percent / 100)
    if (ctx && bgmBus) bgmBus.gain.setTargetAtTime(BGM_BASE_GAIN * musicVolume, ctx.currentTime, 0.03)
    return musicVolume
  }

  function setVolumes(masterPercent, musicPercent) {
    setMasterVolume(masterPercent)
    setMusicVolume(musicPercent)
    return { masterVolume, musicVolume }
  }

  // ---------------------------------------------------------------- listener (per-frame, zero alloc)
  function updateListener(position, forward, up) {
    listenerPos = position
    if (!ctx || !ctx.listener) return
    const l = ctx.listener
    if (l.positionX) {
      l.positionX.value = position.x
      l.positionY.value = position.y
      l.positionZ.value = position.z
      l.forwardX.value = forward.x
      l.forwardY.value = forward.y
      l.forwardZ.value = forward.z
      l.upX.value = up.x
      l.upY.value = up.y
      l.upZ.value = up.z
    } else if (l.setPosition) {
      l.setPosition(position.x, position.y, position.z)
      l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z)
    }
  }

  // ---------------------------------------------------------------- audit
  function weaponLayerCoverage() {
    const out = {}
    for (const key of Object.keys(WEAPON_LAYERS)) {
      let n = 0
      for (let i = 0; i < WEAPON_LAYERS[key].length; i++) {
        const bank = banks.get(WEAPON_LAYERS[key][i].bank)
        if (bank && bank.variants.length) n++
      }
      out[key] = n
    }
    return out
  }

  function getAudit() {
    const coverage = weaponLayerCoverage()
    return {
      contextState: ctx ? ctx.state : 'uninitialized',
      decodeState,
      autoplayLocked: !ctx,
      unlockInstalled,
      bankCount: banks.size,
      loadedTrackCount,
      manifestTrackCount,
      loadedOk: manifestTrackCount > 0 && loadedTrackCount === manifestTrackCount && failedTracks.length === 0,
      failedTracks: failedTracks.slice(),
      activeBgmState,
      bgmPlaying: bgmActiveSlot >= 0 && Boolean(bgmSlots[bgmActiveSlot].src),
      ambienceLayers: ambienceVoices.length,
      ambienceActive: ambienceStarted,
      hrtfEnabled: true,
      fourLayerWeaponMix: Object.keys(coverage).every(k => coverage[k] === WEAPON_CORE_LAYERS),
      weaponLayerCoverage: coverage,
      sidechainDucking: true,
      enemyLoopSlots: enemyLoops.length,
      activeVoices,
      paused,
      masterVolume,
      musicVolume,
      activeWeaponId,
      triggeredEventCount: triggeredCount,
      triggeredEvents: [...triggered]
    }
  }

  function dispose() {
    stopAmbience()
    for (let i = 0; i < enemyLoops.length; i++) {
      try {
        if (enemyLoops[i].src) enemyLoops[i].src.stop()
        enemyLoops[i].panner.disconnect()
      } catch {
        // 已停止
      }
    }
    enemyLoops.length = 0
    enemyLoopsReady = false
    stopSlot(bgmSlots[0])
    stopSlot(bgmSlots[1])
    bgmActiveSlot = -1
    if (ctx) {
      ctx.close().catch(() => {})
      ctx = null
    }
    if (decodeCtx) {
      decodeCtx = null
    }
    banks.clear()
    failedTracks.length = 0
    triggered.clear()
  }

  return {
    ensureContext,
    unlock,
    installUnlock,
    loadManifest,
    loadBank,
    playWeaponFire,
    playSpatialSfx,
    playUi,
    playFootstep,
    playExplosion,
    playBossRoar,
    startAmbience,
    stopAmbience,
    configureAmbience,
    syncEnemyLoops,
    setCombatMusicState,
    setPaused,
    setMasterVolume,
    setMusicVolume,
    setVolumes,
    updateListener,
    getAudit,
    dispose
  }
}
