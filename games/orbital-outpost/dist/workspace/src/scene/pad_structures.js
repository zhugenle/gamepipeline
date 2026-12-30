/**
 * S04 · 自建地表结构与建筑 dressing（纯标准 Three.js，零本地渲染 SDK）
 *
 * 所有自建结构均为真实比例的实体几何（RoundedBoxGeometry / ExtrudeGeometry 带倒角），用于：
 * - 降低 CoverageProbe 裸地率（走道板、同心嵌环、排水格栅、电缆沟盖板、掩体垫板、墙基护坡）
 * - 补齐坡道支撑、门洞框、闸门残骸、墙体扶壁与灯具等题材结构
 * 严禁放大微细节紧固件凑覆盖率。
 */

import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

function canvasTexture(size, draw, { srgb = true, repeat = true } = {}) {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  draw(ctx, size)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
  }
  tex.anisotropy = 4
  return tex
}

function createGrateTexture() {
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#1b2026'
    ctx.fillRect(0, 0, s, s)
    ctx.fillStyle = '#2b323a'
    ctx.fillRect(0, 0, s, s * 0.08)
    ctx.fillRect(0, s * 0.92, s, s * 0.08)
    ctx.fillStyle = '#07090b'
    const slots = 8
    for (let i = 0; i < slots; i++) {
      const y = s * (0.14 + (0.72 * i) / slots)
      ctx.fillRect(s * 0.08, y, s * 0.84, s * 0.045)
    }
    ctx.strokeStyle = '#3a424b'
    ctx.lineWidth = 2
    for (let i = 0; i <= 4; i++) {
      const x = (s * i) / 4
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, s)
      ctx.stroke()
    }
  })
}

function createHazardTexture() {
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#17191b'
    ctx.fillRect(0, 0, s, s)
    ctx.fillStyle = '#d98c1f'
    const step = s / 4
    for (let i = -4; i < 8; i++) {
      ctx.beginPath()
      ctx.moveTo(i * step, 0)
      ctx.lineTo(i * step + step * 0.5, 0)
      ctx.lineTo(i * step + step * 0.5 + s, s)
      ctx.lineTo(i * step + s, s)
      ctx.closePath()
      ctx.fill()
    }
  })
}

function createMatTexture() {
  return canvasTexture(512, (ctx, s) => {
    ctx.fillStyle = '#20262c'
    ctx.fillRect(0, 0, s, s)
    for (let i = 0; i < 900; i++) {
      const x = (i * 97) % s
      const y = (i * 57) % s
      const v = 26 + ((i * 13) % 18)
      ctx.fillStyle = `rgb(${v},${v + 3},${v + 7})`
      ctx.fillRect(x, y, 6, 2)
    }
    ctx.strokeStyle = '#2f373f'
    ctx.lineWidth = 3
    const cells = 4
    for (let i = 0; i <= cells; i++) {
      const p = (s * i) / cells
      ctx.beginPath()
      ctx.moveTo(p, 0)
      ctx.lineTo(p, s)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(0, p)
      ctx.lineTo(s, p)
      ctx.stroke()
    }
    ctx.fillStyle = '#3d464f'
    for (let i = 0; i < cells; i++) {
      for (let j = 0; j < cells; j++) {
        const cx = (s * (i + 0.5)) / cells
        const cy = (s * (j + 0.5)) / cells
        ctx.beginPath()
        ctx.arc(cx - s * 0.1, cy - s * 0.1, 4, 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.arc(cx + s * 0.1, cy + s * 0.1, 4, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  })
}

function createPuddleAlphaTexture(seed = 7) {
  return canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, s, s)
    const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.08, s / 2, s / 2, s * 0.5)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.55, 'rgba(255,255,255,0.92)')
    g.addColorStop(0.82, 'rgba(255,255,255,0.35)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, s, s)
    // irregular edge breakup
    ctx.globalCompositeOperation = 'destination-out'
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + seed
      const r = s * (0.36 + 0.12 * Math.sin(i * 2.7 + seed))
      const x = s / 2 + Math.cos(a) * r
      const y = s / 2 + Math.sin(a) * r
      const rr = s * (0.05 + 0.04 * Math.abs(Math.sin(i * 1.9 + seed)))
      const gg = ctx.createRadialGradient(x, y, 0, x, y, rr)
      gg.addColorStop(0, 'rgba(0,0,0,0.9)')
      gg.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = gg
      ctx.fillRect(x - rr, y - rr, rr * 2, rr * 2)
    }
    ctx.globalCompositeOperation = 'source-over'
  }, { srgb: false, repeat: false })
}

