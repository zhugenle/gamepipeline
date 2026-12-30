/**
 * Main Menu 3D Stage —— 核堆暴雨 · REACTOR STORM (S05 · 3A 高保真重构)
 *
 * 100% 全屏 3D 暴雨舞台（零厚重黑框）：
 *   - 中景：真实 S03/S04 反应堆厂房（level_scene.js 提供，本文件不改动场景几何）
 *   - 正中：压迫感 Boss `enemy_boss.glb`（MELTDOWN OVERSEER）立于青蓝核反应堆正前方，胸口猩红核心自发光
 *   - 双侧：左右对称悬停的电弧蜂群 `enemy_wasp.glb`（带青蓝能量辉光）
 *   - 右前：18–22° 三四分英雄姿态的 3D 武器展示台（冷白/青蓝边缘轮廓高光 + 线圈自发光）
 *   - 武器后方：青蓝全息工程标尺环（加色混合，被武器真实遮挡）
 *   - 菜单态隐藏正中挡脸的 K05/K09 掩体实例（进入 playing 立即原样恢复）
 *
 * 3D 资产严格沿用 S03 精修入库 GLB 与 S04 Lookdev Mode C 实机场景，不复刻概念图背景里的造型。
 *
 * 性能约束：
 *   - 菜单组零灯光（新增几何全部为 MeshBasic / 自发光注入），不触发 NUM_*_LIGHTS 着色器重编译
 *   - 零 per-frame 分配（全部使用模块级 scratch 向量 / 四元数 / 矩阵）
 *   - 零 `renderer.render(` 旁路：剪影由 CPU 侧三角投影生成，不占用额外 WebGL 上下文
 */

import * as THREE from 'three'
import { createAssetLoader } from './asset_loader.js'

const HERO_DIR = 'assets/models/hero/'
const WEAPON_PATHS = [
  HERO_DIR + 'weapon_primary.glb',
  HERO_DIR + 'weapon_secondary.glb',
  HERO_DIR + 'weapon_melee.glb'
]
const BOSS_PATH = HERO_DIR + 'enemy_boss.glb'
const WASP_PATH = HERO_DIR + 'enemy_wasp.glb'

/** 菜单机位：低机位仰视（眼高 0.85m），Boss 立于反应堆正前方并居中，反应堆青蓝光柱在 Boss 身后升起 */
export const MENU_CAMERA = {
  position: [0, 0.85, 19.1],
  target: [0, 1.7, 9.5],
  fov: 50
}

/** Boss 站位：堆前中轴空地（K05 掩体簇在菜单态隐藏），正面（模型 -Z）朝向镜头 */
const BOSS_ANCHOR = { x: 0, y: 0, z: 9.5, yaw: Math.PI }

/** Boss 胸口猩红核心：模型正面装甲实测 z≈-1.36 @ y=3.6，核心贴在装甲外侧 6cm */
const BOSS_CORE = { x: 0, y: 3.68, z: -1.42, radius: 0.25 }

/** 电弧蜂群：左右严格镜像的双编队（近景主蜂 + 远景僚机） */
const WASP_FORMATION = [
  { side: -1, x: 3.6, y: 3.5, z: 10.3, scale: 1.32, phase: 0.0 },
  { side: 1, x: 3.6, y: 3.5, z: 10.3, scale: 1.32, phase: 1.7 },
  { side: -1, x: 3.4, y: 6.6, z: 5.5, scale: 0.95, phase: 3.1 },
  { side: 1, x: 3.4, y: 6.6, z: 5.5, scale: 0.95, phase: 4.6 }
]

/** 展示台：相机空间偏移（+X 右 / -Z 前）+ 三四分英雄姿态 + 缓慢偏航摆动 + 悬浮起伏 */
const SHOWCASE = {
  offset: [0.39, -0.065, -1.4],
  targetWidth: 1.03,
  yaw: 0.349,          // 20° 三四分偏航：枪口转向镜头（近大远小）
  yawAmp: 0.045,
  yawSpeed: 0.5,
  topTilt: 0.349,      // 20° 顶面翻向镜头，露出导轨与瞄具
  screenRoll: 0.244,   // 14° 屏幕内斜角：枪口向下、枪托上扬
  bobAmp: 0.012,
  bobSpeed: 0.9,
  switchSec: 0.6,
  switchSpin: Math.PI * 1.25
}

/** 武器后方全息工程标尺环（相机空间，深度大于武器 → 被武器真实遮挡） */
const HOLO = {
  depth: 1.85,
  ringSize: 0.834,
  ringSpin: 0.05,
  smallSize: 0.27,
  smallOffset: [1.104, -0.276]
}

