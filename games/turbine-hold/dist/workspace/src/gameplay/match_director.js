/**
 * S08 对局导演：波次编排 / 补给窗口 / 控制核心 / 胜负结算 / HUD 局内字段
 *
 * 数值来自 design/game_spec.json：5 波（第 5 波含 Boss）、波间 12s 补给（弹药回满 + 核心修复 15% +
 * 技能冷却清零）、胜利 = 击毁涡轮监工并清空残余且核心完整度 > 0、失败 = 玩家阵亡或核心归零；
 * 难度三档（standard / overpressure / meltdown）缩放敌人 HP、伤害与核心 HP。
 *
 * HUD 只读注入：waveLabel / objectiveLabel / objectiveProgress / boss / killfeed（其余字段由 session 汇总）
 */

import { WAVE_DEFS, DIFFICULTY_DEFS, MATCH_DEFS, ENEMY_DEFS } from './game_config.js'

const SPAWN_KEYS = {
  enemy_drone_welder: ['crane_air'],
  enemy_hound_crawler: ['north_gate', 'west_hatch', 'east_bay'],
  enemy_sentinel_shield: ['north_gate', 'east_bay'],
  enemy_boss_warden: ['north_gate']
}

function pad2(n) {
  return n < 10 ? '0' + n : String(n)
}