export function createStructureMaterials({ dustUv0, concreteMat, leafMat, wallMat, tread }) {
  const mats = {}
  mats.tread = new THREE.MeshStandardMaterial({
    name: 'level::tread_plate_walkway',
    color: 0xb9c0c8,
    map: tread.albedo,
    normalMap: tread.normal,
    roughnessMap: tread.orm,
    metalnessMap: tread.orm,
    roughness: 1,
    metalness: 1
  })
  mats.ring = new THREE.MeshStandardMaterial({
    name: 'level::pad_inlay_ring',
    color: 0x232d37,
    metalness: 0.9,
    roughness: 0.62,
    roughnessMap: dustUv0
  })
  mats.pad = new THREE.MeshStandardMaterial({
    name: 'level::cover_mat_steel',
    color: 0x8f979f,
    map: createMatTexture(),
    metalness: 0.82,
    roughness: 0.7,
    roughnessMap: dustUv0
  })
  mats.drain = new THREE.MeshStandardMaterial({
    name: 'level::drain_grate',
    color: 0xaab2ba,
    map: createGrateTexture(),
    metalness: 0.85,
    roughness: 0.42
  })
  mats.hazard = new THREE.MeshStandardMaterial({
    name: 'level::hazard_stripe_paint',
    color: 0xffffff,
    map: createHazardTexture(),
    metalness: 0.2,
    roughness: 0.5
  })
  mats.paint = new THREE.MeshStandardMaterial({
    name: 'level::pad_marking_paint',
    color: 0xd98c1f,
    metalness: 0.2,
    roughness: 0.5,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  })
  mats.concrete = concreteMat
  mats.leaf = leafMat
  mats.wall = wallMat
  mats.puddle = new THREE.MeshStandardMaterial({
    name: 'level::coolant_puddle',
    color: 0x0c1418,
    metalness: 0.0,
    roughness: 0.045,
    transparent: true,
    alphaMap: createPuddleAlphaTexture(),
    opacity: 0.92,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3
  })
  mats.lampWarm = new THREE.MeshStandardMaterial({
    name: 'level::lamp_warm',
    color: 0x1a1612,
    emissive: 0xffd9b0,
    emissiveIntensity: 5.5,
    roughness: 0.4,
    metalness: 0
  })
  mats.lampRed = new THREE.MeshStandardMaterial({
    name: 'level::beacon_red',
    color: 0x1a0606,
    emissive: 0xff3b2f,
    emissiveIntensity: 6,
    roughness: 0.4,
    metalness: 0
  })
  mats.lampCyan = new THREE.MeshStandardMaterial({
    name: 'level::glow_cyan',
    color: 0x061416,
    emissive: 0x8ff5ff,
    emissiveIntensity: 4.5,
    roughness: 0.35,
    metalness: 0
  })
  mats.darkSteel = new THREE.MeshStandardMaterial({
    name: 'level::dark_structural_steel',
    color: 0x1c2228,
    metalness: 0.88,
    roughness: 0.38
  })
  return mats
}

function applyWorldUv(geo, cx, cz, rotY, period) {
  const pos = geo.attributes.position
  const uv = geo.attributes.uv
  const c = Math.cos(rotY)
  const s = Math.sin(rotY)
  for (let i = 0; i < pos.count; i++) {
    const lx = pos.getX(i)
    const lz = pos.getZ(i)
    const wx = cx + lx * c + lz * s
    const wz = cz - lx * s + lz * c
    uv.setXY(i, wx / period, wz / period)
  }
  uv.needsUpdate = true
  return geo
}

