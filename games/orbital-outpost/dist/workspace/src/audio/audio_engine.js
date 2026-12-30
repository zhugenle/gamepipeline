/**
 * 环星前哨 · WebAudio 音频引擎（S02B 交付）
 * ---------------------------------------------------------------------------
 * 四层叠音（瞬态 / 低频冲击 / 中频主体 / 空间尾音）+ 变体轮询 + ±4% 音高微抖
 * 敌方火力 / 机械 / Boss 走 HRTF PannerNode 真 3D 空间化（含空间声部预算与 2D 降级）
 * 6 态动态战斗配乐状态机（explore → alert → combat → boss → victory / defeat）
 * 爆炸侧链闪避（ducking）+ 响度归一（解码期一次性测量峰值 / RMS，零帧内开销）
 *
 * 数据驱动：全部事件、武器层、配乐状态与混音参数来自 assets/audio/audio_manifest.json
 *
 * 用法（S06 合龙）：
 *   import { createAudioEngine } from './audio/audio_engine.js'
 *   const audio = createAudioEngine()
 *   await audio.load(p => console.log(p.loaded / p.total))
 *   audio.resume()                                  // 首次用户手势后调用
 *   audio.startAmbience(); audio.setBgmState('explore')
 *   audio.fireWeapon('weapon_primary_rail_rifle')   // 每发
 *   audio.ceaseFire('weapon_primary_rail_rifle')    // 停火补长尾音
 *   audio.playAt('drone_pulse', { x, y, z })        // 3D 敌方音效
 *   audio.setListener(cameraPos, cameraForward, cameraUp)
 *   audio.update(dt)                                // 每帧调用（零分配）
 *   audio.getState()                                // 供 window.__FPS_QA__ 读取
 */

const DEFAULTS = {
  manifestUrl: 'assets/audio/audio_manifest.json',
  baseUrl: '',
  maxVoices: 56,
  preloadConcurrency: 6,
  gustMinSec: 7,
  gustMaxSec: 17
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function dbToGain(db) {
  return Math.pow(10, db / 20)
}

/** 解码期一次性测量缓冲峰值与 RMS（长缓冲抽 1/4 采样，避免加载期卡顿） */
function measureBuffer(buffer) {
  let peak = 0
  let sumSq = 0
  let n = 0
  const stride = buffer.length > 44100 * 20 ? 4 : 1
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c)
    for (let i = 0; i < d.length; i += stride) {
      const v = d[i]
      const a = v < 0 ? -v : v
      if (a > peak) peak = a
      sumSq += v * v
      n++
    }
  }
  return { peak, rms: Math.sqrt(sumSq / Math.max(n, 1)) }
}

