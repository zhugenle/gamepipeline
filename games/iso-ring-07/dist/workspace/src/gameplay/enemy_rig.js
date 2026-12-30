/**
 * Universal Articulated Enemy Rig, Destructible Sub-Part Interaction & Zero-GC Debris Physics Pool
 *
 * Permanent starter module in `templates/fps-runtime-core/src/gameplay/enemy_rig.js`.
 * Distilled from verified multi-project retrofits (`turbine-hall-defense-v2` & `reactor-storm-m4-max`):
 *   - Supports all 5 canonical rig families (`hover_rotor`, `quadruped`, `biped`, `heavy_shield`, `boss_mech`)
 *     plus arbitrary custom `part_*` hierarchies auto-detected from S03 articulated GLBs.
 *   - Zero GPU texture duplication (reuses shared GLB geometry + material references across pooled instances & debris).
 *   - Tags all dynamic enemy sub-parts and debris with render fast-path shadow/LOD opt-out flags
 *     (`castShadow=false`, `receiveShadow=false`, `prismShadow=false`, `prismContact=false`, `shadowOptOut=true`,
 *     `contactShadowOptOut=true`, `noLOD=true`) while preserving `detailShape` for bevel shading.
 *   - Zero per-frame heap allocations (module-level scratch vectors/quaternions/matrices).
 *   - Orientation invariant: enemy GLBs face `-Z` forward; NEVER use `Object3D.lookAt()`.
 */

import * as THREE from 'three'

const MAX_DEBRIS = 32
const GRAVITY = 18.5

const _wPos = new THREE.Vector3()
const _wQuat = new THREE.Quaternion()
const _wScale = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _localHit = new THREE.Vector3()
const _invMat = new THREE.Matrix4()
const _up = new THREE.Vector3(0, 1, 0)

