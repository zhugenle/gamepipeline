/**
 * S04 Level Scene Assembler — 「锈焰轰鸣」废车拼装炼油堡垒 (Knowledge render mode · zero local render SDK)
 *
 * Public stack only: `three` + `postprocessing` + `n8ao` (see `../render/lookdev_setup.js`).
 * - Macro: 钻塔地标 + 四面围栏墙 + 南北闸门/管廊 + 东西栈桥
 * - Meso: 掩体簇 / 坡道 / 泵站 / 储油罐 / 集装箱巷 / 大巴栈桥
 * - Micro: 废料堆 / 轮胎堆 / 油桶 / 镀铬排气管 / 悬吊车架 / 机油水洼 / 沙堆 / 涂装贴花
 *
 * All geometry is tagged with `geometry.userData.detailShape = [hx, hy, hz, kind]` and
 * `material.userData.surface` so Knowledge `render.detail.bevel` + `render.detail.wear` activate.
 */
import * as THREE from 'three'
import knowledgePreset from '../render/lookdev_preset.json' with { type: 'json' }
import { createAssetLoader, resolveProjectUrl } from './asset_loader.js'
import {
  MATERIAL_SLOTS,
  mulberry32,
  tuneAssetMaterials,
  setShadowFlags,
  placeAsset,
  makeMatrix,
  instanceAsset,
  cloneWithFreshMaterials,
  instancedBoxes,
  rampMatrices,
  makeDecalTexture
} from './scene_kit.js'
import { sunDirectionFromAngles } from '../render/sky_sunset.js'

const ARENA = 34
const CELL = 4
const GRID = 17
const OUTER = 40
const DERRICK_SCALE = 0.6
const DERRICK_SINK = 0.96
const DERRICK_DECK_Y = 1.2
const DERRICK_CORE = 3.5
const GANTRY_Y = 5.5
const SUN_AZIMUTH_DEG = -45
const SUN_ELEVATION_DEG = 11

const ASSET = {
  bus: 'assets/models/arch/arch_bus_shell.glb',
  catwalk: 'assets/models/arch/arch_catwalk_segment.glb',
  container: 'assets/models/arch/arch_container_module.glb',
  platform: 'assets/models/arch/arch_derrick_base_platform.glb',
  gate: 'assets/models/arch/arch_gate_breach.glb',
  silo: 'assets/models/arch/arch_oil_tank_silo.glb',
  gantry: 'assets/models/arch/arch_pipe_gantry.glb',
  pump: 'assets/models/arch/arch_pump_station.glb',
  tile: 'assets/models/arch/arch_steel_deck_tile.glb',
  wreck: 'assets/models/arch/arch_wreck_ramp.glb',
  derrick: 'assets/models/hero/landmark_oil_derrick.glb',
  boss: 'assets/models/hero/boss_raider_war_rig.glb',
  cableReel: 'assets/models/props/prop_cable_reel.glb',
  doorShield: 'assets/models/props/prop_car_door_shield.glb',
  chainHoist: 'assets/models/props/prop_chain_hoist.glb',
  chromeStack: 'assets/models/props/prop_chrome_exhaust_stack.glb',
  engineBlock: 'assets/models/props/prop_engine_block.glb',
  fuelDrum: 'assets/models/props/prop_fuel_drum.glb',
  gasCylinder: 'assets/models/props/prop_gas_cylinder.glb',
  carFrame: 'assets/models/props/prop_hanging_car_frame.glb',
  jerrycan: 'assets/models/props/prop_jerrycan.glb',
  workbench: 'assets/models/props/prop_menu_workbench.glb',
  scrapPile: 'assets/models/props/prop_scrap_pile.glb',
  supplyCrate: 'assets/models/props/prop_supply_crate.glb',
  tireStack: 'assets/models/props/prop_tire_stack.glb',
  welderTorch: 'assets/models/props/prop_welder_torch.glb'
}

const SAND_PATCHES = new Set([
  '-28,20', '-28,24', '-28,28', '28,20', '28,24', '28,28', '16,28', '20,28', '-24,28', '24,28'
])

function isSandCell(cx, cz) {
  if (Math.max(Math.abs(cx), Math.abs(cz)) >= 32) return true
  return SAND_PATCHES.has(`${cx},${cz}`)
}

function hash2(x, z) {
  let n = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263)
  n = (n ^ (n >>> 13)) * 1274126177
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295
}

/** Surface-area-weighted material quota audit (specular >= 70%, metallic >= 40%). */
export function computeMaterialQuotas(scene, { specularRoughnessMax = 0.55, metallicMin = 0.5 } = {}) {
  let totalArea = 0
  let specularArea = 0
  let metallicArea = 0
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
    const stdMats = mats.filter(m => m && m.isMeshStandardMaterial && m.visible !== false)
    if (!stdMats.length) return

    let meshArea = 0
    const idx = geo.index
    const count = idx ? idx.count : pos.count
    for (let i = 0; i + 2 < count; i += 3) {
      const i0 = idx ? idx.getX(i) : i
      const i1 = idx ? idx.getX(i + 1) : i + 1
      const i2 = idx ? idx.getX(i + 2) : i + 2
      a.fromBufferAttribute(pos, i0).applyMatrix4(node.matrixWorld)
      b.fromBufferAttribute(pos, i1).applyMatrix4(node.matrixWorld)
      c.fromBufferAttribute(pos, i2).applyMatrix4(node.matrixWorld)
      ab.subVectors(b, a)
      ac.subVectors(c, a)
      meshArea += cross.crossVectors(ab, ac).length() * 0.5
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
    if (Number(mat.roughness ?? 1) <= specularRoughnessMax) specularArea += area
    if (Number(mat.metalness ?? 0) >= metallicMin) metallicArea += area
  })

  return {
    totalArea: Number(totalArea.toFixed(2)),
    specularRatio: totalArea > 0 ? Number((specularArea / totalArea).toFixed(4)) : 0,
    metallicRatio: totalArea > 0 ? Number((metallicArea / totalArea).toFixed(4)) : 0
  }
}

function buildSandGeometry(quads, y) {
  const pos = []
  const nor = []
  const uv = []
  const idx = []
  for (const [x0, z0, x1, z1] of quads) {
    const base = pos.length / 3
    pos.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1)
    nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0)
    uv.push(x0 / 6, z0 / 6, x1 / 6, z0 / 6, x1 / 6, z1 / 6, x0 / 6, z1 / 6)
    idx.push(base, base + 3, base + 2, base, base + 2, base + 1)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setIndex(idx)
  geo.computeBoundingSphere()
  return geo
}