/** 菜单态隐藏的掩体实例（design/level_layout.json#cover_clusters 的 K05 / K09） */
const HIDDEN_COVERS = [
  { asset: 'arch_cover_shield_wall', x: 0, z: 13.4 },
  { asset: 'arch_cover_low_barrier', x: -3.4, z: 12.0 },
  { asset: 'arch_cover_low_barrier', x: 3.4, z: 12.0 },
  { asset: 'arch_cover_shield_wall', x: 0, z: 20.6 }
]

const Y_AXIS = new THREE.Vector3(0, 1, 0)
const X_AXIS = new THREE.Vector3(1, 0, 0)
const Z_AXIS = new THREE.Vector3(0, 0, 1)

/** 武器基础姿态：枪口（局部 -Z）指向屏幕左侧，侧面（局部 YZ 平面）正对镜头 */
const SHOWCASE_BASIS = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(1, 0, 0)
  )
)

const _v = new THREE.Vector3()
const _fwd = new THREE.Vector3()
const _m = new THREE.Matrix4()
const _qYaw = new THREE.Quaternion()
const _qRoll = new THREE.Quaternion()
const _qTop = new THREE.Quaternion()
const _hiddenMatrix = new THREE.Matrix4().makeScale(1e-6, 1e-6, 1e-6)

/**
 * 由真实 GLB 三角面 CPU 投影生成侧视剪影（枪口朝左），供 ARMORY 卡片复用。
 * 不创建第二个 WebGL 上下文，也不调用 renderer.render。
 */
function buildSideSilhouette(root, width = 440, height = 160) {
  const cv = document.createElement('canvas')
  cv.width = width
  cv.height = height
  const ctx = cv.getContext('2d')
  if (!ctx) return cv

  root.updateMatrixWorld(true)
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert()
  const front = []
  const back = []
  let minU = Infinity
  let maxU = -Infinity
  let minV = Infinity
  let maxV = -Infinity
  const a = new THREE.Vector3()

  root.traverse(node => {
    if (!node.isMesh) return
    const geo = node.geometry
    const pos = geo && geo.attributes && geo.attributes.position
    if (!pos) return
    _m.multiplyMatrices(inv, node.matrixWorld)
    const idx = geo.index
    const count = idx ? idx.count : pos.count
    for (let i = 0; i < count; i++) {
      a.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(_m)
      if (a.z < minU) minU = a.z
      if (a.z > maxU) maxU = a.z
      if (a.y < minV) minV = a.y
      if (a.y > maxV) maxV = a.y
    }
  })
  if (!front.length && !back.length && minU === Infinity) return cv

  const pad = 8
  const su = Math.max(1e-4, maxU - minU)
  const sv = Math.max(1e-4, maxV - minV)
  const scale = Math.min((width - pad * 2) / su, (height - pad * 2) / sv)
  const ox = (width - su * scale) / 2
  const oy = (height - sv * scale) / 2

  // 二次遍历：按屏幕空间绕向把三角分到正面 / 背面两组
  const tri = [0, 0, 0, 0, 0, 0]
  root.traverse(node => {
    if (!node.isMesh) return
    const geo = node.geometry
    const pos = geo && geo.attributes && geo.attributes.position
    if (!pos) return
    _m.multiplyMatrices(inv, node.matrixWorld)
    const idx = geo.index
    const count = idx ? idx.count : pos.count
    for (let i = 0; i + 2 < count; i += 3) {
      for (let k = 0; k < 3; k++) {
        a.fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(_m)
        tri[k * 2] = ox + (a.z - minU) * scale
        tri[k * 2 + 1] = height - (oy + (a.y - minV) * scale)
      }
      const area = (tri[2] - tri[0]) * (tri[5] - tri[1]) - (tri[4] - tri[0]) * (tri[3] - tri[1])
      const group = area >= 0 ? front : back
      for (let k = 0; k < 6; k++) group.push(tri[k])
    }
  })

  // 按投影后的绕向分组填充：闭合网格的正面与背面三角绕向相反，
  // 若混在同一条 path 里会被 nonzero 规则相互抵消成空洞。
  const groups = [front, back]
  ctx.fillStyle = '#ffffff'
  for (let g = 0; g < groups.length; g++) {
    const group = groups[g]
    ctx.beginPath()
    for (let i = 0; i + 5 < group.length; i += 6) {
      ctx.moveTo(group[i], group[i + 1])
      ctx.lineTo(group[i + 2], group[i + 3])
      ctx.lineTo(group[i + 4], group[i + 5])
      ctx.closePath()
    }
    ctx.fill()
  }
  return cv
}

