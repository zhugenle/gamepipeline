/**
 * Dual-Track Enemy AI, Sub-Part Counterplay, Projectiles & Multi-Phase Boss (S06)
 *
 * Every hostile in this project is an organic SkinnedMesh asset, so all units are dispatched to
 * skinned_rig.js (SkeletonUtils.clone + AnimationMixer + bone-attached invisible hitboxes + post-mixer
 * aim/flinch/spring overlays). Socket-driven weakpoints & breakable sacs are attached on top of the
 * generic bone hitboxes so socket_head / socket_throat_sac / socket_weakpoint_* stay the single
 * source of truth from S01/S03. Orientation iron law: -Z forward via atan2(-dx, -dz) (never lookAt).
 */

import * as THREE from 'three'
import { buildSkinnedRig, createSkinnedRigState, injectSkinnedHitImpulse, resetSkinnedRigVisual, sampleSkinnedPose, updateSkinnedRig } from './skinned_rig.js'
import { createDebrisPool } from './enemy_rig.js'

export const ARCHETYPES = {
  larva: {
    key: 'larva',
    id: 'enemy_parasite_larva',
    name: '寄生幼体',
    voice: 'larva',
    hp: 46,
    speed: 7.2,
    radius: 0.46,
    height: 1.25,
    scale: 1.18,
    attackRange: 2.1,
    attackDamage: 12,
    windup: 0.45,
    recover: 0.7,
    bioCharge: 6,
    weakpoints: [{ socket: 'socket_head', part: 'part_head', radius: 0.24, mult: 2.2, label: '头部神经节' }],
    breakables: [{ socket: 'socket_tail_sac', part: 'part_tail_sac', radius: 0.26, hp: 30, effect: 'burst', label: '尾部酸囊' }],
    contract: { part_head: { role: 'head', label: 'HEAD', weakpoint: true, destructible: false, mult: 2.2 } }
  },
  stalker: {
    key: 'stalker',
    id: 'enemy_acid_stalker',
    name: '攀壁酸液猎手',
    voice: 'stalker',
    hp: 140,
    speed: 5.4,
    radius: 0.78,
    height: 2.0,
    scale: 1,
    attackRange: 17,
    keepDistance: 9.5,
    attackDamage: 22,
    windup: 0.7,
    recover: 1.25,
    ranged: true,
    bioCharge: 14,
    weakpoints: [{ socket: 'socket_throat_sac', part: 'part_throat_sac', radius: 0.34, mult: 2.0, label: '喉囊', breakable: true, hp: 70, breakEffect: 'acid_burst' }],
    breakables: [{ socket: 'socket_tail_tip', part: 'part_tail_tip', radius: 0.28, hp: 40, effect: 'cripple', label: '尾刺' }],
    contract: {}
  },
  breaker: {
    key: 'breaker',
    id: 'enemy_shell_breaker',
    name: '重壳破舱兽',
    voice: 'breaker',
    hp: 420,
    speed: 3.6,
    radius: 1.35,
    height: 2.3,
    scale: 1,
    attackRange: 3.4,
    attackDamage: 34,
    windup: 1.0,
    recover: 1.3,
    bioCharge: 30,
    armor: { part: 'part_shell_front', reduce: 0.8 },
    weakpoints: [{ socket: 'socket_dorsal_spiracles', part: 'part_dorsal_spiracles', radius: 0.4, mult: 2.2, label: '背呼吸孔' }],
    breakables: [
      { socket: 'socket_shell_front', part: 'part_shell_front', radius: 0.75, hp: 260, effect: 'shatter', label: '前壳', box: [1.5, 1.1, 0.6] },
      { socket: 'socket_tail_hammer', part: 'part_tail_hammer', radius: 0.42, hp: 120, effect: 'disable_sweep', label: '尾锤' }
    ],
    contract: {}
  },
  matriarch: {
    key: 'matriarch',
    id: 'boss_matriarch',
    name: '异形母皇',
    voice: 'matriarch',
    isBoss: true,
    hp: 3200,
    speed: 3.2,
    turnRate: (95 * Math.PI) / 180,
    radius: 2.6,
    height: 3.4,
    scale: 1,
    attackRange: 14,
    attackDamage: 30,
    windup: 1.0,
    recover: 1.4,
    bodyDamageMult: 0.4,
    bioCharge: 0,
    deathDuration: 2.0,
    phases: [1, 0.65, 0.3],
    phaseTransitionSec: [1.2, 1.1],
    nodes: [
      [0, 0, 8.6],
      [0, 0, -8.6],
      [8.55, 3.6, 12.2],
      [-8.55, 3.6, -12.2],
      [0, 0, 0]
    ],
    attacks: {
      acid_fan: { windup: 1.0, damage: 30, range: 12, arcDeg: 62, kind: 'fan', recover: 1.2 },
      sickle_sweep: { windup: 0.9, damage: 32, range: 5.2, arcDeg: 130, kind: 'sweep', recover: 1.1 },
      acid_lob: { windup: 1.15, damage: 26, radius: 3.0, kind: 'circle', recover: 1.3 },
      charge: { windup: 1.2, damage: 36, length: 11, width: 3.2, kind: 'line', recover: 1.5 }
    },
    weakpoints: [
      { socket: 'socket_weakpoint_l', part: 'part_weakpoint_l', radius: 0.52, mult: 2.1, label: '左酸囊', hp: 380, breakable: true, breakEffect: 'sac_burst', glow: 0x7cff5a },
      { socket: 'socket_weakpoint_r', part: 'part_weakpoint_r', radius: 0.52, mult: 2.1, label: '右酸囊', hp: 380, breakable: true, breakEffect: 'sac_burst', glow: 0x7cff5a },
      { socket: 'socket_weakpoint_core', part: 'part_weakpoint_core', radius: 0.6, mult: 2.4, label: '胸口核心', hp: 520, breakable: true, breakEffect: 'core_meltdown', glow: 0xff2e3d, requires: ['part_weakpoint_l', 'part_weakpoint_r'] }
    ],
    breakables: [],
    contract: {}
  }
}