export class PadStructureBuilder {
  constructor({ scene, materials, bevelRadius = 0.03, disposables = [] }) {
    this.scene = scene
    this.mats = materials
    this.bevelRadius = bevelRadius
    this.disposables = disposables
    this.meshes = []
    // 允许调用方解构方法（const { plate, box } = builder）而不丢失 this
    this.plate = this.plate.bind(this)
    this.ring = this.ring.bind(this)
    this.disc = this.disc.bind(this)
    this.box = this.box.bind(this)
    this.wedge = this.wedge.bind(this)
  }

  _finish(mesh, { cast = false, receive = true } = {}) {
    mesh.castShadow = cast
    mesh.receiveShadow = receive
    this.scene.add(mesh)
    this.meshes.push(mesh)
    return mesh
  }

  /** Raised deck plate with real rounded bevels and world-space planar UVs. */
  plate({ x, z, w, d, top = 0.03, thick = 0.075, material, uvPeriod = 2, rotY = 0, radius = null, y0 = null, cast = false }) {
    const r = Math.min(radius ?? this.bevelRadius, thick * 0.45, w * 0.45, d * 0.45)
    const geo = new RoundedBoxGeometry(w, thick, d, 2, r)
    applyWorldUv(geo, x, z, rotY, uvPeriod)
    this.disposables.push(geo)
    const mesh = new THREE.Mesh(geo, material)
    const baseY = y0 ?? top - thick
    mesh.position.set(x, baseY + thick / 2, z)
    mesh.rotation.y = rotY
    return this._finish(mesh, { cast })
  }

  /** Beveled inlay ring (ExtrudeGeometry with bevel) laid flat on the deck. */
  ring({ cx, cz, inner, outer, top = 0.025, thick = 0.07, material, uvPeriod = 2, bevel = 0.012, segments = 96 }) {
    const shape = new THREE.Shape()
    shape.absarc(0, 0, outer, 0, Math.PI * 2, false)
    const hole = new THREE.Path()
    hole.absarc(0, 0, inner, 0, Math.PI * 2, true)
    shape.holes.push(hole)
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.005, thick - bevel * 2),
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments: segments
    })
    geo.rotateX(-Math.PI / 2)
    geo.translate(0, -thick + bevel, 0)
    applyWorldUv(geo, cx, cz, 0, uvPeriod)
    this.disposables.push(geo)
    const mesh = new THREE.Mesh(geo, material)
    mesh.position.set(cx, top, cz)
    return this._finish(mesh)
  }

  /** Solid beveled disc (pad centre marker / tank plinth). */
  disc({ cx, cz, radius, top = 0.03, thick = 0.075, material, uvPeriod = 2, bevel = 0.012, segments = 64 }) {
    const shape = new THREE.Shape()
    shape.absarc(0, 0, radius, 0, Math.PI * 2, false)
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.005, thick - bevel * 2),
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments: segments
    })
    geo.rotateX(-Math.PI / 2)
    geo.translate(0, -thick + bevel, 0)
    applyWorldUv(geo, cx, cz, 0, uvPeriod)
    this.disposables.push(geo)
    const mesh = new THREE.Mesh(geo, material)
    mesh.position.set(cx, top, cz)
    return this._finish(mesh)
  }

  /** Free-standing beveled box (buttress, door jamb, lintel, support block). */
  box({ x, y, z, w, h, d, material, rotY = 0, radius = null, cast = true, uvPeriod = 0, receive = true }) {
    const r = Math.min(radius ?? this.bevelRadius, w * 0.45, h * 0.45, d * 0.45)
    const geo = new RoundedBoxGeometry(w, h, d, 2, r)
    if (uvPeriod > 0) applyWorldUv(geo, x, z, rotY, uvPeriod)
    this.disposables.push(geo)
    const mesh = new THREE.Mesh(geo, material)
    mesh.position.set(x, y, z)
    mesh.rotation.y = rotY
    return this._finish(mesh, { cast, receive })
  }

  /** Trapezoid support wedge (extruded along Z) filling the volume under a tilted solid ramp. */
  wedge({ x0, x1, z0, z1, yLow, yHigh, material, bevel = 0.02, uvPeriod = 4 }) {
    const shape = new THREE.Shape()
    shape.moveTo(x0, 0)
    shape.lineTo(x1, 0)
    shape.lineTo(x1, yHigh)
    shape.lineTo(x0, yLow)
    shape.closePath()
    const depth = z1 - z0
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.01, depth - bevel * 2),
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2
    })
    geo.translate(0, 0, z0 + bevel)
    applyWorldUv(geo, 0, 0, 0, uvPeriod)
    this.disposables.push(geo)
    const mesh = new THREE.Mesh(geo, material)
    return this._finish(mesh, { cast: true })
  }
}

