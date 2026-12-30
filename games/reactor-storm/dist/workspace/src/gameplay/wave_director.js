/**
 * REACTOR STORM · 波次导演 / 反应堆目标 / 难度 / 胜负结算（S08 终版）
 *
 * 数值来源：design/game_spec.json#match_loop / #difficulty_modes / #scoring / #win_conditions / #lose_conditions。
 *
 * 规格缺口说明（game_spec 未提供、S08 自行裁定并在此显式记录）：
 * - `waves[*]` 只有 `duration_s`，**没有逐波刷怪节奏**。本导演采用：
 *   每波在 `duration * 0.65` 秒内按 `interval = clamp(duration*0.65/total, 0.5, 2.6)` 均匀投放，
 *   并施加 **同屏上限 MAX_ALIVE**（超出则排队），既保证节奏又不让 draw call 失控。
 * - 敌人模型池按同屏上限分配（见 POOL_COUNTS），波次总量大于池容量时自动排队复用。
 */

import { ENEMY_DEFS } from './enemy_ai.js'

/** 六波编制（enemy / count / spawn_gates）与时长，逐项取自 game_spec.match_loop.waves */
export const WAVE_DEFS = Object.freeze([
  { id: 'W1', name: 'PROBING ATTACK', nameZh: '试探', duration: 45, composition: { crawler: 14, trooper: 2 }, gates: ['south_gate', 'east_door'] },
  { id: 'W2', name: 'FIRE SUPPRESSION', nameZh: '火力压制', duration: 60, composition: { crawler: 10, trooper: 6, wasp: 4 }, gates: ['south_gate', 'west_door', 'air'] },
  { id: 'W3', name: 'AIR HARASSMENT', nameZh: '空中骚扰', duration: 70, composition: { crawler: 8, trooper: 6, wasp: 10, bulwark: 1 }, gates: ['east_door', 'north_breach', 'air'] },
  { id: 'W4', name: 'STEEL FLOOD', nameZh: '钢铁洪流', duration: 80, composition: { crawler: 16, trooper: 8, wasp: 8, bulwark: 2 }, gates: ['south_gate', 'east_door', 'west_door', 'air'] },
  { id: 'W5', name: 'EVE OF THE ASSAULT', nameZh: '总攻前夜', duration: 90, composition: { crawler: 20, trooper: 10, wasp: 12, bulwark: 3 }, gates: ['south_gate', 'east_door', 'west_door', 'north_breach', 'air'] },
  { id: 'W6', name: 'MELTDOWN OVERSEER', nameZh: '熔毁统领', duration: 240, composition: { boss: 1, crawler: 12, wasp: 6 }, gates: ['south_gate', 'air'] }
])

/** 难度档（game_spec.difficulty_modes） */
export const DIFFICULTY_MODES = Object.freeze({
  standard: { id: 'standard', label: 'STANDARD', hp: 1.0, damage: 1.0, reactor: 1000 },
  hazard: { id: 'hazard', label: 'HAZARD', hp: 1.25, damage: 1.3, reactor: 800 },
  meltdown: { id: 'meltdown', label: 'MELTDOWN', hp: 1.5, damage: 1.6, reactor: 600 }
})

/** 计分（game_spec.scoring） */
const SCORING = Object.freeze({
  comboWindow: 4,
  comboMax: 3.0,
  comboStep: 0.1,
  weakBonus: 1.5,
  waveClear: 500,
  noDamageWave: 300,
  reactorPerPct: 20,
  grades: [{ grade: 'S', min: 22000 }, { grade: 'A', min: 16000 }, { grade: 'B', min: 10000 }, { grade: 'C', min: 0 }]
})

const INTERMISSION_SEC = 12
const FIRST_WAVE_DELAY_SEC = 4
const MAX_ALIVE = 14
const SPAWN_WINDOW_RATIO = 0.65

/** 模型池容量：按同屏上限分配，保证零运行时 GLB 克隆 */
export const POOL_COUNTS = Object.freeze({ crawler: 8, trooper: 5, wasp: 7, bulwark: 2, boss: 1 })

const _pos = { x: 0, y: 0, z: 0 }

function gatePosition(spawns, gateId, out) {
  const ground = (spawns && spawns.enemy_ground) || []
  const air = (spawns && spawns.enemy_air) || []
  // 波次表用逻辑口 'air' 表示屋顶破口；实际落点从 layout 的多个空中口随机取，避免蜂群总是同一处俯冲
  if (gateId === 'air' && air.length > 0) {
    const pick = air[(Math.random() * air.length) | 0]
    out.x = pick.position[0]; out.y = pick.position[1]; out.z = pick.position[2]
    return true
  }
  for (const g of ground) if (g.id === gateId) { out.x = g.position[0]; out.y = g.position[1]; out.z = g.position[2]; return true }
  for (const g of air) if (g.id === gateId) { out.x = g.position[0]; out.y = g.position[1]; out.z = g.position[2]; return true }
  return false
}

