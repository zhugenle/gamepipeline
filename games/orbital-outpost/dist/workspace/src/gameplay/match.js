/**
 * S06 · 对局编排（波次 / 引擎充能 / 生命护甲 / 技能冷却 / HUD 遥测 / 胜负 / 统计）
 * ---------------------------------------------------------------------------
 * 数值全部来自 design/game_spec.json（S01 定稿）转写的 level_data.js：
 *   - 引擎充能 0.32%/s（完整度 < 50% 减半），清波 +8%，25/50/75% 各 +1 次引擎谐振
 *   - 母机波由「充能 100%」触发；击毁母机且完整度 > 0 → 胜利
 *   - 玩家生命归零 / 引擎完整度归零 → 失败
 *   - Q 孢子燃爆弹（12s 冷却）/ E 引擎谐振（1.2s 引导，消耗充能次数）/ F 热能切割刃（武器系统内）
 * 本模块只做编排与遥测，不直接改写 S05A 冻结 UI（仅调用 hud.updateHud / pushToast）。
 */

import * as THREE from 'three'
import {
  PLAYER,
  ENGINE,
  SKILLS,
  WAVES,
  DIFFICULTY,
  KILL_VERBS,
  WAVE_INTERMISSION,
  HOLD_SKIRMISH,
  SUPPLY,
  WEAPONS
} from './level_data.js'

const MAX_FEED = 4
/** 同屏敌人上限（性能护栏：每只 26k 三角形 + 阴影投射） */
const CONCURRENT_CAP = 14

const PROMPT_RESONANCE = 'ENGINE RESONANCE // CHANNELING'
const PROMPT_MARKED = 'MARKED // +15% DAMAGE TAKEN'
const PROMPT_STANDBY = 'HOLD THE PAD // ENGINE CHARGING'
const PROMPT_RESUPPLY = 'RESUPPLY // NEXT WAVE INBOUND'
const PROMPT_HOLDOUT = 'ENGINE CHARGING // HOLD UNTIL IGNITION'

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function fmtTime(sec) {
  const s = Math.max(0, Math.round(sec))
  return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60)
}

