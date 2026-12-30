/**
 * S07 · WebAudio 分层立体混音引擎（深井涡轮 · TURBINE HOLD）
 *
 * 全部接线由 `assets/audio/audio_manifest.json` 的 `engine.*` 驱动（零硬编码音轨 id）：
 *   - 枪械四层叠音（瞬态机械 + 低频冲击 + 中频主体 + 空间尾音）+ 点缀层（电弧 / 磁轨放电 / 回膛），
 *     3–5 变体轮询 + ±4% 音高与滤波微抖，tail 层按 minIntervalMs 节流防 660RPM 浑浊；
 *   - 敌方火力 / 爆炸 / 机甲脚步 / 蒸汽喷发 / 金属呻吟等 3D 事件走 HRTF PannerNode
 *     （一次性事件共用固定 24 个 panner 池，持续循环独占 16 个长驻 panner，零逐帧分配）；
 *   - 动态战斗配乐状态机（explore → alert → combat → boss → boss_final → victory / defeat），
 *     等功率（sin/cos）交叉淡化 + 战斗强度低通（900Hz–18kHz）；
 *   - 爆炸 / 受击侧链闪避（bgm + ambient）、程序化大厅卷积混响（无外部 IR 素材）、响度安全限幅；
 *   - 清单加载 + 按 `tracks[].group` 前缀分组预解码（避免 53MB 音频一次性全量解码进内存）+ QA 遥测 getAudit()。
 *
 * 与 init-workspace 模板的差异（模板按 `track.event || track.role` 分组，无法表达四层结构与空间池）：
 *   - `loadBank(eventKey, urls)` → `preload({ ids, prefixes, onProgress })`（manifest 驱动）
 *   - `playSpatialSfx(eventKey, position, gain)` / `playExplosion(position, gain)` / `updateListener()`
 *     保留为 `play()` / `setListener()` 的兼容别名
 *   - 新增 `play()`（含 composite 复合事件）、`startLoop()`、`setCombatIntensity()`、`duck()`、`setVolumes()`、`unlock()`
 *
 * 性能约定：帧循环内只允许调用 `setListener()` / `handle.setPosition()` / `handle.setGain()` / `setCombatIntensity()`，
 * 这些路径零对象分配；一次性音效按需创建 BufferSource（WebAudio 规范要求），panner 复用固定池。
 */

import { resolveProjectUrl } from '../scene/asset_loader.js'

export const BGM_STATES = Object.freeze(['explore', 'alert', 'combat', 'boss', 'boss_final', 'victory', 'defeat'])

const DEFAULT_SPATIAL = Object.freeze({ refDistance: 3, maxDistance: 70, rolloffFactor: 1.15, pannerPool: 24, loopPannerPool: 16 })
const BUS_FALLBACK = Object.freeze({ sfx: 1, bgm: 0.5, ambient: 0.6, ui: 0.8 })
const VOLUME_KEYS = Object.freeze(['master', 'sfx', 'bgm', 'ambient', 'ui'])

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)
const dbToGain = db => (Number.isFinite(db) && db !== 0 ? Math.pow(10, db / 20) : 1)

/** 复用的坐标暂存（避免 play / setPosition 路径分配对象） */
const scratchPos = { x: 0, y: 0, z: 0 }
function normPos(p) {
  if (!p) return null
  if (Array.isArray(p)) {
    scratchPos.x = p[0] || 0
    scratchPos.y = p[1] || 0
    scratchPos.z = p[2] || 0
    return scratchPos
  }
  return p
}

/**
 * 程序化大厅脉冲响应：16m 净高混凝土 + 钢构空间的 2.6s 衰减尾音。
 * 确定性伪随机（每次启动音色一致），含 4 组早期反射与随时间收紧的高频阻尼。
 */
function buildHallImpulse(ctx, { decaySec = 2.6, preDelayMs = 18, damping = 0.35 } = {}) {
  const sr = ctx.sampleRate
  const pre = Math.max(0, Math.floor((sr * preDelayMs) / 1000))
  const len = Math.max(64, pre + Math.floor(sr * decaySec))
  const ir = ctx.createBuffer(2, len, sr)
  const taps = [
    [0.011, 0.8],
    [0.023, 0.65],
    [0.037, 0.5],
    [0.053, 0.4],
    [0.071, 0.3],
    [0.097, 0.22]
  ]
  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch)
    let seed = 0x2f6e2b1 + ch * 0x9e3779b9
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 2147483648 - 1
    }
    let lp = 0
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / sr
      const env = Math.pow(10, (-3 * t) / decaySec)
      const k = clamp(1 - damping * (t / decaySec), 0.06, 1)
      lp += (rnd() * env - lp) * k
      data[i] = lp
    }
    // 早期反射（左右声道错开 0.4ms 形成宽度）
    for (const [sec, gain] of taps) {
      const idx = pre + Math.floor(sr * (sec + ch * 0.0004))
      if (idx < len) data[idx] += gain * (ch === 0 ? 1 : -1) * 0.9
    }
  }
  return ir
}

