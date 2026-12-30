/**
 * 环星前哨 · S05B 零本地 VFX SDK 自研 3D 动作特效系统（纯标准 Three.js + 原生 GLSL）
 *
 * 严格遵循 .agents/skills/fps-s06-vfx-craft/SKILL.md 五大 3A Recipe：
 * 1. 单 DrawCall 相机法向软光条带 InstancedBufferGeometry 池（零 BoxGeometry 塑料棍火花）
 * 2. 真像素采样零 TAA 的独立 WebGL2 #combat-screen-fx（见 screen_fx.js）
 * 3. 多轴立体技能环 + fbm 湍流火球 / 正常混合黑烟 / 冷却焦痕（无日光灯管围栏）
 * 4. 武器区分度：磁轨步枪 = 收敛日冕 + 导轨线性等离子弧 + 高速青白弹道；
 *    等离子霰弹炮 = 青白转橙扇面 + 9 弹丸飞行窗；热能切割刃 = 弯曲扫掠弧 + 弹反八芒星
 * 5. 实战语境连拍 + 120Hz 压力归零（全部池化、帧循环零分配）
 *
 * 题材配色铁律：玩家 / 引擎 = 青白等离子；敌人弱点 = 橙红；孢子 = 琥珀微光。
 */
import * as THREE from 'three'
import {
  createFlashMaterial,
  createRingMaterial,
  createFireballMaterial,
  createSootMaterial,
  createDecalMaterial,
  createSlashMaterial,
  createSweptArcGeometry,
  createUnitQuad
} from './vfx_shaders.js'

const NOOP = () => {}

export function markVfxMesh(mesh) {
  if (!mesh) return mesh
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.frustumCulled = false
  mesh.raycast = NOOP
  mesh.userData = {
    ...(mesh.userData || {}),
    prismShadow: false,
    prismContact: false,
    noLOD: true,
    dynamicBounds: true
  }
  return mesh
}

export const VFX_PALETTE = {
  plasma: 0x8ff5ff,
  plasmaHot: 0xe8fdff,
  railArc: 0x6fe9ff,
  scatterCore: 0xdffbff,
  scatterHot: 0xff8a2a,
  weak: 0xff5a2a,
  ember: 0xff6a1e,
  spore: 0xffc24d,
  metalSpark: 0xffc66b,
  concrete: 0xd8d2c8,
  dust: 0xb8482c,
  danger: 0xff3b2f
}

export const VFX_EFFECT_KINDS = [
  'rail_muzzle_corona',
  'rail_capacitor_arc',
  'rail_traveling_slug',
  'scatter_plasma_fan',
  'scatter_pellet_window',
  'cutter_swept_arc',
  'parry_starburst',
  'impact_spark_ribbons',
  'impact_ring_plate',
  'scorch_decal',
  'resonance_emp_rings',
  'resonance_chain_arc',
  'spore_burst_cloud',
  'turbulent_fireball',
  'soot_smoke_plate',
  'slide_dust_ribbons'
]

/**
 * 相机法向软光条带 / 弹道飞行窗材质（Recipe 1 + Recipe 4）
 * mode 0 = 火花（速度拉伸尾迹）  1 = 飞行窗弹道  2 = 电弧（程序化抖动）  3 = 尘雾 / 余烬软条
 * 弹道由 travel 推进飞行光头与尾迹窗口，严禁整根静态淡出。
 */
