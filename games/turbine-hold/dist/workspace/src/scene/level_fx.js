/**
 * S04 氛围与体量特效层（全部为静态单帧可读的 3D 体积 / 粒子，不依赖屏幕叠加）
 *
 * - 蒸汽羽流 / 雾团：相机朝向实例化面片（软边 + fbm 侵蚀）
 * - 钠灯光锥：实例化圆锥（沿轴衰减 + 视角厚度近似）
 * - 冷却水泄漏水幕：抛物线带状网格 + 落点水雾
 * - 管道滴水：实例化下落条纹
 * - 金属火星：实例化速度对齐丝带（弹道 + 重力）
 * - 引导激光：相机朝向光束丝带（核心 + 雾散晕）
 * - 辉光点：敌人眼部 / Boss 核心 / 激光命中点 / 短路点 / 警示灯
 *
 * 全部网格标记 prismShadow:false / prismContact:false / noLOD:true，透明不写深度，
 * 并从 foundation.localProbe 捕获中排除（见 level_scene.js）。
 */
import * as THREE from 'three'
import { mulberry32 } from './level_kit.js'
import { LAYOUT } from './level_layout_data.js'
import { BOSS_CORE_GLOW_LOCAL } from './level_actors.js'

const GLSL_NOISE = [
  'float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
  'float vnoise(vec2 p) {',
  '  vec2 i = floor(p);',
  '  vec2 f = fract(p);',
  '  f = f * f * (3.0 - 2.0 * f);',
  '  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);',
  '}',
  'float fbm(vec2 p) {',
  '  float a = 0.5;',
  '  float s = 0.0;',
  '  for (int i = 0; i < 4; i++) {',
  '    s += a * vnoise(p);',
  '    p = p * 2.03 + 11.7;',
  '    a *= 0.5;',
  '  }',
  '  return s;',
  '}'
].join('\n')

const PUFF_VERT = [
  'attribute vec3 aOrigin;',
  'attribute vec3 aTravel;',
  'attribute vec4 aShape;',
  'attribute vec4 aMotion;',
  'attribute vec3 aTint;',
  'uniform float uTime;',
  'varying vec2 vUv;',
  'varying float vAlpha;',
  'varying float vSeed;',
  'varying vec3 vTint;',
  'void main() {',
  '  float seed = aShape.w;',
  '  float life = fract(uTime * aMotion.x + seed);',
  '  vec3 center = aOrigin + aTravel * life;',
  '  float sway = aMotion.y * life;',
  '  center.x += sin(life * 5.3 + seed * 37.0 + uTime * 0.6) * sway;',
  '  center.z += cos(life * 4.1 + seed * 19.0 + uTime * 0.45) * sway;',
  '  center.y += aMotion.z * life * life;',
  '  float size = mix(aShape.x, aShape.y, life);',
  '  vec4 mv = viewMatrix * vec4(center, 1.0);',
  '  mv.xy += position.xy * vec2(size * aMotion.w, size);',
  '  gl_Position = projectionMatrix * mv;',
  '  vUv = uv;',
  '  vSeed = seed;',
  '  vTint = aTint;',
  '  vAlpha = aShape.z * smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.45, 1.0, life));',
  '}'
].join('\n')

const PUFF_FRAG = [
  'uniform float uTime;',
  'varying vec2 vUv;',
  'varying float vAlpha;',
  'varying float vSeed;',
  'varying vec3 vTint;',
  GLSL_NOISE,
  'void main() {',
  '  vec2 q = vUv - 0.5;',
  '  float r = length(q) * 2.0;',
  '  float soft = 1.0 - smoothstep(0.2, 1.0, r);',
  '  float n = fbm(q * 3.4 + vec2(vSeed * 21.0, vSeed * 13.0 + uTime * 0.1));',
  '  float a = soft * smoothstep(0.2, 0.75, n + 0.3 * (1.0 - r)) * vAlpha;',
  '  if (a < 0.003) discard;',
  '  gl_FragColor = vec4(vTint * (0.7 + 0.55 * n), a);',
  '}'
].join('\n')

const CONE_VERT = [
  'attribute vec3 aApex;',
  'attribute vec3 aCone;',
  'attribute vec3 aTint;',
  'varying vec3 vNormalW;',
  'varying vec3 vPosW;',
  'varying float vAxial;',
  'varying vec3 vTint;',
  'void main() {',
  '  float radius = aCone.x;',
  '  float height = aCone.y;',
  '  vec3 world = aApex + vec3(position.x * radius, (position.y - 0.5) * height, position.z * radius);',
  '  vNormalW = normalize(vec3(normal.x / radius, normal.y / height, normal.z / radius));',
  '  vPosW = world;',
  '  vAxial = 0.5 - position.y;',
  '  vTint = aTint * aCone.z;',
  '  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);',
  '}'
].join('\n')