/**
 * Deck dressing: walkway plates, inlay rings, drains, wall aprons, cover mats, markings and puddles.
 */
export function buildDeckStructures({ builder, mats, puddles = [] }) {
  const { plate, ring, disc } = builder

  // 1. Main axis walkway (tread plate) from the breach gate to the plinth ramp
  const walkSegments = [
    [-4.4, -0.1],
    [0.0, 4.4],
    [4.5, 8.9],
    [9.0, 13.4],
    [13.5, 18.2]
  ]
  for (const [z0, z1] of walkSegments) {
    plate({ x: 0, z: (z0 + z1) / 2, w: 5, d: z1 - z0, top: 0.035, thick: 0.085, material: mats.tread, uvPeriod: 2 })
  }
  for (const sx of [-1, 1]) {
    plate({ x: sx * 2.66, z: 6.9, w: 0.26, d: 22.6, top: 0.04, thick: 0.085, material: mats.hazard, uvPeriod: 0.9 })
  }

  // 2. Landing pad inlay rings + centre marker
  ring({ cx: 0, cz: 6.5, inner: 8.4, outer: 9.8, material: mats.ring, uvPeriod: 2 })
  ring({ cx: 0, cz: 6.5, inner: 4.6, outer: 5.6, material: mats.ring, uvPeriod: 2 })
  disc({ cx: 0, cz: 6.5, radius: 1.8, material: mats.hazard, uvPeriod: 1.2, top: 0.045 })
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    plate({
      x: Math.cos(a) * 7.0,
      z: 6.5 + Math.sin(a) * 7.0,
      w: 1.6,
      d: 0.34,
      top: 0.045,
      thick: 0.085,
      material: mats.paint,
      rotY: -a,
      uvPeriod: 1
    })
  }

  // 3. Drain channels (grates)
  const drains = [
    { x: 0, z: -3.4, w: 30, d: 1.0 },
    { x: 0, z: 12.2, w: 30, d: 1.0 },
    { x: 0, z: 17.2, w: 28, d: 1.0 },
    { x: -12.4, z: 5, w: 0.8, d: 26 },
    { x: 12.6, z: 5, w: 0.8, d: 26 }
  ]
  for (const dr of drains) {
    plate({ x: dr.x, z: dr.z, w: dr.w, d: dr.d, top: 0.022, thick: 0.07, material: mats.drain, uvPeriod: 0.5 })
  }

  // 4. Wall base aprons (weathered concrete) + hazard edge
  const aprons = [
    { x: -16.1, z: -18.2, w: 13.8, d: 1.6 },
    { x: 16.1, z: -18.2, w: 13.8, d: 1.6 },
    { x: -15.6, z: 18.2, w: 14.8, d: 1.6 },
    { x: 15.6, z: 18.2, w: 14.8, d: 1.6 },
    { x: -22.2, z: -16.1, w: 1.6, d: 2.6 },
    { x: -22.2, z: 14.75, w: 1.6, d: 5.3 },
    { x: 22.2, z: -13.7, w: 1.6, d: 7.3 },
    { x: 22.2, z: 15.7, w: 1.6, d: 3.3 }
  ]
  for (const ap of aprons) {
    plate({ x: ap.x, z: ap.z, w: ap.w, d: ap.d, top: 0.05, thick: 0.1, material: mats.concrete, uvPeriod: 4 })
  }

  // 5. Cover mats under each cover cluster
  const pads = [
    { x: 0, z: 15.0, w: 12.4, d: 3.2 },
    { x: -4.5, z: 2.2, w: 3.8, d: 2.8 },
    { x: 4.2, z: 2.6, w: 3.2, d: 4.0 },
    { x: -1.1, z: 9.5, w: 3.0, d: 2.2 },
    { x: 8.7, z: 10.3, w: 11.0, d: 5.0 },
    { x: -12.8, z: -1.7, w: 3.6, d: 11.4 },
    { x: -6.8, z: -5.2, w: 3.2, d: 3.2 },
    { x: 6.6, z: -5.0, w: 4.0, d: 3.2 },
    { x: 11.6, z: 2.0, w: 3.2, d: 5.6 },
    { x: 12.5, z: -5.5, w: 3.8, d: 1.8 },
    { x: 7.6, z: -1.0, w: 6.0, d: 5.6 },
    { x: 0, z: -5.8, w: 10.4, d: 3.6 },
    { x: -13.0, z: -10.6, w: 2.8, d: 3.6 },
    { x: -10.0, z: -16.6, w: 1.6, d: 4.0 },
    { x: 12.5, z: -17.1, w: 4.2, d: 3.8 },
    { x: 19.0, z: -17.0, w: 6.8, d: 3.2 },
    { x: 13.5, z: -9.0, w: 3.4, d: 3.2 },
    { x: -18.2, z: 17.1, w: 4.0, d: 3.8 },
    { x: -11.0, z: 15.6, w: 4.0, d: 1.6 },
    { x: 10.0, z: 15.5, w: 3.2, d: 3.2 },
    { x: 17.5, z: 15.7, w: 3.2, d: 4.2 },
    { x: -8.5, z: 9.0, w: 9.8, d: 9.2 },
    { x: 19.0, z: 2.0, w: 5.6, d: 23.6 }
  ]
  for (const p of pads) {
    plate({ x: p.x, z: p.z, w: p.w, d: p.d, top: 0.028, thick: 0.08, material: mats.pad, uvPeriod: 2.4 })
  }

  // 6. Hazard bands at the plinth foot, ramp flanks and dock edge
  plate({ x: 0, z: -7.75, w: 18.2, d: 0.5, top: 0.045, thick: 0.09, material: mats.hazard, uvPeriod: 0.9 })
  plate({ x: -15.85, z: -1.35, w: 0.3, d: 26.8, top: 0.05, thick: 0.1, material: mats.hazard, uvPeriod: 0.9 })
  plate({ x: 0, z: 18.45, w: 12.6, d: 0.4, top: 0.045, thick: 0.09, material: mats.hazard, uvPeriod: 0.9 })

  // 7. Cable trench covers (tread plate strips) linking utility clusters to the plinth
  const trenches = [
    { x: 8.2, z: -7.6, w: 0.6, d: 3.2 },
    { x: -8.6, z: -7.4, w: 0.6, d: 3.4 },
    { x: 14.6, z: -8.6, w: 0.6, d: 4.2 },
    { x: 3.4, z: 4.2, w: 3.6, d: 0.5 },
    { x: -3.6, z: 4.6, w: 3.2, d: 0.5 }
  ]
  for (const t of trenches) {
    plate({ x: t.x, z: t.z, w: t.w, d: t.d, top: 0.03, thick: 0.08, material: mats.tread, uvPeriod: 2 })
  }

  // 8. Coolant / condensate puddles (mirror-like, cyan tinted)
  for (const p of puddles) {
    const geo = new THREE.CircleGeometry(p.radius, 48)
    geo.rotateX(-Math.PI / 2)
    builder.disposables.push(geo)
    const mesh = new THREE.Mesh(geo, mats.puddle)
    mesh.position.set(p.center[0], -0.02, p.center[1])
    mesh.rotation.y = (p.radius * 7.3) % (Math.PI * 2)
    mesh.receiveShadow = true
    mesh.renderOrder = 2
    builder.scene.add(mesh)
    builder.meshes.push(mesh)
  }
}

