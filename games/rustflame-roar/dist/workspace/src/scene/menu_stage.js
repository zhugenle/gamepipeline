/**
 * RUSTFLAME ROAR · S05A 主菜单真 3D 首页舞台（MM02 实体维修台 / 武器架检视式）
 *
 * 构图 1:1 对齐 concept/ui_main_menu_concept.png：
 *   - 前景：落地维修台（prop_menu_workbench，台面贴地零悬空）+ 三件装备平放检视
 *   - 中景：铬牙炼油堡环形车道与掩体簇
 *   - 远景：中央钻塔地标 + 环形车道上的轰鸣改造战车巨械
 *
 * 铁律：
 *   - 舞台绝不自行渲染：只摆姿态 + 注册一个 view.use() 帧钩子；唯一渲染权仍归 main.js 的 view.render
 *   - 所有舞台物体仅在 menu 状态可见；exit() 时完整还原相机 / Boss / 灯光
 *   - 菜单专用补光常驻场景、非激活时 intensity = 0（避免 NUM_POINT_LIGHTS 中途重编译）
 */

import * as THREE from 'three'
import { createAssetLoader } from './asset_loader.js'

const STAGE_CONFIG = {
  camera: {
    position: [-25, 1.3, 29],
    target: [-3, 8.6, 0],
    fov: 72
  },
  drift: { orbitRadius: 0.26, orbitSpeed: 0.085, bobHeight: 0.035, bobSpeed: 0.16, targetSway: 0.1 },
  workbench: {
    asset: 'assets/models/props/prop_menu_workbench.glb',
    forward: 1.95,
    right: -1.32,
    yawDeg: 6,
    scale: [1.15, 0.675, 1.2],
    topY: 0.97
  },
  weapons: [
    {
      asset: 'assets/models/hero/weapon_rivet_flamer_smg.glb',
      localX: 0.36,
      localZ: -0.10,
      mode: 'flat',
      yawDeg: 35,
      icon: 'smg'
    },
    {
      asset: 'assets/models/hero/weapon_sawblade_scattergun.glb',
      localX: -0.20,
      localZ: 0.10,
      mode: 'flat',
      yawDeg: 35,
      icon: 'saw'
    },
    {
      asset: 'assets/models/hero/gadget_fuel_arc_canister.glb',
      localX: -0.95,
      localZ: -0.05,
      mode: 'upright',
      yawDeg: 0,
      icon: 'canister'
    }
  ],
  selectedLift: 0.05,
  boss: { position: [12, 16], faceYawDeg: 109.4, yawOffsetDeg: 26, groundLift: true },
  lights: [
    { name: 'menu_stage_key', color: '#ffb066', intensity: 34, distance: 8, decay: 2, forward: 1.4, right: -0.75, height: 1.3 },
    { name: 'menu_stage_rim', color: '#6fd6ff', intensity: 15, distance: 7, decay: 2, forward: 2.9, right: -2.4, height: 1.2 }
  ]
}

const FLAT_BASIS = new THREE.Matrix4().makeBasis(
  new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, -1),
  new THREE.Vector3(1, 0, 0)
)

function createContactShadowTexture() {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  const gradient = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.5)
  gradient.addColorStop(0, 'rgba(0,0,0,0.78)')
  gradient.addColorStop(0.55, 'rgba(0,0,0,0.34)')
  gradient.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, size, size)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

