/**
 * S08 · Analytic Collision World (capsule resolve + walkable surfaces + projectile rays)
 *
 * Sources (design/level_layout.json + assets/asset_audit.json#collision_alignment):
 * 1. collision.glb node AABBs (walls / P1-P4 decks / tourbillon / crown gate) — loaded by main.js.
 * 2. level.shotBoxes — every S01/S04 placed prop (cover clusters, pillars, lamps, beacons) as
 *    yaw-oriented boxes, so the player collides with exactly what stops bullets.
 * 3. collision_alignment missing colliders rebuilt here: the three ramps (RP1-RP3), the west
 *    platform step pillars (K13: 1.2 m / 2.4 m) and the four rib-arch feet.
 *
 * Everything is plain-number math on preallocated records: the fixed-step loop allocates nothing.
 */

import * as THREE from 'three'

export function createCollisionWorld({
  layout = {},
  floorY = 0,
  caseRadius = 26.6,
  glbBoxes = [],
  shotBoxes = [],
  levelColliders = []
} = {}) {
  /** @type {Array<object>} yaw-oriented solids */
  const solids = []
  /** @type {Array<object>} walkable sloped decks */
  const ramps = []

  const pushSolid = (cx, cy, cz, hx, hy, hz, cos, sin, opts = {}) => {
    const solid = {
      cx,
      cy,
      cz,
      hx,
      hy,
      hz,
      cos,
      sin,
      minY: cy - hy,
      maxY: cy + hy,
      walkable: opts.walkable !== false,
      surface: opts.surface || 'metal',
      kind: opts.kind || 'prop',
      bound: Math.hypot(hx, hz)
    }
    solids.push(solid)
    return solid
  }

  // ---- 1. collision.glb node AABBs (axis aligned) -------------------------------------------
  for (const box of glbBoxes) {
    if (!box || box.isEmpty?.()) continue
    const size = box.getSize(_size)
    const center = box.getCenter(_center)
    const label = String(box.name || box.userData?.node || '')
    const kind = /wall/.test(label) ? 'wall' : /tourbillon/.test(label) ? 'landmark' : 'structure'
    pushSolid(center.x, center.y, center.z, size.x * 0.5, size.y * 0.5, size.z * 0.5, 1, 0, { kind, surface: 'metal' })
  }
  for (const box of levelColliders) {
    if (!box || box.isEmpty?.()) continue
    const size = box.getSize(_size)
    const center = box.getCenter(_center)
    pushSolid(center.x, center.y, center.z, size.x * 0.5, size.y * 0.5, size.z * 0.5, 1, 0, { kind: 'deck', surface: 'metal' })
  }

  // ---- 2. S04 placed props (yaw-oriented shot boxes) ---------------------------------------
  for (const box of shotBoxes) {
    if (!box || !(box.hx > 0) || !(box.hy > 0)) continue
    pushSolid(box.cx, box.cy, box.cz, box.hx, box.hy, box.hz, box.cos ?? 1, box.sin ?? 0, {
      kind: 'prop',
      surface: box.surface || 'metal'
    })
  }

  // ---- 3. collision_alignment rebuilds ------------------------------------------------------
  // 3a. west platform step pillars (K13): exact 1.2 m / 2.4 m tops so P1 (3.6 m) stays climbable.
  for (const cluster of layout.cover_clusters || []) {
    for (const item of cluster.items || []) {
      if (item.asset_id !== 'arch_bearing_pillar') continue
      const type = String(item.cover_type || '')
      if (!type.startsWith('step_')) continue
      const height = Number(item.target_height_m) || Number(type.replace(/[^0-9.]/g, '')) || 1.2
      const [px, , pz] = item.position
      // Footprint from the nearest authored prop box so the step matches the rendered pillar.
      let hx = 0.5
      let hz = 0.5
      let cos = 1
      let sin = 0
      let best = Infinity
      for (const solid of solids) {
        if (solid.kind !== 'prop') continue
        const d = Math.hypot(solid.cx - px, solid.cz - pz)
        if (d < best && d < 1.5) {
          best = d
          hx = Math.max(0.35, solid.hx)
          hz = Math.max(0.35, solid.hz)
          cos = solid.cos
          sin = solid.sin
        }
      }
      pushSolid(px, floorY + height * 0.5, pz, hx, height * 0.5, hz, cos, sin, { kind: 'step', surface: 'metal' })
    }
  }

  // 3b. rib-arch feet (gateway arches): two thin solids per arch, the 8.4 m opening stays free.
  for (const entry of layout.macro_layer?.overhead || []) {
    if (entry.asset_id !== 'arch_mainspring_rib_arch' || entry.variant !== 'gateway_arch') continue
    const yaw = ((Number(entry.rotation_y) || 0) * Math.PI) / 180
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    const halfSpan = (entry.size?.[0] || 10.7) * 0.5
    const halfDepth = (entry.size?.[2] || 2.3) * 0.5
    for (const side of [-1, 1]) {
      const lx = side * (halfSpan - 0.4)
      const wx = entry.position[0] + lx * cos
      const wz = entry.position[2] - lx * sin
      pushSolid(wx, floorY + 1.6, wz, 0.4, 1.6, halfDepth * 0.8, cos, sin, { kind: 'arch', walkable: false, surface: 'metal' })
    }
  }

  // 3c. ramps RP1-RP3: analytic walkable slope + thin blocking slabs (side / underside).
  for (const ramp of layout.ramps || []) {
    const ax = ramp.start[0]
    const ay = ramp.start[1]
    const az = ramp.start[2]
    const bx = ramp.end[0]
    const by = ramp.end[1]
    const bz = ramp.end[2]
    const run = Math.hypot(bx - ax, bz - az)
    if (!(run > 0.01)) continue
    const dirX = (bx - ax) / run
    const dirZ = (bz - az) / run
    const half = (ramp.width_m || 2.3) * 0.5
    const yaw = Math.atan2(dirX, dirZ)
    ramps.push({ ax, ay, az, bx, by, bz, dirX, dirZ, run, half, rise: by - ay, id: ramp.id })
    const segments = Math.max(4, Math.ceil(run / 0.6))
    const segHalf = run / segments / 2 + 0.02
    const thickness = 0.42
    for (let i = 0; i < segments; i++) {
      const t = (i + 0.5) / segments
      const top = ay + (by - ay) * t
      pushSolid(ax + (bx - ax) * t, top - thickness * 0.5, az + (bz - az) * t, half, thickness * 0.5, segHalf, Math.cos(yaw), Math.sin(yaw), {
        kind: 'ramp',
        walkable: false,
        surface: 'metal'
      })
    }
  }

  /* ------------------------------------------------------------------ capsule resolve */

  /**
   * Pushes a vertical capsule (feet at pos.y) out of every solid that overlaps its body span.
   * Solids whose top is within stepUp above the feet are treated as walkable steps (no push).
   */
  function resolveCapsule(pos, radius, height, stepUp) {
    const feet = pos.y
    const bodyBottom = feet + stepUp
    const head = feet + height
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i]
      if (head <= s.minY || bodyBottom >= s.maxY) continue
      const dx = pos.x - s.cx
      const dz = pos.z - s.cz
      const reach = s.bound + radius
      if (dx * dx + dz * dz > reach * reach) continue
      const lx = dx * s.cos - dz * s.sin
      const lz = dx * s.sin + dz * s.cos
      const qx = lx < -s.hx ? -s.hx : lx > s.hx ? s.hx : lx
      const qz = lz < -s.hz ? -s.hz : lz > s.hz ? s.hz : lz
      let nx = lx - qx
      let nz = lz - qz
      const d2 = nx * nx + nz * nz
      if (d2 >= radius * radius) continue
      let push
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2)
        push = radius - d
        nx /= d
        nz /= d
      } else {
        const penX = s.hx - Math.abs(lx)
        const penZ = s.hz - Math.abs(lz)
        if (penX < penZ) {
          nx = lx >= 0 ? 1 : -1
          nz = 0
          push = penX + radius
        } else {
          nx = 0
          nz = lz >= 0 ? 1 : -1
          push = penZ + radius
        }
      }
      pos.x += (nx * s.cos + nz * s.sin) * push
      pos.z += (-nx * s.sin + nz * s.cos) * push
    }
  }

  /** Highest walkable surface under (x, z) that the feet can stand on / step up to. */
  function supportHeight(x, z, feetY, stepUp, radius = 0.3) {
    let best = floorY
    const limit = feetY + stepUp
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i]
      if (!s.walkable || s.maxY > limit || s.maxY <= best) continue
      const dx = x - s.cx
      const dz = z - s.cz
      const reach = s.bound + radius
      if (dx * dx + dz * dz > reach * reach) continue
      const lx = dx * s.cos - dz * s.sin
      const lz = dx * s.sin + dz * s.cos
      if (Math.abs(lx) <= s.hx + radius * 0.6 && Math.abs(lz) <= s.hz + radius * 0.6) best = s.maxY
    }
    for (let i = 0; i < ramps.length; i++) {
      const r = ramps[i]
      const dx = x - r.ax
      const dz = z - r.az
      const along = dx * r.dirX + dz * r.dirZ
      if (along < -radius || along > r.run + radius) continue
      const lateral = Math.abs(-dx * r.dirZ + dz * r.dirX)
      if (lateral > r.half + radius * 0.5) continue
      const t = along <= 0 ? 0 : along >= r.run ? 1 : along / r.run
      const h = r.ay + r.rise * t
      if (h > best && h <= limit) best = h
    }
    return best
  }

  /** Lowest solid underside above the feet at (x, z) — used for head bumps and mantle headroom. */
  function ceilingHeight(x, z, feetY, radius = 0.3) {
    let best = Infinity
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i]
      if (s.minY < feetY + 0.6 || s.minY >= best) continue
      const dx = x - s.cx
      const dz = z - s.cz
      const reach = s.bound + radius
      if (dx * dx + dz * dz > reach * reach) continue
      const lx = dx * s.cos - dz * s.sin
      const lz = dx * s.sin + dz * s.cos
      if (Math.abs(lx) <= s.hx + radius * 0.6 && Math.abs(lz) <= s.hz + radius * 0.6) best = s.minY
    }
    return best
  }

  /**
   * Highest ledge top at (x, z) inside (feetY + minUp, feetY + maxUp]; -Infinity when none.
   * Used by the mantle probe.
   */
  function ledgeHeight(x, z, feetY, minUp, maxUp, radius = 0.2) {
    let best = -Infinity
    const lo = feetY + minUp
    const hi = feetY + maxUp
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i]
      if (s.maxY <= lo || s.maxY > hi || s.maxY <= best) continue
      const dx = x - s.cx
      const dz = z - s.cz
      const reach = s.bound + radius
      if (dx * dx + dz * dz > reach * reach) continue
      const lx = dx * s.cos - dz * s.sin
      const lz = dx * s.sin + dz * s.cos
      if (Math.abs(lx) <= s.hx + radius && Math.abs(lz) <= s.hz + radius) best = s.maxY
    }
    return best
  }

  /** Keeps a capsule inside the circular watch case (inner wall surface = caseRadius). */
  function clampToArena(pos, radius) {
    const limit = caseRadius - radius
    const d2 = pos.x * pos.x + pos.z * pos.z
    if (d2 > limit * limit) {
      const d = Math.sqrt(d2)
      pos.x = (pos.x / d) * limit
      pos.z = (pos.z / d) * limit
      return true
    }
    return false
  }

  /* ------------------------------------------------------------------ rays */

  const _hit = { t: 0, nx: 0, ny: 1, nz: 0, surface: 'metal', kind: 'ground' }

  /**
   * Analytic ray against the ground plane and every solid.
   * Returns the shared hit record (t = distance) or null. The record is reused: copy what you need.
   */
  function raycast(ox, oy, oz, dx, dy, dz, maxDist) {
    let bestT = maxDist
    let found = false
    if (dy < -1e-6) {
      const t = (floorY - oy) / dy
      if (t >= 0 && t < bestT) {
        bestT = t
        found = true
        _hit.nx = 0
        _hit.ny = 1
        _hit.nz = 0
        _hit.surface = 'wet'
        _hit.kind = 'ground'
      }
    }
    for (let i = 0; i < solids.length; i++) {
      const s = solids[i]
      const px = ox - s.cx
      const pz = oz - s.cz
      // Cheap broadphase: skip solids whose bounding circle cannot be reached within bestT.
      const reach = s.bound + bestT
      if (px * px + pz * pz > reach * reach) continue
      const lox = px * s.cos - pz * s.sin
      const loz = px * s.sin + pz * s.cos
      const ldx = dx * s.cos - dz * s.sin
      const ldz = dx * s.sin + dz * s.cos
      const loy = oy - s.cy
      let tmin = 0
      let tmax = bestT
      let axis = -1
      let sign = 0
      // X slab
      if (Math.abs(ldx) < 1e-8) {
        if (lox < -s.hx || lox > s.hx) continue
      } else {
        let t1 = (-s.hx - lox) / ldx
        let t2 = (s.hx - lox) / ldx
        let sg = -1
        if (t1 > t2) {
          const tmp = t1
          t1 = t2
          t2 = tmp
          sg = 1
        }
        if (t1 > tmin) {
          tmin = t1
          axis = 0
          sign = sg
        }
        if (t2 < tmax) tmax = t2
        if (tmin > tmax) continue
      }
      // Y slab
      if (Math.abs(dy) < 1e-8) {
        if (loy < -s.hy || loy > s.hy) continue
      } else {
        let t1 = (-s.hy - loy) / dy
        let t2 = (s.hy - loy) / dy
        let sg = -1
        if (t1 > t2) {
          const tmp = t1
          t1 = t2
          t2 = tmp
          sg = 1
        }
        if (t1 > tmin) {
          tmin = t1
          axis = 1
          sign = sg
        }
        if (t2 < tmax) tmax = t2
        if (tmin > tmax) continue
      }
      // Z slab
      if (Math.abs(ldz) < 1e-8) {
        if (loz < -s.hz || loz > s.hz) continue
      } else {
        let t1 = (-s.hz - loz) / ldz
        let t2 = (s.hz - loz) / ldz
        let sg = -1
        if (t1 > t2) {
          const tmp = t1
          t1 = t2
          t2 = tmp
          sg = 1
        }
        if (t1 > tmin) {
          tmin = t1
          axis = 2
          sign = sg
        }
        if (t2 < tmax) tmax = t2
        if (tmin > tmax) continue
      }
      if (axis < 0 || tmin >= bestT) continue
      bestT = tmin
      found = true
      _hit.surface = s.surface
      _hit.kind = s.kind
      if (axis === 1) {
        _hit.nx = 0
        _hit.ny = sign
        _hit.nz = 0
      } else if (axis === 0) {
        _hit.nx = sign * s.cos
        _hit.ny = 0
        _hit.nz = -sign * s.sin
      } else {
        _hit.nx = sign * s.sin
        _hit.ny = 0
        _hit.nz = sign * s.cos
      }
    }
    if (!found) return null
    _hit.t = bestT
    return _hit
  }

  /** True when nothing solid blocks the segment a -> b. */
  function hasLineOfSight(ax, ay, az, bx, by, bz) {
    const dx = bx - ax
    const dy = by - ay
    const dz = bz - az
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (len < 1e-4) return true
    return raycast(ax, ay, az, dx / len, dy / len, dz / len, len - 0.05) === null
  }

  /** Ground height under a point (floor or any walkable top below maxY). */
  function groundBelow(x, z, fromY) {
    return supportHeight(x, z, fromY, 0, 0.2)
  }

  return {
    floorY,
    caseRadius,
    solids,
    ramps,
    resolveCapsule,
    supportHeight,
    ceilingHeight,
    ledgeHeight,
    clampToArena,
    raycast,
    hasLineOfSight,
    groundBelow,
    stats: () => ({ solids: solids.length, ramps: ramps.length })
  }
}

const _size = new THREE.Vector3()
const _center = new THREE.Vector3()