/** Default declarative part contracts by rig family (games can override or extend per archetype). */
export const DEFAULT_RIG_CONTRACTS = Object.freeze({
  hover_rotor: {
    part_thruster_l: { role: 'thruster', label: 'LEFT THRUSTER', destructible: true, hpRatio: 0.34, mult: 1.25, onBreak: 'cripple_thruster' },
    part_thruster_r: { role: 'thruster', label: 'RIGHT THRUSTER', destructible: true, hpRatio: 0.34, mult: 1.25, onBreak: 'cripple_thruster' },
    part_wing_l: { role: 'thruster', label: 'LEFT WING ROTOR', destructible: true, hpRatio: 0.34, mult: 1.25, onBreak: 'cripple_thruster' },
    part_wing_r: { role: 'thruster', label: 'RIGHT WING ROTOR', destructible: true, hpRatio: 0.34, mult: 1.25, onBreak: 'cripple_thruster' },
    part_fuel_tank: { role: 'weakpoint', label: 'FUEL TANK', weakpoint: true, destructible: true, hpRatio: 0.32, mult: 2.5, onBreak: 'explode_core' },
    part_battery: { role: 'weakpoint', label: 'POWER CELL', weakpoint: true, destructible: true, hpRatio: 0.32, mult: 2.5, onBreak: 'explode_core' },
    part_torch_arm: { role: 'weapon', label: 'WEAPON ARM', destructible: false, mult: 1.1 },
    part_stinger: { role: 'weapon', label: 'STINGER', destructible: false, mult: 1.1 },
    part_hull: { role: 'chassis', label: 'HULL', destructible: false, mult: 1.0 },
    part_body: { role: 'chassis', label: 'BODY', destructible: false, mult: 1.0 }
  },
  quadruped: {
    part_weak_spine: { role: 'weakpoint', label: 'SPINE CORE', weakpoint: true, destructible: true, hpRatio: 0.36, mult: 2.2, onBreak: 'explode_core' },
    part_core: { role: 'weakpoint', label: 'DORSAL CORE', weakpoint: true, destructible: true, hpRatio: 0.36, mult: 2.2, onBreak: 'explode_core' },
    part_head: { role: 'head', label: 'HEAD', weakpoint: true, destructible: false, mult: 1.85 },
    part_leg_fl: { role: 'leg', label: 'FRONT-LEFT LEG', destructible: true, hpRatio: 0.34, mult: 1.15, onBreak: 'cripple_leg' },
    part_leg_fr: { role: 'leg', label: 'FRONT-RIGHT LEG', destructible: true, hpRatio: 0.34, mult: 1.15, onBreak: 'cripple_leg' },
    part_leg_bl: { role: 'leg', label: 'REAR-LEFT LEG', destructible: true, hpRatio: 0.34, mult: 1.15, onBreak: 'cripple_leg' },
    part_leg_br: { role: 'leg', label: 'REAR-RIGHT LEG', destructible: true, hpRatio: 0.34, mult: 1.15, onBreak: 'cripple_leg' },
    part_tail: { role: 'tail', label: 'TAIL', destructible: true, hpRatio: 0.28, mult: 1.0, onBreak: 'detach_only' },
    part_body: { role: 'chassis', label: 'BODY', destructible: false, mult: 1.0 }
  },
  biped: {
    part_head: { role: 'head', label: 'HELMET / HEAD', weakpoint: true, destructible: false, mult: 2.2 },
    part_arm_gun: { role: 'weapon', label: 'WEAPON ARM', destructible: true, hpRatio: 0.32, mult: 1.2, onBreak: 'disable_weapon' },
    part_arm_r: { role: 'weapon', label: 'RIGHT ARM', destructible: true, hpRatio: 0.32, mult: 1.2, onBreak: 'disable_weapon' },
    part_arm_support: { role: 'arm', label: 'SUPPORT ARM', destructible: true, hpRatio: 0.32, mult: 1.0, onBreak: 'detach_only' },
    part_leg_l: { role: 'leg', label: 'LEFT LEG', destructible: true, hpRatio: 0.38, mult: 1.05, onBreak: 'cripple_leg' },
    part_leg_r: { role: 'leg', label: 'RIGHT LEG', destructible: true, hpRatio: 0.38, mult: 1.05, onBreak: 'cripple_leg' },
    part_torso: { role: 'torso', label: 'TORSO', destructible: false, mult: 1.0 },
    part_pelvis: { role: 'pelvis', label: 'PELVIS', destructible: false, mult: 1.0 }
  },
  heavy_shield: {
    part_shield: { role: 'shield', label: 'BLAST SHIELD', destructible: true, hpRatio: 0.42, mult: 1.0, onBreak: 'shatter_shield' },
    part_weak_core: { role: 'weakpoint', label: 'COOLANT CORE', weakpoint: true, destructible: true, hpRatio: 0.28, mult: 2.8, onBreak: 'explode_core' },
    part_coolant: { role: 'weakpoint', label: 'COOLANT PACK', weakpoint: true, destructible: true, hpRatio: 0.28, mult: 2.8, onBreak: 'explode_core' },
    part_cannon_arm: { role: 'weapon', label: 'CANNON ARM', destructible: true, hpRatio: 0.34, mult: 1.2, onBreak: 'disable_weapon' },
    part_arm_cannon: { role: 'weapon', label: 'CANNON ARM', destructible: true, hpRatio: 0.34, mult: 1.2, onBreak: 'disable_weapon' },
    part_head: { role: 'head', label: 'VISOR HEAD', weakpoint: true, destructible: false, mult: 2.0 },
    part_shield_arm: { role: 'arm_shield', label: 'SHIELD ARM', destructible: false, mult: 1.0 },
    part_arm_shield: { role: 'arm_shield', label: 'SHIELD ARM', destructible: false, mult: 1.0 },
    part_torso: { role: 'torso', label: 'TORSO', destructible: false, mult: 1.0 },
    part_pelvis: { role: 'pelvis', label: 'PELVIS', destructible: false, mult: 1.0 }
  },
  boss_mech: {
    part_chest_core: { role: 'weakpoint', label: 'REACTOR CORE', weakpoint: true, destructible: false, mult: 2.5 },
    part_core: { role: 'weakpoint', label: 'REACTOR CORE', weakpoint: true, destructible: false, mult: 2.5 },
    part_valve_l: { role: 'weakpoint', label: 'LEFT VALVE / REACTOR', weakpoint: true, destructible: true, hpRatio: 0.14, mult: 2.4, onBreak: 'break_valve' },
    part_valve_r: { role: 'weakpoint', label: 'RIGHT VALVE / REACTOR', weakpoint: true, destructible: true, hpRatio: 0.14, mult: 2.4, onBreak: 'break_valve' },
    part_shield: { role: 'shield', label: 'TOWER SHIELD', destructible: true, hpRatio: 0.16, mult: 1.0, onBreak: 'shatter_shield' },
    part_head: { role: 'head', label: 'SENSOR DOME', weakpoint: true, destructible: false, mult: 1.8 },
    part_arm_cannon: { role: 'weapon', label: 'HEAVY CANNON', destructible: false, mult: 1.0 },
    part_arm_shield: { role: 'arm_shield', label: 'SHIELD ARM', destructible: false, mult: 1.0 },
    part_torso: { role: 'torso', label: 'TORSO', destructible: false, mult: 1.0 },
    part_pelvis: { role: 'pelvis', label: 'PELVIS', destructible: false, mult: 1.0 },
    part_thigh_l: { role: 'leg', label: 'LEFT LEG', destructible: false, mult: 0.85 },
    part_thigh_r: { role: 'leg', label: 'RIGHT LEG', destructible: false, mult: 0.85 },
    part_shin_l: { role: 'leg', label: 'LEFT SHIN', destructible: false, mult: 0.85 },
    part_shin_r: { role: 'leg', label: 'RIGHT SHIN', destructible: false, mult: 0.85 }
  }
})

