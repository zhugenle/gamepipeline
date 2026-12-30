/**
 * Arena Kit — reusable geometry / material / texture helpers for the ISO-RING 07 scene (S04).
 * Pure three + three/addons. Zero private render SDK.
 */

import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

const _v = new THREE.Vector3()
const _m = new THREE.Matrix4()

const _channelMeanCache = new Map()

/** Mean (0..1) of a single RGBA channel of a texture image; 1 when the image cannot be sampled. */
function textureChannelMean(tex, channel) {
  if (!tex || !tex.image) return 1
  const key = tex.uuid + ':' + channel
  const cached = _channelMeanCache.get(key)
  if (cached !== undefined) return cached
  let mean = 1
  try {
    const img = tex.image
    const w = img.width || img.naturalWidth || 0
    const h = img.height || img.naturalHeight || 0
    if (img.data && w > 0 && h > 0) {
      const data = img.data
      const stride = Math.max(1, Math.round(data.length / (w * h)))
      const max = data instanceof Uint8Array || data instanceof Uint8ClampedArray ? 255 : 1
      let sum = 0
      let n = 0
      for (let i = channel; i < data.length; i += stride) {
        sum += data[i]
        n++
      }
      if (n > 0) mean = Math.min(1, Math.max(0, sum / n / max))
    } else if (w > 0 && h > 0 && typeof document !== 'undefined') {
      const size = 32
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      ctx.drawImage(img, 0, 0, size, size)
      const data = ctx.getImageData(0, 0, size, size).data
      let sum = 0
      for (let i = channel; i < data.length; i += 4) sum += data[i]
      mean = sum / (size * size) / 255
    }
  } catch {
    mean = 1
  }
  _channelMeanCache.set(key, mean)
  return mean
}

/** glTF-convention effective roughness = roughnessFactor * roughnessMap.G (what the shader actually uses). */
export function effectiveRoughness(mat) {
  const factor = Number.isFinite(mat?.roughness) ? mat.roughness : 1
  if (!mat?.roughnessMap) return factor
  return factor * textureChannelMean(mat.roughnessMap, 1)
}

/** glTF-convention effective metalness = metallicFactor * metalnessMap.B. */
export function effectiveMetalness(mat) {
  const factor = Number.isFinite(mat?.metalness) ? mat.metalness : 0
  if (!mat?.metalnessMap) return factor
  return factor * textureChannelMean(mat.metalnessMap, 2)
}

/** Surface-area weighted specular / metallic quota audit (matches pipeline thresholds). */
export function computeMaterialQuotas(scene, { specularRoughnessMax = 0.55, metallicMin = 0.5 } = {}) {
  let totalArea = 0
  let specularArea = 0
  let metallicArea = 0
  const breakdown = new Map()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const ab = new THREE.Vector3()
  const ac = new THREE.Vector3()
  const cross = new THREE.Vector3()
  const instMat = new THREE.Matrix4()
  const instScale = new THREE.Vector3()
  const dummyPos = new THREE.Vector3()
  const dummyQuat = new THREE.Quaternion()

  scene.updateMatrixWorld(true)
  scene.traverse(node => {
    if (!node.isMesh || !node.visible || node.userData?.prismShadow === false || node.userData?.shadowOptOut === true) return
    const geo = node.geometry
    const pos = geo?.attributes?.position
    if (!pos) return
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    const stdMats = mats.filter(m => m && m.isMeshStandardMaterial)
    if (!stdMats.length) return

    let meshArea = 0
    const idx = geo.index
    if (idx) {
      for (let i = 0; i < idx.count; i += 3) {
        a.fromBufferAttribute(pos, idx.getX(i)).applyMatrix4(node.matrixWorld)
        b.fromBufferAttribute(pos, idx.getX(i + 1)).applyMatrix4(node.matrixWorld)
        c.fromBufferAttribute(pos, idx.getX(i + 2)).applyMatrix4(node.matrixWorld)
        ab.subVectors(b, a)
        ac.subVectors(c, a)
        meshArea += cross.crossVectors(ab, ac).length() * 0.5
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        a.fromBufferAttribute(pos, i).applyMatrix4(node.matrixWorld)
        b.fromBufferAttribute(pos, i + 1).applyMatrix4(node.matrixWorld)
        c.fromBufferAttribute(pos, i + 2).applyMatrix4(node.matrixWorld)
        ab.subVectors(b, a)
        ac.subVectors(c, a)
        meshArea += cross.crossVectors(ab, ac).length() * 0.5
      }
    }

    let area = meshArea
    if (node.isInstancedMesh && node.count > 0) {
      let scaleSum = 0
      for (let k = 0; k < node.count; k++) {
        node.getMatrixAt(k, instMat)
        instMat.decompose(dummyPos, dummyQuat, instScale)
        const s = (Math.abs(instScale.x) + Math.abs(instScale.y) + Math.abs(instScale.z)) / 3
        scaleSum += s * s
      }
      area = meshArea * scaleSum
    }

    const mat = stdMats[0]
    totalArea += area
    const rough = effectiveRoughness(mat)
    const metal = effectiveMetalness(mat)
    if (rough <= specularRoughnessMax) specularArea += area
    if (metal >= metallicMin) metallicArea += area
    const key = mat.name || mat.uuid
    const entry = breakdown.get(key) || { name: key, area: 0, roughness: rough, metalness: metal, specular: rough <= specularRoughnessMax }
    entry.area += area
    breakdown.set(key, entry)
  })

  return {
    totalArea: Number(totalArea.toFixed(2)),
    specularRatio: totalArea > 0 ? Number((specularArea / totalArea).toFixed(4)) : 0,
    metallicRatio: totalArea > 0 ? Number((metallicArea / totalArea).toFixed(4)) : 0,
    breakdown: [...breakdown.values()]
      .sort((a, b) => b.area - a.area)
      .slice(0, 14)
      .map(e => ({ name: e.name, area: Number(e.area.toFixed(1)), roughness: Number(e.roughness.toFixed(3)), metalness: Number(e.metalness.toFixed(3)), specular: e.specular }))
  }
}