const SHARED_HITBOX_GEO = new THREE.SphereGeometry(0.5, 10, 8)
const SHARED_HITBOX_BOX = new THREE.BoxGeometry(1, 1, 1)
const HITBOX_MAT = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, colorWrite: false })
const GLOW_MAT_CACHE = new Map()
const CHUNK_GEO = new THREE.IcosahedronGeometry(0.22, 1)
const CHUNK_MAT_BIO = new THREE.MeshStandardMaterial({ color: 0x2b4a1c, emissive: 0x7cff5a, emissiveIntensity: 0.7, roughness: 0.55, metalness: 0.1 })
const CHUNK_MAT_SHELL = new THREE.MeshStandardMaterial({ color: 0x3a3f46, emissive: 0x1a2a22, emissiveIntensity: 0.3, roughness: 0.4, metalness: 0.7 })
const CHUNK_MAT_CORE = new THREE.MeshStandardMaterial({ color: 0x5a1418, emissive: 0xff2e3d, emissiveIntensity: 1.2, roughness: 0.4, metalness: 0.2 })
const chunkNode = new THREE.Mesh(CHUNK_GEO, CHUNK_MAT_BIO)
chunkNode.name = 'enemy_break_chunk'
chunkNode.castShadow = false
chunkNode.receiveShadow = false

const _toPlayer = new THREE.Vector3()
const _strafe = new THREE.Vector3()
const _pos = new THREE.Vector3()
const _tmp = new THREE.Vector3()
const _tmp2 = new THREE.Vector3()

function glowMaterial(hex) {
  let mat = GLOW_MAT_CACHE.get(hex)
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false })
    GLOW_MAT_CACHE.set(hex, mat)
  }
  return mat
}

function tagDynamic(node) {
  node.castShadow = false
  node.receiveShadow = false
  node.frustumCulled = false
  node.userData = {
    ...(node.userData || {}),
    prismShadow: false,
    prismContact: false,
    shadowOptOut: true,
    contactShadowOptOut: true,
    noLOD: true
  }
}