function createTracerMaterial() {
  return new THREE.ShaderMaterial({
    name: 'vfx_ribbon_tracer_pool',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec3 aTail;
      attribute vec3 aHead;
      attribute vec3 aRadiance;
      attribute vec4 aShape;
      attribute vec2 aExtra;
      varying vec2 vUv;
      varying vec3 vRad;
      varying vec4 vShape;
      varying vec2 vExtra;
      void main() {
        vUv = uv;
        vRad = aRadiance;
        vShape = aShape;
        vExtra = aExtra;
        vec3 a = (viewMatrix * vec4(aTail, 1.0)).xyz;
        vec3 b = (viewMatrix * vec4(aHead, 1.0)).xyz;
        vec3 seg = b - a;
        if (length(seg) < 1e-5) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec3 ortho = cross(a, seg);
        vec3 side = length(ortho) < 1e-6 ? vec3(1.0, 0.0, 0.0) : normalize(ortho);
        float w = aShape.x * mix(aShape.y, 1.0, uv.x);
        vec3 p = mix(a, b, uv.x) + side * (uv.y - 0.5) * w;
        gl_Position = projectionMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vRad;
      varying vec4 vShape;
      varying vec2 vExtra;
      float vfxHash21(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      float vfxNoise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = vfxHash21(i);
        float b = vfxHash21(i + vec2(1.0, 0.0));
        float c = vfxHash21(i + vec2(0.0, 1.0));
        float d = vfxHash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }
      void main() {
        float y = (vUv.y - 0.5) * 2.0;
        float travel = vShape.z;
        float mode = vShape.w;
        float seed = vExtra.y;
        float alpha = 0.0;
        if (mode < 0.5) {
          float core = exp(-y * y * 30.0) + 0.18 * exp(-y * y * 3.8);
          float xFade = smoothstep(0.0, 0.14, vUv.x) * (1.0 - smoothstep(0.84, 1.0, vUv.x));
          alpha = core * xFade * (1.0 - smoothstep(0.6, 1.0, travel));
        } else if (mode < 1.5) {
          float core = exp(-y * y * 34.0) + 0.16 * exp(-y * y * 4.2);
          float windowLen = max(0.04, vExtra.x);
          float head = clamp(travel * (1.0 + windowLen), 0.02, 1.0);
          float tail = clamp(head - windowLen, 0.0, 0.96);
          float windowMask = smoothstep(tail, min(head, tail + windowLen * 0.55), vUv.x)
            * (1.0 - smoothstep(head, min(1.0, head + 0.05), vUv.x));
          alpha = core * windowMask * (1.0 - smoothstep(0.86, 1.0, travel));
        } else if (mode < 2.5) {
          float wob = (vfxNoise2D(vec2(vUv.x * 7.0 + seed, uTime * 14.0)) - 0.5) * 1.5;
          float yy = y + wob * (1.0 - abs(y));
          float core = exp(-yy * yy * 26.0) + 0.22 * exp(-yy * yy * 3.0);
          float xFade = smoothstep(0.0, 0.08, vUv.x) * (1.0 - smoothstep(0.9, 1.0, vUv.x));
          alpha = core * xFade * (1.0 - smoothstep(0.5, 1.0, travel));
        } else {
          float soft = exp(-y * y * 2.4);
          float xFade = smoothstep(0.0, 0.2, vUv.x) * (1.0 - smoothstep(0.7, 1.0, vUv.x));
          alpha = soft * xFade * 0.55 * (1.0 - smoothstep(0.35, 1.0, travel));
        }
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(vRad, alpha);
      }
    `
  })
}

const RAIL_RECOIL = { kickZ: 0.05, kickPitch: 0.03, kickRoll: 0.01 }
const SCATTER_RECOIL = { kickZ: 0.095, kickPitch: 0.08, kickRoll: 0.026 }
const MELEE_RECOIL = { kickZ: 0.04, kickPitch: 0.02, kickRoll: 0.03 }

export function createVfxSystem({ scene, camera = null, stageCanvas = null, screenFx = null } = {}) {
  const root = new THREE.Group()
  root.name = 'bespoke_vfx_root'
  markVfxMesh(root)
  scene?.add?.(root)

  let time = 0
  const UP = new THREE.Vector3(0, 1, 0)
  const FWD_Z = new THREE.Vector3(0, 0, 1)
  const _v1 = new THREE.Vector3()
  const _v2 = new THREE.Vector3()
  const _v3 = new THREE.Vector3()
  const _right = new THREE.Vector3()
  const _upv = new THREE.Vector3()
  const _dir = new THREE.Vector3()
  const _quat = new THREE.Quaternion()
  const _quat2 = new THREE.Quaternion()
  const _euler = new THREE.Euler()
  const _col = new THREE.Color()
  const _col2 = new THREE.Color()

  // ------------------------------------------------------------------ 1. 条带 / 弹道池
  const MAX_RIBBONS = 2048
  const baseQuad = new THREE.PlaneGeometry(1, 1, 1, 1)
  const ribbonGeo = new THREE.InstancedBufferGeometry()
  ribbonGeo.index = baseQuad.index
  ribbonGeo.attributes.position = baseQuad.attributes.position
  ribbonGeo.attributes.uv = baseQuad.attributes.uv

  const tailArr = new Float32Array(MAX_RIBBONS * 3)
  const headArr = new Float32Array(MAX_RIBBONS * 3)
  const radArr = new Float32Array(MAX_RIBBONS * 3)
  const shapeArr = new Float32Array(MAX_RIBBONS * 4)
  const extraArr = new Float32Array(MAX_RIBBONS * 2)

  const tailAttr = new THREE.InstancedBufferAttribute(tailArr, 3).setUsage(THREE.DynamicDrawUsage)
  const headAttr = new THREE.InstancedBufferAttribute(headArr, 3).setUsage(THREE.DynamicDrawUsage)
  const radAttr = new THREE.InstancedBufferAttribute(radArr, 3).setUsage(THREE.DynamicDrawUsage)
  const shapeAttr = new THREE.InstancedBufferAttribute(shapeArr, 4).setUsage(THREE.DynamicDrawUsage)
  const extraAttr = new THREE.InstancedBufferAttribute(extraArr, 2).setUsage(THREE.DynamicDrawUsage)

  ribbonGeo.setAttribute('aTail', tailAttr)
  ribbonGeo.setAttribute('aHead', headAttr)
  ribbonGeo.setAttribute('aRadiance', radAttr)
  ribbonGeo.setAttribute('aShape', shapeAttr)
  ribbonGeo.setAttribute('aExtra', extraAttr)
  ribbonGeo.instanceCount = 0

  const ribbonMat = createTracerMaterial()
  const ribbonMesh = markVfxMesh(new THREE.Mesh(ribbonGeo, ribbonMat))
  ribbonMesh.name = 'bespoke_vfx_ribbons'
  ribbonMesh.renderOrder = 40
  root.add(ribbonMesh)

  const ribbonSlots = new Array(MAX_RIBBONS)
  for (let i = 0; i < MAX_RIBBONS; i++) {
    ribbonSlots[i] = {
      alive: false, tx: 0, ty: 0, tz: 0, hx: 0, hy: 0, hz: 0,
      vx: 0, vy: 0, vz: 0, r: 0, g: 0, b: 0,
      width: 0.03, tailTaper: 0.3, age: 0, life: 0.2,
      mode: 0, gravity: 0, streak: 0.045, windowLen: 0.3, seed: 0
    }
  }
  let ribbonCursor = 0
  let activeRibbonCount = 0

  const R = {
    tx: 0, ty: 0, tz: 0, hx: 0, hy: 0, hz: 0, vx: 0, vy: 0, vz: 0,
    colorHex: 0xffffff, hdr: 2.6, width: 0.03, tailTaper: 0.3, life: 0.2,
    mode: 0, gravity: 0, streak: 0.045, windowLen: 0.3, seed: 0
  }

  function spawnRibbon() {
    const p = ribbonSlots[ribbonCursor]
    ribbonCursor = (ribbonCursor + 1) % MAX_RIBBONS
    _col.setHex(R.colorHex)
    p.alive = true
    p.tx = R.tx; p.ty = R.ty; p.tz = R.tz
    p.hx = R.hx; p.hy = R.hy; p.hz = R.hz
    p.vx = R.vx; p.vy = R.vy; p.vz = R.vz
    p.r = _col.r * R.hdr; p.g = _col.g * R.hdr; p.b = _col.b * R.hdr
    p.width = R.width
    p.tailTaper = R.tailTaper
    p.age = 0
    p.life = Math.max(0.03, R.life)
    p.mode = R.mode
    p.gravity = R.gravity
    p.streak = R.streak
    p.windowLen = R.windowLen
    p.seed = R.seed
    return p
  }

  function ribbonFromTo(tail, head) {
    R.tx = tail.x; R.ty = tail.y; R.tz = tail.z
    R.hx = head.x; R.hy = head.y; R.hz = head.z
  }

  function ribbonSpark(origin, vx, vy, vz, colorHex, hdr, width, life, gravity) {
    R.tx = origin.x; R.ty = origin.y; R.tz = origin.z
    R.hx = origin.x; R.hy = origin.y; R.hz = origin.z
    R.vx = vx; R.vy = vy; R.vz = vz
    R.colorHex = colorHex; R.hdr = hdr; R.width = width; R.tailTaper = 0.3
    R.life = life; R.mode = 0; R.gravity = gravity; R.streak = 0.05; R.windowLen = 0.3
    R.seed = Math.random() * 16
    return spawnRibbon()
  }

  // ------------------------------------------------------------------ 2. 闪光 / 枪口焰池
  const MAX_FLASHES = 96
  const flashBase = new THREE.PlaneGeometry(1, 1, 1, 1)
  const flashGeo = new THREE.InstancedBufferGeometry()
  flashGeo.index = flashBase.index
  flashGeo.attributes.position = flashBase.attributes.position
  flashGeo.attributes.uv = flashBase.attributes.uv

  const centerArr = new Float32Array(MAX_FLASHES * 3)
  const axisArr = new Float32Array(MAX_FLASHES * 3)
  const colorArr = new Float32Array(MAX_FLASHES * 3)
  const paramsArr = new Float32Array(MAX_FLASHES * 4)

  const centerAttr = new THREE.InstancedBufferAttribute(centerArr, 3).setUsage(THREE.DynamicDrawUsage)
  const axisAttr = new THREE.InstancedBufferAttribute(axisArr, 3).setUsage(THREE.DynamicDrawUsage)
  const colorAttr = new THREE.InstancedBufferAttribute(colorArr, 3).setUsage(THREE.DynamicDrawUsage)
  const paramsAttr = new THREE.InstancedBufferAttribute(paramsArr, 4).setUsage(THREE.DynamicDrawUsage)

  flashGeo.setAttribute('aCenter', centerAttr)
  flashGeo.setAttribute('aAxis', axisAttr)
  flashGeo.setAttribute('aColor', colorAttr)
  flashGeo.setAttribute('aParams', paramsAttr)
  flashGeo.instanceCount = 0

  const flashMat = createFlashMaterial()
  const flashMesh = markVfxMesh(new THREE.Mesh(flashGeo, flashMat))
  flashMesh.name = 'bespoke_vfx_flashes'
  flashMesh.renderOrder = 42
  root.add(flashMesh)

  const flashSlots = new Array(MAX_FLASHES)
  for (let i = 0; i < MAX_FLASHES; i++) {
    flashSlots[i] = {
      alive: false, gen: 0, x: 0, y: 0, z: 0, ax: 0, ay: 0, az: 0,
      r: 0, g: 0, b: 0, size: 0.3, age: 0, life: 0.15, style: 0, rot: 0
    }
  }
  let flashCursor = 0

  const F = { x: 0, y: 0, z: 0, ax: 0, ay: 0, az: 0, colorHex: 0xffffff, hdr: 2.6, size: 0.3, life: 0.15, style: 0, rot: 0 }

  function spawnFlash() {
    const p = flashSlots[flashCursor]
    flashCursor = (flashCursor + 1) % MAX_FLASHES
    _col.setHex(F.colorHex)
    p.alive = true
    p.gen = (p.gen + 1) % 1000000
    p.x = F.x; p.y = F.y; p.z = F.z
    p.ax = F.ax; p.ay = F.ay; p.az = F.az
    p.r = _col.r * F.hdr; p.g = _col.g * F.hdr; p.b = _col.b * F.hdr
    p.size = F.size
    p.age = 0
    p.life = Math.max(0.03, F.life)
    p.style = F.style
    p.rot = F.rot
    return p
  }

  function flashAt(pos, colorHex, hdr, size, life, style, rot) {
    F.x = pos.x; F.y = pos.y; F.z = pos.z
    F.ax = 0; F.ay = 0; F.az = 0
    F.colorHex = colorHex; F.hdr = hdr; F.size = size; F.life = life; F.style = style; F.rot = rot
    return spawnFlash()
  }

  // ------------------------------------------------------------------ 3. 恒显点光源池（只调 intensity）
  const lightPool = []
  for (let i = 0; i < 5; i++) {
    const light = new THREE.PointLight(0x8ff5ff, 0, 10, 2)
    light.castShadow = false
    light.visible = true
    root.add(light)
    lightPool.push({ light, age: 0, life: 0, peak: 0, gen: 0 })
  }

  function pulseLight(position, colorHex, intensity, distance = 8, life = 0.09) {
    let slot = lightPool[0]
    for (const cand of lightPool) {
      if (cand.life <= 0) { slot = cand; break }
      if (cand.light.intensity < slot.light.intensity) slot = cand
    }
    slot.gen = (slot.gen + 1) % 1000000
    slot.light.position.copy(position)
    slot.light.color.setHex(colorHex)
    slot.light.distance = distance
    slot.light.intensity = intensity
    slot.peak = intensity
    slot.age = 0
    slot.life = Math.max(0.02, life)
    return slot
  }

  // ------------------------------------------------------------------ 4. 多轴环 / 火球 / 黑烟 / 焦痕 / 挥砍弧池
  const quadGeo = createUnitQuad()
  const slashGeo = createSweptArcGeometry({ radius: 1.02, width: 0.38, arcRad: 2.25, segs: 72, tilt: 0.06 })

  const ringPool = []
  for (let i = 0; i < 14; i++) {
    const mat = createRingMaterial()
    const mesh = markVfxMesh(new THREE.Mesh(quadGeo, mat))
    mesh.visible = false
    mesh.renderOrder = 38
    root.add(mesh)
    ringPool.push({ mesh, mat, age: 0, life: 0, startScale: 0.4, endScale: 4.5, spin: 0 })
  }

  const firePool = []
  for (let i = 0; i < 6; i++) {
    const mat = createFireballMaterial()
    const mesh = markVfxMesh(new THREE.Mesh(quadGeo, mat))
    mesh.visible = false
    mesh.renderOrder = 44
    root.add(mesh)
    firePool.push({ mesh, mat, age: 0, life: 0, startScale: 0.5, endScale: 1.6, billboard: true })
  }

  const sootPool = []
  for (let i = 0; i < 6; i++) {
    const mat = createSootMaterial()
    const mesh = markVfxMesh(new THREE.Mesh(quadGeo, mat))
    mesh.visible = false
    mesh.renderOrder = 36
    root.add(mesh)
    sootPool.push({ mesh, mat, age: 0, life: 0, startScale: 0.5, endScale: 1.8, billboard: true })
  }

  const decalPool = []
  for (let i = 0; i < 14; i++) {
    const mat = createDecalMaterial()
    const mesh = markVfxMesh(new THREE.Mesh(quadGeo, mat))
    mesh.visible = false
    mesh.renderOrder = 34
    root.add(mesh)
    decalPool.push({ mesh, mat, age: 0, life: 0 })
  }

  const slashPool = []
  for (let i = 0; i < 3; i++) {
    const mat = createSlashMaterial()
    const mesh = markVfxMesh(new THREE.Mesh(slashGeo, mat))
    mesh.visible = false
    mesh.renderOrder = 45
    root.add(mesh)
    slashPool.push({ mesh, mat, age: 0, life: 0 })
  }

  const PLATE_POOLS = [firePool, sootPool]
  const ALL_POOLS = [ringPool, firePool, sootPool, decalPool, slashPool]

  const RG = {
    x: 0, y: 0, z: 0, colorHex: 0x8ff5ff, color2Hex: 0xff7a2a, startScale: 0.4, endScale: 4,
    life: 0.5, hdr: 2.2, style: 0, spin: 1.6, seed: 0
  }

  function spawnRing(quat) {
    const slot = ringPool.find(r => r.life <= 0) || ringPool[0]
    slot.mesh.position.set(RG.x, RG.y, RG.z)
    slot.mesh.quaternion.copy(quat)
    slot.mesh.scale.setScalar(RG.startScale)
    slot.mesh.visible = true
    slot.mat.uniforms.uColor.value.setHex(RG.colorHex)
    slot.mat.uniforms.uColor2.value.setHex(RG.color2Hex)
    slot.mat.uniforms.uProgress.value = 0
    slot.mat.uniforms.uHdr.value = RG.hdr
    slot.mat.uniforms.uStyle.value = RG.style
    slot.mat.uniforms.uSpin.value = 0
    slot.mat.uniforms.uSeed.value = RG.seed
    slot.startScale = RG.startScale
    slot.endScale = RG.endScale
    slot.age = 0
    slot.life = Math.max(0.08, RG.life)
    slot.spin = RG.spin
    return slot
  }

  function spawnPlate(pool, pos, quat, startScale, endScale, life, seed) {
    const slot = pool.find(s => s.life <= 0) || pool[0]
    slot.mesh.position.copy(pos)
    if (quat) slot.mesh.quaternion.copy(quat)
    slot.mesh.scale.setScalar(startScale)
    slot.mesh.visible = true
    slot.mat.uniforms.uAge.value = 0
    slot.mat.uniforms.uSeed.value = seed
    slot.startScale = startScale
    slot.endScale = endScale
    slot.age = 0
    slot.life = Math.max(0.08, life)
    return slot
  }

  function spawnDecal(pos, normal, size, life, emberHex) {
    const slot = decalPool.find(d => d.life <= 0) || decalPool[0]
    _v1.copy(normal).normalize()
    _quat.setFromUnitVectors(FWD_Z, _v1)
    slot.mesh.position.copy(pos).addScaledVector(_v1, 0.014)
    slot.mesh.quaternion.copy(_quat)
    slot.mesh.rotateZ(Math.random() * 6.2831853)
    slot.mesh.scale.setScalar(size)
    slot.mesh.visible = true
    slot.mat.uniforms.uAge.value = 0
    slot.mat.uniforms.uSeed.value = Math.random() * 16
    if (emberHex !== undefined) slot.mat.uniforms.uEmber.value.setHex(emberHex)
    slot.age = 0
    slot.life = Math.max(0.1, life)
    return slot
  }

  function spawnSlash(origin, quat, life, hdr, coreHex, edgeHex) {
    const slot = slashPool.find(s => s.life <= 0) || slashPool[0]
    slot.mesh.position.copy(origin)
    slot.mesh.quaternion.copy(quat)
    slot.mesh.scale.setScalar(1)
    slot.mesh.visible = true
    slot.mat.uniforms.uProgress.value = 0
    slot.mat.uniforms.uSeed.value = Math.random() * 16
    slot.mat.uniforms.uHdr.value = hdr
    slot.mat.uniforms.uCore.value.setHex(coreHex)
    slot.mat.uniforms.uEdge.value.setHex(edgeHex)
    slot.age = 0
    slot.life = Math.max(0.08, life)
    return slot
  }

  // ------------------------------------------------------------------ 5. 工具
  let muzzleTrack = null

  function projectToScreen(pos) {
    if (!camera) return { x: 0.5, y: 0.5 }
    _v3.copy(pos).project(camera)
    return {
      x: Math.min(0.92, Math.max(0.08, _v3.x * 0.5 + 0.5)),
      y: Math.min(0.92, Math.max(0.08, 0.5 - _v3.y * 0.5))
    }
  }

  function resolveWeaponKind(opts, colorHex) {
    if (typeof opts.kind === 'string') return opts.kind
    if (colorHex === 0xffb84d || colorHex === 0xffb44c || colorHex === VFX_PALETTE.scatterHot) return 'scatter'
    if (colorHex === 0x70f5ff) return 'melee'
    return 'rail'
  }

  function basisFromQuat(quat) {
    _right.set(1, 0, 0).applyQuaternion(quat)
    _upv.set(0, 1, 0).applyQuaternion(quat)
  }

  // ------------------------------------------------------------------ 6. 六大动作 API
  function onWeaponFire(opts = {}) {
    const { muzzlePos, muzzleQuat = null, targetPos, recoil = null, colorHex = VFX_PALETTE.plasma, trackMuzzle = null } = opts
    if (!muzzlePos || !targetPos) return false
    const quat = muzzleQuat || camera?.quaternion || _quat.identity()
    const kind = resolveWeaponKind(opts, colorHex)
    basisFromQuat(quat)

    _dir.copy(targetPos).sub(muzzlePos)
    const dist = Math.max(0.35, _dir.length())
    _dir.divideScalar(dist)

    let flashSlot = null
    let lightSlot = null

    if (kind === 'scatter') {
      F.x = muzzlePos.x; F.y = muzzlePos.y; F.z = muzzlePos.z
      F.ax = _dir.x; F.ay = _dir.y; F.az = _dir.z
      F.colorHex = VFX_PALETTE.scatterCore; F.hdr = 2.3; F.size = 0.3; F.life = 0.15; F.style = 1; F.rot = 0
      flashSlot = spawnFlash()

      const pellets = Array.isArray(opts.pelletTargets) && opts.pelletTargets.length ? opts.pelletTargets : null
      const count = pellets ? pellets.length : 9
      for (let i = 0; i < count; i++) {
        let tx = targetPos.x
        let ty = targetPos.y
        let tz = targetPos.z
        if (pellets) {
          tx = pellets[i].x; ty = pellets[i].y; tz = pellets[i].z
        } else {
          const a = (i / Math.max(1, count - 1) - 0.5) * 0.148
          const lift = (Math.random() - 0.5) * 0.05
          tx += (_right.x * Math.tan(a) + _upv.x * lift) * dist
          ty += (_right.y * Math.tan(a) + _upv.y * lift) * dist
          tz += (_right.z * Math.tan(a) + _upv.z * lift) * dist
        }
        _v1.set(tx, ty, tz)
        const d = Math.max(0.35, _v1.distanceTo(muzzlePos))
        const life = Math.min(0.22, d / 160) + 0.07
        ribbonFromTo(muzzlePos, _v1)
        R.vx = 0; R.vy = 0; R.vz = 0
        R.colorHex = i % 2 === 0 ? VFX_PALETTE.scatterCore : VFX_PALETTE.scatterHot
        R.hdr = 3.0; R.width = 0.05; R.tailTaper = 0.35; R.life = life
        R.mode = 1; R.gravity = 0; R.streak = 0.05; R.windowLen = 0.38; R.seed = i
        spawnRibbon()
        R.colorHex = VFX_PALETTE.scatterHot; R.hdr = 0.9; R.width = 0.17; R.life = life + 0.03; R.windowLen = 0.55
        spawnRibbon()
      }
      for (let i = 0; i < 16; i++) {
        const sp = 3.2 + Math.random() * 5.5
        ribbonSpark(
          muzzlePos,
          _dir.x * sp + (Math.random() - 0.5) * 3.4,
          _dir.y * sp + (Math.random() - 0.5) * 2.6,
          _dir.z * sp + (Math.random() - 0.5) * 3.4,
          i % 3 === 0 ? VFX_PALETTE.scatterCore : VFX_PALETTE.scatterHot,
          2.7, 0.026, 0.09 + Math.random() * 0.09, 6.5
        )
      }
      lightSlot = pulseLight(muzzlePos, 0xffb070, 9.5, 11, 0.13)
      screenFx?.addWeaponRecoil(recoil || SCATTER_RECOIL)
      screenFx?.addTrauma(0.3)
    } else {
      flashSlot = flashAt(muzzlePos, VFX_PALETTE.plasmaHot, 3.0, 0.3, 0.12, 0, (Math.random() - 0.5) * 0.36)

      for (let k = 0; k < 2; k++) {
        const side = k === 0 ? 0.014 : -0.014
        _v1.copy(muzzlePos).addScaledVector(_right, side).addScaledVector(_upv, 0.012)
        _v2.copy(muzzlePos).addScaledVector(_dir, -0.44).addScaledVector(_upv, 0.03 + k * 0.02)
        ribbonFromTo(_v1, _v2)
        R.vx = 0; R.vy = 0; R.vz = 0
        R.colorHex = VFX_PALETTE.railArc; R.hdr = 2.8; R.width = 0.06; R.tailTaper = 0.6
        R.life = 0.13 + k * 0.02; R.mode = 2; R.gravity = 0; R.streak = 0.05; R.windowLen = 0.3
        R.seed = Math.random() * 16
        spawnRibbon()
      }

      const life = Math.min(0.26, dist / 260) + 0.12
      ribbonFromTo(muzzlePos, targetPos)
      R.vx = 0; R.vy = 0; R.vz = 0
      R.colorHex = VFX_PALETTE.plasmaHot; R.hdr = 3.4; R.width = 0.07; R.tailTaper = 0.35
      R.life = life; R.mode = 1; R.gravity = 0; R.streak = 0.05; R.windowLen = 0.6; R.seed = 1
      spawnRibbon()
      R.colorHex = VFX_PALETTE.plasma; R.hdr = 1.0; R.width = 0.22; R.life = life + 0.03; R.windowLen = 0.72
      spawnRibbon()

      for (let i = 0; i < 7; i++) {
        const sp = 2.6 + Math.random() * 3.2
        ribbonSpark(
          muzzlePos,
          _dir.x * sp + (Math.random() - 0.5) * 1.6,
          _dir.y * sp + (Math.random() - 0.5) * 1.3,
          _dir.z * sp + (Math.random() - 0.5) * 1.6,
          VFX_PALETTE.plasmaHot, 2.6, 0.02, 0.07 + Math.random() * 0.06, 5.5
        )
      }
      lightSlot = pulseLight(muzzlePos, VFX_PALETTE.plasma, 6.5, 9, 0.1)
      screenFx?.addWeaponRecoil(recoil || RAIL_RECOIL)
      screenFx?.addTrauma(0.16)
    }

    muzzleTrack = trackMuzzle
      ? { fn: trackMuzzle, flash: flashSlot, flashGen: flashSlot ? flashSlot.gen : -1, light: lightSlot, lightGen: lightSlot ? lightSlot.gen : -1 }
      : null
    return true
  }

  function onImpact(opts = {}) {
    const { position, normal = UP, surface = 'metal', crit = false, scale = 1 } = opts
    if (!position) return false
    const hex = surface === 'energy' ? VFX_PALETTE.plasma
      : surface === 'concrete' ? VFX_PALETTE.concrete
        : surface === 'spore' ? VFX_PALETTE.spore
          : surface === 'weakpoint' ? VFX_PALETTE.weak
            : VFX_PALETTE.metalSpark
    const count = Math.max(4, Math.round((crit ? 26 : 14) * scale))
    const speed = crit ? 7.5 : 5.0
    for (let i = 0; i < count; i++) {
      const k = speed * (0.45 + Math.random() * 0.75)
      ribbonSpark(
        position,
        (normal.x + (Math.random() - 0.5) * 1.6) * k,
        (normal.y + Math.random() * 1.1) * k,
        (normal.z + (Math.random() - 0.5) * 1.6) * k,
        crit && i % 2 === 0 ? VFX_PALETTE.weak : hex,
        crit ? 3.3 : 2.6, 0.026, 0.24 + Math.random() * 0.24, 9.8
      )
    }
    if (surface === 'concrete' || surface === 'dust') {
      for (let i = 0; i < 5; i++) {
        ribbonSpark(
          position,
          (normal.x + (Math.random() - 0.5) * 1.2) * 1.6,
          (normal.y + 0.4 + Math.random()) * 1.4,
          (normal.z + (Math.random() - 0.5) * 1.2) * 1.6,
          VFX_PALETTE.dust, 0.55, 0.2, 0.3 + Math.random() * 0.16, 1.5
        )
      }
    }

    _v1.copy(position).addScaledVector(normal, 0.06)
    flashAt(_v1, crit ? VFX_PALETTE.weak : hex, crit ? 3.2 : 2.6, (crit ? 0.64 : 0.38) * scale, crit ? 0.22 : 0.16, 2, Math.random() * 6.2831853)

    _v2.copy(position).addScaledVector(normal, 0.04)
    _quat.setFromUnitVectors(FWD_Z, _v3.copy(normal).normalize())
    RG.x = _v2.x; RG.y = _v2.y; RG.z = _v2.z
    RG.colorHex = crit ? VFX_PALETTE.weak : hex
    RG.color2Hex = VFX_PALETTE.ember
    RG.startScale = 0.12 * scale
    RG.endScale = (crit ? 1.3 : 0.72) * scale
    RG.life = crit ? 0.32 : 0.24
    RG.hdr = crit ? 2.8 : 2.0
    RG.style = 0
    RG.spin = crit ? 3.2 : 1.8
    RG.seed = Math.random() * 16
    spawnRing(_quat)

    spawnDecal(position, normal, (crit ? 0.55 : 0.36) * scale, 0.85, crit ? VFX_PALETTE.weak : VFX_PALETTE.ember)
    _v1.copy(position).addScaledVector(normal, 0.18)
    pulseLight(_v1, crit ? VFX_PALETTE.weak : hex, (crit ? 7.5 : 4.2) * scale, 6.5, crit ? 0.2 : 0.13)

    screenFx?.triggerHitConfirm({ crit })
    if (crit) {
      screenFx?.triggerChroma(0.6)
      screenFx?.triggerRadialBlur({ strength: 0.26 })
    }
    return true
  }

  function onMeleeSlash(opts = {}) {
    const { origin, quaternion, hit = false } = opts
    if (!origin || !quaternion) return false
    _euler.set(0.16, 0, -0.42)
    _quat2.setFromEuler(_euler)
    _quat.copy(quaternion).multiply(_quat2)
    spawnSlash(origin, _quat, 0.24, 2.8, VFX_PALETTE.plasmaHot, 0x2f9bff)

    for (let i = 0; i < 14; i++) {
      const a = -1.0 + (i / 13) * 2.0
      _v1.set(Math.sin(a) * 0.98, 0.06 + Math.sin(a) * 0.06, -Math.cos(a) * 0.98).applyQuaternion(_quat).add(origin)
      const out = 2.4 + Math.random() * 3.2
      ribbonSpark(
        _v1,
        (Math.random() - 0.5) * 1.4 + _v1.x * 0.2,
        0.6 + Math.random() * 1.6,
        (Math.random() - 0.5) * 1.4 + _v1.z * 0.2,
        i % 3 === 0 ? VFX_PALETTE.plasmaHot : 0x4fd8ff,
        2.7, 0.03, 0.16 + Math.random() * 0.14, 4.5 + out * 0.1
      )
    }

    _v2.set(0, 0.05, -1.5).applyQuaternion(quaternion).add(origin)
    if (hit) {
      flashAt(_v2, VFX_PALETTE.plasmaHot, 3.2, 0.82, 0.22, 3, Math.random() * 6.2831853)
      screenFx?.triggerHitstop(0.04)
      screenFx?.triggerChroma(0.55)
      screenFx?.addTrauma(0.42)
    } else {
      screenFx?.addTrauma(0.16)
    }
    pulseLight(_v2, VFX_PALETTE.plasma, hit ? 7.0 : 3.4, 6, 0.13)
    return true
  }

  function onSkillShockwave(opts = {}) {
    const { position, radius = 14, distanceToPlayer = 0 } = opts
    if (!position) return false

    _quat.setFromEuler(_euler.set(-Math.PI / 2, 0, 0))
    RG.x = position.x; RG.y = position.y + 0.07; RG.z = position.z
    RG.colorHex = VFX_PALETTE.plasma; RG.color2Hex = VFX_PALETTE.ember
    RG.startScale = 0.6; RG.endScale = radius; RG.life = 1.9; RG.hdr = 2.3; RG.style = 0; RG.spin = 2.4
    RG.seed = Math.random() * 16
    spawnRing(_quat)

    _quat.setFromEuler(_euler.set(-Math.PI / 2 + 0.55, 0, 0.42))
    RG.x = position.x; RG.y = position.y + 0.75; RG.z = position.z
    RG.colorHex = VFX_PALETTE.plasma; RG.color2Hex = VFX_PALETTE.weak
    RG.startScale = 0.4; RG.endScale = radius * 0.78; RG.life = 1.4; RG.hdr = 2.1; RG.style = 1; RG.spin = -3.0
    RG.seed = Math.random() * 16
    spawnRing(_quat)

    _quat.setFromEuler(_euler.set(-Math.PI / 2 - 0.42, 0, -0.5))
    RG.x = position.x; RG.y = position.y + 1.0; RG.z = position.z
    RG.colorHex = VFX_PALETTE.plasmaHot; RG.color2Hex = VFX_PALETTE.ember
    RG.startScale = 0.35; RG.endScale = radius * 0.55; RG.life = 1.3; RG.hdr = 1.9; RG.style = 1; RG.spin = 3.4
    RG.seed = Math.random() * 16
    spawnRing(_quat)

    _quat.setFromEuler(_euler.set(-Math.PI / 2, 0, 0))
    RG.x = position.x; RG.y = position.y + 0.05; RG.z = position.z
    RG.colorHex = VFX_PALETTE.plasma; RG.color2Hex = VFX_PALETTE.spore
    RG.startScale = radius * 0.16; RG.endScale = radius * 0.34; RG.life = 2.2; RG.hdr = 1.6; RG.style = 1; RG.spin = 1.2
    RG.seed = Math.random() * 16
    spawnRing(_quat)

    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * 6.2831853 + Math.random() * 0.35
      const r0 = 1.6
      const r1 = radius * (0.28 + Math.random() * 0.45)
      _v1.set(position.x + Math.cos(ang) * r0, position.y + 0.35 + Math.random() * 0.5, position.z + Math.sin(ang) * r0)
      _v2.set(position.x + Math.cos(ang) * r1, position.y + 0.3 + Math.random() * 1.5, position.z + Math.sin(ang) * r1)
      ribbonFromTo(_v1, _v2)
      R.vx = 0; R.vy = 0; R.vz = 0
      R.colorHex = i % 3 === 0 ? VFX_PALETTE.ember : VFX_PALETTE.plasma
      R.hdr = 2.6; R.width = 0.2; R.tailTaper = 0.7; R.life = 0.42 + Math.random() * 0.2
      R.mode = 2; R.gravity = 0; R.streak = 0.05; R.windowLen = 0.3; R.seed = Math.random() * 16
      spawnRibbon()
    }

    for (let i = 0; i < 30; i++) {
      const ang = (i / 30) * 6.2831853 + Math.random() * 0.2
      const sp = 5.5 + Math.random() * 6.0
      _v1.set(position.x + Math.cos(ang) * 1.3, position.y + 0.3 + Math.random() * 0.6, position.z + Math.sin(ang) * 1.3)
      ribbonSpark(
        _v1,
        Math.cos(ang) * sp,
        1.2 + Math.random() * 3.8,
        Math.sin(ang) * sp,
        i % 2 === 0 ? VFX_PALETTE.plasma : VFX_PALETTE.ember,
        3.0, 0.036, 0.5 + Math.random() * 0.4, 6.5
      )
    }

    _v2.set(position.x, position.y + 0.6, position.z)
    pulseLight(_v2, VFX_PALETTE.plasma, 6.5, radius * 1.2, 0.6)

    const sp = projectToScreen(_v2)
    screenFx?.triggerShockwave(0.7, { screenX: sp.x, screenY: sp.y })
    screenFx?.triggerRadialBlur({ screenX: sp.x, screenY: sp.y, strength: 0.42 })
    screenFx?.triggerChroma(0.6)
    screenFx?.triggerEmpGlitch(0.45)
    screenFx?.addTrauma(0.72, distanceToPlayer, 26)
    return true
  }

  function onSporeBurst(opts = {}) {
    const { position, radius = 4 } = opts
    if (!position) return false
    _v1.set(position.x, position.y + 0.55, position.z)
    const fire = spawnPlate(firePool, _v1, null, radius * 0.22, radius * 0.5, 0.62, Math.random() * 16)
    fire.mat.uniforms.uEdge.value.setHex(0x6a2c06)
    fire.mat.uniforms.uBody.value.setHex(0xffa02a)
    fire.mat.uniforms.uCore.value.setHex(0xffe9b0)
    fire.mat.uniforms.uHdr.value = 2.1
    const soot = spawnPlate(sootPool, _v1, null, radius * 0.3, radius * 0.68, 1.0, Math.random() * 16)
    soot.mat.uniforms.uEmber.value.setHex(VFX_PALETTE.spore)
    soot.mat.uniforms.uAlpha.value = 0.62

    for (let i = 0; i < 40; i++) {
      const ang = Math.random() * 6.2831853
      const sp = 1.2 + Math.random() * 3.4
      ribbonSpark(
        _v1,
        Math.cos(ang) * sp,
        0.8 + Math.random() * 2.6,
        Math.sin(ang) * sp,
        i % 4 === 0 ? 0xffe9b0 : VFX_PALETTE.spore,
        1.5, 0.2, 0.5 + Math.random() * 0.4, 0.8
      )
      ribbonSlots[(ribbonCursor + MAX_RIBBONS - 1) % MAX_RIBBONS].mode = 3
    }

    spawnDecal(position, UP, radius * 0.5, 0.85, VFX_PALETTE.spore)
    pulseLight(_v1, VFX_PALETTE.spore, 8.5, radius * 2.2, 0.4)
    screenFx?.addTrauma(0.4, opts.distanceToPlayer || 0, 24)
    return true
  }

  function onExplosion(opts = {}) {
    const { position, radius = 1.6, distanceToPlayer = 0 } = opts
    if (!position) return false
    _v1.set(position.x, position.y + radius * 0.35, position.z)
    spawnPlate(firePool, _v1, null, radius * 0.35, radius, 0.52, Math.random() * 16)
    _v2.set(position.x + radius * 0.28, position.y + radius * 0.62, position.z - radius * 0.2)
    const second = spawnPlate(firePool, _v2, null, radius * 0.22, radius * 0.66, 0.44, Math.random() * 16)
    second.mat.uniforms.uBody.value.setHex(0xff8a2a)
    const soot = spawnPlate(sootPool, _v1, null, radius * 0.45, radius * 1.3, 0.95, Math.random() * 16)
    soot.mat.uniforms.uAlpha.value = 0.74

    for (let i = 0; i < 26; i++) {
      const ang = Math.random() * 6.2831853
      const sp = 3.5 + Math.random() * 7.5
      ribbonSpark(
        _v1,
        Math.cos(ang) * sp,
        1.5 + Math.random() * 5.5,
        Math.sin(ang) * sp,
        i % 3 === 0 ? 0xfff0c8 : VFX_PALETTE.ember,
        3.0, 0.032, 0.28 + Math.random() * 0.24, 9.8
      )
    }

    spawnDecal(position, UP, radius * 0.9, 0.85, VFX_PALETTE.ember)
    pulseLight(_v1, 0xff9a4a, 11, radius * 3.2, 0.36)
    const sp = projectToScreen(_v1)
    screenFx?.triggerShockwave(0.7, { screenX: sp.x, screenY: sp.y })
    screenFx?.triggerRadialBlur({ screenX: sp.x, screenY: sp.y, strength: 0.42 })
    screenFx?.addTrauma(0.5, distanceToPlayer, 24)
    return true
  }

  function onEnemyDestroyed(opts = {}) {
    const { position, radius = 1.2 } = opts
    if (!position) return false
    onExplosion({ position, radius, distanceToPlayer: opts.distanceToPlayer || 0 })
    for (let i = 0; i < 22; i++) {
      const ang = Math.random() * 6.2831853
      const r = Math.random() * radius * 0.7
      _v1.set(position.x + Math.cos(ang) * r, position.y + Math.random() * radius * 0.8, position.z + Math.sin(ang) * r)
      ribbonSpark(
        _v1,
        Math.cos(ang) * 0.8,
        1.6 + Math.random() * 2.4,
        Math.sin(ang) * 0.8,
        i % 2 === 0 ? VFX_PALETTE.weak : VFX_PALETTE.spore,
        1.6, 0.22, 0.45 + Math.random() * 0.3, -0.6
      )
      ribbonSlots[(ribbonCursor + MAX_RIBBONS - 1) % MAX_RIBBONS].mode = 3
    }
    return true
  }

  function onMovementBurst(opts = {}) {
    const { position, direction = null, kind = 'slide' } = opts
    if (!position) return false
    const count = kind === 'dash' ? 18 : 13
    for (let i = 0; i < count; i++) {
      const back = 1.6 + Math.random() * 3.2
      const dx = direction ? -direction.x * back : (Math.random() - 0.5) * 2.4
      const dz = direction ? -direction.z * back : (Math.random() - 0.5) * 2.4
      ribbonSpark(
        position,
        dx + (Math.random() - 0.5) * 2.2,
        0.5 + Math.random() * 1.5,
        dz + (Math.random() - 0.5) * 2.2,
        i % 4 === 0 ? VFX_PALETTE.spore : VFX_PALETTE.dust,
        0.6, 0.24, 0.3 + Math.random() * 0.2, 1.2
      )
      ribbonSlots[(ribbonCursor + MAX_RIBBONS - 1) % MAX_RIBBONS].mode = 3
    }
    screenFx?.setMovementState({ sliding: kind === 'slide', sprinting: kind === 'dash' })
    return true
  }

  function onPlayerDamaged(opts = {}) {
    const { angleRad = 0, severity = 0.7, hpRatio = 1 } = opts
    screenFx?.triggerDirectionalDamage(angleRad, severity)
    screenFx?.setHealthRatio(hpRatio)
    return true
  }

  function triggerEffect(name, opts = {}) {
    switch (name) {
      case 'primary_fire':
      case 'rail_fire':
        return onWeaponFire({ ...opts, kind: 'rail' })
      case 'secondary_fire':
      case 'scatter_fire':
        return onWeaponFire({ ...opts, kind: 'scatter' })
      case 'hit_and_crit':
        return onImpact(opts)
      case 'melee':
        return onMeleeSlash(opts)
      case 'skill':
      case 'engine_resonance':
        return onSkillShockwave(opts)
      case 'spore_burst':
        return onSporeBurst(opts)
      case 'explosion':
        return onExplosion(opts)
      case 'enemy_destroyed':
        return onEnemyDestroyed(opts)
      case 'movement':
        return onMovementBurst(opts)
      case 'player_damaged':
        return onPlayerDamaged(opts)
      default:
        return false
    }
  }

  // ------------------------------------------------------------------ 7. 帧更新（零分配）
  function update(simDt = 1 / 60, rawDt = simDt) {
    const dt = Math.min(0.1, Math.max(0, simDt))
    time += Math.min(0.1, Math.max(0, rawDt))
    ribbonMat.uniforms.uTime.value = time
    flashMat.uniforms.uTime.value = time

    let w = 0
    for (let i = 0; i < MAX_RIBBONS; i++) {
      const p = ribbonSlots[i]
      if (!p.alive) continue
      p.age += dt
      if (p.age >= p.life) {
        p.alive = false
        continue
      }
      if (p.mode === 0 || p.mode === 3) {
        p.vy -= p.gravity * dt
        p.hx += p.vx * dt
        p.hy += p.vy * dt
        p.hz += p.vz * dt
        p.tx = p.hx - p.vx * p.streak
        p.ty = p.hy - p.vy * p.streak
        p.tz = p.hz - p.vz * p.streak
      }
      const i3 = w * 3
      const i4 = w * 4
      const i2 = w * 2
      tailArr[i3] = p.tx; tailArr[i3 + 1] = p.ty; tailArr[i3 + 2] = p.tz
      headArr[i3] = p.hx; headArr[i3 + 1] = p.hy; headArr[i3 + 2] = p.hz
      radArr[i3] = p.r; radArr[i3 + 1] = p.g; radArr[i3 + 2] = p.b
      shapeArr[i4] = p.width
      shapeArr[i4 + 1] = p.tailTaper
      shapeArr[i4 + 2] = p.age / p.life
      shapeArr[i4 + 3] = p.mode
      extraArr[i2] = p.windowLen
      extraArr[i2 + 1] = p.seed
      w++
    }
    activeRibbonCount = w
    ribbonGeo.instanceCount = w
    if (w > 0) {
      tailAttr.clearUpdateRanges(); tailAttr.addUpdateRange(0, w * 3); tailAttr.needsUpdate = true
      headAttr.clearUpdateRanges(); headAttr.addUpdateRange(0, w * 3); headAttr.needsUpdate = true
      radAttr.clearUpdateRanges(); radAttr.addUpdateRange(0, w * 3); radAttr.needsUpdate = true
      shapeAttr.clearUpdateRanges(); shapeAttr.addUpdateRange(0, w * 4); shapeAttr.needsUpdate = true
      extraAttr.clearUpdateRanges(); extraAttr.addUpdateRange(0, w * 2); extraAttr.needsUpdate = true
    }

    let fw = 0
    for (let i = 0; i < MAX_FLASHES; i++) {
      const p = flashSlots[i]
      if (!p.alive) continue
      p.age += dt
      if (p.age >= p.life) {
        p.alive = false
        continue
      }
      const i3 = fw * 3
      const i4 = fw * 4
      centerArr[i3] = p.x; centerArr[i3 + 1] = p.y; centerArr[i3 + 2] = p.z
      axisArr[i3] = p.ax; axisArr[i3 + 1] = p.ay; axisArr[i3 + 2] = p.az
      colorArr[i3] = p.r; colorArr[i3 + 1] = p.g; colorArr[i3 + 2] = p.b
      paramsArr[i4] = p.size
      paramsArr[i4 + 1] = p.age / p.life
      paramsArr[i4 + 2] = p.style
      paramsArr[i4 + 3] = p.rot
      fw++
    }
    flashGeo.instanceCount = fw
    if (fw > 0) {
      centerAttr.clearUpdateRanges(); centerAttr.addUpdateRange(0, fw * 3); centerAttr.needsUpdate = true
      axisAttr.clearUpdateRanges(); axisAttr.addUpdateRange(0, fw * 3); axisAttr.needsUpdate = true
      colorAttr.clearUpdateRanges(); colorAttr.addUpdateRange(0, fw * 3); colorAttr.needsUpdate = true
      paramsAttr.clearUpdateRanges(); paramsAttr.addUpdateRange(0, fw * 4); paramsAttr.needsUpdate = true
    }

    for (let i = 0; i < lightPool.length; i++) {
      const s = lightPool[i]
      if (s.life <= 0) continue
      s.age += dt
      if (s.age >= s.life) {
        s.life = 0
        s.light.intensity = 0
      } else {
        const k = 1 - s.age / s.life
        s.light.intensity = s.peak * k * k
      }
    }

    for (let i = 0; i < ringPool.length; i++) {
      const r = ringPool[i]
      if (r.life <= 0) continue
      r.age += dt
      if (r.age >= r.life) {
        r.life = 0
        r.mesh.visible = false
        continue
      }
      const t = r.age / r.life
      const ease = 1 - Math.pow(1 - t, 3)
      r.mesh.scale.setScalar(r.startScale + (r.endScale - r.startScale) * ease)
      r.mat.uniforms.uProgress.value = t
      r.mat.uniforms.uTime.value = time
      r.mat.uniforms.uSpin.value += r.spin * dt
    }

    for (let pi = 0; pi < PLATE_POOLS.length; pi++) {
      const pool = PLATE_POOLS[pi]
      for (let si = 0; si < pool.length; si++) {
        const s = pool[si]
        if (s.life <= 0) continue
        s.age += dt
        if (s.age >= s.life) {
          s.life = 0
          s.mesh.visible = false
          continue
        }
        const t = s.age / s.life
        const ease = 1 - Math.pow(1 - t, 2.4)
        s.mesh.scale.setScalar(s.startScale + (s.endScale - s.startScale) * ease)
        s.mat.uniforms.uAge.value = t
        if (s.billboard && camera) s.mesh.quaternion.copy(camera.quaternion)
      }
    }

    for (let i = 0; i < decalPool.length; i++) {
      const d = decalPool[i]
      if (d.life <= 0) continue
      d.age += dt
      if (d.age >= d.life) {
        d.life = 0
        d.mesh.visible = false
        continue
      }
      d.mat.uniforms.uAge.value = d.age / d.life
    }

    for (let i = 0; i < slashPool.length; i++) {
      const s = slashPool[i]
      if (s.life <= 0) continue
      s.age += dt
      if (s.age >= s.life) {
        s.life = 0
        s.mesh.visible = false
        continue
      }
      s.mat.uniforms.uProgress.value = s.age / s.life
    }

    if (muzzleTrack) {
      const live = Boolean(muzzleTrack.flash && muzzleTrack.flash.alive && muzzleTrack.flash.gen === muzzleTrack.flashGen)
      const lightLive = Boolean(muzzleTrack.light && muzzleTrack.light.life > 0 && muzzleTrack.light.gen === muzzleTrack.lightGen)
      if (live || lightLive) {
        muzzleTrack.fn(_v1, _quat2)
        if (live) {
          muzzleTrack.flash.x = _v1.x
          muzzleTrack.flash.y = _v1.y
          muzzleTrack.flash.z = _v1.z
        }
        if (lightLive) muzzleTrack.light.light.position.copy(_v1)
      } else {
        muzzleTrack = null
      }
    }
  }

  function reset() {
    for (let i = 0; i < MAX_RIBBONS; i++) ribbonSlots[i].alive = false
    for (let i = 0; i < MAX_FLASHES; i++) flashSlots[i].alive = false
    ribbonGeo.instanceCount = 0
    flashGeo.instanceCount = 0
    activeRibbonCount = 0
    muzzleTrack = null
    for (const s of lightPool) {
      s.life = 0
      s.light.intensity = 0
    }
    for (const pool of ALL_POOLS) {
      for (const s of pool) {
        s.life = 0
        s.mesh.visible = false
      }
    }
  }

  function prewarm(renderer, cam = camera) {
    if (!renderer?.compile || !cam) return
    const prevRibbon = ribbonGeo.instanceCount
    const prevFlash = flashGeo.instanceCount
    const prevVis = []
    for (const pool of ALL_POOLS) for (const s of pool) prevVis.push(s.mesh.visible)
    try {
      ribbonGeo.instanceCount = Math.max(1, prevRibbon)
      flashGeo.instanceCount = Math.max(1, prevFlash)
      for (const pool of ALL_POOLS) for (const s of pool) s.mesh.visible = true
      renderer.compile(scene, cam)
    } catch {
      /* 预热失败不阻塞运行期 */
    } finally {
      ribbonGeo.instanceCount = prevRibbon
      flashGeo.instanceCount = prevFlash
      let k = 0
      for (const pool of ALL_POOLS) for (const s of pool) s.mesh.visible = prevVis[k++]
    }
  }

  const feedbackChannels = {
    movement: ['fov_kick', 'camera_bank', 'polar_speed_needles', 'slide_dust_ribbons'],
    fire: ['hdr_muzzle_flash', 'traveling_ribbon_tracer', 'weapon_spring_recoil', 'camera_trauma', 'muzzle_point_light'],
    impact: ['soft_spark_ribbons', 'impact_flash_ring', 'hit_chroma_flash', 'scorch_decal', 'impact_point_light'],
    melee: ['hdr_blade_arc', 'hitstop_freeze', 'camera_trauma', 'parry_starburst', 'spark_ribbons'],
    skill: ['multi_axis_rings', 'chain_arc_ribbons', 'camera_trauma', 'shockwave_screen_fx', 'nova_point_light', 'radial_blur'],
    damage: ['directional_damage_arc', 'camera_trauma', 'low_hp_vignette', 'heartbeat_desaturation']
  }

  function getAudit() {
    const feedbackDimensions = {}
    for (const [k, list] of Object.entries(feedbackChannels)) feedbackDimensions[k] = list.length
    const activeRings = ringPool.filter(r => r.life > 0).length
    const activePlates = firePool.filter(s => s.life > 0).length + sootPool.filter(s => s.life > 0).length
    const activeDecals = decalPool.filter(d => d.life > 0).length
    const activeSlashes = slashPool.filter(s => s.life > 0).length
    let activeFlashes = 0
    for (let i = 0; i < MAX_FLASHES; i++) if (flashSlots[i].alive) activeFlashes++
    return {
      schema: 'action-fps-pipeline/vfx-audit/v1',
      sdk: 'bespoke-native-three-webgl2',
      mode: 'bespoke',
      taaSafeScreenLayer: true,
      shadowOptOutEnforced: true,
      pooledZeroAlloc: true,
      registeredEffects: VFX_EFFECT_KINDS.length,
      effectKinds: VFX_EFFECT_KINDS,
      activeTotal: activeRibbonCount + activeRings + activePlates + activeDecals + activeSlashes + activeFlashes,
      activeTracers: activeRibbonCount,
      activeRings,
      activeFlashes,
      activePlates,
      activeDecals,
      activeSlashes,
      activeLights: lightPool.filter(s => s.life > 0).length,
      screenFx: screenFx?.getTelemetry?.() || null,
      feedbackChannels,
      feedbackDimensions
    }
  }

  function dispose() {
    reset()
    scene?.remove?.(root)
    ribbonGeo.dispose()
    ribbonMat.dispose()
    flashGeo.dispose()
    flashMat.dispose()
    quadGeo.dispose()
    slashGeo.dispose()
    for (const pool of ALL_POOLS) {
      for (const s of pool) s.mat.dispose()
    }
  }

  return {
    engine: null,
    markVfxMesh,
    registerEffects: () => VFX_EFFECT_KINDS,
    bindAction: NOOP,
    triggerEffect,
    onWeaponFire,
    onImpact,
    onMeleeSlash,
    onSkillShockwave,
    onSporeBurst,
    onExplosion,
    onEnemyDestroyed,
    onMovementBurst,
    onPlayerDamaged,
    prewarm,
    reset,
    update,
    getAudit,
    getAuditSnapshot: getAudit,
    dispose
  }
}