/** 径向渐变画布（核心 / 光晕 / 能量辉光共用） */
function createGlowCanvas(size, stops) {
  const cv = document.createElement('canvas')
  cv.width = cv.height = size
  const ctx = cv.getContext('2d')
  if (!ctx) return cv
  const c = size / 2
  const g = ctx.createRadialGradient(c, c, 0, c, c, c)
  for (let i = 0; i < stops.length; i++) g.addColorStop(stops[i][0], stops[i][1])
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  return cv
}

function canvasTexture(cv) {
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

/**
 * 由 albedo 反推自发光贴图：只点亮高饱和青蓝像素（S03 武器的线圈视窗 / 蜂群电弧部件），
 * 其余区域写入极暗托底色，让英雄武器在暴雨夜景中可读而不发灰。
 */
function buildCyanGlowTexture(map, floor = [26, 40, 52]) {
  const img = map && map.image
  if (!img || !img.width || !img.height) return null
  const size = 512
  const cv = document.createElement('canvas')
  cv.width = cv.height = size
  const ctx = cv.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  try {
    ctx.drawImage(img, 0, 0, size, size)
  } catch (err) {
    return null
  }
  let data
  try {
    data = ctx.getImageData(0, 0, size, size)
  } catch (err) {
    return null
  }
  const px = data.data
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i]
    const g = px[i + 1]
    const b = px[i + 2]
    const cool = Math.min(g, b) - r
    const k = cool <= 18 ? 0 : Math.min(1, (cool - 18) / 70)
    const lum = Math.max(r, g, b) / 255
    const e = k * k * (3 - 2 * k) * Math.min(1, lum * 1.6)
    px[i] = Math.min(255, floor[0] + r * e * 0.14)
    px[i + 1] = Math.min(255, floor[1] + g * e * 0.94)
    px[i + 2] = Math.min(255, floor[2] + b * e)
    px[i + 3] = 255
  }
  ctx.putImageData(data, 0, 0)
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.flipY = false
  tex.wrapS = map.wrapS
  tex.wrapT = map.wrapT
  tex.channel = map.channel
  tex.repeat.copy(map.repeat)
  tex.offset.copy(map.offset)
  tex.rotation = map.rotation
  tex.needsUpdate = true
  return tex
}

/**
 * 线圈视窗 albedo 压暗副本：原贴图青色窗口接近青白，IBL 高光叠加自发光后被 ACES 洗成白色；
 * 这里把高饱和青像素压成暗青，让饱和青自发光成为主色（仅作用于菜单展示台材质副本）。
 */
function buildCoilAlbedoTexture(map, { darken = 0.7 } = {}) {
  const img = map && map.image
  if (!img || !img.width || !img.height) return null
  const size = Math.min(1024, img.width)
  const cv = document.createElement('canvas')
  cv.width = cv.height = size
  const ctx = cv.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  try {
    ctx.drawImage(img, 0, 0, size, size)
  } catch (err) {
    return null
  }
  let data
  try {
    data = ctx.getImageData(0, 0, size, size)
  } catch (err) {
    return null
  }
  const px = data.data
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i]
    const g = px[i + 1]
    const b = px[i + 2]
    const cool = Math.min(g, b) - r
    if (cool <= 24) continue
    const k = Math.min(1, (cool - 24) / 50)
    const f = 1 - darken * k
    px[i] = Math.round(r * f * 0.5)
    px[i + 1] = Math.round(g * f)
    px[i + 2] = Math.round(b * f)
    px[i + 3] = 255
  }
  ctx.putImageData(data, 0, 0)
  const tex = new THREE.CanvasTexture(cv)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.flipY = false
  tex.wrapS = map.wrapS
  tex.wrapT = map.wrapT
  tex.channel = map.channel
  tex.repeat.copy(map.repeat)
  tex.offset.copy(map.offset)
  tex.rotation = map.rotation
  tex.anisotropy = map.anisotropy || 1
  tex.needsUpdate = true
  return tex
}

/** 冷白/青蓝菲涅尔边缘轮廓高光：注入到标准材质自发光项，零额外灯光、零额外 draw call */
function applyRim(material, { color, power, strength }) {
  const rimColor = new THREE.Color(color)
  material.onBeforeCompile = shader => {
    shader.uniforms.fpsRimColor = { value: rimColor }
    shader.uniforms.fpsRimPower = { value: power }
    shader.uniforms.fpsRimStrength = { value: strength }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 fpsRimColor;\nuniform float fpsRimPower;\nuniform float fpsRimStrength;'
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n' +
        '{\n' +
        '  float fpsRim = pow( 1.0 - saturate( dot( normalize( normal ), normalize( vViewPosition ) ) ), fpsRimPower );\n' +
        '  fpsRim *= 0.55 + 0.45 * saturate( normal.y * 0.5 + 0.5 );\n' +
        '  totalEmissiveRadiance += fpsRimColor * fpsRim * fpsRimStrength;\n' +
        '}'
      )
  }
  material.customProgramCacheKey = () => 'fps-rim-' + power + '-' + strength
  material.needsUpdate = true
  return material
}