export function createEnemyManager({
  scene = null,
  world = null,
  vfx = null,
  audio = null,
  templates = {},
  getFloorY = null,
  onPlayerDamaged = null,
  onEnemyKilled = null,
  onPartBroken = null,
  onBossEvent = null,
  onBossSummon = null,
  onAnimEvent = null
} = {}) {
  const enemies = []
  const projectiles = []
  const puddles = []
  const debris = createDebrisPool({ scene, getFloorY: getFloorY || ((x, z) => (world ? world.groundHeight(x, z) : 0)), vfx, audio })
  let nextId = 1
  let bossUnit = null

  const floorAt = (x, z) => (getFloorY ? getFloorY(x, z) : world ? world.groundHeight(x, z) : 0)

  function attachSocketPart(rig, socketName, partName, spec, radius, boxSize = null) {
    const socket = rig.model.getObjectByName(socketName)
    if (!socket) return null
    const geo = boxSize ? SHARED_HITBOX_BOX : SHARED_HITBOX_GEO
    const hb = new THREE.Mesh(geo, HITBOX_MAT)
    hb.name = 'hitbox_' + partName
    if (boxSize) hb.scale.set(boxSize[0], boxSize[1], boxSize[2])
    else hb.scale.setScalar(radius * 2)
    hb.userData = {
      isHitbox: true,
      partName,
      partRole: spec.role || 'weakpoint',
      weakpoint: spec.weakpoint !== false,
      destructible: Boolean(spec.destructible),
      surface: 'bio'
    }
    tagDynamic(hb)
    socket.add(hb)
    rig.hitboxes.push(hb)
    rig.raycastTargets.push(hb)
    rig.nodes[partName] = hb
    if (!rig.contract[partName]) {
      rig.contract[partName] = {
        role: spec.role || 'weakpoint',
        label: spec.label || partName,
        weakpoint: spec.weakpoint !== false,
        destructible: Boolean(spec.destructible),
        mult: spec.mult || 1,
        onBreak: spec.onBreak || 'detach_only'
      }
    }
    return hb
  }

  function spawnEnemy({ archetype = 'larva', position = null } = {}) {
    const arch = ARCHETYPES[archetype] || ARCHETYPES.larva
    const tpl = templates[arch.key]
    if (!tpl) return null
    const rig = buildSkinnedRig(tpl.scene, {
      archetypeId: arch.id,
      isBoss: Boolean(arch.isBoss),
      animations: tpl.animations || [],
      contractOverride: { ...(arch.contract || {}) }
    })
    const glows = []
    for (const wp of arch.weakpoints || []) {
      const spec = {
        role: 'weakpoint',
        label: wp.label,
        weakpoint: true,
        destructible: Boolean(wp.breakable),
        mult: wp.mult,
        onBreak: wp.breakEffect || 'detach_only'
      }
      const hb = attachSocketPart(rig, wp.socket, wp.part, spec, wp.radius)
      if (hb && wp.glow) {
        const glow = new THREE.Mesh(SHARED_HITBOX_GEO, glowMaterial(wp.glow))
        glow.name = 'glow_' + wp.part
        glow.scale.setScalar(wp.radius * 1.7)
        tagDynamic(glow)
        glow.userData.floorClippedShader = true
        hb.parent.add(glow)
        glows.push({ mesh: glow, part: wp.part, base: wp.radius * 1.7 })
      }
    }
    for (const br of arch.breakables || []) {
      attachSocketPart(
        rig,
        br.socket,
        br.part,
        { role: 'armor', label: br.label, weakpoint: false, destructible: true, mult: 1, onBreak: br.effect },
        br.radius,
        br.box || null
      )
    }
    const rigState = createSkinnedRigState(rig, arch.hp)
    for (const wp of arch.weakpoints || []) {
      if (!wp.breakable) continue
      const ps = rigState.parts[wp.part]
      if (ps) {
        ps.maxHp = wp.hp
        ps.hp = wp.hp
      }
    }
    for (const br of arch.breakables || []) {
      const ps = rigState.parts[br.part]
      if (ps) {
        ps.maxHp = br.hp
        ps.hp = br.hp
      }
    }
    if (scene && !rig.root.parent) scene.add(rig.root)

    const sx = position ? position.x : 0
    const sy = position ? position.y : 0
    const sz = position ? position.z : 0
    const floor = floorAt(sx, sz)
    const dropping = sy > floor + 0.35
    const unit = {
      id: nextId++,
      archetype: arch.id,
      archKey: arch.key,
      arch,
      isBoss: Boolean(arch.isBoss),
      name: arch.name,
      hp: arch.hp,
      maxHp: arch.hp,
      phase: 1,
      state: dropping ? 'drop' : 'chase',
      stateTimer: 0,
      deadTimer: 0,
      deathDuration: arch.deathDuration || 1.2,
      position: new THREE.Vector3(sx, dropping ? sy : floor, sz),
      spawnPos: new THREE.Vector3(sx, floor, sz),
      vx: 0,
      vz: 0,
      yaw: 0,
      radius: arch.radius,
      speed: arch.speed,
      speedMult: 1,
      damageTakenMult: 1,
      strafeSign: Math.random() < 0.5 ? -1 : 1,
      attackCooldown: 0.6 + Math.random() * 0.8,
      losTimer: Math.random() * 0.2,
      hasLos: true,
      bossAttack: null,
      nodeIndex: 0,
      summonTimer: arch.isBoss ? 8 : 0,
      invulnerable: 0,
      burnTimer: 0,
      burnDps: 0,
      staggerTimer: 0,
      chargeTimer: 0,
      chargeYaw: 0,
      sweepDisabled: false,
      lobTarget: null,
      coreExposed: !(arch.weakpoints || []).some(w => w.requires),
      mesh: rig.root,
      rig,
      rigState,
      glows
    }
    rig.root.position.copy(unit.position)
    rig.root.scale.setScalar(Number.isFinite(arch.scale) && arch.scale > 0 ? arch.scale : 1)
    rig.root.traverse(node => {
      node.userData = node.userData || {}
      node.userData.enemyId = unit.id
      node.userData.enemyUnit = unit
      node.userData.dead = false
    })
    for (const wp of arch.weakpoints || []) {
      if (wp.requires && rig.nodes[wp.part]) {
        rig.nodes[wp.part].visible = false
        unit.coreExposed = false
        for (const g of glows) {
          if (g.part === wp.part) g.mesh.visible = false
        }
      }
    }
    enemies.push(unit)
    if (unit.isBoss) bossUnit = unit
    audio?.playEnemyVoice?.(arch.voice, 'idle', unit.position, { gain: 0.7 })
    return unit
  }

  function breakPart(unit, partName, hitPoint, hitDir) {
    const ps = unit.rigState.parts[partName]
    if (!ps || ps.broken) return null
    ps.broken = true
    ps.hp = 0
    unit.rigState.brokenCount += 1
    if (!unit.rigState.brokenList.includes(partName)) unit.rigState.brokenList.push(partName)
    const node = unit.rig.nodes[partName]
    const worldPos = new THREE.Vector3()
    if (node) {
      node.updateMatrixWorld(true)
      node.getWorldPosition(worldPos)
    } else if (hitPoint) {
      worldPos.copy(hitPoint)
    } else {
      worldPos.copy(unit.position)
    }
    const effect = ps.spec?.onBreak || 'detach_only'
    if (node) node.visible = false
    for (const g of unit.glows) {
      if (g.part === partName) g.mesh.visible = false
    }
    if (unit.arch.isBoss) {
      const sacs = (unit.arch.weakpoints || []).filter(w => w.breakable && w.part !== 'part_weakpoint_core')
      const allSacsDown = sacs.every(w => unit.rigState.parts[w.part]?.broken)
      if (allSacsDown && !unit.coreExposed) {
        unit.coreExposed = true
        const coreNode = unit.rig.nodes.part_weakpoint_core
        if (coreNode) coreNode.visible = true
        for (const g of unit.glows) {
          if (g.part === 'part_weakpoint_core') g.mesh.visible = true
        }
        onBossEvent?.('weakpoint_destroyed', unit, worldPos)
      }
      if (partName === 'part_weakpoint_core') onBossEvent?.('core_destroyed', unit, worldPos)
    }
    if (effect === 'burst' || effect === 'acid_burst' || effect === 'sac_burst') {
      vfx?.onBioBurst?.({ position: worldPos, radius: effect === 'sac_burst' ? 3.2 : 1.8, floorY: floorAt(worldPos.x, worldPos.z), colorHex: 0x7cff5a })
      audio?.playAcid?.('burst', worldPos)
      if (effect === 'sac_burst') unit.hp = Math.max(1, unit.hp - Math.round(unit.maxHp * 0.12))
    } else if (effect === 'core_meltdown') {
      vfx?.onExplosion?.({ position: worldPos, radius: 4.5, kind: 'core_meltdown', floorY: floorAt(worldPos.x, worldPos.z), distanceToPlayer: 6 })
      audio?.playBossEvent?.('overload', worldPos)
    } else if (effect === 'shatter') {
      audio?.playImpact?.({ surface: 'crystal', position: worldPos })
      unit.speedMult = Math.max(0.5, unit.speedMult * 0.85)
    } else if (effect === 'cripple') {
      unit.speedMult = Math.max(0.45, unit.speedMult * 0.6)
    } else if (effect === 'disable_sweep') {
      unit.sweepDisabled = true
    }
    const chunk = chunkNode
    chunk.position.copy(worldPos)
    chunk.material = effect === 'shatter' ? CHUNK_MAT_SHELL : effect === 'core_meltdown' ? CHUNK_MAT_CORE : CHUNK_MAT_BIO
    chunk.scale.setScalar(effect === 'shatter' ? 1.5 : effect === 'core_meltdown' ? 1.8 : 1.0)
    chunk.updateMatrixWorld(true)
    debris.spawnFromNode?.(chunk, { impulseDir: hitDir || null, speed: 5.5, upward: 4.0, spin: 8 })
    onPartBroken?.({ unit, partName, label: ps.spec?.label || partName, effect, position: worldPos })
    return partName
  }

  function applyDamage(enemyId, damage, opts = {}) {
    const unit = enemies.find(e => e.id === enemyId)
    if (!unit || unit.state === 'dead' || unit.state === 'dying') return null
    if (unit.invulnerable > 0) return { unit, crit: false, partHit: null, partBroken: null, blocked: true, killed: false }
    const partName = opts.partName || (opts.object && opts.object.userData ? opts.object.userData.partName : null) || null
    const partSpec = partName ? unit.rig.contract[partName] : null
    const crit = Boolean(opts.crit || (partSpec && partSpec.weakpoint))
    let dmg = damage * unit.damageTakenMult
    if (unit.arch.armor && partName === unit.arch.armor.part && !(unit.rigState.parts[partName] && unit.rigState.parts[partName].broken)) {
      dmg *= 1 - unit.arch.armor.reduce
    }
    if (unit.isBoss && !crit) dmg *= unit.arch.bodyDamageMult

    injectSkinnedHitImpulse(unit, opts.point || null, partName, crit ? 1.25 : 0.85)

    let broken = null
    if (partName && unit.rigState.parts[partName] && !unit.rigState.parts[partName].broken) {
      const ps = unit.rigState.parts[partName]
      ps.hp = Math.max(0, ps.hp - damage)
      if (ps.hp <= 0) broken = breakPart(unit, partName, opts.point || null, opts.direction || null)
    }
    if (opts.burnDps > 0 && opts.burnSec > 0) {
      unit.burnDps = Math.max(unit.burnDps, opts.burnDps)
      unit.burnTimer = Math.max(unit.burnTimer, opts.burnSec)
    }
    if (opts.stagger && opts.stagger > 0) {
      unit.staggerTimer = Math.max(unit.staggerTimer, opts.stagger)
      if (!unit.isBoss) {
        unit.state = 'stagger'
        unit.stateTimer = Math.max(unit.stateTimer, opts.stagger)
      }
    }
    unit.hp = Math.max(0, unit.hp - Math.round(dmg))
    const killed = unit.hp <= 0
    if (killed) {
      unit.mesh.userData.dead = true
      unit.state = 'dying'
      unit.deadTimer = unit.deathDuration
      if (unit.isBoss) {
        onBossEvent?.('death', unit, unit.position)
        audio?.playBossEvent?.('death', unit.position)
      } else {
        audio?.playEnemyDeath?.(unit.arch.voice, unit.position)
        vfx?.onBioBurst?.({ position: unit.position, radius: 1.4, floorY: floorAt(unit.position.x, unit.position.z), colorHex: 0x7cff5a })
      }
      onEnemyKilled?.({ unit, crit, partName, weaponId: opts.weaponId || null })
    } else if (unit.isBoss) {
      const thresholds = unit.arch.phases
      const ratio = unit.hp / unit.maxHp
      const wantPhase = ratio <= thresholds[2] ? 3 : ratio <= thresholds[1] ? 2 : 1
      if (wantPhase > unit.phase) {
        unit.phase = wantPhase
        unit.invulnerable = unit.arch.phaseTransitionSec[wantPhase - 2] || 1.1
        unit.state = 'stagger'
        unit.stateTimer = unit.invulnerable
        unit.speed = unit.arch.speed * (wantPhase === 2 ? 1.12 : 1.24)
        onBossEvent?.('phase', unit, unit.position)
        audio?.playBossEvent?.('phase', unit.position)
        vfx?.onExplosion?.({ position: unit.position, radius: 5, kind: 'acid_sac', floorY: floorAt(unit.position.x, unit.position.z), distanceToPlayer: 6 })
      }
    } else if (crit && unit.state !== 'stagger' && unit.state !== 'drop') {
      unit.state = 'stagger'
      unit.stateTimer = Math.max(unit.stateTimer, 0.35)
    }
    return { unit, crit, partHit: partName, partBroken: broken, killed }
  }

  function damagePart(enemyId, partName, damage = 999) {
    const unit = enemies.find(e => e.id === enemyId)
    if (!unit) return null
    return applyDamage(enemyId, damage, { partName, crit: true })
  }

  // Showcase / QA finisher: bypass phase-transition invulnerability so the Boss is genuinely
  // defeated in one climactic blow (all remaining weakpoints burst, then the staged death run).
  function forceKill(enemyId) {
    const unit = enemies.find(e => e.id === enemyId)
    if (!unit || unit.state === 'dead' || unit.state === 'dying') return false
    unit.invulnerable = 0
    unit.staggerTimer = 0
    unit.burnTimer = 0
    for (const wp of unit.arch.weakpoints || []) {
      const ps = unit.rigState.parts[wp.part]
      if (ps && !ps.broken) breakPart(unit, wp.part, null, null)
    }
    unit.hp = 0
    unit.mesh.userData.dead = true
    unit.state = 'dying'
    unit.deadTimer = unit.deathDuration
    if (unit.isBoss) {
      onBossEvent?.('death', unit, unit.position)
      audio?.playBossEvent?.('death', unit.position)
    } else {
      audio?.playEnemyDeath?.(unit.arch.voice, unit.position)
      vfx?.onBioBurst?.({ position: unit.position, radius: 1.4, floorY: floorAt(unit.position.x, unit.position.z), colorHex: 0x7cff5a })
    }
    onEnemyKilled?.({ unit, crit: true, partName: null, weaponId: 'qa' })
    return true
  }

  function spawnProjectile({ from, target, flight = 0.9, damage = 20, radius = 1.8, puddleSec = 3 }) {
    let p = projectiles.find(item => !item.active)
    if (!p) {
      if (projectiles.length >= 24) return
      p = { active: false }
      projectiles.push(p)
    }
    p.active = true
    p.fx = from.x
    p.fy = from.y
    p.fz = from.z
    p.tx = target.x
    p.ty = target.y
    p.tz = target.z
    p.t = 0
    p.flight = Math.max(0.25, flight)
    p.damage = damage
    p.radius = radius
    p.puddleSec = puddleSec
    p.arc = 1.6 + Math.hypot(target.x - from.x, target.z - from.z) * 0.1
    vfx?.onAcidLob?.({ origin: from, target, flightTime: p.flight, floorY: floorAt(target.x, target.z) })
    audio?.playAcid?.('splash', from)
  }

  function spawnPuddle(x, z, radius, duration, dps) {
    let p = puddles.find(item => !item.active)
    if (!p) {
      if (puddles.length >= 10) return
      p = { active: false }
      puddles.push(p)
    }
    p.active = true
    p.x = x
    p.z = z
    p.y = floorAt(x, z)
    p.radius = radius
    p.life = duration
    p.dps = dps
    p.tick = 0
    vfx?.onAcidPuddle?.({ position: _tmp.set(x, p.y, z), radius, duration, floorY: p.y })
    audio?.playAcid?.('pool', _tmp)
  }

  function updateProjectiles(dt, playerPos) {
    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i]
      if (!p.active) continue
      p.t += dt / p.flight
      if (p.t >= 1) {
        p.active = false
        _tmp.set(p.tx, p.ty, p.tz)
        const dist = Math.hypot(playerPos.x - p.tx, playerPos.z - p.tz)
        vfx?.onAcidSpray?.({ origin: _tmp, direction: _tmp2.set(0, 1, 0), spreadRad: 1.2, range: p.radius, count: 10 })
        audio?.playAcid?.('splash', _tmp)
        if (dist <= p.radius && Math.abs(playerPos.y - p.ty) < 2.2) {
          const bearing = Math.atan2(p.tx - playerPos.x, -(p.tz - playerPos.z))
          onPlayerDamaged?.({ damage: p.damage, angleRad: bearing, kind: 'acid', position: _tmp })
        }
        if (p.puddleSec > 0) spawnPuddle(p.tx, p.tz, p.radius * 0.9, p.puddleSec, 8)
        continue
      }
      p.x = p.fx + (p.tx - p.fx) * p.t
      p.z = p.fz + (p.tz - p.fz) * p.t
      p.y = p.fy + (p.ty - p.fy) * p.t + Math.sin(p.t * Math.PI) * p.arc
    }
    for (let i = 0; i < puddles.length; i++) {
      const p = puddles[i]
      if (!p.active) continue
      p.life -= dt
      p.tick -= dt
      if (p.life <= 0) {
        p.active = false
        continue
      }
      if (p.tick <= 0) {
        p.tick = 0.5
        const dist = Math.hypot(playerPos.x - p.x, playerPos.z - p.z)
        if (dist <= p.radius && Math.abs(playerPos.y - p.y) < 1.2) {
          const bearing = Math.atan2(p.x - playerPos.x, -(p.z - playerPos.z))
          onPlayerDamaged?.({ damage: Math.round(p.dps * 0.5), angleRad: bearing, kind: 'acid_pool', position: _tmp.set(p.x, p.y, p.z) })
        }
      }
    }
  }

  function startBossAttack(unit, playerPos) {
    const attacks = unit.arch.attacks
    const kinds = unit.phase === 1 ? ['acid_fan', 'sickle_sweep'] : unit.phase === 2 ? ['acid_fan', 'sickle_sweep', 'acid_lob'] : ['acid_fan', 'sickle_sweep', 'acid_lob', 'charge']
    const dist = Math.hypot(playerPos.x - unit.position.x, playerPos.z - unit.position.z)
    const pool = []
    for (const k of kinds) {
      if (k === 'sickle_sweep' && dist > 7.5) continue
      if (k === 'charge' && dist < 5) continue
      if (k === 'acid_fan' && dist > 13) continue
      pool.push(k)
    }
    const kind = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : 'acid_lob'
    const spec = attacks[kind]
    unit.bossAttack = kind
    unit.state = 'telegraph'
    unit.stateTimer = spec.windup
    const floorY = floorAt(unit.position.x, unit.position.z)
    _pos.set(unit.position.x, floorY, unit.position.z)
    const yaw = Math.atan2(-(playerPos.x - unit.position.x), -(playerPos.z - unit.position.z))
    if (spec.kind === 'fan') {
      vfx?.onTelegraph?.({ kind: 'fan', position: _pos, yaw, radius: spec.range, angleRad: (spec.arcDeg * Math.PI) / 180, duration: spec.windup, floorY })
    } else if (spec.kind === 'sweep') {
      vfx?.onTelegraph?.({ kind: 'fan', position: _pos, yaw, radius: spec.range, angleRad: (spec.arcDeg * Math.PI) / 180, duration: spec.windup, colorHex: 0xff2e3d, floorY })
    } else if (spec.kind === 'circle') {
      _pos.set(playerPos.x, floorAt(playerPos.x, playerPos.z), playerPos.z)
      unit.lobTarget = _pos.clone()
      vfx?.onTelegraph?.({ kind: 'circle', position: _pos, radius: spec.radius, duration: spec.windup, floorY })
    } else {
      unit.chargeYaw = yaw
      vfx?.onTelegraph?.({ kind: 'line', position: _pos, yaw, length: spec.length, width: spec.width, duration: spec.windup, colorHex: 0xff2e3d, floorY })
    }
    audio?.playEnemyVoice?.('matriarch', 'telegraph', unit.position, { gain: 0.9 })
    onBossEvent?.('telegraph', unit, unit.position, kind)
  }

  function resolveBossAttack(unit, playerPos) {
    const kind = unit.bossAttack
    const spec = unit.arch.attacks[kind]
    if (!spec) return
    const dx = playerPos.x - unit.position.x
    const dz = playerPos.z - unit.position.z
    const dist = Math.hypot(dx, dz)
    const bearing = Math.atan2(unit.position.x - playerPos.x, -(unit.position.z - playerPos.z))
    if (kind === 'acid_fan' || kind === 'sickle_sweep') {
      const ang = Math.atan2(-dx, -dz)
      const diff = Math.abs(Math.atan2(Math.sin(ang - unit.yaw), Math.cos(ang - unit.yaw)))
      _tmp.set(unit.position.x, unit.position.y + 1.8, unit.position.z)
      _tmp2.set(dx, 0, dz).normalize()
      if (kind === 'acid_fan') vfx?.onAcidSpray?.({ origin: _tmp, direction: _tmp2, spreadRad: (spec.arcDeg * Math.PI) / 360, range: spec.range, count: 22 })
      else vfx?.onBioBurst?.({ position: _tmp, radius: spec.range, floorY: floorAt(unit.position.x, unit.position.z), colorHex: 0xff2e3d })
      audio?.playBossEvent?.(kind === 'acid_fan' ? 'sweep' : 'slam', unit.position)
      if (dist <= spec.range && diff <= (spec.arcDeg * Math.PI) / 360 + 0.15) {
        onPlayerDamaged?.({ damage: spec.damage, angleRad: bearing, kind, position: unit.position })
      }
    } else if (kind === 'acid_lob') {
      const target = unit.lobTarget || playerPos
      _tmp.set(unit.position.x, unit.position.y + 2.6, unit.position.z)
      spawnProjectile({ from: _tmp.clone(), target: target.clone(), flight: 0.85, damage: spec.damage, radius: spec.radius, puddleSec: 3 })
    } else if (kind === 'charge') {
      unit.chargeTimer = 0.75
      unit.chargeYaw = unit.chargeYaw || unit.yaw
      audio?.playBossEvent?.('slam', unit.position)
    }
  }

  function update(dt, playerPos) {
    debris.update(dt)
    updateProjectiles(dt, playerPos)

    for (let i = 0; i < enemies.length; i++) {
      const unit = enemies[i]
      if (unit.state === 'dead') continue

      if (unit.state === 'dying') {
        unit.deadTimer -= dt
        updateSkinnedRig(unit, dt, { playerPosition: playerPos, onAnimEvent })
        if (unit.deadTimer <= 0) {
          unit.state = 'dead'
          unit.mesh.visible = false
          if (unit.isBoss) {
            vfx?.onExplosion?.({ position: unit.position, radius: 9, kind: 'core_meltdown', floorY: floorAt(unit.position.x, unit.position.z), distanceToPlayer: 8 })
            audio?.playExplosion?.(unit.position, 1)
            onBossEvent?.('dead', unit, unit.position)
          }
        }
        continue
      }

      if (unit.invulnerable > 0) unit.invulnerable = Math.max(0, unit.invulnerable - dt)
      if (unit.attackCooldown > 0) unit.attackCooldown -= dt
      if (unit.staggerTimer > 0) unit.staggerTimer -= dt
      if (unit.burnTimer > 0) {
        unit.burnTimer -= dt
        unit.hp = Math.max(0, unit.hp - unit.burnDps * dt)
        if (unit.hp <= 0 && unit.state !== 'dying') applyDamage(unit.id, 1, { weaponId: 'burn' })
      }
      unit.stateTimer = Math.max(0, unit.stateTimer - dt)

      _toPlayer.subVectors(playerPos, unit.position)
      _toPlayer.y = 0
      const dist = _toPlayer.length()
      const arch = unit.arch

      if (dist > 0.05 && unit.state !== 'drop' && !(unit.chargeTimer > 0)) {
        const wantYaw = Math.atan2(-_toPlayer.x, -_toPlayer.z)
        const dYaw = Math.atan2(Math.sin(wantYaw - unit.yaw), Math.cos(wantYaw - unit.yaw))
        const rate = unit.isBoss ? arch.turnRate : 9.0
        unit.yaw += Math.max(-rate * dt, Math.min(rate * dt, dYaw))
      }

      unit.losTimer -= dt
      if (unit.losTimer <= 0) {
        unit.losTimer = 0.22
        unit.hasLos = world
          ? !world.segmentBlocked(unit.position.x, unit.position.y + arch.height * 0.7, unit.position.z, playerPos.x, playerPos.y + 1.4, playerPos.z)
          : true
      }

      unit.vx = 0
      unit.vz = 0

      if (unit.state === 'drop') {
        unit.position.y -= 9.5 * dt
        const floor = floorAt(unit.position.x, unit.position.z)
        if (unit.position.y <= floor) {
          unit.position.y = floor
          unit.state = 'chase'
          audio?.playMove?.('land')
        }
      } else if (unit.chargeTimer > 0) {
        unit.chargeTimer -= dt
        const sp = 13
        unit.vx = -Math.sin(unit.chargeYaw) * sp
        unit.vz = -Math.cos(unit.chargeYaw) * sp
        unit.position.x += unit.vx * dt
        unit.position.z += unit.vz * dt
        if (Math.hypot(playerPos.x - unit.position.x, playerPos.z - unit.position.z) < arch.radius + 0.9) {
          const bearing = Math.atan2(unit.position.x - playerPos.x, -(unit.position.z - playerPos.z))
          onPlayerDamaged?.({ damage: arch.attacks.charge.damage, angleRad: bearing, kind: 'charge', position: unit.position })
          unit.chargeTimer = 0
        }
        if (unit.chargeTimer <= 0) {
          unit.state = 'recover'
          unit.stateTimer = arch.attacks.charge.recover
          unit.attackCooldown = 1.6
        }
      } else if (unit.state === 'stagger') {
        if (unit.stateTimer <= 0) unit.state = 'chase'
      } else if (unit.state === 'telegraph') {
        if (unit.stateTimer <= 0) {
          if (unit.isBoss) {
            resolveBossAttack(unit, playerPos)
            unit.state = 'attack'
            unit.stateTimer = 0.45
          } else if (!unit.hasLos) {
            unit.stateTimer = 0.3
          } else {
            unit.state = 'attack'
            unit.stateTimer = 0.35
            if (arch.ranged) {
              const socket = unit.rig.model.getObjectByName('socket_spit_origin')
              if (socket) socket.getWorldPosition(_tmp)
              else _tmp.set(unit.position.x, unit.position.y + 1.6, unit.position.z)
              _tmp2.set(playerPos.x, playerPos.y, playerPos.z)
              spawnProjectile({ from: _tmp.clone(), target: _tmp2.clone(), flight: 0.9, damage: arch.attackDamage, radius: 1.8, puddleSec: 3 })
            } else if (dist <= arch.attackRange + 0.6) {
              const bearing = Math.atan2(unit.position.x - playerPos.x, -(unit.position.z - playerPos.z))
              onPlayerDamaged?.({ damage: arch.attackDamage, angleRad: bearing, kind: arch.key, position: unit.position })
              audio?.playEnemyVoice?.(arch.voice, 'attack', unit.position, { gain: 0.8 })
            }
          }
        }
      } else if (unit.state === 'attack') {
        if (unit.stateTimer <= 0) {
          unit.state = 'recover'
          unit.stateTimer = unit.isBoss ? (arch.attacks[unit.bossAttack] ? arch.attacks[unit.bossAttack].recover : 1.2) : arch.recover
          unit.attackCooldown = unit.isBoss ? Math.max(0.6, 2.2 - unit.phase * 0.45) : 0.9 + Math.random() * 0.6
        }
      } else if (unit.state === 'recover') {
        if (unit.stateTimer <= 0) unit.state = 'chase'
      } else if (unit.isBoss) {
        const node = arch.nodes[unit.nodeIndex]
        const ndx = node[0] - unit.position.x
        const ndz = node[2] - unit.position.z
        const nd = Math.hypot(ndx, ndz)
        if (nd < 0.8) unit.nodeIndex = (unit.nodeIndex + 1) % arch.nodes.length
        else {
          const sp = unit.speed * unit.speedMult
          unit.vx = (ndx / nd) * sp
          unit.vz = (ndz / nd) * sp
          unit.position.x += unit.vx * dt
          unit.position.z += unit.vz * dt
        }
        unit.summonTimer -= dt
        if (unit.summonTimer <= 0) {
          unit.summonTimer = unit.phase === 1 ? 12 : 16
          onBossSummon?.({ unit, kind: unit.phase === 1 ? 'larva' : 'stalker', count: unit.phase === 1 ? 3 : 1 })
        }
        if (unit.attackCooldown <= 0 && dist < 22) startBossAttack(unit, playerPos)
      } else {
        const wantRange = arch.ranged ? arch.keepDistance : arch.attackRange * 0.85
        if (dist > 0.05) {
          const nx = _toPlayer.x / dist
          const nz = _toPlayer.z / dist
          if (dist > wantRange + 0.4) {
            unit.vx = nx * unit.speed * unit.speedMult
            unit.vz = nz * unit.speed * unit.speedMult
          } else if (arch.ranged && dist < wantRange - 2.5) {
            unit.vx = -nx * unit.speed * unit.speedMult * 0.7
            unit.vz = -nz * unit.speed * unit.speedMult * 0.7
          } else if (arch.ranged) {
            _strafe.set(-nz * unit.strafeSign, 0, nx * unit.strafeSign)
            unit.vx = _strafe.x * unit.speed * unit.speedMult * 0.55
            unit.vz = _strafe.z * unit.speed * unit.speedMult * 0.55
            if (Math.random() < dt * 0.4) unit.strafeSign *= -1
          }
          unit.position.x += unit.vx * dt
          unit.position.z += unit.vz * dt
        }
        if (dist <= arch.attackRange && unit.attackCooldown <= 0 && (arch.ranged || unit.hasLos)) {
          unit.state = 'telegraph'
          unit.stateTimer = arch.windup
          audio?.playEnemyVoice?.(arch.voice, 'telegraph', unit.position, { gain: 0.7 })
        }
      }

      for (let j = i + 1; j < enemies.length; j++) {
        const other = enemies[j]
        if (other.state === 'dead' || other.state === 'dying') continue
        const ox = unit.position.x - other.position.x
        const oz = unit.position.z - other.position.z
        const od = Math.hypot(ox, oz)
        const minD = unit.radius + other.radius
        if (od < minD && od > 1e-4) {
          const push = (minD - od) * 0.5
          const ux = ox / od
          const uz = oz / od
          if (!unit.isBoss) {
            unit.position.x += ux * push
            unit.position.z += uz * push
          }
          if (!other.isBoss) {
            other.position.x -= ux * push
            other.position.z -= uz * push
          }
        }
      }
      if (world && unit.state !== 'drop') {
        world.resolveCircle(unit.position, Math.min(1.2, unit.radius), Math.max(1.2, arch.height), 0.5)
      }
      const floor = floorAt(unit.position.x, unit.position.z)
      if (unit.state !== 'drop') unit.position.y += (floor - unit.position.y) * Math.min(1, 12 * dt)

      for (let g = 0; g < unit.glows.length; g++) {
        const glow = unit.glows[g]
        if (!glow.mesh.visible) continue
        glow.mesh.scale.setScalar(glow.base * (1 + Math.sin(performance.now() * 0.006 + g) * 0.12))
      }

      updateSkinnedRig(unit, dt, { playerPosition: playerPos, onAnimEvent })
    }
  }

  function listEnemies() {
    return enemies.map(u => ({
      id: u.id,
      archetype: u.archetype,
      archKey: u.archKey,
      name: u.name,
      rigKind: 'skinned',
      isBoss: u.isBoss,
      state: u.state,
      hp: u.hp,
      maxHp: u.maxHp,
      phase: u.phase,
      dead: u.state === 'dead',
      position: [u.position.x, u.position.y, u.position.z],
      pos: [u.position.x, u.position.y, u.position.z],
      yaw: u.yaw,
      partCount: u.rig ? Object.keys(u.rig.nodes).length : 0,
      boneCount: u.rig ? u.rig.bones.length : 0,
      activeClip: u.rigState ? u.rigState.activeClip : null,
      brokenParts: u.rigState ? [...u.rigState.brokenList] : [],
      parts: u.rig ? sampleSkinnedPose(u.rig, u.rigState) : {}
    }))
  }

  function getRaycastTargets() {
    const out = []
    for (const u of enemies) {
      if (u.state === 'dead' || u.state === 'dying' || !u.mesh || !u.mesh.visible) continue
      u.mesh.updateMatrixWorld(true)
      for (const t of u.rig.raycastTargets) {
        if (t.visible) out.push(t)
      }
    }
    return out
  }

  function killAll() {
    for (const unit of enemies) {
      if (unit.state === 'dead') continue
      unit.hp = 0
      unit.state = 'dead'
      unit.mesh.visible = false
      unit.mesh.userData.dead = true
    }
    for (const p of projectiles) p.active = false
    for (const p of puddles) p.active = false
  }

  function reset() {
    for (const unit of enemies) {
      if (unit.rig) resetSkinnedRigVisual(unit.rig, unit.rigState, unit.maxHp)
      if (unit.mesh && unit.mesh.parent) unit.mesh.parent.remove(unit.mesh)
    }
    enemies.length = 0
    projectiles.length = 0
    puddles.length = 0
    bossUnit = null
    nextId = 1
    debris.reset()
  }

  return {
    enemies,
    projectiles,
    puddles,
    debris,
    spawnEnemy,
    applyDamage,
    damagePart,
    forceKill,
    listEnemies,
    getRaycastTargets,
    killAll,
    reset,
    update,
    getBoss: () => bossUnit,
    getAliveCount: () => enemies.filter(e => e.state !== 'dead' && e.state !== 'dying').length,
    getDebrisActiveCount: () => debris.getActiveCount(),
    ARCHETYPES
  }
}