/**
 * Perimeter dressing: buttresses, coping, cable trays, side-door frames and vestibules.
 */
export function buildPerimeterDressing({ builder, mats, rng }) {
  const { box } = builder
  // Buttress piers at irregular spacing (breaks the box-tiled wall silhouette)
  const buttresses = [
    [-20.6, -18.75], [-13.2, -18.75], [12.4, -18.75], [19.6, -18.75],
    [-22.75, -10.4], [-22.75, -2.2], [-22.75, 6.6],
    [22.75, -11.2], [22.75, -1.6], [22.75, 6.2],
    [-19.4, 18.75], [-11.6, 18.75], [11.2, 18.75], [18.6, 18.75]
  ]
  for (const [x, z] of buttresses) {
    const along = Math.abs(x) > 22 ? 'z' : 'x'
    box({
      x,
      y: 2.6,
      z,
      w: along === 'x' ? 0.9 : 0.7,
      h: 5.2,
      d: along === 'x' ? 0.7 : 0.9,
      material: mats.wall,
      radius: 0.05
    })
    box({ x, y: 5.3, z, w: along === 'x' ? 1.2 : 0.9, h: 0.22, d: along === 'x' ? 0.9 : 1.2, material: mats.darkSteel, radius: 0.04 })
  }

  // Continuous coping cap with varied height blocks
  const copings = [
    { x: -17.2, z: -19.5, w: 13.6, d: 1.24, h: 0.3 },
    { x: 17.2, z: -19.5, w: 13.6, d: 1.24, h: 0.3 },
    { x: -16.4, z: 19.5, w: 15.2, d: 1.24, h: 0.3 },
    { x: 16.4, z: 19.5, w: 15.2, d: 1.24, h: 0.3 },
    { x: -23.5, z: -3.0, w: 1.24, d: 33.6, h: 0.3 },
    { x: 23.5, z: -2.5, w: 1.24, d: 34.6, h: 0.3 }
  ]
  for (const c of copings) {
    box({ x: c.x, y: 5.15, z: c.z, w: c.w, h: c.h, d: c.d, material: mats.darkSteel, radius: 0.05 })
  }

  // Cable trays + conduit runs along the inner wall faces
  const trays = [
    { x: -16.0, z: -18.86, w: 13.0, d: 0.22, y: 3.4 },
    { x: 16.0, z: -18.86, w: 13.0, d: 0.22, y: 3.4 },
    { x: -22.86, z: -6.0, w: 0.22, d: 16.0, y: 3.2 },
    { x: 22.86, z: -6.0, w: 0.22, d: 16.0, y: 3.2 },
    { x: -16.0, z: 18.86, w: 13.0, d: 0.22, y: 3.3 },
    { x: 16.0, z: 18.86, w: 13.0, d: 0.22, y: 3.3 }
  ]
  for (const t of trays) {
    box({ x: t.x, y: t.y, z: t.z, w: t.w, h: 0.16, d: t.d, material: mats.darkSteel, radius: 0.03, cast: false })
  }

  // Side door frames + dark vestibules (SW / SE enemy entries)
  const doors = [
    { x: -23.5, z: 16, dir: 1 },
    { x: 23.5, z: 17, dir: -1 }
  ]
  for (const door of doors) {
    for (const sz of [-1, 1]) {
      box({ x: door.x, y: 2.3, z: door.z + sz * 2.15, w: 1.3, h: 4.6, d: 0.5, material: mats.darkSteel, radius: 0.06 })
    }
    box({ x: door.x, y: 4.75, z: door.z, w: 1.3, h: 0.5, d: 4.8, material: mats.darkSteel, radius: 0.06 })
    // vestibule shell behind the opening
    box({ x: door.x - door.dir * 2.6, y: 2.4, z: door.z, w: 0.3, h: 4.8, d: 5.0, material: mats.darkSteel, radius: 0.03 })
    box({ x: door.x - door.dir * 1.3, y: 4.9, z: door.z, w: 2.9, h: 0.3, d: 5.0, material: mats.darkSteel, radius: 0.03 })
    for (const sz of [-1, 1]) {
      box({ x: door.x - door.dir * 1.3, y: 2.4, z: door.z + sz * 2.4, w: 2.9, h: 4.8, d: 0.3, material: mats.darkSteel, radius: 0.03 })
    }
    // red warning strip above the door
    box({ x: door.x + door.dir * 0.62, y: 4.45, z: door.z, w: 0.1, h: 0.16, d: 3.2, material: mats.lampRed, radius: 0.02, cast: false })
  }

  // Hanging signage panels on the inner wall faces (breaks repetition)
  const signs = [
    { x: -17.4, z: -18.92, w: 2.6, h: 1.1, y: 3.9, ry: 0 },
    { x: 16.6, z: -18.92, w: 2.6, h: 1.1, y: 3.9, ry: 0 },
    { x: -22.92, z: 3.4, w: 2.2, h: 1.0, y: 3.7, ry: Math.PI / 2 },
    { x: 22.92, z: -5.8, w: 2.2, h: 1.0, y: 3.7, ry: -Math.PI / 2 },
    { x: -14.2, z: 18.92, w: 2.6, h: 1.1, y: 3.8, ry: Math.PI },
    { x: 14.6, z: 18.92, w: 2.6, h: 1.1, y: 3.8, ry: Math.PI }
  ]
  for (const s of signs) {
    box({ x: s.x, y: s.y, z: s.z, w: s.w, h: s.h, d: 0.08, material: mats.hazard, radius: 0.02, rotY: s.ry, cast: false, uvPeriod: 1.4 })
  }
  void rng
}