export function createAudioEngine({
  manifestUrl = 'assets/audio/audio_manifest.json',
  context = null,
  resolveUrl = resolveProjectUrl,
  fetchImpl = null,
  buffers = null,
  maxVoices = 96,
  preloadConcurrency = 6
} = {}) {
  let ctx = context || null
  let ownsContext = !context
  let isOffline = false
  let nodes = null
  let manifest = null
  let cfg = null
  let spatialCfg = { ...DEFAULT_SPATIAL }
  let panners = []
  let loopPanners = []
  let ambientVoices = []
  let bgmVoice = null
  let desiredBgm = null
  let activeBgmState = null
  let bgmIntensity = 1
  let lastWeaponDuckAt = -1e9
  let disposed = false

  const trackById = new Map()
  const ownsBuffers = !(buffers instanceof Map)
  const bufferById = ownsBuffers ? new Map() : buffers
  const decodeJobs = new Map()
  const decodeErrors = []
  const eventState = new Map()
  const weaponState = new Map()
  const unknownKeys = []
  const listener = { x: 0, y: 0, z: 0 }
  const userVolume = { master: 1, sfx: 1, bgm: 1, ambient: 1, ui: 1 }
  const stats = {
    started: 0,
    dropped: 0,
    stolen: 0,
    throttled: 0,
    deferred: 0,
    skippedSuspended: 0,
    activeVoices: 0,
    peakVoices: 0,
    ducks: 0,
    bgmChanges: 0,
    loopsStarted: 0
  }

  const doFetch = fetchImpl || (typeof fetch === 'function' ? (...args) => fetch(...args) : null)

  // ---------------------------------------------------------------- 基础设施

  function markContextKind() {
    isOffline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext
  }

  /** 播放前置：上下文与混音图就绪（必要时惰性创建） */
  function ready() {
    if (disposed) return false
    if (!ctx || !nodes) ensureContext()
    return !!(ctx && nodes)
  }

  function noteUnknown(key) {
    if (unknownKeys.includes(key)) return
    unknownKeys.push(key)
    if (unknownKeys.length > 16) unknownKeys.shift()
  }

  function stateOf(map, key) {
    let st = map.get(key)
    if (!st) {
      st = { cursor: null, lastStart: -1e9, voices: [] }
      map.set(key, st)
    }
    return st
  }

  /** 3–5 变体轮询：首次随机起点，之后严格轮转（相邻两发必不重复） */
  function nextIndex(st, n) {
    if (n <= 1) return 0
    if (st.cursor == null) st.cursor = (Math.random() * n) | 0
    const i = st.cursor % n
    st.cursor = (i + 1) % n
    return i
  }

  function busNode(key) {
    return (nodes && nodes[key]) || (nodes && nodes.sfx) || null
  }

  function intensityToHz(v) {
    const range = (cfg && cfg.bgm && cfg.bgm.intensityLowpassHz) || [900, 18000]
    const lo = range[0] || 900
    const hi = range[1] || 18000
    return lo * Math.pow(hi / lo, clamp(v, 0, 1))
  }

  function distanceTo(pos) {
    const dx = pos.x - listener.x
    const dy = pos.y - listener.y
    const dz = pos.z - listener.z
    return Math.sqrt(dx * dx + dy * dy + dz * dz)
  }

  /** inverse 距离模型衰减系数（与 PannerNode 同参） */
  function distanceAtten(pos, ref) {
    const d = distanceTo(pos)
    const r = ref || spatialCfg.refDistance || 3
    const roll = spatialCfg.rolloffFactor ?? 1.15
    const max = spatialCfg.maxDistance ?? 70
    const dist = clamp(d, r, max)
    return r / (r + roll * (dist - r))
  }

  /** 空气吸收：距离越远高频滚降越明显（3D 纵深的关键）；约 22m 衰减一个倍频程量级 */
  function airAbsorptionHz(pos) {
    return clamp(22000 * Math.exp(-distanceTo(pos) / 22), 1600, 22000)
  }

  function setPannerPosition(panner, pos) {
    if (panner.positionX) {
      panner.positionX.value = pos.x
      panner.positionY.value = pos.y
      panner.positionZ.value = pos.z
    } else if (panner.setPosition) {
      panner.setPosition(pos.x, pos.y, pos.z)
    }
  }

  function createPanner(dest) {
    const node = ctx.createPanner()
    node.panningModel = 'HRTF'
    node.distanceModel = 'inverse'
    node.refDistance = spatialCfg.refDistance ?? 3
    node.maxDistance = spatialCfg.maxDistance ?? 70
    node.rolloffFactor = spatialCfg.rolloffFactor ?? 1.15
    node.connect(dest)
    return { node, busyUntil: -1, voice: null, loop: false }
  }

  function ensureContext() {
    if (disposed) return null
    if (ctx) {
      if (!nodes) buildGraph() // 注入的 context（OfflineAudioContext 验收 / 外部 AudioContext）首次使用时补建图
      if (!isOffline && ctx.state === 'suspended' && typeof ctx.resume === 'function') ctx.resume().catch(() => {})
      return ctx
    }
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!AudioCtx) return null
    try {
      ctx = new AudioCtx({ latencyHint: 'interactive' })
    } catch {
      ctx = new AudioCtx()
    }
    ownsContext = true
    buildGraph()
    return ctx
  }

  function buildGraph() {
    markContextKind()
    const mixer = (cfg && cfg.mixer) || {}
    const lim = mixer.limiter || {}

    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = lim.threshold ?? -3
    limiter.knee.value = lim.knee ?? 6
    limiter.ratio.value = lim.ratio ?? 10
    limiter.attack.value = lim.attack ?? 0.003
    limiter.release.value = lim.release ?? 0.14

    const master = ctx.createGain()
    master.gain.value = (mixer.master ?? 0.85) * userVolume.master

    const mkBus = key => {
      const g = ctx.createGain()
      g.gain.value = (mixer.buses && mixer.buses[key] != null ? mixer.buses[key] : BUS_FALLBACK[key]) * userVolume[key]
      return g
    }
    const sfx = mkBus('sfx')
    const bgm = mkBus('bgm')
    const ambient = mkBus('ambient')
    const ui = mkBus('ui')

    const bgmIn = ctx.createGain()
    const bgmFilter = ctx.createBiquadFilter()
    bgmFilter.type = 'lowpass'
    bgmFilter.Q.value = 0.7
    bgmFilter.frequency.value = intensityToHz(bgmIntensity)

    const duck = ctx.createGain()
    duck.gain.value = 1

    // 配乐动态 EQ（侧链频谱避让）：开火/爆炸时自动压低与枪声冲突的低中频段
    const duckEq = ctx.createBiquadFilter()
    const de = mixer.duckEq || {}
    duckEq.type = 'peaking'
    duckEq.frequency.value = de.frequency ?? 250
    duckEq.Q.value = de.Q ?? 0.8
    duckEq.gain.value = 0

    const reverbIn = ctx.createGain()
    const convolver = ctx.createConvolver()
    const reverbOut = ctx.createGain()
    const rv = mixer.reverb || {}
    reverbOut.gain.value = rv.enabled === false ? 0 : rv.wet ?? 0.2
    if (rv.enabled !== false) convolver.buffer = buildHallImpulse(ctx, rv)

    const spatialBus = ctx.createGain()

    sfx.connect(limiter)
    ui.connect(limiter)
    bgmIn.connect(bgmFilter)
    bgmFilter.connect(duckEq)
    duckEq.connect(bgm)
    bgm.connect(duck)
    ambient.connect(duck)
    duck.connect(limiter)
    reverbIn.connect(convolver)
    convolver.connect(reverbOut)
    reverbOut.connect(sfx)
    spatialBus.connect(sfx)
    limiter.connect(master)
    master.connect(ctx.destination)

    nodes = { master, limiter, sfx, bgm, ambient, ui, bgmIn, bgmFilter, duckEq, duck, reverbIn, convolver, reverbOut, spatialBus }

    panners = []
    const poolSize = clamp(spatialCfg.pannerPool ?? 24, 1, 64)
    for (let i = 0; i < poolSize; i++) panners.push(createPanner(spatialBus))
    loopPanners = []
  }

  /** 清单晚于图构建到达时，按最终配置同步总线 / 混响 / panner 池 */
  function syncGraphWithConfig() {
    if (!nodes || !ctx) return
    const mixer = (cfg && cfg.mixer) || {}
    nodes.master.gain.value = (mixer.master ?? 0.85) * userVolume.master
    for (const key of ['sfx', 'bgm', 'ambient', 'ui']) {
      const base = mixer.buses && mixer.buses[key] != null ? mixer.buses[key] : BUS_FALLBACK[key]
      nodes[key].gain.value = base * userVolume[key]
    }
    const rv = mixer.reverb || {}
    nodes.reverbOut.gain.value = rv.enabled === false ? 0 : rv.wet ?? 0.2
    if (rv.enabled !== false) nodes.convolver.buffer = buildHallImpulse(ctx, rv)
    const poolSize = clamp(spatialCfg.pannerPool ?? 24, 1, 64)
    if (poolSize !== panners.length && stats.activeVoices === 0 && loopPanners.length === 0) {
      for (const slot of panners) {
        try {
          slot.node.disconnect()
        } catch {}
      }
      panners = []
      for (let i = 0; i < poolSize; i++) panners.push(createPanner(nodes.spatialBus))
    }
  }

  // ---------------------------------------------------------------- 解码

  function ensureBuffer(id) {
    if (bufferById.has(id)) return Promise.resolve(bufferById.get(id))
    if (decodeJobs.has(id)) return decodeJobs.get(id)
    const track = trackById.get(id)
    if (!track || !ctx || !doFetch) return Promise.resolve(null)
    const job = (async () => {
      try {
        const res = await doFetch(resolveUrl(track.path))
        if (!res.ok) throw new Error('HTTP ' + res.status)
        const arr = await res.arrayBuffer()
        const buf = await ctx.decodeAudioData(arr)
        bufferById.set(id, buf)
        return buf
      } catch (err) {
        decodeErrors.push({ id, path: track.path, error: String((err && err.message) || err) })
        if (decodeErrors.length > 32) decodeErrors.shift()
        return null
      } finally {
        decodeJobs.delete(id)
      }
    })()
    decodeJobs.set(id, job)
    return job
  }

  /**
   * 分组预解码。prefixes 匹配 manifest 的 `tracks[].group` 前缀：
   *   'weapon:' | 'event:' | 'loop:' | 'ambient:' | 'bgm:'（也可用 'bgm:combat' 这类精确组）
   * 不传 ids / prefixes 时解码全部已接线音轨。
   */
  async function preload({ ids = null, prefixes = null, onProgress = null, concurrency = preloadConcurrency } = {}) {
    if (!trackById.size) return { requested: 0, decoded: 0, failed: 0 }
    if (!ensureContext()) return { requested: 0, decoded: 0, failed: 0 }
    const list = []
    const seen = new Set()
    const push = id => {
      if (!id || seen.has(id) || !trackById.has(id)) return
      seen.add(id)
      list.push(id)
    }
    if (Array.isArray(ids)) for (const id of ids) push(id)
    if (Array.isArray(prefixes)) {
      for (const t of trackById.values()) {
        const g = t.group || ''
        for (const p of prefixes) {
          if (g.startsWith(p)) {
            push(t.id)
            break
          }
        }
      }
    }
    if (!ids && !prefixes) for (const t of trackById.values()) if (t.wired) push(t.id)

    const total = list.length
    let cursor = 0
    let done = 0
    let decoded = 0
    let failed = 0
    const worker = async () => {
      while (cursor < total) {
        const id = list[cursor++]
        const buf = await ensureBuffer(id)
        if (buf) decoded++
        else failed++
        done++
        if (onProgress) onProgress(done, total, id)
      }
    }
    const workers = []
    const n = Math.max(1, Math.min(concurrency, total))
    for (let i = 0; i < n; i++) workers.push(worker())
    await Promise.all(workers)
    return { requested: total, decoded, failed }
  }

  async function loadManifest({ onProgress = null } = {}) {
    if (!doFetch) throw new Error('fetch 不可用，无法加载 audio_manifest.json')
    const res = await doFetch(resolveUrl(manifestUrl), { cache: 'no-store' })
    if (!res.ok) throw new Error('audio_manifest.json 加载失败：HTTP ' + res.status)
    const doc = await res.json()
    return applyManifest(doc, onProgress)
  }

  /** 直接注入清单对象（测试 / 内联清单场景） */
  function applyManifest(doc, onProgress = null) {
    manifest = doc || null
    cfg = (doc && doc.engine) || null
    trackById.clear()
    for (const t of (doc && doc.tracks) || []) if (t && t.id) trackById.set(t.id, t)
    const sp = (cfg && cfg.spatial) || {}
    spatialCfg = {
      refDistance: sp.refDistance ?? DEFAULT_SPATIAL.refDistance,
      maxDistance: sp.maxDistance ?? DEFAULT_SPATIAL.maxDistance,
      rolloffFactor: sp.rolloffFactor ?? DEFAULT_SPATIAL.rolloffFactor,
      pannerPool: sp.pannerPool ?? DEFAULT_SPATIAL.pannerPool,
      loopPannerPool: sp.loopPannerPool ?? DEFAULT_SPATIAL.loopPannerPool
    }
    syncGraphWithConfig()
    if (onProgress) onProgress(1, 1, null)
    return {
      tracks: trackById.size,
      events: cfg && cfg.events ? Object.keys(cfg.events).length : 0,
      loops: cfg && cfg.loops ? Object.keys(cfg.loops).length : 0,
      weapons: cfg && cfg.weapons ? Object.keys(cfg.weapons).length : 0,
      bgmStates: cfg && cfg.bgm && cfg.bgm.states ? Object.keys(cfg.bgm.states).length : 0
    }
  }

  // ---------------------------------------------------------------- voice

  function acquirePanner(when, endAt) {
    let best = null
    for (const slot of panners) {
      if (slot.busyUntil <= when) {
        slot.busyUntil = endAt
        return slot
      }
      if (!best || slot.busyUntil < best.busyUntil) best = slot
    }
    if (!best) return null
    // 池满：抢占最早结束的那个 panner，先结束占用它的 voice（避免两个声源串位）
    if (best.voice) stopVoice(best.voice, when, 0.012)
    stats.stolen++
    best.busyUntil = endAt
    return best
  }

  function acquireLoopPanner(handle) {
    if (handle.pannerSlot) return handle.pannerSlot
    const limit = clamp(spatialCfg.loopPannerPool ?? 16, 0, 64)
    let slot = null
    if (loopPanners.length < limit) {
      slot = createPanner(nodes.spatialBus)
      loopPanners.push(slot)
    } else {
      for (const s of loopPanners) {
        if (!s.voice) {
          slot = s
          break
        }
      }
    }
    if (!slot) return null
    slot.loop = true
    slot.busyUntil = Infinity
    handle.pannerSlot = slot
    return slot
  }

  function releaseVoice(voice) {
    if (voice.released) return
    voice.released = true
    stats.activeVoices = Math.max(0, stats.activeVoices - 1)
    const slot = voice.panner
    if (slot && slot.voice === voice) {
      slot.voice = null
      slot.busyUntil = Math.min(slot.busyUntil, ctx ? ctx.currentTime : 0)
    }
    try {
      voice.src.disconnect()
      voice.gain.disconnect()
      if (voice.send) voice.send.disconnect()
    } catch {}
  }

  function stopVoice(voice, when, fadeSec = 0.02) {
    if (!voice || voice.stopped) return
    voice.stopped = true
    const fade = Math.max(0.01, fadeSec)
    try {
      const g = voice.gain.gain
      if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(when)
      else g.cancelScheduledValues(when)
      g.linearRampToValueAtTime(0, when + fade)
      voice.src.stop(when + fade + 0.02)
    } catch {
      try {
        voice.src.stop()
      } catch {}
    }
  }

  function deferPlay(trackId, o, target) {
    stats.deferred++
    const snapshot = { ...o, position: o.position ? { x: o.position.x, y: o.position.y, z: o.position.z } : null }
    ensureBuffer(trackId).then(buf => {
      if (!buf || disposed || !ctx) return
      const remaining = target - ctx.currentTime
      if (remaining < -0.25) {
        stats.dropped++
        return
      }
      playVoice(trackId, Object.assign({}, snapshot, { delay: Math.max(0, remaining) }))
    })
  }

  /**
   * 底层一次性 / 循环 voice：src → [biquad] → gain → (HRTF panner | bus) + reverb send
   * o: { bus, gain, pitch, pitchJitter, delay, lowpassHz, highpassHz, reverbSend, position, refDistance, loop, priority, eventKey, hold }
   */
  function playVoice(trackId, o) {
    if (!ctx || !nodes || disposed) return null
    const buffer = bufferById.get(trackId)
    const delay = o.delay || 0
    if (!buffer) {
      deferPlay(trackId, o, ctx.currentTime + delay)
      return null
    }
    if (!isOffline && !o.loop && ctx.state !== 'running') {
      stats.skippedSuspended++
      return null
    }
    // 实时 voice 上限只对实时上下文生效：离线渲染一次性排程全部 voice（onended 不会在渲染前触发）
    if (!isOffline && !o.priority && !o.loop && stats.activeVoices >= maxVoices) {
      stats.dropped++
      return null
    }

    const when = ctx.currentTime + delay
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.loop = !!o.loop
    const jitter = o.pitchJitter ? 1 + (Math.random() * 2 - 1) * o.pitchJitter : 1
    const rate = clamp((o.pitch || 1) * jitter, 0.25, 4)
    src.playbackRate.value = rate

    let tail = src
    if (o.lowpassHz || o.highpassHz) {
      const f = ctx.createBiquadFilter()
      f.type = o.lowpassHz ? 'lowpass' : 'highpass'
      const base = o.lowpassHz || o.highpassHz
      f.frequency.value = clamp(base * (1 + (Math.random() * 2 - 1) * (o.pitchJitter || 0)), 40, 20000)
      f.Q.value = 0.7
      tail.connect(f)
      tail = f
    }

    // 3D 声源空气吸收（远景变暗，赋予纵深）
    if (o.position) {
      const airHz = airAbsorptionHz(o.position)
      if (airHz < 19000) {
        const f = ctx.createBiquadFilter()
        f.type = 'lowpass'
        f.frequency.value = airHz
        f.Q.value = 0.5
        tail.connect(f)
        tail = f
      }
    }

    // 分层搁架 / 峰值 EQ（清单 layers[].eq）
    if (o.eq) {
      for (const spec of o.eq) {
        const f = ctx.createBiquadFilter()
        f.type = spec.type || 'peaking'
        f.frequency.value = spec.frequency || 1000
        f.gain.value = spec.gainDb || 0
        f.Q.value = spec.Q || 0.9
        tail.connect(f)
        tail = f
      }
    }

    const gainNode = ctx.createGain()
    gainNode.gain.value = o.gain
    tail.connect(gainNode)

    const endAt = o.loop ? Infinity : when + buffer.duration / rate + 0.02
    let slot = null
    let sendBase = o.reverbSend || 0
    const ref = o.refDistance || spatialCfg.refDistance || 3

    if (o.position) {
      slot = o.hold ? acquireLoopPanner(o.hold) : acquirePanner(when, endAt)
      if (slot) {
        slot.node.refDistance = ref
        setPannerPosition(slot.node, o.position)
        gainNode.connect(slot.node)
        // 混响发送取距离衰减的平方根：远景保留更多大厅尾音
        if (sendBase > 0) sendBase *= Math.sqrt(distanceAtten(o.position, ref))
      } else {
        // panner 池耗尽：退化为距离衰减平面声（保证不丢声）
        gainNode.gain.value = o.gain * distanceAtten(o.position, ref)
        gainNode.connect(busNode(o.bus))
      }
    } else {
      gainNode.connect(busNode(o.bus))
    }

    let send = null
    if (sendBase > 0.001) {
      send = ctx.createGain()
      send.gain.value = sendBase
      gainNode.connect(send)
      send.connect(nodes.reverbIn)
    }

    const voice = { src, gain: gainNode, send, panner: slot, eventKey: o.eventKey || null, startAt: when, endAt, stopped: false, released: false }
    if (slot) slot.voice = voice
    src.onended = () => releaseVoice(voice)
    src.start(when)

    stats.started++
    stats.activeVoices++
    if (stats.activeVoices > stats.peakVoices) stats.peakVoices = stats.activeVoices
    return voice
  }

  // ---------------------------------------------------------------- 事件

  function pruneVoices(list, now) {
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i]
      if (v.released || v.endAt <= now) list.splice(i, 1)
    }
  }

  function playComposite(key, def, opts) {
    const base = opts.delayMs || 0
    for (const step of def.steps || []) {
      play(step.event, {
        position: step.position || opts.position,
        gain: (opts.gain ?? 1) * (step.gain ?? 1),
        pitch: (opts.pitch ?? 1) * (step.pitch ?? 1),
        delayMs: base + (step.delayMs || 0)
      })
    }
    return null
  }

  /**
   * 触发清单事件。opts: { position, gain, pitch, delayMs }
   * 返回 voice 记录（一次性事件）或 null（复合事件 / 冷却中 / 未接线）。
   */
  function play(eventKey, opts = {}) {
    const def = cfg && cfg.events && cfg.events[eventKey]
    if (!def) {
      noteUnknown('event:' + eventKey)
      return null
    }
    if (!ready()) return null
    if (def.composite) return playComposite(eventKey, def, opts)

    const st = stateOf(eventState, eventKey)
    const delay = (opts.delayMs || 0) / 1000
    const when = ctx.currentTime + delay
    if (def.cooldownMs && when - st.lastStart < def.cooldownMs / 1000) {
      stats.throttled++
      return null
    }
    pruneVoices(st.voices, ctx.currentTime)
    const cap = def.maxVoices || 4
    if (st.voices.length >= cap) {
      stopVoice(st.voices.shift(), when, 0.015)
      stats.stolen++
    }
    const ids = def.tracks || []
    if (!ids.length) return null
    const id = ids[nextIndex(st, ids.length)]
    const track = trackById.get(id)
    const gain = (def.gain ?? 1) * (opts.gain ?? 1) * dbToGain(track && track.gainDb)
    const voice = playVoice(id, {
      bus: def.bus || 'sfx',
      gain,
      pitch: opts.pitch ?? 1,
      pitchJitter: def.pitchJitter || 0,
      delay,
      reverbSend: def.reverbSend || 0,
      position: def.spatial && opts.position ? normPos(opts.position) : null,
      refDistance: def.refDistance,
      eventKey: 'event:' + eventKey,
      priority: def.bus === 'ui'
    })
    st.lastStart = when
    if (voice) {
      st.voices.push(voice)
      if (def.duck) duck(def.duck, { delayMs: opts.delayMs || 0 })
    }
    return voice
  }

  /**
   * 枪械分层开火：四层（transient / punch / body / tail）+ 点缀层，按层 minIntervalMs 节流。
   * opts: { position, hit, gain, pitch, delayMs }；返回实际触发的层数。
   */
  function playWeaponFire(weaponId = 'weapon_primary', opts = {}) {
    const def = cfg && cfg.weapons && cfg.weapons[weaponId]
    if (!def) {
      noteUnknown('weapon:' + weaponId)
      return 0
    }
    if (!ready()) return 0
    const now = ctx.currentTime
    const baseDelay = (opts.delayMs || 0) / 1000
    let played = 0
    for (const layer of def.layers || []) {
      if (layer.onHitOnly && !opts.hit) continue
      const ids = layer.tracks || []
      if (!ids.length) continue
      const st = stateOf(weaponState, weaponId + ':' + layer.name)
      const layerDelay = baseDelay + (layer.delayMs || 0) / 1000
      const when = now + layerDelay
      if (layer.minIntervalMs && when - st.lastStart < layer.minIntervalMs / 1000) continue
      st.lastStart = when
      const id = ids[nextIndex(st, ids.length)]
      const track = trackById.get(id)
      const gain = (layer.gain ?? 1) * (opts.gain ?? 1) * dbToGain(track && track.gainDb)
      const voice = playVoice(id, {
        bus: 'sfx',
        gain,
        pitch: opts.pitch ?? 1,
        pitchJitter: layer.pitchJitter || 0,
        delay: layerDelay,
        lowpassHz: layer.lowpassHz || 0,
        highpassHz: layer.highpassHz || 0,
        eq: layer.eq || null,
        reverbSend: layer.reverbSend || 0,
        position: opts.position ? normPos(opts.position) : null,
        refDistance: opts.refDistance,
        eventKey: 'weapon:' + weaponId + ':' + layer.name,
        priority: true
      })
      if (voice) played++
    }

    // 玩家开火侧链闪避（bgm + ambient 让位），按 minIntervalMs 节流
    const weaponDuck = cfg && cfg.mixer && cfg.mixer.duck && cfg.mixer.duck.weapon
    if (weaponDuck && opts.duck !== false) {
      const when = now + baseDelay
      if (when - lastWeaponDuckAt >= (weaponDuck.minIntervalMs ?? 120) / 1000) {
        lastWeaponDuckAt = when
        duck('weapon', { delayMs: opts.delayMs || 0 })
      }
    }
    return played
  }

  /** 兼容模板 API */
  function playSpatialSfx(eventKey, position, gain = 1) {
    return play(eventKey, { position, gain })
  }

  /** 兼容模板 API（爆炸走清单事件，自带 HRTF + 侧链闪避） */
  function playExplosion(position, gain = 1) {
    return play('explosion', { position, gain })
  }

  // ---------------------------------------------------------------- 循环

  function mountLoop(handle, o) {
    const voice = playVoice(handle.id, o)
    if (!voice) return
    handle.voice = voice
    handle.mode = handle.spatial ? (voice.panner ? 'hrtf' : 'flat') : 'flat'
    stats.loopsStarted++
  }

  function attachLoop(handle, spec) {
    const o = {
      bus: spec.bus || 'sfx',
      gain: handle.baseGain,
      loop: true,
      priority: true,
      position: handle.spatial ? handle.position : null,
      refDistance: handle.refDistance,
      reverbSend: handle.reverbSend,
      delay: (spec.delayMs || 0) / 1000,
      eventKey: 'loop:' + spec.key,
      hold: handle
    }
    if (bufferById.has(handle.id)) {
      mountLoop(handle, o)
      return
    }
    stats.deferred++
    ensureBuffer(handle.id).then(buf => {
      if (buf && !handle.stopped && !disposed) mountLoop(handle, o)
    })
  }

  function startLoopVoice(spec) {
    const track = trackById.get(spec.id)
    const trackGain = dbToGain(track && track.gainDb)
    const handle = {
      key: spec.key,
      id: spec.id,
      voice: null,
      mode: 'pending',
      stopped: false,
      spatial: !!spec.position,
      position: { x: 0, y: 0, z: 0 },
      pannerSlot: null,
      defGain: spec.gain ?? 1,
      userGain: 1,
      trackGain,
      baseGain: (spec.gain ?? 1) * trackGain,
      refDistance: spec.refDistance,
      reverbSend: spec.reverbSend || 0,
      setPosition(p) {
        if (!p) return
        const src = normPos(p)
        handle.position.x = src.x
        handle.position.y = src.y
        handle.position.z = src.z
        const v = handle.voice
        if (!v) return
        if (handle.mode === 'hrtf' && v.panner) {
          setPannerPosition(v.panner.node, handle.position)
          if (v.send) v.send.gain.value = handle.reverbSend * Math.sqrt(distanceAtten(handle.position, handle.refDistance))
        } else if (handle.spatial) {
          v.gain.gain.value = handle.baseGain * distanceAtten(handle.position, handle.refDistance)
        }
      },
      setGain(g) {
        handle.userGain = clamp(Number(g) || 0, 0, 4)
        handle.baseGain = handle.defGain * handle.userGain * handle.trackGain
        const v = handle.voice
        if (!v) return
        const target = handle.spatial && handle.mode !== 'hrtf' ? handle.baseGain * distanceAtten(handle.position, handle.refDistance) : handle.baseGain
        v.gain.gain.setTargetAtTime(target, ctx.currentTime, 0.03)
      },
      stop(fadeSec = 0.2) {
        if (handle.stopped) return
        handle.stopped = true
        if (handle.voice) stopVoice(handle.voice, ctx.currentTime, fadeSec)
      }
    }
    if (spec.position) {
      const p = normPos(spec.position)
      handle.position.x = p.x
      handle.position.y = p.y
      handle.position.z = p.z
    }
    attachLoop(handle, spec)
    return handle
  }

  /**
   * 启动清单循环（敌方悬浮 / 喷火 / 爬壁 / 警报）。返回 { setPosition, setGain, stop } 句柄。
   */
  function startLoop(loopKey, { position = null, gain = 1, delayMs = 0 } = {}) {
    const def = cfg && cfg.loops && cfg.loops[loopKey]
    if (!def) {
      noteUnknown('loop:' + loopKey)
      return null
    }
    if (!ready()) return null
    const ids = def.tracks || []
    if (!ids.length) return null
    const id = ids[(Math.random() * ids.length) | 0]
    return startLoopVoice({
      key: loopKey,
      id,
      bus: 'sfx',
      gain: (def.gain ?? 1) * gain,
      position: def.spatial ? position : null,
      refDistance: def.refDistance,
      reverbSend: def.reverbSend || 0,
      delayMs
    })
  }

  function startAmbient({ delayMs = 0 } = {}) {
    const amb = cfg && cfg.ambient
    if (!amb || !ready()) return 0
    if (ambientVoices.length) return ambientVoices.length
    for (const bed of amb.beds || []) {
      ambientVoices.push(startLoopVoice({ key: 'ambient:bed', id: bed.track, bus: 'ambient', gain: bed.gain, delayMs }))
    }
    for (const e of amb.emitters || []) {
      ambientVoices.push(
        startLoopVoice({
          key: 'ambient:emitter',
          id: e.track,
          bus: 'ambient',
          gain: e.gain,
          position: e.position,
          refDistance: e.refDistance,
          reverbSend: e.reverbSend || 0.12,
          delayMs
        })
      )
    }
    return ambientVoices.length
  }

  function setAmbientLevel(level) {
    if (!nodes || !ctx) return
    const mixer = (cfg && cfg.mixer) || {}
    const base = mixer.buses && mixer.buses.ambient != null ? mixer.buses.ambient : BUS_FALLBACK.ambient
    nodes.ambient.gain.setTargetAtTime(base * userVolume.ambient * clamp(Number(level) || 0, 0, 1), ctx.currentTime, 0.12)
  }

  function stopAmbient(fadeSec = 0.4) {
    for (const h of ambientVoices) h.stop(fadeSec)
    ambientVoices = []
  }

  // ---------------------------------------------------------------- 配乐状态机

  function envelopeAt(voice, t) {
    if (t <= voice.when) return 0
    const k = clamp((t - voice.when) / Math.max(0.001, voice.fade), 0, 1)
    return voice.gain * Math.sin(k * Math.PI * 0.5)
  }

  function mountBgm(voice, buffer) {
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.loop = voice.loop
    const g = ctx.createGain()
    g.gain.value = 0
    src.connect(g)
    g.connect(nodes.bgmIn)
    const n = 32
    const curve = new Float32Array(n)
    for (let i = 0; i < n; i++) curve[i] = Math.sin((i / (n - 1)) * Math.PI * 0.5) * voice.gain
    const startAt = Math.max(voice.when, ctx.currentTime)
    g.gain.setValueCurveAtTime(curve, startAt, voice.fade)
    src.onended = () => {
      try {
        src.disconnect()
        g.disconnect()
      } catch {}
    }
    src.start(startAt)
    voice.src = src
    voice.gainNode = g
  }

  function attachBgm(voice) {
    const buffer = bufferById.get(voice.id)
    if (buffer) {
      mountBgm(voice, buffer)
      return
    }
    stats.deferred++
    ensureBuffer(voice.id).then(buf => {
      if (buf && !voice.stopped && !disposed && bgmVoice === voice) mountBgm(voice, buf)
    })
  }

  function fadeOutVoice(voice, when, fade) {
    if (voice.fadingOut) return // 快速连切状态：已在淡出的 voice 保持原计划
    voice.fadingOut = true
    voice.stopped = true
    if (!voice.src) return
    const startVal = envelopeAt(voice, when)
    const n = 32
    const curve = new Float32Array(n)
    for (let i = 0; i < n; i++) curve[i] = startVal * Math.cos((i / (n - 1)) * Math.PI * 0.5)
    const g = voice.gainNode.gain
    try {
      if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(when)
      else g.cancelScheduledValues(when)
      // +1ms 避开与被截断淡入曲线的边界重叠
      g.setValueCurveAtTime(curve, when + 0.001, fade)
      voice.src.stop(when + fade + 0.06)
    } catch {
      try {
        voice.src.stop(when + fade + 0.06)
      } catch {}
    }
  }

  /**
   * 动态战斗配乐状态机：explore → alert → combat → boss → boss_final → victory / defeat。
   * opts: { fadeSec, delayMs }；等功率交叉淡化，victory / defeat 为单次尾声。
   */
  function setCombatMusicState(state, opts = {}) {
    const states = cfg && cfg.bgm && cfg.bgm.states
    if (!states || !states[state]) {
      noteUnknown('bgm:' + state)
      return false
    }
    if (state === desiredBgm) return true
    desiredBgm = state
    activeBgmState = state
    if (!ready()) return false
    stats.bgmChanges++
    const def = states[state]
    const when = ctx.currentTime + (opts.delayMs || 0) / 1000
    const fade = Math.max(0.02, opts.fadeSec != null ? opts.fadeSec : def.fadeInSec != null ? def.fadeInSec : 0.6)
    if (bgmVoice) {
      fadeOutVoice(bgmVoice, when, fade)
      bgmVoice = null
    }
    const id = (def.tracks || [])[0]
    if (!id) return false
    const track = trackById.get(id)
    const voice = {
      id,
      state,
      gain: (def.gain ?? 1) * dbToGain(track && track.gainDb),
      loop: def.loop !== false,
      when,
      fade,
      src: null,
      gainNode: null,
      stopped: false,
      fadingOut: false
    }
    bgmVoice = voice
    attachBgm(voice)
    return true
  }

  /** 战斗强度 0..1 → BGM 低通（900Hz 闷罐 → 18kHz 全频）；opts.delayMs 支持预排程 */
  function setCombatIntensity(value, opts = {}) {
    bgmIntensity = clamp(Number(value) || 0, 0, 1)
    if (!nodes || !ctx) return
    const when = ctx.currentTime + (opts.delayMs || 0) / 1000
    nodes.bgmFilter.frequency.setTargetAtTime(intensityToHz(bgmIntensity), when, 0.12)
  }

  function stopMusic(fadeSec = 0.6) {
    desiredBgm = null
    activeBgmState = null
    if (bgmVoice && ctx) fadeOutVoice(bgmVoice, ctx.currentTime, Math.max(0.02, fadeSec))
    bgmVoice = null
  }

  // ---------------------------------------------------------------- 混音 / 听者

  /** 侧链闪避（bgm + ambient）：depth 为压低后的目标增益系数 */
  function duck(kind = 'explosion', opts = {}) {
    const d = cfg && cfg.mixer && cfg.mixer.duck && cfg.mixer.duck[kind]
    if (!d || !ctx || !nodes) return false
    const when = ctx.currentTime + (opts.delayMs || 0) / 1000
    const floor = clamp(d.depth ?? 0.4, 0, 1)
    const attack = Math.max(0.005, (d.attackMs ?? 40) / 1000)
    const hold = Math.max(0, (d.holdMs ?? 0) / 1000)
    const release = Math.max(0.02, (d.releaseMs ?? 800) / 1000)
    const g = nodes.duck.gain
    g.cancelScheduledValues(when)
    g.setTargetAtTime(floor, when, attack / 3)
    // holdMs：连发时保持压低（下次触发会取消尚未开始的恢复），避免 660RPM 下产生 5Hz 抽吸抖动
    g.setTargetAtTime(1, when + attack + hold, release / 3)

    // 频谱避让：同一侧链同时压低配乐冲突频段（动态 EQ）
    const eqDb = (cfg && cfg.mixer && cfg.mixer.duckEq && cfg.mixer.duckEq[kind + 'Db']) || 0
    if (eqDb && nodes.duckEq) {
      const ge = nodes.duckEq.gain
      ge.cancelScheduledValues(when)
      ge.setTargetAtTime(eqDb, when, attack / 3)
      ge.setTargetAtTime(0, when + attack + hold, release / 3)
    }
    stats.ducks++
    return true
  }

  function setVolumes(volumes = {}) {
    for (const key of VOLUME_KEYS) {
      if (typeof volumes[key] === 'number') userVolume[key] = clamp(volumes[key], 0, 1)
    }
    if (!nodes || !ctx) return
    const mixer = (cfg && cfg.mixer) || {}
    nodes.master.gain.value = (mixer.master ?? 0.85) * userVolume.master
    for (const key of ['sfx', 'bgm', 'ambient', 'ui']) {
      const base = mixer.buses && mixer.buses[key] != null ? mixer.buses[key] : BUS_FALLBACK[key]
      nodes[key].gain.value = base * userVolume[key]
    }
  }

  /** 听者位姿（与 three.js 相机一致）；零分配，可每帧调用 */
  function setListener(position, forward, up) {
    if (position) {
      listener.x = position.x
      listener.y = position.y
      listener.z = position.z
    }
    if (!ctx || !ctx.listener) return
    const l = ctx.listener
    if (l.positionX) {
      if (position) {
        l.positionX.value = position.x
        l.positionY.value = position.y
        l.positionZ.value = position.z
      }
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
    } else {
      if (position && l.setPosition) l.setPosition(position.x, position.y, position.z)
      if (forward && l.setOrientation) l.setOrientation(forward.x, forward.y, forward.z, up ? up.x : 0, up ? up.y : 1, up ? up.z : 0)
    }
  }

  /** 兼容模板 API */
  function updateListener(position, forward, up) {
    setListener(position, forward, up)
  }

  async function unlock() {
    const c = ensureContext()
    if (!c || isOffline) return false
    if (c.state === 'suspended') {
      try {
        await c.resume()
      } catch {
        return false
      }
    }
    return c.state === 'running'
  }

  /** 首次用户手势后自动解锁（浏览器自动播放策略），解锁后自动摘除监听 */
  function autoUnlock(target = typeof window !== 'undefined' ? window : null) {
    if (!target || !target.addEventListener) return () => {}
    const events = ['pointerdown', 'keydown', 'touchstart']
    const off = () => {
      for (const ev of events) target.removeEventListener(ev, handler, true)
    }
    const handler = () => {
      unlock().then(ok => {
        if (ok) off()
      })
    }
    for (const ev of events) target.addEventListener(ev, handler, true)
    return off
  }

  // ---------------------------------------------------------------- 遥测 / 生命周期

  function getAudit() {
    let decodedBytes = 0
    for (const buf of bufferById.values()) decodedBytes += buf.length * buf.numberOfChannels * 4
    const now = ctx ? ctx.currentTime : 0
    let busy = 0
    for (const slot of panners) if (slot.busyUntil > now) busy++
    let ambientMounted = 0
    for (const h of ambientVoices) if (h.voice) ambientMounted++
    return {
      engineVersion: (cfg && cfg.version) || null,
      contextState: ctx ? ctx.state : 'uninitialized',
      sampleRate: ctx ? ctx.sampleRate : null,
      offline: isOffline,
      manifestLoaded: !!manifest,
      manifestHasEngine: !!cfg,
      tracks: trackById.size,
      wiredTracks: manifest && manifest.counts ? manifest.counts.wired ?? null : null,
      decodedTracks: bufferById.size,
      pendingDecodes: decodeJobs.size,
      decodeErrors: decodeErrors.slice(-8),
      decodedMB: +(decodedBytes / 1048576).toFixed(2),
      events: cfg && cfg.events ? Object.keys(cfg.events).length : 0,
      loops: cfg && cfg.loops ? Object.keys(cfg.loops).length : 0,
      weapons: cfg && cfg.weapons ? Object.keys(cfg.weapons).length : 0,
      bgm: {
        state: activeBgmState,
        desired: desiredBgm,
        mounted: !!(bgmVoice && bgmVoice.src),
        intensity: bgmIntensity,
        lowpassHz: Math.round(intensityToHz(bgmIntensity)),
        changes: stats.bgmChanges
      },
      ambient: { requested: ambientVoices.length, mounted: ambientMounted },
      hrtf: {
        panningModel: 'HRTF',
        pool: panners.length,
        busy,
        loopPool: loopPanners.length,
        loopPoolLimit: spatialCfg.loopPannerPool
      },
      voices: {
        active: stats.activeVoices,
        peak: stats.peakVoices,
        cap: maxVoices,
        started: stats.started,
        dropped: stats.dropped,
        stolen: stats.stolen,
        throttled: stats.throttled,
        deferred: stats.deferred,
        skippedSuspended: stats.skippedSuspended
      },
      ducks: stats.ducks,
      unknownKeys: unknownKeys.slice(-8)
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    for (const h of ambientVoices) h.stop(0.05)
    ambientVoices = []
    if (bgmVoice && ctx) fadeOutVoice(bgmVoice, ctx.currentTime, 0.05)
    bgmVoice = null
    for (const slot of panners.concat(loopPanners)) {
      try {
        slot.node.disconnect()
      } catch {}
    }
    panners = []
    loopPanners = []
    if (nodes) {
      for (const key of Object.keys(nodes)) {
        try {
          nodes[key].disconnect()
        } catch {}
      }
      nodes = null
    }
    if (ctx && ownsContext && typeof ctx.close === 'function') ctx.close().catch(() => {})
    ctx = null
    if (ownsBuffers) bufferById.clear()
    decodeJobs.clear()
  }

  return {
    // 生命周期
    ensureContext,
    unlock,
    autoUnlock,
    loadManifest,
    applyManifest,
    preload,
    dispose,
    // 播放
    play,
    playWeaponFire,
    playSpatialSfx,
    playExplosion,
    startLoop,
    startAmbient,
    setAmbientLevel,
    stopAmbient,
    // 配乐
    setCombatMusicState,
    setCombatIntensity,
    stopMusic,
    // 混音 / 空间
    duck,
    setVolumes,
    setListener,
    updateListener,
    // 遥测
    getAudit,
    getManifest: () => manifest,
    /** 主输出节点（S08 可挂 AnalyserNode 做频谱 HUD / QA 采样） */
    getMasterNode: () => (nodes ? nodes.master : null)
  }
}
