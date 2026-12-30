/**
 * First-Person Weapon Viewmodel Rig (S06 · REACTOR STORM)
 *
 * Loads the real S03 hero weapon GLBs (weapon_primary / weapon_secondary / weapon_melee,
 * all already corrected to face -Z) and mounts them in camera space so every muzzle flash,
 * arc tracer, shell casing and blade trail is anchored to the REAL `socket_muzzle` /
 * `socket_blade_tip` / `socket_eject` / `socket_coil` world transforms.
 *
 * Contract:
 * - Zero per-frame heap allocations (module-level scratch vectors / quaternions).
 * - Never toggles any light (NUM_POINT_LIGHTS invariant untouched).
 * - Uses `prepareFirstPersonViewmodel()` so Lookdev Mode C skips contact shadows / LOD on the rig.
 * - Exposes live socket Object3Ds so VFX layers can track the barrel during recoil.
 */

import * as THREE from 'three'
import { createAssetLoader } from '../scene/asset_loader.js'
import { prepareFirstPersonViewmodel } from '../render/lookdev_setup.js'

const HERO_DIR = 'assets/models/hero/'

/**
 * Per-weapon rig poses in camera space (+X right, +Y up, -Z forward).
 * `rot` is Euler XYZ in radians (YXZ order applied).
 */
export const VIEWMODEL_WEAPONS = [
  {
    id: 'weapon_primary',
    glb: HERO_DIR + 'weapon_primary.glb',
    muzzleSocket: 'socket_muzzle',
    ejectSocket: 'socket_eject',
    auxSocket: 'socket_coil',
    hip: { pos: [0.238, -0.262, -0.455], rot: [0.0, 0.046, -0.02] },
    // ADS 姿态：ARC-9 的筒式瞄具后镜片不透光，瞄准线必须越过镜筒上沿，
    // 否则真实枪口与枪口火光会被镜筒完全遮挡（枪口挂点 y=0.151 低于镜筒上沿 y≈0.22）。
    ads: { pos: [0.0, -0.295, -0.32], rot: [0.0, 0.0, 0.0] },
    lowered: { pos: [0.26, -0.52, -0.3], rot: [-0.75, 0.2, 0.1] },
    reload: { pos: [0.2, -0.34, -0.4], rot: [-0.42, 0.12, 0.42] }
  },
  {
    id: 'weapon_secondary',
    glb: HERO_DIR + 'weapon_secondary.glb',
    muzzleSocket: 'socket_muzzle',
    ejectSocket: 'socket_eject',
    auxSocket: 'socket_pump',
    hip: { pos: [0.258, -0.272, -0.435], rot: [0.0, 0.056, -0.025] },
    ads: { pos: [0.0, -0.214, -0.3], rot: [0.0, 0.0, 0.0] },
    lowered: { pos: [0.28, -0.52, -0.3], rot: [-0.75, 0.22, 0.1] },
    reload: { pos: [0.22, -0.36, -0.4], rot: [-0.38, 0.14, 0.38] }
  },
  {
    id: 'weapon_melee',
    glb: HERO_DIR + 'weapon_melee.glb',
    muzzleSocket: 'socket_blade_tip',
    ejectSocket: null,
    auxSocket: 'socket_blade_base',
    hip: { pos: [0.305, -0.305, -0.395], rot: [0.72, 0.52, -0.46] },
    ads: { pos: [0.305, -0.305, -0.395], rot: [0.72, 0.52, -0.46] },
    lowered: { pos: [0.34, -0.56, -0.3], rot: [-0.5, 0.3, -0.3] },
    reload: { pos: [0.305, -0.305, -0.395], rot: [0.72, 0.52, -0.46] },
    // Melee swing keyframes (wind-up high-right -> slash end low-left -> recover)
    windup: { pos: [0.33, -0.1, -0.33], rot: [1.18, -0.32, 0.34] },
    slashEnd: { pos: [-0.16, -0.36, -0.44], rot: [0.12, 1.16, -0.92] }
  }
]