/**
 * Breach gate dressing: pylon beacons, floodlight bars, torn leaf shards and scattered debris.
 */
export function buildGateDressing({ builder, mats, rng }) {
  const { box } = builder
  // Red beacons on both gate pylons + warm flood bars facing the lane
  for (const sx of [-1, 1]) {
    box({ x: sx * 7.25, y: 6.72, z: 19.3, w: 0.5, h: 0.34, d: 0.5, material: mats.lampRed, radius: 0.06, cast: false })
    box({ x: sx * 7.25, y: 6.2, z: 18.45, w: 1.2, h: 0.3, d: 0.24, material: mats.lampWarm, radius: 0.04, cast: false })
  }
  // Torn shards along the cut leaf edges (x = +-3.5 .. +-4.4)
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const y = 0.3 + (i / 9) * 4.2 + rng() * 0.3
      const len = 0.5 + rng() * 0.9
      box({
        x: sx * (3.55 + rng() * 0.35),
        y,
        z: 19.3 + (rng() - 0.5) * 0.5,
        w: len,
        h: 0.1 + rng() * 0.16,
        d: 0.07,
        material: mats.leaf,
        radius: 0.02,
        rotY: (rng() - 0.5) * 1.4
      })
    }
  }
}

/**
 * Scattered breach debris in front of the gate (bent plates + chunks). `heavy` adds the Boss-scale wreck.
 */
