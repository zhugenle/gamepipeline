/**
 * S04 Scene Kit — reusable placement / instancing / material-tuning helpers (Knowledge render mode).
 *
 * - `tuneAssetMaterials()` applies the S01 art-bible material quota scalars (metalness / roughness) on top of
 *   the GLB ORM textures, and tags `userData.surface` so the Knowledge `render.detail.wear` shader activates.
 * - `instanceAsset()` turns a loaded GLB scene into one `InstancedMesh` per sub-mesh (zero per-instance draw calls).
 * - `hardBox()` / `hardCylinder()` build procedural hard-surface geometry carrying `detailShape` so BOTH the
 *   BVH shader bevel and the edge-wear shader treat them as real bevelled hard surfaces.
 */

import * as THREE from 'three'

export function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** S01 art_bible.material_quota_plan slots (metalness / roughness scalars applied on top of ORM maps). */
export const MATERIAL_SLOTS = {
  rusty_steel_plate: { metalness: 0.62, roughness: 0.48, surface: 'metal' },
  oil_stained_deck: { metalness: 0.52, roughness: 0.16, surface: 'metal' },
  chrome_exhaust: { metalness: 1.0, roughness: 0.1, surface: 'metal' },
  painted_scrap_metal: { metalness: 0.55, roughness: 0.4, surface: 'paint' },
  dark_oil_rubber: { metalness: 0.0, roughness: 0.46, surface: 'rubber' },
  sand_ground: { metalness: 0.0, roughness: 0.86, surface: 'sand' },
  concrete_bunker: { metalness: 0.0, roughness: 0.78, surface: 'concrete' },
  canvas_tarp: { metalness: 0.0, roughness: 0.9, surface: 'canvas' }
}

/**
 * Applies the art-bible slot scalars to every PBR material of a loaded GLB and tags the wear shape.
 * `wear` = false disables the edge-wear shader for complex silhouettes (truss towers, vehicles)
 * where a single bounding-box edge field would read as a fake frame around the whole model.
 */
export function tuneAssetMaterials(root, slot, { wear = true, wearKind = 1 } = {}) {
  const resolveSlot = typeof slot === 'function' ? slot : () => slot
  let materialIndex = 0
  root.traverse(node => {
    if (!node.isMesh) return
    const geo = node.geometry
    if (geo && !geo.userData.detailShape) {
      geo.computeBoundingBox()
      const size = geo.boundingBox.getSize(new THREE.Vector3())
      const center = geo.boundingBox.getCenter(new THREE.Vector3())
      geo.userData.detailShape = [size.x * 0.5, size.y * 0.5, size.z * 0.5, wear ? wearKind : 0]
      // The wear shader measures rim distance from the bbox CENTRE, so non-centred GLB sub-meshes need it.
      geo.userData.detailCenter = [center.x, center.y, center.z]
      geo.userData.surface_kind = 'hard_surface'
    } else if (geo && Array.isArray(geo.userData.detailShape) && !wear) {
      geo.userData.detailShape = [geo.userData.detailShape[0], geo.userData.detailShape[1], geo.userData.detailShape[2], 0]
    }
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    for (const m of mats) {
      const index = materialIndex++
      if (!m || !m.isMeshStandardMaterial) continue
      const s = MATERIAL_SLOTS[resolveSlot(m, index)] || MATERIAL_SLOTS.rusty_steel_plate
      const hasOrm = Boolean(m.roughnessMap || m.metalnessMap)
      if (hasOrm) {
        m.metalness = s.metalness
        m.roughness = s.roughness
      }
      if (!m.userData.surface) m.userData.surface = s.surface
      if (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.01) {
        m.userData.surface = 'lamp'
        m.toneMapped = true
      }
      m.needsUpdate = true
    }
  })
  return root
}

/**
 * Deep-clones a loaded GLB scene with FRESH material instances (geometries stay shared, so `detailShape`
 * tags survive). Used when the same asset must appear with two different art-bible slot scalars.
 */