/** Canvas helper producing an sRGB texture. */
export function makeCanvasTexture(width, height, draw, { repeat = null, anisotropy = 8 } = {}) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  draw(ctx, width, height)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = anisotropy
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
    tex.repeat.set(repeat[0], repeat[1])
  }
  tex.needsUpdate = true
  return tex
}

function seeded(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** Cold cyan/violet nebula seen through the deep-space portholes. */
export function createNebulaTexture(seed = 7) {
  return makeCanvasTexture(512, 512, (ctx, w, h) => {
    const rnd = seeded(seed)
    ctx.fillStyle = '#03060c'
    ctx.fillRect(0, 0, w, h)
    ctx.globalCompositeOperation = 'lighter'
    const blobs = [
      ['rgba(57,230,216,0.55)', 5],
      ['rgba(74,168,255,0.5)', 6],
      ['rgba(148,88,255,0.42)', 5],
      ['rgba(255,120,200,0.22)', 3]
    ]
    for (const [color, count] of blobs) {
      for (let i = 0; i < count; i++) {
        const x = rnd() * w
        const y = rnd() * h
        const r = 60 + rnd() * 190
        const g = ctx.createRadialGradient(x, y, 0, x, y, r)
        g.addColorStop(0, color)
        g.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.fillStyle = g
        ctx.fillRect(0, 0, w, h)
      }
    }
    // dust lanes
    ctx.globalCompositeOperation = 'source-over'
    for (let i = 0; i < 14; i++) {
      const x = rnd() * w
      const y = rnd() * h
      const r = 40 + rnd() * 120
      const g = ctx.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, 'rgba(2,4,8,0.5)')
      g.addColorStop(1, 'rgba(2,4,8,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }
    // stars
    ctx.globalCompositeOperation = 'lighter'
    for (let i = 0; i < 520; i++) {
      const x = rnd() * w
      const y = rnd() * h
      const s = rnd() < 0.06 ? 2.2 : 0.6 + rnd() * 0.9
      ctx.fillStyle = rnd() < 0.25 ? '#bfe9ff' : '#ffffff'
      ctx.globalAlpha = 0.35 + rnd() * 0.65
      ctx.beginPath()
      ctx.arc(x, y, s, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
    // vignette so the porthole edge falls off
    const vg = ctx.createRadialGradient(w / 2, h / 2, w * 0.28, w / 2, h / 2, w * 0.52)
    vg.addColorStop(0, 'rgba(0,0,0,0)')
    vg.addColorStop(1, 'rgba(0,0,0,0.85)')
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = vg
    ctx.fillRect(0, 0, w, h)
  })
}

/** Soft round puff used by the cold miasma / dust layers. */
export function createSoftPuffTexture() {
  return makeCanvasTexture(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h)
    const rnd = seeded(91)
    for (let i = 0; i < 9; i++) {
      const x = w * (0.32 + rnd() * 0.36)
      const y = h * (0.32 + rnd() * 0.36)
      const r = w * (0.18 + rnd() * 0.2)
      const g = ctx.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, 'rgba(255,255,255,0.34)')
      g.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }
  })
}

/** Vertical gradient used by volumetric light shafts. */
export function createShaftTexture() {
  return makeCanvasTexture(32, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h)
    g.addColorStop(0, 'rgba(255,255,255,0.95)')
    g.addColorStop(0.35, 'rgba(255,255,255,0.42)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  })
}

/** Evacuation route arrow stencil painted on the deck. */
export function createArrowTexture() {
  return makeCanvasTexture(256, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.moveTo(w * 0.5, h * 0.06)
    ctx.lineTo(w * 0.94, h * 0.44)
    ctx.lineTo(w * 0.66, h * 0.44)
    ctx.lineTo(w * 0.66, h * 0.94)
    ctx.lineTo(w * 0.34, h * 0.94)
    ctx.lineTo(w * 0.34, h * 0.44)
    ctx.lineTo(w * 0.06, h * 0.44)
    ctx.closePath()
    ctx.fill()
    // worn paint breakup
    ctx.globalCompositeOperation = 'destination-out'
    const rnd = seeded(23)
    for (let i = 0; i < 420; i++) {
      ctx.globalAlpha = 0.25 + rnd() * 0.5
      ctx.beginPath()
      ctx.arc(rnd() * w, rnd() * h, 1 + rnd() * 5, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  })
}

/** Hazard chevron band. */
export function createHazardTexture() {
  return makeCanvasTexture(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#16181b'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#e8a020'
    for (let x = -h; x < w + h; x += 64) {
      ctx.beginPath()
      ctx.moveTo(x, h)
      ctx.lineTo(x + 32, h)
      ctx.lineTo(x + 32 + h, 0)
      ctx.lineTo(x + h, 0)
      ctx.closePath()
      ctx.fill()
    }
    ctx.globalCompositeOperation = 'destination-out'
    const rnd = seeded(55)
    for (let i = 0; i < 260; i++) {
      ctx.globalAlpha = 0.2 + rnd() * 0.5
      ctx.beginPath()
      ctx.arc(rnd() * w, rnd() * h, 1 + rnd() * 3.5, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }, { repeat: [1, 1] })
}

/** Stencilled bulkhead signage (ring section id / containment warning). */
export function createSignTexture(title, sub = '', accent = '#d8dee4') {
  return makeCanvasTexture(512, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = 'rgba(10,13,16,0.86)'
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = accent
    ctx.lineWidth = 6
    ctx.strokeRect(8, 8, w - 16, h - 16)
    ctx.fillStyle = accent
    ctx.font = '900 78px "Arial Black", Impact, sans-serif'
    ctx.textBaseline = 'middle'
    ctx.fillText(title, 28, h * 0.38)
    if (sub) {
      ctx.font = '700 34px Consolas, monospace'
      ctx.fillStyle = '#ffb23a'
      ctx.fillText(sub, 30, h * 0.74)
    }
    ctx.globalCompositeOperation = 'destination-out'
    const rnd = seeded(title.length * 13 + 5)
    for (let i = 0; i < 200; i++) {
      ctx.globalAlpha = 0.15 + rnd() * 0.4
      ctx.beginPath()
      ctx.arc(rnd() * w, rnd() * h, 1 + rnd() * 3, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  })
}

/** Organic biomass seal texture (dark root mass with fluorescent veins). */
export function createBiomassTexture(seed = 3) {
  return makeCanvasTexture(512, 512, (ctx, w, h) => {
    const rnd = seeded(seed)
    ctx.fillStyle = '#0a1512'
    ctx.fillRect(0, 0, w, h)
    for (let i = 0; i < 90; i++) {
      const x = rnd() * w
      const y = rnd() * h
      const r = 30 + rnd() * 90
      const g = ctx.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, `rgba(${20 + rnd() * 30 | 0},${48 + rnd() * 40 | 0},${36 + rnd() * 26 | 0},0.75)`)
      g.addColorStop(1, 'rgba(8,18,14,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }
    ctx.lineCap = 'round'
    for (let i = 0; i < 70; i++) {
      let x = rnd() * w
      let y = rnd() * h
      let ang = rnd() * Math.PI * 2
      const width = 2 + rnd() * 9
      const glow = rnd() < 0.3
      ctx.strokeStyle = glow ? 'rgba(124,255,90,0.85)' : 'rgba(26,52,40,0.95)'
      ctx.lineWidth = glow ? width * 0.45 : width
      ctx.beginPath()
      ctx.moveTo(x, y)
      for (let s = 0; s < 16; s++) {
        ang += (rnd() - 0.5) * 0.9
        x += Math.cos(ang) * 22
        y += Math.sin(ang) * 22
        ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
  })
}

/** Rounded (real geometry bevel) box helper. */
export function bevelBox(w, h, d, radius = 0.025, segments = 2) {
  const r = Math.max(0.004, Math.min(radius, Math.min(w, h, d) * 0.45))
  return new RoundedBoxGeometry(w, h, d, segments, r)
}

/**
 * Batch a multi-mesh GLB subtree into one InstancedMesh per source mesh.
 * matrices: THREE.Matrix4[] (instance transforms relative to the asset origin).
 */
export function instanceAsset(root, matrices, { castShadow = true, receiveShadow = true, name = 'instanced' } = {}) {
  root.updateMatrixWorld(true)
  const group = new THREE.Group()
  group.name = name
  const meshes = []
  root.traverse(n => {
    if (n.isMesh) meshes.push(n)
  })
  const tmp = new THREE.Matrix4()
  for (const srcMesh of meshes) {
    const inst = new THREE.InstancedMesh(srcMesh.geometry, srcMesh.material, matrices.length)
    for (let i = 0; i < matrices.length; i++) {
      tmp.multiplyMatrices(matrices[i], srcMesh.matrixWorld)
      inst.setMatrixAt(i, tmp)
    }
    inst.instanceMatrix.needsUpdate = true
    inst.castShadow = castShadow
    inst.receiveShadow = receiveShadow
    inst.userData.beveled = true
    inst.userData.surface = 'metal'
    inst.computeBoundingSphere()
    inst.computeBoundingBox()
    group.add(inst)
  }
  return group
}

/** World-space socket transforms for a batch of instance matrices. */
export function socketTransforms(root, socketName, matrices) {
  root.updateMatrixWorld(true)
  const socket = root.getObjectByName(socketName)
  if (!socket) return []
  const local = socket.matrixWorld.clone()
  const out = []
  const m = new THREE.Matrix4()
  for (const mat of matrices) {
    m.multiplyMatrices(mat, local)
    const pos = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    const scl = new THREE.Vector3()
    m.decompose(pos, quat, scl)
    out.push({ position: pos, quaternion: quat })
  }
  return out
}

/** Compose a placement matrix. */
export function place(x, y, z, rotY = 0, sx = 1, sy = 1, sz = 1, rotX = 0, rotZ = 0) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ'))
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz))
}

/** Basis for a sloped slab whose top surface runs from start to end. */
export function rampBasis(start, end) {
  const s = new THREE.Vector3(...start)
  const e = new THREE.Vector3(...end)
  const dir = e.clone().sub(s)
  const length = dir.length()
  const xAxis = dir.clone().normalize()
  const zAxis = new THREE.Vector3().crossVectors(xAxis, new THREE.Vector3(0, 1, 0))
  if (zAxis.lengthSq() < 1e-6) zAxis.set(0, 0, 1)
  zAxis.normalize()
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize()
  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis)
  const quat = new THREE.Quaternion().setFromRotationMatrix(basis)
  return { s, e, length, xAxis, yAxis, zAxis, quat, mid: s.clone().add(e).multiplyScalar(0.5) }
}

/** Convenience mesh factory. */
export function addMesh(parent, geometry, material, { position = null, rotation = null, castShadow = true, receiveShadow = true, name = '', userData = null } = {}) {
  const mesh = new THREE.Mesh(geometry, material)
  if (position) mesh.position.set(position[0], position[1], position[2])
  if (rotation) mesh.rotation.set(rotation[0], rotation[1], rotation[2])
  mesh.castShadow = castShadow
  mesh.receiveShadow = receiveShadow
  if (name) mesh.name = name
  if (userData) mesh.userData = { ...mesh.userData, ...userData }
  parent.add(mesh)
  return mesh
}

export { _v as scratchVector, _m as scratchMatrix }
