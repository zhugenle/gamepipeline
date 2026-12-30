/**
 * REACTOR STORM — Industrial WebAudio FPS Engine (S07)
 *
 * 核堆暴雨 · 四层叠音 + HRTF 3D 空间化 + 6 态动态战斗配乐状态机
 *
 * Features
 * - 枪械四层叠音：瞬态机械 (transient) + 低频冲击 (punch) + 中频主体 (body) + 空间尾音 (tail)，
 *   并支持题材附加层（电弧泛音 / 电弧放电 / 抛壳铆钉）
 * - 3–6 变体随机轮询（避免连续重复）+ ±4% 音高微抖 + 高频搁架滤波微抖，消除机枪疲劳
 * - 敌方火力 / 爆炸 / 蜂群循环 / 脚步接入 HRTF `PannerNode`（inverse 距离衰减）
 * - 加载期响度归一化（RMS 目标 + -1.5 dBFS 峰值上限）+ 末端 DynamicsCompressor 限幅
 * - 环境床（暴雨 / 厂房低频 / 核堆嗡鸣 / 警报循环）+ 随机远雷 + normal/critical 环境状态
 * - 动态战斗配乐状态机：explore → alert → combat → boss → victory / defeat（交叉淡入淡出 + 爆炸侧链闪避）
 * - 音量 API：setMasterVolume / setSfxVolume / setBgmVolume / setAmbientVolume（S08 直接对接 S05 设置面板滑条）
 * - 清单驱动：只解码 `manifest.loadout.preloadBanks`，其余 bank 按需懒加载，避免一次性解码 ~270MB PCM
 * - QA 遥测：getAudit() 供 window.__FPS_QA__ 读取
 *
 * 该模块零外部依赖（不 import three / asset_loader），可在任意页面独立挂载。
 */

export const BGM_STATES = Object.freeze(['explore', 'alert', 'combat', 'boss', 'victory', 'defeat'])

const DEFAULT_TARGET_RMS_DB = -20
const PEAK_CEILING_DB = -1.5
const MAX_NORM_GAIN = 6
const MIN_NORM_GAIN = 0.2

/** 与 scene/asset_loader.js 的 resolveProjectUrl 语义保持一致（workspace 为 `..`，dist 为 `.`）。 */
export function resolveAudioUrl(relPath) {
  const clean = String(relPath || '').replace(/^\.?\//, '').replace(/^(\.\.\/)+/, '')
  const base = (typeof window !== 'undefined' && window.__FPS_ASSET_BASE__) || '..'
  return `${String(base).replace(/\/+$/, '')}/${clean}`
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

function clamp01(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return clamp(n, 0, 1)
}

function randRange(lo, hi) {
  return lo + Math.random() * (hi - lo)
}

function dbToGain(db) {
  return Math.pow(10, db / 20)
}

function gainToDb(gain) {
  return 20 * Math.log10(Math.max(gain, 1e-6))
}

/** 采样式 RMS / 峰值测量（长音频按 stride 抽稀，避免加载期卡顿）。 */
function measureBuffer(buffer) {
  const channels = buffer.numberOfChannels || 1
  const length = buffer.length || 0
  const stride = length > 48000 * 6 ? 8 : 1
  let sumSq = 0
  let peak = 0
  let count = 0
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < length; i += stride) {
      const v = data[i]
      const a = v < 0 ? -v : v
      if (a > peak) peak = a
      sumSq += v * v
      count++
    }
  }
  const rms = Math.sqrt(sumSq / Math.max(1, count))
  return { rmsDb: gainToDb(rms), peakDb: gainToDb(peak) }
}

/** RMS 目标与峰值上限取较小者，保证既不偏小也不削波。 */
function computeNormGain(rmsDb, peakDb, targetRmsDb) {
  const rmsGain = dbToGain(targetRmsDb - rmsDb)
  const peakGain = dbToGain(PEAK_CEILING_DB - peakDb)
  return clamp(Math.min(rmsGain, peakGain), MIN_NORM_GAIN, MAX_NORM_GAIN)
}

function decodeAudioDataCompat(audioCtx, arrayBuffer) {
  return new Promise((resolve, reject) => {
    try {
      const maybe = audioCtx.decodeAudioData(arrayBuffer, resolve, reject)
      if (maybe && typeof maybe.then === 'function') maybe.then(resolve, reject)
    } catch (err) {
      reject(err)
    }
  })
}