function puddleGeometry(rx, rz, seed, segments = 36) {
  const rand = mulberry32(seed)
  const p0 = rand() * 6.283
  const p1 = rand() * 6.283
  const p2 = rand() * 6.283
  const pos = [0, 0, 0]
  const nor = [0, 1, 0]
  const uv = [0.5, 0.5]
  for (let i = 0; i < segments; i++) {
    const t = (i / segments) * Math.PI * 2
    const k = 0.74 + 0.15 * Math.sin(t * 2 + p0) + 0.08 * Math.sin(t * 3 + p1) + 0.05 * Math.sin(t * 5 + p2)
    pos.push(Math.cos(t) * rx * k, 0, Math.sin(t) * rz * k)
    nor.push(0, 1, 0)
    uv.push(0.5 + 0.5 * Math.cos(t), 0.5 + 0.5 * Math.sin(t))
  }
  const idx = []
  for (let i = 0; i < segments; i++) idx.push(0, 1 + ((i + 1) % segments), 1 + i)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setIndex(idx)
  geo.computeBoundingSphere()
  return geo
}

const FLAME_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`
const FLAME_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform float uTime;
uniform vec3 uHot;
uniform vec3 uCool;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float along = 1.0 - vUv.y;
  float t = uTime * 2.6;
  float n = noise(vec2(vUv.x * 6.0, along * 3.4 - t)) * 0.62 + noise(vec2(vUv.x * 13.0, along * 7.5 - t * 1.8)) * 0.38;
  float body = smoothstep(0.0, 0.08, along) * (1.0 - smoothstep(0.3, 1.0, along + (n - 0.5) * 0.5));
  float core = pow(body, 1.5);
  vec3 col = mix(uCool, uHot, core) * (0.5 + 3.2 * core);
  gl_FragColor = vec4(col * body, body);
}
`