export function createMatchDirector({ enemyManager, audio, hud, hooks = {} }) {
  let phase = 'idle'
  let phaseTimer = 0
  let waveIndex = 0
  let spawnQueue = []
  let spawnTimer = 0
  let pendingSummons = 0
  let waveTotal = 0
  let waveKilled = 0
  let coreHp = 1000
  let coreMax = 1000
  let coreWarned = false
  let difficulty = DIFFICULTY_DEFS.standard
  let killfeedTimer = 0
  let victoryTimer = -1
  let defeatReason = ''

  const stats = { kills: 0, shots: 0, hits: 0, crits: 0, damageTaken: 0, timeSec: 0, bossKilled: false }

  const bossFrame = { visible: false, name: 'BOSS', hp: 0, maxHp: 1, phase: 1, phaseMarks: [0.34, 0.67] }
  const killfeed = { label: 'TARGET ELIMINATED', title: '' }
  const frame = {
    waveLabel: 'WAVE 01',
    objectiveLabel: 'TURBINE HALL',
    objectiveProgress: 0,
    boss: bossFrame,
    killfeed: null
  }

  function playAudio(key) {
    if (audio && key) audio.play(key)
  }

  function toast(message, tone, durationMs) {
    if (hud && hud.pushToast) hud.pushToast({ message, tone: tone || 'alert', durationMs: durationMs || 3600 })
  }

  function setMusic(state) {
    if (audio && audio.setCombatMusicState) audio.setCombatMusicState(state, { fadeSec: 0.8 })
  }

  function buildQueue(wave) {
    const lists = {
      enemy_drone_welder: [],
      enemy_hound_crawler: [],
      enemy_sentinel_shield: [],
      enemy_boss_warden: []
    }
    for (let i = 0; i < wave.drones; i++) lists.enemy_drone_welder.push(i)
    for (let i = 0; i < wave.hounds; i++) lists.enemy_hound_crawler.push(i)
    for (let i = 0; i < wave.sentinels; i++) lists.enemy_sentinel_shield.push(i)
    for (let i = 0; i < wave.boss; i++) lists.enemy_boss_warden.push(i)

    const order = ['enemy_drone_welder', 'enemy_hound_crawler', 'enemy_sentinel_shield']
    const queue = []
    let remaining = wave.drones + wave.hounds + wave.sentinels
    let cursor = 0
    let delay = 0
    while (remaining > 0) {
      const id = order[cursor % order.length]
      cursor += 1
      const list = lists[id]
      if (!list.length) continue
      const idx = list.shift()
      remaining -= 1
      const keys = SPAWN_KEYS[id]
      queue.push({ archetype: id, spawnKey: keys[idx % keys.length], delay })
      delay += id === 'enemy_sentinel_shield' ? 3.2 : MATCH_DEFS.spawnIntervalSec
    }
    for (let i = 0; i < lists.enemy_boss_warden.length; i++) {
      queue.push({ archetype: 'enemy_boss_warden', spawnKey: 'north_gate', delay: delay + 2.5 })
    }
    return queue
  }

  function beginWave(index) {
    waveIndex = index
    const wave = WAVE_DEFS[index]
    spawnQueue = buildQueue(wave)
    waveTotal = wave.drones + wave.hounds + wave.sentinels + wave.boss
    waveKilled = 0
    spawnTimer = 0
    phase = 'wave'
    frame.waveLabel = 'WAVE ' + pad2(index + 1)
    toast('ALERT · WAVE ' + pad2(index + 1) + ' INBOUND', 'warning', 3200)
    if (wave.drones > 0) toast('ALERT · DRONE SWARM', 'warning', 4200)
    if (wave.sentinels > 0) toast('DANGER · SENTINEL', 'danger', 4200)
    if (wave.boss > 0) {
      toast('DANGER · TURBINE WARDEN', 'danger', 5200)
      setMusic('boss')
    } else {
      setMusic('combat')
    }
    playAudio('wave_start')
    if (hooks.onWaveStart) hooks.onWaveStart(index, wave)
  }

  function start(difficultyId) {
    difficulty = DIFFICULTY_DEFS[difficultyId] || DIFFICULTY_DEFS.standard
    coreMax = difficulty.coreHp
    coreHp = coreMax
    coreWarned = false
    phase = 'intro'
    phaseTimer = MATCH_DEFS.introSec
    waveIndex = 0
    spawnQueue = []
    pendingSummons = 0
    victoryTimer = -1
    defeatReason = ''
    killfeedTimer = 0
    frame.killfeed = null
    frame.waveLabel = 'WAVE 01'
    frame.objectiveProgress = 0
    stats.kills = 0
    stats.shots = 0
    stats.hits = 0
    stats.crits = 0
    stats.damageTaken = 0
    stats.timeSec = 0
    stats.bossKilled = false
    if (enemyManager) {
      enemyManager.setHpScale(difficulty.hpScale)
      enemyManager.reset()
    }
    setMusic('alert')
    toast('HOLD THE CONTROL PLATFORM', 'alert', 3200)
  }

  function reset() {
    phase = 'idle'
    spawnQueue = []
    pendingSummons = 0
    victoryTimer = -1
    frame.killfeed = null
    bossFrame.visible = false
    if (enemyManager) enemyManager.reset()
  }

  function spawnNext() {
    const entry = spawnQueue[0]
    if (!entry) return false
    const unit = enemyManager.spawn(entry.archetype, entry.spawnKey)
    if (!unit) return false
    spawnQueue.shift()
    return true
  }

  function update(dt) {
    if (phase === 'idle' || phase === 'victory' || phase === 'defeat') {
      if (killfeedTimer > 0) {
        killfeedTimer -= dt
        if (killfeedTimer <= 0) frame.killfeed = null
      }
      return
    }
    stats.timeSec += dt

    if (killfeedTimer > 0) {
      killfeedTimer -= dt
      if (killfeedTimer <= 0) frame.killfeed = null
    }

    const alive = enemyManager ? enemyManager.getAliveCount() : 0
    if (audio && audio.setCombatIntensity) audio.setCombatIntensity(Math.min(1, alive / 8))

    const boss = enemyManager ? enemyManager.getBoss() : null
    if (boss) {
      bossFrame.visible = true
      bossFrame.hp = boss.hp
      bossFrame.maxHp = boss.maxHp
      bossFrame.phase = boss.phase
    } else {
      bossFrame.visible = false
    }

    if (phase === 'intro') {
      phaseTimer -= dt
      if (phaseTimer <= 0) beginWave(0)
    } else if (phase === 'wave') {
      spawnTimer -= dt
      if (spawnQueue.length > 0 && spawnTimer <= 0 && alive < MATCH_DEFS.maxConcurrent) {
        if (spawnNext()) {
          spawnTimer = MATCH_DEFS.spawnIntervalSec
        } else {
          // 实例池耗尽：重试 4 次后丢弃该条目，避免卡住波次结算
          const entry = spawnQueue[0]
          entry.retries = (entry.retries || 0) + 1
          if (entry.retries > 4) spawnQueue.shift()
          spawnTimer = 0.5
        }
      }
      const done = spawnQueue.length === 0 && enemyManager.getAliveCount() === 0
      if (done) {
        if (waveIndex >= WAVE_DEFS.length - 1) {
          if (victoryTimer < 0) {
            victoryTimer = MATCH_DEFS.victoryDelaySec
            setMusic('victory')
          } else {
            victoryTimer -= dt
            if (victoryTimer <= 0) {
              phase = 'victory'
              if (hooks.onVictory) hooks.onVictory(buildResult('victory'))
            }
          }
        } else {
          phase = 'intermission'
          phaseTimer = MATCH_DEFS.intermissionSec
          coreHp = Math.min(coreMax, coreHp + coreMax * MATCH_DEFS.supplyCoreRepair)
          coreWarned = coreHp / coreMax < MATCH_DEFS.coreWarnRatio
          if (hooks.onResupply) hooks.onResupply()
          setMusic('explore')
          toast('SUPPLY DROP · RESUPPLIED', 'alert', 4200)
          playAudio('objective')
        }
      }
    } else if (phase === 'intermission') {
      phaseTimer -= dt
      if (phaseTimer <= 0) beginWave(waveIndex + 1)
    }

    const clearedWaves = phase === 'intermission' ? waveIndex + 1 : waveIndex
    const inWave = waveTotal > 0 ? Math.min(1, waveKilled / waveTotal) : 0
    frame.objectiveProgress = Math.min(1, (clearedWaves + (phase === 'wave' || phase === 'intro' ? inWave : 0)) / WAVE_DEFS.length)
  }

  function buildResult(outcome) {
    const acc = stats.shots > 0 ? stats.hits / stats.shots : 0
    const coreRatio = Math.max(0, coreHp / coreMax)
    const dmgRatio = Math.max(0, 1 - stats.damageTaken / 320)
    const score = acc * 40 + dmgRatio * 30 + coreRatio * 30
    const rank = outcome !== 'victory' ? 'C' : score >= 82 ? 'S' : score >= 68 ? 'A' : score >= 52 ? 'B' : 'C'
    const t = Math.max(0, Math.round(stats.timeSec))
    const time = pad2(Math.floor(t / 60)) + ':' + pad2(t % 60)
    return {
      outcome,
      rank,
      summary:
        outcome === 'victory'
          ? 'TURBINE WARDEN DESTROYED · HALL TH-07 SECURED'
          : defeatReason === 'core'
            ? 'CONTROL CORE BREACHED — REGROUP AND REDEPLOY'
            : 'OPERATOR DOWN — REGROUP AND REDEPLOY',
      stats: [
        { label: 'TIME', value: time, ratio: Math.min(1, t / 600) },
        { label: 'KILLS', value: String(stats.kills), ratio: Math.min(1, stats.kills / 40) },
        { label: 'ACCURACY', value: Math.round(acc * 100) + '%', ratio: acc },
        { label: 'CORE', value: Math.round(coreRatio * 100) + '%', ratio: coreRatio },
        { label: 'DAMAGE TAKEN', value: String(Math.round(stats.damageTaken)), ratio: Math.min(1, stats.damageTaken / 320) }
      ]
    }
  }

  return {
    start,
    reset,
    update,
    beginWave,
    getFrame: () => frame,
    getPhase: () => phase,
    getDifficulty: () => difficulty,
    getStats: () => stats,
    getCoreRatio: () => Math.max(0, coreHp / coreMax),
    buildResult,
    damageCore(amount) {
      if (phase === 'victory' || phase === 'defeat' || phase === 'idle') return
      coreHp = Math.max(0, coreHp - amount)
      if (!coreWarned && coreHp / coreMax < MATCH_DEFS.coreWarnRatio) {
        coreWarned = true
        toast('DANGER · CORE INTEGRITY 50%', 'danger', 4200)
        playAudio('ui_alert')
      }
      if (coreHp <= 0) {
        phase = 'defeat'
        defeatReason = 'core'
        setMusic('defeat')
        playAudio('defeat_stinger')
        if (hooks.onDefeat) hooks.onDefeat(buildResult('defeat'))
      }
    },
    defeatByPlayer() {
      if (phase === 'victory' || phase === 'defeat') return
      phase = 'defeat'
      defeatReason = 'player'
      setMusic('defeat')
      playAudio('defeat_stinger')
      if (hooks.onDefeat) hooks.onDefeat(buildResult('defeat'))
    },
    notifyKill(unit) {
      stats.kills += 1
      waveKilled += 1
      if (unit.def.isBoss) stats.bossKilled = true
      killfeed.title = unit.def.isBoss ? 'TURBINE WARDEN' : 'MECH UNIT ' + pad2(((unit.killIndex - 1) % 99) + 1)
      frame.killfeed = killfeed
      killfeedTimer = MATCH_DEFS.killfeedSec
    },
    notifyShot(hit, crit) {
      stats.shots += 1
      if (hit) stats.hits += 1
      if (crit) stats.crits += 1
    },
    notifyDamageTaken(amount) {
      stats.damageTaken += amount
    },
    queueSummon(archetype) {
      spawnQueue.push({ archetype, spawnKey: archetype === 'enemy_drone_welder' ? 'crane_air' : 'north_gate', delay: 0, summon: true })
    },
    getEnemyDef: id => ENEMY_DEFS[id]
  }
}
