/**
 * 铬牙炼油堡 · WebAudio 分层空间音频引擎（S02B 交付）
 *
 * - 枪械四层叠音（瞬态机械 + 低频冲击 + 中频主体 + 空间尾音）+ 甜味层，3–5 变体无放回轮询 + ±4% 音高/滤波微抖
 * - HRTF 3D 空间化（PannerNode）用于敌方火力 / 爆炸 / 循环声源；UI 与命中反馈走干声总线
 * - 动态战斗配乐状态机（explore → alert → combat → boss → victory / defeat），带滞回、交叉淡化与爆炸侧链闪避
 * - 环境床 / 世界 / 无线电（守望者频段）与失真金属广播（铁颚）独立总线 + 钢板短反射回声
 * - 无线电声纹合成（voiceBank）：按 world_story 文本生成音节包络 + 共振峰滤波的沙哑人声，零外部配音素材
 * - 分级懒加载：boot 组先行（UI / 武器 / 命中 / 探索配乐 / 风沙床），其余 bank 后台解码，缺失时按需补载
 * - 响度归一化（每条音轨 trimDb）+ 安全限幅器；getAudit() 供 window.__FPS_QA__ 采集
 *
 * 清单：assets/audio/audio_manifest.json（tracks / events / loops / music / voiceBank / mix / integration）
 */

export const BGM_STATES = Object.freeze(['explore', 'alert', 'combat', 'boss', 'victory', 'defeat'])

const DEFAULT_MANIFEST = 'assets/audio/audio_manifest.json'
const UI_DRY = /^(?:ui_|hitmarker|headshot_crit|kill_confirm|armor_break|objective_update|onboarding|spatial_waypoint|controls_lookup|upgrade_ready|countdown_tick|pressure_warning|pause_)/
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, Number(x) || 0))
const jitter = amount => 1 + (Math.random() * 2 - 1) * amount
const dbToGain = d => 10 ** (d / 20)
const finale = state => state === 'victory' || state === 'defeat'

/** 与渲染层共用同一资产根（workspace 下为 '..'，build-dist 改写为 '.'），避免依赖 scene 模块。 */
function resolveUrl(path) {
  const root = String(globalThis.__FPS_ASSET_BASE__ || '..').replace(/\/+$/, '')
  const rel = String(path).replace(/^(?:\.\.?\/)+/, '')
  const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : 'http://localhost/'
  return new URL(root + '/' + rel, base)
}

function place(target, prefix, v) {
  if (!v) return
  if (typeof v === 'number') { target[prefix + 'X'].value = v; return }
  target[prefix + 'X'].value = v.x ?? v[0] ?? 0
  target[prefix + 'Y'].value = v.y ?? v[1] ?? 0
  target[prefix + 'Z'].value = v.z ?? v[2] ?? 0
}

function hold(param, now) {
  const value = param.value
  param.cancelScheduledValues(now)
  param.setValueAtTime(value, now)
}

function saturation(strength, headroom) {
  const curve = new Float32Array(2049)
  for (let i = 0; i < curve.length; i++) {
    const x = i / 1024 - 1
    curve[i] = Math.tanh(strength * x) * headroom
  }
  return curve
}