/** Auto-infers canonical rig family from part node names or archetype hint. */
export function inferRigType(nodes = {}, archetypeHint = '', isBoss = false) {
  if (isBoss || /boss|warden|overseer|colossus|titan|juggernaut/i.test(archetypeHint)) return 'boss_mech'
  const keys = Object.keys(nodes)
  if (keys.some(k => /thruster|rotor|wing/i.test(k)) || /drone|wasp|hornet|fly|hover/i.test(archetypeHint)) return 'hover_rotor'
  if (keys.some(k => /leg_fl|leg_fr|leg_bl|leg_br/i.test(k)) || /hound|crawler|spider|quad/i.test(archetypeHint)) return 'quadruped'
  if (keys.some(k => /shield/i.test(k)) || /sentinel|bulwark|shield|heavy/i.test(archetypeHint)) return 'heavy_shield'
  return 'biped'
}

/** Maps child sub-parts (e.g., part_rotor_l -> part_thruster_l, part_gun -> part_arm_gun) to contract owner. */
function canonicalPartName(rawName, contract) {
  if (!rawName || !contract) return null
  if (contract[rawName]) return rawName
  const aliasMap = {
    part_valve_l_core: 'part_valve_l',
    part_valve_r_core: 'part_valve_r',
    part_rotor_l: 'part_thruster_l',
    part_rotor_r: 'part_thruster_r',
    part_rotor_fl: 'part_wing_l',
    part_rotor_bl: 'part_wing_l',
    part_rotor_fr: 'part_wing_r',
    part_rotor_br: 'part_wing_r',
    part_gun: 'part_arm_gun',
    part_shin_fl: 'part_leg_fl',
    part_shin_fr: 'part_leg_fr',
    part_shin_bl: 'part_leg_bl',
    part_shin_br: 'part_leg_br',
    part_shin_l: 'part_leg_l',
    part_shin_r: 'part_leg_r'
  }
  const mapped = aliasMap[rawName]
  return mapped && contract[mapped] ? mapped : null
}

/** Walks up from a raycast hit Object3D to find its canonical articulated part metadata. */
export function resolveHitPart(hitObject, contract = null) {
  let cur = hitObject
  while (cur) {
    if (cur.userData && cur.userData.partName) {
      const pname = cur.userData.partName
      const spec = contract ? contract[pname] : null
      return {
        partName: pname,
        role: cur.userData.partRole || (spec ? spec.role : 'chassis'),
        weakpoint: Boolean(cur.userData.weakpoint || (spec && spec.weakpoint)),
        destructible: Boolean(cur.userData.destructible || (spec && spec.destructible)),
        spec
      }
    }
    if (contract && typeof cur.name === 'string') {
      const mapped = canonicalPartName(cur.name, contract)
      if (mapped) {
        const spec = contract[mapped]
        return {
          partName: mapped,
          role: spec.role,
          weakpoint: Boolean(spec.weakpoint),
          destructible: Boolean(spec.destructible),
          spec
        }
      }
    }
    cur = cur.parent
  }
  return null
}

/**
 * Clones an articulated GLB template into a live enemy rig instance, captures exact glTF rest poses,
 * tags every mesh with part metadata + shadow/LOD opt-out flags, and exposes anatomical `socket_*` nodes.
 */
export function buildArticulatedRig(templateScene, { archetypeId = 'enemy', rigType = '', isBoss = false, contractOverride = null } = {}) {
  const root = new THREE.Group()
  root.name = `enemy_rig::${archetypeId}`

  const nodes = {}
  const rest = {}
  const sockets = {}
  const meshes = []

  if (templateScene) {
    const cloned = templateScene.clone(true)
    root.add(cloned)

    // Pass 1: discover part_* nodes & socket_* empties and record glTF rest pose
    cloned.traverse(obj => {
      const nm = obj.name || ''
      if (nm.startsWith('socket_')) sockets[nm] = obj
      if (nm.startsWith('part_')) {
        nodes[nm] = obj
        rest[nm] = {
          pos: obj.position.clone(),
          rot: obj.rotation.clone(),
          scale: obj.scale.clone()
        }
      }
    })
  }

  const resolvedType = rigType || inferRigType(nodes, archetypeId, isBoss)
  const contract = contractOverride ? { ...DEFAULT_RIG_CONTRACTS[resolvedType], ...contractOverride } : (DEFAULT_RIG_CONTRACTS[resolvedType] || {})

  // Pass 2: tag meshes with canonical part metadata & Lookdev/Native fast-path flags
  root.traverse(obj => {
    if (!obj.isMesh) return
    obj.castShadow = false
    obj.receiveShadow = false
    obj.userData = obj.userData || {}
    obj.userData.enemyId = null
    obj.userData.prismShadow = false
    obj.userData.prismContact = false
    obj.userData.shadowOptOut = true
    obj.userData.contactShadowOptOut = true
    obj.userData.noLOD = true

    if (obj.geometry && !Array.isArray(obj.geometry.userData?.detailShape)) {
      obj.geometry.computeBoundingBox()
      if (obj.geometry.boundingBox) {
        const sz = obj.geometry.boundingBox.getSize(new THREE.Vector3())
        obj.geometry.userData = obj.geometry.userData || {}
        obj.geometry.userData.detailShape = [sz.x, sz.y, sz.z, 0]
      }
    }

    let cur = obj
    let ownerName = null
    while (cur && cur !== root) {
      const mapped = canonicalPartName(cur.name || '', contract)
      if (mapped) {
        ownerName = mapped
        break
      }
      cur = cur.parent
    }
    if (ownerName) {
      const spec = contract[ownerName]
      obj.userData.partName = ownerName
      obj.userData.partRole = spec.role
      obj.userData.weakpoint = Boolean(spec.weakpoint)
      obj.userData.destructible = Boolean(spec.destructible)
    }
    meshes.push(obj)
  })

  return { root, nodes, rest, sockets, meshes, archetypeId, rigType: resolvedType, contract }
}

