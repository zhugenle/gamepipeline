/**
 * Analytic Collision World (S06) — single source of truth for player / enemy / ballistics collision.
 *
 * Built from `assets/models/collision.glb` (88 box-like meshes, 12 triangles each):
 *   - solid boxes (wall / pillar / cover / landmark / occluder)  -> analytic OBB circle push-out + slab ray test
 *   - box-like walk meshes (floor / platforms)                   -> same OBB path (floor never blocks, platforms block by height)
 *   - sheared walk meshes (ramps)                                -> exact triangle ray tests (top height + blocked probe)
 *
 * Zero per-frame heap allocations: every scratch vector / hit buffer is module-level.
 * NOTE: `THREE.Raycaster` ignores `visible`, so the invisible collision meshes ray-test correctly.
 */

import * as THREE from 'three'
import { createAssetLoader } from '../scene/asset_loader.js'

const ESCAPE_RADII = [0.18, 0.36, 0.6, 0.9, 1.3]
const ESCAPE_DIRS = 8

const _lv = { x: 0, y: 0, z: 0 }
const _ld = { x: 0, y: 0, z: 0 }
const _lo = { x: 0, y: 0, z: 0 }
const _origin = new THREE.Vector3()
const _down = new THREE.Vector3(0, -1, 0)
const _up = new THREE.Vector3(0, 1, 0)
const _n = new THREE.Vector3()
const _nm = new THREE.Matrix3()

function isAxisAlignedBox(geo) {
  const pos = geo.attributes.position
  if (!pos || !geo.boundingBox) return false
  const bb = geo.boundingBox
  const seen = new Set()
  let unique = 0
  let corners = 0
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const key = x.toFixed(4) + ',' + y.toFixed(4) + ',' + z.toFixed(4)
    if (seen.has(key)) continue
    seen.add(key)
    unique++
    const onX = Math.abs(x - bb.min.x) < 1e-4 || Math.abs(x - bb.max.x) < 1e-4
    const onY = Math.abs(y - bb.min.y) < 1e-4 || Math.abs(y - bb.max.y) < 1e-4
    const onZ = Math.abs(z - bb.min.z) < 1e-4 || Math.abs(z - bb.max.z) < 1e-4
    if (onX && onY && onZ) corners++
  }
  return unique === 8 && corners === 8
}

function rotInv(b, x, y, z, out) {
  const qx = b.ix
  const qy = b.iy
  const qz = b.iz
  const qw = b.iw
  const tx = 2 * (qy * z - qz * y)
  const ty = 2 * (qz * x - qx * z)
  const tz = 2 * (qx * y - qy * x)
  out.x = x + qw * tx + (qy * tz - qz * ty)
  out.y = y + qw * ty + (qz * tx - qx * tz)
  out.z = z + qw * tz + (qx * ty - qy * tx)
  return out
}

function rotFwd(b, x, y, z, out) {
  const qx = b.qx
  const qy = b.qy
  const qz = b.qz
  const qw = b.qw
  const tx = 2 * (qy * z - qz * y)
  const ty = 2 * (qz * x - qx * z)
  const tz = 2 * (qx * y - qy * x)
  out.x = x + qw * tx + (qy * tz - qz * ty)
  out.y = y + qw * ty + (qz * tx - qx * tz)
  out.z = z + qw * tz + (qx * ty - qy * tx)
  return out
}

