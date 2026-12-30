/**
 * S05A · 真 3D 首页舞台（menu_stage.js）
 * --------------------------------------------------------------------------
 * 与 concept/ui_main_menu_concept.png 1:1 对齐：
 *   - 相机 (5.8, 1.62, 17.4) · 向左偏航 18.6 度 · vFOV 78 度（与 main.js 默认一致）；
 *   - 发动机占画面 13%–51% 高度、环星约 62% x；
 *   - Boss（约 5.08m）位于中景 34%–51% x / 36%–56% y，弱点核心补橙红辉光；
 *   - 悬浮武器用真实比例摆在相机空间 (0.789, -0.333, -0.92)，枪口朝左上并略远离相机，
 *     左侧面对向观众，占画面约 64%–96% x / 52%–92% y。
 *
 * 约束：
 *   - 只用标准 three + three/addons，零本地渲染 / UI / VFX SDK；
 *   - 展示用灯光常驻 visible = true，仅调制 intensity（避免 NUM_*_LIGHTS 触发着色器重编译）；
 *   - 每帧只通过 view.use(hook) 施加相机微摆，不调用 renderer.render 参与主循环
 *     （肖像 / 剪影使用一次性离屏 WebGLRenderTarget，属菜单装配期一次性渲染）。
 */

import * as THREE from 'three'
import { createAssetLoader } from './asset_loader.js'
import { createGlowBillboard } from './pad_fx.js'

const HERO_WEAPONS = [
  'assets/models/hero/weapon_primary_rail_rifle.glb',
  'assets/models/hero/weapon_secondary_plasma_scatter.glb',
  'assets/models/hero/weapon_melee_thermal_cutter.glb'
]
const HERO_BOSS = 'assets/models/hero/enemy_boss_deepcore_rig.glb'

const CAM_POS = new THREE.Vector3(5.8, 1.62, 17.4)
const CAM_YAW = 0.3246
const CAM_FOV = 78
const BOSS_POS = new THREE.Vector3(-2.4, 0, 3.6)
const BOSS_YAW = 0.42
const SHOWCASE_POS = new THREE.Vector3(0.789, -0.333, -0.92)
const MUZZLE_DIR = new THREE.Vector3(-0.78, 0.47, -0.4).normalize()
const TO_CAMERA = new THREE.Vector3(-0.62, 0.26, 0.73).normalize()

/** 每把武器的展示面（left = 左侧面对向观众；top = 顶面对向观众）与肖像机位 */
const SHOWCASE = [
  { face: 'left', portrait: [-0.9, 0.22, 0.35], anchors: [[0, 0.18, -0.2], [-0.03, 0.12, 0.02], [0.03, 0.07, 0.3]] },
  { face: 'left', portrait: [-0.9, 0.24, 0.35], anchors: [[0, 0.26, -0.18], [-0.06, 0.16, 0.0], [0.05, 0.1, 0.28]] },
  { face: 'top', portrait: [-0.55, 0.78, 0.32], anchors: [[0, 0.03, -0.2], [0, 0.03, 0.0], [0, 0.02, 0.24]] }
]

const loader = createAssetLoader()
const preload = {
  weapons: HERO_WEAPONS.map(path => loader.instantiateGlb(path).catch(() => null)),
  boss: loader.instantiateGlb(HERO_BOSS).catch(() => null)
}

function buildBasis(muzzleDir, toCamera, face) {
  const zAxis = muzzleDir.clone().negate().normalize()
  const f = toCamera.clone()
  f.addScaledVector(zAxis, -f.dot(zAxis)).normalize()
  let xAxis
  let yAxis
  if (face === 'top') {
    yAxis = f.clone()
    xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis)
  } else {
    xAxis = f.clone().negate()
    yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis)
  }
  return new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis)
}

function createContactShadow(radius) {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const g = canvas.getContext('2d')
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62)
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.74)')
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.32)')
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  const tex = new THREE.CanvasTexture(canvas)
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, fog: false })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), mat)
  mesh.rotation.x = -Math.PI / 2
  mesh.renderOrder = 2
  mesh.userData = { prismShadow: false, prismContact: false }
  return mesh
}

