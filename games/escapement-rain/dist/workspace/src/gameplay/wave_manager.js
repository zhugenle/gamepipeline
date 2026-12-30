import * as THREE from 'three'
import { markVfxMesh } from '@prism/vfx/core'

/**
 * S08 · Six-Wave Director + Pickups + Tourbillon Rewind + Mainspring Countdown
 *
 * design/game_spec.json#waves / #difficulty_modes / #win_lose is the contract:
 *   W1 scouts -> W2 hornets + scouts -> W3 mortars + scouts -> W4 brood swarm ->
 *   W5 full siege -> W6 Clockwork Queen (3 phases) -> rewind the tourbillon -> PRESSURE SEALED.
 *
 * The director owns every piece of run state the HUD needs (wave plate, mainspring dial, boss bar,
 * kill feed, rewind prompt) and never allocates inside `update()`.
 */

export const WAVES = [
  {
    id: 'W1',
    name: '侦察试探',
    objective: '熟悉折光链与罗盘带',
    units: [['scout', 6]],
    spawns: ['spawn_air_n', 'spawn_air_w', 'spawn_air_e'],
    reward: { ammo: 2, armor: 0 }
  },
  {
    id: 'W2',
    name: '护盾推进',
    objective: '用蓄力过载或绕后破盾',
    units: [['hornet', 4], ['scout', 6]],
    spawns: ['spawn_north_gate', 'spawn_air_w'],
    reward: { ammo: 3, armor: 1 }
  },
  {
    id: 'W3',
    name: '曲射压制',
    objective: '优先击破迫击工蜂弹药囊',
    units: [['mortar', 3], ['scout', 8]],
    spawns: ['spawn_air_n', 'spawn_air_e', 'spawn_ne'],
    reward: { ammo: 2, armor: 2 }
  },
  {
    id: 'W4',
    name: '蜂群涌出',
    objective: '滑铲脱离包围，棘爪清群',
    units: [['brood', 12], ['hornet', 3], ['mortar', 2]],
    spawns: ['spawn_north_gate', 'spawn_nw', 'spawn_ne'],
    reward: { ammo: 4, armor: 1 }
  },
  {
    id: 'W5',
    name: '全面围攻',
    objective: '守住中央环廊，等待 Boss 登场',
    units: [['hornet', 4], ['mortar', 4], ['scout', 10], ['brood', 8]],
    spawns: ['spawn_north_gate', 'spawn_west', 'spawn_east', 'spawn_air_n'],
    reward: { ammo: 5, armor: 3 }
  },
  {
    id: 'W6',
    name: '发条女皇',
    objective: '三阶段击破并重启擒纵',
    units: [['queen', 1]],
    spawns: ['boss'],
    reward: { ammo: 0, armor: 0 }
  }
]

export const DIFFICULTY = {
  standard: { hp: 1.0, dmg: 1.0, ammo: 1.0, timerS: 840, boss: 1.0 },
  veteran: { hp: 1.25, dmg: 1.35, ammo: 0.8, timerS: 720, boss: 1.2 },
  nightmare: { hp: 1.6, dmg: 1.8, ammo: 0.6, timerS: 600, boss: 1.45 }
}

const MAX_ALIVE = 16
const SPAWN_INTERVAL = 0.55
const INTERMISSION_FIRST = 4.5
const INTERMISSION = 9
const WIND_HOLD_SEC = 1.6
const WIND_COOLDOWN_SEC = 12
const WIND_BONUS_MS = 90000
const WIND_RADIUS = 5.4
const PICKUP_CAP = 24
const PICKUP_RADIUS = 1.5
const KILL_FEED_CAP = 8
const KILL_TTL_MS = 9000

const UNIT_LABEL = {
  scout: 'SCOUT WASP',
  hornet: 'AEGIS HORNET',
  mortar: 'MORTAR DRONE',
  brood: 'BROOD',
  queen: 'CLOCKWORK QUEEN'
}
const UNIT_ICON = { prism: 'shotgun', nailer: 'rifle', blade: 'blade' }
const UNIT_TAG = { prism: '[PRISM]', nailer: '[NAILER]', blade: '[BLADE]' }

