/**
 * ISO-RING 07 · S05A Main Menu 3D Hero Stage (real S03 GLB + S04 native render pipeline)
 *
 * Composition is aligned 1:1 with concept/ui_main_menu_concept.png:
 *   - broken culture spire centered on the radial dial (screen ~0.5 / 0.47)
 *   - staged Matriarch emerging left of the spire, turned to a 3/4 hero pose
 *   - selected weapon showcased alone in the lower-right (no arms, concept-faithful)
 *   - slow parallax camera drift so the frozen menu still breathes
 *
 * The stage NEVER renders by itself: it only poses the shared S04 scene/camera and
 * registers one `view.use()` frame hook. Rendering stays owned by main.js (single
 * authoritative view.render per frame).
 */
import * as THREE from 'three'
import { createAssetLoader } from './asset_loader.js'

const WEAPON_ASSETS = [
  'assets/models/hero/wpn_pulse_rifle.glb',
  'assets/models/hero/wpn_thermal_scatter.glb',
  'assets/models/hero/gadget_sentry_turret.glb'
]

/** Tuned against concept/ui_main_menu_concept.png (1920x1080 reference). */
const STAGE_CONFIG = {
  camera: { position: [1.9, 1.7, -14], target: [0, 5.2, 0], fov: 68 },
  drift: { orbitRadius: 0.5, orbitSpeed: 0.17, bobHeight: 0.1, bobSpeed: 0.27 },
  weapon: {
    anchor: [0.38, -0.33, -0.78],
    rotation: [0.16, 0.5, -0.1],
    targetLength: 1.05,
    bob: 0.006
  },
  boss: { yawOffset: 0.34, pulseBase: 1.0 },
  mood: {
    recruit: { env: 1.12, sac: 0.85, pulse: 0.7 },
    standard: { env: 1.0, sac: 1.15, pulse: 1.0 },
    veteran: { env: 0.88, sac: 1.6, pulse: 1.9 }
  }
}

function findStageBoss(scene) {
  const group = scene.getObjectByName('arena_stage_subjects')
  if (!group) return null
  let best = null
  let bestSize = 0
  const box = new THREE.Box3()
  const size = new THREE.Vector3()
  for (const child of group.children) {
    if (!child || child.visible === undefined) continue
    box.setFromObject(child)
    box.getSize(size)
    const volume = size.x * size.y * size.z
    if (volume > bestSize) {
      bestSize = volume
      best = child
    }
  }
  return best
}

function findViewmodel(camera) {
  if (!camera) return null
  for (const child of camera.children) {
    if (child.name === 'fp_viewmodel') return child
  }
  return null
}

/**
 * S04 render-sanity guard (documented S05A workaround - S03/S04 should fix at source).
 *
 * Two upstream material defects turn the gameplay frame into large pure-black
 * axis-aligned rectangles. Both were reproduced and measured with the S05A freeze
 * harness; both live outside S05A's writable surface (level_scene.js / S03 GLBs).
 *
 * 1. arena_lamp glass lens - MeshPhysicalMaterial with transmission 1, thickness 0 and
 *    roughness 1. That degenerate volume-transmission combo makes three.js run its MSAA
 *    HalfFloat transmission pass every frame, which corrupts the main framebuffer (the
 *    lens itself only covers 12x23 px near the spire base, yet the black block spanned
 *    x 0..635 / y 130..635). Clearing transmission removes it.
 *
 * 2. arena_medCase thin plate - 64 vertices / 44 triangles whose UVs are collapsed to a
 *    single point (100% zero-area UV triangles) while still carrying a normalMap. The
 *    normal-map TBN derived from those UVs is degenerate, the fragment shader emits NaN,
 *    and the post-processing chain smears that NaN into a 693x438 px black block.
 *    Dropping the normal map removes it; the map only ever sampled one texel, so the
 *    visual loss is nil.
 *
 * Both fixes are surgical: for (2) the material is cloned first so shared materials on
 * healthy meshes keep their normal map.
 */
function hasDegenerateUvs(geometry, sampleLimit = 240) {
  const uv = geometry.attributes.uv
  if (!uv) return true
  const index = geometry.index
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(uv.count / 3)
  if (!triCount) return true
  const step = Math.max(1, Math.floor(triCount / sampleLimit))
  let tested = 0
  let degenerate = 0
  for (let f = 0; f < triCount; f += step) {
    const a = index ? index.getX(f * 3) : f * 3
    const b = index ? index.getX(f * 3 + 1) : f * 3 + 1
    const c = index ? index.getX(f * 3 + 2) : f * 3 + 2
    const area = Math.abs(
      (uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) -
      (uv.getX(c) - uv.getX(a)) * (uv.getY(b) - uv.getY(a))
    )
    tested++
    if (!(area > 1e-12)) degenerate++
  }
  return tested > 0 && degenerate / tested >= 0.9
}

