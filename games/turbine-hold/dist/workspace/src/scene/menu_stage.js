/**
 * S05 真 3D 首页舞台（menu_stage.js）
 *
 * 直接挂载 S03 精修武器 GLB 与 S04 Lookdev Mode C 场景，把「悬浮武器切换 + Boss 压阵」构图
 * 对齐 concept/ui_main_menu_concept.png：
 *   - 英雄机位：控制平台俯瞰涡轮机组（中景 Boss 立于检修平台）
 *   - 悬浮武器：挂载在相机空间右侧，按 NDC 目标点与屏宽占比自动求位置 / 缩放
 *   - 武器切换：缩放 + 旋转缓动（不重置 Lookdev、不调用 view.update）
 *   - Boss：菜单态临时压阵，离开菜单恢复 S04 原始摆位
 *
 * 灯光：新增 2 盏常开 PointLight（只调 intensity，绝不切 visible，避免 NUM_POINT_LIGHTS 重编译）。
 */

import * as THREE from 'three'
import { createAssetLoader } from './asset_loader.js'

export const MENU_STAGE_CONFIG = {
  camera: {
    position: [2.6, 6.2, 19.4],
    target: [-0.9, 3.0, 3.0],
    fov: 50
  },
  showcase: {
    distance: 2.3,
    ndc: [0.512, 0.244],
    widthFrac: 0.335,
    rotation: [0.18, 1.35, 0.3],
    bob: 0.014,
    lightGain: [1, 1.15, 1.45]
  },
  boss: {
    position: [-0.4, 1.2, 4.7],
    rotY: Math.PI + 0.44
  },
  lights: {
    key: { color: '#ffd2a0', intensity: 6, distance: 7, position: [1.4, 1.5, -0.4] },
    rim: { color: '#8fdcff', intensity: 8, distance: 6, position: [-0.3, 0.7, -3.6] }
  }
}

const WEAPON_MODELS = ['weapon_primary', 'weapon_secondary', 'weapon_melee']

function cloneConfig(src) {
  return JSON.parse(JSON.stringify(src))
}