export function cloneWithFreshMaterials(root) {
  const copy = root.clone(true)
  const map = new Map()
  const swap = m => {
    if (!m) return m
    if (!map.has(m)) map.set(m, m.clone())
    return map.get(m)
  }
  copy.traverse(n => {
    if (!n.isMesh) return
    n.material = Array.isArray(n.material) ? n.material.map(swap) : swap(n.material)
  })
  return copy
}

/** Unit box for InstancedMesh hard-surface dressing (bevel + wear both scale per instance). */
export function unitHardBox(kind = 1) {
  return hardBox(1, 1, 1, kind)
}

/** Instance matrices for `count` unit boxes from a list of { x, y, z, sx, sy, sz, ry, rx, rz }. */
export function boxMatrices(list) {
  return list.map(b => makeMatrix({ x: b.x, y: b.y, z: b.z, ry: b.ry || 0, rx: b.rx || 0, rz: b.rz || 0, sx: b.sx, sy: b.sy, sz: b.sz }))
}

/** Builds one InstancedMesh per material variant, keyed by `variantOf(item)` (defaults to `item.variant`). */
export function instancedBoxes(variants, list, name = 'boxes', variantOf = item => item.variant) {
  const group = new THREE.Group()
  group.name = name
  const buckets = new Map()
  for (const item of list) {
    const key = variantOf(item)
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(item)
  }
  const geometry = unitHardBox(1)
  for (const [key, items] of buckets) {
    const material = variants[key]
    if (!material) continue
    const inst = new THREE.InstancedMesh(geometry, material, items.length)
    inst.name = `${name}::${key}`
    const mats = boxMatrices(items)
    for (let i = 0; i < mats.length; i++) inst.setMatrixAt(i, mats[i])
    inst.instanceMatrix.needsUpdate = true
    inst.castShadow = true
    inst.receiveShadow = true
    inst.userData.surface = material.userData?.surface || 'metal'
    group.add(inst)
  }
  return group
}

/**
 * Ramp matrix for a `arch_catwalk_segment`-style module whose walkable deck top sits at `deckLocalY`
 * above its local origin and whose length runs along local +X.
 */
export function rampMatrix(from, to, { width = 2.08, moduleLength = 6, moduleWidth = 2.08, deckLocalY = 0.25 } = {}) {
  const a = new THREE.Vector3().fromArray(from)
  const b = new THREE.Vector3().fromArray(to)
  const dir = b.clone().sub(a)
  const len = dir.length()
  dir.normalize()
  const up = new THREE.Vector3(0, 1, 0)
  const zAxis = new THREE.Vector3().crossVectors(dir, up).normalize()
  const yAxis = new THREE.Vector3().crossVectors(zAxis, dir).normalize()
  const basis = new THREE.Matrix4().makeBasis(dir, yAxis, zAxis)
  const quat = new THREE.Quaternion().setFromRotationMatrix(basis)
  const pos = a.clone().addScaledVector(dir, len * 0.5).addScaledVector(yAxis, -deckLocalY)
  const scale = new THREE.Vector3(len / moduleLength, 1, width / moduleWidth)
  return new THREE.Matrix4().compose(pos, quat, scale)
}

/** Splits a long ramp into `<= maxSegment` module instances and returns their matrices. */
export function rampMatrices(from, to, opts = {}) {
  const a = new THREE.Vector3().fromArray(from)
  const b = new THREE.Vector3().fromArray(to)
  const len = a.distanceTo(b)
  const maxSegment = opts.maxSegment ?? 6.4
  const n = Math.max(1, Math.ceil(len / maxSegment))
  const out = []
  for (let i = 0; i < n; i++) {
    const p0 = a.clone().lerp(b, i / n)
    const p1 = a.clone().lerp(b, (i + 1) / n)
    out.push(rampMatrix(p0.toArray(), p1.toArray(), opts))
  }
  return out
}