export function createAudioEngine(options = {}) {
  const config = {
    manifestUrl: 'assets/audio/audio_manifest.json',
    maxVoices: 56,
    hardVoiceHeadroom: 24,
    maxSpatialVoices: 28,
    decodeConcurrency: 6,
    preloadConcurrency: 4,
    ...options
  }

  let ctx = null
  let masterGain = null
  let preMaster = null
  let limiter = null
  let sfxBus = null
  let bgmBus = null
  let bgmDuck = null
  let ambientBus = null
  let ambientDuck = null

  const volumes = { master: 0.85, sfx: 1.0, bgm: 0.5, ambient: 0.45 }
  const banks = new Map()
  const bankIndex = new Map()
  let manifest = null
  let weaponDefs = null
  let skillDefs = null
  let bgmDefs = null
  let ambientCfg = null

  let activeBgmState = 'explore'
  let activeBgmNode = null
  let lastWeaponId = 'weapon_primary'

  const ambient = {
    started: false,
    state: 'normal',
    beds: new Map(),
    pending: [],
    nextThunderAt: 0
  }

  const stats = {
    loaded: 0,
    failed: [],
    plays: 0,
    shots: 0,
    voices: 0,
    spatialVoices: 0,
    peakVoices: 0,
    droppedVoices: 0,
    bgmSwitches: 0
  }

  // ---------------------------------------------------------------- context

  function ensureContext() {
    if (ctx) {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().catch(() => {})
      }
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

    limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -3
    limiter.knee.value = 6
    limiter.ratio.value = 10
    limiter.attack.value = 0.003
    limiter.release.value = 0.14

    masterGain = ctx.createGain()
    masterGain.gain.value = volumes.master

    preMaster = ctx.createGain()
    preMaster.gain.value = 1

    sfxBus = ctx.createGain()
    sfxBus.gain.value = volumes.sfx

    bgmBus = ctx.createGain()
    bgmBus.gain.value = volumes.bgm
    bgmDuck = ctx.createGain()
    bgmDuck.gain.value = 1

    ambientBus = ctx.createGain()
    ambientBus.gain.value = volumes.ambient
    ambientDuck = ctx.createGain()
    ambientDuck.gain.value = 1

    sfxBus.connect(preMaster)
    bgmBus.connect(bgmDuck)
    bgmDuck.connect(preMaster)
    ambientBus.connect(ambientDuck)
    ambientDuck.connect(preMaster)
    preMaster.connect(limiter)
    limiter.connect(masterGain)
    masterGain.connect(ctx.destination)

    return ctx
  }

  function unlock() {
    const audioCtx = ensureContext()
    if (audioCtx && audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
      audioCtx.resume().catch(() => {})
    }
    return audioCtx
  }

  // ---------------------------------------------------------------- loading

  async function decodePath(audioCtx, path, targetRmsDb) {
    try {
      const res = await fetch(resolveAudioUrl(path), { cache: 'force-cache' })
      if (!res.ok) {
        stats.failed.push(`${path} HTTP ${res.status}`)
        return null
      }
      const arr = await res.arrayBuffer()
      const buffer = await decodeAudioDataCompat(audioCtx, arr)
      const { rmsDb, peakDb } = measureBuffer(buffer)
      return {
        buffer,
        path,
        rmsDb: Math.round(rmsDb * 100) / 100,
        peakDb: Math.round(peakDb * 100) / 100,
        normGain: computeNormGain(rmsDb, peakDb, targetRmsDb)
      }
    } catch (err) {
      stats.failed.push(`${path} ${(err && err.message) || err}`)
      return null
    }
  }

  async function runPool(tasks, limit) {
    const results = new Array(tasks.length)
    let cursor = 0
    const workers = new Array(Math.min(limit, tasks.length)).fill(0).map(async () => {
      while (cursor < tasks.length) {
        const idx = cursor++
        results[idx] = await tasks[idx]()
      }
    })
    await Promise.all(workers)
    return results
  }

  function getOrCreateBank(key, cfg) {
    let bank = banks.get(key)
    if (!bank) {
      bank = { key, cfg: cfg || { gain: 1, pitchJitter: 0.04, targetRmsDb: DEFAULT_TARGET_RMS_DB }, entries: [], lastIndex: -1, cursor: 0, promise: null }
      banks.set(key, bank)
    } else if (cfg) {
      bank.cfg = cfg
    }
    return bank
  }

  /** 按需加载单个 bank（并发去重）。 */
  async function ensureBank(key) {
    const audioCtx = ensureContext()
    if (!audioCtx) return null
    const existing = banks.get(key)
    if (existing && existing.entries.length) return existing
    if (existing && existing.promise) return existing.promise
    const def = bankIndex.get(key)
    if (!def) return null
    const bank = getOrCreateBank(key, def)
    bank.promise = (async () => {
      const target = def.targetRmsDb ?? DEFAULT_TARGET_RMS_DB
      const decoded = await runPool(
        (def.paths || []).map(path => () => decodePath(audioCtx, path, target)),
        config.decodeConcurrency
      )
      for (const entry of decoded) if (entry) bank.entries.push(entry)
      stats.loaded += bank.entries.length
      bank.promise = null
      return bank
    })()
    return bank.promise
  }

  function lazyLoad(key, onReady) {
    const def = bankIndex.get(key)
    if (!def) return
    ensureBank(key)
      .then(bank => {
        if (bank && bank.entries.length && typeof onReady === 'function') onReady(bank)
      })
      .catch(() => {})
  }

  /** 兼容旧接口：显式 URL 列表装载一个 bank。 */
  async function loadBank(eventKey, urls = []) {
    const audioCtx = ensureContext()
    if (!audioCtx) return 0
    const bank = getOrCreateBank(eventKey, null)
    const decoded = await runPool(
      urls.map(url => () => decodePath(audioCtx, url, bank.cfg.targetRmsDb ?? DEFAULT_TARGET_RMS_DB)),
      config.decodeConcurrency
    )
    for (const entry of decoded) if (entry) bank.entries.push(entry)
    stats.loaded += decoded.filter(Boolean).length
    return bank.entries.length
  }

  /** 读取 audio_manifest.json，建立 bank 索引并预载 preloadBanks。 */
  async function loadManifest(relPath = config.manifestUrl, { preload = true } = {}) {
    const audioCtx = ensureContext()
    if (!audioCtx) return { ok: false, reason: 'no-audio-context' }
    let data = null
    try {
      const res = await fetch(resolveAudioUrl(relPath), { cache: 'no-store' })
      if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` }
      data = await res.json()
    } catch (err) {
      return { ok: false, reason: (err && err.message) || String(err) }
    }

    manifest = data
    bankIndex.clear()
    for (const [key, ev] of Object.entries(data.events || {})) {
      bankIndex.set(key, {
        key,
        paths: ev.tracks || [],
        gain: ev.gain ?? 1,
        pitchJitter: ev.pitchJitter ?? 0.04,
        spatial: Boolean(ev.spatial),
        loop: Boolean(ev.loop),
        targetRmsDb: ev.targetRmsDb ?? DEFAULT_TARGET_RMS_DB,
        layer: ev.layer || null
      })
    }
    weaponDefs = data.weapons || null
    skillDefs = data.skills || null
    bgmDefs = data.bgm || null
    ambientCfg = data.ambient || null

    if (preload) {
      const preloadBanks = (data.loadout && data.loadout.preloadBanks) || []
      await runPool(preloadBanks.map(key => () => ensureBank(key)), config.preloadConcurrency)
    }

    return {
      ok: true,
      banks: banks.size,
      loaded: stats.loaded,
      failed: stats.failed.length,
      preloadedBanks: (data.loadout && data.loadout.preloadBanks && data.loadout.preloadBanks.length) || 0
    }
  }

  // ---------------------------------------------------------------- playback

  function pickEntry(bank) {
    const n = bank.entries.length
    if (!n) return null
    if (n === 1) return bank.entries[0]
    let idx = Math.floor(Math.random() * n)
    if (idx === bank.lastIndex) idx = (idx + 1 + Math.floor(Math.random() * (n - 1))) % n
    bank.lastIndex = idx
    bank.cursor = (bank.cursor + 1) % n
    return bank.entries[idx]
  }

  function setPannerPosition(panner, position) {
    if (!panner || !position) return
    if (panner.positionX) {
      panner.positionX.value = position.x
      panner.positionY.value = position.y
      panner.positionZ.value = position.z
    } else if (typeof panner.setPosition === 'function') {
      panner.setPosition(position.x, position.y, position.z)
    }
  }

  function stopNode(node, fade = 0.05) {
    if (!node || !node.src || !ctx) return
    const now = ctx.currentTime
    try {
      node.gain.gain.cancelScheduledValues(now)
      node.gain.gain.setValueAtTime(node.gain.gain.value, now)
      node.gain.gain.linearRampToValueAtTime(0.0001, now + fade)
      node.src.stop(now + fade + 0.02)
    } catch {
      // 已停止的节点忽略
    }
  }

  function playEntry(entry, opts = {}) {
    const audioCtx = ensureContext()
    if (!audioCtx || !entry || !entry.buffer) return null
    const {
      bus = sfxBus,
      gain = 1,
      pitchJitter = 0.04,
      filterJitter = 0,
      position = null,
      loop = false,
      playbackRate = 1,
      cfg = null,
      fadeIn = 0,
      fadeOut = 0,
      duration = null,
      priority = 1,
      when = 0
    } = opts

    const wantSpatial = Boolean(position)
    // 常规事件在 maxVoices 处丢弃；高优先级（武器层/爆炸/UI）可越过软上限，但受硬上限保护
    if (stats.voices >= config.maxVoices + config.hardVoiceHeadroom) {
      stats.droppedVoices++
      return null
    }
    if (stats.voices >= config.maxVoices && priority < 2) {
      stats.droppedVoices++
      return null
    }
    if (wantSpatial && stats.spatialVoices >= config.maxSpatialVoices && priority < 2) {
      stats.droppedVoices++
      return null
    }

    const src = audioCtx.createBufferSource()
    src.buffer = entry.buffer
    src.loop = Boolean(loop)
    const rate = playbackRate * (pitchJitter > 0 ? 1 + (Math.random() * 2 - 1) * pitchJitter : 1)
    src.playbackRate.value = clamp(rate, 0.5, 2)

    const gainNode = audioCtx.createGain()
    const finalGain = gain * (entry.normGain || 1)
    const now = audioCtx.currentTime
    if (fadeIn > 0) {
      gainNode.gain.setValueAtTime(0.0001, now)
      gainNode.gain.linearRampToValueAtTime(finalGain, now + fadeIn)
    } else {
      gainNode.gain.value = finalGain
    }

    let tail = src
    if (filterJitter > 0) {
      const shelf = audioCtx.createBiquadFilter()
      shelf.type = 'highshelf'
      shelf.frequency.value = 3200
      shelf.gain.value = (Math.random() * 2 - 1) * filterJitter * 40
      src.connect(shelf)
      tail = shelf
    }
    tail.connect(gainNode)

    let panner = null
    if (wantSpatial) {
      panner = audioCtx.createPanner()
      panner.panningModel = 'HRTF'
      panner.distanceModel = 'inverse'
      panner.refDistance = (cfg && cfg.refDistance) || 3
      panner.maxDistance = (cfg && cfg.maxDistance) || 70
      panner.rolloffFactor = (cfg && cfg.rolloffFactor) || 1.15
      setPannerPosition(panner, position)
      gainNode.connect(panner)
      panner.connect(bus)
      stats.spatialVoices++
    } else {
      gainNode.connect(bus)
    }

    stats.voices++
    stats.plays++
    if (stats.voices > stats.peakVoices) stats.peakVoices = stats.voices

    src.onended = () => {
      stats.voices = Math.max(0, stats.voices - 1)
      if (panner) stats.spatialVoices = Math.max(0, stats.spatialVoices - 1)
      try {
        src.disconnect()
        gainNode.disconnect()
        if (panner) panner.disconnect()
      } catch {
        // ignore
      }
    }

    const startAt = now + (when > 0 ? when : 0)
    src.start(startAt)
    if (duration && duration > 0) {
      try {
        src.stop(startAt + duration)
      } catch {
        // ignore
      }
    }
    if (fadeOut > 0 && duration && duration > fadeOut) {
      gainNode.gain.setValueAtTime(finalGain, startAt + duration - fadeOut)
      gainNode.gain.linearRampToValueAtTime(0.0001, startAt + duration)
    }

    return { src, gain: gainNode, panner, stop: fade => stopNode({ src, gain: gainNode }, fade) }
  }

  /** 兼容旧接口：直接播放一个 AudioBuffer。 */
  function playBufferNode(buffer, opts = {}) {
    const entry = buffer && buffer.__entry ? buffer.__entry : { buffer, normGain: 1, path: 'buffer' }
    return playEntry(entry, opts)
  }

  function playBank(bankKey, opts = {}) {
    const bank = banks.get(bankKey)
    if (!bank || !bank.entries.length) {
      lazyLoad(bankKey, loaded => {
        const entry = pickEntry(loaded)
        if (entry) playEntry(entry, { ...opts, cfg: loaded.cfg })
      })
      return null
    }
    const entry = pickEntry(bank)
    if (!entry) return null
    const cfg = bank.cfg || {}
    return playEntry(entry, {
      bus: opts.bus || sfxBus,
      gain: (opts.gain ?? 1) * (cfg.gain ?? 1),
      pitchJitter: opts.pitchJitter ?? cfg.pitchJitter ?? 0.04,
      filterJitter: opts.filterJitter ?? 0,
      position: opts.position ?? null,
      loop: opts.loop ?? cfg.loop ?? false,
      playbackRate: opts.playbackRate ?? 1,
      fadeIn: opts.fadeIn ?? 0,
      fadeOut: opts.fadeOut ?? 0,
      duration: opts.duration ?? null,
      priority: opts.priority ?? 1,
      when: opts.when ?? 0,
      cfg
    })
  }

  // ---------------------------------------------------------------- weapons

  function resolveWeaponDef(prefix) {
    if (!weaponDefs) return null
    if (weaponDefs[prefix]) return weaponDefs[prefix]
    const base = String(prefix).replace(/_(overcharge|crit|charged)$/, '')
    if (weaponDefs[base]) return weaponDefs[base]
    const candidates = Object.keys(weaponDefs).filter(k => String(prefix).startsWith(k)).sort((a, b) => b.length - a.length)
    return candidates.length ? weaponDefs[candidates[0]] : null
  }

  /**
   * 枪械四层叠音：瞬态 + 低频冲击 + 中频主体 + 空间尾音（+ 题材附加层）。
   * 返回实际播放的层数。
   */
  function playWeaponFire({ weaponPrefix = 'weapon_primary', position = null, gainScale = 1 } = {}) {
    if (!ensureContext()) return 0
    const def = resolveWeaponDef(weaponPrefix)
    let layers = def && Array.isArray(def.layers) ? def.layers : null
    if (!layers) {
      const defaults = [0.85, 1.0, 0.9, 0.55]
      layers = ['transient', 'punch', 'body', 'tail'].map((layer, i) => ({
        bank: `${weaponPrefix}_${layer}`,
        gain: defaults[i],
        filterJitter: i >= 2 ? 0.06 : 0
      }))
    }
    lastWeaponId = (def && def.fallbackWeapon) || String(weaponPrefix).replace(/_(overcharge|crit|charged)$/, '')

    let played = 0
    for (const layer of layers) {
      const bank = banks.get(layer.bank)
      if (!bank || !bank.entries.length) {
        lazyLoad(layer.bank)
        continue
      }
      const entry = pickEntry(bank)
      if (!entry) continue
      const cfg = bank.cfg || {}
      const node = playEntry(entry, {
        bus: sfxBus,
        gain: (layer.gain ?? 1) * (cfg.gain ?? 1) * gainScale,
        pitchJitter: cfg.pitchJitter ?? 0.04,
        filterJitter: layer.filterJitter ?? 0,
        position,
        cfg,
        priority: 2
      })
      if (node) played++
    }
    stats.shots++
    return played
  }

  function resolveAlias(eventKey) {
    if (eventKey === 'weapon_reload') {
      return lastWeaponId === 'weapon_secondary' ? 'weapon_secondary_reload' : 'weapon_reload'
    }
    return eventKey
  }

  /** 通用事件播放；传入 position 时走 HRTF 3D 空间化。 */
  function playSpatialSfx(eventKey, position = null, gain = 0.9, opts = {}) {
    if (!ensureContext()) return null
    const key = resolveAlias(eventKey)
    if (eventKey === 'melee_swing' && opts.arc !== false) {
      // ARC-BLADE 电弧割刀：刀身挥砍叠加电弧瞬态
      playBank('arc_zap', { gain: gain * 0.55, priority: 2 })
    }
    return playBank(key, { gain, position, ...opts })
  }

  function duckBgm(depth = 0.3, recover = 0.9) {
    if (!ctx || !bgmDuck) return
    const now = ctx.currentTime
    const g = bgmDuck.gain
    g.cancelScheduledValues(now)
    g.setValueAtTime(g.value, now)
    g.linearRampToValueAtTime(clamp(depth, 0.05, 1), now + 0.05)
    g.linearRampToValueAtTime(1, now + recover)
  }

  function duckAmbient(depth = 0.6, recover = 0.6) {
    if (!ctx || !ambientDuck) return
    const now = ctx.currentTime
    const g = ambientDuck.gain
    g.cancelScheduledValues(now)
    g.setValueAtTime(g.value, now)
    g.linearRampToValueAtTime(clamp(depth, 0.05, 1), now + 0.06)
    g.linearRampToValueAtTime(1, now + recover)
  }

  /** 爆炸 / 技能落点：空间化爆炸 + 侧链闪避 BGM 与环境床。 */
  function playExplosion(position, gain = 1.0, opts = {}) {
    if (!ensureContext()) return null
    const kind = opts.kind || null
    const skill = kind && skillDefs ? skillDefs[kind] : null
    const bankKeys = (skill && skill.banks) || ['explosion']
    let first = null
    for (const key of bankKeys) {
      const node = playBank(key, {
        gain: key === 'explosion' ? gain : gain * 0.7,
        position,
        priority: 2
      })
      if (!first) first = node
    }
    duckBgm((skill && skill.duck) ?? 0.3, 0.9)
    duckAmbient(0.6, 0.6)
    return first
  }

  function playSkill(kind, position, gain = 1.0) {
    return playExplosion(position, gain, { kind })
  }

  function playFootstep(material = 'metal', position = null, gain = 0.6) {
    const key = material === 'wet' || material === 'water'
      ? 'footstep_wet'
      : material === 'concrete'
        ? 'footstep_concrete'
        : material === 'crystal'
          ? 'footstep_crystal'
          : 'footstep_metal'
    return playBank(key, { gain, position })
  }

  function playUi(kind = 'click', gain = 0.7) {
    const map = {
      click: 'ui_click',
      hover: 'ui_hover',
      confirm: 'ui_confirm',
      back: 'ui_back',
      alert: 'ui_alert',
      objective: 'objective',
      kill: 'kill_confirm',
      pauseOpen: 'pause_open',
      pauseClose: 'pause_close',
      alarm: 'alarm_buzzer',
      nuclear: 'alarm_nuclear'
    }
    return playBank(map[kind] || 'ui_click', { gain, priority: 2 })
  }

  /** 3D 循环声源（蜂群 / Boss 持续音），返回可更新位置与音量的句柄。 */
  function playLoop3D(bankKey, position, gain = 0.8) {
    if (!ensureContext()) return null
    const bank = banks.get(bankKey)
    if (!bank || !bank.entries.length) {
      lazyLoad(bankKey)
      return null
    }
    const entry = pickEntry(bank)
    const node = playEntry(entry, {
      bus: sfxBus,
      gain,
      loop: true,
      position,
      cfg: bank.cfg,
      pitchJitter: bank.cfg?.pitchJitter ?? 0.03,
      fadeIn: 0.25,
      priority: 2
    })
    if (!node) return null
    return {
      setPosition(p) {
        setPannerPosition(node.panner, p)
      },
      setGain(g) {
        if (ctx) node.gain.gain.setTargetAtTime(clamp(Number(g) || 0, 0, 4), ctx.currentTime, 0.05)
      },
      stop(fade = 0.3) {
        node.stop(fade)
      }
    }
  }

  // ---------------------------------------------------------------- ambient

  function applyAmbientState(fade = 1.5) {
    if (!ctx) return
    const now = ctx.currentTime
    for (const item of ambient.beds.values()) {
      const bed = item.bed
      const active = bed.state === 'always' || bed.state === ambient.state
      const target = active ? bed.gain : 0
      if (!item.node) continue
      const g = item.node.gain.gain
      g.cancelScheduledValues(now)
      g.setValueAtTime(g.value, now)
      g.linearRampToValueAtTime(Math.max(0.0001, target), now + fade)
    }
  }

  function startBed(bed) {
    const bank = banks.get(bed.bank)
    if (!bank || !bank.entries.length) {
      lazyLoad(bed.bank)
      return false
    }
    const entry = bank.entries[0]
    const active = bed.state === 'always' || bed.state === ambient.state
    const node = playEntry(entry, {
      bus: ambientBus,
      gain: active ? bed.gain : 0.0001,
      loop: true,
      pitchJitter: 0,
      cfg: bank.cfg,
      fadeIn: 1.2,
      priority: 1
    })
    if (!node) return false
    ambient.beds.set(bed.bank, { bed, node })
    return true
  }

  /** 启动环境床（暴雨 / 厂房低频 / 核堆嗡鸣 / 警报）+ 随机远雷。 */
  function startAmbient(eventKey = null) {
    if (!ensureContext()) return
    if (eventKey) {
      // 兼容旧接口：显式指定单个环境 bank
      const bank = banks.get(eventKey)
      if (bank && bank.entries.length && !ambient.beds.has(eventKey)) {
        startBed({ bank: eventKey, gain: 0.5, state: 'always' })
      } else if (!bank) {
        lazyLoad(eventKey)
      }
      return
    }
    if (ambient.started) return
    ambient.started = true
    const beds = (ambientCfg && ambientCfg.beds) || [{ bank: 'ambience_rain', gain: 0.5, state: 'always' }]
    for (const bed of beds) {
      if (!startBed(bed)) ambient.pending.push(bed)
    }
    applyAmbientState()
  }

  function stopAmbient(fade = 0.8) {
    for (const item of ambient.beds.values()) {
      if (item.node) item.node.stop(fade)
    }
    ambient.beds.clear()
    ambient.pending = []
    ambient.started = false
  }

  function setAmbientState(state = 'normal') {
    ambient.state = state === 'critical' ? 'critical' : 'normal'
    applyAmbientState()
  }

  /** 环境床懒加载重试 + 随机远雷调度（update 与 updateListener 共用）。 */
  function tickAmbient() {
    if (ambient.pending.length) {
      const stillPending = []
      for (const bed of ambient.pending) {
        if (!startBed(bed)) stillPending.push(bed)
      }
      ambient.pending = stillPending
      applyAmbientState(0.5)
    }
    scheduleAmbientOneShots()
  }

  function scheduleAmbientOneShots() {
    if (!ctx || !ambient.started || !ambientCfg || !Array.isArray(ambientCfg.randomOneShots)) return
    const now = ctx.currentTime
    for (const shot of ambientCfg.randomOneShots) {
      if (!ambient.nextThunderAt) {
        ambient.nextThunderAt = now + randRange(shot.minIntervalSec || 15, shot.maxIntervalSec || 40)
        continue
      }
      if (now >= ambient.nextThunderAt) {
        playBank(shot.bank, { gain: (shot.gain ?? 0.6) * randRange(0.7, 1.0), bus: ambientBus })
        ambient.nextThunderAt = now + randRange(shot.minIntervalSec || 15, shot.maxIntervalSec || 40)
      }
    }
  }

  // ---------------------------------------------------------------- bgm

  function startBgmNode(def, fadeSec) {
    if (!ctx) return
    const bank = banks.get(def.bank)
    if (!bank || !bank.entries.length) {
      lazyLoad(def.bank, () => {
        if (activeBgmState === def.state) startBgmNode(def, fadeSec)
      })
      return
    }
    const now = ctx.currentTime
    if (activeBgmNode) {
      const old = activeBgmNode
      try {
        old.gain.gain.cancelScheduledValues(now)
        old.gain.gain.setValueAtTime(old.gain.gain.value, now)
        old.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec)
        old.src.stop(now + fadeSec + 0.05)
      } catch {
        // ignore
      }
      activeBgmNode = null
    }
    const entry = bank.entries[0]
    const node = playEntry(entry, {
      bus: bgmBus,
      gain: 0.0001,
      loop: Boolean(def.loop),
      pitchJitter: 0,
      cfg: bank.cfg,
      priority: 2
    })
    if (node) {
      node.gain.gain.setValueAtTime(0.0001, now)
      node.gain.gain.linearRampToValueAtTime(def.gain ?? 1, now + fadeSec)
      activeBgmNode = node
      stats.bgmSwitches++
    }
  }

  /** 动态战斗配乐状态机：explore → alert → combat → boss → victory / defeat。 */
  function setCombatMusicState(nextState, fadeSec = 0.8) {
    if (!BGM_STATES.includes(nextState)) return
    if (nextState === activeBgmState && activeBgmNode) return
    activeBgmState = nextState
    if (!ensureContext()) return
    const def = (bgmDefs && bgmDefs[nextState]) || {
      state: nextState,
      bank: `bgm_${nextState}`,
      loop: !['victory', 'defeat'].includes(nextState),
      gain: 1
    }
    startBgmNode({ ...def, state: nextState }, Math.max(0.05, fadeSec))
  }

  function stopMusic(fadeSec = 0.6) {
    if (!ctx || !activeBgmNode) return
    const now = ctx.currentTime
    const old = activeBgmNode
    try {
      old.gain.gain.cancelScheduledValues(now)
      old.gain.gain.setValueAtTime(old.gain.gain.value, now)
      old.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec)
      old.src.stop(now + fadeSec + 0.05)
    } catch {
      // ignore
    }
    activeBgmNode = null
  }

  // ---------------------------------------------------------------- volume

  function applyVolume(node, value) {
    if (!ctx || !node) return
    node.gain.setTargetAtTime(value, ctx.currentTime, 0.02)
  }

  function setMasterVolume(v) {
    volumes.master = clamp01(v)
    applyVolume(masterGain, volumes.master)
    return volumes.master
  }

  function setSfxVolume(v) {
    volumes.sfx = clamp01(v)
    applyVolume(sfxBus, volumes.sfx)
    return volumes.sfx
  }

  function setBgmVolume(v) {
    volumes.bgm = clamp01(v)
    applyVolume(bgmBus, volumes.bgm)
    return volumes.bgm
  }

  function setAmbientVolume(v) {
    volumes.ambient = clamp01(v)
    applyVolume(ambientBus, volumes.ambient)
    return volumes.ambient
  }

  function getVolumes() {
    return { ...volumes }
  }

  // ---------------------------------------------------------------- listener / frame

  function updateListener(position, forward, up) {
    if (!ctx || !ctx.listener || !position) return
    const l = ctx.listener
    if (l.positionX) {
      l.positionX.value = position.x
      l.positionY.value = position.y
      l.positionZ.value = position.z
      if (forward) {
        l.forwardX.value = forward.x
        l.forwardY.value = forward.y
        l.forwardZ.value = forward.z
      }
      if (up) {
        l.upX.value = up.x
        l.upY.value = up.y
        l.upZ.value = up.z
      }
    } else if (typeof l.setPosition === 'function') {
      l.setPosition(position.x, position.y, position.z)
      if (forward && up && typeof l.setOrientation === 'function') {
        l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z)
      }
    }
    tickAmbient()
  }

  /** 每帧调用（可选）：驱动环境随机音与懒加载环境床。 */
  function update() {
    tickAmbient()
  }

  function getAudit() {
    return {
      contextState: ctx ? ctx.state : 'uninitialized',
      sampleRate: ctx ? ctx.sampleRate : null,
      manifestLoaded: Boolean(manifest),
      bankCount: banks.size,
      readyBankCount: [...banks.values()].filter(b => b.entries.length).length,
      loadedTrackCount: stats.loaded,
      failedCount: stats.failed.length,
      failedTracks: stats.failed.slice(0, 12),
      preloadBanks: (manifest && manifest.loadout && manifest.loadout.preloadBanks && manifest.loadout.preloadBanks.length) || 0,
      activeBgmState,
      bgmPlaying: Boolean(activeBgmNode),
      bgmSwitches: stats.bgmSwitches,
      hrtfEnabled: true,
      spatialVoices: stats.spatialVoices,
      voices: stats.voices,
      peakVoices: stats.peakVoices,
      droppedVoices: stats.droppedVoices,
      plays: stats.plays,
      shots: stats.shots,
      volumes: { ...volumes },
      ambientStarted: ambient.started,
      ambientState: ambient.state,
      ambientBeds: ambient.beds.size
    }
  }

  /** QA 专用：暴露输出节点用于 AnalyserNode 实测信号（不要用于游戏逻辑）。 */
  function getDebugNodes() {
    if (!ctx) return null
    return { ctx, masterGain, sfxBus, bgmBus, bgmDuck, ambientBus, ambientDuck }
  }

  function dispose() {
    stopMusic(0.05)
    stopAmbient(0.05)
    for (const bank of banks.values()) bank.entries.length = 0
    banks.clear()
    bankIndex.clear()
    if (ctx) {
      ctx.close().catch(() => {})
      ctx = null
    }
    manifest = null
    weaponDefs = null
    skillDefs = null
    bgmDefs = null
    ambientCfg = null
  }

  return {
    ensureContext,
    unlock,
    loadBank,
    loadManifest,
    ensureBank,
    playWeaponFire,
    playSpatialSfx,
    playExplosion,
    playSkill,
    playFootstep,
    playUi,
    playLoop3D,
    playBufferNode,
    startAmbient,
    stopAmbient,
    setAmbientState,
    setCombatMusicState,
    stopMusic,
    setMasterVolume,
    setSfxVolume,
    setBgmVolume,
    setAmbientVolume,
    getVolumes,
    updateListener,
    update,
    getAudit,
    getDebugNodes,
    dispose
  }
}
