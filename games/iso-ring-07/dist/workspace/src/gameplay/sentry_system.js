/**
 * Deployable S-3 Sentry Turret System (S06)
 *
 * - Mechanical part_* asset: the turret head (part_head) yaws independently of the tripod base.
 * - Pooled (max 2), zero per-frame allocations, dynamic meshes opted out of shadows / LOD.
 * - Targeting: nearest hostile inside 16 m and inside the 120 degree deployment cone with clear line of sight.
 */

import * as THREE from 'three'

const _pos = new THREE.Vector3()
const _muzzle = new THREE.Vector3()
const _target = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _up = new THREE.Vector3(0, 1, 0)
const _worldOut = { hit: false, distance: 0, nx: 0, ny: 1, nz: 0, px: 0, py: 0, pz: 0, surface: 'metal' }

export const SENTRY_SPEC = {
  maxCount: 2,
  deployRange: 12,
  deploySec: 1.2,
  hp: 180,
  damage: 12,
  rpm: 480,
  range: 16,
  coneDeg: 120,
  ammo: 220,
  turnDegPerSec: 160,
  recallAmmo: 0.6
}

export function createSentrySystem({ scene = null, world = null, vfx = null, audio = null, template = null, enemies = null } = {}) {
  const sentries = []
  const mods = { rpmMult: 1, ammoBonus: 0, damageMult: 1 }

  function buildNode() {
    const node = new THREE.Group()
    node.name = 'sentry_turret'
    if (template) {
      const clone = template.clone(true)
      clone.traverse(n => {
        if (n.isMesh) {
          n.castShadow = false
          n.receiveShadow = false
          n.userData = { ...(n.userData || {}), prismShadow: false, prismContact: false, shadowOptOut: true, contactShadowOptOut: true, noLOD: true }
        }
      })
      node.add(clone)
    }
    return node
  }

  function deploy({ x, y, z, yaw = 0 } = {}) {
    if (sentries.filter(s => s.active).length >= SENTRY_SPEC.maxCount) return null
    let s = sentries.find(item => !item.active)
    if (!s) {
      const node = buildNode()
      const head = node.getObjectByName('part_head') || null
      const muzzle = node.getObjectByName('socket_muzzle') || null
      s = { active: false, node, head, muzzle, baseYaw: 0, headYaw: 0, x: 0, y: 0, z: 0, hp: 0, ammo: 0, deployTimer: 0, fireCooldown: 0, scanTimer: 0, targetId: 0 }
      if (scene) scene.add(node)
      sentries.push(s)
    }
    s.active = true
    s.x = x
    s.y = y
    s.z = z
    s.baseYaw = yaw
    s.headYaw = 0
    s.hp = SENTRY_SPEC.hp
    s.ammo = SENTRY_SPEC.ammo + mods.ammoBonus
    s.deployTimer = SENTRY_SPEC.deploySec
    s.fireCooldown = 0
    s.scanTimer = 0
    s.targetId = 0
    s.node.visible = true
    s.node.position.set(x, y, z)
    s.node.rotation.set(0, yaw, 0)
    s.node.scale.setScalar(0.3)
    _pos.set(x, y, z)
    vfx?.onSentryDeploy?.({ position: _pos, floorY: y, yaw, radius: 1.6 })
    audio?.playSentry?.('deploy', _pos)
    return s
  }

  function recallNearest(px, pz) {
    let best = null
    let bestD = Infinity
    for (const s of sentries) {
      if (!s.active) continue
      const d = Math.hypot(s.x - px, s.z - pz)
      if (d < bestD) {
        bestD = d
        best = s
      }
    }
    if (!best) return null
    best.active = false
    best.node.visible = false
    _pos.set(best.x, best.y, best.z)
    vfx?.onSentryRecall?.({ position: _pos, floorY: best.y })
    audio?.playSentry?.('destroyed', _pos)
    return { ammoRefund: Math.round(best.ammo * SENTRY_SPEC.recallAmmo), position: _pos.clone() }
  }

  function update(dt) {
    for (let i = 0; i < sentries.length; i++) {
      const s = sentries[i]
      if (!s.active) continue
      if (s.deployTimer > 0) {
        s.deployTimer = Math.max(0, s.deployTimer - dt)
        const k = 1 - s.deployTimer / SENTRY_SPEC.deploySec
        s.node.scale.setScalar(0.3 + 0.7 * k)
        continue
      }
      s.node.scale.setScalar(1)
      s.scanTimer -= dt
      if (s.scanTimer <= 0 && enemies) {
        s.scanTimer = 0.25
        let bestId = 0
        let bestD = SENTRY_SPEC.range
        const cone = (SENTRY_SPEC.coneDeg * Math.PI) / 360
        for (const unit of enemies.enemies) {
          if (unit.state === 'dead' || unit.state === 'dying') continue
          const dx = unit.position.x - s.x
          const dz = unit.position.z - s.z
          const d = Math.hypot(dx, dz)
          if (d > bestD) continue
          const ang = Math.atan2(-dx, -dz)
          const rel = Math.atan2(Math.sin(ang - s.baseYaw), Math.cos(ang - s.baseYaw))
          if (Math.abs(rel) > cone) continue
          if (world && world.segmentBlocked(s.x, s.y + 0.85, s.z, unit.position.x, unit.position.y + unit.arch.height * 0.6, unit.position.z)) continue
          bestD = d
          bestId = unit.id
        }
        s.targetId = bestId
      }

      let wantRel = 0
      let target = null
      if (s.targetId && enemies) {
        target = enemies.enemies.find(u => u.id === s.targetId && u.state !== 'dead' && u.state !== 'dying') || null
        if (target) {
          const dx = target.position.x - s.x
          const dz = target.position.z - s.z
          const ang = Math.atan2(-dx, -dz)
          wantRel = Math.atan2(Math.sin(ang - s.baseYaw), Math.cos(ang - s.baseYaw))
        }
      }
      const maxTurn = ((SENTRY_SPEC.turnDegPerSec * Math.PI) / 180) * dt
      const dYaw = Math.atan2(Math.sin(wantRel - s.headYaw), Math.cos(wantRel - s.headYaw))
      s.headYaw += Math.max(-maxTurn, Math.min(maxTurn, dYaw))
      if (s.head) s.head.rotation.y = s.headYaw

      s.fireCooldown -= dt
      if (target && s.ammo > 0 && Math.abs(dYaw) < 0.12 && s.fireCooldown <= 0) {
        s.fireCooldown = 60 / (SENTRY_SPEC.rpm * mods.rpmMult)
        s.ammo -= 1
        if (s.muzzle) s.muzzle.getWorldPosition(_muzzle)
        else _muzzle.set(s.x, s.y + 0.82, s.z)
        _target.set(target.position.x, target.position.y + target.arch.height * 0.6, target.position.z)
        _dir.subVectors(_target, _muzzle).normalize()
        vfx?.onSentryFire?.({ muzzlePos: _muzzle, targetPos: _target })
        audio?.playSentry?.('fire', _muzzle)
        enemies.applyDamage(target.id, SENTRY_SPEC.damage * mods.damageMult, {
          point: _target,
          direction: _dir,
          weaponId: 'gadget_sentry_turret'
        })
        if (s.ammo <= 0) {
          s.active = false
          s.node.visible = false
          audio?.playSentry?.('destroyed', _muzzle)
        }
      }
    }
    void _up
    void _worldOut
  }

  return {
    sentries,
    deploy,
    recallNearest,
    update,
    getActiveCount: () => sentries.filter(s => s.active).length,
    list: () => sentries.filter(s => s.active).map(s => ({ x: s.x, y: s.y, z: s.z, ammo: s.ammo, hp: s.hp, deploying: s.deployTimer > 0 })),
    setModifiers: next => {
      if (Number.isFinite(next.rpmMult)) mods.rpmMult = next.rpmMult
      if (Number.isFinite(next.ammoBonus)) mods.ammoBonus = next.ammoBonus
      if (Number.isFinite(next.damageMult)) mods.damageMult = next.damageMult
    },
    reset: () => {
      for (const s of sentries) {
        s.active = false
        s.node.visible = false
      }
    }
  }
}
