/**
 * S06 · 世界层特效与交互物（孢子云 / 预警圈 / 补给箱 / 母机扬尘）
 * ---------------------------------------------------------------------------
 * 全部使用对象池，零每帧分配；网格统一标记 prismShadow:false / prismContact:false / noLOD:true。
 */

import * as THREE from 'three'
import { createGlowBillboard, createGroundDust } from '../scene/pad_fx.js'
import { SUPPLY_POINTS } from './level_data.js'

const MAX_SPORE = 3
const MAX_RINGS = 4
const MAX_CRATES = 4

function tagVfx(mesh) {
  mesh.userData = { prismShadow: false, prismContact: false, noLOD: true }
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.frustumCulled = false
  return mesh
}

export function createWorldFx({ scene, vfx, audio, getPlayerPos, getEnemies, onPickup = () => {} }) {
  // ---------------------------------------------------------------- 孢子云
  const sporeZones = []
  for (let i = 0; i < MAX_SPORE; i++) {
    sporeZones.push({ alive: false, x: 0, y: 0, z: 0, radius: 4, t: 0, duration: 5, pulse: 0, loop: null })
  }

  // ---------------------------------------------------------------- 预警圈
  const ringGeo = new THREE.RingGeometry(0.93, 1, 56)
  ringGeo.rotateX(-Math.PI / 2)
  const discGeo = new THREE.CircleGeometry(1, 48)
  discGeo.rotateX(-Math.PI / 2)
  const rings = []
  for (let i = 0; i < MAX_RINGS; i++) {
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.0, 0.5, 0.2),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false
    })
    const discMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.6, 0.25, 0.1),
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false
    })
    const ring = tagVfx(new THREE.Mesh(ringGeo, ringMat))
    const disc = tagVfx(new THREE.Mesh(discGeo, discMat))
    ring.visible = false
    disc.visible = false
    ring.renderOrder = 3
    disc.renderOrder = 2
    scene.add(ring, disc)
    rings.push({ alive: false, ring, disc, ringMat, discMat, x: 0, y: 0, z: 0, radius: 1, t: 0, duration: 1 })
  }

  // ---------------------------------------------------------------- 补给箱
  const crateGeo = new THREE.BoxGeometry(0.62, 0.36, 0.42)
  const crateMat = new THREE.MeshStandardMaterial({
    color: 0x1b2228,
    emissive: new THREE.Color(0.35, 1.5, 1.7),
    emissiveIntensity: 1.6,
    roughness: 0.35,
    metalness: 0.8
  })
  const crates = []
  for (let i = 0; i < MAX_CRATES; i++) {
    const mesh = tagVfx(new THREE.Mesh(crateGeo, crateMat))
    mesh.visible = false
    const glow = createGlowBillboard({ position: [0, 0.1, 0], radius: 0.9, color: '#5ceeff', intensity: 1.4, falloff: 2.2 })
    mesh.add(glow)
    scene.add(mesh)
    crates.push({ alive: false, mesh, glow, x: 0, y: 0, z: 0, t: 0 })
  }

  let bossDust = null
  let clock = 0

  function spawnSporeCloud(x, y, z, radius, duration, dps, slow) {
    let zone = sporeZones.find(s => !s.alive)
    if (!zone) zone = sporeZones[0]
    zone.alive = true
    zone.x = x
    zone.y = y
    zone.z = z
    zone.radius = radius
    zone.t = 0
    zone.duration = duration
    zone.pulse = 0
    zone.dps = dps
    zone.slow = slow
    zone.loop = audio?.startLoop?.('spore_burn_loop', { gain: 0.9, fadeInMs: 200 }) || null
    vfx?.onSporeBurst?.({ position: { x, y, z }, radius, distanceToPlayer: 0 })
    return zone
  }

  function spawnWarningRing(x, y, z, radius, duration) {
    let slot = rings.find(r => !r.alive)
    if (!slot) slot = rings[0]
    slot.alive = true
    slot.x = x
    slot.y = y
    slot.z = z
    slot.radius = radius
    slot.t = 0
    slot.duration = duration
    slot.ring.position.set(x, y + 0.08, z)
    slot.disc.position.set(x, y + 0.06, z)
    slot.ring.scale.setScalar(radius)
    slot.disc.scale.setScalar(0.01)
    slot.ring.visible = true
    slot.disc.visible = true
    return slot
  }

  function spawnCrate(index = 0) {
    const p = SUPPLY_POINTS[index % SUPPLY_POINTS.length]
    let slot = crates.find(c => !c.alive)
    if (!slot) slot = crates[0]
    slot.alive = true
    slot.x = p[0]
    slot.y = p[1]
    slot.z = p[2]
    slot.t = 0
    slot.mesh.position.set(p[0], p[1] + 0.5, p[2])
    slot.mesh.visible = true
    return slot
  }

  function spawnBossDust(center = [0.2, 16.5]) {
    if (bossDust) return bossDust
    bossDust = createGroundDust({
      size: [16, 14],
      center,
      layers: [0.35, 0.9, 1.6],
      color: '#c65a34',
      alpha: 0.2,
      engineXZ: [0, 60]
    })
    bossDust.name = 's06_boss_dust'
    scene.add(bossDust)
    return bossDust
  }

  function update(dt) {
    clock += dt
    const enemies = getEnemies ? getEnemies() : null

    for (let i = 0; i < MAX_SPORE; i++) {
      const z = sporeZones[i]
      if (!z.alive) continue
      z.t += dt
      z.pulse -= dt
      if (z.pulse <= 0) {
        z.pulse = 0.95
        const a = Math.random() * 6.2831853
        const r = Math.random() * z.radius * 0.55
        vfx?.onSporeBurst?.({
          position: { x: z.x + Math.cos(a) * r, y: z.y, z: z.z + Math.sin(a) * r },
          radius: z.radius * 0.55,
          distanceToPlayer: 4
        })
      }
      if (enemies) {
        enemies.damageRadius(z.x, z.y, z.z, z.radius, z.dps * dt, { source: 'spore', silent: true })
        enemies.slowRadius(z.x, z.y, z.z, z.radius, 1 - z.slow, 0.35)
      }
      if (z.t >= z.duration) {
        z.alive = false
        if (z.loop) {
          audio?.stopLoop?.(z.loop, 400)
          z.loop = null
        }
      }
    }

    for (let i = 0; i < MAX_RINGS; i++) {
      const r = rings[i]
      if (!r.alive) continue
      r.t += dt
      const p = Math.min(1, r.t / r.duration)
      r.disc.scale.setScalar(Math.max(0.01, r.radius * p))
      r.discMat.opacity = 0.16 + 0.3 * p
      r.ringMat.opacity = 0.55 + 0.45 * Math.sin(clock * 18) * 0.5 + 0.2
      if (p >= 1) {
        r.alive = false
        r.ring.visible = false
        r.disc.visible = false
      }
    }

    const pp = getPlayerPos ? getPlayerPos() : null
    for (let i = 0; i < MAX_CRATES; i++) {
      const c = crates[i]
      if (!c.alive) continue
      c.t += dt
      c.mesh.position.y = c.y + 0.5 + Math.sin(clock * 2.2 + i) * 0.06
      c.mesh.rotation.y = clock * 0.9 + i
      if (c.glow?.material?.uniforms?.uIntensity) c.glow.material.uniforms.uIntensity.value = 1.2 + Math.sin(clock * 4 + i) * 0.4
      if (pp) {
        const dx = pp.x - c.x
        const dz = pp.z - c.z
        if (dx * dx + dz * dz < 1.7 * 1.7 && Math.abs(pp.y - c.y) < 1.6) {
          c.alive = false
          c.mesh.visible = false
          onPickup(c)
        }
      }
    }

    if (bossDust) bossDust.userData.update?.(clock)
  }

  function reset() {
    for (const z of sporeZones) {
      if (z.loop) audio?.stopLoop?.(z.loop, 120)
      z.loop = null
      z.alive = false
    }
    for (const r of rings) {
      r.alive = false
      r.ring.visible = false
      r.disc.visible = false
    }
    for (const c of crates) {
      c.alive = false
      c.mesh.visible = false
    }
    if (bossDust) {
      scene.remove(bossDust)
      bossDust = null
    }
  }

  return {
    spawnSporeCloud,
    spawnWarningRing,
    spawnCrate,
    spawnBossDust,
    update,
    reset,
    activeSporeZones: () => sporeZones.filter(z => z.alive),
    dispose() {
      reset()
      for (const r of rings) {
        scene.remove(r.ring)
        scene.remove(r.disc)
        r.ringMat.dispose()
        r.discMat.dispose()
      }
      for (const c of crates) scene.remove(c.mesh)
      ringGeo.dispose()
      discGeo.dispose()
      crateGeo.dispose()
      crateMat.dispose()
    }
  }
}