const CONE_FRAG = [
  'varying vec3 vNormalW;',
  'varying vec3 vPosW;',
  'varying float vAxial;',
  'varying vec3 vTint;',
  'void main() {',
  '  vec3 V = normalize(cameraPosition - vPosW);',
  '  float facing = abs(dot(normalize(vNormalW), V));',
  '  float body = pow(facing, 1.7);',
  '  float axial = smoothstep(0.0, 0.05, vAxial) * pow(max(0.0, 1.0 - vAxial), 1.35);',
  '  gl_FragColor = vec4(vTint * body * axial, 1.0);',
  '}'
].join('\n')

const GLOW_VERT = [
  'attribute vec3 aCenter;',
  'attribute vec4 aGlow;',
  'attribute vec3 aTint;',
  'uniform float uTime;',
  'varying vec2 vUv;',
  'varying vec3 vColor;',
  'void main() {',
  '  float flick = 1.0 + aGlow.z * sin(uTime * 9.0 + aGlow.w * 40.0) * sin(uTime * 3.7 + aGlow.w * 17.0);',
  '  vec4 mv = viewMatrix * vec4(aCenter, 1.0);',
  '  mv.xy += position.xy * aGlow.x;',
  '  gl_Position = projectionMatrix * mv;',
  '  vUv = uv;',
  '  vColor = aTint * aGlow.y * flick;',
  '}'
].join('\n')

const GLOW_FRAG = [
  'varying vec2 vUv;',
  'varying vec3 vColor;',
  'void main() {',
  '  vec2 q = (vUv - 0.5) * 2.0;',
  '  float r = length(q);',
  '  float core = exp(-r * r * 18.0);',
  '  float halo = pow(max(0.0, 1.0 - r), 3.0);',
  '  gl_FragColor = vec4(vColor * (core * 1.6 + halo * 0.55), 1.0);',
  '}'
].join('\n')

const DRIP_VERT = [
  'attribute vec3 aFrom;',
  'attribute vec4 aDrop;',
  'uniform float uTime;',
  'varying vec2 vUv;',
  'varying float vFade;',
  'void main() {',
  '  float h = max(0.05, aFrom.y - aDrop.x);',
  '  float tFall = sqrt(2.0 * h / 9.8);',
  '  float cycle = tFall + 0.9;',
  '  float t = mod(uTime * aDrop.y + aDrop.z * cycle, cycle);',
  '  float y = aFrom.y - 4.9 * t * t;',
  '  float len = min(aDrop.w, 0.05 + 9.8 * t * 0.05);',
  '  vec4 mv = viewMatrix * vec4(aFrom.x, max(y, aDrop.x), aFrom.z, 1.0);',
  '  mv.y += (position.y + 0.5) * len;',
  '  mv.x += position.x * 0.035;',
  '  gl_Position = projectionMatrix * mv;',
  '  vUv = uv;',
  '  vFade = step(t, tFall) * (0.35 + 0.65 * smoothstep(0.0, 0.4, t));',
  '}'
].join('\n')

const DRIP_FRAG = [
  'uniform vec3 uTint;',
  'varying vec2 vUv;',
  'varying float vFade;',
  'void main() {',
  '  float across = 1.0 - abs(vUv.x - 0.5) * 2.0;',
  '  float along = smoothstep(0.0, 0.2, vUv.y) * (1.0 - smoothstep(0.65, 1.0, vUv.y));',
  '  gl_FragColor = vec4(uTint * vFade * across * across * along, 1.0);',
  '}'
].join('\n')

const SPARK_VERT = [
  'attribute vec3 aOrigin;',
  'attribute vec3 aVelocity;',
  'attribute vec4 aSpark;',
  'uniform float uTime;',
  'varying vec2 vUv;',
  'varying float vFade;',
  'void main() {',
  '  float life = aSpark.y;',
  '  float t = fract(uTime * aSpark.z + aSpark.x) * life;',
  '  vec3 g = vec3(0.0, -9.8, 0.0);',
  '  vec3 p1 = aOrigin + aVelocity * t + 0.5 * g * t * t;',
  '  float dt = 0.07;',
  '  float t0 = max(0.0, t - dt);',
  '  vec3 p0 = aOrigin + aVelocity * t0 + 0.5 * g * t0 * t0;',
  '  vec4 v1 = viewMatrix * vec4(p1, 1.0);',
  '  vec4 v0 = viewMatrix * vec4(p0, 1.0);',
  '  vec2 dir = v1.xy - v0.xy;',
  '  float len = max(length(dir), 1e-4);',
  '  dir /= len;',
  '  vec2 nrm = vec2(-dir.y, dir.x);',
  '  vec4 mv = mix(v0, v1, position.y + 0.5);',
  '  mv.xy += nrm * position.x * aSpark.w;',
  '  gl_Position = projectionMatrix * mv;',
  '  vUv = uv;',
  '  vFade = (1.0 - t / life) * smoothstep(0.0, 0.08, t / life);',
  '}'
].join('\n')