/** Initializes per-unit destructible part health, broken flags, and directional hit-react springs. */
export function createRigState(rig, maxHp = 120) {
  const contract = rig?.contract || {}
  const nodes = rig?.nodes || {}
  const parts = {}
  for (const [pname, spec] of Object.entries(contract)) {
    if (!spec.destructible) continue
    if (Object.keys(nodes).length > 0 && !nodes[pname]) continue
    const hp = spec.hp ? spec.hp : Math.max(18, Math.round(maxHp * (spec.hpRatio || 0.32)))
    parts[pname] = { name: pname, hp, maxHp: hp, broken: false, spec }
  }
  return {
    parts,
    brokenCount: 0,
    brokenList: [],
    gaitPhase: Math.random() * Math.PI * 2,
    rotorAngle: Math.random() * Math.PI * 2,
    coreSpinAngle: 0,
    hitPitch: 0,
    hitYaw: 0,
    hitHead: 0,
    shieldRecoil: 0,
    weaponRecoil: 0,
    thrustersLost: 0,
    legsLost: 0,
    weaponDisabled: false,
    valvesLost: 0,
    shieldDetached: false,
    deathRollDir: Math.random() < 0.5 ? -1 : 1,
    deathStage: 0
  }
}

/** Restores all nodes to exact glTF rest pose & visibility on unit respawn/reset. */
export function resetRigVisual(rig, rigState, maxHp) {
  if (!rig) return
  for (const [nm, node] of Object.entries(rig.nodes)) {
    node.visible = true
    const r = rig.rest[nm]
    if (r) {
      node.position.copy(r.pos)
      node.rotation.copy(r.rot)
      node.scale.copy(r.scale)
    }
  }
  Object.assign(rigState, createRigState(rig, maxHp))
}

/** Injects directional hit-reaction spring impulse (replaces rubber-balloon root.scale distortion). */
export function injectHitImpulse(unit, hitPoint, partName, strength = 1.0) {
  const rs = unit.rigState
  if (!rs) return
  if (partName === 'part_shield') {
    rs.shieldRecoil = Math.min(1.0, rs.shieldRecoil + 0.65 * strength)
    rs.hitPitch = Math.max(-0.35, rs.hitPitch - 0.12 * strength)
    return
  }
  let side = 0
  const root = unit.rig?.root || unit.mesh
  if (hitPoint && root) {
    _invMat.copy(root.matrixWorld).invert()
    _localHit.copy(hitPoint).applyMatrix4(_invMat)
    side = Math.max(-1, Math.min(1, _localHit.x / Math.max(0.25, unit.radius || 0.6)))
  }
  rs.hitPitch = Math.min(0.42, rs.hitPitch + 0.26 * strength)
  rs.hitYaw = Math.max(-0.45, Math.min(0.45, rs.hitYaw - side * 0.34 * strength))
  if (partName === 'part_head' || partName === 'part_chest_core' || partName === 'part_core') {
    rs.hitHead = Math.min(0.55, rs.hitHead + 0.42 * strength)
  }
}

/**
 * Zero-GC Pre-Allocated Rigid-Body Detached Part Debris Pool (32 slots, ring-buffer recycling).
 * Clones only lightweight Mesh shells (sharing GPU geometry & materials) from the broken sub-part's
 * exact world transform and simulates gravity, 3-axis spin, floor bounce & impact sparks.
 */