export function createWaveDirector({
  enemies,
  spawns = {},
  onStateChange = null,
  onVictory = null,
  onDefeat = null
} = {}) {
  if (!enemies) throw new Error('createWaveDirector requires an enemy manager')

  let difficulty = DIFFICULTY_MODES.standard
  let phase = 'idle'
  let waveIndex = 0
  let phaseTimer = 0
  let spawnQueue = []
  let spawnTimer = 0
  let spawnInterval = 1
  let gateCursor = 0
  let reactorHp = difficulty.reactor
  let reactorMax = difficulty.reactor
  let score = 0
  let combo = 1
  let comboTimer = 0
  let waveDamageTaken = false
  let killsTotal = 0
  let elapsedSec = 0
  let bannerTimer = 0
  let banner = null
  const notices = []

  function emit(musicState) {
    onStateChange?.({ phase, wave: waveIndex + 1, totalWaves: WAVE_DEFS.length, musicState, banner, notices })
  }

  function setDifficulty(id) {
    difficulty = DIFFICULTY_MODES[id] || DIFFICULTY_MODES.standard
    enemies.setDifficulty({ hp: difficulty.hp, damage: difficulty.damage })
    if (phase === 'idle') {
      reactorMax = difficulty.reactor
      reactorHp = reactorMax
    }
    return difficulty
  }

  function buildQueue(wave) {
    const queue = []
    for (const [archetype, count] of Object.entries(wave.composition)) {
      for (let i = 0; i < count; i++) queue.push(archetype)
    }
    // 交错洗牌：让不同兵种交替进场（确定性 LCG，避免每局节奏雷同）
    let seed = wave.duration * 31 + queue.length
    for (let i = queue.length - 1; i > 0; i--) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      const j = seed % (i + 1)
      const t = queue[i]
      queue[i] = queue[j]
      queue[j] = t
    }
    // Boss 永远第一个登场
    const bossAt = queue.indexOf('boss')
    if (bossAt > 0) {
      queue.splice(bossAt, 1)
      queue.unshift('boss')
    }
    return queue
  }

  /** 调试 / QA：直接跳到指定波次（0 基） */
  function jumpToWave(index) {
    const i = Math.max(0, Math.min(WAVE_DEFS.length - 1, index | 0))
    spawnQueue = []
    startWave(i)
    return i
  }

  function startWave(index) {
    waveIndex = index
    const wave = WAVE_DEFS[index]
    spawnQueue = buildQueue(wave)
    const total = spawnQueue.length
    spawnInterval = Math.min(2.6, Math.max(0.5, (wave.duration * SPAWN_WINDOW_RATIO) / Math.max(1, total)))
    spawnTimer = 0
    waveDamageTaken = false
    phase = 'spawning'
    banner = {
      kicker: 'WAVE ' + String(index + 1).padStart(2, '0'),
      headline: wave.name,
      subline: 'HOLD THE REACTOR CORE',
      tone: wave.composition.boss ? 'danger' : 'warning'
    }
    bannerTimer = 3.2
    emit('alert')
  }

  function spawnOne() {
    const wave = WAVE_DEFS[waveIndex]
    // 某兵种模型池实例暂时全部占用时，把队首轮转到队尾继续尝试，避免整波被单个兵种卡死
    const tries = Math.min(spawnQueue.length, 6)
    for (let attempt = 0; attempt < tries; attempt++) {
      const archetype = spawnQueue[0]
      if (!archetype) return false
      if (attempt > 0 && archetype === 'boss') return false
      const gateId = archetype === 'boss'
        ? 'south_gate'
        : wave.gates[gateCursor++ % wave.gates.length]
      if (!gatePosition(spawns, gateId, _pos)) {
        _pos.x = 0
        _pos.y = 0
        _pos.z = 24
      }
      const airborne = ENEMY_DEFS[archetype].airborne
      const jitter = archetype === 'boss' ? 0 : 2.2
      _pos.x += (Math.random() - 0.5) * jitter * 2
      _pos.z += (Math.random() - 0.5) * jitter * 2
      if (airborne && _pos.y < 6) _pos.y = 12 + Math.random() * 3
      const unit = enemies.spawn(archetype, _pos)
      if (unit) {
        spawnQueue.shift()
        return true
      }
      spawnQueue.push(spawnQueue.shift())
    }
    return false
  }

  function update(dt) {
    if (phase === 'idle' || phase === 'done') return
    elapsedSec += dt

    if (comboTimer > 0) {
      comboTimer -= dt
      if (comboTimer <= 0) combo = 1
    }
    if (bannerTimer > 0) {
      bannerTimer -= dt
      if (bannerTimer <= 0) {
        banner = null
        emit(currentMusic())
      }
    }

    if (phase === 'intermission') {
      phaseTimer -= dt
      if (phaseTimer <= 0) startWave(waveIndex + 1)
      return
    }

    if (phase === 'spawning' || phase === 'clearing') {
      spawnTimer -= dt
      const alive = enemies.getAliveCount()
      if (spawnQueue.length > 0 && spawnTimer <= 0 && alive < MAX_ALIVE) {
        if (spawnOne()) spawnTimer = spawnInterval
        else spawnTimer = 0.4
      }
      if (spawnQueue.length === 0 && alive === 0) {
        // 波次肃清
        score += SCORING.waveClear
        if (!waveDamageTaken) score += SCORING.noDamageWave
        if (waveIndex + 1 >= WAVE_DEFS.length) {
          phase = 'done'
          const pct = Math.round((reactorHp / reactorMax) * 100)
          score += pct * SCORING.reactorPerPct
          const grade = SCORING.grades.find(g => score >= g.min).grade
          emit('victory')
          onVictory?.({ score, grade, reactorPct: pct, kills: killsTotal, elapsedSec })
          return
        }
        phase = 'intermission'
        phaseTimer = INTERMISSION_SEC
        banner = {
          kicker: 'WAVE ' + String(waveIndex + 1).padStart(2, '0') + ' CLEARED',
          headline: 'RESUPPLY // REACTOR SELF-CHECK',
          subline: 'NEXT WAVE IN ' + INTERMISSION_SEC + 'S',
          tone: 'complete'
        }
        bannerTimer = 4
        emit('explore')
        return
      }
      if (spawnQueue.length === 0) phase = 'clearing'
      else phase = 'spawning'
    }
  }

  function currentMusic() {
    if (phase === 'done') return 'victory'
    if (enemies.getBoss()) return 'boss'
    if (phase === 'intermission') return 'explore'
    return 'combat'
  }

  function start() {
    phase = 'intermission'
    phaseTimer = FIRST_WAVE_DELAY_SEC
    waveIndex = -1
    score = 0
    combo = 1
    comboTimer = 0
    killsTotal = 0
    elapsedSec = 0
    reactorMax = difficulty.reactor
    reactorHp = reactorMax
    spawnQueue = []
    banner = { kicker: 'SECTOR-04', headline: 'DEFEND THE REACTOR CORE', subline: 'FIRST WAVE IN ' + FIRST_WAVE_DELAY_SEC + 'S', tone: 'info' }
    bannerTimer = FIRST_WAVE_DELAY_SEC
    emit('explore')
  }

  function reset() {
    enemies.reset()
    phase = 'idle'
    waveIndex = 0
    spawnQueue = []
    banner = null
    notices.length = 0
    reactorMax = difficulty.reactor
    reactorHp = reactorMax
    score = 0
    combo = 1
    comboTimer = 0
    killsTotal = 0
    elapsedSec = 0
  }

  function onEnemyKilled({ unit, crit }) {
    killsTotal++
    const base = unit.def.score || 0
    score += Math.round(base * combo * (crit ? SCORING.weakBonus : 1))
    combo = Math.min(SCORING.comboMax, combo + SCORING.comboStep)
    comboTimer = SCORING.comboWindow
  }

  function damageReactor(amount) {
    if (phase === 'done' || phase === 'idle') return
    reactorHp = Math.max(0, reactorHp - amount)
    if (reactorHp <= 0) {
      phase = 'done'
      emit('defeat')
      onDefeat?.({ reason: 'reactor', score, kills: killsTotal, elapsedSec })
    }
  }

  function markPlayerDamaged() {
    waveDamageTaken = true
  }

  // 常驻快照对象：HUD / QA 每帧读取，零逐帧分配
  const snapshot = {
    phase: 'idle',
    wave: 1,
    totalWaves: WAVE_DEFS.length,
    phaseTimer: 0,
    queued: 0,
    reactor: { hp: 0, maxHp: 0, ratio: 0 },
    score: 0,
    combo: 1,
    kills: 0,
    elapsedSec: 0,
    banner: null,
    difficulty: 'standard',
    musicState: 'explore'
  }

  function getSnapshot() {
    snapshot.phase = phase
    snapshot.wave = Math.max(1, waveIndex + 1)
    snapshot.phaseTimer = phaseTimer
    snapshot.queued = spawnQueue.length
    snapshot.reactor.hp = reactorHp
    snapshot.reactor.maxHp = reactorMax
    snapshot.reactor.ratio = reactorMax > 0 ? reactorHp / reactorMax : 0
    snapshot.score = score
    snapshot.combo = combo
    snapshot.kills = killsTotal
    snapshot.elapsedSec = elapsedSec
    snapshot.banner = banner
    snapshot.difficulty = difficulty.id
    snapshot.musicState = currentMusic()
    return snapshot
  }

  return {
    start,
    reset,
    update,
    jumpToWave,
    setDifficulty,
    onEnemyKilled,
    damageReactor,
    markPlayerDamaged,
    getSnapshot,
    getDifficulty: () => difficulty
  }
}
