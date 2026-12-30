/**
 * Universal Organic Skinned Character Rig, AnimationMixer State Machine, Additive Overlays & Bone-Attached Hitboxes
 *
 * Permanent starter module in `templates/fps-runtime-core/src/gameplay/skinned_rig.js`.
 * Companion to rigid-part `enemy_rig.js` — automatically selected by `enemy_ai.js` whenever a loaded enemy/character
 * GLB contains `THREE.SkinnedMesh` (e.g., from TokenHub `hy-3d-rigging` + `hy-3d-motion`, `auto-rig-organic.py`,
 * or Mixamo/CC0 rigged characters):
 *   - ALWAYS clones with `SkeletonUtils.clone()` (NEVER `scene.clone(true)` which corrupts skeleton bindings!).
 *   - Enforces Three.js / Lookdev Mode C fast-path flags on dynamic SkinnedMeshes (`frustumCulled=false`,
 *     `castShadow=false`, `receiveShadow=false`, `prismShadow=false`, `prismContact=false`,
 *     `shadowOptOut=true`, `contactShadowOptOut=true`, `noLOD=true`).
 *   - Attaches lightweight invisible bone-parented hitboxes (`Head`, `Chest`, `Arms`, `Legs`) so `THREE.Raycaster`
 *     NEVER runs slow CPU skinning raycasts against high-poly `SkinnedMesh` geometry!
 *   - Discovers rigid bone-attached gear (`part_helmet`, `part_shield`, `part_weapon`, etc.) so `enemy_ai.js`
 *     can shatter/detach armor & weapons into the shared 32-slot zero-GC debris pool!
 *   - Drives `THREE.AnimationMixer` state-machine crossfades + post-mixer additive overlays (Aim-Offset toward
 *     player, directional hit-flinch damped spring, lightweight Spring Bones for tails/capes/hair, morph-target
 *     combat pulses, and `anim_events.json` normalized timestamp callbacks).
 *   - Zero per-frame heap allocations (module-level scratch math objects).
 */

import * as THREE from 'three'
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js'

const _quatA = new THREE.Quaternion()
const _quatB = new THREE.Quaternion()
const _euler = new THREE.Euler(0, 0, 0, 'YXZ')
const _vecA = new THREE.Vector3()
const _vecB = new THREE.Vector3()
const _invMat = new THREE.Matrix4()

const SHARED_HITBOX_GEO_BOX = new THREE.BoxGeometry(1, 1, 1)
const SHARED_HITBOX_GEO_SPHERE = new THREE.SphereGeometry(0.5, 8, 6)
const SHARED_HITBOX_MAT = new THREE.MeshBasicMaterial({
  color: 0xffffff,
  transparent: true,
  opacity: 0.0,
  depthWrite: false,
  colorWrite: false
})
const NOOP_RAYCAST = () => {}

const DEFAULT_ORGANIC_CONTRACT = Object.freeze({
  part_head: { role: 'head', label: 'HEAD', weakpoint: true, destructible: false, mult: 2.2 },
  part_torso: { role: 'torso', label: 'TORSO', destructible: false, mult: 1.0 },
  part_arm_l: { role: 'arm', label: 'LEFT ARM', destructible: false, mult: 1.05 },
  part_arm_r: { role: 'arm', label: 'RIGHT ARM', destructible: false, mult: 1.05 },
  part_leg_l: { role: 'leg', label: 'LEFT LEG', destructible: false, mult: 0.95 },
  part_leg_r: { role: 'leg', label: 'RIGHT LEG', destructible: false, mult: 0.95 },
  part_helmet: { role: 'armor', label: 'HELMET', weakpoint: true, destructible: true, hpRatio: 0.28, mult: 1.6, onBreak: 'detach_only' },
  part_shield: { role: 'shield', label: 'SHIELD', destructible: true, hpRatio: 0.40, mult: 1.0, onBreak: 'shatter_shield' },
  part_weapon: { role: 'weapon', label: 'WEAPON', destructible: true, hpRatio: 0.34, mult: 1.15, onBreak: 'disable_weapon' },
  part_armor_chest: { role: 'armor', label: 'CHEST PLATE', destructible: true, hpRatio: 0.36, mult: 1.0, onBreak: 'detach_only' },
  part_weak_core: { role: 'weakpoint', label: 'WEAK CORE', weakpoint: true, destructible: true, hpRatio: 0.30, mult: 2.5, onBreak: 'explode_core' }
})