const SPARK_FRAG = [
  'uniform vec3 uTint;',
  'varying vec2 vUv;',
  'varying float vFade;',
  'void main() {',
  '  float across = 1.0 - abs(vUv.x - 0.5) * 2.0;',
  '  float comet = smoothstep(0.0, 0.7, vUv.y);',
  '  gl_FragColor = vec4(uTint * vFade * across * across * comet, 1.0);',
  '}'
].join('\n')

const LASER_VERT = [
  'uniform vec3 uA;',
  'uniform vec3 uB;',
  'uniform float uWidth;',
  'varying vec2 vUv;',
  'void main() {',
  '  vec3 p = mix(uA, uB, position.y + 0.5);',
  '  vec4 va = viewMatrix * vec4(uA, 1.0);',
  '  vec4 vb = viewMatrix * vec4(uB, 1.0);',
  '  vec4 vp = viewMatrix * vec4(p, 1.0);',
  '  vec2 dir = normalize(vb.xy - va.xy + vec2(1e-5, 0.0));',
  '  vec2 nrm = vec2(-dir.y, dir.x);',
  '  vp.xy += nrm * position.x * uWidth;',
  '  gl_Position = projectionMatrix * vp;',
  '  vUv = uv;',
  '}'
].join('\n')

const LASER_FRAG = [
  'uniform vec3 uTint;',
  'uniform float uGain;',
  'uniform float uTime;',
  'varying vec2 vUv;',
  'void main() {',
  '  float across = abs(vUv.x - 0.5) * 2.0;',
  '  float core = exp(-across * across * 60.0);',
  '  float halo = pow(max(0.0, 1.0 - across), 2.5);',
  '  float pulse = 0.86 + 0.14 * sin(vUv.y * 42.0 - uTime * 6.0);',
  '  gl_FragColor = vec4(uTint * uGain * (core * 2.2 + halo * 0.5) * pulse, 1.0);',
  '}'
].join('\n')

const FLAME_FRAG = [
  'uniform vec3 uTint;',
  'uniform float uGain;',
  'uniform float uTime;',
  'varying vec2 vUv;',
  'void main() {',
  '  float across = abs(vUv.x - 0.5) * 2.0;',
  '  float taper = 1.0 - smoothstep(0.0, 1.0, vUv.y);',
  '  float a = across / mix(0.3, 1.0, taper);',
  '  float core = exp(-a * a * 9.0);',
  '  float halo = pow(max(0.0, 1.0 - a), 2.0);',
  '  float flick = 0.82 + 0.18 * sin(vUv.y * 23.0 - uTime * 21.0) * sin(uTime * 13.0);',
  '  gl_FragColor = vec4(uTint * uGain * (core * 1.5 + halo * 0.45) * taper * flick, 1.0);',
  '}'
].join('\n')

const WATER_VERT = [
  'varying vec2 vUv;',
  'void main() {',
  '  vUv = uv;',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '}'
].join('\n')

const WATER_FRAG = [
  'uniform float uTime;',
  'uniform vec3 uTint;',
  'varying vec2 vUv;',
  GLSL_NOISE,
  'void main() {',
  '  float across = abs(vUv.x - 0.5) * 2.0;',
  '  float streak = fbm(vec2(vUv.x * 9.0, vUv.y * 1.5 - uTime * 2.3));',
  '  float fine = vnoise(vec2(vUv.x * 27.0, vUv.y * 8.0 - uTime * 4.8));',
  '  float edge = 1.0 - smoothstep(0.45, 1.0, across);',
  '  float body = edge * (0.07 + 0.24 * smoothstep(0.32, 0.86, streak));',
  '  float glint = edge * pow(smoothstep(0.58, 0.98, streak * 0.62 + fine * 0.48), 2.0) * 1.9;',
  '  float a = clamp(body + glint * 0.75, 0.0, 1.0) * smoothstep(0.0, 0.05, vUv.y);',
  '  gl_FragColor = vec4(uTint * (body * 0.55 + glint), a * 0.85);',
  '}'
].join('\n')

