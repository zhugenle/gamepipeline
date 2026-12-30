/**
 * Match Director · 流程 / 目标 / 成长 / 掉落 (S06 · 锈焰轰鸣)
 *
 * - 三幕：breach（南闸门突入）→ pumps（摧毁三座劫持输油泵）→ boss（击败帮派领主）→ victory / defeat
 * - 倒计时：standard 840s / recruit 1080s / veteran 720s，每毁一座泵 +90s，归零即失败
 * - 目标指引：常驻 frame.objective + 12s 无进展提示 + 零杂兵时升级目标指引 + 3D 空间指引标数据
 * - 局内成长：泵毁自动附赠改装（AUTO_MOD_SEQUENCE）+ 改装台 4 选 1（冻结 UI 改装台，按 [B] 或点击改装件）
 * - 可破坏物：输油泵（hp 900）、油桶（hp 60 / 半径 4m / 90 伤害）；补给箱按 [E] 拾取
 * - 掉落：击杀按 archetype 掉落补给（地面信标 + 走近自动拾取）
 */

import * as THREE from 'three'
import { FLOW_CONFIG, LEVEL_POINTS, AUTO_MOD_SEQUENCE, MOD_CATALOG, applySpecMod } from './game_config.js'

const TOTAL_WAVES = 6
const IDLE_NUDGE_SEC = 12
const PICKUP_LIFE_SEC = 26

function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a))
}