/**
 * 展示台 / Boss / 蜂群专用材质副本：
 *   - 显式绑定 scene.environment（否则 material.envMapIntensity 会被 scene.environmentIntensity 覆盖）
 *   - 提升 IBL 反射 + 线圈自发光贴图 + 冷白/青蓝边缘高光
 * 克隆材质只作用于菜单实例，不触碰 S03 入库 GLB 与 S04 场景中的任何原始材质。
 */
function prepareMaterials(root, scene, opts) {
  const cache = new Map()
  root.traverse(node => {
    if (!node.isMesh) return
    const source = node.material
    const list = Array.isArray(source) ? source : [source]
    const boosted = list.map(mat => {
      if (!mat || !mat.isMeshStandardMaterial) return mat
      if (cache.has(mat)) return cache.get(mat)
      const copy = mat.clone()
      if (scene.environment) {
        copy.envMap = scene.environment
        copy.envMapIntensity = opts.envIntensity
      }
      const glow = opts.glow ? buildCyanGlowTexture(copy.map, opts.glowFloor) : null
      if (glow) {
        copy.emissive = new THREE.Color(0xffffff)
        copy.emissiveMap = glow
        copy.emissiveIntensity = opts.glowIntensity
        if (opts.coilAlbedo) {
          const albedo = buildCoilAlbedoTexture(copy.map, opts.coilAlbedo)
          if (albedo) copy.map = albedo
        }
      } else {
        copy.emissive = new THREE.Color(opts.fallbackEmissive)
        copy.emissiveIntensity = 1
      }
      applyRim(copy, opts.rim)
      cache.set(mat, copy)
      return copy
    })
    node.material = Array.isArray(source) ? boosted : boosted[0]
  })
}