/** Detects whether a loaded GLTF scene contains at least one SkinnedMesh. */
export function hasSkinnedMesh(root) {
  if (!root) return false
  let found = false
  root.traverse(obj => {
    if (obj.isSkinnedMesh) found = true
  })
  return found
}

function tagRenderOptOut(obj) {
  obj.castShadow = false
  obj.receiveShadow = false
  obj.userData = obj.userData || {}
  obj.userData.prismShadow = false
  obj.userData.prismContact = false
  obj.userData.shadowOptOut = true
  obj.userData.contactShadowOptOut = true
  obj.userData.noLOD = true
}

function findBone(bones, patterns) {
  for (const rx of patterns) {
    const hit = bones.find(b => rx.test(b.name || ''))
    if (hit) return hit
  }
  return null
}

function attachHitboxToBone(bone, partName, spec, { shape = 'box', size = [0.3, 0.3, 0.3], offset = [0, 0.1, 0] }) {
  const geo = shape === 'sphere' ? SHARED_HITBOX_GEO_SPHERE : SHARED_HITBOX_GEO_BOX
  const hb = new THREE.Mesh(geo, SHARED_HITBOX_MAT)
  hb.name = `hitbox_${partName}`
  hb.scale.set(size[0], size[1], size[2])
  hb.position.set(offset[0], offset[1], offset[2])
  hb.frustumCulled = false
  tagRenderOptOut(hb)
  hb.userData.isHitbox = true
  hb.userData.partName = partName
  hb.userData.partRole = spec.role || 'torso'
  hb.userData.weakpoint = Boolean(spec.weakpoint)
  hb.userData.destructible = Boolean(spec.destructible)
  bone.add(hb)
  return hb
}

function matchClipByPatterns(clips, patterns) {
  for (const rx of patterns) {
    const c = clips.find(cl => rx.test(cl?.name || ''))
    if (c) return c
  }
  return null
}

/**
 * Clones a rigged GLTF character safely (`SkeletonUtils.clone`), builds its AnimationMixer,
 * attaches fast bone-parented hitboxes, and discovers rigid bone-attached breakable gear.
 */