function sanitizeSceneMaterials(scene) {
  if (!scene) return
  let transmission = 0
  let normalMaps = 0
  scene.traverse(node => {
    if (!node.isMesh || !node.geometry) return
    const isArray = Array.isArray(node.material)
    const mats = isArray ? node.material : [node.material]
    let degenerate = null
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i]
      if (!m) continue
      if ('transmission' in m && m.transmission > 0) {
        m.transmission = 0
        m.thickness = 0
        if (m.transparent !== true) m.transparent = true
        if (m.opacity > 0.3) m.opacity = 0.18
        if ('roughness' in m && m.roughness > 0.35) m.roughness = 0.2
        if ('metalness' in m) m.metalness = 0
        m.needsUpdate = true
        transmission++
      }
      if (m.normalMap) {
        if (degenerate === null) degenerate = hasDegenerateUvs(node.geometry)
        if (degenerate) {
          const patched = m.clone()
          patched.onBeforeCompile = m.onBeforeCompile
          patched.customProgramCacheKey = m.customProgramCacheKey
          patched.normalMap = null
          patched.needsUpdate = true
          if (isArray) node.material[i] = patched
          else node.material = patched
          normalMaps++
        }
      }
    }
  })
  if (transmission || normalMaps) {
    console.warn(
      '[menu-stage] S04 render-sanity guard: cleared transmission on ' + transmission +
      ' material(s), dropped degenerate normal maps on ' + normalMaps + ' mesh(es)'
    )
  }
}
export function createMenuStage({ view = null, scene = null, camera = null, config = STAGE_CONFIG } = {}) {
  const loader = createAssetLoader()
  const state = {
    active: false,
    weaponIndex: 0,
    difficulty: 'standard',
    ready: false,
    time: 0,
    saved: null
  }

  const holder = new THREE.Group()
  holder.name = 'menu_stage_weapon_holder'
  holder.visible = false
  const pivot = new THREE.Group()
  pivot.name = 'menu_stage_weapon_pivot'
  holder.add(pivot)
  if (camera) camera.add(holder)
  sanitizeSceneMaterials(scene)

  const weaponSlots = []
  let boss = null
  let bossGlow = null
  let viewmodel = null
  let unregisterHook = null
  let baseEnv = 1

  const baseCamera = {
    position: new THREE.Vector3().fromArray(config.camera.position),
    target: new THREE.Vector3().fromArray(config.camera.target)
  }
  const scratch = new THREE.Vector3()
  const scratchTarget = new THREE.Vector3()

  function ensureRefs() {
    if (!scene || !camera) return false
    if (!boss) {
      boss = findStageBoss(scene)
      if (boss) bossGlow = boss.getObjectByName('stage_acid_sac_l')?.parent || null
    }
    if (!viewmodel) viewmodel = findViewmodel(camera)
    return Boolean(boss || viewmodel)
  }

  async function loadWeapons() {
    if (state.ready || !camera) return
    const box = new THREE.Box3()
    const size = new THREE.Vector3()
    const center = new THREE.Vector3()
    for (let i = 0; i < WEAPON_ASSETS.length; i++) {
      try {
        const inst = await loader.instantiateGlb(WEAPON_ASSETS[i])
        const model = inst.root
        model.traverse(node => {
          if (!node.isMesh) return
          node.castShadow = false
          node.receiveShadow = false
          node.frustumCulled = false
          node.userData = { ...node.userData, shadowOptOut: true, contactShadowOptOut: true, noLOD: true }
        })
        box.setFromObject(model)
        box.getSize(size)
        box.getCenter(center)
        const longest = Math.max(size.x, size.y, size.z) || 1
        const scale = config.weapon.targetLength / longest
        const node = new THREE.Group()
        node.name = `menu_weapon_${i}`
        model.position.copy(center).multiplyScalar(-scale)
        model.scale.multiplyScalar(scale)
        node.add(model)
        node.visible = false
        pivot.add(node)
        weaponSlots[i] = node
      } catch (err) {
        console.warn('[menu-stage] weapon asset unavailable', WEAPON_ASSETS[i], err?.message || err)
      }
    }
    state.ready = true
    applyWeapon(state.weaponIndex)
  }

  function applyWeapon(index) {
    const has = Boolean(weaponSlots[index])
    for (let i = 0; i < weaponSlots.length; i++) {
      if (weaponSlots[i]) weaponSlots[i].visible = i === index
    }
    // fallback: show the level's arms+rifle viewmodel when the showcase model is missing
    if (viewmodel && state.active) viewmodel.visible = !has && index === 0
  }

  function poseBoss() {
    if (!boss) return
    const dir = scratch.copy(baseCamera.position).sub(boss.position)
    const yaw = Math.atan2(-dir.x, -dir.z) + config.boss.yawOffset
    boss.rotation.y = yaw
  }

  function applyMood() {
    const mood = config.mood[state.difficulty] || config.mood.standard
    if (scene && 'environmentIntensity' in scene) scene.environmentIntensity = baseEnv * mood.env
    return mood
  }

  function enter() {
    if (state.active || !ensureRefs()) return
    state.active = true
    sanitizeSceneMaterials(scene)
    state.saved = {
      fov: camera.fov,
      bossVisible: boss ? boss.visible : false,
      bossYaw: boss ? boss.rotation.y : 0,
      viewmodelVisible: viewmodel ? viewmodel.visible : false,
      env: scene && 'environmentIntensity' in scene ? scene.environmentIntensity : 1,
      stageChildren: []
    }
    baseEnv = state.saved.env
    const group = scene.getObjectByName('arena_stage_subjects')
    if (group) {
      for (const child of group.children) {
        state.saved.stageChildren.push([child, child.visible])
        child.visible = child === boss
      }
    }
    if (boss) {
      boss.visible = true
      poseBoss()
    }
    if (viewmodel) viewmodel.visible = false
    holder.visible = true
    applyWeapon(state.weaponIndex)
    applyMood()
    camera.fov = config.camera.fov
    camera.updateProjectionMatrix()
    camera.position.copy(baseCamera.position)
    camera.lookAt(baseCamera.target)
    loadWeapons()
    if (view && typeof view.use === 'function' && !unregisterHook) {
      unregisterHook = view.use({
        render(frame) {
          if (!state.active) return
          state.time = frame?.time || 0
          const t = state.time
          const d = config.drift
          scratch.copy(baseCamera.position)
          scratch.x += Math.sin(t * d.orbitSpeed * Math.PI) * d.orbitRadius
          scratch.z += Math.cos(t * d.orbitSpeed * Math.PI) * d.orbitRadius
          scratch.y += Math.sin(t * d.bobSpeed * Math.PI) * d.bobHeight
          camera.position.copy(scratch)
          scratchTarget.copy(baseCamera.target)
          scratchTarget.y += Math.sin(t * 0.21) * 0.12
          camera.lookAt(scratchTarget)
          const mood = config.mood[state.difficulty] || config.mood.standard
          pivot.position.set(
            config.weapon.anchor[0],
            config.weapon.anchor[1] + Math.sin(t * 0.9) * config.weapon.bob,
            config.weapon.anchor[2]
          )
          pivot.rotation.set(
            config.weapon.rotation[0],
            config.weapon.rotation[1] + Math.sin(t * 0.45) * 0.03,
            config.weapon.rotation[2]
          )
          if (bossGlow) {
            const pulse = 0.75 + 0.25 * Math.sin(t * 2.2 * mood.pulse)
            bossGlow.traverse(node => {
              if (node.isMesh && node.material && 'emissiveIntensity' in node.material) {
                node.material.emissiveIntensity = mood.sac * pulse
              }
            })
          }
        }
      })
    }
  }

  function exit() {
    if (!state.active) return
    state.active = false
    holder.visible = false
    for (let i = 0; i < weaponSlots.length; i++) {
      if (weaponSlots[i]) weaponSlots[i].visible = false
    }
    if (state.saved) {
      if (boss) {
        boss.visible = state.saved.bossVisible
        boss.rotation.y = state.saved.bossYaw
      }
      if (viewmodel) viewmodel.visible = state.saved.viewmodelVisible
      if (scene && 'environmentIntensity' in scene) scene.environmentIntensity = state.saved.env
      for (const [child, visible] of state.saved.stageChildren) child.visible = visible
      camera.fov = state.saved.fov
      camera.updateProjectionMatrix()
    }
    if (unregisterHook) {
      unregisterHook()
      unregisterHook = null
    }
  }

  return {
    enter,
    exit,
    setWeapon(index) {
      const next = Number.isInteger(index) ? index : 0
      state.weaponIndex = next
      if (state.active) applyWeapon(next)
    },
    setDifficulty(tier) {
      if (!tier) return
      state.difficulty = String(tier).toLowerCase()
      if (state.active) applyMood()
    },
    get isActive() {
      return state.active
    },
    get ready() {
      return state.ready
    },
    dispose() {
      exit()
      if (camera) camera.remove(holder)
      weaponSlots.length = 0
    }
  }
}