const SWITCH_DOWN_SEC = 0.11
const SWITCH_UP_SEC = 0.15
const SWING_SEC = 0.26

const _v = new THREE.Vector3()
const _pos = new THREE.Vector3()
const _rot = new THREE.Euler(0, 0, 0, 'YXZ')
const _q = new THREE.Quaternion()

function lerpPose(out, a, b, t) {
  out.px = a.pos[0] + (b.pos[0] - a.pos[0]) * t
  out.py = a.pos[1] + (b.pos[1] - a.pos[1]) * t
  out.pz = a.pos[2] + (b.pos[2] - a.pos[2]) * t
  out.rx = a.rot[0] + (b.rot[0] - a.rot[0]) * t
  out.ry = a.rot[1] + (b.rot[1] - a.rot[1]) * t
  out.rz = a.rot[2] + (b.rot[2] - a.rot[2]) * t
}

function easeInOut(t) {
  return t * t * (3 - 2 * t)
}

function easeOutCubic(t) {
  const k = 1 - t
  return 1 - k * k * k
}

export async function createViewmodelRig({ camera, scene, loader = null }) {
  if (!camera || !scene) throw new Error('createViewmodelRig requires { camera, scene }')

  const assetLoader = loader || createAssetLoader()
  const root = new THREE.Group()
  root.name = 'fps-viewmodel-root'
  root.visible = false

  const pivot = new THREE.Group()
  pivot.name = 'fps-viewmodel-pivot'
  root.add(pivot)

  const entries = []
  for (const def of VIEWMODEL_WEAPONS) {
    const { root: model, sockets } = await assetLoader.instantiateGlb(def.glb, { defaultSurface: 'metal' })
    model.name = 'viewmodel::' + def.id
    model.visible = false
    prepareFirstPersonViewmodel(model)
    pivot.add(model)
    entries.push({
      def,
      model,
      sockets,
      muzzle: sockets[def.muzzleSocket] || model,
      eject: def.ejectSocket ? sockets[def.ejectSocket] || null : null,
      aux: def.auxSocket ? sockets[def.auxSocket] || null : null
    })
  }

  // Camera must live in the scene graph so the viewmodel is lit, compiled and rendered by Lookdev
  if (camera.parent !== scene) scene.add(camera)
  camera.add(root)

  let activeIndex = 0
  let pendingIndex = -1
  let switchT = -1
  let switchPhase = 0
  let adsT = 0
  let adsTarget = 0
  let reloadT = 0
  let reloadSec = 0
  let swingT = -1
  let time = 0
  let swayX = 0
  let swayY = 0
  let lastYaw = camera.rotation.y
  let lastPitch = camera.rotation.x
  let bobPhase = 0

  const pose = { px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0 }
  const tmpPose = { px: 0, py: 0, pz: 0, rx: 0, ry: 0, rz: 0 }

  function applyIndex(index) {
    for (let i = 0; i < entries.length; i++) entries[i].model.visible = i === index
    activeIndex = index
  }
  applyIndex(0)

  function setWeapon(index) {
    if (index < 0 || index >= entries.length) return
    if (index === activeIndex) {
      // 目标武器已在手上时仍必须清掉半程切换状态：预热 / 快速连切会留下 pendingIndex + switchT >= 0，
      // 若不清理，下一帧 update 仍会 applyIndex(pendingIndex)，造成「HUD 显示 ARC-9、手里却是 ARC-BLADE」的错配
      if (pendingIndex !== -1 || switchT >= 0) {
        pendingIndex = -1
        switchT = -1
        switchPhase = 0
        swingT = -1
        applyIndex(index)
      }
      return
    }
    if (pendingIndex === index) return
    pendingIndex = index
    switchT = 0
    switchPhase = 0
    // 切枪必须立刻终止进行中的近战挥斩（挥斩关键帧只属于 ARC-BLADE）
    swingT = -1
  }

  /**
   * 立即切到指定武器并清空全部半程状态（pendingIndex / switchT / 挥斩 / 换弹下沉）。
   * 供 weapon_system.reset()、warmUpCombat() 收尾与开局首帧调用：
   * 保证点 DEPLOY 进战斗的第 1 帧，手里握的就是 HUD 显示的那把枪。
   */
  function setWeaponImmediate(index) {
    if (index < 0 || index >= entries.length) return
    pendingIndex = -1
    switchT = -1
    switchPhase = 0
    swingT = -1
    reloadT = 0
    applyIndex(index)
  }

  function startReload(sec) {
    reloadSec = Math.max(0.2, sec || 1)
    reloadT = reloadSec
  }

  function startMelee() {
    swingT = 0
  }

  function isSwinging() {
    return swingT >= 0 && swingT < SWING_SEC
  }

  function update(dt, ctx = {}) {
    time += dt
    const recoil = ctx.recoil || null
    const entry = entries[activeIndex]
    const def = entry.def

    // --- weapon swap (lower -> swap -> raise)
    if (switchT >= 0) {
      switchT += dt
      if (switchPhase === 0 && switchT >= SWITCH_DOWN_SEC) {
        applyIndex(pendingIndex)
        pendingIndex = -1
        switchPhase = 1
        switchT = 0
      } else if (switchPhase === 1 && switchT >= SWITCH_UP_SEC) {
        switchT = -1
      }
    }

    // --- ADS blend
    adsT += (adsTarget - adsT) * (1 - Math.exp(-16 * dt))

    // --- reload dip
    let reloadK = 0
    if (reloadT > 0) {
      reloadT = Math.max(0, reloadT - dt)
      const u = 1 - reloadT / reloadSec
      reloadK = Math.sin(Math.min(1, Math.max(0, u)) * Math.PI)
    }

    // --- base pose
    const swing = swingT >= 0 && def.windup && def.slashEnd
    if (swing) {
      swingT += dt
      const u = Math.min(1, swingT / SWING_SEC)
      if (u < 0.24) {
        lerpPose(pose, def.hip, def.windup, easeInOut(u / 0.24))
      } else if (u < 0.72) {
        lerpPose(pose, def.windup, def.slashEnd, easeOutCubic((u - 0.24) / 0.48))
      } else {
        lerpPose(pose, def.slashEnd, def.hip, easeInOut((u - 0.72) / 0.28))
      }
      if (u >= 1) swingT = -1
    } else {
      lerpPose(pose, def.hip, def.ads, adsT)
      if (reloadK > 0) {
        lerpPose(tmpPose, def.hip, def.reload, reloadK)
        pose.px = tmpPose.px
        pose.py = tmpPose.py
        pose.pz = tmpPose.pz
        pose.rx = tmpPose.rx
        pose.ry = tmpPose.ry
        pose.rz = tmpPose.rz
      }
    }

    // --- swap lowering
    if (switchT >= 0) {
      const k = switchPhase === 0
        ? easeInOut(Math.min(1, switchT / SWITCH_DOWN_SEC))
        : 1 - easeInOut(Math.min(1, switchT / SWITCH_UP_SEC))
      const low = entries[activeIndex].def.lowered
      pose.px += (low.pos[0] - pose.px) * k
      pose.py += (low.pos[1] - pose.py) * k
      pose.pz += (low.pos[2] - pose.pz) * k
      pose.rx += (low.rot[0] - pose.rx) * k
      pose.ry += (low.rot[1] - pose.ry) * k
      pose.rz += (low.rot[2] - pose.rz) * k
    }

    // --- look sway (weapon lags behind camera rotation)
    const dyaw = camera.rotation.y - lastYaw
    const dpitch = camera.rotation.x - lastPitch
    lastYaw = camera.rotation.y
    lastPitch = camera.rotation.x
    const swayLerp = 1 - Math.exp(-9 * dt)
    swayX += (Math.max(-0.08, Math.min(0.08, dyaw * 1.4)) - swayX) * swayLerp
    swayY += (Math.max(-0.08, Math.min(0.08, dpitch * 1.4)) - swayY) * swayLerp

    // --- movement bob
    let bobX = 0
    let bobY = 0
    if (ctx.sprinting) {
      bobPhase += dt * 11
      bobX = Math.sin(bobPhase) * 0.011
      bobY = Math.abs(Math.cos(bobPhase)) * 0.012
    } else if (ctx.moving) {
      bobPhase += dt * 7
      bobX = Math.sin(bobPhase) * 0.004
      bobY = Math.abs(Math.cos(bobPhase)) * 0.005
    }
    if (ctx.sliding) {
      bobY -= 0.03
      bobX += 0.02
    }

    // --- final transform (recoil from the shared analytic spring in screen_fx.js)
    const recoilZ = recoil ? recoil.offsetZ : 0
    const recoilPitch = recoil ? recoil.pitch : 0
    const recoilRoll = recoil ? recoil.roll : 0

    pivot.position.set(
      pose.px + bobX - swayX * 0.35,
      pose.py + bobY + swayY * 0.25,
      pose.pz + recoilZ
    )
    pivot.rotation.set(
      pose.rx + recoilPitch * 0.9 + swayY * 0.6,
      pose.ry - swayX * 0.9,
      pose.rz + recoilRoll * 0.8 - swayX * 0.35,
      'YXZ'
    )
  }

  function getMuzzleWorld(out) {
    const node = entries[activeIndex].muzzle
    node.getWorldPosition(out)
    return out
  }

  function getMuzzleNode() {
    return entries[activeIndex].muzzle
  }

  function getAuxWorld(out) {
    const node = entries[activeIndex].aux
    if (!node) return getMuzzleWorld(out)
    node.getWorldPosition(out)
    return out
  }

  function getEjectWorld(out) {
    const node = entries[activeIndex].eject
    if (!node) return getMuzzleWorld(out)
    node.getWorldPosition(out)
    return out
  }

  function getBladeBaseWorld(out) {
    const entry = entries[activeIndex]
    if (!entry.aux) return getMuzzleWorld(out)
    entry.aux.getWorldPosition(out)
    return out
  }

  function getBladeAxisWorld(out) {
    const entry = entries[activeIndex]
    entry.muzzle.getWorldPosition(_v)
    if (entry.aux) {
      entry.aux.getWorldPosition(out)
      out.subVectors(_v, out)
    } else {
      out.set(0, 0, -1)
    }
    if (out.lengthSq() < 1e-8) out.set(0, 0, -1)
    return out.normalize()
  }

  function dispose() {
    camera.remove(root)
    for (const entry of entries) {
      entry.model.traverse(node => {
        if (node.isMesh) {
          node.geometry?.dispose?.()
          const mats = Array.isArray(node.material) ? node.material : [node.material]
          for (const m of mats) m?.dispose?.()
        }
      })
    }
  }

  return {
    root,
    pivot,
    entries,
    setVisible(flag) {
      root.visible = Boolean(flag)
    },
    isVisible: () => root.visible,
    setWeapon,
    setWeaponImmediate,
    hasPendingSwitch: () => pendingIndex !== -1 || switchT >= 0,
    getWeaponIndex: () => activeIndex,
    setAds(flag) {
      adsTarget = flag ? 1 : 0
    },
    startReload,
    startMelee,
    isSwinging,
    swingProgress: () => (swingT >= 0 ? Math.min(1, swingT / SWING_SEC) : -1),
    update,
    getMuzzleWorld,
    getMuzzleNode,
    getAuxWorld,
    getEjectWorld,
    getBladeBaseWorld,
    getBladeAxisWorld,
    dispose
  }
}
