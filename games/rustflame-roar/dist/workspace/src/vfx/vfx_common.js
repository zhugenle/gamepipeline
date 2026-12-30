/**
 * S05B 特效共享底座（Knowledge 去 SDK · 纯 Three.js + GLSL）
 *
 * - 零本地特效 SDK：仅依赖公开标准 `three` 与原生 GLSL / WebGL2
 * - VFX 网格统一安全标记：castShadow=false / receiveShadow=false / raycast=noop /
 *   shadowOptOut / contactShadowOptOut / noLOD / dynamicBounds
 * - 共享 GLSL 噪声块（hash / value noise / fbm）与本作色板（art_bible.vfx_plan.palette）
 * - 热路径零分配：所有模块在 update(dt) 内不得 new 向量/矩阵/颜色/数组
 */

import * as THREE from 'three'

const NOOP = () => {}

/** 本作唯一特效色源（design/art_bible.json → vfx_plan.palette + color_script.accent_10） */
export const VFX_PALETTE = Object.freeze({
  flameCore: 0xfff3c4, // 焰心
  flameMid: 0xff7a1a, // 焰中 / 喷火橙
  flameDeep: 0xc2260e, // 焰底 / 深火
  arcBlue: 0x4fd8ff, // 冷蓝电弧 / 焊弧
  sparkGold: 0xffc400, // 火星 / 目标黄
  smokeDark: 0x1b1714, // 浓烟
  oilSheen: 0x3b2a1e, // 机油油膜反光
  dangerRed: 0xff3b2f, // 危险红（预警 / 受击）
  chromeSteel: 0xc9cfd6, // 镀铬钢
  rustPlate: 0x2a1e17
})

/**
 * 标记一个特效网格 / 组：关闭投影与接触阴影、关闭 LOD、禁用射线拾取。
 * 所有 S05B 模块创建的 Mesh / Group / InstancedMesh 都必须经过此函数。
 */
export function markVfxMesh(node) {
  if (!node) return node
  node.castShadow = false
  node.receiveShadow = false
  node.frustumCulled = false
  node.raycast = NOOP
  node.userData = {
    ...(node.userData || {}),
    prismShadow: false,
    prismContact: false,
    shadowOptOut: true,
    contactShadowOptOut: true,
    noLOD: true,
    dynamicBounds: true
  }
  return node
}

/** 共享 GLSL 噪声（WebGL2 / GLSL ES 3.00 与 Three ShaderMaterial 均可直接内嵌） */
export const GLSL_NOISE = /* glsl */ `
float hash11(float n) { return fract(sin(n * 127.1) * 43758.5453123); }
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float hash31(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123); }
float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i);
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
             mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
}
float fbm2(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise2(p);
    p = p * 2.03 + vec2(13.7, 7.3);
    a *= 0.5;
  }
  return s;
}
float fbm3(vec3 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise3(p);
    p = p * 2.02 + vec3(5.3, 11.7, 3.1);
    a *= 0.5;
  }
  return s;
}
`

/** 确定性伪随机（避免 Math.random 造成连拍不可复现） */
export function makeSeededRandom(seed = 7) {
  let state = seed >>> 0
  return function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

/** 创建可复用的 GPU 实例化四边形几何（单 DrawCall 池用） */
export function createInstancedQuad() {
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.instanceCount = 0
  return geometry
}