function quadGeometry(count, attributes) {
  const base = new THREE.PlaneGeometry(1, 1)
  const geo = new THREE.InstancedBufferGeometry()
  geo.index = base.index
  geo.setAttribute('position', base.attributes.position)
  geo.setAttribute('uv', base.attributes.uv)
  for (const [name, array, itemSize] of attributes) {
    geo.setAttribute(name, new THREE.InstancedBufferAttribute(array, itemSize))
  }
  geo.instanceCount = count
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 8, 0), 90)
  return geo
}

function fxMesh(geo, material, name) {
  const mesh = new THREE.Mesh(geo, material)
  mesh.name = name
  mesh.frustumCulled = false
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.userData.prismShadow = false
  mesh.userData.prismContact = false
  mesh.userData.noLOD = true
  mesh.renderOrder = 10
  return mesh
}

function additive(extra) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    ...extra
  })
}

/** 平台 / 走道 / 检修台顶面高度（滴水落点用） */
function floorAt(x, z) {
  if (x >= -10 && x <= 10 && z >= 16 && z <= 26) return 4.5
  if (x >= 13 && x <= 18 && z >= -16 && z <= 20) return 3.6
  if (x >= -20 && x <= -15 && z >= -18 && z <= 20) return 3.0
  if (x >= -7 && x <= 7 && z >= 0 && z <= 9) return 1.2
  return 0
}

const WARM = [0.95, 0.8, 0.62]
const COOL = [0.45, 0.56, 0.62]
const NEUTRAL = [0.75, 0.76, 0.72]

const PUFF_DEFS = [
  { origin: [0, 2.75, -13.5], travel: [0, 7.2, 0], size0: 0.35, size1: 2.8, alpha: 0.3, rate: 0.22, sway: 0.55, lift: 0.6, count: 16, tint: WARM },
  { origin: [-2.2, 1.6, -13.5], travel: [-0.5, 4.6, 0.3], size0: 0.25, size1: 1.8, alpha: 0.24, rate: 0.26, sway: 0.4, lift: 0.4, count: 10, tint: WARM },
  { origin: [2.27, 4.03, 5.3], socket: 'socket_wing_l', travel: [1.1, 4.4, 0], size0: 0.3, size1: 2.0, alpha: 0.28, rate: 0.3, sway: 0.35, lift: 0.3, count: 12, tint: WARM },
  { origin: [-0.67, 4.03, 5.3], socket: 'socket_wing_r', travel: [-1.1, 4.4, 0], size0: 0.3, size1: 2.0, alpha: 0.28, rate: 0.3, sway: 0.35, lift: 0.3, count: 12, tint: WARM },
  { origin: [0.9, 7.4, -3.2], travel: [0.9, 4.2, 0.7], size0: 0.3, size1: 2.2, alpha: 0.22, rate: 0.2, sway: 0.5, lift: 0.5, count: 10, tint: WARM },
  { origin: [-20.6, 3.9, 1.0], travel: [1.6, 2.2, 0.4], size0: 0.22, size1: 1.5, alpha: 0.2, rate: 0.32, sway: 0.3, lift: 0.4, count: 8, tint: NEUTRAL },
  { origin: [7.5, 6.8, 3.5], travel: [-1.4, -0.6, 0], size0: 0.25, size1: 1.1, alpha: 0.2, rate: 0.5, sway: 0.15, lift: 0, count: 6, tint: COOL },
  { origin: [4.83, 1.35, 3.5], travel: [0, 1.4, 0], size0: 0.35, size1: 1.5, alpha: 0.2, rate: 0.55, sway: 0.35, lift: 0.2, count: 8, tint: COOL },
  { origin: [0.4, 0.5, -30.5], travel: [0, 3.2, 3.0], size0: 1.2, size1: 3.0, alpha: 0.1, rate: 0.12, sway: 0.5, lift: 0.2, count: 8, tint: COOL },
  { origin: [0, 1.2, -21.5], travel: [0, 1.6, 0.8], size0: 3.2, size1: 5.0, alpha: 0.05, rate: 0.06, sway: 0.6, lift: 0.1, count: 5, tint: COOL },
  { origin: [-13.5, 1.2, -4], travel: [0, 1.4, 0.5], size0: 3.0, size1: 4.6, alpha: 0.06, rate: 0.06, sway: 0.5, lift: 0.1, count: 5, tint: COOL },
  { origin: [-13.4, 0.25, 0.4], travel: [0.2, 3.4, 0], size0: 0.25, size1: 1.6, alpha: 0.24, rate: 0.3, sway: 0.35, lift: 0.3, count: 10, tint: NEUTRAL },
  { origin: [10.5, 1.2, -3], travel: [0, 1.2, 0.4], size0: 2.8, size1: 4.2, alpha: 0.05, rate: 0.06, sway: 0.5, lift: 0.1, count: 4, tint: COOL },
  { origin: [0, 0.9, 20.5], travel: [0, 0.8, 0], size0: 3.0, size1: 4.2, alpha: 0.06, rate: 0.07, sway: 0.4, lift: 0.1, count: 5, tint: WARM },
  { origin: [15.5, 4.6, 0], travel: [0, 1.0, 0], size0: 2.2, size1: 3.2, alpha: 0.07, rate: 0.07, sway: 0.4, lift: 0.1, count: 4, tint: COOL },
  { origin: [-17.5, 4.0, 0], travel: [0, 1.0, 0], size0: 2.2, size1: 3.2, alpha: 0.07, rate: 0.07, sway: 0.4, lift: 0.1, count: 4, tint: COOL },
  { origin: [0, 1.4, 12], travel: [0, 0.8, 0], size0: 3.5, size1: 5.0, alpha: 0.04, rate: 0.05, sway: 0.6, lift: 0.1, count: 4, tint: COOL },
  { origin: [0, 12.5, -6], travel: [0, 1.2, 0], size0: 4.0, size1: 6.0, alpha: 0.04, rate: 0.05, sway: 0.6, lift: 0, count: 4, tint: WARM }
]