export async function buildLevelScene(levelLayout = {}) {
  const scene = new THREE.Scene()
  scene.name = 'rustflame_refinery_fort'
  const disposables = []
  const tick = []
  const loader = createAssetLoader()
  const rand = mulberry32(20261228)

  // ---------------------------------------------------------------- textures
  const texLoader = new THREE.TextureLoader()
  const texCache = new Map()
  const texJobs = []
  function tex(dir, file, { repeat = 2, srgb = false } = {}) {
    const key = `${dir}/${file}@${repeat}`
    if (!texCache.has(key)) {
      texCache.set(key, null)
      texJobs.push(
        texLoader.loadAsync(resolveProjectUrl(`assets/textures/pbr_1k/${dir}/${file}`)).then(t => {
          t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
          t.wrapS = t.wrapT = THREE.RepeatWrapping
          t.anisotropy = 8
          t.repeat.set(repeat, repeat)
          disposables.push(t)
          texCache.set(key, t)
          return t
        })
      )
    }
    return key
  }
  const TEX_PLAN = [
    ['rusty_steel_plate', 'color.jpg', 2, true],
    ['rusty_steel_plate', 'normal.jpg', 2, false],
    ['rusty_steel_plate', 'orm.jpg', 2, false],
    ['oil_stained_metal', 'color.jpg', 2, true],
    ['oil_stained_metal', 'normal.jpg', 2, false],
    ['oil_stained_metal', 'orm.jpg', 2, false],
    ['sand_ground', 'color.jpg', 1, true],
    ['sand_ground', 'normal.jpg', 1, false],
    ['sand_ground', 'orm.jpg', 1, false],
    ['painted_scrap_metal', 'normal.jpg', 2, false],
    ['painted_scrap_metal', 'orm.jpg', 2, false],
    ['painted_scrap_metal', 'color.jpg', 2, true],
    ['painted_scrap_metal', 'color_olive.jpg', 2, true],
    ['painted_scrap_metal', 'color_orange.jpg', 2, true],
    ['painted_scrap_metal', 'color_red.jpg', 2, true],
    ['painted_scrap_metal', 'color_white.jpg', 2, true]
  ]
  for (const [dir, file, repeat, srgb] of TEX_PLAN) tex(dir, file, { repeat, srgb })
  await Promise.all(texJobs)

  function pbr(name, dir, { colorFile = 'color.jpg', metalness, roughness, surface, repeat = 2 } = {}) {
    const slot = MATERIAL_SLOTS[surface] || {}
    const m = new THREE.MeshStandardMaterial({
      name,
      map: texCache.get(tex(dir, colorFile, { repeat, srgb: true })),
      normalMap: texCache.get(tex(dir, 'normal.jpg', { repeat })),
      roughnessMap: texCache.get(tex(dir, 'orm.jpg', { repeat })),
      metalnessMap: texCache.get(tex(dir, 'orm.jpg', { repeat })),
      aoMap: texCache.get(tex(dir, 'orm.jpg', { repeat })),
      metalness: metalness ?? slot.metalness ?? 0.5,
      roughness: roughness ?? slot.roughness ?? 0.5
    })
    m.userData.surface = surface
    disposables.push(m)
    return m
  }

  const mats = {
    rusty: pbr('level::rusty_steel_plate', 'rusty_steel_plate', { metalness: 0.62, roughness: 0.48, surface: 'metal' }),
    painted: pbr('level::painted_scrap', 'painted_scrap_metal', { metalness: 0.55, roughness: 0.4, surface: 'paint' }),
    paintedOlive: pbr('level::painted_olive', 'painted_scrap_metal', { colorFile: 'color_olive.jpg', metalness: 0.55, roughness: 0.4, surface: 'paint' }),
    paintedOrange: pbr('level::painted_orange', 'painted_scrap_metal', { colorFile: 'color_orange.jpg', metalness: 0.55, roughness: 0.4, surface: 'paint' }),
    paintedRed: pbr('level::painted_red', 'painted_scrap_metal', { colorFile: 'color_red.jpg', metalness: 0.55, roughness: 0.4, surface: 'paint' }),
    paintedWhite: pbr('level::painted_white', 'painted_scrap_metal', { colorFile: 'color_white.jpg', metalness: 0.55, roughness: 0.4, surface: 'paint' }),
    oil: pbr('level::oil_stained_metal', 'oil_stained_metal', { metalness: 0.52, roughness: 0.16, surface: 'metal' }),
    sand: pbr('level::sand_ground', 'sand_ground', { metalness: 0, roughness: 0.86, surface: 'sand', repeat: 1 })
  }
  const boxVariants = {
    rusty: mats.rusty,
    painted: mats.painted,
    paintedOlive: mats.paintedOlive,
    paintedOrange: mats.paintedOrange,
    paintedRed: mats.paintedRed,
    paintedWhite: mats.paintedWhite
  }
  const variantKeys = Object.keys(boxVariants)

  // ------------------------------------------------------------------- assets
  const loaded = {}
  await Promise.all(
    Object.entries(ASSET).map(async ([key, rel]) => {
      loaded[key] = await loader.loadGlb(rel)
    })
  )

  const root = new THREE.Group()
  root.name = 'level_root'
  scene.add(root)

  // ------------------------------------------------------------------- ground
  const tileOil = cloneWithFreshMaterials(loaded.tile.scene)
  tuneAssetMaterials(tileOil, 'oil_stained_deck', { wear: true })
  const tileRust = cloneWithFreshMaterials(loaded.tile.scene)
  tuneAssetMaterials(tileRust, 'rusty_steel_plate', { wear: true })
  // The deck tile's oil-film slot is liquid, not worn steel: keep `render.detail.wear` off for that sub-mesh
  // (both clones share the geometry, so one pass covers the oil deck, the rust deck and the gatehouse roof).
  tileOil.traverse(node => {
    if (!node.isMesh || !node.geometry) return
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    if (!mats.some(m => m && m.name === 'arch_steel_deck_tile::slot_0_3')) return
    const ds = node.geometry.userData.detailShape
    if (Array.isArray(ds)) node.geometry.userData.detailShape = [ds[0], ds[1], ds[2], 0]
  })

  const oilMatrices = []
  const rustMatrices = []
  const sandQuads = []
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const cx = -32 + i * CELL
      const cz = -32 + j * CELL
      if (isSandCell(cx, cz)) {
        sandQuads.push([cx - 2, cz - 2, cx + 2, cz + 2])
        continue
      }
      const m = makeMatrix({ x: cx, y: -0.131, z: cz, ry: Math.floor(hash2(cx, cz) * 4) * (Math.PI / 2) })
      if (hash2(cx + 91, cz - 37) > 0.34) rustMatrices.push(m)
      else oilMatrices.push(m)
    }
  }
  sandQuads.push([-OUTER, -OUTER, OUTER, -ARENA], [-OUTER, ARENA, OUTER, OUTER], [-OUTER, -ARENA, -ARENA, ARENA], [ARENA, -ARENA, OUTER, ARENA])

  const deckOil = instanceAsset(tileOil, oilMatrices, { name: 'deck_oil_tile' })
  const deckRust = instanceAsset(tileRust, rustMatrices, { name: 'deck_rust_tile' })
  root.add(deckOil, deckRust)

  const sandGeo = buildSandGeometry(sandQuads, -0.03)
  disposables.push(sandGeo)
  const sandMesh = new THREE.Mesh(sandGeo, mats.sand)
  sandMesh.name = 'ground_sand'
  sandMesh.receiveShadow = true
  sandMesh.castShadow = false
  sandMesh.userData = { bareFloor: true, surface: 'sand' }
  root.add(sandMesh)

  // sand drifts (bare ground mounds at the perimeter)
  const driftGeo = new THREE.SphereGeometry(1, 22, 8, 0, Math.PI * 2, 0, Math.PI / 2)
  disposables.push(driftGeo)
  const driftDefs = [
    [-31.5, 21, 3.4, 2.6, 0.32], [31.2, 22, 3.0, 2.4, 0.28], [-31.8, -20.5, 3.2, 2.2, 0.3], [31.4, -21, 2.8, 2.6, 0.26],
    [-22, 31.5, 3.6, 2.2, 0.3], [22.5, 31.6, 3.2, 2.0, 0.26], [-19, -31.4, 3.0, 2.2, 0.28], [19.5, -31.5, 3.4, 2.4, 0.3],
    [-26.5, 26.5, 2.6, 2.0, 0.22], [26.8, 26.2, 2.4, 2.2, 0.22]
  ]
  const drifts = new THREE.InstancedMesh(driftGeo, mats.sand, driftDefs.length)
  drifts.name = 'ground_sand_drifts'
  driftDefs.forEach(([x, z, rx, rz, h], i) => {
    drifts.setMatrixAt(i, makeMatrix({ x, y: -0.04, z, sx: rx, sy: h, sz: rz, ry: hash2(x, z) * 6.28 }))
  })
  drifts.instanceMatrix.needsUpdate = true
  drifts.receiveShadow = true
  drifts.castShadow = false
  drifts.userData = { bareFloor: true, surface: 'sand' }
  root.add(drifts)

  // ---------------------------------------------------------------- perimeter
  const fenceBoxes = []
  const SEGMENTS = 18
  const segW = (ARENA * 2) / SEGMENTS
  const wallOffset = ARENA + 0.06
  for (const side of ['n', 's', 'w', 'e']) {
    for (let s = 0; s < SEGMENTS; s++) {
      for (let layer = 0; layer < 3; layer++) {
        const splits = rand() < 0.34 ? 1 : 2
        let cursor = 0
        for (let k = 0; k < splits; k++) {
          const w = splits === 1 ? segW : k === 0 ? segW * (0.36 + rand() * 0.28) : segW - cursor
          const h = (layer === 2 ? 2.5 : 2.8) + rand() * 0.7
          const along = -ARENA + s * segW + cursor + w * 0.5
          const y = layer * 3.05 + h * 0.5 + (rand() - 0.5) * 0.12
          const depth = wallOffset + (rand() - 0.5) * 0.22
          const variant = variantKeys[Math.floor(rand() * variantKeys.length)]
          const tilt = (rand() - 0.5) * 0.045
          const box = { variant, sx: w * 0.985, sy: h, sz: 0.14, y }
          if (side === 'n' || side === 's') {
            box.x = along
            box.z = side === 'n' ? -depth : depth
            box.rz = tilt
          } else {
            box.z = along
            box.x = side === 'w' ? -depth : depth
            box.ry = Math.PI / 2
            box.rx = tilt
          }
          fenceBoxes.push(box)
          cursor += w
        }
      }
    }
    // posts + rails + top beam
    for (let s = 0; s <= SEGMENTS; s++) {
      const along = -ARENA + s * segW
      const post = { variant: 'rusty', sx: 0.34, sy: 9.4, sz: 0.34, y: 4.7 }
      if (side === 'n' || side === 's') {
        post.x = along
        post.z = side === 'n' ? -ARENA + 0.1 : ARENA - 0.1
      } else {
        post.z = along
        post.x = side === 'w' ? -ARENA + 0.1 : ARENA - 0.1
      }
      fenceBoxes.push(post)
    }
    for (const [ry, sy, sz] of [[3.05, 0.2, 0.32], [6.1, 0.2, 0.32], [9.3, 0.42, 0.56]]) {
      const rail = { variant: 'rusty', sx: ARENA * 2 + 0.6, sy, sz, y: ry }
      if (side === 'n' || side === 's') {
        rail.z = side === 'n' ? -ARENA + 0.16 : ARENA - 0.16
      } else {
        rail.x = side === 'w' ? -ARENA + 0.16 : ARENA - 0.16
        rail.ry = Math.PI / 2
      }
      fenceBoxes.push(rail)
    }
  }
  const fence = instancedBoxes(boxVariants, fenceBoxes, 'perimeter_fence')
  root.add(fence)

  // ------------------------------------------------------------------ derrick
  const derrickInstance = await loader.instantiateGlb(ASSET.derrick)
  const derrickRoot = derrickInstance.root
  derrickRoot.name = 'landmark_oil_derrick'
  derrickRoot.position.set(0, -DERRICK_SINK, 0)
  derrickRoot.scale.setScalar(DERRICK_SCALE)
  tuneAssetMaterials(derrickRoot, 'rusty_steel_plate', { wear: false })
  setShadowFlags(derrickRoot)
  root.add(derrickRoot)
  root.updateMatrixWorld(true)
  const flameTip = new THREE.Vector3(0.685, 24.64, -0.047)
  const flameSocket = derrickInstance.sockets?.socket_flame_tip
  if (flameSocket) flameSocket.getWorldPosition(flameTip)
  derrickRoot.userData = { ...(derrickRoot.userData || {}), landmark: true, s04Scale: DERRICK_SCALE }

  tuneAssetMaterials(loaded.platform.scene, 'rusty_steel_plate', { wear: false })
  const platformFill = placeAsset(loaded.platform, { x: 0, y: -0.958, z: 0, s: 0.714 })
  platformFill.name = 'derrick_platform_fill'
  root.add(platformFill)

  // ------------------------------------------------------------------- ramps
  const catwalkSource = loaded.catwalk.scene
  tuneAssetMaterials(catwalkSource, 'rusty_steel_plate', { wear: false })
  const rampMat = []
  const addRamp = (from, to, width) => rampMat.push(...rampMatrices(from, to, { width }))
  addRamp([0, 0, 10.5], [0, DERRICK_DECK_Y, 6.4], 4)
  addRamp([0, 0, -10.5], [0, DERRICK_DECK_Y, -6.4], 4)
  addRamp([-21, 0, 12], [-26.9, 3.2, 12], 3)
  addRamp([-29.5, 3.2, -8], [-31.4, 6.4, -15], 2)
  addRamp([21, 0, -12], [26.5, 2.6, -12], 3)
  addRamp([28.94, 2.6, 8], [31.5, 5.2, 14], 2)
  addRamp([-23, 0, -14], [-23, GANTRY_Y, -23], 3)
  addRamp([23, 0, -14], [23, GANTRY_Y, -23], 3)
  addRamp([-26, GANTRY_Y, -23], [-31.4, 6.4, -17], 2.4)
  addRamp([-20, 0, 29], [-12, 4, 29], 3)
  const ramps = instanceAsset(catwalkSource, rampMat, { name: 'ramp_catwalk' })
  root.add(ramps)

  tuneAssetMaterials(loaded.wreck.scene, 'rusty_steel_plate', { wear: false })
  const wreck = placeAsset(loaded.wreck, { x: 24.25, y: 0, z: 12, sx: 0.6, sy: 1, sz: 0.96 })
  wreck.name = 'ramp_east_wreck'
  root.add(wreck)

  // --------------------------------------------------------- buses / containers
  tuneAssetMaterials(loaded.bus.scene, 'painted_scrap_metal', { wear: false })
  const busMatrices = []
  for (const z of [-10.8, 0, 10.8]) {
    busMatrices.push(makeMatrix({ x: -28.2, y: 0, z, ry: Math.PI / 2, sx: 0.9, sy: 1.0323, sz: 1 }))
    busMatrices.push(makeMatrix({ x: -32.7, y: 0, z, ry: Math.PI / 2, sx: 0.9, sy: 1.0323, sz: 1 }))
    busMatrices.push(makeMatrix({ x: -32.7, y: 3.2, z, ry: Math.PI / 2, sx: 0.9, sy: 1.0323, sz: 1 }))
  }
  root.add(instanceAsset(loaded.bus.scene, busMatrices, { name: 'west_bus_stack' }))

  tuneAssetMaterials(loaded.container.scene, 'painted_scrap_metal', { wear: false })
  const containerMatrices = []
  for (const z of [-12.2, -6.1, 0, 6.1, 12.2]) {
    containerMatrices.push(makeMatrix({ x: 27.72, y: 0, z, ry: Math.PI / 2 }))
    containerMatrices.push(makeMatrix({ x: 32.75, y: 0, z, ry: Math.PI / 2 }))
    containerMatrices.push(makeMatrix({ x: 32.75, y: 2.6, z, ry: Math.PI / 2 }))
  }
  root.add(instanceAsset(loaded.container.scene, containerMatrices, { name: 'east_container_stack' }))

  // ------------------------------------------------------------ north gantry
  tuneAssetMaterials(loaded.gantry.scene, 'rusty_steel_plate', { wear: false })
  const gantryMatrices = [-15, -5, 5, 15].map(x => makeMatrix({ x, y: 0, z: -26, sx: 0.926, sy: 1, sz: 1 }))
  root.add(instanceAsset(loaded.gantry.scene, gantryMatrices, { name: 'north_pipe_gantry' }))
  const deckMatrices = []
  for (const z of [-24.4, -27.6]) {
    for (const x of [-21, -15, -9, -3, 3, 9, 15, 21]) deckMatrices.push(makeMatrix({ x, y: 5.23, z }))
  }
  root.add(instanceAsset(catwalkSource, deckMatrices, { name: 'gantry_deck_widening' }))
  const jointBoxes = [-10, 0, 10].map(x => ({ variant: 'rusty', x, y: 5.34, z: -26, sx: 1.3, sy: 0.32, sz: 3.5 }))
  root.add(instancedBoxes(boxVariants, jointBoxes, 'gantry_joints'))

  // ------------------------------------------------------------- south gate
  tuneAssetMaterials(loaded.gate.scene, 'rusty_steel_plate', { wear: false })
  const gate = placeAsset(loaded.gate, { x: 0, y: 0, z: 29 })
  gate.name = 'south_gate_breach'
  root.add(gate)
  const wingBoxes = []
  for (const sign of [-1, 1]) {
    wingBoxes.push({ variant: 'rusty', x: sign * 9.5, y: 1.05, z: 29, sx: 5, sy: 2.1, sz: 4 })
    wingBoxes.push({ variant: 'paintedRed', x: sign * 9.5, y: 2.985, z: 29, sx: 5, sy: 1.77, sz: 4 })
    wingBoxes.push({ variant: 'rusty', x: sign * 9.5, y: 3.72, z: 27.18, sx: 5.2, sy: 0.3, sz: 0.36 })
    wingBoxes.push({ variant: 'rusty', x: sign * 9.5, y: 3.72, z: 30.82, sx: 5.2, sy: 0.3, sz: 0.36 })
  }
  root.add(instancedBoxes(boxVariants, wingBoxes, 'gatehouse_wings'))
  const roofMatrices = [9.5, -9.5].map(x => makeMatrix({ x, y: 3.869, z: 29, sx: 1.25, sy: 1, sz: 1 }))
  root.add(instanceAsset(tileOil, roofMatrices, { name: 'gatehouse_roof' }))

  // ----------------------------------------------------------------- silos
  tuneAssetMaterials(loaded.silo.scene, 'rusty_steel_plate', { wear: false })
  for (const [x, z, id] of [[-29.5, -29.5, 'landmark_oil_silo_nw'], [29.5, -29.5, 'landmark_oil_silo_ne']]) {
    const silo = placeAsset(loaded.silo, { x, y: 0, z })
    silo.name = id
    silo.userData.landmark = true
    root.add(silo)
  }

  // ----------------------------------------------------------------- covers
  const coverBoxes = []
  const radialRy = (x, z) => Math.atan2(-x, -z)
  const fullCovers = [
    [-13, 5, null], [13, 5, null], [-13, -5, null], [13, -5, null],
    [-8, 24, 0], [8, 24, 0], [-25, -2, Math.PI / 2], [25, 2, Math.PI / 2], [-14, -25, 0], [14, -25, 0]
  ]
  const halfCovers = [
    [-11, 8, null], [-9, 11, null], [11, 8, null], [9, 11, null],
    [-11, -8, null], [-9, -11, null], [11, -8, null], [9, -11, null],
    [-5, 15, 0], [5, 15, 0], [-4, 25, 0], [4, 25, 0],
    [-24, -10, Math.PI / 2], [-24, 15, Math.PI / 2], [24, 10, Math.PI / 2], [24, -16, Math.PI / 2],
    [-8, -26, 0], [8, -26, 0]
  ]
  fullCovers.forEach(([x, z, ry], i) => {
    const rot = ry === null ? radialRy(x, z) : ry
    const variant = variantKeys[i % variantKeys.length]
    coverBoxes.push({ variant, x, y: 1.1, z, sx: 2.2, sy: 2.2, sz: 1.2, ry: rot })
    coverBoxes.push({ variant: 'rusty', x, y: 2.26, z, sx: 2.44, sy: 0.12, sz: 1.44, ry: rot })
    coverBoxes.push({ variant: 'rusty', x: x + Math.sin(rot) * 0.72, y: 0.5, z: z + Math.cos(rot) * 0.72, sx: 0.22, sy: 1.0, sz: 0.22, ry: rot })
  })
  halfCovers.forEach(([x, z, ry], i) => {
    const rot = ry === null ? radialRy(x, z) : ry
    const variant = variantKeys[(i + 2) % variantKeys.length]
    coverBoxes.push({ variant, x, y: 0.55, z, sx: 2.4, sy: 1.1, sz: 1.1, ry: rot })
    coverBoxes.push({ variant: 'rusty', x, y: 1.13, z, sx: 2.56, sy: 0.08, sz: 1.26, ry: rot })
  })
  const covers = instancedBoxes(boxVariants, coverBoxes, 'cover_clusters')
  root.add(covers)

  // ---------------------------------------------------------- objectives etc
  tuneAssetMaterials(loaded.pump.scene, 'painted_scrap_metal', { wear: false })
  const pumps = [
    ['pump_west', -25, 0, 8],
    ['pump_east', 24, 0, -8],
    ['pump_north', 0, GANTRY_Y, -26]
  ]
  for (const [id, x, y, z] of pumps) {
    const pump = placeAsset(loaded.pump, { x, y, z, ry: id === 'pump_north' ? 0 : Math.PI / 2 })
    pump.name = id
    pump.userData = { ...(pump.userData || {}), objectiveTarget: true, destructible: true, assetId: 'arch_pump_station' }
    root.add(pump)
  }

  tuneAssetMaterials(loaded.fuelDrum.scene, 'painted_scrap_metal', { wear: false })
  const drumDefs = [[-14, 14], [14, -14], [-22, 4], [22, -2], [-23.2, 4.9], [23.1, -1.1], [-13.2, 15.1], [15.1, -13.2]]
  root.add(
    instanceAsset(
      loaded.fuelDrum.scene,
      drumDefs.map(([x, z], i) => makeMatrix({ x, y: 0, z, ry: hash2(x, z) * 6.28, s: i < 4 ? 1 : 0.92 })),
      { name: 'fuel_drums' }
    )
  )

  tuneAssetMaterials(loaded.supplyCrate.scene, 'painted_scrap_metal', { wear: false })
  const crateDefs = [[-6, 0, 22], [6, 0, 22], [-24, 0, 2], [24, 0, 6], [-12, GANTRY_Y, -26], [12, GANTRY_Y, -26]]
  root.add(
    instanceAsset(
      loaded.supplyCrate.scene,
      crateDefs.map(([x, y, z]) => makeMatrix({ x, y, z, ry: hash2(x, z) * 6.28 })),
      { name: 'supply_crates' }
    )
  )

  // ------------------------------------------------------------------ props
  const propDefs = [
    ['scrapPile', 'rusty_steel_plate', [
      [-30.6, 0, 19.5, 0.4], [-30.4, 0, -18.6, 2.1], [30.6, 0, 19.2, 1.2], [30.2, 0, -19.4, 4.0],
      [-16.5, 0, 30.6, 0.8], [16.8, 0, 30.4, 3.3], [-17.2, 0, -30.6, 5.1], [17.4, 0, -30.4, 1.9],
      [-19.5, 0, 3.2, 2.6], [19.4, 0, -3.4, 0.2], [-6.2, 0, 18.4, 4.4], [6.4, 0, 18.2, 1.1]
    ]],
    ['tireStack', 'dark_oil_rubber', [
      [-26.2, 0, 9.6, 0.0], [25.6, 0, 9.2, 1.4], [-20.4, 0, -6.6, 2.2], [20.2, 0, 6.4, 0.7],
      [-12.6, 0, 20.4, 3.0], [12.8, 0, 20.2, 4.2], [-9.4, 0, -20.6, 1.6], [9.6, 0, -20.4, 5.0],
      [-27.4, 0, -3.4, 2.8], [27.6, 0, 3.6, 0.5]
    ]],
    ['engineBlock', 'rusty_steel_plate', [
      [-18.6, 0, 12.4, 0.6], [18.4, 0, -12.6, 2.4], [-7.4, 0, 22.6, 1.2], [7.6, 0, 22.4, 3.6],
      [-21.4, 0, -16.6, 4.8], [21.6, 0, 16.4, 0.9]
    ]],
    ['cableReel', 'rusty_steel_plate', [
      [-15.4, 0, -18.6, 0.3], [15.6, 0, 18.4, 1.9], [-25.6, 0, 20.4, 2.9], [25.4, 0, -20.6, 4.1], [3.4, 0, -18.6, 0.8]
    ]],
    ['gasCylinder', 'painted_scrap_metal', [
      [-22.6, 0, 6.4, 0.2], [-22.1, 0, 6.9, 1.3], [22.4, 0, -6.6, 2.2], [22.9, 0, -6.1, 3.4],
      [-10.6, 0, 26.4, 0.5], [10.8, 0, 26.2, 1.7], [-3.6, 0, -22.4, 2.6], [3.8, 0, -22.2, 3.9]
    ]],
    ['jerrycan', 'painted_scrap_metal', [
      [-21.6, 0, 9.4, 0.4], [21.8, 0, -9.2, 1.5], [-5.4, 0, 23.6, 2.5], [5.6, 0, 23.4, 3.5],
      [-24.6, 0, -9.2, 4.5], [24.8, 0, 9.6, 0.9], [-14.6, 0, 15.6, 1.9], [14.8, 0, -15.4, 2.9]
    ]],
    ['chainHoist', 'rusty_steel_plate', [
      [-3.2, 6.4, -3.2, 0.0], [-1.6, 9.2, -1.6, 1.6], [3.4, 7.4, 3.4, 3.1], [-8.6, 8.2, -24.4, 0.8]
    ]],
    ['doorShield', 'painted_scrap_metal', [
      [-12.2, 0, 5.6, 0.4], [12.4, 0, -5.4, 2.0], [-7.4, 0, 24.6, 1.2], [7.6, 0, 24.4, 3.8]
    ]]
  ]
  for (const [key, slot, defs] of propDefs) {
    const gltf = loaded[key]
    tuneAssetMaterials(gltf.scene, slot, { wear: false })
    root.add(
      instanceAsset(
        gltf.scene,
        defs.map(([x, y, z, ry]) => makeMatrix({ x, y, z, ry })),
        { name: `prop_${key}` }
      )
    )
  }

  // chrome exhaust stacks + hanging car frames (G07 focal subject, on/around the derrick)
  tuneAssetMaterials(loaded.chromeStack.scene, 'chrome_exhaust', { wear: false })
  const stackDefs = [
    [-3.5, DERRICK_DECK_Y, -3.5, 0.3, 1.0], [-4.3, DERRICK_DECK_Y, -3.0, 1.2, 0.82], [-3.0, DERRICK_DECK_Y, -4.3, 2.1, 0.9],
    [-4.6, DERRICK_DECK_Y, -4.1, 0.8, 0.7], [-2.6, DERRICK_DECK_Y, -2.6, 1.7, 1.05], [-4.1, DERRICK_DECK_Y, -4.7, 2.6, 0.6],
    [-3.9, 4.6, -2.2, 0.4, 0.75], [-2.2, 6.2, -3.9, 1.5, 0.68], [-3.4, 8.1, -3.4, 2.4, 0.62],
    [3.6, DERRICK_DECK_Y, 3.6, 0.9, 0.95], [4.4, DERRICK_DECK_Y, 3.1, 2.2, 0.8], [3.1, DERRICK_DECK_Y, 4.4, 3.0, 0.88]
  ]
  root.add(
    instanceAsset(
      loaded.chromeStack.scene,
      stackDefs.map(([x, y, z, ry, s]) => makeMatrix({ x, y, z, ry, rx: 0.06, s })),
      { name: 'prop_chrome_exhaust_stack' }
    )
  )

  tuneAssetMaterials(loaded.carFrame.scene, 'rusty_steel_plate', { wear: false })
  const frameDefs = [
    [-3.3, 6.4, -3.3, 0.785, 1.0],
    [-1.2, 9.6, -4.4, 0.35, 0.9],
    [3.4, 7.6, 3.4, 2.356, 0.95]
  ]
  root.add(
    instanceAsset(
      loaded.carFrame.scene,
      frameDefs.map(([x, y, z, ry, s]) => makeMatrix({ x, y, z, ry, s })),
      { name: 'prop_hanging_car_frame' }
    )
  )
  const cableBoxes = [
    [-3.3, 9.1, -3.3, 0.08, 5.2, 0.08, 0.0], [-1.2, 12.0, -4.4, 0.08, 4.6, 0.08, 0.0],
    [3.4, 10.1, 3.4, 0.08, 4.8, 0.08, 0.0]
  ]
  // Cantilever booms from the derrick axis to each cable head, so no hoist cable ever ends in mid-air.
  for (const [fx, fz, topY] of [[-3.3, -3.3, 11.7], [-1.2, -4.4, 14.3], [3.4, 3.4, 12.5]]) {
    const len = Math.hypot(fx, fz)
    cableBoxes.push([fx * 0.5, topY, fz * 0.5, len + 0.5, 0.26, 0.26, Math.atan2(-fz, fx)])
  }
  root.add(
    instancedBoxes(
      { rusty: mats.rusty },
      cableBoxes.map(([x, y, z, sx, sy, sz, ry]) => ({ variant: 'rusty', x, y, z, sx, sy, sz, ry })),
      'hanging_cables'
    )
  )

  tuneAssetMaterials(loaded.workbench.scene, 'rusty_steel_plate', { wear: false })
  const workbench = placeAsset(loaded.workbench, { x: 15.6, y: 0, z: 30.4, ry: Math.PI })
  workbench.name = 'prop_menu_workbench'
  root.add(workbench)

  // --------------------------------------------------------------- boss actor
  tuneAssetMaterials(loaded.boss.scene, 'painted_scrap_metal', { wear: false })
  const boss = placeAsset(loaded.boss, { x: 17, y: 0, z: -11, ry: -2.5 })
  boss.name = 'boss_raider_war_rig'
  boss.userData = { ...(boss.userData || {}), s04ShowcaseActor: true, bossActor: true }
  root.add(boss)

  // ---------------------------------------------------------------- oil puddles
  const oilMat = new THREE.MeshStandardMaterial({ name: 'level::oil_puddle', color: 0x060504, metalness: 0.0, roughness: 0.05 })
  oilMat.userData.surface = 'oil'
  disposables.push(oilMat)
  const puddleDefs = [
    [-6, 0.008, -9, 4.6, 3.6, 11], [7, 0.008, 8, 4.2, 3.2, 23], [0, 0.008, 21, 2.6, 4.6, 37],
    [-24.5, 0.008, 8, 2.6, 2.6, 41], [23.5, 0.008, -8, 2.6, 2.6, 53], [0, GANTRY_Y + 0.008, -26, 3.0, 2.0, 67],
    [-12, 0.008, 16, 3.4, 2.6, 71], [13, 0.008, -15, 3.2, 2.8, 83]
  ]
  for (const [x, y, z, rx, rz, seed] of puddleDefs) {
    const geo = puddleGeometry(rx, rz, seed)
    disposables.push(geo)
    const mesh = new THREE.Mesh(geo, oilMat)
    mesh.name = 'oil_puddle'
    mesh.position.set(x, y, z)
    mesh.rotation.y = (seed % 7) * 0.4
    mesh.receiveShadow = true
    mesh.castShadow = false
    mesh.userData = { surface: 'oil', oilFilm: true }
    root.add(mesh)
  }

  // -------------------------------------------------------------------- decals
  const emblemTex = makeDecalTexture(512, 512, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h)
    ctx.translate(w / 2, h / 2)
    ctx.fillStyle = '#e9e2d0'
    ctx.strokeStyle = '#1a1612'
    ctx.lineWidth = 10
    for (let i = 0; i < 12; i++) {
      ctx.save()
      ctx.rotate((i / 12) * Math.PI * 2)
      ctx.fillRect(-26, -232, 52, 60)
      ctx.restore()
    }
    ctx.beginPath()
    ctx.arc(0, 0, 178, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#1a1612'
    ctx.beginPath()
    ctx.arc(0, -18, 96, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillRect(-46, 52, 92, 62)
    ctx.fillStyle = '#e9e2d0'
    ctx.beginPath()
    ctx.arc(-38, -24, 26, 0, Math.PI * 2)
    ctx.arc(38, -24, 26, 0, Math.PI * 2)
    ctx.fill()
    for (let i = -2; i <= 2; i++) ctx.fillRect(i * 20 - 6, 58, 12, 50)
  })
  const hazardTex = makeDecalTexture(512, 128, (ctx, w, h) => {
    ctx.fillStyle = '#d8a21c'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#17130f'
    for (let x = -h; x < w + h; x += 64) {
      ctx.beginPath()
      ctx.moveTo(x, h)
      ctx.lineTo(x + 32, h)
      ctx.lineTo(x + 32 + h, 0)
      ctx.lineTo(x + h, 0)
      ctx.closePath()
      ctx.fill()
    }
  })
  disposables.push(emblemTex, hazardTex)
  const emblemMat = new THREE.MeshStandardMaterial({
    name: 'level::decal_emblem',
    map: emblemTex,
    transparent: true,
    depthWrite: false,
    roughness: 0.62,
    metalness: 0.1,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  })
  const hazardMat = new THREE.MeshStandardMaterial({
    name: 'level::decal_hazard',
    map: hazardTex,
    transparent: true,
    depthWrite: false,
    roughness: 0.55,
    metalness: 0.2,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  })
  disposables.push(emblemMat, hazardMat)
  const decalPlane = new THREE.PlaneGeometry(1, 1)
  disposables.push(decalPlane)
  const decalDefs = [
    [emblemMat, -12.02, 2.0, 29, Math.PI / 2, 2.6, 2.6],
    [emblemMat, 12.02, 2.0, 29, -Math.PI / 2, 2.6, 2.6],
    [emblemMat, -26.88, 2.0, -6.0, Math.PI / 2, 2.4, 2.4],
    [hazardMat, -8, 1.85, 24.62, 0, 2.2, 0.5],
    [hazardMat, 8, 1.85, 24.62, 0, 2.2, 0.5],
    [hazardMat, 0, 0.9, 27.2, 0, 6.0, 0.6]
  ]
  for (const [mat, x, y, z, ry, sx, sy] of decalDefs) {
    const d = new THREE.Mesh(decalPlane, mat)
    d.name = 'decal'
    d.position.set(x, y, z)
    d.rotation.y = ry
    d.scale.set(sx, sy, 1)
    d.castShadow = false
    d.receiveShadow = true
    d.userData = { shadowOptOut: true, decal: true }
    root.add(d)
  }

  // ------------------------------------------------------------------- lights
  const lighting = knowledgePreset.lighting || {}
  const sunDir = sunDirectionFromAngles(SUN_AZIMUTH_DEG, SUN_ELEVATION_DEG)
  const keyCfg = lighting.key || {}
  const key = new THREE.DirectionalLight(keyCfg.color || '#ffac62', Number(keyCfg.intensity ?? 5.6))
  key.name = 'sun_key'
  key.position.copy(sunDir).multiplyScalar(Number(keyCfg.distance ?? 105))
  key.target.position.set(0, 0, 0)
  key.castShadow = true
  key.shadow.mapSize.set(Number(keyCfg.shadow?.mapSize ?? 2048), Number(keyCfg.shadow?.mapSize ?? 2048))
  const sc = key.shadow.camera
  sc.left = Number(keyCfg.shadow?.left ?? -52)
  sc.right = Number(keyCfg.shadow?.right ?? 52)
  sc.bottom = Number(keyCfg.shadow?.bottom ?? -24)
  sc.top = Number(keyCfg.shadow?.top ?? 46)
  sc.near = Number(keyCfg.shadow?.near ?? 10)
  sc.far = Number(keyCfg.shadow?.far ?? 170)
  sc.updateProjectionMatrix()
  key.shadow.bias = Number(keyCfg.shadow?.bias ?? -0.0004)
  key.shadow.normalBias = Number(keyCfg.shadow?.normalBias ?? 0.04)
  scene.add(key, key.target)

  const fillCfg = lighting.fill || {}
  const fillAzimuth = Math.atan2(sunDir.x, sunDir.z) + Number(fillCfg.azimuthOffsetRad ?? 2.2934)
  const fillPolar = Number(fillCfg.polarRad ?? 1.27)
  const fillDir = new THREE.Vector3(
    Math.sin(fillPolar) * Math.sin(fillAzimuth),
    Math.cos(fillPolar),
    Math.sin(fillPolar) * Math.cos(fillAzimuth)
  ).normalize()
  const fill = new THREE.DirectionalLight(fillCfg.color || '#b4ffef', Number(fillCfg.intensity ?? 0.494))
  fill.name = 'sky_fill'
  fill.position.copy(fillDir).multiplyScalar(Number(fillCfg.distance ?? 60))
  fill.target.position.set(0, 0, 0)
  fill.castShadow = false
  scene.add(fill, fill.target)

  const hemiCfg = lighting.hemisphere || {}
  const groundColor = new THREE.Color(fillCfg.color || '#b4ffef').multiplyScalar(Number(hemiCfg.groundScale ?? 0.38))
  const hemi = new THREE.HemisphereLight(hemiCfg.sky || '#c5f3ff', groundColor, Number(hemiCfg.intensity ?? 0.217))
  hemi.name = 'sky_hemisphere'
  scene.add(hemi)

  const practicals = [
    { id: 'pump_west', pos: [-25, 3.3, 8], color: '#ffa35c', intensity: 54, distance: 6 },
    { id: 'pump_east', pos: [24, 3.3, -8], color: '#ffa35c', intensity: 54, distance: 6 },
    { id: 'pump_north', pos: [0, 8.6, -26], color: '#ffa35c', intensity: 54, distance: 6 },
    { id: 'derrick_flame', pos: [flameTip.x, flameTip.y + 0.4, flameTip.z], color: '#ff9a4a', intensity: 320, distance: 34 }
  ]
  const localLights = []
  for (const p of practicals) {
    const light = new THREE.PointLight(p.color, p.intensity, p.distance, 2)
    light.name = `practical_${p.id}`
    light.position.set(p.pos[0], p.pos[1], p.pos[2])
    light.castShadow = false
    light.userData.baseIntensity = p.intensity
    scene.add(light)
    localLights.push(light)
  }

  // Cold welding-spill fills: the warm key / orange haze must not own every highlight, so the chrome and
  // wet deck pick up a blue counter-light. Always visible (intensity-only modulation, no shader recompiles).
  const coldFills = [
    { id: 'cold_west', pos: [-24, 3.0, 4], intensity: 70 },
    { id: 'cold_east', pos: [21, 3.0, 15], intensity: 70 },
    { id: 'cold_north', pos: [0, 7.6, -27.4], intensity: 34 },
    { id: 'cold_court', pos: [-6, 2.6, -8], intensity: 60 }
  ]
  for (const c of coldFills) {
    const light = new THREE.PointLight('#6fc4ff', c.intensity, 16, 2)
    light.name = `practical_${c.id}`
    light.position.set(c.pos[0], c.pos[1], c.pos[2])
    light.castShadow = false
    light.userData.baseIntensity = c.intensity
    scene.add(light)
    localLights.push(light)
  }

  const arcDefs = [
    { id: 'arc_west', pos: [-25.4, 1.55, 2.6], target: [-24.2, 0, 3.6] },
    { id: 'arc_east', pos: [20.6, 1.55, 16.4], target: [21.8, 0, 15.4] }
  ]
  const arcMat = new THREE.MeshBasicMaterial({ name: 'level::weld_arc', color: new THREE.Color(2.6, 5.2, 9.4) })
  arcMat.toneMapped = false
  disposables.push(arcMat)
  const arcGeo = new THREE.SphereGeometry(0.13, 12, 8)
  disposables.push(arcGeo)
  const emitters = []
  for (const a of arcDefs) {
    const spot = new THREE.SpotLight('#81ccff', 320, 14, 0.62, 0.4, 2)
    spot.name = `weld_${a.id}`
    spot.position.set(a.pos[0], a.pos[1], a.pos[2])
    spot.target.position.set(a.target[0], a.target[1], a.target[2])
    spot.castShadow = false
    spot.userData.baseIntensity = 320
    scene.add(spot, spot.target)
    localLights.push(spot)
    const glow = new THREE.Mesh(arcGeo, arcMat)
    glow.name = `weld_arc_glow_${a.id}`
    glow.position.set(a.pos[0], a.pos[1], a.pos[2])
    glow.userData = { shadowOptOut: true, prismShadow: false, noLOD: true, s04ShowcaseActor: true }
    root.add(glow)
    emitters.push({ center: new THREE.Vector3(a.pos[0], a.pos[1], a.pos[2]), omni: true, radius: 0.25, tint: new THREE.Color(0.55, 0.8, 1.0), gain: 0.9 })
    tick.push(seconds => {
      const flicker = 0.72 + 0.28 * Math.sin(seconds * 37.0 + a.pos[0]) * Math.sin(seconds * 23.0 + a.pos[2])
      spot.intensity = 320 * flicker
    })
  }

  // ------------------------------------------------------------------- flame
  const flameGeo = new THREE.ConeGeometry(1.5, 6.5, 22, 6, true)
  disposables.push(flameGeo)
  const flameMat = new THREE.ShaderMaterial({
    name: 'level::derrick_flame',
    uniforms: {
      uTime: { value: 0 },
      uHot: { value: new THREE.Color(4.2, 2.1, 0.55) },
      uCool: { value: new THREE.Color(1.4, 0.24, 0.04) }
    },
    vertexShader: FLAME_VERTEX,
    fragmentShader: FLAME_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false
  })
  disposables.push(flameMat)
  const flame = new THREE.Mesh(flameGeo, flameMat)
  flame.name = 'derrick_flame_cone'
  flame.position.set(flameTip.x + 3.25, flameTip.y + 0.35, flameTip.z)
  flame.rotation.z = Math.PI / 2 - 0.11
  flame.userData = { shadowOptOut: true, prismShadow: false, noLOD: true, s04ShowcaseActor: true }
  root.add(flame)
  const coreMat = new THREE.MeshBasicMaterial({ name: 'level::flame_core', color: new THREE.Color(6.0, 3.0, 0.8) })
  coreMat.toneMapped = false
  disposables.push(coreMat)
  const coreGeo = new THREE.SphereGeometry(0.75, 16, 10)
  disposables.push(coreGeo)
  const flameCore = new THREE.Mesh(coreGeo, coreMat)
  flameCore.name = 'derrick_flame_core'
  flameCore.position.copy(flameTip)
  flameCore.userData = { shadowOptOut: true, prismShadow: false, noLOD: true, s04ShowcaseActor: true }
  root.add(flameCore)
  emitters.push({ center: flameTip.clone(), omni: true, radius: 1.2, tint: new THREE.Color(1.0, 0.52, 0.18), gain: 1.0 })
  tick.push(seconds => {
    flameMat.uniforms.uTime.value = seconds
    const pulse = 0.9 + 0.1 * Math.sin(seconds * 9.0)
    const light = localLights.find(l => l.name === 'practical_derrick_flame')
    if (light) light.intensity = 320 * pulse
  })

  // ------------------------------------------------- collision / raycast proxies
  const colWorld = await loader.loadCollisionWorld('assets/models/collision.glb')
  colWorld.root.updateMatrixWorld(true)
  const colliders = []
  const proxyMat = new THREE.MeshBasicMaterial({ name: 'level::collider_proxy' })
  proxyMat.visible = false
  disposables.push(proxyMat)
  const shootableMeshes = []
  const addProxy = (box, name) => {
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), proxyMat)
    mesh.name = `proxy_${name}`
    mesh.position.copy(center)
    mesh.userData = { shadowOptOut: true, prismShadow: false, colliderProxy: true, colliderName: name }
    root.add(mesh)
    shootableMeshes.push(mesh)
    disposables.push(mesh.geometry)
    return mesh
  }
  colWorld.root.traverse(node => {
    if (!node.isMesh) return
    const box = new THREE.Box3().setFromObject(node)
    if (node.name === 'col_landmark_oil_derrick') return
    colliders.push(box)
    addProxy(box, node.name)
  })
  const derrickBox = new THREE.Box3(new THREE.Vector3(-DERRICK_CORE, DERRICK_DECK_Y, -DERRICK_CORE), new THREE.Vector3(DERRICK_CORE, 25.3, DERRICK_CORE))
  colliders.push(derrickBox)
  addProxy(derrickBox, 'col_landmark_oil_derrick')
  for (const [x, z] of [[5.1, 0], [-5.1, 0], [0, 5.0], [0, -5.0]]) {
    const leg = new THREE.Box3(new THREE.Vector3(x - 0.7, DERRICK_DECK_Y, z - 0.7), new THREE.Vector3(x + 0.7, 6.4, z + 0.7))
    colliders.push(leg)
    addProxy(leg, 'col_derrick_leg')
  }

  function groundHeight(x, z) {
    const m = Math.max(Math.abs(x), Math.abs(z))
    if (m <= 7 && m >= DERRICK_CORE) return DERRICK_DECK_Y
    return 0
  }

  const bindings = {
    bounds: levelLayout.bounds || [-ARENA, -ARENA, ARENA, ARENA],
    floor: 0,
    ground: [sandMesh],
    sunDir,
    sunColor: new THREE.Color(keyCfg.color || '#ffac62'),
    emitters,
    tick,
    derrick: { root: derrickRoot, sockets: derrickInstance.sockets || {}, flameTip },
    landmarks: { derrick: derrickRoot, boss }
  }

  function dispose() {
    for (const d of disposables) d.dispose?.()
  }

  return {
    scene,
    bindings,
    colliders,
    walkMeshes: colWorld.walkMeshes,
    shootableMeshes,
    occluders: shootableMeshes,
    staticCells: null,
    localLights,
    getMaterialQuotas: () => computeMaterialQuotas(scene),
    groundHeight,
    dispose
  }
}