/** 主全息标尺环：细线外环 + 2° 刻度 + 四段加粗弧 + 虚线内环 + 十字准线 */
function buildHoloRingTexture(size = 1024) {
  const cv = document.createElement('canvas')
  cv.width = cv.height = size
  const ctx = cv.getContext('2d')
  if (!ctx) return cv
  const c = size / 2
  const R = size * 0.46

  const glow = ctx.createRadialGradient(c, c, R * 0.15, c, c, R * 1.06)
  glow.addColorStop(0, 'rgba(57,230,255,0)')
  glow.addColorStop(0.78, 'rgba(57,230,255,0.045)')
  glow.addColorStop(0.95, 'rgba(57,230,255,0.11)')
  glow.addColorStop(1, 'rgba(57,230,255,0)')
  ctx.fillStyle = glow
  ctx.beginPath()
  ctx.arc(c, c, R * 1.06, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = 'rgba(132,238,255,0.88)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(c, c, R, 0, Math.PI * 2)
  ctx.stroke()

  ctx.strokeStyle = 'rgba(132,238,255,0.34)'
  ctx.lineWidth = 1.5
  ctx.setLineDash([5, 9])
  ctx.beginPath()
  ctx.arc(c, c, R * 0.88, 0, Math.PI * 2)
  ctx.stroke()
  ctx.setLineDash([])

  for (let deg = 0; deg < 360; deg += 2) {
    const a = (deg * Math.PI) / 180
    const major = deg % 30 === 0
    const mid = deg % 10 === 0
    const r0 = R * (major ? 0.948 : mid ? 0.968 : 0.982)
    ctx.strokeStyle = major ? 'rgba(214,248,255,0.96)' : mid ? 'rgba(132,238,255,0.72)' : 'rgba(132,238,255,0.46)'
    ctx.lineWidth = major ? 2.4 : 1.2
    ctx.beginPath()
    ctx.moveTo(c + Math.cos(a) * r0, c + Math.sin(a) * r0)
    ctx.lineTo(c + Math.cos(a) * R, c + Math.sin(a) * R)
    ctx.stroke()
  }

  ctx.strokeStyle = 'rgba(57,230,255,0.92)'
  ctx.lineWidth = 5
  for (let q = 0; q < 4; q++) {
    const a0 = ((q * 90 + 18) * Math.PI) / 180
    const a1 = a0 + (54 * Math.PI) / 180
    ctx.beginPath()
    ctx.arc(c, c, R * 0.925, a0, a1)
    ctx.stroke()
  }

  ctx.strokeStyle = 'rgba(132,238,255,0.5)'
  ctx.lineWidth = 1.4
  for (let q = 0; q < 4; q++) {
    const a = (q * Math.PI) / 2
    ctx.beginPath()
    ctx.moveTo(c + Math.cos(a) * R * 0.3, c + Math.sin(a) * R * 0.3)
    ctx.lineTo(c + Math.cos(a) * R * 0.52, c + Math.sin(a) * R * 0.52)
    ctx.stroke()
  }

  ctx.fillStyle = 'rgba(214,248,255,0.9)'
  for (let q = 0; q < 4; q++) {
    const a = (q * Math.PI) / 2 + Math.PI / 4
    const px = c + Math.cos(a) * R * 0.925
    const py = c + Math.sin(a) * R * 0.925
    ctx.beginPath()
    ctx.arc(px, py, 4.2, 0, Math.PI * 2)
    ctx.fill()
  }
  return cv
}

/** 副环：十字准线 + 双圈 + 四向短刻度 */
function buildHoloSmallTexture(size = 256) {
  const cv = document.createElement('canvas')
  cv.width = cv.height = size
  const ctx = cv.getContext('2d')
  if (!ctx) return cv
  const c = size / 2
  const R = size * 0.4

  ctx.strokeStyle = 'rgba(132,238,255,0.85)'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.arc(c, c, R, 0, Math.PI * 2)
  ctx.stroke()

  ctx.strokeStyle = 'rgba(132,238,255,0.42)'
  ctx.lineWidth = 1.2
  ctx.setLineDash([4, 6])
  ctx.beginPath()
  ctx.arc(c, c, R * 0.62, 0, Math.PI * 2)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.strokeStyle = 'rgba(214,248,255,0.8)'
  ctx.lineWidth = 1.2
  for (let q = 0; q < 4; q++) {
    const a = (q * Math.PI) / 2
    ctx.beginPath()
    ctx.moveTo(c + Math.cos(a) * R * 0.18, c + Math.sin(a) * R * 0.18)
    ctx.lineTo(c + Math.cos(a) * R * 0.5, c + Math.sin(a) * R * 0.5)
    ctx.stroke()
  }

  ctx.fillStyle = 'rgba(214,248,255,0.9)'
  ctx.beginPath()
  ctx.arc(c, c, 2.4, 0, Math.PI * 2)
  ctx.fill()
  return cv
}

/** Boss 胸口核心盘：炽白中心 → 橙红 → 深红，叠加暗环与六根辐条，读作机械反应堆口而非平面贴纸 */
function buildCoreTexture(size = 256) {
  const cv = createGlowCanvas(size, [
    [0, 'rgba(255,206,142,1)'],
    [0.14, 'rgba(255,138,54,1)'],
    [0.38, 'rgba(246,56,22,1)'],
    [0.7, 'rgba(196,14,8,1)'],
    [0.9, 'rgba(98,7,4,1)'],
    [1, 'rgba(46,3,2,1)']
  ])
  const ctx = cv.getContext('2d')
  if (!ctx) return cv
  const c = size / 2
  const r = size / 2
  ctx.strokeStyle = 'rgba(18,3,2,0.5)'
  ctx.lineWidth = size * 0.03
  ctx.beginPath()
  ctx.arc(c, c, r * 0.62, 0, Math.PI * 2)
  ctx.stroke()
  ctx.lineWidth = size * 0.022
  ctx.beginPath()
  ctx.arc(c, c, r * 0.36, 0, Math.PI * 2)
  ctx.stroke()
  ctx.strokeStyle = 'rgba(18,3,2,0.42)'
  ctx.lineWidth = size * 0.024
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6
    ctx.beginPath()
    ctx.moveTo(c + Math.cos(a) * r * 0.62, c + Math.sin(a) * r * 0.62)
    ctx.lineTo(c + Math.cos(a) * r * 0.98, c + Math.sin(a) * r * 0.98)
    ctx.stroke()
  }
  ctx.strokeStyle = 'rgba(255,214,170,0.55)'
  ctx.lineWidth = size * 0.012
  ctx.beginPath()
  ctx.arc(c, c, r * 0.49, 0, Math.PI * 2)
  ctx.stroke()
  return cv
}

/** 收集需要隐藏的掩体实例（掩体已由 createStaticCells 合批为 InstancedMesh，实例矩阵即世界矩阵） */
function collectCoverInstances(scene) {
  const found = []
  scene.traverse(node => {
    if (!node.isInstancedMesh || !node.parent || !node.instanceMatrix) return
    const name = node.parent.name || ''
    const arr = node.instanceMatrix.array
    for (let c = 0; c < HIDDEN_COVERS.length; c++) {
      const cover = HIDDEN_COVERS[c]
      if (name.indexOf(cover.asset + ' / slot') !== 0) continue
      for (let i = 0; i < node.count; i++) {
        const o = i * 16
        if (Math.abs(arr[o + 12] - cover.x) > 0.05 || Math.abs(arr[o + 14] - cover.z) > 0.05) continue
        found.push({ mesh: node, index: i, original: new THREE.Matrix4().fromArray(arr, o) })
      }
    }
  })
  return found
}