export function createAudioEngine(options = {}) {
  const cfg = { ...DEFAULTS, ...options }
  const AC =
    options.AudioContextClass ||
    (typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null)

  let ctx = null
  let manifest = null
  let events = {}
  let weapons = {}
  let trackById = new Map()
  let norm = { oneShotPeak: 0.8, loopRms: 0.1, bgmRms: 0.12, maxGain: 8, minGain: 0.05 }
  let spatialCfg = { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 4, maxDistance: 120, rolloffFactor: 1.2, maxSpatialVoices: 20 }
  let mixCfg = { masterGain: 0.9, buses: { weapon: 0.95, sfx: 0.85, ui: 0.7, ambience: 0.55, bgm: 0.5 } }

  let master = null
  let limiter = null
  let bgmFilter = null
  let bgmDuck = null
  let ambDuck = null
  let bgmIntensityGain = null
  const buses = {}

  const buffers = new Map()
  const pending = new Map()
  const voices = []
  const loops = new Map()
  const lastVariant = new Map()
  const lastFire = new Map()
  const released = new Map()
  const listener = { x: 0, y: 0, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0 }

  let weaponList = []
  let spatialCount = 0
  let loopSeq = 0
  let loadedCount = 0
  let preloadTotal = 0
  let ready = false
  let bgmState = null
  let bgmToken = 0
  let bgmCurrent = null
  let intensity = 1
  let engineCharge = 0
  let ambienceHandle = null
  let engineTickHandle = null
  let lowHpHandle = null
  let meleeHumHandle = null
  let gustTimer = 4

  // ---------------------------------------------------------------- 基础设施
  function ensureContext() {
    if (ctx) return ctx
    if (!AC) throw new Error('当前环境不支持 WebAudio')
    ctx = new AC({ latencyHint: 'interactive' })
    buildGraph()
    return ctx
  }

  function buildGraph() {
    const lim = mixCfg.limiter || {}
    master = ctx.createGain()
    master.gain.value = mixCfg.masterGain
    limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = lim.thresholdDb ?? -8
    limiter.knee.value = lim.kneeDb ?? 8
    limiter.ratio.value = lim.ratio ?? 12
    limiter.attack.value = (lim.attackMs ?? 3) / 1000
    limiter.release.value = (lim.releaseMs ?? 140) / 1000
    master.connect(limiter)
    limiter.connect(ctx.destination)

    bgmDuck = ctx.createGain()
    bgmDuck.connect(master)
    bgmIntensityGain = ctx.createGain()
    bgmIntensityGain.connect(bgmDuck)
    bgmFilter = ctx.createBiquadFilter()
    bgmFilter.type = 'lowpass'
    bgmFilter.frequency.value = 18000
    bgmFilter.Q.value = 0.5
    bgmFilter.connect(bgmIntensityGain)

    ambDuck = ctx.createGain()
    ambDuck.connect(master)

    for (const [name, gain] of Object.entries(mixCfg.buses)) {
      const g = ctx.createGain()
      g.gain.value = gain
      if (name === 'bgm') g.connect(bgmFilter)
      else if (name === 'ambience') g.connect(ambDuck)
      else g.connect(master)
      buses[name] = g
    }
    if (!buses.sfx) {
      const g = ctx.createGain()
      g.gain.value = 0.85
      g.connect(master)
      buses.sfx = g
    }
  }

  function decodeAudio(arrayBuffer) {
    return new Promise((resolve, reject) => {
      const p = ctx.decodeAudioData(arrayBuffer, resolve, reject)
      if (p && typeof p.then === 'function') p.then(resolve, reject)
    })
  }

  async function fetchBuffer(id) {
    if (buffers.has(id)) return buffers.get(id)
    if (pending.has(id)) return pending.get(id)
    const track = trackById.get(id)
    if (!track) throw new Error('未登记音轨: ' + id)
    const job = (async () => {
      const res = await fetch(cfg.baseUrl + track.path)
      if (!res.ok) throw new Error('音频下载失败 ' + track.path + ' HTTP ' + res.status)
      const buffer = await decodeAudio(await res.arrayBuffer())
      const m = measureBuffer(buffer)
      const isBgm = String(track.role || '').startsWith('bgm_') || String(track.path).includes('/bgm/')
      const useRms = isBgm || track.loopable
      const target = isBgm ? norm.bgmRms : track.loopable ? norm.loopRms : norm.oneShotPeak
      const measured = useRms ? m.rms : m.peak
      const rec = {
        id,
        buffer,
        track,
        normGain: clamp(target / Math.max(measured, 1e-5), norm.minGain, norm.maxGain),
        peak: m.peak,
        rms: m.rms
      }
      buffers.set(id, rec)
      pending.delete(id)
      return rec
    })()
    pending.set(id, job)
    return job
  }

  // ---------------------------------------------------------------- 空间化
  function createSpatial(pos, refDistance, rolloff) {
    if (spatialCount >= spatialCfg.maxSpatialVoices) return null
    const p = ctx.createPanner()
    p.panningModel = spatialCfg.panningModel
    p.distanceModel = spatialCfg.distanceModel
    p.refDistance = refDistance ?? spatialCfg.refDistance
    p.maxDistance = spatialCfg.maxDistance
    p.rolloffFactor = rolloff ?? spatialCfg.rolloffFactor
    setPannerPosition(p, pos)
    spatialCount++
    return { node: p, release() { spatialCount = Math.max(0, spatialCount - 1) } }
  }

  function setPannerPosition(p, pos) {
    if (p.positionX) {
      p.positionX.value = pos.x
      p.positionY.value = pos.y
      p.positionZ.value = pos.z
    } else if (p.setPosition) {
      p.setPosition(pos.x, pos.y, pos.z)
    }
  }

  function distanceFallbackGain(pos, refDistance, rolloff) {
    const ref = refDistance ?? spatialCfg.refDistance
    const ro = rolloff ?? spatialCfg.rolloffFactor
    const dx = pos.x - listener.x
    const dy = pos.y - listener.y
    const dz = pos.z - listener.z
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz)
    return ref / (ref + ro * (Math.max(d, ref) - ref))
  }

  // ---------------------------------------------------------------- 单发音效
  function stopVoice(v, fadeSec) {
    if (v.done) return
    v.done = true
    try {
      const now = ctx.currentTime
      v.gainNode.gain.cancelScheduledValues(now)
      v.gainNode.gain.setValueAtTime(v.gainNode.gain.value, now)
      v.gainNode.gain.linearRampToValueAtTime(0, now + fadeSec)
      v.src.stop(now + fadeSec + 0.01)
    } catch (err) {
      /* 已结束 */
    }
  }

  function pruneVoices(now) {
    for (let i = voices.length - 1; i >= 0; i--) {
      const v = voices[i]
      if (v.done || (v.end > 0 && now > v.end + 0.05)) {
        if (v.spatial) v.spatial.release()
        voices.splice(i, 1)
      }
    }
  }

  function resolveOffset(layer, rec) {
    if (typeof layer.startOffsetSec === 'number') return Math.max(0, layer.startOffsetSec)
    if (typeof layer.alignFireMs === 'number' && typeof rec.track.onsetSec === 'number') {
      return Math.max(0, rec.track.onsetSec - layer.alignFireMs / 1000)
    }
    return 0
  }

  function playLayer(ev, layer, opts, when) {
    const ids = layer.tracks
    if (!ids || !ids.length) return
    const key = ev.id + ':' + layer.name
    let idx = Math.floor(Math.random() * ids.length)
    if (ids.length > 1 && lastVariant.get(key) === idx) idx = (idx + 1) % ids.length
    lastVariant.set(key, idx)
    const id = opts.trackId && layer.tracks.includes(opts.trackId) ? opts.trackId : ids[idx]
    const rec = buffers.get(id)
    if (!rec) {
      fetchBuffer(id).catch(() => {})
      return
    }

    const maxV = layer.maxVoices || ev.maxVoices || 8
    let count = 0
    let oldest = null
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i]
      if (v.key === key) {
        count++
        if (!oldest || v.start < oldest.start) oldest = v
      }
    }
    if (count >= maxV && oldest) stopVoice(oldest, 0.04)
    if (voices.length >= cfg.maxVoices) {
      let globalOldest = voices[0]
      for (let i = 1; i < voices.length; i++) if (voices[i].start < globalOldest.start) globalOldest = voices[i]
      stopVoice(globalOldest, 0.03)
    }

    const src = ctx.createBufferSource()
    src.buffer = rec.buffer
    const pitch = (layer.pitch || 1) * (opts.pitch || 1) * (1 + (Math.random() * 2 - 1) * (layer.pitchJitter || 0))
    src.playbackRate.value = pitch

    let gain = layer.gain * rec.normGain * (opts.gain ?? 1)
    if (layer.gainJitterDb) gain *= dbToGain((Math.random() * 2 - 1) * layer.gainJitterDb)

    const gainNode = ctx.createGain()
    gainNode.gain.value = gain

    let node = src
    if (layer.lowpassHz) {
      const f = ctx.createBiquadFilter()
      f.type = 'lowpass'
      f.frequency.value = layer.lowpassHz
      node.connect(f)
      node = f
    }
    node.connect(gainNode)

    let spatial = null
    let out = gainNode
    if (ev.spatial && opts.position) {
      spatial = createSpatial(opts.position, layer.refDistance, ev.refDistance)
      if (spatial) {
        gainNode.connect(spatial.node)
        out = spatial.node
      } else {
        gainNode.gain.value = gain * distanceFallbackGain(opts.position, layer.refDistance, ev.refDistance)
      }
    }
    out.connect(buses[ev.bus] || buses.sfx)

    const startAt = when + (layer.delayMs || 0) / 1000
    const offset = resolveOffset(layer, rec)
    let endAt = startAt + rec.buffer.duration / Math.max(pitch, 0.01)
    if (layer.maxDurationMs) {
      const dur = layer.maxDurationMs / 1000
      const fade = (layer.fadeOutMs || 0) / 1000
      src.start(startAt, offset, dur + fade)
      if (fade > 0) {
        gainNode.gain.setValueAtTime(gainNode.gain.value, startAt + dur)
        gainNode.gain.linearRampToValueAtTime(0, startAt + dur + fade)
      }
      endAt = startAt + dur + fade
    } else {
      src.start(startAt, offset)
    }

    const voice = { key, src, gainNode, start: startAt, end: endAt, spatial, done: false }
    src.onended = () => { voice.done = true }
    voices.push(voice)
  }

  function playEvent(eventId, opts = {}) {
    if (!ctx || !manifest) return false
    const ev = events[eventId]
    if (!ev) return false
    const now = ctx.currentTime
    pruneVoices(now)
    if (ev.layers) {
      for (let i = 0; i < ev.layers.length; i++) playLayer(ev, ev.layers[i], opts, now)
    }
    if (typeof ev.duckDb === 'number') duck(ev.duckDb)
    return true
  }

  // ---------------------------------------------------------------- 循环音
  function startLoop(eventId, opts = {}) {
    if (!ctx || !manifest) return null
    const ev = events[eventId]
    if (!ev || !ev.loop) return null
    const handle = { id: ++loopSeq, eventId, stopped: false, nodes: [], spatialNodes: [] }
    loops.set(handle.id, handle)
    const ids = ev.loop.stack ? ev.loop.tracks : [opts.trackId || ev.loop.tracks[Math.floor(Math.random() * ev.loop.tracks.length)]]
    const startOne = (id) =>
      fetchBuffer(id).then((rec) => {
        if (handle.stopped) return
        const src = ctx.createBufferSource()
        src.buffer = rec.buffer
        src.loop = true
        src.playbackRate.value = opts.playbackRate ?? 1
        const gainNode = ctx.createGain()
        const target = ev.loop.gain * rec.normGain * (opts.gain ?? 1)
        gainNode.gain.value = 0
        let node = src
        if (ev.loop.lowpassHz) {
          const f = ctx.createBiquadFilter()
          f.type = 'lowpass'
          f.frequency.value = ev.loop.lowpassHz
          node.connect(f)
          node = f
        }
        node.connect(gainNode)
        let out = gainNode
        if (ev.spatial && opts.position) {
          const sp = createSpatial(opts.position, ev.loop.refDistance, ev.loop.rolloffFactor)
          if (sp) {
            gainNode.connect(sp.node)
            out = sp.node
            handle.spatialNodes.push(sp)
          }
        }
        out.connect(buses[ev.bus] || buses.sfx)
        const now = ctx.currentTime
        const fadeIn = (opts.fadeInMs ?? 400) / 1000
        gainNode.gain.setValueAtTime(0, now)
        gainNode.gain.linearRampToValueAtTime(target, now + fadeIn)
        src.start(now, opts.offset ?? 0)
        handle.nodes.push({ src, gainNode, target })
        if (ev.loop.durationMs) {
          const dur = ev.loop.durationMs / 1000
          const fade = (ev.loop.fadeOutMs ?? 300) / 1000
          gainNode.gain.setValueAtTime(target, now + dur)
          gainNode.gain.linearRampToValueAtTime(0, now + dur + fade)
          src.stop(now + dur + fade + 0.02)
          src.onended = () => { handle.stopped = true; loops.delete(handle.id) }
        }
      }).catch(() => {})
    for (const id of ids) startOne(id)
    return handle
  }

  function stopLoop(handle, fadeMs = 300) {
    if (!handle || handle.stopped) return
    handle.stopped = true
    loops.delete(handle.id)
    if (!handle.nodes.length) return
    try {
      const now = ctx.currentTime
      const fade = fadeMs / 1000
      for (let i = 0; i < handle.nodes.length; i++) {
        const n = handle.nodes[i]
        n.gainNode.gain.cancelScheduledValues(now)
        n.gainNode.gain.setValueAtTime(n.gainNode.gain.value, now)
        n.gainNode.gain.linearRampToValueAtTime(0, now + fade)
        n.src.stop(now + fade + 0.02)
      }
      for (let i = 0; i < handle.spatialNodes.length; i++) {
        const sp = handle.spatialNodes[i]
        setTimeout(() => sp.release(), fadeMs + 60)
      }
    } catch (err) {
      /* 已结束 */
    }
  }

  function updateLoopPosition(handle, pos) {
    if (!handle) return
    for (let i = 0; i < handle.spatialNodes.length; i++) setPannerPosition(handle.spatialNodes[i].node, pos)
  }

  // ---------------------------------------------------------------- 武器
  function fireWeapon(weaponId, opts = {}) {
    const w = weapons[weaponId]
    if (!w || !ctx) return
    lastFire.set(weaponId, ctx.currentTime)
    released.set(weaponId, false)
    playEvent(w.fireEvent, opts)
    if (w.chargeEvent && opts.charging) playEvent(w.chargeEvent, opts)
  }

  function ceaseFire(weaponId) {
    const w = weapons[weaponId]
    if (!w || !ctx || !w.releaseEvent) return
    if (released.get(weaponId) === true) return
    released.set(weaponId, true)
    playEvent(w.releaseEvent, {})
  }

  function playAltFire(weaponId, opts = {}) {
    const w = weapons[weaponId]
    if (!w || !w.altEvent) return false
    return playEvent(w.altEvent, opts)
  }

  // ---------------------------------------------------------------- 动态配乐
  function applyDuck(node, db, attackMs, releaseMs) {
    const now = ctx.currentTime
    const target = dbToGain(db)
    node.gain.cancelScheduledValues(now)
    node.gain.setValueAtTime(node.gain.value, now)
    node.gain.linearRampToValueAtTime(target, now + attackMs / 1000)
    node.gain.setTargetAtTime(1, now + attackMs / 1000, releaseMs / 1000)
  }

  function duck(db, attackMs, releaseMs) {
    if (!ctx) return
    const d = manifest.mix.ducking || {}
    const a = attackMs ?? d.attackMs ?? 40
    const r = releaseMs ?? d.releaseMs ?? 450
    applyDuck(bgmDuck, db, a, r)
    applyDuck(ambDuck, db * 0.5, a, r)
  }

  function fadeOutBgm(rec, fadeMs) {
    if (!rec) return
    try {
      const now = ctx.currentTime
      const fade = fadeMs / 1000
      rec.gainNode.gain.cancelScheduledValues(now)
      rec.gainNode.gain.setValueAtTime(rec.gainNode.gain.value, now)
      rec.gainNode.gain.linearRampToValueAtTime(0, now + fade)
      rec.src.stop(now + fade + 0.05)
    } catch (err) {
      /* 已结束 */
    }
  }

  function setBgmState(next, opts = {}) {
    if (!manifest || !manifest.bgm.states[next]) return false
    if (next === bgmState) return false
    const st = manifest.bgm.states[next]
    const prev = bgmCurrent
    bgmState = next
    bgmCurrent = null
    const token = ++bgmToken
    if (prev) fadeOutBgm(prev, opts.fadeOutMs ?? st.fadeOutMs ?? 1800)
    const id = opts.trackId && st.tracks.includes(opts.trackId) ? opts.trackId : st.tracks[0]
    fetchBuffer(id).then((buf) => {
      if (token !== bgmToken) return
      const src = ctx.createBufferSource()
      src.buffer = buf.buffer
      src.loop = st.loop !== false
      const gainNode = ctx.createGain()
      const target = st.gain * buf.normGain
      gainNode.gain.value = 0
      src.connect(gainNode)
      gainNode.connect(buses.bgm)
      const now = ctx.currentTime
      const fadeIn = (opts.fadeInMs ?? st.fadeInMs ?? 1200) / 1000
      gainNode.gain.setValueAtTime(0, now)
      gainNode.gain.linearRampToValueAtTime(target, now + fadeIn)
      src.start(now)
      bgmCurrent = { src, gainNode, state: next, trackId: id }
    }).catch(() => {})
    return true
  }

  function setBgmIntensity(v) {
    if (!ctx || !manifest) return
    const it = manifest.bgm.intensity
    intensity = clamp(v, it.min ?? 0, it.max ?? 1)
    const hz = it.lowpassHzAtZero + (it.lowpassHzAtOne - it.lowpassHzAtZero) * intensity
    const gs = it.gainScaleAtZero + (it.gainScaleAtOne - it.gainScaleAtZero) * intensity
    bgmFilter.frequency.setTargetAtTime(hz, ctx.currentTime, 0.2)
    bgmIntensityGain.gain.setTargetAtTime(gs, ctx.currentTime, 0.2)
  }

  // ---------------------------------------------------------------- 场景钩子
  function startAmbience() {
    if (ambienceHandle) return ambienceHandle
    ambienceHandle = startLoop('ambience_bed', { fadeInMs: 1500 })
    gustTimer = 4
    return ambienceHandle
  }

  function stopAmbience(fadeMs = 800) {
    if (!ambienceHandle) return
    stopLoop(ambienceHandle, fadeMs)
    ambienceHandle = null
  }

  function setEngineCharge(pct) {
    engineCharge = clamp(pct / 100, 0, 1)
    if (engineTickHandle && engineTickHandle.nodes.length) {
      engineTickHandle.nodes[0].src.playbackRate.setTargetAtTime(0.8 + engineCharge * 0.7, ctx.currentTime, 0.25)
    }
  }

  function setEngineCharging(active) {
    if (active && !engineTickHandle) engineTickHandle = startLoop('engine_charge_tick', { fadeInMs: 600 })
    else if (!active && engineTickHandle) {
      stopLoop(engineTickHandle, 500)
      engineTickHandle = null
    }
  }

  function setLowHp(active) {
    if (active && !lowHpHandle) lowHpHandle = startLoop('low_hp', { fadeInMs: 300 })
    else if (!active && lowHpHandle) {
      stopLoop(lowHpHandle, 400)
      lowHpHandle = null
    }
  }

  function setMeleeEquipped(active) {
    if (active && !meleeHumHandle) meleeHumHandle = startLoop('melee_thermal_hum', { fadeInMs: 250 })
    else if (!active && meleeHumHandle) {
      stopLoop(meleeHumHandle, 250)
      meleeHumHandle = null
    }
  }

  function setListener(pos, forward, up) {
    if (!ctx) return
    listener.x = pos.x; listener.y = pos.y; listener.z = pos.z
    if (forward) { listener.fx = forward.x; listener.fy = forward.y; listener.fz = forward.z }
    if (up) { listener.ux = up.x; listener.uy = up.y; listener.uz = up.z }
    const l = ctx.listener
    if (l.positionX) {
      l.positionX.value = listener.x
      l.positionY.value = listener.y
      l.positionZ.value = listener.z
      l.forwardX.value = listener.fx
      l.forwardY.value = listener.fy
      l.forwardZ.value = listener.fz
      l.upX.value = listener.ux
      l.upY.value = listener.uy
      l.upZ.value = listener.uz
    } else if (l.setPosition) {
      l.setPosition(listener.x, listener.y, listener.z)
      l.setOrientation(listener.fx, listener.fy, listener.fz, listener.ux, listener.uy, listener.uz)
    }
  }

  // ---------------------------------------------------------------- 每帧
  function update(dt) {
    if (!ctx) return
    const now = ctx.currentTime
    if (voices.length) pruneVoices(now)
    for (let i = 0; i < weaponList.length; i++) {
      const w = weaponList[i]
      if (!w.autoReleaseMs) continue
      const last = lastFire.get(w.id)
      if (last === undefined) continue
      if (released.get(w.id) === false && now - last > w.autoReleaseMs / 1000) ceaseFire(w.id)
    }
    if (ambienceHandle && !ambienceHandle.stopped) {
      gustTimer -= dt
      if (gustTimer <= 0) {
        gustTimer = cfg.gustMinSec + Math.random() * (cfg.gustMaxSec - cfg.gustMinSec)
        const angle = Math.random() * Math.PI * 2
        const dist = 14 + Math.random() * 18
        playEvent('ambience_gust', {
          position: { x: listener.x + Math.cos(angle) * dist, y: listener.y + 2, z: listener.z + Math.sin(angle) * dist },
          gain: 0.7 + Math.random() * 0.5
        })
      }
    }
  }

  // ---------------------------------------------------------------- 生命周期
  async function load(onProgress) {
    ensureContext()
    const res = await fetch(cfg.manifestUrl)
    if (!res.ok) throw new Error('音频清单加载失败 HTTP ' + res.status)
    manifest = await res.json()
    events = manifest.events || {}
    for (const [id, ev] of Object.entries(events)) ev.id = id
    weapons = manifest.weapons || {}
    weaponList = Object.entries(weapons).map(([id, w]) => ({ ...w, id }))
    trackById = new Map((manifest.tracks || []).map((t) => [t.id, t]))
    norm = { ...norm, ...(manifest.mix?.normalization || {}) }
    spatialCfg = { ...spatialCfg, ...(manifest.spatial || {}) }
    mixCfg = { ...mixCfg, ...(manifest.mix || {}) }
    if (master) master.gain.value = mixCfg.masterGain
    for (const [name, g] of Object.entries(mixCfg.buses || {})) if (buses[name]) buses[name].gain.value = g

    const preloadIds = (manifest.tracks || []).filter((t) => t.preload).map((t) => t.id)
    preloadTotal = preloadIds.length
    let cursor = 0
    const worker = async () => {
      while (cursor < preloadIds.length) {
        const id = preloadIds[cursor++]
        try {
          await fetchBuffer(id)
        } catch (err) {
          /* 单条失败不阻断整体加载 */
        }
        loadedCount++
        if (onProgress) onProgress({ loaded: loadedCount, total: preloadTotal })
      }
    }
    const workers = []
    for (let i = 0; i < cfg.preloadConcurrency; i++) workers.push(worker())
    await Promise.all(workers)
    ready = true
    return { loaded: loadedCount, total: preloadTotal, tracks: manifest.tracks.length }
  }

  /** 预解码配乐缓冲（建议在加载幕阶段调用，避免开场首次切换配乐时延迟） */
  async function warmUp(bgmStates = ['explore', 'alert', 'combat']) {
    if (!manifest) return []
    const ids = []
    for (const s of bgmStates) {
      const st = manifest.bgm.states[s]
      if (st && st.tracks[0]) ids.push(st.tracks[0])
    }
    const done = []
    for (const id of ids) {
      try {
        await fetchBuffer(id)
        done.push(id)
      } catch (err) {
        /* 预热失败不阻断 */
      }
    }
    return done
  }

  function resume() {
    ensureContext()
    if (ctx.state === 'suspended') ctx.resume()
    return ctx.state
  }

  function suspend() {
    if (ctx && ctx.state === 'running') ctx.suspend()
  }

  function setMasterVolume(v) {
    if (master) master.gain.value = clamp(v, 0, 1.5)
  }

  function setBusVolume(name, v) {
    if (buses[name]) buses[name].gain.value = clamp(v, 0, 1.5)
  }

  function getState() {
    return {
      ready,
      contextState: ctx ? ctx.state : 'none',
      sampleRate: ctx ? ctx.sampleRate : 0,
      manifestTracks: manifest ? manifest.tracks.length : 0,
      events: Object.keys(events).length,
      hooksCovered: manifest ? Object.keys(manifest.hookCoverage || {}).length : 0,
      decodedBuffers: buffers.size,
      preloaded: loadedCount,
      preloadTotal,
      activeVoices: voices.length,
      activeLoops: loops.size,
      spatialVoices: spatialCount,
      bgmState,
      bgmIntensity: intensity,
      engineCharge,
      panningModel: spatialCfg.panningModel
    }
  }

  function dispose() {
    for (const h of [...loops.values()]) stopLoop(h, 50)
    for (const v of voices) stopVoice(v, 0.02)
    voices.length = 0
    if (ctx) ctx.close()
    ctx = null
    buffers.clear()
    pending.clear()
    ready = false
  }

  return {
    load,
    warmUp,
    resume,
    suspend,
    update,
    play: playEvent,
    playAt: (eventId, position, opts = {}) => playEvent(eventId, { ...opts, position }),
    fireWeapon,
    ceaseFire,
    playAltFire,
    startLoop,
    stopLoop,
    updateLoopPosition,
    startAmbience,
    stopAmbience,
    setBgmState,
    setBgmIntensity,
    duck,
    setEngineCharge,
    setEngineCharging,
    setLowHp,
    setMeleeEquipped,
    setListener,
    setMasterVolume,
    setBusVolume,
    getState,
    dispose,
    get manifest() { return manifest },
    get context() { return ctx },
    isReady: (id) => buffers.has(id)
  }
}

export default createAudioEngine