const DRIP_SOURCES = [
  [-12, 15.6, 6], [6, 15.6, -8], [-6, 15.6, 14], [10, 15.6, 12], [-16, 15.6, -10], [16, 15.6, -18],
  [0, 15.6, -18], [-3, 15.6, 2], [3, 15.6, 22], [-8, 15.6, 20], [12, 15.6, -2], [-2, 15.6, -12],
  [-20.6, 4.2, -11], [-20.6, 4.2, -5], [-20.6, 4.2, 1], [-20.6, 4.2, 7],
  [20.6, 4.2, -11], [20.6, 4.2, -5], [20.6, 4.2, 1], [20.6, 4.2, 7],
  [-19.9, 6.2, -13], [-19.9, 6.2, -7], [-19.9, 6.2, -1], [-19.9, 6.2, 5], [-19.9, 6.2, 11],
  [19.9, 6.2, -13], [19.9, 6.2, -7], [19.9, 6.2, -1], [19.9, 6.2, 5], [19.9, 6.2, 11],
  [-4, 8.6, -12], [4, 8.6, 4],
  [9, 6.6, 3.5], [12, 6.6, 3.5], [15, 6.6, 3.5], [18, 6.6, 3.5],
  [-3, 7.32, -4], [3, 7.32, -4], [-9, 7.32, -4]
]

/** 冷却水断口：起点 / 初速 / 落点高度（检修平台顶面 1.2m） */
const WATER_START = new THREE.Vector3(7.5, 6.8, 3.5)
const WATER_VELOCITY = new THREE.Vector3(-2.4, 0.4, 0)
const WATER_FLOOR = 1.2
const WATER_WIDTH = 1.1
const WATER_SEGMENTS = 26

/** 引导激光：哨兵眼部 → 控制平台北缘护栏 */
const LASER_TARGET = new THREE.Vector3(4.0, 5.35, 16.12)