export function createMatch({
  camera,
  input,
  player,
  weapons,
  enemies,
  worldFx,
  world,
  vfx,
  screenFx,
  audio,
  hud,
  onBossStage = () => {},
  onOutcome = () => {}
}) {
  // ---------------------------------------------------------------- 状态
  let difficulty = DIFFICULTY.veteran
  /** idle | countdown | active | intermission | holdout | boss | over */
  let phase = 'idle'
  let waveIndex = -1
  let waveT = 0
  let phaseT = 0
  let engineCharge = 0
  let engineIntegrity = ENGINE.integrity
  let milestoneIndex = 0
  let hp = PLAYER.hp
  let armor = PLAYER.armor
  let armorDelay = 0
  let resonanceCharges = 0
  let sporeCd = 0
  let resonanceT = 0
  let markT = 0
  let markBonus = 0
  let godMode = false
  let lastStand = false
  let warnedHalf = false
  let lowHp = false
  let outcome = null
  let nopipsT = 0
  let beamArcT = 0
  let skirmishT = 0
  let lastChargeKey = -1
  let objective = PROMPT_STANDBY

  const spawnQueue = []
  const killFeed = []
  const stats = { time: 0, kills: 0, shots: 0, hits: 0, damageTaken: 0, damageDealt: 0, wavesCleared: 0 }

  const pendingDir = { angle: 0, severity: 0.6 }
  let hasDir = false
  const pendingNumber = { value: 0, crit: false }
  let hasNumber = false
  const bossOut = { visible: false, hp: 0, maxHp: 1, phase: 1, name: '' }
  const skillCooldowns = { spore: 0, resonance: 0, cutter: 0 }
  const snap = {}
  const worldHit = { t: -1, nx: 0, ny: 1, nz: 0, name: '', index: -1 }
  const enemyHits = []
  for (let i = 0; i < 8; i++) {
    enemyHits.push({ unit: null, t: -1, part: 'body', weak: null, tower: -1, mult: 1, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0 })
  }
  const dirV = new THREE.Vector3()
  const tmpPos = { x: 0, y: 0, z: 0 }

  function audioLive() {
    return Boolean(audio && audio.context && audio.context.state === 'running')
  }

  function toast(title, detail, tone, ttl) {
    hud?.pushToast?.({ title, detail, tone, ttl })
  }

  // ---------------------------------------------------------------- 波次
  function startWave(index) {
    const w = WAVES[index]
    if (!w) return false
    waveIndex = index
    waveT = 0
    spawnQueue.length = 0
    let at = 0
    for (let i = 0; i < w.composition.length; i++) {
      const c = w.composition[i]
      const count = Math.max(1, Math.round(c.count * difficulty.enemyCount))
      for (let k = 0; k < count; k++) {
        spawnQueue.push({ kind: c.type, entry: c.entry, at })
        at += 0.5
      }
    }
    phase = w.boss ? 'boss' : 'active'
    objective = w.objective
    toast('WAVE ' + pad2(w.wave) + ' // ' + String(w.objective.split('//')[0] || '').trim(), w.objective, w.boss ? 'crimson' : 'amber', 3200)
    if (audioLive()) audio.play('wave_start')
    if (w.boss) {
      onBossStage(true)
      worldFx?.spawnBossDust?.()
      tmpPos.x = 0
      tmpPos.y = 2.5
      tmpPos.z = 18.2
      if (audioLive()) {
        audio.playAt('boss_emergence', tmpPos)
        audio.setBgmState('boss')
      }
      screenFx?.triggerEmpGlitch?.(0.7)
    } else if (audioLive()) {
      audio.setBgmState('combat')
    }
    return true
  }

  function spawnSupplies() {
    const base = (waveIndex + stats.wavesCleared) % 4
    worldFx?.spawnCrate?.(base)
    worldFx?.spawnCrate?.(base + 2)
  }

  function onWaveCleared() {
    stats.wavesCleared++
    engineCharge = Math.min(100, engineCharge + ENGINE.waveSurge)
    if (audioLive()) audio.play('wave_clear')
    toast('WAVE CLEARED', 'ENGINE SURGE +' + ENGINE.waveSurge + '%', 'cyan', 2600)
    spawnSupplies()
    if (waveIndex >= WAVES.length - 2) {
      phase = 'holdout'
      skirmishT = HOLD_SKIRMISH.interval
      objective = PROMPT_HOLDOUT
    } else {
      phase = 'intermission'
      phaseT = WAVE_INTERMISSION
      objective = PROMPT_RESUPPLY
    }
  }

  function advanceAfterTimeout() {
    const next = waveIndex + 1
    if (next >= WAVES.length) return
    if (WAVES[next].boss && engineCharge < 100) {
      phase = 'holdout'
      skirmishT = HOLD_SKIRMISH.interval
      objective = PROMPT_HOLDOUT
      return
    }
    startWave(next)
  }

  // ---------------------------------------------------------------- 引擎
  function updateEngine(dt) {
    const integrityPct = (engineIntegrity / ENGINE.integrity) * 100
    if (engineCharge < 100) {
      const rate = ENGINE.chargeRate * (integrityPct < ENGINE.halfChargeBelow ? 0.5 : 1)
      engineCharge = Math.min(100, engineCharge + rate * dt)
    }
    while (milestoneIndex < ENGINE.milestones.length && engineCharge >= ENGINE.milestones[milestoneIndex]) {
      const m = ENGINE.milestones[milestoneIndex]
      milestoneIndex++
      if (m < 100) {
        resonanceCharges++
        toast('ENGINE CHARGE ' + m + '%', 'RESONANCE CHARGE +1', 'cyan', 2600)
        if (audioLive()) audio.play('engine_milestone')
      } else {
        toast('ENGINE CHARGE 100%', 'IGNITION STANDBY // STARBREAKER INBOUND', 'amber', 3400)
        if (audioLive()) audio.play('engine_ignition')
      }
    }
    if (audioLive()) {
      const key = Math.round(engineCharge * 2) / 2
      if (key !== lastChargeKey) {
        lastChargeKey = key
        audio.setEngineCharge(key)
      }
    }
    const wantLastStand = integrityPct < ENGINE.lastStandBelow
    if (wantLastStand !== lastStand) {
      lastStand = wantLastStand
      weapons.setDamageMult(lastStand ? ENGINE.lastStandDamage : 1)
      weapons.setCapSpeed(lastStand ? ENGINE.lastStandCapSpeed : 1)
      if (lastStand) toast('ENGINE CRITICAL', 'LAST STAND // +20% WEAPON DAMAGE', 'crimson', 3200)
    }
    if (!warnedHalf && integrityPct < ENGINE.halfChargeBelow) {
      warnedHalf = true
      toast('ENGINE INTEGRITY 50%', 'CHARGE RATE HALVED', 'amber', 3000)
    }
  }

  function onEngineDamaged(amount) {
    if (phase === 'over' || phase === 'idle') return
    engineIntegrity = Math.max(0, engineIntegrity - amount * difficulty.engineDamage)
    if (engineIntegrity <= 0) finish('defeat', 'ENGINE INTEGRITY ZERO // IGNITION ABORTED')
  }

  // ---------------------------------------------------------------- 玩家
  function applyPlayerDamage(amount, angleRad, severity, withFeedback = true) {
    if (phase === 'over' || phase === 'idle') return
    if (godMode || player.isInvulnerable() || amount <= 0) return
    let rest = amount
    if (armor > 0) {
      const absorbed = Math.min(armor, rest)
      armor -= absorbed
      rest -= absorbed
    }
    if (rest > 0) hp = Math.max(0, hp - rest)
    armorDelay = PLAYER.armorRegenDelay
    stats.damageTaken += amount
    if (withFeedback) {
      pendingDir.angle = angleRad - Math.PI / 2
      pendingDir.severity = severity
      hasDir = true
      // vfx.onPlayerDamaged 内部已联动 screenFx.triggerDirectionalDamage + setHealthRatio
      vfx?.onPlayerDamaged?.({ angleRad, severity, hpRatio: hp / PLAYER.hp })
      if (audioLive()) audio.play('player_damaged')
    }
    const low = hp / PLAYER.hp < 0.35
    if (low !== lowHp) {
      lowHp = low
      if (audioLive()) audio.setLowHp(low)
    }
    if (hp <= 0) finish('defeat', 'OPERATOR DOWN // ENGINE LOST')
  }

  function onPlayerDamaged(payload) {
    const mult = difficulty.enemyDamage * (markT > 0 ? 1 + markBonus : 1)
    applyPlayerDamage(payload.damage * mult, payload.angleRad, payload.severity, true)
  }

  /** 敌方弹道命中玩家（slot = 弹丸；null = 母机切割光束持续伤害） */
  function onPlayerHit(damage, slot) {
    const mult = difficulty.enemyDamage * (markT > 0 ? 1 + markBonus : 1)
    if (slot) {
      const yaw = player.getYaw()
      const dx = slot.x - player.position.x
      const dz = slot.z - player.position.z
      const fwdX = -Math.sin(yaw)
      const fwdZ = -Math.cos(yaw)
      const rightX = Math.cos(yaw)
      const rightZ = -Math.sin(yaw)
      const angle = Math.atan2(dx * rightX + dz * rightZ, dx * fwdX + dz * fwdZ)
      applyPlayerDamage(damage * mult, angle, clamp(damage / 40, 0.25, 1), true)
      return
    }
    // 光束：每 0.45s 追加一次受击反馈，避免每帧刷弧
    const withArc = beamArcT <= 0
    if (withArc) beamArcT = 0.45
    applyPlayerDamage(damage * mult, 0, 0.5, withArc)
  }

  // ---------------------------------------------------------------- 敌人事件
  function onEnemyKilled(unit, info) {
    stats.kills++
    const spec = unit.spec
    const weapon = String(info?.weapon || info?.source || '')
    killFeed.unshift({
      icon: spec.icon,
      target: spec.label,
      verb: KILL_VERBS[(Math.random() * KILL_VERBS.length) | 0],
      weapon,
      tone: weapon === 'cutter' ? 'amber' : 'cyan'
    })
    if (killFeed.length > MAX_FEED) killFeed.length = MAX_FEED
    if (weapon === 'cutter') {
      weapons.addCapacitor(1)
      armor = Math.min(PLAYER.armor, armor + WEAPONS[2].killArmor)
    }
  }

  function onBossPhase(unit, phaseIdx) {
    const p = unit.spec.phases[phaseIdx]
    toast('STARBREAKER // ' + p.name, 'PHASE ' + (phaseIdx + 1) + ' OF ' + unit.spec.phases.length, 'crimson', 3200)
    screenFx?.triggerEmpGlitch?.(0.6)
  }

  function onBossKilled(unit) {
    stats.kills++
    killFeed.unshift({ icon: 'hostile', target: unit.spec.label, verb: 'DESTROYED', weapon: '', tone: 'crimson' })
    if (killFeed.length > MAX_FEED) killFeed.length = MAX_FEED
    onBossStage(false)
    if (engineIntegrity > 0) finish('victory', 'ENGINE IGNITION // BEAM TO THE RINGED GIANT')
  }

  function onBossSummon() {
    toast('REINFORCEMENTS', 'SWARM INBOUND // HOLD THE PAD', 'amber', 2200)
  }

  function onMarkPlayer(bonus, time) {
    markBonus = bonus
    markT = time
  }

  // ---------------------------------------------------------------- 武器事件
  function onHit(payload) {
    stats.hits++
    stats.damageDealt += payload.damage || 0
  }

  function onWeaponEvent(name) {
    if (name === 'fire' || name === 'pierce' || name === 'overload' || name === 'melee') {
      stats.shots++
    } else if (name === 'parry') {
      screenFx?.triggerHitConfirm?.({ crit: true })
      screenFx?.triggerHitstop?.(0.06)
    } else if (name === 'nopips') {
      if (nopipsT <= 0) {
        nopipsT = 2
        toast('CAPACITOR EMPTY', 'LAND 6 HITS TO CHARGE A PIERCE', 'amber', 1500)
      }
    }
  }

  function onPickup() {
    weapons.refill()
    hp = Math.min(PLAYER.hp, hp + SUPPLY.heal)
    armor = Math.min(PLAYER.armor, armor + SUPPLY.armor)
    if (audioLive()) audio.play('ui_confirm')
    toast('RESUPPLIED', 'AMMO + ARMOR + COOLANT', 'cyan', 1800)
  }

  // ---------------------------------------------------------------- 技能
  function trySpore() {
    if (sporeCd > 0 || phase === 'over' || phase === 'idle') return false
    const o = camera.position
    camera.getWorldDirection(dirV)
    const range = SKILLS.spore.range
    const tWorld = world.raycast(o.x, o.y, o.z, dirV.x, dirV.y, dirV.z, range, worldHit)
    const maxD = tWorld >= 0 ? tWorld : range
    const n = enemies.raycast(o.x, o.y, o.z, dirV.x, dirV.y, dirV.z, maxD, enemyHits, false)
    const d = n > 0 ? Math.min(maxD, enemyHits[0].t) : maxD
    const x = o.x + dirV.x * d
    const z = o.z + dirV.z * d
    let y = o.y + dirV.y * d
    if (tWorld < 0 && n === 0) y = 0
    if (y < 0) y = 0
    worldFx.spawnSporeCloud(x, y, z, SKILLS.spore.radius, SKILLS.spore.duration, SKILLS.spore.dps, SKILLS.spore.slow)
    sporeCd = SKILLS.spore.cooldown
    tmpPos.x = x
    tmpPos.y = y
    tmpPos.z = z
    if (audioLive()) audio.playAt('spore_burst', tmpPos)
    screenFx?.triggerChroma?.(0.3)
    return true
  }

  function tryResonance() {
    if (phase === 'over' || phase === 'idle' || resonanceT > 0) return false
    if (resonanceCharges <= 0) {
      if (nopipsT <= 0) {
        nopipsT = 2
        toast('NO RESONANCE CHARGE', 'REACH 25 / 50 / 75% ENGINE CHARGE', 'amber', 1600)
      }
      return false
    }
    resonanceCharges--
    resonanceT = SKILLS.resonance.channel
    return true
  }

  function fireResonance() {
    const cx = ENGINE.center[0]
    const cy = ENGINE.center[1]
    const cz = ENGINE.center[2]
    const r = SKILLS.resonance.radius
    enemies.stunRadius(cx, cy, cz, r, SKILLS.resonance.stun)
    enemies.damageRadius(cx, cy, cz, r, SKILLS.resonance.damage, { source: 'resonance' })
    vfx?.onSkillShockwave?.({
      position: { x: cx, y: cy, z: cz },
      radius: r,
      distanceToPlayer: Math.hypot(cx - player.position.x, cz - player.position.z)
    })
    screenFx?.triggerShockwave?.(0.9)
    if (audioLive()) audio.play('engine_resonance')
  }

  /** QA / 自动化：优先孢子燃爆弹，其次谐振；都不可用时强制释放一次谐振脉冲（仅测试钩子） */
  function triggerTestSkill() {
    try {
      if (trySpore()) return true
      if (resonanceT <= 0) {
        fireResonance()
        return true
      }
      return false
    } catch {
      return false
    }
  }

  // ---------------------------------------------------------------- 胜负
  function rank() {
    const integrityPct = (engineIntegrity / ENGINE.integrity) * 100
    let score = 0
    score += integrityPct >= 80 ? 2 : integrityPct >= 50 ? 1 : 0
    score += stats.damageTaken < 120 ? 2 : stats.damageTaken < 260 ? 1 : 0
    score += stats.time < 420 ? 2 : stats.time < 600 ? 1 : 0
    return score >= 5 ? 'S' : score >= 3 ? 'A' : score >= 2 ? 'B' : 'C'
  }

  function finish(result, detail) {
    if (phase === 'over') return
    phase = 'over'
    outcome = result
    objective = detail
    if (audioLive()) {
      audio.setEngineCharging(false)
      audio.setLowHp(false)
      audio.setBgmState(result === 'victory' ? 'victory' : 'defeat')
      audio.play(result)
    }
    screenFx?.triggerSlowMo?.(0.9, 0.3)
    const accuracy = stats.shots > 0 ? Math.round((stats.hits / stats.shots) * 100) : 0
    onOutcome(result, {
      outcome: result,
      time: fmtTime(stats.time),
      kills: stats.kills,
      accuracy: accuracy + '%',
      rank: result === 'victory' ? rank() : 'D',
      detailText: detail
    })
  }

  // ---------------------------------------------------------------- 生命周期
  function start(opts = {}) {
    difficulty = DIFFICULTY[opts.difficulty] || DIFFICULTY.veteran
    phase = 'countdown'
    phaseT = WAVES[0].startDelay
    waveIndex = -1
    waveT = 0
    engineCharge = 0
    engineIntegrity = ENGINE.integrity
    milestoneIndex = 0
    hp = PLAYER.hp
    armor = PLAYER.armor
    armorDelay = 0
    resonanceCharges = 0
    sporeCd = 0
    resonanceT = 0
    markT = 0
    markBonus = 0
    lastStand = false
    warnedHalf = false
    lowHp = false
    outcome = null
    nopipsT = 0
    beamArcT = 0
    skirmishT = 0
    lastChargeKey = -1
    objective = PROMPT_STANDBY
    spawnQueue.length = 0
    killFeed.length = 0
    stats.time = 0
    stats.kills = 0
    stats.shots = 0
    stats.hits = 0
    stats.damageTaken = 0
    stats.damageDealt = 0
    stats.wavesCleared = 0
    hasDir = false
    hasNumber = false
    weapons.setDamageMult(1)
    weapons.setCapSpeed(1)
    onBossStage(false)
    if (audioLive()) {
      audio.setLowHp(false)
      audio.setEngineCharge(0)
      audio.setEngineCharging(true)
      audio.setBgmState('alert')
    }
  }

  function reset() {
    phase = 'idle'
    spawnQueue.length = 0
    killFeed.length = 0
    hasDir = false
    hasNumber = false
    resonanceT = 0
    sporeCd = 0
    markT = 0
    outcome = null
    objective = PROMPT_STANDBY
    onBossStage(false)
    if (audioLive()) {
      audio.setLowHp(false)
      audio.setEngineCharging(false)
    }
  }

  // ---------------------------------------------------------------- 帧更新
  function update(dt) {
    if (phase === 'idle') return
    if (sporeCd > 0) sporeCd = Math.max(0, sporeCd - dt)
    if (markT > 0) markT = Math.max(0, markT - dt)
    if (nopipsT > 0) nopipsT -= dt
    if (beamArcT > 0) beamArcT -= dt

    if (phase === 'over') return

    stats.time += dt

    if (armorDelay > 0) armorDelay -= dt
    else if (armor < PLAYER.armor) armor = Math.min(PLAYER.armor, armor + PLAYER.armorRegen * dt)

    if (input.wasPressed('KeyQ')) trySpore()
    if (input.wasPressed('KeyE')) tryResonance()
    if (resonanceT > 0) {
      resonanceT -= dt
      if (resonanceT <= 0) {
        resonanceT = 0
        fireResonance()
      }
    }

    if (phase === 'countdown') {
      phaseT -= dt
      if (phaseT <= 0) startWave(0)
    } else if (phase === 'active' || phase === 'boss') {
      waveT += dt
      while (spawnQueue.length && spawnQueue[0].at <= waveT && enemies.aliveCount < CONCURRENT_CAP) {
        const q = spawnQueue.shift()
        enemies.spawn(q.kind, q.entry)
      }
      const w = WAVES[waveIndex]
      if (phase === 'active') {
        if (spawnQueue.length === 0 && enemies.aliveCount === 0) onWaveCleared()
        else if (w.timeout > 0 && waveT >= w.timeout) advanceAfterTimeout()
      }
    } else if (phase === 'intermission') {
      phaseT -= dt
      if (phaseT <= 0) startWave(waveIndex + 1)
    } else if (phase === 'holdout') {
      if (engineCharge >= 100) {
        phase = 'intermission'
        phaseT = 2.5
        objective = 'IGNITION STANDBY // STARBREAKER INBOUND'
      } else {
        skirmishT -= dt
        if (skirmishT <= 0) {
          skirmishT = HOLD_SKIRMISH.interval
          if (enemies.aliveCount < HOLD_SKIRMISH.cap) {
            for (let i = 0; i < HOLD_SKIRMISH.crawlers; i++) enemies.spawn('crawler', i % 2 ? 'E_west' : 'E_south')
            for (let i = 0; i < HOLD_SKIRMISH.drones; i++) enemies.spawn('drone', 'E_air_e')
          }
        }
      }
    }

    updateEngine(dt)
  }

  /** 填充 S05A 冻结 HUD 的外部遥测帧（零分配：全部复用对象） */
  function fillHudFrame(frame) {
    const ws = weapons.getSnapshot(snap)
    enemies.getBossStatus(bossOut)
    skillCooldowns.spore = sporeCd
    skillCooldowns.resonance = resonanceT
    skillCooldowns.cutter = 0
    if (ws.damageNumber > 0) {
      pendingNumber.value = ws.damageNumber
      pendingNumber.crit = Boolean(ws.damageNumberCrit)
      hasNumber = true
    }
    screenFx?.setHealthRatio?.(hp / PLAYER.hp)
    const dashFrac = player.getDashCooldown() / PLAYER.dashCooldown
    const slideFrac = player.getSlideCooldown() / PLAYER.slideCooldown
    frame.hp = hp
    frame.maxHp = PLAYER.hp
    frame.armor = armor
    frame.coolant_pct = 100 * (1 - Math.max(dashFrac, slideFrac))
    frame.weapon_slot = ws.slot
    frame.weapon_name = ws.name
    frame.ammo_in_mag = ws.ammo
    frame.ammo_reserve = ws.reserve
    frame.capacitor_pips = Math.round((ws.capacitor / Math.max(1, ws.capMax)) * 7)
    frame.engine_charge_pct = engineCharge
    frame.engine_integrity_pct = (engineIntegrity / ENGINE.integrity) * 100
    frame.wave_index = Math.max(1, waveIndex + 1)
    frame.wave_name = waveIndex >= 0 ? WAVES[waveIndex].name : ''
    frame.objective_text = objective
    frame.enemies_remaining = enemies.aliveCount + spawnQueue.length
    frame.heading = (((-player.getYaw() * 180) / Math.PI) % 360 + 360) % 360
    frame.boss = bossOut
    frame.skill_cooldowns = skillCooldowns
    frame.resonance_charges = resonanceCharges
    frame.kill_feed = killFeed
    frame.interaction_prompt = resonanceT > 0 ? PROMPT_RESONANCE : markT > 0 ? PROMPT_MARKED : ''
    frame.ads = ws.ads
    frame.reloading = ws.reloading
    frame.reload_pct = ws.reloadPct
    frame.crosshair_spread = ws.spread
    frame.hitmarker = ws.hitmarker
    frame.damage_direction = hasDir ? pendingDir : null
    frame.damage_number = hasNumber ? pendingNumber : null
    return frame
  }

  /** 每帧末尾清空一次性遥测（受击弧 / 伤害飘字只送一帧，避免准星重复追加） */
  function endFrame() {
    hasDir = false
    hasNumber = false
  }

  function getState() {
    return {
      phase,
      outcome,
      wave: waveIndex + 1,
      waveCount: WAVES.length,
      engineCharge: Number(engineCharge.toFixed(2)),
      engineIntegrity: Number(engineIntegrity.toFixed(1)),
      hp: Number(hp.toFixed(1)),
      armor: Number(armor.toFixed(1)),
      resonanceCharges,
      sporeCooldown: Number(sporeCd.toFixed(2)),
      enemiesAlive: enemies.aliveCount,
      queued: spawnQueue.length,
      kills: stats.kills,
      shots: stats.shots,
      hits: stats.hits,
      time: Number(stats.time.toFixed(1)),
      difficulty: difficulty.id,
      godMode
    }
  }

  return {
    start,
    reset,
    update,
    fillHudFrame,
    endFrame,
    getState,
    triggerTestSkill,
    setGodMode(flag) {
      godMode = Boolean(flag)
      return godMode
    },
    jumpToWave(n) {
      const idx = clamp((Number(n) | 0) - 1, 0, WAVES.length - 1)
      return startWave(idx)
    },
    onPlayerDamaged,
    onPlayerHit,
    onEngineDamaged,
    onEngineHit: onEngineDamaged,
    onEnemyKilled,
    onBossPhase,
    onBossKilled,
    onBossSummon,
    onMarkPlayer,
    onHit,
    onWeaponEvent,
    onPickup
  }
}