function acesFilmic(x) {
  const a = 2.51
  const b = 0.03
  const c = 2.43
  const d = 0.59
  const e = 0.14
  const v = (x * (a * x + b)) / (x * (c * x + d) + e)
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function linearToSrgb(x) {
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055
}

export function createMenuStage({ view, camera, scene }) {
  const renderer = view?.renderer || null
  const root = new THREE.Group()
  root.name = 'menu_stage'
  root.visible = false
  scene.add(root)

  const holders = []
  const baseQuats = []
  const weaponRoots = []
  let bossGroup = null
  let bossGlow = null
  let active = false
  let selected = 0
  let prevFov = camera.fov
  let frameCount = 0
  let onFrame = null

  // ---- 常驻灯光（仅调制 intensity） ----
  const keyLight = new THREE.SpotLight(0xfff0dc, 0, 7, 0.55, 0.65, 1.4)
  keyLight.position.set(0.12, 0.62, 0.3)
  keyLight.target.position.copy(SHOWCASE_POS)
  keyLight.castShadow = false
  const rimLight = new THREE.PointLight(0x5ceeff, 0, 4.5, 2)
  rimLight.position.set(-0.42, 0.16, -1.72)
  const bossLight = new THREE.PointLight(0xff6a2a, 0, 11, 2)
  bossLight.position.set(BOSS_POS.x + 1.4, 3.4, BOSS_POS.z + 4.2)
  camera.add(keyLight, keyLight.target, rimLight)
  scene.add(bossLight)

  const tempV = new THREE.Vector3()
  const rollQuat = new THREE.Quaternion()
  const rollAxis = new THREE.Vector3(0, 0, 1)
  const tempBox = new THREE.Box3()
  const tempDir = new THREE.Vector3()
  const tempCorner = new THREE.Vector3()
  const anchors = { a: null, b1: null, b2: null }

  function buildWeapon(index, gltfRoot) {
    const cfg = SHOWCASE[index]
    const holder = new THREE.Group()
    holder.name = 'menu_weapon_' + index
    holder.position.copy(SHOWCASE_POS)
    holder.quaternion.setFromRotationMatrix(buildBasis(MUZZLE_DIR, TO_CAMERA, cfg.face))
    const mesh = gltfRoot
    tempBox.setFromObject(mesh)
    tempBox.getCenter(tempV)
    mesh.position.sub(tempV)
    mesh.traverse(node => {
      if (!node.isMesh) return
      node.castShadow = false
      node.receiveShadow = false
      node.frustumCulled = false
      node.userData = { ...(node.userData || {}), prismShadow: false, prismContact: false }
    })
    holder.add(mesh)
    holder.visible = index === selected
    camera.add(holder)
    holders[index] = holder
    baseQuats[index] = holder.quaternion.clone()
    weaponRoots[index] = mesh
  }

  function buildBoss(gltfRoot) {
    bossGroup = new THREE.Group()
    bossGroup.name = 'menu_boss'
    bossGroup.position.copy(BOSS_POS)
    bossGroup.rotation.y = BOSS_YAW
    gltfRoot.traverse(node => {
      if (!node.isMesh) return
      node.castShadow = false
      node.receiveShadow = false
    })
    bossGroup.add(gltfRoot)
    const shadow = createContactShadow(4.4)
    shadow.position.y = 0.03
    bossGroup.add(shadow)
    bossGlow = createGlowBillboard({ position: [0, 2.9, 3.5], radius: 1.5, color: '#ff5a1e', intensity: 1.5, falloff: 2.0 })
    bossGroup.add(bossGlow)
    root.add(bossGroup)
  }

  const ready = (async () => {
    const [w0, w1, w2, boss] = await Promise.all([preload.weapons[0], preload.weapons[1], preload.weapons[2], preload.boss])
    if (w0) buildWeapon(0, w0.root)
    if (w1) buildWeapon(1, w1.root)
    if (w2) buildWeapon(2, w2.root)
    if (boss) buildBoss(boss.root)
    return true
  })()

  function projectAnchors() {
    const holder = holders[selected]
    const mesh = weaponRoots[selected]
    if (!holder || !mesh) return
    holder.updateMatrixWorld(true)
    const cfg = SHOWCASE[selected]
    const keys = ['a', 'b1', 'b2']
    for (let i = 0; i < 3; i++) {
      tempV.set(cfg.anchors[i][0], cfg.anchors[i][1], cfg.anchors[i][2])
      mesh.localToWorld(tempV)
      tempV.project(camera)
      const pt = anchors[keys[i]] || (anchors[keys[i]] = { x: 0, y: 0 })
      pt.x = (tempV.x * 0.5 + 0.5) * window.innerWidth
      pt.y = (-tempV.y * 0.5 + 0.5) * window.innerHeight
    }
  }

  const hook = {
    render(frame) {
      if (!active) return
      const t = Number(frame?.time) || 0
      frameCount++
      camera.position.set(
        CAM_POS.x + Math.sin(t * 0.15) * 0.05,
        CAM_POS.y + Math.sin(t * 0.21) * 0.018,
        CAM_POS.z
      )
      camera.rotation.set(Math.sin(t * 0.17 + 1.3) * 0.005, CAM_YAW + Math.sin(t * 0.22) * 0.011, 0, 'YXZ')
      if (Math.abs(camera.fov - CAM_FOV) > 0.01) {
        camera.fov = CAM_FOV
        camera.updateProjectionMatrix()
      }
      camera.updateMatrixWorld(true)
      const holder = holders[selected]
      if (holder) {
        holder.position.set(
          SHOWCASE_POS.x + Math.sin(t * 0.6) * 0.006,
          SHOWCASE_POS.y + Math.sin(t * 0.8 + 0.7) * 0.008,
          SHOWCASE_POS.z
        )
        if (baseQuats[selected]) {
          holder.quaternion.copy(baseQuats[selected]).multiply(rollQuat.setFromAxisAngle(rollAxis, Math.sin(t * 0.5) * 0.014))
        }
      }
      if (bossGlow) bossGlow.material.uniforms.uIntensity.value = 1.35 + Math.sin(t * 2.1) * 0.35
      projectAnchors()
      if (typeof onFrame === 'function') onFrame(anchors, frameCount)
    }
  }
  const offHook = view?.use ? view.use(hook) : () => {}

  function setActive(flag) {
    const next = Boolean(flag)
    if (next === active) return
    active = next
    root.visible = next
    for (let i = 0; i < holders.length; i++) {
      if (holders[i]) holders[i].visible = next && i === selected
    }
    if (next) {
      prevFov = camera.fov
      keyLight.intensity = 13
      rimLight.intensity = 5.5
      bossLight.intensity = 34
    } else {
      keyLight.intensity = 0
      rimLight.intensity = 0
      bossLight.intensity = 0
      if (Math.abs(camera.fov - CAM_FOV) < 0.01 && Math.abs(prevFov - CAM_FOV) > 0.01) {
        camera.fov = prevFov
        camera.updateProjectionMatrix()
      }
    }
  }

  function setWeapon(index) {
    const next = Math.max(0, Math.min(SHOWCASE.length - 1, Number(index) || 0))
    selected = next
    for (let i = 0; i < holders.length; i++) {
      if (holders[i]) holders[i].visible = active && i === selected
    }
  }

  // ---- 一次性离屏肖像 / 剪影（菜单装配期，不参与主循环） ----
  function renderOffscreen(index, { silhouette = false, width = 512, height = 208 } = {}) {
    const mesh = weaponRoots[index]
    if (!renderer || !mesh) return null
    const rt = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true })
    const offScene = new THREE.Scene()
    offScene.environment = scene.environment || null
    const offCam = new THREE.PerspectiveCamera(30, width / height, 0.02, 40)
    const clone = mesh.clone(true)
    clone.position.set(0, 0, 0)
    offScene.add(clone)
    tempBox.setFromObject(clone)
    const center = tempBox.getCenter(new THREE.Vector3())
    const off = SHOWCASE[index].portrait
    const dir = tempDir.set(off[0], off[1], off[2]).normalize()
    offCam.position.copy(center).addScaledVector(dir, 1)
    offCam.lookAt(center)
    offCam.updateMatrixWorld(true)
    const tanV = Math.tan((offCam.fov * Math.PI) / 360)
    const tanH = tanV * (width / height)
    let need = 0
    for (let i = 0; i < 8; i++) {
      tempCorner.set(
        i & 1 ? tempBox.max.x : tempBox.min.x,
        i & 2 ? tempBox.max.y : tempBox.min.y,
        i & 4 ? tempBox.max.z : tempBox.min.z
      )
      tempCorner.applyMatrix4(offCam.matrixWorldInverse)
      need = Math.max(need, Math.abs(tempCorner.x) / tanH + tempCorner.z, Math.abs(tempCorner.y) / tanV + tempCorner.z)
    }
    const dist = Math.max(0.05, 1 + need) * 1.07
    offCam.position.copy(center).addScaledVector(dir, dist)
    offCam.lookAt(center)
    offCam.updateMatrixWorld(true)
    if (silhouette) {
      offScene.overrideMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff })
    } else {
      const k = new THREE.DirectionalLight(0xfff4e6, 2.4)
      k.position.set(-1.2, 1.5, 1.4)
      const r = new THREE.DirectionalLight(0x5ceeff, 1.5)
      r.position.set(1.5, 0.5, -1.3)
      offScene.add(k, r)
    }

    const prevTarget = renderer.getRenderTarget()
    const prevClear = renderer.getClearColor(new THREE.Color())
    const prevAlpha = renderer.getClearAlpha()
    try {
      renderer.setRenderTarget(rt)
      renderer.setClearColor(0x000000, 0)
      renderer.clear()
      renderer.render(offScene, offCam)
      const buf = new Uint8Array(width * height * 4)
      renderer.readRenderTargetPixels(rt, 0, 0, width, height, buf)
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      const img = ctx.createImageData(width, height)
      for (let y = 0; y < height; y++) {
        const srcRow = (height - 1 - y) * width * 4
        const dstRow = y * width * 4
        for (let x = 0; x < width; x++) {
          const s = srcRow + x * 4
          const d = dstRow + x * 4
          if (silhouette) {
            img.data[d] = 255
            img.data[d + 1] = 255
            img.data[d + 2] = 255
            img.data[d + 3] = buf[s + 3]
          } else {
            for (let c = 0; c < 3; c++) {
              const lin = buf[s + c] / 255
              img.data[d + c] = Math.round(linearToSrgb(acesFilmic(lin * 0.9)) * 255)
            }
            img.data[d + 3] = buf[s + 3]
          }
        }
      }
      ctx.putImageData(img, 0, 0)
      return canvas.toDataURL('image/png')
    } catch {
      return null
    } finally {
      renderer.setRenderTarget(prevTarget)
      renderer.setClearColor(prevClear, prevAlpha)
      rt.dispose()
    }
  }

  return {
    root,
    anchors,
    get frameCount() {
      return frameCount
    },
    set onFrame(fn) {
      onFrame = fn
    },
    get onFrame() {
      return onFrame
    },
    whenReady: ready,
    setActive,
    setWeapon,
    isActive: () => active,
    renderPortrait: index => renderOffscreen(index, { silhouette: false }),
    renderSilhouette: index => renderOffscreen(index, { silhouette: true, width: 320, height: 96 }),
    dispose() {
      offHook()
      camera.remove(keyLight, keyLight.target, rimLight)
      scene.remove(bossLight)
      for (const holder of holders) if (holder) camera.remove(holder)
      scene.remove(root)
      keyLight.dispose()
      rimLight.dispose()
      bossLight.dispose()
    }
  }
}
