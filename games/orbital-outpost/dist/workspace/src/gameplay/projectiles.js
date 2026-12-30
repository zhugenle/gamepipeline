/**
 * S06 · 敌方弹道池（零每帧分配）
 * ---------------------------------------------------------------------------
 * 无人机等离子脉冲 / 重甲抛射榴弹 / 母机弹幕：单个 InstancedMesh 批量绘制，
 * 解析碰撞世界做命中判定；母机切割光束用一条可拉伸加色圆柱体绘制。
 * 所有网格标记 prismShadow:false / prismContact:false / noLOD:true。
 */

import * as THREE from 'three'
import { ENGINE } from './level_data.js'

const MAX = 48

export function createProjectiles({ scene, world, vfx, onPlayerHit = () => {}, onEngineHit = () => {} }) {
  const list = []
  for (let i = 0; i < MAX; i++) {
    list.push({
      alive: false,
      kind: 'pulse',
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      g: 0,
      damage: 0,
      splash: 0,
      life: 0,
      engine: false,
      radius: 0.16,
      len: 2.2
    })
  }

  const geo = new THREE.SphereGeometry(1, 10, 8)
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.2, 0.9, 0.22),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: false
  })
  const mesh = new THREE.InstancedMesh(geo, mat, MAX)
  mesh.name = 'enemy_projectiles'
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.userData = { prismShadow: false, prismContact: false, noLOD: true }
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const arr = mesh.instanceMatrix.array
  for (let i = 0; i < MAX; i++) {
    arr.fill(0, i * 16, i * 16 + 16)
    arr[i * 16 + 15] = 1
  }
  mesh.count = MAX
  scene.add(mesh)

  // ---- 母机切割光束
  const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true)
  beamGeo.rotateX(Math.PI / 2)
  const beamMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.4, 1.2, 0.35),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false
  })
  const beam = new THREE.Mesh(beamGeo, beamMat)
  beam.name = 'boss_cutting_beam'
  beam.visible = false
  beam.frustumCulled = false
  beam.userData = { prismShadow: false, prismContact: false, noLOD: true }
  scene.add(beam)

  const hit = { t: -1, nx: 0, ny: 1, nz: 0, name: '', index: -1 }
  const beamState = { active: false, ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: -1, length: 0, dps: 0, width: 0.2 }
  const tmpDir = new THREE.Vector3()
  const tmpUp = new THREE.Vector3(0, 1, 0)
  const tmpRight = new THREE.Vector3()
  const tmpUpv = new THREE.Vector3()
  let aliveCount = 0
  let cursor = 0

  function spawn(kind, x, y, z, vx, vy, vz, opts = {}) {
    let slot = null
    for (let i = 0; i < MAX; i++) {
      const idx = (cursor + i) % MAX
      if (!list[idx].alive) {
        slot = list[idx]
        cursor = (idx + 1) % MAX
        break
      }
    }
    if (!slot) {
      slot = list[cursor]
      cursor = (cursor + 1) % MAX
    }
    slot.alive = true
    slot.kind = kind
    slot.x = x; slot.y = y; slot.z = z
    slot.vx = vx; slot.vy = vy; slot.vz = vz
    slot.g = opts.gravity ?? 0
    slot.damage = opts.damage ?? 8
    slot.splash = opts.splash ?? 0
    slot.life = opts.life ?? 2.4
    slot.engine = Boolean(opts.engine)
    slot.radius = opts.radius ?? 0.16
    slot.len = opts.stretch ?? 2.2
    return slot
  }

  function kill(slot) {
    slot.alive = false
  }

  function writeMatrix(index, slot) {
    const o = index * 16
    tmpDir.set(slot.vx, slot.vy, slot.vz)
    const speed = tmpDir.length()
    if (speed > 1e-4) tmpDir.multiplyScalar(1 / speed)
    else tmpDir.set(0, 0, -1)
    tmpRight.crossVectors(tmpDir, tmpUp)
    if (tmpRight.lengthSq() < 1e-6) tmpRight.set(1, 0, 0)
    tmpRight.normalize()
    tmpUpv.crossVectors(tmpRight, tmpDir).normalize()
    const r = slot.radius
    const l = r * slot.len
    arr[o] = tmpRight.x * r; arr[o + 1] = tmpRight.y * r; arr[o + 2] = tmpRight.z * r; arr[o + 3] = 0
    arr[o + 4] = tmpUpv.x * r; arr[o + 5] = tmpUpv.y * r; arr[o + 6] = tmpUpv.z * r; arr[o + 7] = 0
    arr[o + 8] = tmpDir.x * l; arr[o + 9] = tmpDir.y * l; arr[o + 10] = tmpDir.z * l; arr[o + 11] = 0
    arr[o + 12] = slot.x; arr[o + 13] = slot.y; arr[o + 14] = slot.z; arr[o + 15] = 1
  }

  function clearMatrix(index) {
    const o = index * 16
    for (let k = 0; k < 12; k++) arr[o + k] = 0
    arr[o + 12] = 0
    arr[o + 13] = -999
    arr[o + 14] = 0
    arr[o + 15] = 1
  }

  function update(dt, playerPos, playerHeight) {
    const pcx = playerPos.x
    const pcy = playerPos.y + playerHeight * 0.5
    const pcz = playerPos.z
    let alive = 0
    let dirty = false

    for (let i = 0; i < MAX; i++) {
      const s = list[i]
      if (!s.alive) continue
      dirty = true
      s.life -= dt
      s.vy -= s.g * dt
      const speed = Math.hypot(s.vx, s.vy, s.vz)
      const step = speed * dt
      let hitPlayer = false
      let impact = false
      let ix = 0
      let iy = 0
      let iz = 0

      if (step > 1e-5) {
        const dx = s.vx / speed
        const dy = s.vy / speed
        const dz = s.vz / speed
        const t = world.raycast(s.x, s.y, s.z, dx, dy, dz, step + s.radius, hit)
        if (t >= 0) {
          impact = true
          ix = s.x + dx * t
          iy = s.y + dy * t
          iz = s.z + dz * t
        }
        const travel = impact ? t : step
        const nx = s.x + dx * travel
        const ny = s.y + dy * travel
        const nz = s.z + dz * travel
        // 玩家胶囊判定（终点 + 中点）
        for (let k = 0; k < 2 && !hitPlayer; k++) {
          const f = k === 0 ? 1 : 0.5
          const qx = s.x + (nx - s.x) * f
          const qy = s.y + (ny - s.y) * f
          const qz = s.z + (nz - s.z) * f
          const ddx = qx - pcx
          const ddy = qy - pcy
          const ddz = qz - pcz
          const reach = 0.55 + s.radius
          if (ddx * ddx + ddz * ddz < reach * reach && Math.abs(ddy) < playerHeight * 0.5 + 0.25) hitPlayer = true
        }
        s.x = nx
        s.y = ny
        s.z = nz
      }

      if (hitPlayer) {
        onPlayerHit(s.damage, s)
        vfx?.onImpact?.({ position: { x: s.x, y: s.y, z: s.z }, normal: { x: 0, y: 1, z: 0 }, surface: 'energy' })
        kill(s)
        clearMatrix(i)
        continue
      }

      if (impact) {
        if (s.splash > 0) {
          const d = Math.hypot(ix - pcx, iy - pcy, iz - pcz)
          if (d < s.splash) {
            const falloff = 1 - 0.6 * (d / s.splash)
            onPlayerHit(s.damage * falloff, s)
          }
        }
        if (s.engine) {
          const ex = ix - ENGINE.center[0]
          const ez = iz - ENGINE.center[2]
          if (ex * ex + ez * ez < 49) onEngineHit(s.damage)
        }
        vfx?.onImpact?.({ position: { x: ix, y: iy, z: iz }, normal: { x: hit.nx, y: hit.ny, z: hit.nz }, surface: 'energy', scale: s.splash > 0 ? 1.6 : 0.9 })
        kill(s)
        clearMatrix(i)
        continue
      }

      if (s.life <= 0 || s.y < -2) {
        kill(s)
        clearMatrix(i)
        continue
      }

      writeMatrix(i, s)
      alive++
    }

    if (dirty) mesh.instanceMatrix.needsUpdate = true
    aliveCount = alive

    // ---- 光束
    if (beamState.active) {
      const b = beamState
      const len = Math.max(0.5, b.length)
      beam.position.set(b.ox + b.dx * len * 0.5, b.oy + b.dy * len * 0.5, b.oz + b.dz * len * 0.5)
      tmpDir.set(b.dx, b.dy, b.dz)
      beam.quaternion.setFromUnitVectors(tmpUpv.set(0, 0, 1), tmpDir)
      beam.scale.set(b.width, b.width, len)
      beam.visible = true
      // 玩家到光束线段距离
      const px = pcx - b.ox
      const py = pcy - b.oy
      const pz = pcz - b.oz
      const along = Math.max(0, Math.min(len, px * b.dx + py * b.dy + pz * b.dz))
      const cx = b.ox + b.dx * along - pcx
      const cy = b.oy + b.dy * along - pcy
      const cz = b.oz + b.dz * along - pcz
      if (cx * cx + cy * cy + cz * cz < 0.75 * 0.75) onPlayerHit(b.dps * dt, null)
    } else if (beam.visible) {
      beam.visible = false
    }
  }

  return {
    spawn,
    update,
    setBeam(state) {
      if (!state || !state.active) {
        beamState.active = false
        return
      }
      beamState.active = true
      beamState.ox = state.ox
      beamState.oy = state.oy
      beamState.oz = state.oz
      beamState.dx = state.dx
      beamState.dy = state.dy
      beamState.dz = state.dz
      beamState.length = state.length
      beamState.dps = state.dps
      beamState.width = state.width ?? 0.2
    },
    getBeamState: () => beamState,
    aliveCount: () => aliveCount,
    reset() {
      for (let i = 0; i < MAX; i++) {
        list[i].alive = false
        clearMatrix(i)
      }
      mesh.instanceMatrix.needsUpdate = true
      beamState.active = false
      beam.visible = false
      aliveCount = 0
    },
    dispose() {
      scene.remove(mesh)
      scene.remove(beam)
      geo.dispose()
      mat.dispose()
      beamGeo.dispose()
      beamMat.dispose()
    }
  }
}
