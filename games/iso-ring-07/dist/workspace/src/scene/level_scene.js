/**
 * ISO-RING 07 — S04 three-layer scene assembly (Macro / Meso / Micro).
 *
 * Knowledge de-SDK mode: pure three + three/addons + postprocessing + n8ao (no private render SDK).
 * Single source of truth for placement is design/level_layout.json + design/golden_shots.json.
 */

import * as THREE from 'three'
import { createAssetLoader, resolveProjectUrl } from './asset_loader.js'
import { createBrushedMetalTextures, createWetTextures } from '../render/lookdev_setup.js'
import {
  addMesh,
  bevelBox,
  computeMaterialQuotas,
  createArrowTexture,
  createBiomassTexture,
  createHazardTexture,
  createNebulaTexture,
  createShaftTexture,
  createSignTexture,
  createSoftPuffTexture,
  instanceAsset,
  makeCanvasTexture,
  place,
  rampBasis,
  socketTransforms
} from './arena_kit.js'
import nativePreset from '../render/lookdev_preset.json' with { type: 'json' }

const DEG = Math.PI / 180
const R_WALL_INNER = 19.5
const R_WALL_ORIGIN = 19.72
const R_CATWALK = 15.79
const CATWALK_DECK_Y = 3.6
const CATWALK_MODEL_Y = 3.1
const CATWALK_LEN_SCALE = 0.905

const polar = (r, deg) => [r * Math.cos(deg * DEG), r * Math.sin(deg * DEG)]
const ringRot = deg => (90 - deg) * DEG

/**
 * Low-key HDR environment for ISO-RING 07: near-black ambient + 12 discrete cold ceiling strips +
 * 4 amber door/pod bars near the horizon, so high-metalness surfaces read as dark wet steel with
 * structured highlights instead of a flat bright wash (S02A lighting mood board).
 */
function createHdrEnvironment() {
  const w = 256
  const h = 128
  const data = new Uint16Array(w * h * 4)
  const half = THREE.DataUtils.toHalfFloat
  const amberU = [0.5, 0.0, 0.25, 0.75]
  const stripCount = 12
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1)
    const up = Math.max(0, (v - 0.5) * 2)
    const down = Math.max(0, (0.5 - v) * 2)
    const stripBand = Math.exp(-Math.pow((v - 0.74) / 0.05, 2))
    const horizon = Math.exp(-Math.pow((v - 0.55) / 0.032, 2))
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1)
      let amber = 0
      for (const au of amberU) {
        let du = Math.abs(u - au)
        if (du > 0.5) du = 1 - du
        amber += Math.exp(-Math.pow(du / 0.011, 2))
      }
      let strip = 0
      for (let k = 0; k < stripCount; k++) {
        let du = Math.abs(u - (k + 0.5) / stripCount)
        if (du > 0.5) du = 1 - du
        strip += Math.exp(-Math.pow(du / 0.011, 2))
      }
      const cold = 0.17 + 0.17 * up + 2.3 * strip * stripBand
      const warm = 0.1 + 1.15 * amber * horizon
      const floorBounce = 0.03 + 0.06 * down
      const i = (y * w + x) * 4
      data[i] = half(0.45 * cold + 1.25 * warm + 0.3 * floorBounce)
      data[i + 1] = half(0.8 * cold + 0.7 * warm + 0.45 * floorBounce)
      data[i + 2] = half(1.1 * cold + 0.28 * warm + 0.5 * floorBounce)
      data[i + 3] = half(1)
    }
  }
  const env = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType)
  env.mapping = THREE.EquirectangularReflectionMapping
  env.colorSpace = THREE.LinearSRGBColorSpace
  env.needsUpdate = true
  return env
}

async function loadDesignJson(relPath, fallback) {
  try {
    const res = await fetch(resolveProjectUrl(relPath), { cache: 'no-store' })
    if (!res.ok) return fallback
    return await res.json()
  } catch {
    return fallback
  }
}