export function buildLevelFx({ scene, actors, disposables }) {
  const root = new THREE.Group()
  root.name = 'level::fx'
  scene.add(root)
  const time = { value: 0 }
  const rnd = mulberry32(4242)

  // 1) 蒸汽羽流与雾团
  const origins = []
  const travels = []
  const shapes = []
  const motions = []
  const tints = []
  const bossAnchor = actors.anchors.boss_warden
  const bossCenter = new THREE.Vector3().setFromMatrixPosition(bossAnchor.matrix)
  for (const def of PUFF_DEFS) {
    let origin = def.origin
    let travel = def.travel
    const socket = def.socket ? bossAnchor.sockets[def.socket] : null
    if (socket) {
      const ox = socket.x - bossCenter.x
      const oz = socket.z - bossCenter.z
      const len = Math.hypot(ox, oz) || 1
      const reach = Math.abs(def.travel[0])
      origin = [socket.x, socket.y, socket.z]
      travel = [(ox / len) * reach, def.travel[1], (oz / len) * reach]
    }
    for (let i = 0; i < def.count; i++) {
      origins.push(origin[0], origin[1], origin[2])
      travels.push(travel[0], travel[1], travel[2])
      shapes.push(def.size0, def.size1, def.alpha, rnd())
      motions.push(def.rate * (0.75 + rnd() * 0.5), def.sway, def.lift, 1)
      tints.push(def.tint[0], def.tint[1], def.tint[2])
    }
  }
  const puffGeo = quadGeometry(origins.length / 3, [
    ['aOrigin', new Float32Array(origins), 3],
    ['aTravel', new Float32Array(travels), 3],
    ['aShape', new Float32Array(shapes), 4],
    ['aMotion', new Float32Array(motions), 4],
    ['aTint', new Float32Array(tints), 3]
  ])
  const puffMat = new THREE.ShaderMaterial({
    uniforms: { uTime: time },
    vertexShader: PUFF_VERT,
    fragmentShader: PUFF_FRAG,
    transparent: true,
    depthWrite: false
  })
  root.add(fxMesh(puffGeo, puffMat, 'fx::puffs'))
  disposables.push(puffGeo, puffMat)

  // 2) 钠灯光锥（28 盏高棚灯，光源透镜位于 y=13.04）
  const apexes = []
  const cones = []
  const coneTints = []
  for (let z = -24; z <= 24; z += 8) {
    for (const x of [-15, -5, 5, 15]) {
      apexes.push(x, 13.04, z)
      cones.push(3.4, 13.04, 0.035)
      coneTints.push(1.0, 0.72, 0.36)
    }
  }
  const coneBase = new THREE.ConeGeometry(1, 1, 28, 1, true)
  const coneGeo = new THREE.InstancedBufferGeometry()
  coneGeo.index = coneBase.index
  coneGeo.setAttribute('position', coneBase.attributes.position)
  coneGeo.setAttribute('normal', coneBase.attributes.normal)
  coneGeo.setAttribute('aApex', new THREE.InstancedBufferAttribute(new Float32Array(apexes), 3))
  coneGeo.setAttribute('aCone', new THREE.InstancedBufferAttribute(new Float32Array(cones), 3))
  coneGeo.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(coneTints), 3))
  coneGeo.instanceCount = apexes.length / 3
  coneGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 8, 0), 90)
  const coneMat = additive({ vertexShader: CONE_VERT, fragmentShader: CONE_FRAG })
  root.add(fxMesh(coneGeo, coneMat, 'fx::light_cones'))
  disposables.push(coneGeo, coneMat)

  // 3) 冷却水泄漏水幕（抛物线带状网格）
  const g = 9.8
  const drop = WATER_START.y - WATER_FLOOR
  const tEnd = (WATER_VELOCITY.y + Math.sqrt(WATER_VELOCITY.y * WATER_VELOCITY.y + 2 * g * drop)) / g
  const waterPos = []
  const waterUv = []
  const waterIdx = []
  // 十字双带：任意机位都能看到水幕厚度
  const waterAxes = [[0, 0, 1, 1], [1, 0, 0, 0.55]]
  for (const [ax, ay, az, scale] of waterAxes) {
    const start = waterPos.length / 3
    const half = (WATER_WIDTH / 2) * scale
    for (let i = 0; i <= WATER_SEGMENTS; i++) {
      const t = (i / WATER_SEGMENTS) * tEnd
      const x = WATER_START.x + WATER_VELOCITY.x * t
      const y = WATER_START.y + WATER_VELOCITY.y * t - 0.5 * g * t * t
      const z = WATER_START.z + WATER_VELOCITY.z * t
      waterPos.push(x - ax * half, y - ay * half, z - az * half, x + ax * half, y + ay * half, z + az * half)
      waterUv.push(0, i / WATER_SEGMENTS, 1, i / WATER_SEGMENTS)
      if (i < WATER_SEGMENTS) {
        const k = start + i * 2
        waterIdx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
      }
    }
  }
  const waterGeo = new THREE.BufferGeometry()
  waterGeo.setAttribute('position', new THREE.Float32BufferAttribute(waterPos, 3))
  waterGeo.setAttribute('uv', new THREE.Float32BufferAttribute(waterUv, 2))
  waterGeo.setIndex(waterIdx)
  waterGeo.computeBoundingSphere()
  const waterMat = new THREE.ShaderMaterial({
    uniforms: { uTime: time, uTint: { value: new THREE.Vector3(0.72, 0.9, 1.02) } },
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  })
  root.add(fxMesh(waterGeo, waterMat, 'fx::water_curtain'))
  disposables.push(waterGeo, waterMat)

  // 4) 管道滴水
  const from = []
  const drops = []
  for (const [x, y, z] of DRIP_SOURCES) {
    const floorY = floorAt(x, z)
    for (let k = 0; k < 2; k++) {
      from.push(x + (rnd() - 0.5) * 0.3, y, z + (rnd() - 0.5) * 0.3)
      drops.push(floorY, 0.75 + rnd() * 0.5, rnd(), 0.35 + rnd() * 0.35)
    }
  }
  const dripGeo = quadGeometry(from.length / 3, [
    ['aFrom', new Float32Array(from), 3],
    ['aDrop', new Float32Array(drops), 4]
  ])
  const dripMat = additive({
    uniforms: { uTime: time, uTint: { value: new THREE.Vector3(0.55, 0.75, 0.85) } },
    vertexShader: DRIP_VERT,
    fragmentShader: DRIP_FRAG
  })
  root.add(fxMesh(dripGeo, dripMat, 'fx::drips'))
  disposables.push(dripGeo, dripMat)

  // 5) 金属火星（短路点 + 焊蜂焊枪 + Boss 核心）
  const sparkOrigins = []
  const sparkVelocities = []
  const sparkParams = []
  const sparkSets = [
    { origin: new THREE.Vector3(-11.6, 1.47, 2.9), count: 130, speed: [2.2, 5.4], up: 0.62, life: [0.5, 0.95], width: 0.024, spread: 0.9 },
    { origin: actors.anchors.bee_a.sockets.socket_muzzle, count: 26, speed: [1.4, 4.2], up: -0.2, life: [0.45, 0.9], width: 0.018, spread: 0.8 },
    { origin: actors.anchors.bee_b.sockets.socket_muzzle, count: 22, speed: [1.4, 4.2], up: -0.2, life: [0.45, 0.9], width: 0.018, spread: 0.8 },
    { origin: BOSS_CORE_GLOW_LOCAL.clone().applyMatrix4(actors.anchors.boss_warden.matrix), count: 24, speed: [2.0, 5.0], up: 0.6, life: [0.5, 0.95], width: 0.02, spread: 1 }
  ]
  for (const set of sparkSets) {
    for (let i = 0; i < set.count; i++) {
      const theta = rnd() * Math.PI * 2
      const lift = set.up + (rnd() - 0.5) * 1.2 * set.spread
      const speed = set.speed[0] + rnd() * (set.speed[1] - set.speed[0])
      const horizontal = Math.sqrt(Math.max(0.05, 1 - Math.min(0.95, lift * lift)))
      sparkOrigins.push(set.origin.x, set.origin.y, set.origin.z)
      sparkVelocities.push(Math.cos(theta) * horizontal * speed, lift * speed, Math.sin(theta) * horizontal * speed)
      sparkParams.push(rnd(), set.life[0] + rnd() * (set.life[1] - set.life[0]), 0.7 + rnd() * 0.6, set.width)
    }
  }
  const sparkGeo = quadGeometry(sparkOrigins.length / 3, [
    ['aOrigin', new Float32Array(sparkOrigins), 3],
    ['aVelocity', new Float32Array(sparkVelocities), 3],
    ['aSpark', new Float32Array(sparkParams), 4]
  ])
  const sparkMat = additive({
    side: THREE.DoubleSide,
    uniforms: { uTime: time, uTint: { value: new THREE.Vector3(7.0, 3.0, 0.8) } },
    vertexShader: SPARK_VERT,
    fragmentShader: SPARK_FRAG
  })
  root.add(fxMesh(sparkGeo, sparkMat, 'fx::sparks'))
  disposables.push(sparkGeo, sparkMat)

  // 6) 引导激光（哨兵枪口 → 控制平台护栏）
  const sentinelFront = new THREE.Vector3(0, 0, -1).transformDirection(actors.anchors.sentinel_east.matrix)
  const laserFrom = actors.anchors.sentinel_east.sockets.socket_muzzle.clone().addScaledVector(sentinelFront, 0.3)
  const laserGeo = new THREE.PlaneGeometry(1, 1)
  const laserMat = additive({
    side: THREE.DoubleSide,
    uniforms: {
      uA: { value: laserFrom },
      uB: { value: LASER_TARGET.clone() },
      uWidth: { value: 0.8 },
      uTint: { value: new THREE.Vector3(1.0, 0.16, 0.1) },
      uGain: { value: 4.5 },
      uTime: time
    },
    vertexShader: LASER_VERT,
    fragmentShader: LASER_FRAG
  })
  const laserMesh = fxMesh(laserGeo, laserMat, 'fx::guidance_laser')
  laserMesh.frustumCulled = false
  root.add(laserMesh)
  disposables.push(laserGeo, laserMat)

  // 6b) 焊蜂焊枪焰柱（相机朝向带状）
  const flameGeo = new THREE.PlaneGeometry(1, 1)
  disposables.push(flameGeo)
  for (const id of ['bee_a', 'bee_b']) {
    const from = actors.anchors[id].sockets.socket_muzzle.clone()
    const dir = new THREE.Vector3(0, 0, -1).transformDirection(actors.anchors[id].matrix)
    const flameMat = additive({
      side: THREE.DoubleSide,
      uniforms: {
        uA: { value: from },
        uB: { value: from.clone().addScaledVector(dir, 0.95) },
        uWidth: { value: 0.42 },
        uTint: { value: new THREE.Vector3(1.0, 0.62, 0.24) },
        uGain: { value: 5.0 },
        uTime: time
      },
      vertexShader: LASER_VERT,
      fragmentShader: FLAME_FRAG
    })
    const flameMesh = fxMesh(flameGeo, flameMat, 'fx::flame_' + id)
    flameMesh.frustumCulled = false
    root.add(flameMesh)
    disposables.push(flameMat)
  }

  // 7) 辉光点
  const glowCenters = []
  const glowParams = []
  const glowTints = []
  const addGlow = (position, tint, size, gain, flicker) => {
    glowCenters.push(position.x, position.y, position.z)
    glowParams.push(size, gain, flicker, rnd())
    glowTints.push(tint[0], tint[1], tint[2])
  }
  const RED = [1.0, 0.22, 0.12]
  const AMBER = [1.0, 0.62, 0.16]
  const CYAN = [0.55, 0.85, 1.0]
  const ORANGE = [1.0, 0.45, 0.12]
  addGlow(actors.anchors.sentinel_east.sockets.socket_head, RED, 0.5, 5.0, 0.15)
  addGlow(actors.anchors.sentinel_tunnel.sockets.socket_head, RED, 0.5, 5.0, 0.15)
  for (const id of ['sentinel_east', 'sentinel_tunnel']) {
    const anchor = actors.anchors[id]
    const front = new THREE.Vector3(0, 0, -1).transformDirection(anchor.matrix)
    addGlow(anchor.sockets.socket_muzzle.clone().addScaledVector(front, 0.3), RED, 0.55, 5.5, 0.15)
  }
  addGlow(actors.anchors.hound_gallery.sockets.socket_head, RED, 0.34, 5.0, 0.2)
  addGlow(actors.anchors.hound_wall.sockets.socket_head, RED, 0.34, 5.0, 0.2)
  addGlow(actors.anchors.bee_a.sockets.socket_muzzle, [1.0, 0.8, 0.5], 0.34, 6.5, 0.3)
  addGlow(actors.anchors.bee_b.sockets.socket_muzzle, [1.0, 0.8, 0.5], 0.34, 6.5, 0.3)
  addGlow(actors.anchors.boss_warden.sockets.socket_head, ORANGE, 0.6, 5.0, 0.15)
  addGlow(BOSS_CORE_GLOW_LOCAL.clone().applyMatrix4(actors.anchors.boss_warden.matrix), ORANGE, 1.2, 2.6, 0.12)
  addGlow(LASER_TARGET, RED, 0.42, 5.0, 0.2)
  addGlow(new THREE.Vector3(-11.6, 1.47, 2.9), [1.0, 0.6, 0.2], 0.3, 3.4, 0.8)
  for (const cluster of LAYOUT.cover) {
    const anchor = cluster.full[0] || cluster.half[0]
    if (!anchor) continue
    const top = cluster.full[0] ? 2.18 : 1.03
    addGlow(new THREE.Vector3(anchor[0] + 0.5, anchor[1] + top + 0.2, anchor[2]), RED, 0.55, 3.2, 0.5)
  }
  addGlow(new THREE.Vector3(-5.5, 8.05, -25.85), RED, 0.85, 4.6, 0.5)
  addGlow(new THREE.Vector3(5.5, 8.05, -25.85), RED, 0.85, 4.6, 0.5)
  const glowGeo = quadGeometry(glowCenters.length / 3, [
    ['aCenter', new Float32Array(glowCenters), 3],
    ['aGlow', new Float32Array(glowParams), 4],
    ['aTint', new Float32Array(glowTints), 3]
  ])
  const glowMat = additive({ uniforms: { uTime: time }, vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG })
  root.add(fxMesh(glowGeo, glowMat, 'fx::glows'))
  disposables.push(glowGeo, glowMat)

  return {
    root,
    laser: { from: laserFrom, to: LASER_TARGET.clone() },
    update(seconds) {
      time.value = seconds
    }
  }
}