export function createWaveManager({
  scene,
  enemies,
  layout = {},
  player = null,
  vfx = null,
  audio = null,
  floorY = 0,
  onBanner = null,
  onMusic = null,
  onPickup = null,
  onVictory = null,
  onDefeat = null,
  onWaveChange = null
} = {}) {
  const spawnPoints = {}
  for (const entry of layout.spawns?.enemy_ground || []) spawnPoints[entry.id] = { position: entry.position, air: false }
  for (const entry of layout.spawns?.enemy_air || []) spawnPoints[entry.id] = { position: entry.position, air: true }
  if (layout.spawns?.boss) spawnPoints.boss = { position: layout.spawns.boss.position, air: true }
  const fixedPickups = layout.spawns?.pickups || []

  // H01 createTaskSlip status enum: 'initial' | 'recording' | 'interrupted' | 'complete'
  const wave = { label: 'WAVE 01/06', objective: '', status: 'initial' }
  const mainspring = { remainMs: 840000, totalMs: 840000 }
  const wind = { available: false, inRange: false, progress: 0, cooldownMs: 0, holdMs: WIND_HOLD_SEC * 1000 }
  const bossHud = {
    visible: false,
    name: '发条女皇',
    title: 'CLOCKWORK QUEEN',
    hp: 0,
    maxHp: 1,
    ghostHp: 0,
    phase: 1,
    totalPhases: 3,
    phaseThresholds: [0.66, 0.33],
    exposedMs: 0,
    exposedTotalMs: 0,
    exposedLabel: 'CORE EXPOSED',
    vulnerable: false
  }
  const kills = []
  let killsVersion = 0

  let difficulty = DIFFICULTY.standard
  let state = 'idle'
  let waveIndex = -1
  let stateTimer = 0
  let spawnTimer = 0
  let spawnCursor = 0
  let queue = []
  let queueHead = 0
  let interactHeld = false
  let bossSpawned = false
  let bossDefeated = false
  let defeatReason = ''
  let time = 0

  /* ------------------------------------------------------------------ pickups */

  const pickupGeometry = new THREE.OctahedronGeometry(0.3, 0)
  const pickupMaterials = {
    ammo: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 2.1, 0.55) }),
    armor: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.7, 2.8, 3.4) })
  }
  const pickupRoot = new THREE.Group()
  pickupRoot.name = 'gameplay::pickups'
  if (scene) scene.add(pickupRoot)
  const pickups = []
  for (let i = 0; i < PICKUP_CAP; i++) {
    const mesh = new THREE.Mesh(pickupGeometry, pickupMaterials.ammo)
    mesh.visible = false
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.raycast = () => {}
    markVfxMesh(mesh)
    pickupRoot.add(mesh)
    pickups.push({ active: false, kind: 'ammo', ttl: 0, x: 0, y: 0, z: 0, phase: i * 0.7, mesh })
  }

  function spawnPickup(kind, x, y, z, ttl = 45) {
    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i]
      if (p.active) continue
      p.active = true
      p.kind = kind
      p.ttl = ttl
      p.x = x
      p.y = y
      p.z = z
      p.mesh.material = pickupMaterials[kind]
      p.mesh.position.set(x, y, z)
      p.mesh.visible = true
      return p
    }
    return null
  }

  function clearPickups() {
    for (let i = 0; i < pickups.length; i++) {
      pickups[i].active = false
      pickups[i].mesh.visible = false
    }
  }

  function updatePickups(dt, nowMs) {
    const px = player ? player.position.x : 0
    const py = player ? player.position.y : 0
    const pz = player ? player.position.z : 0
    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i]
      if (!p.active) continue
      p.ttl -= dt
      if (p.ttl <= 0) {
        p.active = false
        p.mesh.visible = false
        continue
      }
      p.phase += dt * 2.4
      p.mesh.position.set(p.x, p.y + 0.55 + Math.sin(p.phase) * 0.12, p.z)
      p.mesh.rotation.y = p.phase
      const dx = p.x - px
      const dy = p.y - py
      const dz = p.z - pz
      if (dx * dx + dz * dz < PICKUP_RADIUS * PICKUP_RADIUS && Math.abs(dy) < 2.2) {
        p.active = false
        p.mesh.visible = false
        if (onPickup) onPickup(p.kind, nowMs)
      }
    }
  }

  /* ------------------------------------------------------------------ events */

  function banner(kicker, headline, subline, tone, durationMs) {
    if (onBanner) onBanner({ kicker, headline, subline, tone, durationMs })
  }

  function music(next) {
    if (onMusic) onMusic(next)
  }

  function pushKill(unit, info, nowMs) {
    const weaponId = info.weaponId || 'prism'
    const entry = {
      killer: UNIT_TAG[weaponId] || '[PRISM]',
      victim: UNIT_LABEL[unit.type] || 'SWARM',
      weaponIcon: UNIT_ICON[weaponId] || 'shotgun',
      headshot: Boolean(info.crit),
      isLocalKiller: true,
      timestampMs: nowMs
    }
    kills.push(entry)
    while (kills.length > KILL_FEED_CAP) kills.shift()
    killsVersion++
  }

  function dropLoot(unit) {
    if (!player) return
    const roll = Math.random()
    const ammoChance = 0.42 * difficulty.ammo
    const armorChance = 0.2
    const y = Math.max(floorY, unit.position.y - 1.2)
    if (unit.isBoss) {
      for (let i = 0; i < 4; i++) spawnPickup('ammo', unit.position.x + (i - 1.5) * 1.2, y, unit.position.z + 1.2, 90)
      for (let i = 0; i < 2; i++) spawnPickup('armor', unit.position.x + (i - 0.5) * 1.6, y, unit.position.z + 2.4, 90)
      return
    }
    if (roll < ammoChance) spawnPickup('ammo', unit.position.x, y, unit.position.z)
    else if (roll < ammoChance + armorChance) spawnPickup('armor', unit.position.x, y, unit.position.z)
  }

  /* ------------------------------------------------------------------ wave flow */

  function setWavePlate() {
    const idx = Math.max(0, Math.min(WAVES.length - 1, waveIndex))
    const def = WAVES[idx]
    wave.label = 'WAVE ' + String(idx + 1).padStart(2, '0') + '/' + String(WAVES.length).padStart(2, '0')
    wave.objective = def.objective
  }

  function buildQueue(def) {
    const list = []
    for (const [type, count] of def.units) {
      for (let i = 0; i < count; i++) list.push(type)
    }
    // Interleave the types so a wave never arrives as two solid blocks.
    for (let i = list.length - 1; i > 0; i--) {
      const j = (i * 7 + 3) % (i + 1)
      const tmp = list[i]
      list[i] = list[j]
      list[j] = tmp
    }
    return list
  }

  function beginWave(index) {
    waveIndex = index
    const def = WAVES[index]
    setWavePlate()
    queue = buildQueue(def)
    queueHead = 0
    spawnCursor = 0
    spawnTimer = 0
    if (def.id === 'W6') {
      state = 'boss'
      wave.status = 'recording'
      bossSpawned = false
      banner('WAVE 06', '发条女皇 · CLOCKWORK QUEEN', '表冠闸门裂口正在渗出猩红辉光', 'danger', 4200)
      music('boss')
      if (audio) audio.playUi('ui_alert', 0.85)
    } else {
      state = 'spawning'
      wave.status = 'recording'
      banner('WAVE ' + String(index + 1).padStart(2, '0'), def.name, def.objective, 'info', 3600)
      music('combat')
      if (audio) audio.playUi('objective', 0.7)
    }
    if (onWaveChange) onWaveChange(index, def)
  }

  function spawnOne(type) {
    const def = WAVES[Math.max(0, waveIndex)]
    const ids = def.spawns
    const id = ids[spawnCursor % ids.length]
    spawnCursor++
    const point = spawnPoints[id] || spawnPoints.spawn_air_n || { position: [0, 6, -20], air: true }
    const jitterX = (Math.random() - 0.5) * 3.2
    const jitterZ = (Math.random() - 0.5) * 3.2
    const baseY = point.air ? point.position[1] : Math.max(floorY + 2.2, point.position[1] + 2.4)
    return enemies.spawn(type, point.position[0] + jitterX, baseY + Math.random() * 1.4, point.position[2] + jitterZ, {})
  }

  function grantReward(def) {
    const ammoPoints = Math.max(0, Math.round(def.reward.ammo * difficulty.ammo))
    const armorPoints = def.reward.armor
    let cursor = 0
    for (let i = 0; i < ammoPoints && cursor < fixedPickups.length; i++, cursor++) {
      const p = fixedPickups[cursor].position
      spawnPickup('ammo', p[0], p[1], p[2], 120)
    }
    for (let i = 0; i < armorPoints && cursor < fixedPickups.length; i++, cursor++) {
      const p = fixedPickups[cursor].position
      spawnPickup('armor', p[0], p[1], p[2], 120)
    }
  }

  function advance(dt) {
    const alive = enemies.aliveCount()
    if (state === 'intermission') {
      stateTimer -= dt
      if (stateTimer <= 0) beginWave(waveIndex + 1)
      return
    }
    if (state === 'spawning') {
      spawnTimer -= dt
      if (spawnTimer <= 0 && queueHead < queue.length && alive < MAX_ALIVE) {
        spawnTimer = SPAWN_INTERVAL
        const unit = spawnOne(queue[queueHead])
        if (unit) queueHead++
        else queueHead = queue.length
      }
      if (queueHead >= queue.length) state = 'active'
      return
    }
    if (state === 'active') {
      if (alive === 0) {
        const def = WAVES[waveIndex]
        state = 'intermission'
        stateTimer = INTERMISSION
        wave.status = 'interrupted'
        grantReward(def)
        banner('WAVE ' + String(waveIndex + 1).padStart(2, '0') + ' CLEARED', def.name + ' · 肃清', '靠近中央陀飞轮按住 E 上弦补给', 'complete', 4200)
        music('alert')
        if (audio) audio.playUi('objective', 0.75)
      }
      return
    }
    if (state === 'boss') {
      if (!bossSpawned) {
        stateTimer -= dt
        if (stateTimer <= 0) {
          const point = spawnPoints.boss || { position: [0, 4, -23] }
          const unit = enemies.spawn('queen', point.position[0], point.position[1], point.position[2], {})
          bossSpawned = Boolean(unit)
          if (unit && audio) audio.playBossRoar(unit.position, 1.0)
        }
      } else if (bossDefeated) {
        state = 'rewind'
        wave.status = 'interrupted'
        wave.objective = '回到中央陀飞轮按住 E 完成上弦'
        banner('QUEEN DOWN', '回到中央陀飞轮上弦', '按住 E 重新校时 · PRESSURE SEALED', 'warning', 6000)
        music('alert')
      }
      return
    }
    if (state === 'rewind') {
      return
    }
  }

  /* ------------------------------------------------------------------ rewind (E) */

  function updateWind(dt) {
    wind.cooldownMs = Math.max(0, wind.cooldownMs - dt * 1000)
    const canWind = (state === 'intermission' || state === 'rewind') && wind.cooldownMs <= 0
    wind.available = canWind
    let inRange = false
    if (player) {
      const dx = player.position.x
      const dz = player.position.z
      inRange = dx * dx + dz * dz < WIND_RADIUS * WIND_RADIUS && player.position.y < floorY + 2.4
    }
    wind.inRange = inRange
    if (canWind && inRange && interactHeld) {
      wind.progress = Math.min(1, wind.progress + dt / WIND_HOLD_SEC)
      if (wind.progress >= 1) {
        wind.progress = 0
        wind.cooldownMs = WIND_COOLDOWN_SEC * 1000
        if (state === 'rewind') {
          state = 'done'
          wave.status = 'complete'
          if (onVictory) onVictory()
        } else {
          mainspring.remainMs = Math.min(mainspring.totalMs, mainspring.remainMs + WIND_BONUS_MS)
          if (onPickup) onPickup('rewind', 0)
          banner('REWIND', '发条已重新上弦', '弹药补满 · 崩塌倒计时延长 90 秒', 'complete', 3600)
          if (audio) audio.playSpatialSfx('objective', null, 0.9)
        }
      }
    } else {
      wind.progress = Math.max(0, wind.progress - dt * 2)
    }
  }

  /* ------------------------------------------------------------------ public */

  function setDifficulty(id) {
    difficulty = DIFFICULTY[id] || DIFFICULTY.standard
    if (enemies) enemies.setDifficulty({ hp: difficulty.hp, dmg: difficulty.dmg, boss: difficulty.boss })
    mainspring.totalMs = difficulty.timerS * 1000
    mainspring.remainMs = mainspring.totalMs
  }

  function start() {
    reset()
    state = 'intermission'
    waveIndex = -1
    stateTimer = INTERMISSION_FIRST
    wave.status = 'initial'
    wave.label = 'WAVE 01/06'
    wave.objective = WAVES[0].objective
    banner('ESCAPEMENT RAIN', '上弦 · 部署', '击溃机械蜂群，在发条张力耗尽前重新校时', 'info', 4200)
    music('alert')
  }

  function spawnWave(index) {
    const i = Math.max(0, Math.min(WAVES.length - 1, index | 0))
    if (enemies) enemies.reset()
    clearPickups()
    bossDefeated = false
    bossSpawned = false
    stateTimer = 0.6
    beginWave(i)
    return i
  }

  function update(dt, nowMs) {
    time += dt
    if (state === 'idle' || state === 'done' || state === 'failed') return

    mainspring.remainMs = Math.max(0, mainspring.remainMs - dt * 1000)
    if (mainspring.remainMs <= 0) {
      state = 'failed'
      defeatReason = 'collapse'
      if (onDefeat) onDefeat('collapse')
      return
    }

    advance(dt)
    updateWind(dt)
    updatePickups(dt, nowMs)

    const boss = enemies.getBoss ? enemies.getBoss() : null
    if (boss) {
      bossHud.visible = true
      bossHud.hp = boss.hp
      bossHud.maxHp = boss.maxHp
      bossHud.phase = boss.phase
      bossHud.exposedMs = Math.max(0, boss.exposed) * 1000
      bossHud.exposedTotalMs = Math.max(1, boss.exposedTotal) * 1000
      bossHud.vulnerable = boss.exposed > 0 || boss.coreExposed === true
      bossHud.ghostHp = Math.max(bossHud.hp, bossHud.ghostHp - dt * boss.maxHp * 0.18)
    } else {
      bossHud.visible = false
      bossHud.ghostHp = bossHud.hp
    }
  }

  function onEnemyKilled(unit, info, nowMs) {
    pushKill(unit, info || {}, nowMs)
    dropLoot(unit)
    if (unit.isBoss) {
      bossDefeated = true
      bossHud.visible = false
    }
  }

  function fail(reason) {
    if (state === 'failed' || state === 'done') return
    state = 'failed'
    defeatReason = reason || 'hp'
  }

  function reset() {
    if (enemies) enemies.reset()
    clearPickups()
    queue = []
    queueHead = 0
    spawnCursor = 0
    spawnTimer = 0
    state = 'idle'
    waveIndex = -1
    stateTimer = 0
    interactHeld = false
    bossSpawned = false
    bossDefeated = false
    defeatReason = ''
    time = 0
    wind.progress = 0
    wind.cooldownMs = 0
    wind.available = false
    wind.inRange = false
    kills.length = 0
    killsVersion++
    bossHud.visible = false
    bossHud.hp = 0
    bossHud.ghostHp = 0
    bossHud.phase = 1
    mainspring.remainMs = mainspring.totalMs
  }

  function dispose() {
    clearPickups()
    pickupRoot.removeFromParent()
    pickupGeometry.dispose()
    pickupMaterials.ammo.dispose()
    pickupMaterials.armor.dispose()
  }

  return {
    wave,
    mainspring,
    wind,
    bossHud,
    kills,
    /** S08 boot prewarm: lets main.js put one pooled pickup in front of the camera for one real draw. */
    pickups,
    get killsVersion() {
      return killsVersion
    },
    get state() {
      return state
    },
    get waveIndex() {
      return waveIndex
    },
    get defeatReason() {
      return defeatReason
    },
    get difficulty() {
      return difficulty
    },
    killTtlMs: KILL_TTL_MS,
    setDifficulty,
    setInteractHeld(flag) {
      interactHeld = Boolean(flag)
    },
    start,
    spawnWave,
    update,
    onEnemyKilled,
    fail,
    reset,
    dispose
  }
}