export function createMatchDirector({
  level = null,
  enemyManager = null,
  boss = null,
  ballistics = null,
  vfx = null,
  audio = null,
  player = null,
  weapons = null,
  mods = null,
  getDifficulty = () => null,
  onStageChange = null,
  onToast = null,
  onModGranted = null,
  onVictory = null,
  onDefeat = null,
  onPrompt = null,
  onIdleNudge = null,
  onObjectiveProgress = null
} = {}) {
  const scene = level?.scene || null

  const state = {
    stage: 'idle',
    timerSec: 0,
    timerMax: 1,
    pumpsDestroyed: 0,
    kills: 0,
    elapsed: 0,
    pendingModChoices: 0,
    waveIndex: 0,
    idleTimer: 0,
    bossPhaseSeen: 0
  }

  const pumps = LEVEL_POINTS.pumps.map(p => ({
    id: p.id,
    label: p.label,
    position: new THREE.Vector3(p.position[0], p.position[1], p.position[2]),
    hp: p.hp,
    maxHp: p.hp,
    destroyed: false,
    guardsSpawned: false,
    object: null,
    box: new THREE.Box3(
      new THREE.Vector3(p.position[0] - 1.7, p.position[1], p.position[2] - 1.7),
      new THREE.Vector3(p.position[0] + 1.7, p.position[1] + 3.2, p.position[2] + 1.7)
    )
  }))

  const drums = LEVEL_POINTS.drums.map(d => ({
    id: d.id,
    position: new THREE.Vector3(d.position[0], d.position[1], d.position[2]),
    hp: d.hp,
    maxHp: d.hp,
    destroyed: false,
    radiusM: d.explosionRadiusM,
    damage: d.explosionDamage,
    instanceIndex: d.instanceIndex
  }))

  const crates = LEVEL_POINTS.supplyCrates.map((c, index) => ({
    id: c.id,
    position: new THREE.Vector3(c.position[0], c.position[1], c.position[2]),
    used: false,
    instanceIndex: index
  }))

  const pickups = []
  let drumMesh = null
  let crateMesh = null
  let drumMatrixBackup = null
  let crateMatrixBackup = null
  let pumpMaterialBackup = new Map()

  const _tmp = new THREE.Vector3()
  const _dir = new THREE.Vector3()

  /* ------------------------------------------------------------------ 初始化 */

  function init() {
    if (!scene) return
    for (const p of pumps) {
      p.object = scene.getObjectByName(p.id) || null
      if (p.object) {
        p.object.traverse(node => {
          node.userData = node.userData || {}
          node.userData.objectiveId = p.id
          node.userData.objectiveTarget = true
          node.userData.destructible = true
          if (node.isMesh) node.userData.surface = 'metal'
        })
      }
    }
    drumMesh = scene.getObjectByName('fuel_drums') || null
    crateMesh = scene.getObjectByName('supply_crates') || null
    if (drumMesh?.instanceMatrix) drumMatrixBackup = drumMesh.instanceMatrix.array.slice()
    if (crateMesh?.instanceMatrix) crateMatrixBackup = crateMesh.instanceMatrix.array.slice()
    if (drumMesh) {
      drumMesh.userData = drumMesh.userData || {}
      drumMesh.userData.surface = 'metal'
    }
  }

  /* ------------------------------------------------------------------ 目标 / 破坏物 */

  function markDestroyedVisual(pump) {
    if (!pump.object) return
    pump.object.traverse(node => {
      node.userData = node.userData || {}
      node.userData.objectiveDestroyed = true
      if (node.isMesh && node.material) {
        const mats = Array.isArray(node.material) ? node.material : [node.material]
        const next = mats.map(m => {
          if (!pumpMaterialBackup.has(m)) pumpMaterialBackup.set(m, { emissiveIntensity: m.emissiveIntensity, color: m.color ? m.color.clone() : null })
          const c = m.clone()
          if (c.emissive) c.emissiveIntensity = 0
          if (c.color) c.color.multiplyScalar(0.35)
          c.userData = { ...(m.userData || {}), surface: 'metal' }
          return c
        })
        node.material = Array.isArray(node.material) ? next : next[0]
      }
    })
  }

  function restorePumpVisual(pump) {
    if (!pump.object) return
    pump.object.traverse(node => {
      node.userData = node.userData || {}
      node.userData.objectiveDestroyed = false
      if (node.isMesh && node.material) {
        const mats = Array.isArray(node.material) ? node.material : [node.material]
        const restored = mats.map(m => {
          for (const [orig, saved] of pumpMaterialBackup.entries()) {
            if (m.name === orig.name && m.type === orig.type) {
              const c = orig.clone()
              if (saved.emissiveIntensity !== undefined) c.emissiveIntensity = saved.emissiveIntensity
              if (saved.color && c.color) c.color.copy(saved.color)
              c.userData = { ...(orig.userData || {}), surface: 'metal' }
              return c
            }
          }
          return m
        })
        node.material = Array.isArray(node.material) ? restored : restored[0]
      }
    })
  }

  function hideInstance(mesh, index) {
    if (!mesh?.instanceMatrix || index == null) return
    const arr = mesh.instanceMatrix.array
    const o = index * 16
    for (let i = 0; i < 16; i++) arr[o + i] = 0
    arr[o] = 0
    arr[o + 5] = 0
    arr[o + 10] = 0
    arr[o + 15] = 1
    mesh.instanceMatrix.needsUpdate = true
  }

  function restoreInstances() {
    if (drumMesh?.instanceMatrix && drumMatrixBackup) {
      drumMesh.instanceMatrix.array.set(drumMatrixBackup)
      drumMesh.instanceMatrix.needsUpdate = true
    }
    if (crateMesh?.instanceMatrix && crateMatrixBackup) {
      crateMesh.instanceMatrix.array.set(crateMatrixBackup)
      crateMesh.instanceMatrix.needsUpdate = true
    }
  }

  function destroyPump(pump, { silent = false } = {}) {
    if (pump.destroyed) return
    pump.destroyed = true
    pump.hp = 0
    state.pumpsDestroyed += 1
    state.idleTimer = 0
    markDestroyedVisual(pump)
    if (!silent) {
      vfx?.onSkillShockwave?.({ position: pump.position, radius: 7, distanceToPlayer: 10, floorY: pump.position.y })
      vfx?.onPartBreak?.({ position: pump.position, normal: _dir.set(0, 1, 0), surface: 'metal', isBoss: false, partName: pump.id })
      audio?.playSpatialSfx?.('pump_destroyed', pump.position, 1.0)
      ballistics?.spawnFirePool?.({ position: pump.position, radiusM: 2.6, durationSec: 8, dps: 0, source: 'neutral', floorY: pump.position.y })
      state.timerSec += FLOW_CONFIG.timer.bonusPerPumpSec
      state.timerMax = Math.max(state.timerMax, state.timerSec)
    }
    const seq = AUTO_MOD_SEQUENCE[state.pumpsDestroyed - 1]
    if (Array.isArray(seq)) {
      for (const specId of seq) {
        applySpecMod(mods, specId)
        onModGranted?.({ specId, auto: true, pumpId: pump.id })
      }
    }
    state.pendingModChoices += 1
    if (!silent) {
      spawnReinforcements()
      onToast?.({ message: pump.label + '已摧毁 · 倒计时 +' + FLOW_CONFIG.timer.bonusPerPumpSec + 's · 改装台就绪 [B]', tone: 'info', durationMs: 3200 })
      audio?.playSpatialSfx?.('upgrade_ready', pump.position, 0.9)
    }
    if (!silent) onObjectiveProgress?.({ pumpId: pump.id, destroyed: state.pumpsDestroyed, total: pumps.length })
    if (state.pumpsDestroyed >= pumps.length) {
      enterBossStage({ silent })
    }
  }

  function explodeDrum(drum) {
    if (drum.destroyed) return
    drum.destroyed = true
    drum.hp = 0
    hideInstance(drumMesh, drum.instanceIndex)
    vfx?.onSkillShockwave?.({ position: drum.position, radius: drum.radiusM, distanceToPlayer: 8, floorY: drum.position.y })
    vfx?.onImpact?.({ position: drum.position, normal: _dir.set(0, 1, 0), surface: 'metal', crit: true, floorY: drum.position.y })
    audio?.playExplosion?.(drum.position, 0.95)
    ballistics?.spawnFirePool?.({ position: drum.position, radiusM: 2.4, durationSec: 4, dps: 20, source: 'neutral', floorY: drum.position.y })
    onRadialDamage?.({
      position: drum.position,
      radius: drum.radiusM,
      damageCenter: drum.damage,
      damageEdge: Math.round(drum.damage * 0.4),
      source: 'world',
      kind: 'drum'
    })
  }

  let onRadialDamage = null
  function setRadialDamageHandler(fn) {
    onRadialDamage = fn
  }

  function damageObjective(objectiveId, damage, { weaponId = '', point = null } = {}) {
    const pump = pumps.find(p => p.id === objectiveId)
    if (pump && !pump.destroyed) {
      const mult = FLOW_CONFIG.pumpDamageMult[weaponId] || 1
      pump.hp = Math.max(0, pump.hp - damage * mult)
      state.idleTimer = 0
      vfx?.onImpact?.({ position: point || pump.position, normal: _dir.set(0, 1, 0), surface: 'metal', crit: false, floorY: pump.position.y })
      audio?.playImpact?.('metal', point || pump.position, 0.6)
      if (pump.hp <= 0) destroyPump(pump)
      return { kind: 'pump', destroyed: pump.destroyed, hp: pump.hp }
    }
    for (const drum of drums) {
      if (drum.destroyed) continue
      if (objectiveId === drum.id || (point && point.distanceTo(drum.position) <= 1.3)) {
        drum.hp = Math.max(0, drum.hp - damage)
        if (drum.hp <= 0) explodeDrum(drum)
        return { kind: 'drum', destroyed: drum.destroyed, hp: drum.hp }
      }
    }
    return null
  }

  function findDrumByPoint(point) {
    if (!point) return null
    let best = null
    let bestD = 1.5
    for (const drum of drums) {
      if (drum.destroyed) continue
      const d = point.distanceTo(drum.position)
      if (d <= bestD) {
        bestD = d
        best = drum
      }
    }
    return best
  }

  /* ------------------------------------------------------------------ 生成 */

  function spawnGroup(list, center, radius = 5) {
    if (!enemyManager) return []
    const out = []
    let idx = 0
    for (const entry of list) {
      for (let i = 0; i < entry.count; i++) {
        const angle = (idx / Math.max(1, entry.count)) * Math.PI * 2 + idx * 0.6
        const r = radius + (idx % 3) * 1.6
        const x = center.x + Math.cos(angle) * r
        const z = center.z + Math.sin(angle) * r
        const cfg = enemyManager.getArchetypeConfig?.(entry.enemy)
        const flying = cfg?.rig === 'rigid'
        const y = flying ? (cfg.hoverMinM + cfg.hoverMaxM) * 0.5 : (center.y || 0)
        const unit = enemyManager.spawnEnemy({ archetype: entry.enemy, position: new THREE.Vector3(x, y, z) })
        if (unit) out.push(unit)
        idx += 1
      }
    }
    return out
  }

  function spawnGuardsFor(pump) {
    if (pump.guardsSpawned) return
    pump.guardsSpawned = true
    const list = FLOW_CONFIG.stages.pumps.guards[pump.id] || []
    spawnGroup(list, pump.position, 4.5)
  }

  function spawnReinforcements() {
    spawnGroup(FLOW_CONFIG.stages.pumps.reinforcementPool, new THREE.Vector3(0, 0, 6), 6)
  }

  /* ------------------------------------------------------------------ 掉落 / 补给 */

  function spawnPickup(position, kind) {
    const beacon = vfx?.spawnBeacon?.({ position: _tmp.set(position.x, position.y + 0.02, position.z), radius: 1.1, colorHex: kind === 'armor' ? 0x6fd6ff : 0xffc46a, duration: PICKUP_LIFE_SEC, floorY: position.y, hdr: 2.0 }) || null
    pickups.push({ position: position.clone(), kind, life: PICKUP_LIFE_SEC, beacon })
  }

  function grantSupply(kind) {
    if (kind === 'armor') {
      player?.addArmor?.(50)
      onToast?.({ message: '护甲补给 +50', tone: 'info', durationMs: 1600 })
    } else {
      weapons?.refillAmmo?.()
      onToast?.({ message: '弹药补给已补充', tone: 'info', durationMs: 1600 })
    }
    audio?.playSpatialSfx?.('pickup', null, 0.8)
  }

  function onEnemyKilled({ unit, position }) {
    state.kills += 1
    state.idleTimer = 0
    const cfg = unit?.config
    const drops = cfg?.drops || []
    const supplyMult = (mods?.supplyMult || 1) * (getDifficulty()?.supplyMult || 1)
    for (const kind of drops) {
      if (Math.random() <= 0.55 * supplyMult) spawnPickup(position, kind)
    }
  }

  function tryInteract() {
    const pos = player?.position
    if (!pos) return false
    for (const crate of crates) {
      if (crate.used) continue
      if (pos.distanceTo(crate.position) <= 2.8) {
        crate.used = true
        hideInstance(crateMesh, crate.instanceIndex)
        weapons?.refillAmmo?.()
        player?.addArmor?.(40)
        player?.heal?.(25)
        audio?.playSpatialSfx?.('pickup', crate.position, 0.9)
        onToast?.({ message: '补给箱：弹药补满 · 护甲 +40 · 生命 +25', tone: 'info', durationMs: 2200 })
        return true
      }
    }
    return false
  }

  function updatePickups(dt) {
    const pos = player?.position
    for (let i = pickups.length - 1; i >= 0; i--) {
      const p = pickups[i]
      p.life -= dt
      if (p.life <= 0) {
        pickups.splice(i, 1)
        continue
      }
      if (pos && pos.distanceTo(p.position) <= 1.7) {
        grantSupply(p.kind)
        pickups.splice(i, 1)
      }
    }
  }

  /* ------------------------------------------------------------------ 阶段 */

  function setStage(next, { silent = false } = {}) {
    if (state.stage === next) return
    state.stage = next
    state.waveIndex = next === 'breach' ? 0 : next === 'pumps' ? 1 + Math.min(2, state.pumpsDestroyed) : next === 'boss' ? 4 : 5
    onStageChange?.({ stage: next, waveIndex: state.waveIndex, silent })
  }

  function enterPumpsStage() {
    setStage('pumps')
    const pos = player?.position
    let nearest = pumps[0]
    let best = Infinity
    for (const p of pumps) {
      if (p.destroyed) continue
      const d = pos ? pos.distanceTo(p.position) : 0
      if (d < best) {
        best = d
        nearest = p
      }
    }
    spawnGuardsFor(nearest)
  }

  function enterBossStage({ silent = false } = {}) {
    setStage('boss', { silent })
    const entry = LEVEL_POINTS.bossEntry
    boss?.engage?.({ position: new THREE.Vector3(entry.position[0], entry.position[1], entry.position[2]), yaw: Math.atan2(-entry.heading[0], -entry.heading[2]) })
    spawnGroup(FLOW_CONFIG.stages.boss.reinforcements, new THREE.Vector3(0, 0, 4), 7)
    audio?.setCombatMusicState?.('boss')
    if (!silent) onToast?.({ message: '帮派领主「轰鸣改造战车巨械」出动！', tone: 'danger', durationMs: 3200 })
  }

  function startMatch() {
    enemyManager?.clear?.()
    boss?.reset?.()
    ballistics?.reset?.()
    vfx?.clearBeacons?.()
    pickups.length = 0
    for (const p of pumps) {
      p.destroyed = false
      p.hp = p.maxHp
      p.guardsSpawned = false
      restorePumpVisual(p)
    }
    for (const d of drums) {
      d.destroyed = false
      d.hp = d.maxHp
    }
    for (const c of crates) c.used = false
    restoreInstances()
    const diff = getDifficulty()
    state.timerSec = diff?.timerSec || 840
    state.timerMax = state.timerSec
    state.pumpsDestroyed = 0
    state.kills = 0
    state.elapsed = 0
    state.pendingModChoices = 0
    state.idleTimer = 0
    state.bossPhaseSeen = 0
    setStage('breach', { silent: true })
    const spawns = LEVEL_POINTS.breachSpawns
    for (let i = 0; i < spawns.length; i++) {
      const s = spawns[i]
      enemyManager?.spawnEnemy?.({ archetype: 'enemy_welder_raider', position: new THREE.Vector3(s[0], s[1], s[2]) })
    }
    audio?.setCombatMusicState?.('alert')
  }

  function jumpToWave(n) {
    const idx = Math.max(0, Math.round(Number(n) || 0))
    if (idx <= 1) {
      startMatch()
      return true
    }
    enemyManager?.clear?.()
    boss?.reset?.()
    ballistics?.reset?.()
    vfx?.clearBeacons?.()
    pickups.length = 0
    const diff = getDifficulty()
    state.timerSec = diff?.timerSec || 840
    state.timerMax = state.timerSec
    state.elapsed = 0
    state.kills = 0
    state.idleTimer = 0
    state.bossPhaseSeen = 0
    state.pendingModChoices = 0
    state.pumpsDestroyed = 0
    for (const p of pumps) {
      p.destroyed = false
      p.hp = p.maxHp
      p.guardsSpawned = false
      restorePumpVisual(p)
    }
    for (const d of drums) {
      d.destroyed = false
      d.hp = d.maxHp
    }
    for (const c of crates) c.used = false
    restoreInstances()
    state.stage = 'pumps'
    state.waveIndex = 1
    const destroyCount = Math.min(3, idx - 1)
    for (let i = 0; i < destroyCount; i++) destroyPump(pumps[i], { silent: true })
    if (state.stage !== 'boss') {
      state.waveIndex = 1 + destroyCount
      onStageChange?.({ stage: 'pumps', waveIndex: state.waveIndex, silent: true })
      for (const p of pumps) if (!p.destroyed) spawnGuardsFor(p)
    }
    return true
  }

  /* ------------------------------------------------------------------ 帧更新 */

  function update(dt) {
    if (state.stage === 'idle' || state.stage === 'victory' || state.stage === 'defeat') return
    state.elapsed += dt
    state.timerSec = Math.max(0, state.timerSec - dt)
    state.idleTimer += dt
    updatePickups(dt)

    if (state.timerSec <= 0) {
      state.stage = 'defeat'
      state.waveIndex = TOTAL_WAVES - 1
      audio?.setCombatMusicState?.('defeat')
      onDefeat?.({ reason: 'timer' })
      return
    }

    const pos = player?.position
    if (state.stage === 'breach') {
      const alive = enemyManager?.getAliveCount?.() || 0
      const reached = pos ? Math.hypot(pos.x, pos.z) < 15 : false
      if (alive === 0 || reached) enterPumpsStage()
    } else if (state.stage === 'pumps') {
      for (const p of pumps) {
        if (p.destroyed || p.guardsSpawned) continue
        if (pos && pos.distanceTo(p.position) <= 24) spawnGuardsFor(p)
      }
      const alive = enemyManager?.getAliveCount?.() || 0
      if (alive === 0) {
        for (const p of pumps) if (!p.destroyed && !p.guardsSpawned) spawnGuardsFor(p)
      }
    } else if (state.stage === 'boss') {
      if (boss && !boss.isAlive() && boss.unit.state === 'dead') {
        state.stage = 'victory'
        state.waveIndex = TOTAL_WAVES - 1
        onVictory?.({ elapsed: state.elapsed, kills: state.kills, pumps: state.pumpsDestroyed })
        return
      }
    }

    if (state.idleTimer >= IDLE_NUDGE_SEC) {
      state.idleTimer = 0
      onIdleNudge?.({ stage: state.stage })
    }

    if (pos) {
      let near = null
      for (const c of crates) {
        if (c.used) continue
        if (pos.distanceTo(c.position) <= 2.8) {
          near = c
          break
        }
      }
      if (near) onPrompt?.({ keyLabels: ['E'], text: '拾取补给箱', durationMs: 250 })
    }
  }

  /* ------------------------------------------------------------------ HUD / 审计 */

  function nearestAlivePump(pos) {
    let best = null
    let bestD = Infinity
    for (const p of pumps) {
      if (p.destroyed) continue
      const d = pos ? pos.distanceTo(p.position) : 0
      if (d < bestD) {
        bestD = d
        best = p
      }
    }
    return best
  }

  function getFrame() {
    const pos = player?.position
    const alive = enemyManager?.getAliveCount?.() || 0
    let waveLabel = ''
    let objective = ''
    let hint = ''
    if (state.stage === 'breach') {
      waveLabel = 'ACT 01 · ' + FLOW_CONFIG.stages.breach.name
      objective = FLOW_CONFIG.stages.breach.objective
      hint = FLOW_CONFIG.stages.breach.hint
    } else if (state.stage === 'pumps') {
      waveLabel = 'ACT 02 · ' + FLOW_CONFIG.stages.pumps.name
      objective = '摧毁劫持输油泵（' + state.pumpsDestroyed + ' / ' + pumps.length + '）'
      const near = nearestAlivePump(pos)
      hint = alive === 0
        ? '附近已无敌人 — 前往' + (near ? near.label : '下一座泵')
        : near
          ? '目标：' + near.label + '（' + Math.round(pos ? pos.distanceTo(near.position) : 0) + ' m）'
          : ''
    } else if (state.stage === 'boss') {
      waveLabel = 'ACT 03 · ' + FLOW_CONFIG.stages.boss.name
      objective = FLOW_CONFIG.stages.boss.objective
      hint = '打爆镀铬涡轮油箱与车顶炮塔；熔毁蓄力时集火炮塔可打断'
    } else if (state.stage === 'victory') {
      waveLabel = 'MISSION COMPLETE'
      objective = '堡垒已夺回'
    } else if (state.stage === 'defeat') {
      waveLabel = 'SIGNAL LOST'
      objective = '油库引爆'
    }
    return {
      waveLabel,
      objective,
      objectiveHint: hint,
      objectiveChips: pumps.map(p => ({ label: p.label, done: p.destroyed })),
      countdown: state.timerSec,
      pressure: Math.max(0, Math.min(1, 1 - state.timerSec / Math.max(1, state.timerMax))),
      pressureText: '油库压力 ' + Math.round(Math.max(0, Math.min(1, 1 - state.timerSec / Math.max(1, state.timerMax))) * 100) + '%',
      boss: state.stage === 'boss' ? boss?.getHudState?.() || null : null
    }
  }

  function getMarkers() {
    const out = []
    const pos = player?.position
    if (state.stage === 'pumps' || state.stage === 'breach') {
      for (const p of pumps) {
        if (p.destroyed) continue
        out.push({ id: p.id, label: p.label, position: p.position.clone(), tone: 'objective', kind: 'target' })
      }
    }
    if (state.stage === 'boss') {
      const weak = boss?.getMarkers?.() || []
      for (const w of weak) out.push({ id: w.id, label: w.label, position: w.position, tone: 'danger', kind: 'danger' })
    }
    if (pos) {
      const vitals = player?.getVitals?.()
      if (vitals && vitals.hp < vitals.maxHp * 0.45) {
        for (const c of crates) {
          if (c.used) continue
          out.push({ id: c.id, label: '补给', position: c.position.clone(), tone: 'hint', kind: 'hint' })
          break
        }
      }
    }
    return out.slice(0, 8)
  }

  function getSnapshot() {
    return {
      stage: state.stage,
      wave: { index: state.waveIndex, totalWaves: TOTAL_WAVES, label: state.stage },
      timerSec: Math.round(state.timerSec),
      pumpsDestroyed: state.pumpsDestroyed,
      pumps: pumps.map(p => ({ id: p.id, hp: Math.round(p.hp), destroyed: p.destroyed })),
      kills: state.kills,
      pendingModChoices: state.pendingModChoices,
      mods: mods ? [...mods.list] : [],
      enemies: {
        alive: enemyManager?.getAliveCount?.() || 0,
        boss: state.stage === 'boss' && boss?.isEngaged?.() ? boss.getHudState() : null
      }
    }
  }

  function applyUiMod(uiId) {
    const entry = MOD_CATALOG[uiId]
    if (!entry) return null
    if (state.pendingModChoices > 0) state.pendingModChoices -= 1
    applySpecMod(mods, entry.specId)
    onModGranted?.({ specId: entry.specId, auto: false, uiId })
    return entry
  }

  void wrapAngle

  return {
    state,
    pumps,
    drums,
    crates,
    init,
    startMatch,
    jumpToWave,
    update,
    damageObjective,
    findDrumByPoint,
    onEnemyKilled,
    tryInteract,
    applyUiMod,
    getFrame,
    getMarkers,
    getSnapshot,
    setRadialDamageHandler,
    getStage: () => state.stage,
    hasPendingMod: () => state.pendingModChoices > 0,
    getDynamicColliders: () => pumps.filter(p => !p.destroyed).map(p => p.box)
  }
}