export async function createWorldCollision({
  url = 'assets/models/collision.glb',
  bounds = [-20, -20, 20, 20],
  floorY = 0
} = {}) {
  const loader = createAssetLoader()
  const collision = await loader.loadCollisionWorld(url)
  const root = collision.root
  root.updateMatrixWorld(true)

  const walkMeshes = collision.walkMeshes.slice()
  const walkSet = new Set(walkMeshes)
  const all = []
  const solids = []
  const wedges = []

  const addMesh = mesh => {
    const geo = mesh.geometry
    if (!geo.boundingBox) geo.computeBoundingBox()
    const bb = geo.boundingBox
    const pos = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    const scl = new THREE.Vector3()
    mesh.matrixWorld.decompose(pos, quat, scl)
    const half = bb.getSize(new THREE.Vector3()).multiply(scl).multiplyScalar(0.5)
    const center = bb.getCenter(new THREE.Vector3()).multiply(scl).applyQuaternion(quat).add(pos)
    const rot = new THREE.Matrix4().makeRotationFromQuaternion(quat).elements
    const ex = Math.abs(rot[0]) * half.x + Math.abs(rot[4]) * half.y + Math.abs(rot[8]) * half.z
    const ey = Math.abs(rot[1]) * half.x + Math.abs(rot[5]) * half.y + Math.abs(rot[9]) * half.z
    const ez = Math.abs(rot[2]) * half.x + Math.abs(rot[6]) * half.y + Math.abs(rot[10]) * half.z
    const inv = quat.clone().invert()
    const walk = walkSet.has(mesh)
    const box = {
      name: mesh.name || '',
      mesh,
      walk,
      isBox: isAxisAlignedBox(geo),
      type: String(mesh.userData?.collider_type || (walk ? 'floor' : 'wall')),
      cx: center.x,
      cy: center.y,
      cz: center.z,
      hx: half.x,
      hy: half.y,
      hz: half.z,
      ix: inv.x,
      iy: inv.y,
      iz: inv.z,
      iw: inv.w,
      qx: quat.x,
      qy: quat.y,
      qz: quat.z,
      qw: quat.w,
      minX: center.x - ex,
      maxX: center.x + ex,
      minY: center.y - ey,
      maxY: center.y + ey,
      minZ: center.z - ez,
      maxZ: center.z + ez
    }
    all.push(box)
    if (box.isBox) solids.push(box)
    else wedges.push(box)
    return box
  }

  for (const mesh of collision.coverMeshes) addMesh(mesh)
  for (const mesh of walkMeshes) addMesh(mesh)

  const plinth = all.find(b => /plinth/i.test(b.name)) || null

  const raycaster = new THREE.Raycaster()
  const hitBuf = []

  function rayDown(x, yFrom, z, meshes, far) {
    _origin.set(x, yFrom, z)
    raycaster.set(_origin, _down)
    raycaster.near = 0
    raycaster.far = far
    hitBuf.length = 0
    if (meshes.length === 1) raycaster.intersectObject(meshes[0], false, hitBuf)
    else raycaster.intersectObjects(meshes, false, hitBuf)
    return hitBuf.length > 0 ? hitBuf[0] : null
  }

  function rayUp(x, yFrom, z, mesh, far) {
    _origin.set(x, yFrom, z)
    raycaster.set(_origin, _up)
    raycaster.near = 0
    raycaster.far = far
    hitBuf.length = 0
    raycaster.intersectObject(mesh, false, hitBuf)
    return hitBuf.length > 0 ? hitBuf[0] : null
  }

  /** Ground probe: fills out.{y, ny, hit} with the highest walkable surface at or below yFrom. */
  function groundAt(x, z, yFrom, out) {
    out.hit = false
    out.y = floorY
    out.ny = 1
    const hit = rayDown(x, yFrom, z, walkMeshes, Math.max(0.01, yFrom - floorY + 2))
    if (hit) {
      out.y = hit.point.y
      out.hit = true
      if (hit.face) {
        _nm.getNormalMatrix(hit.object.matrixWorld)
        _n.copy(hit.face.normal).applyMatrix3(_nm).normalize()
        out.ny = _n.y
      }
    }
    for (let i = 0; i < solids.length; i++) {
      const b = solids[i]
      if (b.maxY > yFrom + 0.05 || b.maxY <= out.y) continue
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue
      rotInv(b, x - b.cx, 0, z - b.cz, _lv)
      if (Math.abs(_lv.x) <= b.hx && Math.abs(_lv.z) <= b.hz) {
        out.y = b.maxY
        out.ny = 1
        out.hit = true
      }
    }
    return out
  }

  /** Cheap enemy-side ground height (floor / central plinth only — enemies never use ramps). */
  function groundHeight(x, z) {
    if (plinth && x >= plinth.minX && x <= plinth.maxX && z >= plinth.minZ && z <= plinth.maxZ) return plinth.maxY
    return floorY
  }

  function blockedByWedge(w, x, z, feet, head, stepHeight) {
    const top = rayDown(x, w.maxY + 0.5, z, [w.mesh], w.maxY - w.minY + 1.5)
    if (!top) return false
    if (top.point.y <= feet + stepHeight) return false
    const under = rayUp(x, feet + 0.05, z, w.mesh, Math.max(0.1, head - feet))
    return Boolean(under)
  }

  /** Horizontal circle resolution; mutates pos.x / pos.z and returns true when any contact happened. */
  function resolveCircle(pos, radius, height, stepHeight) {
    let collided = false
    const feet = pos.y
    const head = pos.y + height
    for (let i = 0; i < solids.length; i++) {
      const b = solids[i]
      if (b.maxY <= feet + stepHeight) continue
      if (b.minY >= head) continue
      if (pos.x < b.minX - radius || pos.x > b.maxX + radius || pos.z < b.minZ - radius || pos.z > b.maxZ + radius) continue
      rotInv(b, pos.x - b.cx, 0, pos.z - b.cz, _lv)
      const lx = _lv.x
      const lz = _lv.z
      const cx = lx < -b.hx ? -b.hx : lx > b.hx ? b.hx : lx
      const cz = lz < -b.hz ? -b.hz : lz > b.hz ? b.hz : lz
      const dx = lx - cx
      const dz = lz - cz
      const d2 = dx * dx + dz * dz
      if (d2 >= radius * radius) continue
      let nlx = lx
      let nlz = lz
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2)
        const push = radius - d
        nlx = lx + (dx / d) * push
        nlz = lz + (dz / d) * push
      } else {
        const px = b.hx - Math.abs(lx)
        const pz = b.hz - Math.abs(lz)
        if (px < pz) nlx = (lx >= 0 ? 1 : -1) * (b.hx + radius)
        else nlz = (lz >= 0 ? 1 : -1) * (b.hz + radius)
      }
      rotFwd(b, nlx, 0, nlz, _lv)
      pos.x = _lv.x + b.cx
      pos.z = _lv.z + b.cz
      collided = true
    }
    for (let i = 0; i < wedges.length; i++) {
      const w = wedges[i]
      if (w.minY >= head) continue
      if (pos.x < w.minX - radius || pos.x > w.maxX + radius || pos.z < w.minZ - radius || pos.z > w.maxZ + radius) continue
      if (!blockedByWedge(w, pos.x, pos.z, feet, head, stepHeight)) continue
      collided = true
      let escaped = false
      for (let r = 0; r < ESCAPE_RADII.length && !escaped; r++) {
        for (let k = 0; k < ESCAPE_DIRS; k++) {
          const ang = (k / ESCAPE_DIRS) * Math.PI * 2
          const tx = pos.x + Math.cos(ang) * ESCAPE_RADII[r]
          const tz = pos.z + Math.sin(ang) * ESCAPE_RADII[r]
          if (!blockedByWedge(w, tx, tz, feet, head, stepHeight)) {
            pos.x = tx
            pos.z = tz
            escaped = true
            break
          }
        }
      }
    }
    return collided
  }

  function rayBox(b, ox, oy, oz, dx, dy, dz, maxT, out) {
    rotInv(b, ox - b.cx, oy - b.cy, oz - b.cz, _lo)
    rotInv(b, dx, dy, dz, _ld)
    let tmin = 0
    let tmax = maxT
    let axis = -1
    let sign = 0
    if (Math.abs(_ld.x) < 1e-9) {
      if (_lo.x < -b.hx || _lo.x > b.hx) return -1
    } else {
      let t1 = (-b.hx - _lo.x) / _ld.x
      let t2 = (b.hx - _lo.x) / _ld.x
      let s = -1
      if (t1 > t2) {
        const tmp = t1
        t1 = t2
        t2 = tmp
        s = 1
      }
      if (t1 > tmin) {
        tmin = t1
        axis = 0
        sign = s
      }
      if (t2 < tmax) tmax = t2
      if (tmin > tmax) return -1
    }
    if (Math.abs(_ld.y) < 1e-9) {
      if (_lo.y < -b.hy || _lo.y > b.hy) return -1
    } else {
      let t1 = (-b.hy - _lo.y) / _ld.y
      let t2 = (b.hy - _lo.y) / _ld.y
      let s = -1
      if (t1 > t2) {
        const tmp = t1
        t1 = t2
        t2 = tmp
        s = 1
      }
      if (t1 > tmin) {
        tmin = t1
        axis = 1
        sign = s
      }
      if (t2 < tmax) tmax = t2
      if (tmin > tmax) return -1
    }
    if (Math.abs(_ld.z) < 1e-9) {
      if (_lo.z < -b.hz || _lo.z > b.hz) return -1
    } else {
      let t1 = (-b.hz - _lo.z) / _ld.z
      let t2 = (b.hz - _lo.z) / _ld.z
      let s = -1
      if (t1 > t2) {
        const tmp = t1
        t1 = t2
        t2 = tmp
        s = 1
      }
      if (t1 > tmin) {
        tmin = t1
        axis = 2
        sign = s
      }
      if (t2 < tmax) tmax = t2
      if (tmin > tmax) return -1
    }
    if (axis < 0) return -1
    if (out) {
      const lnx = axis === 0 ? sign : 0
      const lny = axis === 1 ? sign : 0
      const lnz = axis === 2 ? sign : 0
      rotFwd(b, lnx, lny, lnz, _lv)
      out.nx = _lv.x
      out.ny = _lv.y
      out.nz = _lv.z
    }
    return tmin
  }

  /**
   * World ray test (ballistics / line of sight). Fills out.{hit, distance, nx, ny, nz, surface}.
   * Returns true when something was hit closer than maxDist.
   */
  function raycast(origin, dir, maxDist, out) {
    out.hit = false
    out.distance = maxDist
    out.nx = 0
    out.ny = 1
    out.nz = 0
    out.surface = 'metal'
    const ox = origin.x
    const oy = origin.y
    const oz = origin.z
    const dx = dir.x
    const dy = dir.y
    const dz = dir.z
    for (let i = 0; i < all.length; i++) {
      const b = all[i]
      if (b.walk && !b.isBox) continue
      const t = rayBox(b, ox, oy, oz, dx, dy, dz, out.distance, out)
      if (t >= 0 && t < out.distance) {
        out.distance = t
        out.hit = true
        out.surface = b.type === 'cover_half' || b.type === 'cover_full' ? 'metal' : 'metal'
      }
    }
    raycaster.set(origin, dir)
    raycaster.near = 0
    raycaster.far = out.distance
    hitBuf.length = 0
    raycaster.intersectObjects(walkMeshes, false, hitBuf)
    if (hitBuf.length > 0) {
      const h = hitBuf[0]
      if (h.distance < out.distance) {
        out.distance = h.distance
        out.hit = true
        out.surface = 'metal'
        if (h.face) {
          _nm.getNormalMatrix(h.object.matrixWorld)
          _n.copy(h.face.normal).applyMatrix3(_nm).normalize()
          out.nx = _n.x
          out.ny = _n.y
          out.nz = _n.z
        }
      }
    }
    if (out.hit) {
      out.px = ox + dx * out.distance
      out.py = oy + dy * out.distance
      out.pz = oz + dz * out.distance
    }
    return out.hit
  }

  /** True when the segment a->b is blocked by solid geometry (used for AI line of sight). */
  function segmentBlocked(ax, ay, az, bx, by, bz) {
    const dx = bx - ax
    const dy = by - ay
    const dz = bz - az
    const len = Math.hypot(dx, dy, dz)
    if (len < 0.05) return false
    _origin.set(ax, ay, az)
    _n.set(dx / len, dy / len, dz / len)
    raycaster.set(_origin, _n)
    raycaster.near = 0
    raycaster.far = len - 0.25
    hitBuf.length = 0
    raycaster.intersectObjects(walkMeshes, false, hitBuf)
    if (hitBuf.length > 0) return true
    const dirTmp = _ld
    for (let i = 0; i < solids.length; i++) {
      const b = solids[i]
      const t = rayBox(b, ax, ay, az, _n.x, _n.y, _n.z, len - 0.25, null)
      if (t >= 0 && t < len - 0.25) return true
    }
    void dirTmp
    return false
  }

  return {
    bounds,
    floorY,
    boxes: all,
    solids,
    wedges,
    walkMeshes,
    plinth,
    groundAt,
    groundHeight,
    resolveCircle,
    raycast,
    segmentBlocked
  }
}