export async function createMenuStage({ scene, camera, level = null, config = MENU_STAGE_CONFIG } = {}) {
  if (!scene || !camera) throw new Error('createMenuStage requires scene and camera')
  // 运行时 configure() / reset() 只改本实例副本，绝不污染模块默认值（S05 冻结基线）
  config = cloneConfig(config)
  const initialConfig = cloneConfig(config)

  const loader = createAssetLoader()
  const disposables = []
  const root = new THREE.Group()
  root.name = 'menu_stage::root'
  scene.add(root)

  // 相机必须进入场景图，其子节点（悬浮武器）才会被渲染
  scene.add(camera)

  const showcase = new THREE.Group()
  showcase.name = 'menu_stage::showcase'
  showcase.visible = false
  camera.add(showcase)

  const holders = []
  for (const id of WEAPON_MODELS) {
    const { root: model } = await loader.instantiateGlb('assets/models/hero/' + id + '.glb')
    const holder = new THREE.Group()
    holder.name = 'menu_stage::weapon::' + id
    holder.visible = false
    holder.add(model)
    model.traverse(node => {
      if (!node.isMesh) return
      node.castShadow = false
      node.receiveShadow = false
      node.frustumCulled = false
      node.userData = { ...(node.userData || {}), prismShadow: false, prismContact: false, noLOD: true }
    })
    const box = new THREE.Box3().setFromObject(model)
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    model.position.sub(center)
    holder.userData.length = Math.max(size.x, size.y, size.z)
    holders.push(holder)
    showcase.add(holder)
  }

  // 常开补光（挂相机空间，随武器移动；菜单关闭时 intensity = 0）
  const lights = []
  for (const [name, spec] of Object.entries(config.lights)) {
    const light = new THREE.PointLight(spec.color, 0, spec.distance, 2)
    light.position.set(spec.position[0], spec.position[1], spec.position[2])
    light.castShadow = false
    light.name = 'menu_stage::light::' + name
    light.userData.baseIntensity = spec.intensity
    camera.add(light)
    lights.push(light)
    disposables.push(light)
  }

  // Boss：菜单态临时压阵，离开菜单恢复 S04 摆位
  const bossHolder = level?.actors?.getObjectByName?.('actor::boss_warden') || null
  const bossSaved = bossHolder
    ? { position: bossHolder.position.clone(), quaternion: bossHolder.quaternion.clone() }
    : null

  if (level?.foundation?.localProbe?.exclude) level.foundation.localProbe.exclude.push(showcase)

  const camPos = new THREE.Vector3().fromArray(config.camera.position)
  const camTarget = new THREE.Vector3().fromArray(config.camera.target)
  const savedCam = { position: camera.position.clone(), quaternion: camera.quaternion.clone(), fov: camera.fov }

  let active = false
  let currentIdx = 0
  let swap = 1
  let clock = 0

  function applyShowcasePlacement() {
    const d = config.showcase.distance
    const halfH = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * d
    const halfW = halfH * camera.aspect
    showcase.position.set(config.showcase.ndc[0] * halfW, config.showcase.ndc[1] * halfH, -d)
    const visibleW = halfW * 2
    for (const holder of holders) {
      const scale = (config.showcase.widthFrac * visibleW) / Math.max(0.001, holder.userData.length)
      holder.userData.baseScale = scale
    }
  }

  function syncLights() {
    for (const light of lights) {
      const spec = config.lights[light.name.replace('menu_stage::light::', '')]
      if (!spec) continue
      light.color.set(spec.color)
      light.distance = spec.distance
      light.position.fromArray(spec.position)
      light.userData.baseIntensity = spec.intensity
      if (active) light.intensity = spec.intensity
    }
  }

  function configure(partial = {}) {
    if (partial.camera) Object.assign(config.camera, partial.camera)
    if (partial.showcase) Object.assign(config.showcase, partial.showcase)
    if (partial.boss) Object.assign(config.boss, partial.boss)
    if (partial.lights) {
      for (const [name, spec] of Object.entries(partial.lights)) {
        if (config.lights[name]) Object.assign(config.lights[name], spec)
      }
    }
    if (partial.boss && active && bossHolder && bossSaved) {
      bossHolder.position.fromArray(config.boss.position)
      bossHolder.rotation.set(0, config.boss.rotY, 0)
      bossHolder.updateMatrixWorld(true)
    }
    syncLights()
    applyShowcasePlacement()
    return config
  }

  function reset() {
    const fresh = cloneConfig(initialConfig)
    for (const key of Object.keys(config)) delete config[key]
    Object.assign(config, fresh)
    syncLights()
    applyShowcasePlacement()
    return config
  }

  function setWeapon(idx) {
    const next = Math.max(0, Math.min(holders.length - 1, Number(idx) || 0))
    if (next === currentIdx && swap >= 1) return
    currentIdx = next
    swap = 0
    holders.forEach((holder, i) => {
      holder.visible = active && i === currentIdx
    })
  }

  function setActive(next) {
    const flag = Boolean(next)
    if (flag === active) return
    active = flag
    showcase.visible = active
    holders.forEach((holder, i) => {
      holder.visible = active && i === currentIdx
    })
    for (const light of lights) light.intensity = active ? light.userData.baseIntensity : 0
    if (bossHolder && bossSaved) {
      if (active) {
        bossHolder.position.fromArray(config.boss.position)
        bossHolder.rotation.set(0, config.boss.rotY, 0)
      } else {
        bossHolder.position.copy(bossSaved.position)
        bossHolder.quaternion.copy(bossSaved.quaternion)
      }
      bossHolder.updateMatrixWorld(true)
    }
    if (!active) {
      camera.position.copy(savedCam.position)
      camera.quaternion.copy(savedCam.quaternion)
    }
  }

  function update(seconds, dt = 1 / 60) {
    clock = seconds
    if (!active) return
    if (Math.abs(camera.fov - config.camera.fov) > 0.01) {
      camera.fov = config.camera.fov
      camera.updateProjectionMatrix()
    }
    camera.position.copy(camPos)
    camera.lookAt(camTarget)
    camera.updateMatrixWorld(true)

    applyShowcasePlacement()
    swap = Math.min(1, swap + dt / 0.42)
    const ease = 1 - Math.pow(1 - swap, 3)
    const holder = holders[currentIdx]
    if (!holder) return
    const base = holder.userData.baseScale || 1
    const s = base * (0.78 + 0.22 * ease)
    // 细长武器（副武器 / 近战刃）需要更强补光才能读出轮廓；只调 intensity，绝不切 visible
    const gain = config.showcase.lightGain?.[currentIdx] ?? 1
    for (const light of lights) light.intensity = light.userData.baseIntensity * gain
    holder.scale.setScalar(s)
    holder.rotation.order = 'ZYX'
    holder.rotation.set(
      config.showcase.rotation[0] + Math.sin(clock * 0.7) * 0.02,
      config.showcase.rotation[1] + (1 - ease) * 0.55 + Math.sin(clock * 0.5) * 0.03,
      config.showcase.rotation[2] + Math.cos(clock * 0.6) * 0.015
    )
    holder.position.set(0, Math.sin(clock * 1.1) * config.showcase.bob, (1 - ease) * 0.35)
    holder.updateMatrixWorld(true)
  }

  function dispose() {
    setActive(false)
    camera.remove(showcase)
    for (const light of lights) camera.remove(light)
    scene.remove(root)
    for (const item of disposables) item.dispose?.()
  }

  return {
    root,
    showcase,
    setActive,
    setWeapon,
    update,
    configure,
    reset,
    getState: () => ({ active, weaponIndex: currentIdx, weaponCount: holders.length }),
    dispose
  }
}