export async function buildLevelScene(levelLayout = {}, camera = null) {
  const scene = new THREE.Scene()
  const disposables = []
  const solidMeshes = []
  const staging = { boss: null, larvae: [], viewmodel: null, muzzle: null, bossGlow: null, atmosphere: [] }

  const layout = await loadDesignJson('design/level_layout.json', levelLayout)
  const loader = createAssetLoader()
  // The first-person viewmodel is parented to the camera, so the camera must be part of the scene
  // graph for the arms / rifle to render and for the live arm cross-section audit to see them.
  if (camera && !camera.parent) scene.add(camera)

  const bevelCfg = levelLayout?.bevel || nativePreset.bevel
  const radius = Number(bevelCfg?.radius)
  if (bevelCfg?.enabled !== true || !(radius > 0)) throw Error('Scene bevel is required')
  const bevel = r => Math.max(0.006, Math.min(r, radius * 4))

  // ---------------------------------------------------------------- environment
  const hdrEnv = createHdrEnvironment()
  scene.environment = hdrEnv
  scene.environmentIntensity = Number(nativePreset.environmentIntensity ?? 2.35)
  disposables.push(hdrEnv)

  // ---------------------------------------------------------------- materials
  const wet = createWetTextures({ size: 256, seed: 42 })
  const brushed = createBrushedMetalTextures({ size: 256, seed: 7 })
  brushed.roughness.repeat.set(5, 5)
  brushed.normal.repeat.set(5, 5)
  disposables.push(brushed.roughness, brushed.normal)
  wet.surface.repeat.set(9, 9)
  wet.detail.repeat.set(5, 5)
  disposables.push(wet.surface, wet.detail, wet.fallback)

  const matDeck = new THREE.MeshStandardMaterial({
    name: 'arena::wet_deck_plate',
    color: 0x30383f,
    metalness: 0.86,
    roughness: 0.6,
    roughnessMap: wet.surface,
    envMapIntensity: 1.25
  })
  const matDeckBand = new THREE.MeshStandardMaterial({
    name: 'arena::deck_inlay_band',
    color: 0x56606a,
    metalness: 0.92,
    roughness: 0.24,
    roughnessMap: wet.detail,
    envMapIntensity: 1.6
  })
  const matDarkSteel = new THREE.MeshStandardMaterial({ name: 'arena::dark_structural_steel', color: 0x3a444d, metalness: 0.9, roughness: 0.38 })
  const matAlloy = new THREE.MeshStandardMaterial({ name: 'arena::brushed_titanium', color: 0x6f7b87, metalness: 0.94, roughness: 0.26 })
  const matGunmetal = new THREE.MeshStandardMaterial({ name: 'arena::gunmetal_trim', color: 0x4a545e, metalness: 0.88, roughness: 0.34 })
  const matPaint = new THREE.MeshStandardMaterial({ name: 'arena::containment_paint', color: 0x8d949b, metalness: 0.55, roughness: 0.44 })
  const matCeiling = new THREE.MeshStandardMaterial({ name: 'arena::ceiling_plate', color: 0x262d34, metalness: 0.85, roughness: 0.46, side: THREE.DoubleSide })
  const matStripCold = new THREE.MeshStandardMaterial({ name: 'arena::light_strip_cold', color: 0x1b2228, metalness: 0.9, roughness: 0.4, emissive: new THREE.Color(0xcfe8ff), emissiveIntensity: 2.2 })
  const matStripAmber = new THREE.MeshStandardMaterial({ name: 'arena::alarm_bar_amber', color: 0x241a10, metalness: 0.9, roughness: 0.4, emissive: new THREE.Color(0xffb23a), emissiveIntensity: 2.8 })
  const matGlowCyan = new THREE.MeshStandardMaterial({ name: 'arena::miasma_glow', color: 0x06201f, metalness: 0.9, roughness: 0.4, emissive: new THREE.Color(0x39e6d8), emissiveIntensity: 1.3 })
  const matGlowGreen = new THREE.MeshStandardMaterial({ name: 'arena::bio_glow', color: 0x0c1f0c, metalness: 0.9, roughness: 0.4, emissive: new THREE.Color(0x7cff5a), emissiveIntensity: 1.4 })
  const matGlowRed = new THREE.MeshStandardMaterial({ name: 'arena::core_glow', color: 0x22080a, metalness: 0.9, roughness: 0.4, emissive: new THREE.Color(0xff2e3d), emissiveIntensity: 2.2 })
  const matGlowBlue = new THREE.MeshStandardMaterial({ name: 'arena::life_lamp', color: 0x08131f, metalness: 0.9, roughness: 0.4, emissive: new THREE.Color(0x4aa8ff), emissiveIntensity: 2.4 })
  const matOculus = new THREE.MeshStandardMaterial({ name: 'arena::oculus_glow', color: 0x05100f, metalness: 0.9, roughness: 0.5, emissive: new THREE.Color(0x2ad4c8), emissiveIntensity: 0.42 })
  disposables.push(matDeck, matDeckBand, matDarkSteel, matAlloy, matGunmetal, matPaint, matCeiling, matStripCold, matStripAmber, matGlowCyan, matGlowGreen, matGlowRed, matGlowBlue, matOculus)

  const geometryCache = new Map()
  const cachedGeo = (key, make) => {
    if (!geometryCache.has(key)) {
      const g = make()
      geometryCache.set(key, g)
      disposables.push(g)
    }
    return geometryCache.get(key)
  }

  // ---------------------------------------------------------------- assets
  const A = rel => 'assets/models/' + rel
  const assetPaths = {
    bulkhead: A('arch/arch_ring_bulkhead_segment.glb'),
    airlock: A('arch/arch_airlock_door.glb'),
    catwalk: A('arch/arch_catwalk_segment.glb'),
    truss: A('arch/arch_ceiling_ring_truss.glb'),
    rib: A('arch/arch_steel_rib_truss.glb'),
    pod: A('arch/arch_escape_pod.glb'),
    vent: A('arch/arch_vent_duct_stack.glb'),
    spire: A('arch/landmark_culture_spire.glb'),
    cryo: A('props/prop_cryo_pod.glb'),
    tank: A('props/prop_bio_tank_half.glb'),
    crate: A('props/prop_supply_crate.glb'),
    drum: A('props/prop_sealed_drum.glb'),
    locker: A('props/prop_metal_locker.glb'),
    cart: A('props/prop_tool_cart.glb'),
    reel: A('props/prop_cable_reel.glb'),
    tarp: A('props/prop_tarp_cargo_bundle.glb'),
    handTruck: A('props/prop_hand_truck.glb'),
    gasRack: A('props/prop_gas_cylinder_rack.glb'),
    medCase: A('props/prop_medical_case.glb'),
    extinguisher: A('props/prop_fire_extinguisher.glb'),
    grate: A('props/prop_floor_drain_grate.glb'),
    conduit: A('props/prop_cable_conduit_run.glb'),
    pipeRun: A('props/prop_wall_pipe_run.glb'),
    valve: A('props/prop_pipe_valve_cluster.glb'),
    lamp: A('props/prop_explosion_proof_lamp.glb'),
    sign: A('props/prop_hazard_sign_plate.glb'),
    beacon: A('props/prop_amber_warning_beacon.glb'),
    biomass: A('props/prop_nest_biomass_overgrowth.glb'),
    nestCore: A('hero/nest_core.glb'),
    boss: A('hero/boss_matriarch.glb'),
    larva: A('hero/enemy_parasite_larva.glb'),
    arms: A('hero/player_arms.glb'),
    rifle: A('hero/wpn_pulse_rifle.glb')
  }
  const loaded = {}
  await Promise.all(
    Object.entries(assetPaths).map(async ([key, rel]) => {
      try {
        loaded[key] = await loader.loadGlb(rel)
      } catch (err) {
        console.warn('[arena] asset failed', key, rel, err?.message || err)
      }
    })
  )

  const tuneMaterial = (root, name, patch) => {
    root.traverse(n => {
      if (!n.isMesh) return
      const mats = Array.isArray(n.material) ? n.material : [n.material]
      for (const m of mats) {
        if (m && m.name === name) Object.assign(m, patch)
      }
    })
  }
  // S02A blueprint calls for brushed gunmetal cryo casings: the S03 light-grey paint slot is
  // retuned to dark gunmetal so the macro closeup reads as brushed steel with bevel highlights.
  if (loaded.cryo) {
    tuneMaterial(loaded.cryo.scene, 'prop_cryo_pod::slot_0_1', {
      color: new THREE.Color(0x4f5963),
      metalness: 0.85,
      roughness: 0.42,
      roughnessMap: brushed.roughness,
      normalMap: brushed.normal,
      normalScale: new THREE.Vector2(0.28, 0.28)
    })
  }
  if (loaded.tank) {
    tuneMaterial(loaded.tank.scene, 'prop_bio_tank_half::slot_0_5', {
      color: new THREE.Color(0x4f5963),
      metalness: 0.85,
      roughness: 0.44,
      roughnessMap: brushed.roughness,
      normalMap: brushed.normal,
      normalScale: new THREE.Vector2(0.28, 0.28)
    })
    tuneMaterial(loaded.tank.scene, 'prop_bio_tank_half::slot_0_7', { emissiveIntensity: 0.7 })
  }
  if (loaded.biomass) {
    // glow nodes read as bioluminescent veins instead of blown-out lamps
    tuneMaterial(loaded.biomass.scene, 'prop_nest_biomass_overgrowth::slot_0_3', {
      color: new THREE.Color(0x1d4a1a),
      emissive: new THREE.Color(0x2f8a22),
      emissiveIntensity: 0.5
    })
  }

  // ---------------------------------------------------------------- macro: deck + ceiling
  const deckGeo = new THREE.CircleGeometry(20.8, 96)
  deckGeo.rotateX(-Math.PI / 2)
  disposables.push(deckGeo)
  const deck = addMesh(scene, deckGeo, matDeck, { name: 'arena_deck', userData: { bareFloor: true, surface: 'metal', beveled: true } })
  solidMeshes.push(deck)

  const bandGeo = (inner, outer) => {
    const g = new THREE.RingGeometry(inner, outer, 96, 1)
    g.rotateX(-Math.PI / 2)
    return g
  }
  for (const [inner, outer] of [[8.55, 9.05], [12.35, 12.85], [16.95, 17.45]]) {
    const g = bandGeo(inner, outer)
    disposables.push(g)
    addMesh(scene, g, matDeckBand, { position: [0, 0.006, 0], castShadow: false, name: 'arena_deck_band', userData: { bareFloor: true, surface: 'metal', beveled: true } })
  }

  const seamGeo = cachedGeo('seam', () => {
    const g = bevelBox(14.0, 0.012, 0.14, 0.005, 1)
    g.translate(0, 0, 0)
    return g
  })
  const seamMats = []
  for (let k = 0; k < 12; k++) {
    const deg = 15 + k * 30
    const [x, z] = polar(12.4, deg)
    seamMats.push(place(x, 0.005, z, -deg * DEG))
  }
  const seams = instanceAsset(new THREE.Group().add(new THREE.Mesh(seamGeo, matDarkSteel)), seamMats, { castShadow: false, name: 'arena_deck_seams' })
  seams.traverse(n => {
    if (n.isMesh) n.userData.bareFloor = true
  })
  scene.add(seams)

  const ceilGeo = new THREE.RingGeometry(4.6, 20.9, 72, 1)
  ceilGeo.rotateX(Math.PI / 2)
  disposables.push(ceilGeo)
  addMesh(scene, ceilGeo, matCeiling, { position: [0, 12.5, 0], castShadow: false, name: 'arena_ceiling', userData: { surface: 'metal', beveled: true } })

  const shaftGeo = new THREE.CylinderGeometry(4.6, 4.6, 5.5, 48, 1, true)
  disposables.push(shaftGeo)
  addMesh(scene, shaftGeo, matCeiling, { position: [0, 15.2, 0], castShadow: false, name: 'arena_oculus_shaft', userData: { surface: 'metal' } })
  const oculusGlowGeo = new THREE.CircleGeometry(4.5, 48)
  oculusGlowGeo.rotateX(Math.PI / 2)
  disposables.push(oculusGlowGeo)
  addMesh(scene, oculusGlowGeo, matOculus, { position: [0, 17.6, 0], castShadow: false, name: 'arena_oculus_glow', userData: { shadowOptOut: true } })

  // ---------------------------------------------------------------- macro: ring bulkhead
  const wallAngles = []
  for (let k = 0; k < 24; k++) {
    const deg = k * 15
    if (deg === 0 || deg === 180 || deg === 270) continue
    wallAngles.push(deg)
  }
  const wallScale = R_WALL_INNER / 20.79
  const wallMats = wallAngles.map(deg => {
    const [x, z] = polar(R_WALL_ORIGIN, deg)
    return place(x, 0, z, ringRot(deg), wallScale, 1, wallScale)
  })
  if (loaded.bulkhead) {
    const walls = instanceAsset(loaded.bulkhead.scene, wallMats, { name: 'arena_bulkhead' })
    scene.add(walls)
    walls.traverse(n => {
      if (n.isMesh) solidMeshes.push(n)
    })
  }

  const pilasterGeo = cachedGeo('pilaster', () => bevelBox(0.56, 12.5, 0.5, bevel(0.03), 2))
  const pilasterMats = []
  for (let k = 0; k < 24; k++) {
    const deg = 7.5 + k * 15
    const [x, z] = polar(19.32, deg)
    pilasterMats.push(place(x, 6.25, z, ringRot(deg)))
  }
  scene.add(instanceAsset(new THREE.Group().add(new THREE.Mesh(pilasterGeo, matDarkSteel)), pilasterMats, { name: 'arena_wall_pilasters' }))

  // portholes (nebula windows) on selected wall segments
  const portholeAngles = [22.5, 67.5, 112.5, 157.5, 202.5, 337.5]
  const nebulaTex = createNebulaTexture(7)
  disposables.push(nebulaTex)
  const matNebula = new THREE.MeshBasicMaterial({ name: 'arena::nebula_window', map: nebulaTex, color: new THREE.Color(1.7, 1.7, 1.7), toneMapped: true })
  const matGlass = new THREE.MeshStandardMaterial({ name: 'arena::porthole_glass', color: 0x9fd8ff, metalness: 0.6, roughness: 0.05, transparent: true, opacity: 0.22 })
  disposables.push(matNebula, matGlass)
  const portFrameGeo = cachedGeo('portframe', () => new THREE.TorusGeometry(1.22, 0.17, 14, 40))
  const portDiscGeo = cachedGeo('portdisc', () => new THREE.CircleGeometry(1.18, 40))
  const portInnerGeo = cachedGeo('portinner', () => new THREE.TorusGeometry(1.02, 0.05, 10, 40))
  if (loaded.bulkhead) {
    const socketList = socketTransforms(loaded.bulkhead.scene, 'socket_porthole', wallMats)
    wallAngles.forEach((deg, idx) => {
      if (!portholeAngles.includes(deg)) return
      const s = socketList[idx]
      if (!s) return
      const holder = new THREE.Group()
      holder.position.copy(s.position)
      holder.quaternion.copy(s.quaternion)
      const frame = addMesh(holder, portFrameGeo, matGunmetal, { name: 'arena_porthole_frame', userData: { beveled: true } })
      const inner = addMesh(holder, portInnerGeo, matAlloy, { position: [0, 0, -0.06], name: 'arena_porthole_inner' })
      const disc = addMesh(holder, portDiscGeo, matNebula, { position: [0, 0, -0.02], castShadow: false, receiveShadow: false, name: 'arena_porthole_nebula', userData: { shadowOptOut: true } })
      const glass = addMesh(holder, portDiscGeo, matGlass, { position: [0, 0, -0.1], castShadow: false, receiveShadow: false, name: 'arena_porthole_glass', userData: { shadowOptOut: true } })
      holder.userData.porthole = true
      scene.add(holder)
      void frame
      void inner
      void disc
      void glass
    })
  }

  // ---------------------------------------------------------------- macro: airlocks + biomass seals
  const airlockAngles = [0, 180, 270]
  const biomassTex = createBiomassTexture(3)
  disposables.push(biomassTex)
  const matBiomassSeal = new THREE.MeshStandardMaterial({
    name: 'arena::biomass_seal',
    color: 0x1a2b25,
    map: biomassTex,
    emissiveMap: biomassTex,
    emissive: new THREE.Color(0x7cff5a),
    emissiveIntensity: 0.55,
    metalness: 0.55,
    roughness: 0.22
  })
  disposables.push(matBiomassSeal)
  const sealGeo = cachedGeo('seal', () => new THREE.PlaneGeometry(4.6, 4.3, 12, 12))
  const alarmBarGeo = cachedGeo('alarmbar', () => bevelBox(1.5, 0.16, 0.14, 0.02, 2))
  for (const deg of airlockAngles) {
    if (loaded.airlock) {
      const [x, z] = polar(19.9, deg)
      const door = loaded.airlock.scene.clone(true)
      door.position.set(x, 0, z)
      door.rotation.y = ringRot(deg)
      door.traverse(n => {
        if (n.isMesh) {
          n.castShadow = true
          n.receiveShadow = true
          n.userData.beveled = true
          solidMeshes.push(n)
        }
      })
      scene.add(door)
    }
    const [sx, sz] = polar(19.36, deg)
    const seal = addMesh(scene, sealGeo, matBiomassSeal, { position: [sx, 2.25, sz], rotation: [0, ringRot(deg), 0], name: 'arena_biomass_seal', userData: { surface: 'organic' } })
    seal.material.side = THREE.DoubleSide
    const [bx, bz] = polar(19.3, deg)
    addMesh(scene, alarmBarGeo, matStripAmber, { position: [bx, 4.72, bz], rotation: [0, ringRot(deg), 0], castShadow: false, name: 'arena_airlock_alarm_bar', userData: { shadowOptOut: true } })
  }

  // ---------------------------------------------------------------- macro: catwalk ring + bridges
  const catwalkAngles = []
  for (let k = 0; k < 12; k++) catwalkAngles.push(15 + k * 30)
  const catwalkMats = catwalkAngles.map(deg => {
    const [x, z] = polar(R_CATWALK, deg)
    return place(x, CATWALK_MODEL_Y, z, ringRot(deg), CATWALK_LEN_SCALE, 1, 1)
  })
  if (loaded.catwalk) {
    const ring = instanceAsset(loaded.catwalk.scene, catwalkMats, { name: 'arena_catwalk_ring' })
    scene.add(ring)
    ring.traverse(n => {
      if (n.isMesh) solidMeshes.push(n)
    })
  }
  const pierGeo = cachedGeo('catwalk_pier', () => bevelBox(0.62, 0.5, 3.62, bevel(0.03), 2))
  const postGeo = cachedGeo('catwalk_post', () => bevelBox(0.1, 1.12, 0.1, 0.012, 1))
  const pierMats = []
  const postMats = []
  for (let k = 0; k < 12; k++) {
    const deg = k * 30
    const [x, z] = polar(R_CATWALK, deg)
    pierMats.push(place(x, CATWALK_DECK_Y - 0.25, z, ringRot(deg)))
    for (const side of [-1.68, 1.68]) {
      const [px, pz] = polar(R_CATWALK + side, deg)
      postMats.push(place(px, CATWALK_DECK_Y + 0.56, pz, ringRot(deg)))
    }
  }
  scene.add(instanceAsset(new THREE.Group().add(new THREE.Mesh(pierGeo, matGunmetal)), pierMats, { name: 'arena_catwalk_piers' }))
  scene.add(instanceAsset(new THREE.Group().add(new THREE.Mesh(postGeo, matAlloy)), postMats, { name: 'arena_catwalk_posts' }))

  if (loaded.catwalk) {
    const bridgeMats = [place(-8.65, CATWALK_MODEL_Y, 0, 0, 1.238, 1, 0.752), place(8.65, CATWALK_MODEL_Y, 0, 0, 1.238, 1, 0.752)]
    const bridges = instanceAsset(loaded.catwalk.scene, bridgeMats, { name: 'arena_bridges' })
    scene.add(bridges)
    bridges.traverse(n => {
      if (n.isMesh) solidMeshes.push(n)
    })
  }

  // ---------------------------------------------------------------- macro: ribs + ceiling trusses
  const ribPositions = (layout?.pillars || []).map(p => ({ pos: p.position, rot: p.rotation_y_deg }))
  if (!ribPositions.length) {
    for (let k = 0; k < 8; k++) {
      const deg = 15 + k * 30
      const [x, z] = polar(14.3, deg)
      ribPositions.push({ pos: [x, 0, z], rot: 90 - deg })
    }
  }
  if (loaded.rib) {
    const ribMats = ribPositions.map(r => place(r.pos[0], 0, r.pos[2], r.rot * DEG))
    const ribs = instanceAsset(loaded.rib.scene, ribMats, { name: 'arena_ribs' })
    scene.add(ribs)
    ribs.traverse(n => {
      if (n.isMesh) solidMeshes.push(n)
    })
    const lampGeo = cachedGeo('riblamp', () => bevelBox(0.5, 0.12, 0.18, 0.02, 1))
    const lampMats = ribPositions.map(r => place(r.pos[0] * 0.985, 8.05, r.pos[2] * 0.985, r.rot * DEG))
    scene.add(instanceAsset(new THREE.Group().add(new THREE.Mesh(lampGeo, matStripCold)), lampMats, { castShadow: false, name: 'arena_rib_lamps' }))
  }

  if (loaded.truss) {
    const outer = []
    const inner = []
    for (let k = 0; k < 12; k++) {
      const deg = 15 + k * 30
      const [x, z] = polar(15.8, deg)
      outer.push(place(x, 10.9, z, ringRot(deg)))
      const deg2 = k * 30
      const [x2, z2] = polar(8.2, deg2)
      inner.push(place(x2, 11.35, z2, ringRot(deg2), 0.52, 0.85, 0.8))
    }
    const trusses = instanceAsset(loaded.truss.scene, outer.concat(inner), { name: 'arena_ceiling_trusses' })
    scene.add(trusses)
  }

  const stripGeo = cachedGeo('lightstrip', () => bevelBox(1.9, 0.07, 0.16, 0.02, 1))
  const stripMats = []
  for (let k = 0; k < 24; k++) {
    const deg = 7.5 + k * 15
    const [x, z] = polar(14.75, deg)
    stripMats.push(place(x, 10.82, z, ringRot(deg)))
  }
  const strips = instanceAsset(new THREE.Group().add(new THREE.Mesh(stripGeo, matStripCold)), stripMats, { castShadow: false, name: 'arena_ceiling_strips' })
  strips.traverse(n => {
    if (n.isMesh) n.userData.shadowOptOut = true
  })
  scene.add(strips)

  // ---------------------------------------------------------------- hero landmark
  if (loaded.spire) {
    const spire = loaded.spire.scene.clone(true)
    spire.position.set(0, 0, 0)
    spire.traverse(n => {
      if (n.isMesh) {
        n.castShadow = true
        n.receiveShadow = true
        n.userData.beveled = true
        solidMeshes.push(n)
      }
    })
    scene.add(spire)
  }

  // ---------------------------------------------------------------- ramps / platforms
  const rampGroup = new THREE.Group()
  rampGroup.name = 'arena_ramps'
  scene.add(rampGroup)
  const rampSlabGeoCache = new Map()
  const buildRamp = (start, end, width, thickness, mat, railMat) => {
    const basis = rampBasis(start, end)
    const key = `${basis.length.toFixed(2)}_${width.toFixed(2)}_${thickness.toFixed(2)}`
    if (!rampSlabGeoCache.has(key)) {
      rampSlabGeoCache.set(key, bevelBox(basis.length, thickness, width, bevel(0.03), 2))
      disposables.push(rampSlabGeoCache.get(key))
    }
    const slab = new THREE.Mesh(rampSlabGeoCache.get(key), mat)
    slab.quaternion.copy(basis.quat)
    slab.position.copy(basis.mid).addScaledVector(basis.yAxis, -thickness / 2)
    slab.castShadow = true
    slab.receiveShadow = true
    slab.userData = { beveled: true, surface: 'metal' }
    rampGroup.add(slab)
    solidMeshes.push(slab)

    const railGeo = bevelBox(basis.length, 0.07, 0.07, 0.012, 1)
    disposables.push(railGeo)
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(railGeo, railMat)
      rail.quaternion.copy(basis.quat)
      rail.position
        .copy(basis.mid)
        .addScaledVector(basis.zAxis, side * (width / 2 - 0.06))
        .addScaledVector(basis.yAxis, 1.0)
      rail.castShadow = true
      rail.userData = { beveled: true, surface: 'metal' }
      rampGroup.add(rail)
      for (let t = 0.08; t <= 0.93; t += 0.28) {
        const post = new THREE.Mesh(postGeo, railMat)
        post.quaternion.copy(basis.quat)
        post.position
          .copy(basis.s)
          .addScaledVector(basis.xAxis, basis.length * t)
          .addScaledVector(basis.zAxis, side * (width / 2 - 0.06))
          .addScaledVector(basis.yAxis, 0.5)
        post.castShadow = true
        post.userData = { beveled: true, surface: 'metal' }
        rampGroup.add(post)
      }
    }
    return basis
  }

  for (const ramp of layout?.ramps || []) {
    const isPlinth = ramp.id.includes('plinth')
    buildRamp(ramp.start, ramp.end, ramp.width_m, isPlinth ? 0.35 : 0.3, matDeckBand, matAlloy)
  }

  const balcony = layout?.platforms?.find(p => p.id === 'plat_north_balcony')
  if (balcony?.bounds) {
    const [x0, z0, x1, z1] = balcony.bounds
    const w = x1 - x0
    const d = z1 - z0
    const slabGeo = bevelBox(w, 0.4, d, bevel(0.03), 2)
    disposables.push(slabGeo)
    const slab = addMesh(scene, slabGeo, matGunmetal, { position: [(x0 + x1) / 2, 5.8, (z0 + z1) / 2], name: 'arena_north_balcony', userData: { beveled: true, surface: 'metal' } })
    solidMeshes.push(slab)
    const railLongGeo = bevelBox(w, 0.07, 0.07, 0.012, 1)
    disposables.push(railLongGeo)
    addMesh(scene, railLongGeo, matAlloy, { position: [(x0 + x1) / 2, 7.0, z1 - 0.08], name: 'arena_balcony_rail', userData: { beveled: true } })
    for (let x = x0 + 0.2; x <= x1 - 0.15; x += 1.25) {
      addMesh(scene, postGeo, matAlloy, { position: [x, 6.55, z1 - 0.08], name: 'arena_balcony_post', userData: { beveled: true } })
    }
  }

  // ---------------------------------------------------------------- meso: cover clusters
  const coverMats = { cryo: [], tank: [], crate: [] }
  for (const cluster of layout?.cover_clusters || []) {
    for (const item of cluster.items || []) {
      const prop = (item.props && item.props[0]) || ''
      const key = prop.includes('cryo') ? 'cryo' : prop.includes('tank') ? 'tank' : 'crate'
      const scale = key === 'crate' ? 1.55 : 1
      coverMats[key].push(place(item.position[0], item.position[1], item.position[2], (item.rotation_y_deg || 0) * DEG, scale, scale, scale))
    }
  }
  for (const key of ['cryo', 'tank', 'crate']) {
    if (!loaded[key] || !coverMats[key].length) continue
    const grp = instanceAsset(loaded[key].scene, coverMats[key], { name: 'arena_cover_' + key })
    scene.add(grp)
    grp.traverse(n => {
      if (n.isMesh) solidMeshes.push(n)
    })
  }

  // cryo pod life lamps (12 pods keep a faint blue life sign)
  if (loaded.cryo && coverMats.cryo.length) {
    const lifeGeo = cachedGeo('lifelamp', () => new THREE.SphereGeometry(0.055, 12, 8))
    const sockets = socketTransforms(loaded.cryo.scene, 'socket_life_lamp', coverMats.cryo)
    const mats = sockets.map(s => place(s.position.x, s.position.y, s.position.z))
    const lamps = instanceAsset(new THREE.Group().add(new THREE.Mesh(lifeGeo, matGlowBlue)), mats, { castShadow: false, name: 'arena_cryo_life_lamps' })
    lamps.traverse(n => {
      if (n.isMesh) n.userData.shadowOptOut = true
    })
    scene.add(lamps)
  }

  // ---------------------------------------------------------------- meso: airlock nest cores + vents + escape pod
  const nestAngles = [0, 180, 270]
  if (loaded.nestCore) {
    const mats = nestAngles.map(deg => {
      const [x, z] = polar(16.6, deg)
      return place(x, 0, z, ringRot(deg))
    })
    const cores = instanceAsset(loaded.nestCore.scene, mats, { name: 'arena_nest_cores' })
    scene.add(cores)
    cores.traverse(n => {
      if (n.isMesh) solidMeshes.push(n)
    })
    const pulseGeo = cachedGeo('nestpulse', () => new THREE.SphereGeometry(0.28, 16, 12))
    const sockets = socketTransforms(loaded.nestCore.scene, 'socket_core_pulse', mats)
    const pulseMats = sockets.map(s => place(s.position.x, s.position.y, s.position.z))
    const pulses = instanceAsset(new THREE.Group().add(new THREE.Mesh(pulseGeo, matGlowGreen)), pulseMats, { castShadow: false, name: 'arena_nest_pulses' })
    pulses.traverse(n => {
      if (n.isMesh) n.userData.shadowOptOut = true
    })
    scene.add(pulses)
  }

  if (loaded.vent) {
    const vents = layout?.spawn_points?.vent_spawns || []
    const mats = vents.map(p => {
      const deg = Math.atan2(p[2], p[0]) / DEG
      const [x, z] = polar(18.55, deg)
      return place(x, 1.3, z, ringRot(deg))
    })
    const grp = instanceAsset(loaded.vent.scene, mats, { name: 'arena_vent_ducts' })
    scene.add(grp)
    const baseGeo = cachedGeo('ventbase', () => bevelBox(1.5, 1.3, 1.5, bevel(0.03), 2))
    const baseMats = mats.map(m => {
      const pos = new THREE.Vector3()
      const quat = new THREE.Quaternion()
      const scl = new THREE.Vector3()
      m.decompose(pos, quat, scl)
      return place(pos.x, 0.65, pos.z, new THREE.Euler().setFromQuaternion(quat, 'YXZ').y)
    })
    scene.add(instanceAsset(new THREE.Group().add(new THREE.Mesh(baseGeo, matDarkSteel)), baseMats, { name: 'arena_vent_bases' }))
  }

  if (loaded.pod) {
    const pod = loaded.pod.scene.clone(true)
    pod.position.set(0, 0, 17.9)
    pod.traverse(n => {
      if (n.isMesh) {
        n.castShadow = true
        n.receiveShadow = true
        n.userData.beveled = true
        solidMeshes.push(n)
      }
    })
    scene.add(pod)
  }

  // ---------------------------------------------------------------- micro: floor + wall dressing
  const scatter = (key, mats, opts = {}) => {
    if (!loaded[key] || !mats.length) return null
    const grp = instanceAsset(loaded[key].scene, mats, { name: 'arena_' + key, ...opts })
    scene.add(grp)
    return grp
  }

  const grateMats = []
  for (let k = 0; k < 16; k++) {
    const deg = 11.25 + k * 22.5
    const [x, z] = polar(13.6, deg)
    grateMats.push(place(x, 0, z, ringRot(deg) + Math.PI / 2))
  }
  for (let k = 0; k < 8; k++) {
    const deg = 22.5 + k * 45
    const [x, z] = polar(7.95, deg)
    grateMats.push(place(x, 0, z, ringRot(deg) + Math.PI / 2))
  }
  scatter('grate', grateMats)

  const conduitMats = []
  for (let k = 0; k < 12; k++) {
    const deg = 10 + k * 30
    const [x, z] = polar(17.75, deg)
    conduitMats.push(place(x, 0, z, ringRot(deg)))
  }
  for (let k = 0; k < 6; k++) {
    const deg = 45 + k * 60
    const [x, z] = polar(11.2, deg)
    conduitMats.push(place(x, 0, z, ringRot(deg)))
  }
  scatter('conduit', conduitMats)

  const pipeMats = []
  const valveMats = []
  const lampMats = []
  const signMats = []
  for (let k = 0; k < 18; k++) {
    const deg = 12 + k * 20
    if (deg % 90 < 8 || deg % 90 > 82) continue
    const [x, z] = polar(19.22, deg)
    pipeMats.push(place(x, 2.35, z, ringRot(deg)))
    if (k % 2 === 0) {
      const [vx, vz] = polar(19.18, deg + 4)
      valveMats.push(place(vx, 1.15, vz, ringRot(deg + 4)))
    }
    const [lx, lz] = polar(19.16, deg + 6)
    lampMats.push(place(lx, 3.3, lz, ringRot(deg + 6)))
    if (k % 3 === 0) {
      const [sx, sz] = polar(19.2, deg - 5)
      signMats.push(place(sx, 1.6, sz, ringRot(deg - 5)))
    }
  }
  scatter('pipeRun', pipeMats)
  scatter('valve', valveMats)
  scatter('lamp', lampMats)
  scatter('sign', signMats)

  const drumMats = []
  const crateMats = []
  const lockerMats = []
  const cartMats = []
  const reelMats = []
  const tarpMats = []
  const truckMats = []
  const gasMats = []
  const medMats = []
  const extMats = []
  const beaconMats = []
  const biomassMats = []

  const vignette = (deg, r, kind, rot = 0, scale = 1) => {
    const [x, z] = polar(r, deg)
    const m = place(x, 0, z, ringRot(deg) + rot * DEG, scale, scale, scale)
    const target = { drum: drumMats, crate: crateMats, locker: lockerMats, cart: cartMats, reel: reelMats, tarp: tarpMats, truck: truckMats, gas: gasMats, med: medMats, ext: extMats, beacon: beaconMats, biomass: biomassMats }[kind]
    target.push(m)
  }

  // outer corridor service vignettes (under the catwalk edge)
  for (const deg of [30, 60, 120, 150, 210, 240, 300, 330]) {
    vignette(deg, 18.2, 'locker', 0)
    vignette(deg + 3.2, 18.35, 'gas', 8)
    vignette(deg - 3.4, 18.4, 'drum', 0)
    vignette(deg + 6.5, 18.1, 'crate', 20)
    vignette(deg - 6.2, 17.9, 'ext', 0)
  }
  // mid ring cargo vignettes (between inner covers and catwalk)
  for (const deg of [7, 37, 83, 127, 173, 217, 263, 307]) {
    vignette(deg, 12.2, 'crate', 12)
    vignette(deg + 2.6, 12.9, 'drum', 0)
    vignette(deg - 2.4, 13.2, 'tarp', -18)
    vignette(deg + 4.6, 11.6, 'cart', 30)
    vignette(deg - 4.8, 11.4, 'reel', 0)
  }
  // inner ring field gear
  for (const deg of [15, 105, 195, 285]) {
    vignette(deg, 9.6, 'med', 15)
    vignette(deg + 2.2, 9.2, 'truck', -20)
    vignette(deg - 2.4, 8.9, 'crate', 40)
  }
  // beacons at airlocks / plinth corners
  for (const deg of [8, 172, 262, 98]) vignette(deg, 18.2, 'beacon', 0)
  for (const deg of [45, 135, 225, 315]) vignette(deg, 5.0, 'beacon', 0)
  // biomass creeping out of the spire base, airlocks and hull breaches
  for (const deg of [20, 68, 112, 158, 202, 248, 292, 338]) vignette(deg, 5.9, 'biomass', 0, 1.15)
  for (const deg of [0, 180, 270]) {
    vignette(deg - 5, 18.4, 'biomass', 0, 1.2)
    vignette(deg + 5, 18.4, 'biomass', 180, 1.2)
    vignette(deg, 17.6, 'biomass', 90, 1.35)
  }
  for (const breach of layout?.spawn_points?.hull_breaches || []) {
    const deg = Math.atan2(breach[2], breach[0]) / DEG
    vignette(deg, 18.1, 'biomass', 30, 1.3)
  }

  scatter('drum', drumMats)
  scatter('crate', crateMats)
  scatter('locker', lockerMats)
  scatter('cart', cartMats)
  scatter('reel', reelMats)
  scatter('tarp', tarpMats)
  scatter('handTruck', truckMats)
  scatter('gasRack', gasMats)
  scatter('medCase', medMats)
  scatter('extinguisher', extMats)
  scatter('beacon', beaconMats)
  scatter('biomass', biomassMats)

  // ---------------------------------------------------------------- deck dressing pass (OBB / SAT obstacle-aware)
  // Concept-faithful ground dressing (drain channels, cable trays, biomass creep, under-catwalk cargo)
  // so the deck reads as dressed floor from the spawn / weapon-inspect / closeup / live-fire cameras.
  const FOOT = {
    grate: [1.2, 0.4],
    conduit: [2.0, 0.3],
    cryo: [1.2, 0.565],
    tank: [1.2, 0.55],
    crate: [0.685, 0.485],
    drum: [0.31, 0.31],
    locker: [0.46, 0.3],
    cart: [0.55, 0.325],
    reel: [0.5, 0.35],
    tarp: [0.8, 0.6],
    handTruck: [0.31, 0.26],
    gasRack: [0.43, 0.335],
    medCase: [0.3, 0.065],
    extinguisher: [0.125, 0.09],
    beacon: [0.21, 0.21],
    biomass: [1.93, 1.455],
    pillar: [0.5, 0.5]
  }
  const makeRect = (x, z, hx, hz, yaw) => ({ x, z, hx, hz, ax: [Math.cos(yaw), -Math.sin(yaw)], az: [Math.sin(yaw), Math.cos(yaw)] })
  const deckRects = []
  const addRect = (x, z, hx, hz, yaw) => deckRects.push(makeRect(x, z, hx, hz, yaw))
  const rectProj = (r, nx, nz) => r.hx * Math.abs(r.ax[0] * nx + r.ax[1] * nz) + r.hz * Math.abs(r.az[0] * nx + r.az[1] * nz)
  const rectsOverlap = (a, b, margin) => {
    const dx = b.x - a.x
    const dz = b.z - a.z
    for (const [nx, nz] of [a.ax, a.az, b.ax, b.az]) {
      if (Math.abs(dx * nx + dz * nz) > rectProj(a, nx, nz) + rectProj(b, nx, nz) + margin) return false
    }
    return true
  }
  const addPlaced = (kind, matrices) => {
    const foot = FOOT[kind]
    if (!foot || !matrices) return
    const p = new THREE.Vector3()
    const q = new THREE.Quaternion()
    const s = new THREE.Vector3()
    for (const m of matrices) {
      m.decompose(p, q, s)
      const e = new THREE.Euler().setFromQuaternion(q, 'YXZ')
      if (Math.abs(e.x) > 0.1 || Math.abs(e.z) > 0.1) addRect(p.x, p.z, 0.45, 0.45, e.y)
      else {
        const k = Math.abs(s.x)
        addRect(p.x, p.z, foot[0] * k, foot[1] * k, e.y)
      }
    }
  }
  addPlaced('cryo', coverMats.cryo)
  addPlaced('tank', coverMats.tank)
  addPlaced('crate', coverMats.crate)
  addPlaced('grate', grateMats)
  addPlaced('conduit', conduitMats)
  addPlaced('drum', drumMats)
  addPlaced('crate', crateMats)
  addPlaced('locker', lockerMats)
  addPlaced('cart', cartMats)
  addPlaced('reel', reelMats)
  addPlaced('tarp', tarpMats)
  addPlaced('handTruck', truckMats)
  addPlaced('gasRack', gasMats)
  addPlaced('medCase', medMats)
  addPlaced('extinguisher', extMats)
  addPlaced('beacon', beaconMats)
  addPlaced('biomass', biomassMats)
  addPlaced('pillar', ribPositions.map(r => place(r.pos[0], 0, r.pos[2], r.rot * DEG)))
  addRect(0, 0, 5.25, 5.25, 0)
  addRect(0, 17.9, 2.2, 1.33, 0)
  for (const deg of [0, 180, 270]) {
    const [x, z] = polar(16.6, deg)
    addRect(x, z, 0.975, 0.735, ringRot(deg))
  }
  for (const p of layout?.spawn_points?.vent_spawns || []) {
    const deg = Math.atan2(p[2], p[0]) / DEG
    const [x, z] = polar(18.55, deg)
    addRect(x, z, 0.815, 0.825, ringRot(deg))
  }
  for (const [x, z] of [[-1.9, 11.6], [0, 9.3], [1.9, 11.6], [0, 13.4]]) addRect(x, z, 0.75, 1.5, 0)
  for (const ramp of layout?.ramps || []) {
    const dx = ramp.end[0] - ramp.start[0]
    const dz = ramp.end[2] - ramp.start[2]
    const len = Math.hypot(dx, dz)
    addRect((ramp.start[0] + ramp.end[0]) / 2, (ramp.start[2] + ramp.end[2]) / 2, len / 2 + 0.2, ramp.width_m / 2 + 0.1, Math.atan2(-dz, dx))
  }
  for (const [x, z] of [[2.4, 11.6], [1.9, 11.4], [2.2, 11.4], [-1.9, 14]]) addRect(x, z, 1.1, 1.1, 0)

  const dress = { grate: [], conduit: [], biomass: [], crate: [], tarp: [], drum: [], cart: [] }
  const DRESS_CAP = { grate: 36, conduit: 6, biomass: 4, crate: 14, tarp: 5, drum: 10, cart: 4 }
  const tryDress = (kind, x, z, yaw) => {
    if (dress[kind].length >= DRESS_CAP[kind]) return false
    const foot = FOOT[kind]
    const cand = makeRect(x, z, foot[0], foot[1], yaw)
    for (const o of deckRects) {
      if (rectsOverlap(cand, o, 0.12)) return false
    }
    dress[kind].push(place(x, 0, z, yaw))
    deckRects.push(cand)
    return true
  }
  for (let k = 0; k < 48; k++) {
    const deg = 3.75 + k * 7.5
    for (const r of [10.2, 9.5, 11.0, 12.0]) {
      const [x, z] = polar(r, deg)
      if (tryDress('grate', x, z, ringRot(deg) + Math.PI / 2)) break
    }
  }
  for (let k = 0; k < 24; k++) {
    const deg = 7.5 + k * 15
    for (const r of [9.2, 14.4, 8.6]) {
      const [x, z] = polar(r, deg)
      if (tryDress('conduit', x, z, ringRot(deg))) break
    }
  }
  for (let k = 0; k < 16; k++) {
    const deg = 11.25 + k * 22.5
    for (const r of [11.9, 13.0, 10.8]) {
      const [x, z] = polar(r, deg)
      if (tryDress('biomass', x, z, ringRot(deg) + (k % 2 ? 0.5 : -0.4))) break
    }
  }
  for (let k = 0; k < 24; k++) {
    const deg = 15 + k * 15
    for (const r of [15.0, 16.4, 14.2]) {
      const [x, z] = polar(r, deg)
      if (tryDress('crate', x, z, ringRot(deg) + (k % 2 ? 0.3 : -0.25))) break
    }
  }
  // near-field drain channels + service props for the south spawn-apron cameras (shots 2 / 7 / 8)
  const fanDress = (cx, cz, from, to, dists, cap, kinds) => {
    let n = 0
    let i = 0
    for (const d of dists) {
      for (let deg = from; deg <= to; deg += 4) {
        if (n >= cap) return n
        const a = deg * DEG
        const x = cx + Math.cos(a) * d
        const z = cz + Math.sin(a) * d
        const r = Math.hypot(x, z)
        if (r < 6.2 || r > 18.6) continue
        const kind = kinds[i % kinds.length]
        const yaw = kind === 'grate'
          ? ringRot(Math.atan2(z, x) / DEG) + Math.PI / 2
          : ringRot(Math.atan2(z, x) / DEG) + ((i % 3) - 1) * 0.35
        if (tryDress(kind, x, z, yaw)) n++
        i++
      }
    }
    return n
  }
  fanDress(2.3, 11.5, 172, 268, [3.0, 3.8, 4.6, 5.4, 6.2, 7.0, 7.8, 8.6], 18, ['grate'])
  fanDress(1.9, 11.4, 288, 300, [3.2, 4.0, 4.8, 5.6], 4, ['grate'])
  fanDress(1.9, 11.4, 346, 358, [3.2, 4.0, 4.8, 5.6, 6.4], 6, ['grate'])
  fanDress(1.9, 11.4, 346, 358, [3.6, 4.6, 5.6], 4, ['tarp', 'drum', 'crate'])
  fanDress(1.9, 11.4, 288, 300, [3.6, 4.6], 2, ['drum', 'crate'])
  fanDress(2.3, 11.5, 172, 200, [4.2, 5.2, 6.2], 4, ['drum', 'crate', 'cart'])
  fanDress(2.3, 11.5, 240, 268, [4.2, 5.2, 6.2], 3, ['drum', 'crate'])
  scatter('grate', dress.grate)
  scatter('conduit', dress.conduit)
  scatter('biomass', dress.biomass)
  scatter('crate', dress.crate)
  scatter('tarp', dress.tarp)
  scatter('drum', dress.drum)
  scatter('cart', dress.cart)
  staging.dressing = Object.fromEntries(Object.entries(dress).map(([k, v]) => [k, v.length]))

  // vertical biomass curtains sealing the three airlocks
  if (loaded.biomass) {
    const mats = []
    for (const deg of airlockAngles) {
      const [x, z] = polar(19.05, deg)
      mats.push(place(x, 1.24, z, ringRot(deg), 0.85, 0.85, 0.85, -Math.PI / 2))
      mats.push(place(x, 3.64, z, ringRot(deg) + Math.PI, 0.85, 0.85, 0.85, -Math.PI / 2))
    }
    scatter('biomass', mats)
  }

  // deck stencils: evacuation arrows towards the south escape pod + hazard thresholds
  const arrowTex = createArrowTexture()
  const hazardTex = createHazardTexture()
  disposables.push(arrowTex, hazardTex)
  const matArrow = new THREE.MeshStandardMaterial({ name: 'arena::evac_arrow', color: 0xffb23a, alphaMap: arrowTex, map: arrowTex, transparent: true, metalness: 0.6, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false })
  const matHazard = new THREE.MeshStandardMaterial({ name: 'arena::hazard_band', color: 0xffffff, map: hazardTex, metalness: 0.6, roughness: 0.48, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
  disposables.push(matArrow, matHazard)
  const arrowGeo = cachedGeo('arrow', () => {
    const g = new THREE.PlaneGeometry(1.5, 3.0)
    g.rotateX(-Math.PI / 2)
    return g
  })
  for (const [x, z, rot] of [[-1.9, 11.6, Math.PI], [0, 9.3, Math.PI], [1.9, 11.6, Math.PI], [0, 13.4, Math.PI]]) {
    addMesh(scene, arrowGeo, matArrow, { position: [x, 0.008, z], rotation: [0, rot, 0], castShadow: false, receiveShadow: true, name: 'arena_evac_arrow', userData: { bareFloor: true, surface: 'metal' } })
  }
  const hazardGeo = cachedGeo('hazard', () => {
    const g = new THREE.PlaneGeometry(5.6, 0.6)
    g.rotateX(-Math.PI / 2)
    return g
  })
  for (const deg of airlockAngles) {
    const [x, z] = polar(18.6, deg)
    addMesh(scene, hazardGeo, matHazard, { position: [x, 0.008, z], rotation: [0, ringRot(deg), 0], castShadow: false, name: 'arena_hazard_band', userData: { bareFloor: true, surface: 'metal' } })
  }

  // stencilled bulkhead signage
  const signTexA = createSignTexture('ISO-RING 07', 'BIO-CONTAINMENT // LEVEL 4')
  const signTexB = createSignTexture('NO ENTRY', 'SAMPLE BREACH = SEAL', '#ffb23a')
  disposables.push(signTexA, signTexB)
  const signGeo2 = cachedGeo('signplane', () => new THREE.PlaneGeometry(2.6, 1.3))
  const matSignA = new THREE.MeshStandardMaterial({ name: 'arena::sign_ring', map: signTexA, transparent: true, metalness: 0.6, roughness: 0.45 })
  const matSignB = new THREE.MeshStandardMaterial({ name: 'arena::sign_warn', map: signTexB, transparent: true, metalness: 0.6, roughness: 0.45 })
  disposables.push(matSignA, matSignB)
  for (const [deg, tex] of [[45, matSignA], [135, matSignB], [225, matSignA], [315, matSignB], [90, matSignA]]) {
    const [x, z] = polar(19.28, deg)
    addMesh(scene, signGeo2, tex, { position: [x, 8.9, z], rotation: [0, ringRot(deg) + Math.PI, 0], castShadow: false, name: 'arena_bulkhead_sign', userData: { surface: 'metal' } })
  }

  // ---------------------------------------------------------------- lighting
  const hemi = new THREE.HemisphereLight('#9fc4e8', '#191512', 0.3)
  scene.add(hemi)

  const keyCold = new THREE.SpotLight('#cfe8ff', 520, 42, 0.98, 0.72, 2)
  keyCold.position.set(11.5, 11.8, 7.5)
  keyCold.target.position.set(0, 1.5, 0)
  keyCold.castShadow = true
  keyCold.shadow.mapSize.set(2048, 2048)
  keyCold.shadow.camera.near = 2
  keyCold.shadow.camera.far = 40
  keyCold.shadow.bias = -0.0006
  scene.add(keyCold, keyCold.target)

  const keyWarm = new THREE.SpotLight('#ffd3a0', 360, 40, 0.98, 0.75, 2)
  keyWarm.position.set(-10.5, 11.8, -8.5)
  keyWarm.target.position.set(0, 1.5, 0)
  keyWarm.castShadow = true
  keyWarm.shadow.mapSize.set(2048, 2048)
  keyWarm.shadow.camera.near = 2
  keyWarm.shadow.camera.far = 40
  keyWarm.shadow.bias = -0.0006
  scene.add(keyWarm, keyWarm.target)

  const localLights = []
  const addPoint = (color, intensity, distance, x, y, z) => {
    const light = new THREE.PointLight(color, intensity, distance, 2)
    light.position.set(x, y, z)
    scene.add(light)
    localLights.push(light)
    return light
  }
  for (const deg of [60, 240]) {
    const [x, z] = polar(5.2, deg)
    addPoint('#39e6d8', 100, 15, x, 9.2, z)
  }
  for (const deg of [0, 180, 270]) {
    const [x, z] = polar(17.4, deg)
    addPoint('#ffb23a', 90, 16, x, 4.2, z)
  }
  addPoint('#ffb23a', 66, 14, 0, 3.6, 16.2)

  // ---------------------------------------------------------------- atmosphere
  const puffTex = createSoftPuffTexture()
  const shaftTex = createShaftTexture()
  disposables.push(puffTex, shaftTex)

  const miasmaGeo = new THREE.BufferGeometry()
  {
    const count = 420
    const pos = new Float32Array(count * 3)
    const size = new Float32Array(count)
    const alpha = new Float32Array(count)
    let s = 1234567
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0
      return s / 4294967296
    }
    for (let i = 0; i < count; i++) {
      const inColumn = i < 120
      const r = inColumn ? rnd() * 4.2 : 3.4 + Math.pow(rnd(), 0.8) * 15.2
      const a = rnd() * Math.PI * 2
      const y = inColumn ? 3.6 + rnd() * 9.4 : 0.25 + Math.pow(rnd(), 1.5) * 2.3
      pos[i * 3] = Math.cos(a) * r
      pos[i * 3 + 1] = y
      pos[i * 3 + 2] = Math.sin(a) * r
      size[i] = inColumn ? 2.2 + rnd() * 1.4 : 1.9 + rnd() * 1.5
      alpha[i] = inColumn ? 0.1 + rnd() * 0.12 : 0.07 + rnd() * 0.08
    }
    miasmaGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    miasmaGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
    miasmaGeo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1))
  }
  disposables.push(miasmaGeo)
  // Bespoke GLSL miasma: per-puff size/alpha + near-camera fade so puffs never white-out a shot.
  const miasmaMat = new THREE.ShaderMaterial({
    name: 'arena::miasma',
    uniforms: {
      uMap: { value: puffTex },
      uColor: { value: new THREE.Color(nativePreset.atmosphere?.miasmaColor || '#2fd9cc') },
      uHeight: { value: 720 },
      uOpacity: { value: 0.55 * Number(nativePreset.atmosphere?.miasmaDensity ?? 1) }
    },
    vertexShader: `
      attribute float aSize;
      attribute float aAlpha;
      uniform float uHeight;
      varying float vAlpha;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(0.001, -mv.z);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uHeight * 0.5 * projectionMatrix[1][1] / dist;
        vAlpha = aAlpha * smoothstep(2.5, 7.5, dist) * (1.0 - smoothstep(30.0, 44.0, dist));
      }`,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vAlpha;
      void main() {
        float a = texture2D(uMap, gl_PointCoord).a * vAlpha * uOpacity;
        if (a < 0.002) discard;
        gl_FragColor = vec4(uColor, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false
  })
  disposables.push(miasmaMat)
  const miasma = new THREE.Points(miasmaGeo, miasmaMat)
  miasma.name = 'arena_miasma'
  miasma.frustumCulled = false
  const miasmaSize = new THREE.Vector2()
  miasma.onBeforeRender = renderer => {
    renderer.getDrawingBufferSize(miasmaSize)
    miasmaMat.uniforms.uHeight.value = miasmaSize.y
  }
  scene.add(miasma)
  staging.atmosphere.push(miasma)

  const dustGeo = new THREE.BufferGeometry()
  {
    const count = 700
    const pos = new Float32Array(count * 3)
    let s = 987654
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0
      return s / 4294967296
    }
    for (let i = 0; i < count; i++) {
      const r = Math.sqrt(rnd()) * 18.5
      const a = rnd() * Math.PI * 2
      pos[i * 3] = Math.cos(a) * r
      pos[i * 3 + 1] = 0.3 + rnd() * 9.5
      pos[i * 3 + 2] = Math.sin(a) * r
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  }
  disposables.push(dustGeo)
  const dustMat = new THREE.PointsMaterial({ name: 'arena::dust_motes', color: 0xbfe9ff, map: puffTex, size: 0.07, sizeAttenuation: true, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })
  disposables.push(dustMat)
  const dust = new THREE.Points(dustGeo, dustMat)
  dust.name = 'arena_dust'
  dust.frustumCulled = false
  scene.add(dust)
  staging.atmosphere.push(dust)

  const lightShaftGeo = new THREE.CylinderGeometry(1.1, 4.4, 11.5, 32, 1, true)
  disposables.push(lightShaftGeo)
  const shaftMat = new THREE.MeshBasicMaterial({ name: 'arena::light_shaft', color: 0x3fd9cc, map: shaftTex, transparent: true, opacity: 0.032, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false })
  disposables.push(shaftMat)
  const shaft = addMesh(scene, lightShaftGeo, shaftMat, { position: [0, 6.4, 0], castShadow: false, receiveShadow: false, name: 'arena_oculus_shaft_light', userData: { shadowOptOut: true } })
  staging.atmosphere.push(shaft)

  // ---------------------------------------------------------------- staged subjects (golden-shot subjects)
  const stageGroup = new THREE.Group()
  stageGroup.name = 'arena_stage_subjects'
  scene.add(stageGroup)

  if (loaded.boss) {
    const inst = await loader.instantiateGlb(assetPaths.boss)
    const boss = inst.root
    boss.position.set(2.62, 2.2, -1.83)
    boss.rotation.y = Math.atan2(-0.82, 0.57)
    boss.scale.setScalar(1.12)
    boss.traverse(n => {
      if (n.isMesh) {
        n.castShadow = true
        n.receiveShadow = false
        n.frustumCulled = false
        n.userData.beveled = true
      }
    })
    if (inst.animations?.length) {
      const mixer = new THREE.AnimationMixer(boss)
      const clip = inst.animations[0]
      mixer.clipAction(clip).play()
      mixer.setTime(Math.min(clip.duration * 0.45, 1.6))
    }
    const glowGroup = new THREE.Group()
    const coreSock = inst.sockets?.socket_weakpoint_core
    const lSock = inst.sockets?.socket_weakpoint_l
    const rSock = inst.sockets?.socket_weakpoint_r
    const sacGeo = new THREE.SphereGeometry(0.27, 20, 14)
    const coreGeo = new THREE.SphereGeometry(0.25, 20, 14)
    disposables.push(sacGeo, coreGeo)
    if (lSock) addMesh(glowGroup, sacGeo, matGlowGreen, { position: lSock.position.toArray(), castShadow: false, name: 'stage_acid_sac_l', userData: { shadowOptOut: true } })
    if (rSock) addMesh(glowGroup, sacGeo, matGlowGreen, { position: rSock.position.toArray(), castShadow: false, name: 'stage_acid_sac_r', userData: { shadowOptOut: true } })
    if (coreSock) addMesh(glowGroup, coreGeo, matGlowRed, { position: coreSock.position.toArray(), castShadow: false, name: 'stage_chest_core', userData: { shadowOptOut: true } })
    boss.add(glowGroup)
    boss.visible = false
    stageGroup.add(boss)
    staging.boss = boss
    staging.bossGlow = glowGroup
  }

  if (loaded.larva) {
    const spots = [[-2.4, 7.6, 0.5], [-1.5, 6.6, -0.35], [-3.5, 8.3, 1.1]]
    for (const [x, z, yaw] of spots) {
      const inst = await loader.instantiateGlb(assetPaths.larva)
      const larva = inst.root
      larva.position.set(x, 0, z)
      larva.rotation.y = yaw
      larva.scale.setScalar(1.25)
      larva.traverse(n => {
        if (n.isMesh) {
          n.castShadow = true
          n.receiveShadow = false
          n.frustumCulled = false
          n.userData.beveled = true
        }
      })
      if (inst.animations?.length) {
        const mixer = new THREE.AnimationMixer(larva)
        const clip = inst.animations[0]
        mixer.clipAction(clip).play()
        mixer.setTime(Math.min(clip.duration * 0.4, 0.8))
      }
      larva.visible = false
      stageGroup.add(larva)
      staging.larvae.push(larva)
    }
  }

  // first-person viewmodel (arms + pulse rifle) parented to the camera
  if (camera && loaded.arms && loaded.rifle) {
    const vm = new THREE.Group()
    vm.name = 'fp_viewmodel'
    vm.position.set(0.26, -0.33, -0.3)
    vm.rotation.set(0.02, 0.045, -0.02)
    const arms = loaded.arms.scene.clone(true)
    const rifle = loaded.rifle.scene.clone(true)
    vm.add(arms, rifle)
    vm.traverse(n => {
      if (n.isMesh) {
        n.castShadow = false
        n.receiveShadow = false
        n.frustumCulled = false
        n.userData = { ...n.userData, beveled: true, prismShadow: false, prismContact: false, shadowOptOut: true }
      }
    })
    camera.add(vm)
    vm.visible = false
    staging.viewmodel = vm
    staging.muzzleSocket = rifle.getObjectByName('socket_muzzle') || null
    staging.ejectSocket = rifle.getObjectByName('socket_eject') || null

    const flashTex = makeCanvasTexture(128, 128, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h)
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2)
      g.addColorStop(0, 'rgba(255,255,255,1)')
      g.addColorStop(0.25, 'rgba(160,250,255,0.85)')
      g.addColorStop(1, 'rgba(57,230,216,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    })
    disposables.push(flashTex)
    const flashMat = new THREE.MeshBasicMaterial({ name: 'stage::muzzle_flash', map: flashTex, color: 0xd8ffff, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false })
    disposables.push(flashMat)
    const flashGeo = new THREE.PlaneGeometry(0.34, 0.34)
    disposables.push(flashGeo)
    const muzzle = new THREE.Group()
    muzzle.name = 'stage_muzzle_fx'
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(flashGeo, flashMat)
      p.rotation.set(i === 0 ? 0 : Math.PI / 2, i === 2 ? Math.PI / 2 : 0, 0)
      p.userData.shadowOptOut = true
      muzzle.add(p)
    }
    const muzzleLight = new THREE.PointLight('#7ff6ff', 0, 7, 2)
    muzzle.add(muzzleLight)
    muzzle.visible = false
    staging.muzzleLight = muzzleLight
    if (staging.muzzleSocket) {
      muzzle.position.copy(staging.muzzleSocket.position)
      muzzle.position.z -= 0.06
      rifle.add(muzzle)
    } else {
      vm.add(muzzle)
    }
    staging.muzzle = muzzle
    staging.flashMat = flashMat

    const brassGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.026, 10)
    disposables.push(brassGeo)
    const brassMat = new THREE.MeshStandardMaterial({ name: 'stage::brass', color: 0xc9973f, metalness: 0.95, roughness: 0.25 })
    disposables.push(brassMat)
    const brass = new THREE.Group()
    brass.name = 'stage_ejected_brass'
    const eject = staging.ejectSocket ? staging.ejectSocket.position : new THREE.Vector3(0.04, 0.17, -0.07)
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(brassGeo, brassMat)
      b.position.set(eject.x + 0.05 + i * 0.05, eject.y + 0.03 + i * 0.035, eject.z + 0.02 + i * 0.03)
      b.rotation.set(0.7 + i, 0.4 * i, 1.1)
      b.userData.shadowOptOut = true
      brass.add(b)
    }
    brass.visible = false
    rifle.add(brass)
    staging.brass = brass
  }

  // world-space tracer + impact burst (staged for the live-fire golden shot)
  const tracerMat = new THREE.MeshBasicMaterial({ name: 'stage::pulse_tracer', color: 0x9ff8ff, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })
  const burstMat = new THREE.MeshBasicMaterial({ name: 'stage::acid_burst', color: 0x9dff7a, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false })
  disposables.push(tracerMat, burstMat)
  const tracerGeo = new THREE.CylinderGeometry(0.014, 0.014, 1, 8, 1, true)
  tracerGeo.rotateX(Math.PI / 2)
  disposables.push(tracerGeo)
  const tracer = new THREE.Mesh(tracerGeo, tracerMat)
  tracer.name = 'stage_pulse_tracer'
  tracer.visible = false
  tracer.userData.shadowOptOut = true
  scene.add(tracer)
  staging.tracer = tracer

  const burstGroup = new THREE.Group()
  burstGroup.name = 'stage_impact_burst'
  const sparkGeo = new THREE.PlaneGeometry(0.5, 0.5)
  disposables.push(sparkGeo)
  for (let i = 0; i < 7; i++) {
    const s = new THREE.Mesh(sparkGeo, burstMat)
    const a = (i / 7) * Math.PI * 2
    s.position.set(Math.cos(a) * 0.28, 0.2 + Math.sin(a) * 0.24, Math.sin(a * 1.7) * 0.2)
    s.rotation.set(a, a * 1.3, 0)
    s.userData.shadowOptOut = true
    burstGroup.add(s)
  }
  burstGroup.visible = false
  scene.add(burstGroup)
  staging.burst = burstGroup

  // ---------------------------------------------------------------- collision world
  let collision = { walkMeshes: [], wallBoxes: [] }
  try {
    collision = await loader.loadCollisionWorld('assets/models/collision.glb')
  } catch (err) {
    console.warn('[arena] collision world unavailable', err?.message || err)
  }

  const groundHeight = (x, z) => {
    if (Math.abs(x) < 5.2 && Math.abs(z) < 5.2) return 1.0
    return 0
  }

  // ---------------------------------------------------------------- staging API
  const stageShot = shot => {
    const id = String(shot?.id || '')
    const wantViewmodel = id.includes('shot_02') || id.includes('shot_08') || id.includes('fp_weapon') || id.includes('combat_fire')
    const wantBoss = id.includes('shot_06') || id.includes('boss')
    const wantFire = id.includes('shot_08') || id.includes('combat_fire')
    if (staging.viewmodel) staging.viewmodel.visible = wantViewmodel
    if (staging.muzzle) staging.muzzle.visible = wantFire
    if (staging.brass) staging.brass.visible = wantFire
    if (staging.muzzleLight) staging.muzzleLight.intensity = wantFire ? 24 : 0
    if (staging.boss) staging.boss.visible = wantBoss
    for (const larva of staging.larvae) larva.visible = wantFire
    if (staging.tracer) staging.tracer.visible = false
    if (staging.burst) staging.burst.visible = false
    if (!wantFire || !camera) return true

    camera.updateMatrixWorld(true)
    const muzzleWorld = new THREE.Vector3()
    if (staging.muzzle) staging.muzzle.getWorldPosition(muzzleWorld)
    else muzzleWorld.copy(camera.position)
    const target = new THREE.Vector3(-2.4, 0.72, 7.6)
    const dir = target.clone().sub(muzzleWorld)
    const len = dir.length()
    dir.normalize()
    staging.tracer.position.copy(muzzleWorld).addScaledVector(dir, len / 2)
    staging.tracer.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir)
    staging.tracer.scale.set(1, 1, len)
    staging.tracer.visible = true
    staging.burst.position.copy(target)
    staging.burst.visible = true
    return true
  }

  const setStagingVisible = flag => {
    for (const obj of staging.atmosphere) obj.visible = flag
    stageGroup.visible = flag
    if (staging.viewmodel) staging.viewmodel.visible = flag && staging.viewmodel.visible
    if (staging.tracer) staging.tracer.visible = flag && staging.tracer.visible
    if (staging.burst) staging.burst.visible = flag && staging.burst.visible
    if (staging.muzzle) staging.muzzle.visible = flag && staging.muzzle.visible
    if (staging.brass) staging.brass.visible = flag && staging.brass.visible
  }

  const bindings = {
    bounds: layout?.bounds || [-20, -20, 20, 20],
    floor: Number.isFinite(layout?.floor) ? layout.floor : 0,
    ground: [deck]
  }

  function dispose() {
    for (const d of disposables) d.dispose?.()
    scene.traverse(node => {
      if (node.isInstancedMesh) node.dispose?.()
    })
  }

  return {
    scene,
    bindings,
    colliders: collision.wallBoxes,
    walkMeshes: collision.walkMeshes,
    shootableMeshes: solidMeshes,
    occluders: solidMeshes,
    groundHeight,
    stageShot,
    setStagingVisible,
    localLights,
    getMaterialQuotas: () => ({ ...computeMaterialQuotas(scene), dressing: { ...(staging.dressing || {}) } }),
    dispose
  }
}