export function buildSkinnedRig(
  templateScene,
  { archetypeId = 'organic', isBoss = false, animations = [], animEvents = null, contractOverride = null } = {}
) {
  const root = new THREE.Group()
  root.name = `skinned_rig_${archetypeId}`
  const model = cloneSkinned(templateScene)
  root.add(model)

  const skinnedMeshes = []
  const bones = []
  const boneSet = new Set()
  const nodes = {}
  const hitboxes = []
  const gearNodes = []
  const contract = { ...DEFAULT_ORGANIC_CONTRACT, ...(contractOverride || {}) }

  model.traverse(obj => {
    if (obj.isBone && !boneSet.has(obj)) {
      boneSet.add(obj)
      bones.push(obj)
    }
    if (obj.isSkinnedMesh) {
      obj.frustumCulled = false
      tagRenderOptOut(obj)
      // Disable costly CPU triangle raycasting on high-poly SkinnedMesh; bone-attached hitboxes & gear handle raycasts!
      obj.userData.skipDirectRaycast = true
      obj.raycast = NOOP_RAYCAST
      skinnedMeshes.push(obj)
    } else if (obj.isMesh) {
      tagRenderOptOut(obj)
      // Check if this rigid mesh is parented under a Bone (breakable helmet/shield/weapon/armor!)
      let p = obj.parent
      let attachedBone = null
      while (p) {
        if (p.isBone) {
          attachedBone = p
          break
        }
        p = p.parent
      }
      if (attachedBone || /^part_/i.test(obj.name || '')) {
        const partKey = /^part_/i.test(obj.name || '') ? obj.name : `part_${(obj.name || 'gear').toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
        if (!contract[partKey]) {
          const isShield = /shield/i.test(partKey)
          const isWeapon = /weapon|sword|axe|gun|staff|club/i.test(partKey)
          const isHead = /helm|crown|horn|mask/i.test(partKey)
          contract[partKey] = {
            role: isShield ? 'shield' : isWeapon ? 'weapon' : isHead ? 'armor' : 'gear',
            label: partKey.replace(/^part_/i, '').replace(/_/g, ' ').toUpperCase(),
            weakpoint: isHead,
            destructible: true,
            hpRatio: isShield ? 0.38 : 0.30,
            mult: isHead ? 1.5 : 1.0,
            onBreak: isShield ? 'shatter_shield' : isWeapon ? 'disable_weapon' : 'detach_only'
          }
        }
        obj.userData.partName = partKey
        obj.userData.partRole = contract[partKey].role
        obj.userData.weakpoint = Boolean(contract[partKey].weakpoint)
        obj.userData.destructible = Boolean(contract[partKey].destructible)
        nodes[partKey] = obj
        gearNodes.push(obj)
      }
    }
  })

  // Measure approximate character height so bone-attached hitboxes scale accurately to both grunts & Bosses
  root.updateMatrixWorld(true)
  const bbox = new THREE.Box3().setFromObject(model)
  const height = Math.max(0.8, bbox.isEmpty() ? (isBoss ? 3.2 : 1.8) : bbox.max.y - bbox.min.y)
  const scaleUnit = height / 1.8

  // Identify canonical bones for Aim-Offset, Hit-Flinch, Hitboxes, and Spring-Bone secondary motion
  const keyBones = {
    hips: findBone(bones, [/hips|pelvis|root/i]),
    spine: findBone(bones, [/^mixamorig.*spine$|^spine$|^spine_?0?1$/i, /spine/i]),
    chest: findBone(bones, [/chest|spine2|spine_?0?2|upper_?torso|torso/i]),
    neck: findBone(bones, [/neck/i]),
    head: findBone(bones, [/head|skull|cranium/i]),
    armL: findBone(bones, [/left.*(?:upper)?arm|upperarm.*l|arm[_.]l|frontleg[_.]l|winginner[_.]l/i]),
    armR: findBone(bones, [/right.*(?:upper)?arm|upperarm.*r|arm[_.]r|frontleg[_.]r|winginner[_.]r/i]),
    legL: findBone(bones, [/left.*upleg|thigh.*l|upleg[_.]l|backleg[_.]l|upperleg[_.]l/i]),
    legR: findBone(bones, [/right.*upleg|thigh.*r|upleg[_.]r|backleg[_.]r|upperleg[_.]r/i])
  }
  const springBones = bones.filter(b => /tail|cape|cloak|hair|ear|antenna|tentacle|scarf|ribbon/i.test(b.name || ''))

  // Capture bind/rest quaternion & position for every bone so undriven/finished/reset bones
  // never accumulate per-frame additive rotations or drift from rest pose.
  const boneRestPoses = new Map()
  for (let i = 0; i < bones.length; i++) {
    const b = bones[i]
    boneRestPoses.set(b, {
      quaternion: b.quaternion.clone(),
      position: b.position.clone()
    })
  }
  const additiveBones = []
  const additiveBoneMap = new Map()
  for (const b of [keyBones.spine, keyBones.chest, keyBones.head, ...springBones]) {
    if (!b || additiveBoneMap.has(b)) continue
    const restPose = boneRestPoses.get(b)
    const entry = {
      bone: b,
      restQuat: restPose ? restPose.quaternion : b.quaternion.clone(),
      prevAdd: new THREE.Quaternion()
    }
    additiveBones.push(entry)
    additiveBoneMap.set(b, entry)
  }

  // Attach fast invisible hitboxes to canonical bones (fallback to root torso/head if bone missing)
  const headBone = keyBones.head || keyBones.neck || root
  const headHb = attachHitboxToBone(headBone, 'part_head', contract.part_head, {
    shape: 'sphere',
    size: [0.34 * scaleUnit, 0.36 * scaleUnit, 0.36 * scaleUnit],
    offset: headBone === root ? [0, height * 0.88, 0] : [0, 0.08 * scaleUnit, 0]
  })
  hitboxes.push(headHb)
  if (!nodes.part_head) nodes.part_head = headHb

  const torsoBone = keyBones.chest || keyBones.spine || keyBones.hips || root
  const torsoHb = attachHitboxToBone(torsoBone, 'part_torso', contract.part_torso, {
    shape: 'box',
    size: [0.46 * scaleUnit, 0.56 * scaleUnit, 0.34 * scaleUnit],
    offset: torsoBone === root ? [0, height * 0.55, 0] : [0, 0.06 * scaleUnit, 0]
  })
  hitboxes.push(torsoHb)
  if (!nodes.part_torso) nodes.part_torso = torsoHb

  if (keyBones.armL) {
    const hb = attachHitboxToBone(keyBones.armL, 'part_arm_l', contract.part_arm_l, {
      shape: 'box',
      size: [0.22 * scaleUnit, 0.44 * scaleUnit, 0.22 * scaleUnit],
      offset: [0, 0.14 * scaleUnit, 0]
    })
    hitboxes.push(hb)
    if (!nodes.part_arm_l) nodes.part_arm_l = hb
  }
  if (keyBones.armR) {
    const hb = attachHitboxToBone(keyBones.armR, 'part_arm_r', contract.part_arm_r, {
      shape: 'box',
      size: [0.22 * scaleUnit, 0.44 * scaleUnit, 0.22 * scaleUnit],
      offset: [0, 0.14 * scaleUnit, 0]
    })
    hitboxes.push(hb)
    if (!nodes.part_arm_r) nodes.part_arm_r = hb
  }
  if (keyBones.legL) {
    const hb = attachHitboxToBone(keyBones.legL, 'part_leg_l', contract.part_leg_l, {
      shape: 'box',
      size: [0.24 * scaleUnit, 0.58 * scaleUnit, 0.24 * scaleUnit],
      offset: [0, 0.20 * scaleUnit, 0]
    })
    hitboxes.push(hb)
    if (!nodes.part_leg_l) nodes.part_leg_l = hb
  }
  if (keyBones.legR) {
    const hb = attachHitboxToBone(keyBones.legR, 'part_leg_r', contract.part_leg_r, {
      shape: 'box',
      size: [0.24 * scaleUnit, 0.58 * scaleUnit, 0.24 * scaleUnit],
      offset: [0, 0.20 * scaleUnit, 0]
    })
    hitboxes.push(hb)
    if (!nodes.part_leg_r) nodes.part_leg_r = hb
  }

  // Build AnimationMixer & bind semantic clip slots
  const mixer = new THREE.AnimationMixer(model)
  const clipList = Array.isArray(animations) ? animations : []
  const actions = {}
  const clipMap = {
    idle: matchClipByPatterns(clipList, [/^idle$/i, /idle|breath|stand/i]) || clipList[0] || null,
    move: matchClipByPatterns(clipList, [/^move$/i, /run|walk|move|sprint|chase|charge/i]),
    telegraph: matchClipByPatterns(clipList, [/telegraph|windup|roar|charge_up/i]),
    attack: matchClipByPatterns(clipList, [/^attack$/i, /attack|slash|bite|punch|cast|skill|slam|shoot/i]),
    stagger: matchClipByPatterns(clipList, [/^stagger$/i, /stagger|hit|flinch|hurt|knock/i]),
    death: matchClipByPatterns(clipList, [/^death$/i, /death|die|collapse|fall/i])
  }
  for (const [slot, clip] of Object.entries(clipMap)) {
    if (!clip) continue
    const act = mixer.clipAction(clip)
    if (slot === 'death' || slot === 'stagger' || slot === 'attack') {
      act.setLoop(THREE.LoopOnce, 1)
      act.clampWhenFinished = slot === 'death'
    } else {
      act.setLoop(THREE.LoopRepeat, Infinity)
    }
    actions[slot] = act
  }
  // Also expose all raw clip names so custom boss skills (`skill_1`, `roar`, etc.) can be triggered directly
  for (const clip of clipList) {
    if (clip?.name && !actions[clip.name]) {
      actions[clip.name] = mixer.clipAction(clip)
    }
  }

  if (actions.idle) {
    actions.idle.reset().play()
  }

  // Index which bones are driven by each clip's `.quaternion` tracks (done once at rig build)
  const clipQuatBones = new WeakMap()
  const resolveTrackBone = trackName => {
    if (!trackName || typeof trackName !== 'string') return null
    const parsed = THREE.PropertyBinding.parseTrackName(trackName)
    if (parsed?.propertyName !== 'quaternion') return null
    const rawTarget =
      parsed.objectName === 'bones' && parsed.objectIndex
        ? String(parsed.objectIndex)
        : parsed.nodeName
          ? String(parsed.nodeName)
          : ''
    if (!rawTarget) return null
    const leaf = rawTarget.split(/[/.]/).pop()
    const sanitizedTarget = THREE.PropertyBinding.sanitizeNodeName(rawTarget)
    const sanitizedLeaf = THREE.PropertyBinding.sanitizeNodeName(leaf)
    for (let i = 0; i < bones.length; i++) {
      const b = bones[i]
      const nm = b.name || ''
      const snm = THREE.PropertyBinding.sanitizeNodeName(nm)
      if (
        nm === rawTarget ||
        nm === leaf ||
        b.uuid === rawTarget ||
        snm === sanitizedTarget ||
        snm === sanitizedLeaf
      ) {
        return b
      }
    }
    return null
  }
  for (let i = 0; i < clipList.length; i++) {
    const clip = clipList[i]
    if (!clip || clipQuatBones.has(clip)) continue
    const driven = new Set()
    const tracks = Array.isArray(clip.tracks) ? clip.tracks : []
    for (let j = 0; j < tracks.length; j++) {
      const bone = resolveTrackBone(tracks[j]?.name)
      if (bone) driven.add(bone)
    }
    clipQuatBones.set(clip, driven)
  }
  const actionList = [...new Set(Object.values(actions))]

  return {
    isSkinned: true,
    rigType: 'skinned_organic',
    archetypeId,
    isBoss,
    root,
    model,
    skinnedMeshes,
    bones,
    keyBones,
    springBones,
    boneRestPoses,
    additiveBones,
    additiveBoneMap,
    clipQuatBones,
    actionList,
    nodes,
    hitboxes,
    gearNodes,
    raycastTargets: [...hitboxes, ...gearNodes],
    contract,
    mixer,
    actions,
    clipNames: clipList.map(c => c.name || 'unnamed'),
    animEvents: animEvents?.clips || animEvents || {},
    height
  }
}

export function createSkinnedRigState(rig, maxHp = 120) {
  const parts = {}
  for (const [pname, spec] of Object.entries(rig.contract || {})) {
    if (spec.destructible && rig.nodes[pname]) {
      parts[pname] = {
        name: pname,
        hp: Math.max(12, Math.round(maxHp * (spec.hpRatio || 0.32))),
        maxHp: Math.max(12, Math.round(maxHp * (spec.hpRatio || 0.32))),
        broken: false,
        spec
      }
    }
  }
  return {
    isSkinned: true,
    activeClip: rig.actions?.idle ? 'idle' : null,
    prevNormalizedTime: 0,
    aimYaw: 0,
    aimPitch: 0,
    flinchPitch: 0,
    flinchRoll: 0,
    flinchVelPitch: 0,
    flinchVelRoll: 0,
    springYaw: 0,
    springVel: 0,
    prevUnitYaw: 0,
    phaseTime: Math.random() * 6.28,
    weaponRecoil: 0,
    brokenCount: 0,
    brokenList: [],
    thrustersLost: 0,
    legsLost: 0,
    valvesLost: 0,
    weaponDisabled: false,
    shieldDetached: false,
    parts
  }
}

export function resetSkinnedRigVisual(rig, rigState, maxHp = 120) {
  for (const gear of rig.gearNodes || []) {
    gear.visible = true
  }
  for (const hb of rig.hitboxes || []) {
    hb.visible = true
  }
  rigState.brokenCount = 0
  rigState.brokenList.length = 0
  rigState.thrustersLost = 0
  rigState.legsLost = 0
  rigState.valvesLost = 0
  rigState.weaponDisabled = false
  rigState.shieldDetached = false
  rigState.flinchPitch = 0
  rigState.flinchRoll = 0
  rigState.flinchVelPitch = 0
  rigState.flinchVelRoll = 0
  rigState.aimYaw = 0
  rigState.aimPitch = 0
  rigState.springYaw = 0
  rigState.springVel = 0
  rigState.prevUnitYaw = 0
  rigState.weaponRecoil = 0
  rigState.prevNormalizedTime = 0
  for (const ps of Object.values(rigState.parts || {})) {
    ps.maxHp = Math.max(12, Math.round(maxHp * (ps.spec?.hpRatio || 0.32)))
    ps.hp = ps.maxHp
    ps.broken = false
  }
  if (rig.mixer) {
    rig.mixer.stopAllAction()
  }
  if (rig.boneRestPoses) {
    for (const [bone, pose] of rig.boneRestPoses.entries()) {
      bone.quaternion.copy(pose.quaternion)
      bone.position.copy(pose.position)
    }
  }
  if (Array.isArray(rig.additiveBones)) {
    for (let i = 0; i < rig.additiveBones.length; i++) {
      rig.additiveBones[i].prevAdd.identity()
    }
  }
  if (rig.mixer && rig.actions?.idle) {
    rig.actions.idle.reset().play()
    rigState.activeClip = 'idle'
  }
}

/** Triggers a directional damped-spring bone flinch impulse (zero per-frame allocations). */
export function injectSkinnedHitImpulse(unit, hitPoint = null, partName = null, strength = 1.0) {
  const rs = unit?.rigState
  if (!rs) return
  let side = 0
  if (hitPoint && unit.mesh) {
    _invMat.copy(unit.mesh.matrixWorld).invert()
    _vecA.copy(hitPoint).applyMatrix4(_invMat)
    side = _vecA.x >= 0 ? 1 : -1
  }
  const headBoost = partName === 'part_head' ? 1.45 : 1.0
  rs.flinchVelPitch = Math.max(-9.0, Math.min(9.0, rs.flinchVelPitch - 5.2 * strength * headBoost))
  rs.flinchVelRoll = Math.max(-7.5, Math.min(7.5, rs.flinchVelRoll + side * 4.0 * strength))
}

function resolveDesiredClip(unit, rig) {
  const actions = rig.actions || {}
  if (unit.state === 'dying' || unit.state === 'dead') {
    return actions.death ? 'death' : 'stagger'
  }
  if (unit.state === 'stagger') {
    return actions.stagger ? 'stagger' : 'idle'
  }
  if (unit.state === 'attack') {
    return actions.attack ? 'attack' : 'idle'
  }
  if (unit.state === 'telegraph') {
    return actions.telegraph ? 'telegraph' : actions.attack ? 'attack' : 'idle'
  }
  const speedSq = (unit.vx || 0) * (unit.vx || 0) + (unit.vz || 0) * (unit.vz || 0)
  if (speedSq > 0.08 && actions.move) {
    return 'move'
  }
  return actions.idle ? 'idle' : Object.keys(actions)[0] || null
}

/**
 * Advances AnimationMixer + crossfading + anim_events + post-mixer additive overlays
 * (Aim-Offset, Hit-Flinch spring, Spring Bones, Morph Target pulses).
 */
export function updateSkinnedRig(unit, dt, { playerPosition = null, onAnimEvent = null } = {}) {
  const rig = unit.rig
  const rs = unit.rigState
  if (!rig || !rs) return

  const clampedDt = Math.min(0.05, Math.max(0.0001, dt))
  rs.phaseTime += clampedDt

  // Sync root transform (-Z forward via yaw = atan2(-dx, -dz))
  rig.root.position.copy(unit.position)
  rig.root.rotation.set(0, unit.yaw, 0)

  // 1. State-machine clip selection & smooth crossfade
  const wantSlot = resolveDesiredClip(unit, rig)
  if (wantSlot && wantSlot !== rs.activeClip && rig.actions[wantSlot]) {
    const prevAct = rs.activeClip ? rig.actions[rs.activeClip] : null
    const nextAct = rig.actions[wantSlot]
    const fadeSec = wantSlot === 'stagger' || wantSlot === 'attack' ? 0.10 : wantSlot === 'death' ? 0.14 : 0.22
    nextAct.reset().setEffectiveTimeScale(wantSlot === 'move' ? Math.max(0.65, unit.speedMult || 1.0) : 1.0).setEffectiveWeight(1.0).play()
    if (prevAct && prevAct !== nextAct) {
      prevAct.crossFadeTo(nextAct, fadeSec, false)
    }
    rs.activeClip = wantSlot
    rs.prevNormalizedTime = 0
  }

  // 1b. Restore additive bones BEFORE mixer.update so driven bones keep clean animation poses
  //     while undriven bones (missing tracks, springBones, idle/finished LoopOnce) reset to rest pose
  //     with ZERO per-frame quaternion accumulation.
  if (Array.isArray(rig.additiveBones)) {
    const actionsArr = rig.actionList || []
    for (let i = 0; i < rig.additiveBones.length; i++) {
      const entry = rig.additiveBones[i]
      const { bone, restQuat, prevAdd } = entry
      let drivenByActiveClip = false
      for (let j = 0; j < actionsArr.length; j++) {
        const act = actionsArr[j]
        if (!act || !act.enabled || act.getEffectiveWeight() <= 1e-5) continue
        const drivenSet = rig.clipQuatBones?.get(act.getClip())
        if (drivenSet && drivenSet.has(bone)) {
          drivenByActiveClip = true
          break
        }
      }
      if (!drivenByActiveClip) {
        bone.quaternion.copy(restQuat)
      } else if (prevAdd.x !== 0 || prevAdd.y !== 0 || prevAdd.z !== 0) {
        _quatB.copy(prevAdd).invert()
        bone.quaternion.multiply(_quatB).normalize()
      }
      prevAdd.identity()
    }
  }

  // 2. Step AnimationMixer
  if (rig.mixer) {
    rig.mixer.update(clampedDt)
  }

  // 3. Dispatch normalized animation event markers (strike hit window, footsteps, VFX/SFX cues)
  if (rs.activeClip && onAnimEvent && rig.actions[rs.activeClip]) {
    const act = rig.actions[rs.activeClip]
    const clip = act.getClip()
    const dur = Math.max(0.05, clip?.duration || 1.0)
    const normT = ((act.time % dur) + dur) % dur / dur
    const evList = rig.animEvents?.[rs.activeClip]?.events || rig.animEvents?.[clip?.name]?.events || []
    if (evList.length > 0) {
      const prevT = rs.prevNormalizedTime
      for (let i = 0; i < evList.length; i++) {
        const ev = evList[i]
        const hit = prevT <= normT ? ev.t > prevT && ev.t <= normT : ev.t > prevT || ev.t <= normT
        if (hit) {
          onAnimEvent({ unit, clipName: rs.activeClip, event: ev })
        }
      }
    }
    rs.prevNormalizedTime = normT
  }

  // 4. Post-Mixer Additive Overlay A: Damped Hit-Flinch Spring on Spine/Chest/Head
  const kSpring = 110.0
  const kDamp = 15.0
  rs.flinchVelPitch += (-kSpring * rs.flinchPitch - kDamp * rs.flinchVelPitch) * clampedDt
  rs.flinchVelRoll += (-kSpring * rs.flinchRoll - kDamp * rs.flinchVelRoll) * clampedDt
  rs.flinchPitch = Math.max(-0.55, Math.min(0.55, rs.flinchPitch + rs.flinchVelPitch * clampedDt))
  rs.flinchRoll = Math.max(-0.45, Math.min(0.45, rs.flinchRoll + rs.flinchVelRoll * clampedDt))
  rs.weaponRecoil = Math.max(0, rs.weaponRecoil - clampedDt * 5.0)

  // 5. Post-Mixer Additive Overlay B: Upper-body Aim-Offset toward player (clamped ±30 deg)
  let targetAimYaw = 0
  let targetAimPitch = 0
  if (playerPosition && unit.state !== 'dying' && unit.state !== 'dead') {
    _vecB.subVectors(playerPosition, unit.position)
    const horiz = Math.hypot(_vecB.x, _vecB.z)
    if (horiz > 0.4) {
      const wantYaw = Math.atan2(-_vecB.x, -_vecB.z)
      const relYaw = Math.atan2(Math.sin(wantYaw - unit.yaw), Math.cos(wantYaw - unit.yaw))
      targetAimYaw = Math.max(-0.52, Math.min(0.52, relYaw))
      const relPitch = Math.atan2(_vecB.y - rig.height * 0.65, horiz)
      targetAimPitch = Math.max(-0.32, Math.min(0.32, relPitch))
    }
  }
  const aimLerp = Math.min(1, clampedDt * 8.0)
  rs.aimYaw += (targetAimYaw - rs.aimYaw) * aimLerp
  rs.aimPitch += (targetAimPitch - rs.aimPitch) * aimLerp

  const applyAdditiveRot = (bone, pitch, yaw, roll) => {
    if (!bone) return
    if (Math.abs(pitch) + Math.abs(yaw) + Math.abs(roll) < 1e-4) return
    _euler.set(pitch, yaw, roll, 'YXZ')
    _quatA.setFromEuler(_euler)
    bone.quaternion.multiply(_quatA)
    const entry = rig.additiveBoneMap?.get(bone)
    if (entry) entry.prevAdd.multiply(_quatA)
  }

  applyAdditiveRot(rig.keyBones.spine, rs.flinchPitch * 0.45 + rs.aimPitch * 0.25, rs.aimYaw * 0.30, rs.flinchRoll * 0.40)
  applyAdditiveRot(rig.keyBones.chest, rs.flinchPitch * 0.35 + rs.aimPitch * 0.35 - rs.weaponRecoil * 0.14, rs.aimYaw * 0.35, rs.flinchRoll * 0.35)
  applyAdditiveRot(rig.keyBones.head, rs.flinchPitch * 0.45 + rs.aimPitch * 0.40, rs.aimYaw * 0.35, rs.flinchRoll * 0.30)

  // 6. Post-Mixer Additive Overlay C: Lightweight Spring-Bone Lag (tail / cape / ears / hair)
  const dYaw = Math.atan2(Math.sin(unit.yaw - rs.prevUnitYaw), Math.cos(unit.yaw - rs.prevUnitYaw))
  rs.prevUnitYaw = unit.yaw
  rs.springVel += (-dYaw * 9.0 - 42.0 * rs.springYaw - 8.5 * rs.springVel) * clampedDt
  rs.springYaw = Math.max(-0.65, Math.min(0.65, rs.springYaw + rs.springVel * clampedDt))
  const idleSway = Math.sin(rs.phaseTime * 3.2) * 0.08
  for (let i = 0; i < rig.springBones.length; i++) {
    const sb = rig.springBones[i]
    const mult = 0.6 + i * 0.25
    applyAdditiveRot(sb, 0, (rs.springYaw + idleSway) * mult, rs.flinchRoll * 0.35)
  }

  // 7. Morph Target Blendshape Pulse (roar / attack / hit expression if authored)
  const exprWeight =
    unit.state === 'attack' || unit.state === 'telegraph'
      ? 0.85
      : unit.state === 'stagger'
        ? 0.65
        : Math.max(0, Math.abs(rs.flinchPitch) * 1.4)
  for (let i = 0; i < rig.skinnedMeshes.length; i++) {
    const sm = rig.skinnedMeshes[i]
    if (sm.morphTargetInfluences && sm.morphTargetInfluences.length > 0) {
      sm.morphTargetInfluences[0] = Math.min(1, exprWeight)
    }
  }
}

/** Samples live bone Euler rotations + active clip for `window.__FPS_QA__.listEnemies()`. */
export function sampleSkinnedPose(rig, rigState = null) {
  const out = {}
  if (rigState?.activeClip) {
    out._activeClip = rigState.activeClip
  }
  const sampleBones = [
    rig.keyBones?.hips,
    rig.keyBones?.spine,
    rig.keyBones?.chest,
    rig.keyBones?.head,
    rig.keyBones?.armR,
    rig.keyBones?.legL
  ].filter(Boolean)
  for (const b of sampleBones) {
    _euler.setFromQuaternion(b.quaternion, 'YXZ')
    out[b.name] = [Number(_euler.x.toFixed(3)), Number(_euler.y.toFixed(3)), Number(_euler.z.toFixed(3))]
  }
  return out
}