export function createAudioEngine({ context = null, autoStart = false } = {}) {
  let ctx = null
  let graph = null
  let manifest = null
  let loading = null
  let ready = false
  let disposed = false
  let paused = false
  let noiseBuffer = null

  let loadedTrackCount = 0
  let spatialStarts = 0
  let shots = 0
  let lastWeaponLayers = 0
  let ducks = 0
  let voiceSynthCount = 0
  let activeBgmState = null
  let desiredState = autoStart ? 'explore' : null
  let pendingMusic = null
  let score = null
  let ambience = false
  let openingPending = false
  let currentWeapon = 0

  const abort = new AbortController()
  const banks = new Map()        // bankKey -> { clips: [{ buffer, trim }], remaining, last }
  const trackIndex = new Map()   // bankKey -> [track]
  const loadingBanks = new Map() // bankKey -> Promise<number>
  const active = new Set()
  const loops = new Map()
  const cooldowns = new Map()
  const failures = []
  const volumes = { master: 0.85, sfx: 1, bgm: 0.42 }

  // ───────────────────────── 基础图 ─────────────────────────
  function gainNode(parent, level = 1) {
    const node = ctx.createGain()
    node.gain.value = level
    node.connect(parent)
    return node
  }

  function filter(parent, type, hz, q = 0.6) {
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = Math.min(ctx.sampleRate * 0.47, hz)
    f.Q.value = q
    f.connect(parent)
    return f
  }

  function buildGraph() {
    const mixCfg = manifest?.mix || {}
    const lim = mixCfg.limiter || {}
    const master = gainNode(ctx.destination, volumes.master)
    // 限幅后再过一道软饱和，吸收多发爆炸叠加的瞬时峰值
    const safety = ctx.createWaveShaper()
    safety.curve = saturation(1.05, 0.95)
    safety.connect(master)
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = lim.threshold ?? -5
    limiter.knee.value = lim.knee ?? 5
    limiter.ratio.value = lim.ratio ?? 12
    limiter.attack.value = lim.attack ?? 0.002
    limiter.release.value = lim.release ?? 0.14
    limiter.connect(safety)
    const mix = filter(limiter, 'highpass', 29, 0.71)
    const sfx = gainNode(mix, volumes.sfx)
    const bgm = gainNode(mix, volumes.bgm)
    const duck = gainNode(bgm)
    const environment = gainNode(sfx)
    const world = gainNode(sfx)
    const ui = gainNode(sfx)
    const music = gainNode(duck)
    // 守望者频段：带宽受限的沙哑无线电
    const ally = filter(filter(world, 'lowpass', 4250), 'highpass', 470)
    // 铁颚：过载的窄带高音喇叭
    const drive = ctx.createWaveShaper()
    drive.curve = saturation(4.4, 0.68)
    drive.connect(filter(world, 'bandpass', 1040, 0.69))
    const boss = filter(drive, 'highpass', 100)
    // 钢板短反射：两路早期反射，不做长混响（避免自动火力糊成一片）
    const echo = filter(gainNode(world, 0.155), 'lowpass', 3400)
    const send = ctx.createGain()
    for (const [time, pan] of [[0.057, -0.64], [0.103, 0.59]]) {
      const delay = ctx.createDelay(0.15)
      delay.delayTime.value = time
      const side = ctx.createStereoPanner()
      side.pan.value = pan
      send.connect(delay)
      delay.connect(side)
      side.connect(echo)
    }
    return { master, sfx, bgm, music, duck, environment, world, ui, ally, boss, send, limiter }
  }

  function ensureNoise() {
    if (noiseBuffer || !ctx) return noiseBuffer
    const len = Math.floor(ctx.sampleRate * 1.5)
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = noiseBuffer.getChannelData(0)
    let seed = 0x2f6e2b1
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      data[i] = (seed / 0xffffffff) * 2 - 1
    }
    return noiseBuffer
  }

  function initialize() {
    if (disposed) return null
    if (ctx) return ctx
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!context && !AudioCtx) return null
    ctx = context || new AudioCtx({ latencyHint: 'interactive' })
    graph = buildGraph()
    return ctx
  }

  function ensureContext() {
    if (!initialize()) return null
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') ctx.resume().catch(() => {})
    if (!loading && !manifest) loadManifest()
    return ctx
  }

  // ───────────────────────── 加载 ─────────────────────────
  async function fetchChecked(url) {
    const res = await fetch(url, { signal: abort.signal, cache: 'no-store' })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    return res
  }

  function bankKeyOf(track) {
    return track.bank || (track.layer ? track.event + '#' + track.layer : track.event)
  }

  async function decodeTrack(track) {
    const bytes = await (await fetchChecked(resolveUrl(track.path))).arrayBuffer()
    const buffer = await ctx.decodeAudioData(bytes)
    if (disposed) return 0
    const key = bankKeyOf(track)
    const clip = { buffer, trim: dbToGain(track.trimDb || 0), bank: key }
    const bank = banks.get(key)
    if (bank) {
      bank.clips.push(clip)
      bank.remaining = 0
    } else {
      banks.set(key, { clips: [clip], remaining: 0, last: null })
    }
    loadedTrackCount++
    return 1
  }

  function ensureBank(key) {
    if (!initialize()) return Promise.resolve(0)
    if (banks.has(key)) return Promise.resolve(1)
    if (loadingBanks.has(key)) return loadingBanks.get(key)
    const list = trackIndex.get(key)
    if (!list || !list.length) return Promise.resolve(0)
    const job = (async () => {
      let n = 0
      for (const t of list) {
        try {
          n += await decodeTrack(t)
        } catch (e) {
          if (!disposed) failures.push(key + ': ' + (e && e.message ? e.message : e))
        }
      }
      loadingBanks.delete(key)
      return n
    })()
    loadingBanks.set(key, job)
    return job
  }

  async function loadBank(key, urls = []) {
    if (!initialize()) return 0
    if (urls.length) {
      // 外部直接指定 URL 的 bank（调试 / 兜底用）
      let n = 0
      for (const url of urls) {
        try {
          const bytes = await (await fetchChecked(resolveUrl(url))).arrayBuffer()
          const buffer = await ctx.decodeAudioData(bytes)
          const bank = banks.get(key) || { clips: [], remaining: 0, last: null }
          bank.clips.push({ buffer, trim: 1, bank: key })
          banks.set(key, bank)
          loadedTrackCount++
          n++
        } catch (e) {
          if (!disposed) failures.push(key + ': ' + (e && e.message ? e.message : e))
        }
      }
      return n
    }
    return ensureBank(key)
  }

  function loadManifest(relPath = DEFAULT_MANIFEST) {
    if (!initialize()) return Promise.resolve(0)
    if (loading) return loading
    loading = (async () => {
      manifest = await (await fetchChecked(resolveUrl(relPath))).json()
      for (const t of manifest.tracks || []) {
        if (t.active === false) continue
        const key = bankKeyOf(t)
        if (!key || !t.path) continue
        if (!trackIndex.has(key)) trackIndex.set(key, [])
        trackIndex.get(key).push(t)
      }
      const boot = (manifest.preload && manifest.preload.boot) || []
      const bootSet = new Set(boot)
      let cursor = 0
      const worker = async () => {
        while (!disposed && cursor < boot.length) {
          const key = boot[cursor++]
          await ensureBank(key)
        }
      }
      await Promise.all(Array.from({ length: 6 }, worker))
      if (disposed) return 0
      ready = true
      if (ambience) startAmbient()
      if (desiredState) setCombatMusicState(desiredState)
      if (openingPending) playOpening()
      // 其余被引用的 bank 后台补载，不阻塞开局
      const rest = [...trackIndex.keys()].filter(k => !bootSet.has(k) && !banks.has(k))
      cursor = 0
      const bgWorker = async () => {
        while (!disposed && cursor < rest.length) await ensureBank(rest[cursor++])
      }
      Promise.all(Array.from({ length: 3 }, bgWorker)).catch(() => {})
      return loadedTrackCount
    })().catch(e => {
      if (!disposed) failures.push('manifest: ' + (e && e.message ? e.message : e))
      loading = null
      return 0
    })
    return loading
  }

  // ───────────────────────── 播放 ─────────────────────────
  function pick(key) {
    const bank = banks.get(key)
    if (!bank || !bank.clips.length) return null
    const list = bank.clips
    if (!bank.remaining) bank.remaining = list.length
    let i = Math.floor(Math.random() * bank.remaining)
    if (bank.remaining > 1 && list[i] === bank.last) i = (i + 1) % bank.remaining
    const item = list[i]
    list[i] = list[--bank.remaining]
    list[bank.remaining] = bank.last = item
    return item
  }

  function retire(voice, fade = 0.035) {
    if (!voice || !active.has(voice)) return
    const now = ctx.currentTime
    const stopAt = voice.when > now ? now : now + fade + 0.002
    if (voice.stopAt <= stopAt) return
    voice.stopAt = stopAt
    voice.stopping = true
    const level = voice.gain.gain
    hold(level, now)
    level.linearRampToValueAtTime(0, now + fade)
    try { voice.src.stop(stopAt) } catch { /* 已停止 */ }
  }

  function play(layer, when, bus, position, scale, group, loop = false, steady = false, attack = 0) {
    if (!ctx || disposed) return null
    const key = layer.bank
    const clip = pick(key)
    if (!clip) {
      ensureBank(key).catch(() => {})
      return null
    }
    const maxVoices = manifest?.mix?.maxVoices ?? 72
    if (active.size >= maxVoices && !loop && group === 'fx') {
      for (const v of active) {
        if (v.group === 'fx' && !v.stopping) { retire(v, 0.012); break }
      }
    }
    const jit = manifest?.mix?.pitchAndFilterJitter ?? 0.04
    const src = ctx.createBufferSource()
    src.buffer = clip.buffer
    src.loop = loop
    const rate = (layer.rate || 1) * (steady ? 1 : jitter(jit))
    const start = when + (layer.delay || 0)
    const length = Math.min(layer.span || Infinity, clip.buffer.duration / rate)
    src.playbackRate.setValueAtTime(rate, start)
    if (layer.glide) src.playbackRate.exponentialRampToValueAtTime(Math.max(0.05, rate * layer.glide), start + length)
    const target = (layer.gain ?? 0.5) * scale * clip.trim
    const pos = layer.voice ? null : (layer.at || position)
    const out = layer.voice ? graph[layer.voice] : bus
    let panner = null
    if (pos) {
      const dist = manifest?.mix?.distances || {}
      panner = ctx.createPanner()
      panner.panningModel = 'HRTF'
      panner.distanceModel = 'inverse'
      panner.refDistance = group === 'warning' || group === 'guidance' ? (dist.warningRefDistance ?? 9) : (dist.refDistance ?? 5)
      panner.maxDistance = dist.maxDistance ?? 85
      panner.rolloffFactor = dist.rolloff ?? 0.68
      place(panner, 'position', pos)
      panner.connect(out)
      spatialStarts++
    }
    const gain = gainNode(panner || out, attack ? 0 : target)
    if (attack) gain.gain.linearRampToValueAtTime(target, start + attack)
    if (layer.echo) (panner || gain).connect(graph.send)
    let tone = null
    if (layer.lowpass) {
      tone = filter(gain, 'lowpass', layer.lowpass * (steady ? 1 : jitter(jit)), 0.7)
      if (layer.highpass) {
        const hp = ctx.createBiquadFilter()
        hp.type = 'highpass'
        hp.frequency.value = Math.min(ctx.sampleRate * 0.47, layer.highpass)
        hp.connect(tone)
        tone = hp
      }
    }
    src.connect(tone || gain)
    if (layer.span || layer.glide) {
      gain.gain.setValueAtTime(target, start + Math.max(0.01, length - Math.min(0.065, length * 0.25)))
      gain.gain.linearRampToValueAtTime(0, start + length)
    }
    const voice = { src, gain, panner, group, target, rate, when: start, stopAt: Infinity, stopping: false, bank: key }
    active.add(voice)
    src.onended = () => {
      active.delete(voice)
      try { src.disconnect() } catch { /* noop */ }
      try { tone && tone.disconnect() } catch { /* noop */ }
      try { gain.disconnect() } catch { /* noop */ }
      try { panner && panner.disconnect() } catch { /* noop */ }
      if (score === voice) score = null
    }
    src.start(start)
    if (layer.span || layer.glide) src.stop(start + length)
    return voice
  }

  function duckMusic(when, duration = 0.16) {
    const cfg = manifest?.mix?.duck || {}
    const a = graph.duck.gain
    hold(a, ctx.currentTime)
    if (when > ctx.currentTime) a.setValueAtTime(a.value, when)
    a.linearRampToValueAtTime(cfg.depth ?? 0.31, when + (cfg.attack ?? 0.028))
    a.setValueAtTime(cfg.depth ?? 0.31, when + duration)
    a.exponentialRampToValueAtTime(1, when + duration + (cfg.release ?? 0.74))
    ducks++
  }

  // ───────────────────────── 无线电声纹合成 ─────────────────────────
  function playVoice(id, text, durationSec, when) {
    const spec = manifest?.voiceBank?.[id]
    if (!ctx || disposed || !spec || !spec.bus) return false
    const out = graph[spec.bus]
    const dur = clamp(durationSec || 3, 0.4, 12)
    const rate = spec.syllableRate || 5
    const syllables = Math.max(2, Math.min(Math.round(dur * rate), 48))
    const step = dur / syllables
    const body = gainNode(out, 0)
    const src = ctx.createOscillator()
    src.type = 'sawtooth'
    const f0 = spec.f0 || 110
    src.frequency.setValueAtTime(f0, when)
    const voiced = gainNode(body, 1 - (spec.noise ?? 0.15))
    src.connect(voiced)
    const noise = ctx.createBufferSource()
    noise.buffer = ensureNoise()
    noise.loop = true
    const breath = gainNode(body, spec.noise ?? 0.15)
    const hiss = ctx.createBiquadFilter()
    hiss.type = 'highpass'
    hiss.frequency.value = 1800
    noise.connect(hiss)
    hiss.connect(breath)
    // 三路共振峰并行，模拟声道
    const formants = spec.formants || [520, 1350, 2500]
    for (let i = 0; i < formants.length; i++) {
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = formants[i]
      bp.Q.value = 5 + i * 2
      const g = ctx.createGain()
      g.gain.value = i === 0 ? 1 : 0.55 / i
      src.connect(bp)
      noise.connect(bp)
      bp.connect(g)
      g.connect(body)
    }
    // 音节包络：每拍一次起音 + 随机音高微动，模拟说话节奏
    const chars = String(text || '')
    let hash = 0
    for (let i = 0; i < chars.length; i++) hash = (hash * 31 + chars.charCodeAt(i)) >>> 0
    const env = body.gain
    env.setValueAtTime(0, when)
    for (let i = 0; i < syllables; i++) {
      const t = when + i * step
      const seed = ((hash >> (i % 16)) + i * 2654435761) >>> 0
      const accent = 0.55 + ((seed % 100) / 100) * 0.45
      const gap = i === syllables - 1 ? 0 : step * (0.72 + ((seed >> 8) % 20) / 100)
      env.linearRampToValueAtTime(accent, t + step * 0.18)
      env.linearRampToValueAtTime(accent * 0.35, t + gap * 0.85)
      env.linearRampToValueAtTime(0.02, t + gap)
      const pitch = f0 * (0.86 + (((seed >> 4) % 100) / 100) * 0.34)
      src.frequency.linearRampToValueAtTime(pitch, t + step * 0.5)
    }
    env.linearRampToValueAtTime(0, when + dur)
    if (spec.rumble) {
      const rumble = ctx.createOscillator()
      rumble.type = 'sine'
      rumble.frequency.value = 46
      const rg = gainNode(body, spec.rumble)
      rumble.connect(rg)
      rumble.start(when)
      rumble.stop(when + dur)
    }
    src.start(when)
    src.stop(when + dur + 0.05)
    noise.start(when)
    noise.stop(when + dur + 0.05)
    src.onended = () => {
      try { body.disconnect() } catch { /* noop */ }
    }
    voiceSynthCount++
    return true
  }

  // ───────────────────────── 事件分发 ─────────────────────────
  function emit(key, position = null, level = 1, group = 'fx') {
    if (!ctx || disposed) return 0
    const name = manifest?.aliases?.[key] || key
    const cue = manifest?.events?.[name]
    const now = ctx.currentTime
    if (!cue) {
      if (!trackIndex.has(name)) return 0
      return +!!play({ bank: name, gain: 0.5 }, now, graph.world, position, level, group)
    }
    if (cue.cooldown) {
      if ((cooldowns.get(name) ?? -1) > now) return 0
      cooldowns.set(name, now + cue.cooldown)
    }
    if (cue.music) setCombatMusicState(cue.music)
    if (cue.duckAt != null) duckMusic(now + cue.duckAt, cue.duckHold)
    // 命中反馈 / 界面 / 引导 / 通讯类事件走干声总线，不参与 HRTF 空间化
    const uiLike = group === 'guidance' || group === 'ui' || UI_DRY.test(name)
    let n = 0
    for (const layer of cue.layers) {
      if (play(layer, now, uiLike ? graph.ui : graph.world, position, level, group)) n++
    }
    if (cue.voice) playVoice(cue.voice.id, cue.voice.text, cue.voice.durationSec, now + 0.12)
    if (cue.follow) n += emit(cue.follow, position, level, group)
    return n
  }

  function weaponIndex(id) {
    const list = manifest?.weapons || []
    if (typeof id === 'number') return clamp(id, 0, Math.max(0, list.length - 1))
    // weapons[] 存的是 S01 武器 id；aliases 是 id → 事件名，只在 id 未知时才回退
    const raw = list.indexOf(id)
    if (raw !== -1) return raw
    const aliased = list.indexOf(manifest?.aliases?.[id] || id)
    return aliased === -1 ? 0 : aliased
  }

  function playWeaponFire(options = {}) {
    if (!ready) return 0
    const id = typeof options === 'string' ? options : options.weaponId ?? options.weaponPrefix ?? 0
    currentWeapon = weaponIndex(id)
    if (options.mode === 'flame') {
      lastWeaponLayers = emit('weapon_flame_ignite', options.position, options.gain ?? 1)
      return lastWeaponLayers
    }
    const key = manifest.weapons[currentWeapon]
    lastWeaponLayers = emit(key, options.position, options.gain ?? 1)
    if (lastWeaponLayers >= 4) shots++
    return lastWeaponLayers
  }

  function playReload(id = currentWeapon, gain = 1) {
    if (!ready) return 0
    const idx = weaponIndex(id)
    return emit(['rivet_reload', 'saw_reload', 'canister_reload'][idx], null, gain)
  }

  function playSpatialSfx(key, position = null, gain = 0.9) {
    if (key === 'weapon_reload') return playReload(currentWeapon, gain)
    if (key === 'opening_sequence' || key === 'opening') return playOpening()
    return emit(key, position, gain)
  }

  function playFootstep(surface = 'metal', position = null, gain = 1) {
    const name = /wet|oil|puddle|sludge/.test(surface) ? 'wet' : /sand|concrete|rock|dirt|rubble/.test(surface) ? 'concrete' : 'metal'
    return emit('footstep_' + name, position, gain)
  }

  function playImpact(surface, position, gain = 1) {
    return emit(/organic|flesh|body|raider|brute/.test(String(surface)) ? 'impact_flesh' : 'impact_metal', position, gain)
  }

  function playExplosion(position, gain = 1) {
    return emit('explosion', position, gain)
  }

  function playTelegraph(attack, position, gain = 1) {
    const id = typeof attack === 'string' ? attack : (attack && (attack.id || attack.attack)) || ''
    return emit(id.startsWith('warn_') ? id : 'warn_' + id, position, gain, 'warning')
  }

  function playEnemyAttack(attack, position, gain = 1) {
    const id = typeof attack === 'string' ? attack : (attack && (attack.id || attack.attack)) || ''
    return emit(id, position, gain)
  }

  function playNarrative(beat, position = null) {
    const id = typeof beat === 'string' ? beat : beat && beat.id
    return emit(id, position, 1, 'story')
  }

  function playGuidance(trigger, position = null) {
    const id = typeof trigger === 'string' ? trigger : trigger && (trigger.id || trigger.trigger)
    return emit(id, position, 1, 'guidance')
  }

  function skipOpening() {
    openingPending = false
    for (const v of active) if (v.group === 'opening') retire(v)
  }

  function playOpening() {
    skipOpening()
    if (!ready) { openingPending = true; return 0 }
    return emit('opening', null, 1, 'opening')
  }

  // ───────────────────────── 循环声源 ─────────────────────────
  function startLoop(id, name, position = null, level = 1) {
    if (!ctx || disposed || loops.has(id)) return false
    const layer = manifest?.loops?.[name]
    if (!layer) return false
    if (!banks.has(layer.bank)) {
      ensureBank(layer.bank).then(() => { if (!disposed) startLoop(id, name, position, level) }).catch(() => {})
      return false
    }
    const bed = !!layer.bed
    const opts = position && layer.at ? { ...layer, at: position } : layer
    const voice = play(opts, ctx.currentTime, bed ? graph.environment : graph.world, position, level,
      bed ? 'bed' : 'motor', true, true, bed ? 0.48 : 0.12)
    if (!voice) return false
    loops.set(id, voice)
    return true
  }

  function updateLoop(id, position, rpm = 0) {
    const v = loops.get(id)
    if (!v || !ctx) return
    if (v.panner && position) place(v.panner, 'position', position)
    const r = clamp(rpm)
    if (Math.abs((v.rpm ?? 0) - r) < 0.01) return
    v.rpm = r
    v.src.playbackRate.setTargetAtTime(v.rate * (1 + 0.74 * r), ctx.currentTime, 0.085)
    v.gain.gain.setTargetAtTime(v.target * (1 + 0.28 * r), ctx.currentTime, 0.065)
  }

  function stopLoop(id) {
    const v = loops.get(id)
    if (!v) return
    retire(v, 0.11)
    loops.delete(id)
  }

  function startAmbient() {
    ambience = true
    if (!manifest?.loops) return
    for (const [name, layer] of Object.entries(manifest.loops)) {
      if (layer.bed || layer.at) startLoop(name, name)
    }
  }

  function stopAmbient() {
    ambience = false
    if (!manifest?.loops) return
    for (const name of Object.keys(manifest.loops)) stopLoop(name)
  }

  // ───────────────────────── 动态配乐状态机 ─────────────────────────
  function applyMusic(state, fadeSec) {
    const cfg = manifest?.music?.[state]
    if (!cfg) return false
    const key = typeof cfg === 'string' ? cfg : cfg.bank
    const layer = { bank: key, gain: (typeof cfg === 'string' ? 1 : cfg.gain ?? 1) }
    const loop = typeof cfg === 'string' ? !finale(state) : cfg.loop !== false
    const end = finale(state)
    const next = play(layer, ctx.currentTime, graph.music, null, 1, 'score', loop, true, end ? 0.035 : fadeSec)
    if (!next) return false
    const prev = score
    const prevBank = prev && prev.bank
    retire(prev, fadeSec)
    activeBgmState = state
    score = next
    if (end) for (const [id, v] of loops) if (v.group === 'motor') stopLoop(id)
    graph.environment.gain.setTargetAtTime(end ? 0.36 : 1, ctx.currentTime, 0.26)
    // 交叉淡化完成后释放旧配乐缓冲，控制常驻内存
    if (prevBank && prevBank !== key && prev && prev.src) {
      const prevOnEnded = prev.src.onended
      prev.src.onended = () => {
        try { if (prevOnEnded) prevOnEnded() } catch { /* noop */ }
        const b = banks.get(prevBank)
        if (b && !active.has(prev)) {
          for (const c of b.clips) c.buffer = null
          banks.delete(prevBank)
        }
      }
    }
    return true
  }

  function setCombatMusicState(state, fadeSec = manifest?.mix?.musicFadeSec ?? 0.68) {
    if (!manifest || disposed) return false
    if (!manifest.music?.[state]) return false
    desiredState = state
    if (!ready) return false
    if (state === activeBgmState) return false
    const fade = clamp(fadeSec, 0.018, 4)
    const cfg = manifest.music[state]
    const key = typeof cfg === 'string' ? cfg : cfg.bank
    if (!banks.has(key)) {
      if (pendingMusic === state) return false
      pendingMusic = state
      ensureBank(key).then(() => {
        pendingMusic = null
        if (!disposed && desiredState === state) applyMusic(state, fade)
      }).catch(() => { pendingMusic = null })
      return false
    }
    return applyMusic(state, fade)
  }

  function setIntensity(value, bossAlive = false) {
    if (finale(desiredState)) return
    const cfg = manifest?.mix?.intensity || {}
    const t = clamp(value)
    if (bossAlive) return setCombatMusicState('boss')
    if (t >= (cfg.combat ?? 0.66) || (desiredState === 'combat' && t > (cfg.combatHold ?? 0.48))) return setCombatMusicState('combat')
    if (t >= (cfg.alert ?? 0.26) || (desiredState !== 'explore' && t > (cfg.alertHold ?? 0.14))) return setCombatMusicState('alert')
    return setCombatMusicState('explore')
  }

  // ───────────────────────── 设置 / 生命周期 ─────────────────────────
  function setVolume(key, value) {
    const bus = String(key).replace(/_?volume$/i, '').toLowerCase()
    if (!Object.hasOwn(volumes, bus)) return
    volumes[bus] = clamp(value > 1 ? value / 100 : value)
    if (graph && ctx) graph[bus].gain.setTargetAtTime(volumes[bus], ctx.currentTime, 0.022)
  }

  function setPaused(flag) {
    paused = !!flag
    if (!graph || !ctx) return
    graph.world.gain.setTargetAtTime(paused ? 0 : 1, ctx.currentTime, 0.035)
    graph.ui.gain.setTargetAtTime(paused ? 0.5 : 1, ctx.currentTime, 0.05)
    graph.music.gain.setTargetAtTime(paused ? 0.34 : 1, ctx.currentTime, 0.09)
    graph.environment.gain.setTargetAtTime(paused ? 0.13 : finale(activeBgmState) ? 0.36 : 1, ctx.currentTime, 0.1)
  }

  function updateListener(position, forward, up) {
    if (!ctx || disposed || !ctx.listener) return
    const l = ctx.listener
    if (l.positionX) {
      place(l, 'position', position)
      place(l, 'forward', forward)
      place(l, 'up', up)
      return
    }
    // 旧版 Firefox：AudioParam 形式不可用时回退到 legacy API
    const p = position || {}
    const f = forward || {}
    const u = up || {}
    if (typeof l.setPosition === 'function') l.setPosition(p.x ?? p[0] ?? 0, p.y ?? p[1] ?? 0, p.z ?? p[2] ?? 0)
    if (typeof l.setOrientation === 'function') {
      l.setOrientation(f.x ?? f[0] ?? 0, f.y ?? f[1] ?? 0, f.z ?? f[2] ?? -1, u.x ?? u[0] ?? 0, u.y ?? u[1] ?? 1, u.z ?? u[2] ?? 0)
    }
  }

  function reset() {
    if (disposed) return
    openingPending = false
    cooldowns.clear()
    for (const v of [...active]) if (v.group !== 'bed') retire(v)
    for (const [k, v] of [...loops]) if (v.group !== 'bed') loops.delete(k)
    currentWeapon = 0
    score = null
    activeBgmState = null
    if (graph) {
      hold(graph.duck.gain, ctx.currentTime)
      graph.duck.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.1)
    }
    setPaused(false)
    setCombatMusicState('explore', 0.32)
  }

  function getAudit() {
    return {
      mode: 'native',
      contextState: disposed ? 'closed' : (ctx?.state || 'uninitialized'),
      ready,
      loadedTrackCount,
      bankCount: banks.size,
      pendingBanks: loadingBanks.size,
      failed: failures.slice(0, 20),
      activeBgmState,
      desiredBgmState: desiredState,
      scorePlaying: !!score,
      voices: active.size,
      loops: loops.size,
      hrtfEnabled: !!ctx && !disposed,
      spatialStarts,
      shots,
      lastWeaponLayers,
      ducks,
      voiceSynthCount,
      volumes: { ...volumes },
      paused,
      reductionDb: graph?.limiter?.reduction || 0
    }
  }

  function dispose() {
    if (disposed) return
    disposed = true
    ready = false
    try { abort.abort() } catch { /* noop */ }
    for (const v of active) {
      try { v.src.onended = null; v.src.stop(); v.src.disconnect() } catch { /* noop */ }
    }
    active.clear()
    loops.clear()
    banks.clear()
    trackIndex.clear()
    loadingBanks.clear()
    cooldowns.clear()
    try { graph?.master.disconnect() } catch { /* noop */ }
    if (!context && ctx && typeof ctx.close === 'function') ctx.close().catch(() => {})
    graph = null
    score = null
    manifest = null
    ctx = null
    activeBgmState = null
  }

  return {
    ensureContext,
    loadBank,
    loadManifest,
    setVolume,
    setMasterVolume: v => setVolume('master', v),
    setSfxVolume: v => setVolume('sfx', v),
    setBgmVolume: v => setVolume('bgm', v),
    playWeaponFire,
    playReload,
    playSpatialSfx,
    playImpact,
    playExplosion,
    playFootstep,
    playTelegraph,
    playEnemyAttack,
    playNarrative,
    playGuidance,
    playVoice,
    playOpening,
    skipOpening,
    startLoop,
    updateLoop,
    stopLoop,
    startAmbient,
    stopAmbient,
    updateListener,
    setCombatMusicState,
    setIntensity,
    setPaused,
    reset,
    getAudit,
    dispose
  }
}
