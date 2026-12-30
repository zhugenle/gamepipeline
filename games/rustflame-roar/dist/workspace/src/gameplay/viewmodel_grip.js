/**
 * First-Person Arm Grip Alignment (`src/gameplay/viewmodel_grip.js`)
 *
 * Snaps independent left/right arm nodes (`part_arm_l` / `part_arm_r`, palm pivots `socket_hand_l` / `socket_hand_r`)
 * onto the active weapon's `socket_grip_l` / `socket_grip_r` while honouring per-weapon `armPoseR` / `armPoseL`
 * rotations and `armOffsetR` / `armOffsetL` fine offsets.
 *
 * - `gripMode === 'one_handed'` tucks the left arm cleanly out of view (zero forearm clipping).
 * - Per-weapon poses were calibrated offline (._tmp/S06/rev0/glb_probe/verify-viewmodel.mjs) against the
 *   first-person viewmodel clipping audit: zero AABB swallow, zero crossed arms, zero exposed rear cuff.
 */

import * as THREE from 'three'

const _gripWorld = new THREE.Vector3()
const _handWorld = new THREE.Vector3()
const _deltaWorld = new THREE.Vector3()
const _parentInv = new THREE.Matrix4()
const _localA = new THREE.Vector3()
const _localB = new THREE.Vector3()

export function alignArmsToWeaponSockets({
  armsRoot,
  weaponRoot,
  gripProfile = null,
  gripMode = 'two_handed'
} = {}) {
  if (!armsRoot || !weaponRoot) return { aligned: false, reason: 'missing_root' }
  const mode = String(gripProfile?.gripMode || gripMode || 'two_handed').toLowerCase()
  const findByPattern = (root, re) => {
    let hit = null
    root.traverse(o => {
      if (!hit && typeof o.name === 'string' && re.test(o.name)) hit = o
    })
    return hit
  }

  const armR = findByPattern(armsRoot, /^(?:part_)?arm[_-]?r\b|right[_-]?arm/i)
  const armL = findByPattern(armsRoot, /^(?:part_)?arm[_-]?l\b|left[_-]?arm/i)
  const handR = findByPattern(armsRoot, /^socket_hand_r/i) || armR
  const handL = findByPattern(armsRoot, /^socket_hand_l/i) || armL
  const gripR = findByPattern(weaponRoot, /^socket_grip_r/i)
  const gripL = findByPattern(weaponRoot, /^socket_grip_l/i)

  const applyPose = (part, pose, offset) => {
    if (!part) return
    if (Array.isArray(pose?.rotation) && pose.rotation.length === 3) {
      part.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2])
    } else if (Array.isArray(pose) && pose.length === 3) {
      part.rotation.set(pose[0], pose[1], pose[2])
    }
    if (Array.isArray(offset) && offset.length === 3) {
      part.position.x += offset[0]
      part.position.y += offset[1]
      part.position.z += offset[2]
    }
  }

  const snapPartSocketToTarget = (part, partSocket, targetSocket, pose, offset) => {
    if (!part || !targetSocket) return false
    if (part.userData._basePos) part.position.copy(part.userData._basePos)
    else part.userData._basePos = part.position.clone()
    if (part.userData._baseRot) part.rotation.copy(part.userData._baseRot)
    else part.userData._baseRot = part.rotation.clone()

    applyPose(part, pose, null)
    armsRoot.updateMatrixWorld(true)
    weaponRoot.updateMatrixWorld(true)
    targetSocket.getWorldPosition(_gripWorld)
    ;(partSocket || part).getWorldPosition(_handWorld)
    _deltaWorld.subVectors(_gripWorld, _handWorld)
    if (part.parent) {
      _parentInv.copy(part.parent.matrixWorld).invert()
      _localA.copy(_handWorld).applyMatrix4(_parentInv)
      _localB.copy(_gripWorld).applyMatrix4(_parentInv)
      part.position.add(_localB.sub(_localA))
    } else {
      part.position.add(_deltaWorld)
    }
    applyPose(part, null, offset)
    armsRoot.updateMatrixWorld(true)
    return true
  }

  const poseR = gripProfile?.armPoseR || gripProfile?.armRotR || null
  const poseL = gripProfile?.armPoseL || gripProfile?.armRotL || null
  const offR = gripProfile?.armOffsetR || gripProfile?.armPoseR?.offset || null
  const offL = gripProfile?.armOffsetL || gripProfile?.armPoseL?.offset || null

  const alignedR = snapPartSocketToTarget(armR, handR, gripR, poseR, offR)
  let alignedL = false
  if (armL) {
    if (mode === 'one_handed') {
      armL.visible = false
    } else {
      armL.visible = true
      alignedL = snapPartSocketToTarget(armL, handL, gripL, poseL, offL)
    }
  }
  return {
    aligned: Boolean(alignedR || alignedL),
    gripMode: mode,
    hasSeparateArms: Boolean(armR && armL),
    alignedR,
    alignedL
  }
}