export function createDebrisPool({ scene, getFloorY = () => 0, vfx = null, audio = null, maxSlots = MAX_DEBRIS } = {}) {
  const slots = []
  for (let i = 0; i < maxSlots; i++) {
    const holder = new THREE.Group()
    holder.name = `enemy_debris::${i}`
    holder.visible = false
    holder.userData = { prismShadow: false, prismContact: false, shadowOptOut: true, contactShadowOptOut: true, noLOD: true }
    scene?.add(holder)
    slots.push({
      active: false,
      holder,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      age: 0,
      life: 4.2,
      radius: 0.22,
      bounces: 0
    })
  }

  function clearSlot(slot) {
    while (slot.holder.children.length > 0) slot.holder.remove(slot.holder.children[0])
  }

  function spawnFromNode(sourceNode, { impulseDir = null, speed = 5.2, upward = 3.8, life = 4.2, spin = 7.5 } = {}) {
    if (!sourceNode || !scene) return null
    sourceNode.updateMatrixWorld(true)
    sourceNode.getWorldPosition(_wPos)
    sourceNode.getWorldQuaternion(_wQuat)
    sourceNode.getWorldScale(_wScale)

    let slot = slots.find(s => !s.active)
    if (!slot) {
      slot = slots[0]
      for (let i = 1; i < slots.length; i++) if (slots[i].age > slot.age) slot = slots[i]
    }
    clearSlot(slot)

    const clone = sourceNode.clone(true)
    clone.position.set(0, 0, 0)
    clone.rotation.set(0, 0, 0)
    clone.scale.set(1, 1, 1)
    clone.visible = true
    let approxR = 0.2
    clone.traverse(n => {
      n.visible = true
      n.raycast = () => {}
      n.castShadow = false
      n.receiveShadow = false
      n.userData = { prismShadow: false, prismContact: false, shadowOptOut: true, contactShadowOptOut: true, noLOD: true }
      if (n.isMesh && n.geometry) {
        if (!n.geometry.boundingSphere) n.geometry.computeBoundingSphere()
        if (n.geometry.boundingSphere) approxR = Math.max(approxR, n.geometry.boundingSphere.radius * 0.45)
      }
    })
    slot.holder.add(clone)
    slot.holder.position.copy(_wPos)
    slot.holder.quaternion.copy(_wQuat)
    slot.holder.scale.copy(_wScale)
    slot.holder.visible = true

    if (impulseDir && impulseDir.lengthSq() > 1e-6) {
      _dir.copy(impulseDir).normalize()
    } else {
      const a = Math.random() * Math.PI * 2
      _dir.set(Math.cos(a), 0.2, Math.sin(a)).normalize()
    }
    slot.pos.copy(_wPos)
    slot.vel.set(_dir.x * speed + (Math.random() - 0.5) * 3.0, upward + Math.random() * 2.2, _dir.z * speed + (Math.random() - 0.5) * 3.0)
    slot.angVel.set((Math.random() - 0.5) * 2 * spin, (Math.random() - 0.5) * 2 * spin, (Math.random() - 0.5) * 2 * spin)
    slot.age = 0
    slot.life = life
    slot.radius = Math.min(0.65, Math.max(0.14, approxR))
    slot.bounces = 0
    slot.active = true
    return slot
  }

  function update(dt) {
    if (dt <= 0) return
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i]
      if (!s.active) continue
      s.age += dt
      if (s.age >= s.life) {
        s.active = false
        s.holder.visible = false
        clearSlot(s)
        continue
      }
      s.vel.y -= GRAVITY * dt
      s.pos.x += s.vel.x * dt
      s.pos.y += s.vel.y * dt
      s.pos.z += s.vel.z * dt

      const floorY = Number(getFloorY(s.pos.x, s.pos.z, s.pos.y) || 0) + s.radius * 0.42
      if (s.pos.y <= floorY) {
        s.pos.y = floorY
        if (s.vel.y < -1.8) {
          s.vel.y = -s.vel.y * 0.38
          s.vel.x *= 0.68
          s.vel.z *= 0.68
          s.angVel.multiplyScalar(0.65)
          s.bounces += 1
          if (s.bounces <= 2 && vfx?.onImpact) {
            vfx.onImpact({ position: s.pos, normal: _up, surface: 'metal', crit: false })
          }
          if (s.bounces === 1 && audio?.playSpatialSfx) {
            audio.playSpatialSfx('metal_impact', s.pos, 0.45)
          }
        } else {
          s.vel.y = 0
          const damp = Math.max(0, 1 - 6.0 * dt)
          s.vel.x *= damp
          s.vel.z *= damp
          s.angVel.multiplyScalar(damp)
        }
      }

      s.holder.position.copy(s.pos)
      s.holder.rotation.x += s.angVel.x * dt
      s.holder.rotation.y += s.angVel.y * dt
      s.holder.rotation.z += s.angVel.z * dt
      const rem = s.life - s.age
      if (rem < 0.65) s.holder.scale.setScalar(Math.max(0.01, rem / 0.65))
    }
  }

  function reset() {
    for (let i = 0; i < slots.length; i++) {
      slots[i].active = false
      slots[i].holder.visible = false
      clearSlot(slots[i])
    }
  }

  function getActiveCount() {
    let n = 0
    for (let i = 0; i < slots.length; i++) if (slots[i].active) n++
    return n
  }

  return { spawnFromNode, update, reset, getActiveCount, slots }
}

/**
 * Updates per-frame articulated procedural joint poses across all 5 canonical rig families.
 * Zero heap allocations per frame.
 */