export function setShadowFlags(root, { cast = true, receive = true } = {}) {
  root.traverse(node => {
    if (!node.isMesh) return
    node.castShadow = cast
    node.receiveShadow = receive
  })
  return root
}

/** Clones a loaded GLB scene into a placed, shadow-enabled Object3D. */
export function placeAsset(gltf, { x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1, sx = null, sy = null, sz = null } = {}) {
  const root = gltf.scene.clone(true)
  root.position.set(x, y, z)
  root.rotation.set(rx, ry, rz, 'YXZ')
  root.scale.set(sx ?? s, sy ?? s, sz ?? s)
  return setShadowFlags(root)
}

const _m = new THREE.Matrix4()
const _q = new THREE.Quaternion()
const _e = new THREE.Euler()
const _p = new THREE.Vector3()
const _s = new THREE.Vector3()

export function makeMatrix({ x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1, sx = null, sy = null, sz = null } = {}) {
  _e.set(rx, ry, rz, 'YXZ')
  _q.setFromEuler(_e)
  _p.set(x, y, z)
  _s.set(sx ?? s, sy ?? s, sz ?? s)
  return new THREE.Matrix4().compose(_p, _q, _s)
}

/** Builds one InstancedMesh per sub-mesh of `source` (shared geometry + material => single draw call each). */
export function instanceAsset(source, matrices, { cast = true, receive = true, name = '' } = {}) {
  source.updateMatrixWorld(true)
  const group = new THREE.Group()
  group.name = name
  const meshes = []
  source.traverse(n => {
    if (n.isMesh) meshes.push(n)
  })
  for (const src of meshes) {
    const inst = new THREE.InstancedMesh(src.geometry, src.material, matrices.length)
    for (let i = 0; i < matrices.length; i++) {
      _m.multiplyMatrices(matrices[i], src.matrixWorld)
      inst.setMatrixAt(i, _m)
    }
    inst.instanceMatrix.needsUpdate = true
    inst.castShadow = cast
    inst.receiveShadow = receive
    inst.userData = { ...(src.userData || {}) }
    inst.name = `${name || src.name || 'inst'}`
    group.add(inst)
  }
  return group
}

/** Procedural bevelled hard-surface box (real geometry + detailShape for shader bevel & edge wear). */
export function hardBox(w, h, d, kind = 1) {
  const geo = new THREE.BoxGeometry(w, h, d)
  geo.userData.detailShape = [w * 0.5, h * 0.5, d * 0.5, kind]
  geo.userData.surface_kind = 'hard_surface'
  return geo
}

export function hardCylinder(rTop, rBottom, h, radial = 16, kind = 1) {
  const geo = new THREE.CylinderGeometry(rTop, rBottom, h, radial, 1, false)
  geo.userData.detailShape = [Math.max(rTop, rBottom), h * 0.5, Math.max(rTop, rBottom), kind]
  geo.userData.surface_kind = 'hard_surface'
  return geo
}

/** Orients `obj` so its local +X runs from `from` to `to` (used for ramps / bridges built from catwalk modules). */
export function orientAlongX(obj, from, to, { roll = 0 } = {}) {
  const a = new THREE.Vector3().fromArray(from)
  const b = new THREE.Vector3().fromArray(to)
  const dir = b.clone().sub(a)
  const len = dir.length()
  dir.normalize()
  const up = new THREE.Vector3(0, 1, 0)
  const zAxis = new THREE.Vector3().crossVectors(dir, up).normalize()
  const yAxis = new THREE.Vector3().crossVectors(zAxis, dir).normalize()
  const basis = new THREE.Matrix4().makeBasis(dir, yAxis, zAxis)
  obj.quaternion.setFromRotationMatrix(basis)
  if (roll) obj.rotateX(roll)
  obj.position.copy(a).addScaledVector(dir, len * 0.5)
  return len
}

/** Canvas-2D decal texture helper (faction graffiti / factory plates / hazard placards). */
export function makeDecalTexture(w, h, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  draw(ctx, w, h)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 16
  tex.needsUpdate = true
  return tex
}