export function buildGateDebris({ builder, mats, rng, heavy = false }) {
  const { box } = builder
  const group = new THREE.Group()
  group.name = 'gate_debris'
  const count = heavy ? 22 : 10
  for (let i = 0; i < count; i++) {
    const w = 0.5 + rng() * (heavy ? 1.8 : 1.1)
    const d = 0.35 + rng() * 0.9
    const x = (rng() - 0.5) * (heavy ? 11 : 8)
    const z = 15.4 + rng() * 3.2
    const mesh = box({
      x,
      y: 0.08 + rng() * 0.22,
      z,
      w,
      h: 0.07 + rng() * 0.1,
      d,
      material: mats.leaf,
      radius: 0.02,
      rotY: rng() * Math.PI
    })
    mesh.rotation.x = (rng() - 0.5) * 0.5
    mesh.rotation.z = (rng() - 0.5) * 0.35
    group.add(mesh)
  }
  if (heavy) {
    for (let i = 0; i < 5; i++) {
      const mesh = box({
        x: (rng() - 0.5) * 8,
        y: 0.5 + rng() * 0.5,
        z: 15.8 + rng() * 2.4,
        w: 1.4 + rng() * 1.4,
        h: 0.12,
        d: 0.9 + rng() * 0.8,
        material: mats.leaf,
        radius: 0.03,
        rotY: rng() * Math.PI
      })
      mesh.rotation.x = (rng() - 0.5) * 1.1
      mesh.rotation.z = (rng() - 0.5) * 0.9
      group.add(mesh)
    }
  }
  return group
}