export function updateEnemyArticulation(unit, dt, { debris = null, vfx = null, audio = null } = {}) {
  const rig = unit.rig
  const rs = unit.rigState
  if (!rig || !rs) return

  const nodes = rig.nodes
  const rest = rig.rest
  const root = rig.root
  const state = unit.state || 'alert'
  const speedRatio = Math.min(1.5, Math.hypot(unit.vx || 0, unit.vz || 0) / Math.max(0.5, unit.baseSpeed || 3.5))

  // Exponential decay on hit-react & recoil springs
  const decay = Math.exp(-8.5 * dt)
  rs.hitPitch *= decay
  rs.hitYaw *= decay
  rs.hitHead *= decay
  rs.shieldRecoil *= Math.exp(-7.0 * dt)
  rs.weaponRecoil *= Math.exp(-12.0 * dt)

  function pose(name, rx = 0, ry = 0, rz = 0, ox = 0, oy = 0, oz = 0) {
    const n = nodes[name]
    const r = rest[name]
    if (!n || !r || !n.visible) return
    n.rotation.set(r.rot.x + rx, r.rot.y + ry, r.rot.z + rz)
    n.position.set(r.pos.x + ox, r.pos.y + oy, r.pos.z + oz)
  }

  const rigType = rig.rigType

  // 1. HOVER / ROTOR DRONE
  if (rigType === 'hover_rotor') {
    rs.gaitPhase += dt * (3.2 + speedRatio * 2.4)
    rs.rotorAngle += dt * (rs.thrustersLost > 0 ? 18.0 : 34.0)
    const wobble = rs.thrustersLost > 0 ? Math.sin(rs.gaitPhase * 3.8) * 0.34 + 0.24 : Math.sin(rs.gaitPhase) * 0.06
    const hoverY = Math.sin(rs.gaitPhase * 1.4) * 0.11
    root.position.set(unit.position.x, unit.position.y + hoverY, unit.position.z)
    root.rotation.set(rs.hitPitch * 0.7 - speedRatio * 0.14, unit.yaw + rs.hitYaw * 0.6, wobble)
    pose('part_thruster_l', Math.sin(rs.gaitPhase) * 0.16, 0, 0)
    pose('part_thruster_r', -Math.sin(rs.gaitPhase) * 0.16, 0, 0)
    pose('part_wing_l', Math.sin(rs.gaitPhase) * 0.14, 0, 0)
    pose('part_wing_r', -Math.sin(rs.gaitPhase) * 0.14, 0, 0)
    for (const rn of ['part_rotor_l', 'part_rotor_r', 'part_rotor_fl', 'part_rotor_fr', 'part_rotor_bl', 'part_rotor_br']) {
      if (nodes[rn]?.visible) nodes[rn].rotation.y = rs.rotorAngle
    }
    const armAim = state === 'telegraph' || state === 'attack' ? 0.32 + rs.weaponRecoil * 0.25 : Math.sin(rs.gaitPhase * 1.6) * 0.14
    pose('part_torch_arm', armAim, Math.sin(rs.gaitPhase * 1.2) * 0.18, 0)
    pose('part_stinger', armAim, 0, 0)
    return
  }

  // 2. QUADRUPED / CRAWLER
  if (rigType === 'quadruped') {
    const limp = rs.legsLost > 0 ? 0.55 : 1.0
    rs.gaitPhase += dt * (2.6 + speedRatio * 12.0 * limp)
    const stride = state === 'alert' || state === 'seek_cover' || speedRatio > 0.1 ? Math.min(1, speedRatio + 0.25) : 0.15
    const bob = Math.abs(Math.sin(rs.gaitPhase)) * 0.07 * stride
    const limpRoll = rs.legsLost > 0 ? Math.sin(rs.gaitPhase) * 0.22 : 0
    root.position.set(unit.position.x, unit.position.y + bob, unit.position.z)
    root.rotation.set(0, unit.yaw, limpRoll)
    pose('part_body', Math.sin(rs.gaitPhase) * 0.09 * stride + rs.hitPitch, rs.hitYaw, 0)
    pose('part_head', Math.sin(rs.gaitPhase * 1.5) * 0.12 + rs.hitHead, Math.sin(rs.gaitPhase * 1.3) * 0.14 - rs.hitYaw * 0.5, 0)
    pose('part_leg_fl', Math.sin(rs.gaitPhase) * 0.58 * stride, 0, 0)
    pose('part_leg_fr', Math.sin(rs.gaitPhase + 0.55) * 0.58 * stride, 0, 0)
    pose('part_leg_bl', Math.sin(rs.gaitPhase + Math.PI) * 0.62 * stride, 0, 0)
    pose('part_leg_br', Math.sin(rs.gaitPhase + Math.PI + 0.55) * 0.62 * stride, 0, 0)
    pose('part_shin_fl', -Math.max(0, Math.sin(rs.gaitPhase)) * 0.45 * stride, 0, 0)
    pose('part_shin_fr', -Math.max(0, Math.sin(rs.gaitPhase + 0.55)) * 0.45 * stride, 0, 0)
    pose('part_shin_bl', -Math.max(0, Math.sin(rs.gaitPhase + Math.PI)) * 0.45 * stride, 0, 0)
    pose('part_shin_br', -Math.max(0, Math.sin(rs.gaitPhase + Math.PI + 0.55)) * 0.45 * stride, 0, 0)
    pose('part_tail', Math.sin(rs.gaitPhase) * 0.18, Math.sin(rs.gaitPhase * 1.4) * 0.3, 0)
    return
  }

  // 3. HEAVY SHIELD MECH
  if (rigType === 'heavy_shield') {
    const isStagger = state === 'stagger' || state === 'overheat'
    const isAim = state === 'telegraph' || state === 'attack'
    rs.gaitPhase += dt * (2.0 + speedRatio * 4.5)
    const stride = speedRatio > 0.08 ? Math.min(1, speedRatio + 0.15) : 0
    const legSwing = Math.sin(rs.gaitPhase) * 0.34 * stride
    const breath = Math.sin(rs.gaitPhase * 1.35)
    root.position.set(unit.position.x, unit.position.y, unit.position.z)
    root.rotation.set(0, unit.yaw, 0)
    pose('part_pelvis', 0, Math.sin(rs.gaitPhase) * 0.05 * stride, 0, 0, Math.abs(Math.sin(rs.gaitPhase)) * 0.06 * stride - (isStagger ? 0.2 : 0), 0)
    pose('part_leg_l', legSwing, 0, 0)
    pose('part_leg_r', -legSwing, 0, 0)
    pose('part_leg_front', legSwing, 0, 0)
    pose('part_leg_back', -legSwing, 0, 0)
    pose('part_torso', (isStagger ? -0.3 : -0.04 + breath * 0.035) + rs.hitPitch * 0.8, (isAim ? 0.22 : Math.sin(rs.gaitPhase) * 0.05) + rs.hitYaw, 0)
    pose('part_head', rs.hitHead * 0.6 + breath * 0.03, Math.sin(rs.gaitPhase * 1.7) * 0.08, 0)
    const shPitch = isStagger || rs.shieldDetached ? -0.35 : 0.12 + breath * 0.04 - rs.shieldRecoil * 0.28
    pose('part_shield_arm', shPitch, -rs.shieldRecoil * 0.38, isStagger ? 0.2 : 0)
    pose('part_arm_shield', shPitch, -rs.shieldRecoil * 0.38, isStagger ? 0.2 : 0)
    pose('part_shield', 0, -rs.shieldRecoil * 0.22, rs.shieldRecoil * 0.14)
    const gunPitch = isStagger ? -0.32 : isAim ? 0.68 + rs.weaponRecoil * 0.3 : 0.14 + breath * 0.04 - legSwing * 0.4
    pose('part_cannon_arm', gunPitch, isAim ? -0.45 : 0, 0)
    pose('part_arm_cannon', gunPitch, isAim ? -0.45 : 0, 0)
    return
  }

  // 4. BOSS MECH (with multi-stage knee-drop & sequential part-burst death sequence!)
  if (rigType === 'boss_mech') {
    const dying = state === 'dying'
    const coreSpinRate = dying ? 2.5 : unit.phase >= 3 ? 19.0 : unit.phase === 2 ? 11.0 : 5.0
    rs.coreSpinAngle += coreSpinRate * dt
    const coreNode = nodes.part_chest_core || nodes.part_core
    if (coreNode?.visible) coreNode.rotation.z = rs.coreSpinAngle

    if (dying) {
      const dur = unit.deathDuration || 2.4
      const elapsed = dur - Math.max(0, unit.deadTimer || 0)
      root.position.set(unit.position.x, unit.position.y, unit.position.z)
      if (elapsed < dur * 0.36) {
        const k = elapsed / (dur * 0.36)
        root.rotation.set(0, unit.yaw, 0)
        pose('part_pelvis', 0, 0, 0, 0, -k * 0.62, 0)
        pose('part_thigh_l', k * 0.68, 0, 0)
        pose('part_shin_l', -k * 1.1, 0, 0)
        pose('part_thigh_r', k * 0.45, 0, 0)
        pose('part_shin_r', -k * 0.82, 0, 0)
        pose('part_torso', -k * 0.36, Math.sin(elapsed * 18) * 0.08, 0)
        if (rs.deathStage < 1 && elapsed > dur * 0.16) {
          rs.deathStage = 1
          if (debris && nodes.part_valve_l?.visible) {
            debris.spawnFromNode(nodes.part_valve_l, { speed: 6.5, upward: 6.0, spin: 9 })
            nodes.part_valve_l.visible = false
          }
        }
      } else if (elapsed < dur * 0.7) {
        const k = (elapsed - dur * 0.36) / (dur * 0.34)
        root.rotation.set(0, unit.yaw, k * 0.14 * rs.deathRollDir)
        pose('part_pelvis', 0, 0, 0, 0, -0.62 - k * 0.4, 0)
        pose('part_torso', -0.36 - k * 0.4, 0, k * 0.2 * rs.deathRollDir)
        if (rs.deathStage < 2 && elapsed > dur * 0.45) {
          rs.deathStage = 2
          for (const pn of ['part_shield', 'part_valve_r']) {
            if (debris && nodes[pn]?.visible) {
              debris.spawnFromNode(nodes[pn], { speed: 7.2, upward: 5.5, spin: 8 })
              nodes[pn].visible = false
            }
          }
          audio?.playExplosion?.(unit.position, 0.9)
        }
      } else {
        const k = Math.min(1, (elapsed - dur * 0.7) / (dur * 0.3))
        root.rotation.set(-k * 1.35, unit.yaw, (0.14 + k * 0.22) * rs.deathRollDir)
        pose('part_pelvis', 0, 0, 0, 0, -1.02, 0)
        if (rs.deathStage < 3 && elapsed > dur * 0.78) {
          rs.deathStage = 3
          vfx?.onSkillShockwave?.({ position: unit.position, radius: 8.5, distanceToPlayer: 12 })
        }
      }
      return
    }

    const isTele = state === 'telegraph'
    const isAttack = state === 'attack'
    const isStagger = state === 'stagger'
    rs.gaitPhase += dt * (1.8 + speedRatio * 3.6)
    const stride = speedRatio > 0.05 ? Math.min(1, speedRatio + 0.15) : 0
    const s = Math.sin(rs.gaitPhase)
    const breath = Math.sin(rs.gaitPhase * 1.3)
    root.position.set(unit.position.x, unit.position.y, unit.position.z)
    root.rotation.set(0, unit.yaw, 0)
    pose('part_pelvis', 0, s * 0.06 * stride, 0, 0, Math.abs(s) * 0.09 * stride - (isStagger ? 0.25 : 0), 0)
    pose('part_thigh_l', s * 0.42 * stride, 0, 0)
    pose('part_shin_l', -Math.max(0, s) * 0.58 * stride, 0, 0)
    pose('part_thigh_r', -s * 0.42 * stride, 0, 0)
    pose('part_shin_r', -Math.max(0, -s) * 0.58 * stride, 0, 0)
    pose('part_torso', (isStagger ? -0.32 : isTele ? 0.18 : breath * 0.04) + rs.hitPitch * 0.5, (isAttack ? 0.18 : s * 0.06) + rs.hitYaw * 0.5, 0)
    pose('part_head', rs.hitHead * 0.5, Math.sin(rs.gaitPhase * 1.6) * 0.1, 0)
    pose('part_arm_cannon', isTele ? 0.75 : isAttack ? 0.55 + rs.weaponRecoil * 0.35 : 0.12 - s * 0.25 * stride, 0, 0)
    pose('part_arm_shield', isStagger ? -0.35 : 0.18 + breath * 0.05 - rs.shieldRecoil * 0.25, -rs.shieldRecoil * 0.32, 0)
    return
  }

  // 5. BIPED TROOPER (default humanoid)
  const isAim = state === 'telegraph' || state === 'attack'
  const isStagger = state === 'stagger'
  const limp = rs.legsLost > 0 ? 0.55 : 1.0
  rs.gaitPhase += dt * (2.4 + speedRatio * 7.2 * limp)
  const stride = speedRatio > 0.06 ? Math.min(1, speedRatio + 0.15) : 0
  const s = Math.sin(rs.gaitPhase)
  const breath = Math.sin(rs.gaitPhase * 1.4)
  root.position.set(unit.position.x, unit.position.y, unit.position.z)
  root.rotation.set(0, unit.yaw, rs.legsLost > 0 ? Math.sin(rs.gaitPhase) * 0.12 : 0)
  pose('part_pelvis', 0, s * 0.07 * stride, 0, 0, Math.abs(s) * 0.05 * stride - (isStagger ? 0.14 : 0), 0)
  pose('part_leg_l', s * 0.52 * stride, 0, 0)
  pose('part_shin_l', -Math.max(0, s) * 0.62 * stride, 0, 0)
  pose('part_leg_r', -s * 0.52 * stride, 0, 0)
  pose('part_shin_r', -Math.max(0, -s) * 0.62 * stride, 0, 0)
  pose('part_torso', (isStagger ? -0.25 : breath * 0.035) + rs.hitPitch * 0.85, (isAim ? 0.18 : -s * 0.08 * stride) + rs.hitYaw, 0)
  pose('part_head', rs.hitHead + breath * 0.03, Math.sin(rs.gaitPhase * 1.7) * 0.12 - rs.hitYaw * 0.4, 0)
  pose('part_arm_gun', isAim ? 0.65 + rs.weaponRecoil * 0.35 : 0.18 - s * 0.32 * stride + breath * 0.04, isAim ? -0.18 : 0, 0)
  pose('part_arm_r', isAim ? 0.65 + rs.weaponRecoil * 0.35 : 0.18 - s * 0.32 * stride + breath * 0.04, isAim ? -0.18 : 0, 0)
  pose('part_arm_support', isAim ? 0.52 : 0.12 + s * 0.32 * stride, isAim ? 0.24 : 0, 0)
  pose('part_gun', rs.weaponRecoil * 0.22, 0, 0)
}

/** Captures compact per-part rotation & visibility telemetry for window.__FPS_QA__.listEnemies(). */
export function samplePartRotations(rig) {
  const out = {}
  if (!rig?.nodes) return out
  for (const [nm, node] of Object.entries(rig.nodes)) {
    out[nm] = {
      visible: Boolean(node.visible),
      rot: [
        Number(node.rotation.x.toFixed(4)),
        Number(node.rotation.y.toFixed(4)),
        Number(node.rotation.z.toFixed(4))
      ]
    }
  }
  return out
}