export function createMenuStage({ view = null, scene = null, camera = null, config = STAGE_CONFIG, onAnchors = null } = {}) {
  const loader = createAssetLoader()
  const state = {
    active: false,
    ready: false,
    loading: false,
    weaponIndex: 0,
    time: 0,
    saved: null
  }

  const root = new THREE.Group()
  root.name = 'menu_stage_root'
  root.visible = false

  const tableAnchor = new THREE.Group()
  tableAnchor.name = 'menu_stage_workbench_anchor'
  root.add(tableAnchor)

  const weaponNodes = []
  const anchorWorld = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const scratch = new THREE.Vector3()
  const scratchTarget = new THREE.Vector3()
  const box = new THREE.Box3()
  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  let shadowTexture = null
  let boss = null
  let unregisterHook = null
  let lights = []

  const basePosition = new THREE.Vector3().fromArray(config.camera.position)
  const baseTarget = new THREE.Vector3().fromArray(config.camera.target)
  const forward = new THREE.Vector3()
  const right = new THREE.Vector3()

  function computeAxes() {
    forward.set(baseTarget.x - basePosition.x, 0, baseTarget.z - basePosition.z).normalize()
    right.set(-forward.z, 0, forward.x)
  }

  function cameraRelative(forwardDist, rightDist, height) {
    return new THREE.Vector3()
      .copy(basePosition)
      .addScaledVector(forward, forwardDist)
      .addScaledVector(right, rightDist)
      .setY(height)
  }

  function findBoss() {
    if (boss || !scene) return boss
    boss = scene.getObjectByName('boss_raider_war_rig') || null
    return boss
  }

  function applyCamera(time) {
    if (!camera) return
    const d = config.drift
    scratch.copy(basePosition)
    scratch.x += Math.sin(time * d.orbitSpeed * Math.PI) * d.orbitRadius
    scratch.z += Math.cos(time * d.orbitSpeed * Math.PI) * d.orbitRadius
    scratch.y += Math.sin(time * d.bobSpeed * Math.PI) * d.bobHeight
    camera.position.copy(scratch)
    scratchTarget.copy(baseTarget)
    scratchTarget.x += Math.sin(time * 0.13) * d.targetSway
    scratchTarget.y += Math.sin(time * 0.21) * d.targetSway * 0.6
    camera.lookAt(scratchTarget)
    camera.updateMatrixWorld(true)
  }

  function layoutTable() {
    computeAxes()
    const wb = config.workbench
    const pos = cameraRelative(wb.forward, wb.right, 0)
    tableAnchor.position.copy(pos)
    tableAnchor.rotation.set(0, Math.atan2(forward.x, forward.z) + THREE.MathUtils.degToRad(wb.yawDeg), 0)
    tableAnchor.updateMatrixWorld(true)
  }

  function buildLights() {
    if (lights.length || !scene) return
    for (const def of config.lights) {
      const light = new THREE.PointLight(def.color, 0, def.distance, def.decay)
      light.name = def.name
      light.userData = { shadowOptOut: true, menuStageLight: true }
      const pos = cameraRelative(def.forward, def.right, def.height)
      light.position.copy(pos)
      scene.add(light)
      lights.push({ light, intensity: def.intensity })
    }
  }

  function setLights(active) {
    for (const entry of lights) entry.light.intensity = active ? entry.intensity : 0
  }

  function addContactShadow(node, width, depth) {
    if (!shadowTexture) shadowTexture = createContactShadowTexture()
    const material = new THREE.MeshBasicMaterial({
      map: shadowTexture,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    })
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), material)
    quad.name = 'menu_stage_contact_shadow'
    quad.rotation.x = -Math.PI / 2
    quad.userData = { shadowOptOut: true, contactShadowOptOut: true, noLOD: true }
    quad.castShadow = false
    quad.receiveShadow = false
    node.add(quad)
    return quad
  }

  async function loadStageAssets() {
    if (state.ready || state.loading) return
    state.loading = true
    const wb = config.workbench
    try {
      const bench = await loader.instantiateGlb(wb.asset, { defaultSurface: 'metal' })
      bench.root.name = 'menu_stage_workbench'
      bench.root.scale.set(wb.scale[0], wb.scale[1], wb.scale[2])
      bench.root.traverse(node => {
        if (!node.isMesh) return
        node.castShadow = true
        node.receiveShadow = true
        node.userData = { ...(node.userData || {}), menuStage: true }
      })
      tableAnchor.add(bench.root)
    } catch (err) {
      console.warn('[menu-stage] workbench unavailable:', err?.message || err)
    }

    for (let i = 0; i < config.weapons.length; i++) {
      const def = config.weapons[i]
      try {
        const inst = await loader.instantiateGlb(def.asset, { defaultSurface: 'metal' })
        const holder = new THREE.Group()
        holder.name = 'menu_stage_weapon_' + i
        const model = inst.root
        model.traverse(node => {
          if (!node.isMesh) return
          node.castShadow = true
          node.receiveShadow = true
          node.frustumCulled = false
          node.userData = { ...(node.userData || {}), menuStage: true }
        })
        if (def.mode === 'flat') model.quaternion.setFromRotationMatrix(FLAT_BASIS)
        holder.add(model)
        holder.updateMatrixWorld(true)
        box.setFromObject(holder)
        box.getSize(size)
        box.getCenter(center)
        const tableTop = wb.topY * wb.scale[1]
        const targetX = def.localX * wb.scale[0]
        const targetZ = def.localZ * wb.scale[2]
        holder.position.set(targetX - center.x, tableTop - box.min.y, targetZ - center.z)
        holder.rotation.y = THREE.MathUtils.degToRad(def.yawDeg || 0)
        holder.userData = { baseY: holder.position.y, baseYaw: holder.rotation.y, size: size.clone() }
        if (def.mode === 'flat') {
          const shadow = addContactShadow(holder, size.x * 1.25, size.z * 1.6)
          shadow.position.set(0, 0.004, 0)
          shadow.userData.baseY = shadow.position.y
        } else {
          const shadow = addContactShadow(holder, size.x * 2.1, size.x * 2.1)
          shadow.position.set(0, 0.004, 0)
          shadow.userData.baseY = shadow.position.y
        }
        tableAnchor.add(holder)
        weaponNodes[i] = holder
      } catch (err) {
        console.warn('[menu-stage] weapon asset unavailable:', def.asset, err?.message || err)
      }
    }

    state.ready = true
    state.loading = false
    applyWeapon(state.weaponIndex, 0)
  }

  function applyWeapon(index, time) {
    for (let i = 0; i < weaponNodes.length; i++) {
      const node = weaponNodes[i]
      if (!node) continue
      const selected = i === index
      const baseY = node.userData.baseY
      node.position.y = baseY + (selected ? config.selectedLift : 0) + Math.sin(time * 0.8 + i) * 0.003
      node.rotation.y = node.userData.baseYaw + (selected ? 0.06 : 0)
      const shadow = node.children.find(child => child.name === 'menu_stage_contact_shadow')
      if (shadow) shadow.material.opacity = selected ? 0.6 : 0.85
    }
  }

  function poseBoss() {
    const target = findBoss()
    if (!target) return
    const cfg = config.boss
    target.position.x = cfg.position[0]
    target.position.z = cfg.position[1]
    target.rotation.y = THREE.MathUtils.degToRad(cfg.faceYawDeg + cfg.yawOffsetDeg)
    if (cfg.groundLift) {
      target.updateMatrixWorld(true)
      box.setFromObject(target)
      if (Number.isFinite(box.min.y)) target.position.y += 0.02 - box.min.y
    }
    target.updateMatrixWorld(true)
  }

  function emitAnchors() {
    if (typeof onAnchors !== 'function' || !camera) return
    const list = []
    for (let i = 0; i < anchorWorld.length; i++) {
      const node = weaponNodes[i]
      if (!node) {
        list.push(null)
        continue
      }
      node.updateMatrixWorld(true)
      box.setFromObject(node)
      box.getCenter(center)
      scratch.copy(center).project(camera)
      list.push({
        index: i,
        x: scratch.x * 0.5 + 0.5,
        y: -scratch.y * 0.5 + 0.5,
        visible: scratch.z > -1 && scratch.z < 1
      })
    }
    onAnchors(list)
  }

  function registerHook() {
    if (unregisterHook || !view || typeof view.use !== 'function') return
    unregisterHook = view.use({
      render(frame) {
        if (!state.active) return
        state.time = frame?.time || 0
        applyCamera(state.time)
        applyWeapon(state.weaponIndex, state.time)
        emitAnchors()
      }
    })
  }

  function enter() {
    if (state.active) return
    state.active = true
    buildLights()
    if (scene && !root.parent) scene.add(root)
    root.visible = true
    layoutTable()
    setLights(true)

    if (camera) {
      state.saved = {
        fov: camera.fov,
        position: camera.position.clone(),
        quaternion: camera.quaternion.clone(),
        bossPosition: null,
        bossRotation: null
      }
      const target = findBoss()
      if (target) {
        state.saved.bossPosition = target.position.clone()
        state.saved.bossRotation = target.rotation.clone()
      }
      camera.fov = config.camera.fov
      camera.updateProjectionMatrix()
      applyCamera(state.time)
    }
    poseBoss()
    registerHook()
    loadStageAssets()
  }

  function exit() {
    if (!state.active) return
    state.active = false
    root.visible = false
    setLights(false)
    if (state.saved && camera) {
      camera.fov = state.saved.fov
      camera.updateProjectionMatrix()
      camera.position.copy(state.saved.position)
      camera.quaternion.copy(state.saved.quaternion)
      camera.updateMatrixWorld(true)
      const target = findBoss()
      if (target && state.saved.bossPosition) {
        target.position.copy(state.saved.bossPosition)
        target.rotation.copy(state.saved.bossRotation)
        target.updateMatrixWorld(true)
      }
    }
    state.saved = null
  }

  return {
    enter,
    exit,
    setWeapon(index) {
      const next = Number.isInteger(index) ? index : 0
      state.weaponIndex = next
      if (state.active) applyWeapon(next, state.time)
    },
    get isActive() {
      return state.active
    },
    get ready() {
      return state.ready
    },
    get config() {
      return config
    },
    dispose() {
      exit()
      if (unregisterHook) {
        unregisterHook()
        unregisterHook = null
      }
      if (root.parent) root.parent.remove(root)
      for (const entry of lights) {
        if (entry.light.parent) entry.light.parent.remove(entry.light)
        entry.light.dispose?.()
      }
      lights = []
      shadowTexture?.dispose?.()
    }
  }
}