export async function createMenuStage({ scene, camera }) {
  if (!scene || !camera) throw new Error('createMenuStage requires scene + camera')

  const loader = createAssetLoader()
  const group = new THREE.Group()
  group.name = 'fps-menu-stage'
  group.visible = false

  const [weaponGltfs, bossGltf, waspGltf] = await Promise.all([
    Promise.all(WEAPON_PATHS.map(path => loader.loadGlb(path))),
    loader.loadGlb(BOSS_PATH),
    loader.loadGlb(WASP_PATH)
  ])

  /* ---------------------------------------------------------- 武器展示台 */
  const showcase = new THREE.Group()
  showcase.name = 'fps-menu-showcase'
  group.add(showcase)

  const models = []
  const localBoxes = []
  const silhouettes = []

  weaponGltfs.forEach((gltf, index) => {
    const root = gltf.scene.clone(true)
    root.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(root)
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())

    silhouettes.push(buildSideSilhouette(root))
    prepareMaterials(root, scene, {
      envIntensity: 2.3,
      glow: true,
      glowFloor: [26, 40, 52],
      glowIntensity: 0.66,
      coilAlbedo: { darken: 0.7 },
      fallbackEmissive: 0x1c2b36,
      rim: { color: 0xbfeaff, power: 2.0, strength: 1.5 }
    })

    const holder = new THREE.Group()
    holder.name = 'fps-menu-weapon-' + index
    holder.add(root)
    root.position.sub(center)
    holder.scale.setScalar(SHOWCASE.targetWidth / Math.max(size.x, size.z, 1e-3))
    holder.visible = index === 0
    showcase.add(holder)
    holder.updateMatrixWorld(true)
    localBoxes.push(new THREE.Box3().setFromObject(holder))
    models.push(holder)
  })

  /* ---------------------------------------------------------- 武器后方全息标尺环 */
  const holo = new THREE.Group()
  holo.name = 'fps-menu-holo'
  group.add(holo)

  const holoRingMat = new THREE.MeshBasicMaterial({
    map: canvasTexture(buildHoloRingTexture()),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    side: THREE.DoubleSide
  })
  const holoRing = new THREE.Mesh(new THREE.PlaneGeometry(HOLO.ringSize, HOLO.ringSize), holoRingMat)
  holoRing.name = 'fps-menu-holo-ring'
  holoRing.renderOrder = 2

  const holoSmallMat = holoRingMat.clone()
  holoSmallMat.map = canvasTexture(buildHoloSmallTexture())
  const holoSmall = new THREE.Mesh(new THREE.PlaneGeometry(HOLO.smallSize, HOLO.smallSize), holoSmallMat)
  holoSmall.name = 'fps-menu-holo-small'
  holoSmall.position.set(HOLO.smallOffset[0], HOLO.smallOffset[1], 0)
  holoSmall.renderOrder = 2

  holo.add(holoRing, holoSmall)

  /* ---------------------------------------------------------- Boss */
  const bossRoot = bossGltf.scene.clone(true)
  bossRoot.updateMatrixWorld(true)
  const bossBox = new THREE.Box3().setFromObject(bossRoot)
  const bossHolder = new THREE.Group()
  bossHolder.name = 'fps-menu-boss'
  bossHolder.add(bossRoot)
  bossRoot.position.set(
    -(bossBox.min.x + bossBox.max.x) / 2,
    -bossBox.min.y,
    -(bossBox.min.z + bossBox.max.z) / 2
  )
  bossHolder.position.set(BOSS_ANCHOR.x, BOSS_ANCHOR.y, BOSS_ANCHOR.z)
  bossHolder.rotation.y = BOSS_ANCHOR.yaw
  prepareMaterials(bossRoot, scene, {
    envIntensity: 1.9,
    glow: false,
    glowFloor: null,
    glowIntensity: 0,
    fallbackEmissive: 0x000000,
    rim: { color: 0x4fd8ff, power: 2.6, strength: 0.42 }
  })

  /* 胸口猩红核心：炽白中心 → 橙红 → 深红渐变圆盘 + 暗色卡口环 + 加色光晕 */
  const core = new THREE.Group()
  core.name = 'fps-menu-boss-core'
  core.position.set(BOSS_CORE.x, BOSS_CORE.y, BOSS_CORE.z)

  const coreR = BOSS_CORE.radius
  const coreFrame = new THREE.Mesh(
    new THREE.RingGeometry(coreR * 1.04, coreR * 1.2, 48),
    new THREE.MeshBasicMaterial({ color: 0x150706, toneMapped: false, fog: false, side: THREE.DoubleSide })
  )
  const coreRim = new THREE.Mesh(
    new THREE.RingGeometry(coreR * 1.2, coreR * 1.27, 48),
    new THREE.MeshBasicMaterial({ color: 0x7a1e0d, toneMapped: false, fog: false, side: THREE.DoubleSide })
  )
  const coreDisc = new THREE.Mesh(
    new THREE.CircleGeometry(coreR, 48),
    new THREE.MeshBasicMaterial({
      map: canvasTexture(buildCoreTexture(256)),
      toneMapped: false,
      fog: false,
      side: THREE.DoubleSide
    })
  )
  const coreHalo = new THREE.Mesh(
    new THREE.PlaneGeometry(coreR * 6.4, coreR * 6.4),
    new THREE.MeshBasicMaterial({
      map: canvasTexture(createGlowCanvas(256, [
        [0, 'rgba(255,120,70,0.8)'],
        [0.24, 'rgba(255,52,26,0.5)'],
        [0.58, 'rgba(214,22,10,0.2)'],
        [1, 'rgba(180,10,6,0)']
      ])),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
      side: THREE.DoubleSide
    })
  )
  // 光晕位于卡口盘后方（+Z 朝向装甲内侧），避免把核心盘本身洗白
  coreHalo.position.z = 0.03
  coreHalo.renderOrder = 2
  core.add(coreFrame, coreRim, coreDisc, coreHalo)
  bossRoot.add(core)
  group.add(bossHolder)

  /* ---------------------------------------------------------- 电弧蜂群（双侧对称） */
  const waspGlowTex = canvasTexture(createGlowCanvas(128, [
    [0, 'rgba(150,242,255,0.72)'],
    [0.34, 'rgba(57,230,255,0.28)'],
    [1, 'rgba(57,230,255,0)']
  ]))
  const wasps = WASP_FORMATION.map((slot, i) => {
    const root = waspGltf.scene.clone(true)
    root.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(root)
    const center = box.getCenter(new THREE.Vector3())
    prepareMaterials(root, scene, {
      envIntensity: 2.0,
      glow: true,
      glowFloor: [14, 24, 32],
      glowIntensity: 0.85,
      fallbackEmissive: 0x10202a,
      rim: { color: 0x8fe6ff, power: 2.4, strength: 0.55 }
    })
    const holder = new THREE.Group()
    holder.name = 'fps-menu-wasp-' + i
    holder.add(root)
    root.position.sub(center)
    holder.scale.setScalar(slot.scale)
    group.add(holder)

    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.35 * slot.scale, 1.35 * slot.scale),
      new THREE.MeshBasicMaterial({
        map: waspGlowTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        fog: false,
        side: THREE.DoubleSide
      })
    )
    glow.name = 'fps-menu-wasp-glow-' + i
    glow.renderOrder = 1
    group.add(glow)

    return { holder, glow, slot, base: new THREE.Vector3(slot.x, slot.y, slot.z) }
  })

  scene.add(group)

  /* ---------------------------------------------------------- 菜单态掩体显隐 */
  const coverInstances = collectCoverInstances(scene)

  function setCoversHidden(flag) {
    for (let i = 0; i < coverInstances.length; i++) {
      const item = coverInstances[i]
      if (flag) {
        const e = item.original.elements
        _hiddenMatrix.setPosition(e[12], -1000, e[14])
        item.mesh.setMatrixAt(item.index, _hiddenMatrix)
      } else {
        item.mesh.setMatrixAt(item.index, item.original)
      }
      item.mesh.instanceMatrix.needsUpdate = true
    }
  }

  let active = false
  let current = 0
  let switchT = 1
  let savedFov = null

  function setActive(flag) {
    const next = Boolean(flag)
    if (next === active) return
    active = next
    group.visible = active
    setCoversHidden(active)
  }

  function setWeapon(index) {
    if (index === current || index < 0 || index >= models.length) return
    current = index
    for (let i = 0; i < models.length; i++) models[i].visible = i === index
    switchT = 0
  }

  function applyCamera() {
    if (savedFov == null) savedFov = camera.fov
    camera.up.set(0, 1, 0)
    camera.position.set(MENU_CAMERA.position[0], MENU_CAMERA.position[1], MENU_CAMERA.position[2])
    camera.lookAt(MENU_CAMERA.target[0], MENU_CAMERA.target[1], MENU_CAMERA.target[2])
    if (Math.abs(camera.fov - MENU_CAMERA.fov) > 0.01) {
      camera.fov = MENU_CAMERA.fov
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld(true)
  }

  function restoreCamera() {
    if (savedFov == null) return
    camera.fov = savedFov
    camera.updateProjectionMatrix()
    savedFov = null
  }

  function update(dt, t) {
    if (!active) return

    switchT = Math.min(1, switchT + dt / SHOWCASE.switchSec)
    const ease = 1 - Math.pow(1 - switchT, 3)
    const spin = (1 - ease) * SHOWCASE.switchSpin
    const yaw = SHOWCASE.yaw + Math.sin(t * SHOWCASE.yawSpeed) * SHOWCASE.yawAmp + spin
    const bob = Math.sin(t * SHOWCASE.bobSpeed) * SHOWCASE.bobAmp

    // 三四分英雄姿态：屏幕斜角(Z) → 偏航(Y) → 顶面翻转(X) → 基础侧视
    _qRoll.setFromAxisAngle(Z_AXIS, SHOWCASE.screenRoll)
    _qYaw.setFromAxisAngle(Y_AXIS, yaw)
    _qTop.setFromAxisAngle(X_AXIS, SHOWCASE.topTilt)
    showcase.quaternion.copy(camera.quaternion).multiply(_qRoll).multiply(_qYaw).multiply(_qTop).multiply(SHOWCASE_BASIS)
    showcase.position
      .set(SHOWCASE.offset[0], SHOWCASE.offset[1] + bob, SHOWCASE.offset[2])
      .applyQuaternion(camera.quaternion)
      .add(camera.position)
    showcase.updateMatrixWorld(true)

    // 全息标尺环：与武器同屏位、位于武器后方（被武器真实遮挡）
    const k = HOLO.depth / -SHOWCASE.offset[2]
    holo.position
      .set(SHOWCASE.offset[0] * k, (SHOWCASE.offset[1] + bob) * k, -HOLO.depth)
      .applyQuaternion(camera.quaternion)
      .add(camera.position)
    holo.quaternion.copy(camera.quaternion)
    holoRing.rotation.z = t * HOLO.ringSpin
    holoSmall.rotation.z = -t * HOLO.ringSpin * 1.7
    holo.updateMatrixWorld(true)

    bossHolder.rotation.y = BOSS_ANCHOR.yaw + Math.sin(t * 0.35) * 0.05
    bossHolder.position.y = BOSS_ANCHOR.y + Math.sin(t * 0.9) * 0.03
    coreHalo.material.opacity = 0.62 + Math.sin(t * 2.3) * 0.14
    coreDisc.scale.setScalar(1 + Math.sin(t * 2.3) * 0.035)

    camera.getWorldDirection(_fwd)
    for (let i = 0; i < wasps.length; i++) {
      const w = wasps[i]
      const s = w.slot
      w.holder.position.set(
        w.base.x * s.side + Math.sin(t * 0.6 + s.phase) * 0.16,
        w.base.y + Math.sin(t * 1.25 + s.phase) * 0.13,
        w.base.z + Math.cos(t * 0.5 + s.phase) * 0.12
      )
      w.holder.rotation.set(0.12, Math.PI - s.side * 0.38 + Math.sin(t * 0.7 + s.phase) * 0.07, s.side * 0.18)
      w.glow.position.copy(w.holder.position).addScaledVector(_fwd, 0.4)
      w.glow.quaternion.copy(camera.quaternion)
      w.glow.material.opacity = 0.34 + 0.14 * Math.sin(t * 3.1 + s.phase * 2)
    }
  }

  /** 展示台屏幕矩形（CSS px），供 1px 工程引出线微标定位；切换动画期间返回 null 以隐藏微标 */
  function getShowcaseRect() {
    if (!active || switchT < 1) return null
    const box = localBoxes[current]
    if (!box) return null
    const w = (typeof window !== 'undefined' && window.innerWidth) || 1920
    const h = (typeof window !== 'undefined' && window.innerHeight) || 1080
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let i = 0; i < 8; i++) {
      _v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
      _v.applyMatrix4(showcase.matrixWorld).project(camera)
      const sx = (_v.x * 0.5 + 0.5) * w
      const sy = (-_v.y * 0.5 + 0.5) * h
      if (sx < minX) minX = sx
      if (sx > maxX) maxX = sx
      if (sy < minY) minY = sy
      if (sy > maxY) maxY = sy
    }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
  }

  function dispose() {
    setCoversHidden(false)
    if (group.parent) group.parent.remove(group)
  }

  return {
    group,
    setActive,
    setWeapon,
    applyCamera,
    restoreCamera,
    update,
    getShowcaseRect,
    getSilhouettes: () => silhouettes.slice(),
    getState: () => ({
      active,
      weapon: current,
      switchT,
      boss: BOSS_ANCHOR,
      camera: MENU_CAMERA,
      hiddenCovers: coverInstances.length,
      wasps: wasps.length,
      showcaseRect: getShowcaseRect()
    }),
    dispose
  }
}
