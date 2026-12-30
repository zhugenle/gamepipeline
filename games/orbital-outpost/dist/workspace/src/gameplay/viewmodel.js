/**
 * S06 · 第一人称视模（真实挂载主角手臂 + 三把武器联动）
 * ---------------------------------------------------------------------------
 * 复用 S04 已挂载的 camera/fp_viewmodel（含 fp_rail_rifle 与左右手臂网格），
 * 额外加载等离子霰弹炮与热能切割刃；手臂按各武器的 socket_grip_r / socket_grip_l 重新挂载，
 * 开火后坐 / 换弹 / 切枪 / 近战挥砍 / 瞄准 / 冲刺倾斜全部作用在 rig 上（手臂随动）。
 * 主角手臂资产：assets/models/hero/fp_arms_rig.glb（铁律：严禁只留悬空枪械）。
 */

import * as THREE from 'three'
import { createAssetLoader } from '../scene/asset_loader.js'
import { prepareFirstPersonViewmodel } from '../render/lookdev_setup.js'
import { WEAPONS } from './level_data.js'

const ARMS_ASSET = 'assets/models/hero/fp_arms_rig.glb'
const HAND_R = new THREE.Vector3(0.174, 0.167, -0.224)
const HAND_L = new THREE.Vector3(-0.173, 0.167, -0.224)
const ARM_EULER_R = new THREE.Euler(0.35, 0.22, 0.05)
const ARM_EULER_L = new THREE.Euler(0.3, -0.34, -0.05)

const BASE_POSE = [
  { pos: [0.19, -0.27, -0.66], rot: [0.02, 0.06, -0.04], scale: 1, adsZ: -0.42 },
  { pos: [0.2, -0.3, -0.62], rot: [0.02, 0.06, -0.04], scale: 0.86, adsZ: -0.5 },
  { pos: [0.24, -0.26, -0.5], rot: [0.2, 0.3, -0.32], scale: 1, adsZ: null }
]

/** 开镜：武器最高点必须落在准星下方的比例（相对半屏高），保证准星不被枪体遮挡 */
const ADS_TOP_LIMIT = 0.09
/** 贴近近裁面 / 相机后方的顶点在开镜时不可见，不参与机位推导 */
const ADS_NEAR_SKIP = 0.08

/**
 * 开镜机位推导：返回使「所有可见顶点都落在准星下方 limit 之下」的最高 holder.y。
 * 顶点换算到 holder 局部空间（root 已归零，holder.scale 为统一缩放），
 * 开镜时 holder 旋转归零，因此顶点深度 = -(adsZ + z * scale)。
 */
function measureAdsTop(root, adsZ, scale, tanHalf, limit) {
  root.updateWorldMatrix(true, true)
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert()
  const rel = new THREE.Matrix4()
  const v = new THREE.Vector3()
  let best = -Infinity
  root.traverse(n => {
    if (!n.isMesh || !n.geometry || !n.geometry.attributes.position) return
    rel.multiplyMatrices(inv, n.matrixWorld)
    const pos = n.geometry.attributes.position
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(rel)
      const depth = -(adsZ + v.z * scale)
      if (depth < ADS_NEAR_SKIP) continue
      const h = v.y * scale + limit * depth * tanHalf
      if (h > best) best = h
    }
  })
  return best
}

function splitArmsByX(mesh) {
  const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
  const names = Object.keys(src.attributes)
  const attrs = names.map(k => src.attributes[k])
  const P = src.attributes.position
  const buckets = { left: names.map(() => []), right: names.map(() => []) }
  for (let t = 0; t < P.count; t += 3) {
    const cx = (P.getX(t) + P.getX(t + 1) + P.getX(t + 2)) / 3
    const bucket = cx >= 0 ? buckets.right : buckets.left
    for (let i = 0; i < 3; i++) {
      names.forEach((k, ai) => {
        const a = attrs[ai]
        const base = (t + i) * a.itemSize
        for (let c = 0; c < a.itemSize; c++) bucket[ai].push(a.array[base + c])
      })
    }
  }
  const build = bucket => {
    const g = new THREE.BufferGeometry()
    names.forEach((k, ai) => g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(bucket[ai]), attrs[ai].itemSize)))
    return g
  }
  const out = { left: build(buckets.left), right: build(buckets.right) }
  src.dispose()
  return out
}

export async function createViewmodel({ camera }) {
  const vm = camera?.getObjectByName('fp_viewmodel')
  if (!vm) throw new Error('S06 视模初始化失败：camera/fp_viewmodel 未挂载')

  const loader = createAssetLoader()
  const rifleRoot = vm.getObjectByName('fp_rail_rifle')

  // ---- 手臂：优先复用 S04 已挂载的左右臂网格；缺失时回退加载 fp_arms_rig.glb
  let armR = null
  let armL = null
  const mounted = vm.children.filter(c => c.isMesh)
  for (const m of mounted) {
    m.geometry.computeBoundingBox()
    const bb = m.geometry.boundingBox
    if (bb.min.x >= -0.002) armR = m
    else if (bb.max.x <= 0.002) armL = m
  }
  if (!armR || !armL) {
    const arms = await loader.instantiateGlb(ARMS_ASSET)
    let mesh = null
    arms.root.traverse(n => { if (n.isMesh && !mesh) mesh = n })
    if (mesh) {
      const parts = splitArmsByX(mesh)
      armR = new THREE.Mesh(parts.right, mesh.material)
      armL = new THREE.Mesh(parts.left, mesh.material)
      vm.add(armR, armL)
    } else {
      console.warn('[S06] 主角手臂资产缺失：' + ARMS_ASSET)
    }
  }

  const pR = HAND_R.clone().applyEuler(ARM_EULER_R)
  const pL = HAND_L.clone().applyEuler(ARM_EULER_L)

  const rigs = []
  const holders = []
  const muzzleLocals = []
  const armPosR = []
  const armPosL = []
  const hasLeft = []
  const adsPoses = []
  const gripLocalsR = []
  const gripLocalsL = []

  const tmpV = new THREE.Vector3()

  async function buildRig(index, root) {
    const spec = WEAPONS[index]
    const pose = BASE_POSE[index]
    const rig = new THREE.Group()
    rig.name = 'fp_rig_' + spec.id
    const holder = new THREE.Group()
    holder.position.set(pose.pos[0], pose.pos[1], pose.pos[2])
    holder.rotation.set(pose.rot[0], pose.rot[1], pose.rot[2])
    holder.scale.setScalar(pose.scale)
    // 武器根节点可能已带机位变换（S04 步枪 (0.19,-0.27,-0.66)）或 GLB 场景根变换；
    // 统一归零后由 holder 承载机位，避免双重变换把枪推到镜头前
    root.position.set(0, 0, 0)
    root.rotation.set(0, 0, 0)
    root.scale.setScalar(1)
    holder.add(root)
    rig.add(holder)
    vm.add(rig)

    // 插槽坐标必须换算到武器根节点局部空间（root 可能已挂在相机下）
    root.updateWorldMatrix(true, true)
    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert()
    const sockets = {}
    root.traverse(n => {
      if (typeof n.name === 'string' && n.name.startsWith('socket_')) sockets[n.name] = n
    })
    const localOf = (name, fallback) => {
      const node = sockets[name]
      if (!node) return fallback.clone()
      node.updateWorldMatrix(true, false)
      return tmpV.setFromMatrixPosition(node.matrixWorld).applyMatrix4(rootInv).clone()
    }
    const muzzle = localOf(spec.muzzleSocket, new THREE.Vector3(0, 0.15, -0.4))
    const gripR = localOf('socket_grip_r', new THREE.Vector3(0, 0.06, 0.2))
    const gripL = sockets.socket_grip_l ? localOf('socket_grip_l', new THREE.Vector3(0, 0.06, -0.1)) : null

    holder.updateMatrix()
    const posR = gripR.clone().applyMatrix4(holder.matrix).sub(pR)
    const posL = gripL ? gripL.clone().applyMatrix4(holder.matrix).sub(pL) : null

    // ---- 开镜机位：枪口轴线居中 + 枪体最高点压在准星下方（按实测几何推导，不用手调常量）
    let adsPose = null
    if (pose.adsZ !== null && pose.adsZ !== undefined) {
      const tanHalf = Math.tan(THREE.MathUtils.degToRad((spec.adsFov || 60) * 0.5))
      const top = measureAdsTop(root, pose.adsZ, pose.scale, tanHalf, ADS_TOP_LIMIT)
      if (Number.isFinite(top)) adsPose = [-muzzle.x * pose.scale, -top, pose.adsZ]
      else console.warn('[S06] 开镜机位推导失败：' + spec.id)
    }

    rigs[index] = rig
    holders[index] = holder
    muzzleLocals[index] = muzzle
    armPosR[index] = posR
    armPosL[index] = posL
    hasLeft[index] = Boolean(posL)
    adsPoses[index] = adsPose
    gripLocalsR[index] = gripR
    gripLocalsL[index] = gripL
    rig.visible = false
    prepareFirstPersonViewmodel(rig)
    return rig
  }

  if (rifleRoot) await buildRig(0, rifleRoot)
  else console.warn('[S06] fp_rail_rifle 缺失，视模仅加载副武器与近战武器')

  const extra = await Promise.all([
    loader.instantiateGlb(WEAPONS[1].asset).catch(() => null),
    loader.instantiateGlb(WEAPONS[2].asset).catch(() => null)
  ])
  for (let i = 0; i < 2; i++) {
    if (!extra[i]) continue
    extra[i].root.name = 'fp_' + WEAPONS[i + 1].id
    await buildRig(i + 1, extra[i].root)
  }

  // ---- 深度压缩：视模永远画在最前，避免穿墙
  const applyDepth = mesh => {
    mesh.onBeforeRender = renderer => {
      const ctx = renderer?.getContext?.()
      if (ctx) ctx.depthRange(0, 0.08)
    }
    mesh.onAfterRender = renderer => {
      const ctx = renderer?.getContext?.()
      if (ctx) ctx.depthRange(0, 1)
    }
  }
  vm.traverse(n => { if (n.isMesh) applyDepth(n) })

  // ---- 电容辉光管（S04 挂在步枪上的三根发光管）
  let tubeMat = null
  if (rifleRoot) {
    rifleRoot.traverse(n => {
      if (n.isMesh && n.material && n.material.isMeshBasicMaterial && !tubeMat) tubeMat = n.material
    })
  }
  let lastPips = -1

  let activeIndex = 0
  let clock = 0
  let swayX = 0
  let swayY = 0
  let bobPhase = 0
  let sprintBlend = 0
  let slideBlend = 0
  let lastYaw = 0
  let lastPitch = 0

  function mountArms(index) {
    if (armR) {
      rigs[index].add(armR)
      armR.position.copy(armPosR[index])
      armR.rotation.copy(ARM_EULER_R)
      armR.visible = true
    }
    if (armL) {
      if (hasLeft[index]) {
        rigs[index].add(armL)
        armL.position.copy(armPosL[index])
        armL.rotation.copy(ARM_EULER_L)
        armL.visible = true
      } else {
        armL.visible = false
      }
    }
  }

  function setWeapon(index) {
    const next = Math.max(0, Math.min(rigs.length - 1, index | 0))
    if (!rigs[next]) return false
    for (let i = 0; i < rigs.length; i++) if (rigs[i]) rigs[i].visible = i === next
    activeIndex = next
    mountArms(next)
    return true
  }
  setWeapon(0)

  const state = {
    ads: 0,
    reloading: false,
    reloadPct: 0,
    switchPct: 1,
    meleePct: 0,
    meleeHeavy: false,
    sprinting: false,
    sliding: false,
    speed: 0,
    grounded: true,
    recoilPitch: 0,
    recoilRoll: 0,
    recoilZ: 0,
    charge: 0
  }

  function update(dt, yaw, pitch) {
    clock += dt
    const s = state
    const pose = BASE_POSE[activeIndex]
    const rig = rigs[activeIndex]
    if (!rig) return

    const dYaw = yaw - lastYaw
    const dPitch = pitch - lastPitch
    lastYaw = yaw
    lastPitch = pitch
    const k = Math.min(1, dt * 10)
    swayX += (Math.max(-0.03, Math.min(0.03, dYaw * 0.35)) - swayX) * k
    swayY += (Math.max(-0.03, Math.min(0.03, -dPitch * 0.35)) - swayY) * k

    const amp = s.grounded ? Math.min(1, s.speed / 8) * (1 - s.ads * 0.85) : 0
    bobPhase += dt * (5.5 + s.speed * 0.85)
    const bobX = Math.sin(bobPhase) * 0.011 * amp
    const bobY = Math.cos(bobPhase * 2) * 0.009 * amp

    sprintBlend += ((s.sprinting ? 1 : 0) - sprintBlend) * Math.min(1, dt * 9)
    slideBlend += ((s.sliding ? 1 : 0) - slideBlend) * Math.min(1, dt * 12)

    // 开镜位移 / 旋转抵消必须作用在 holder 上：rig 只承载动画偏移，
    // 若把开镜偏移加在 rig 上，rig 的抵消旋转会把 holder 的机位一起转偏（实测偏右 5cm）。
    const adsTarget = adsPoses[activeIndex]
    const ads = adsTarget ? s.ads : 0
    let px = 0
    let py = 0
    let pz = 0
    let rx = 0
    let ry = 0
    let rz = 0
    px += bobX + swayX * (1 - ads * 0.7)
    py += bobY + swayY * (1 - ads * 0.7)
    ry += swayX * 1.6 * (1 - ads * 0.6)
    rx += swayY * 1.6 * (1 - ads * 0.6)

    // 呼吸
    py += Math.sin(clock * 1.7) * 0.0025
    rx += Math.sin(clock * 1.3 + 0.6) * 0.004

    // 后坐
    rx += s.recoilPitch * 1.2
    rz += s.recoilRoll * 1.2
    pz += s.recoilZ * 0.9
    py += s.recoilPitch * 0.12

    // 冲刺 / 滑铲
    ry += 0.3 * sprintBlend
    rx -= 0.13 * sprintBlend
    px -= 0.05 * sprintBlend
    rz += 0.2 * slideBlend
    py -= 0.035 * slideBlend

    // 蓄力
    if (s.charge > 0) {
      pz += 0.028 * s.charge
      px += Math.sin(clock * 61) * 0.0018 * s.charge
      py += Math.cos(clock * 53) * 0.0018 * s.charge
    }

    // 换弹
    if (s.reloading) {
      const a = Math.sin(Math.PI * Math.min(1, Math.max(0, s.reloadPct)))
      py -= 0.15 * a
      rx += 0.55 * a
      rz += 0.28 * a
    }

    // 切枪
    if (s.switchPct < 1) {
      const sw = 1 - s.switchPct
      py -= 0.34 * sw
      rx -= 0.75 * sw
    }

    // 近战挥砍
    if (s.meleePct > 0) {
      const p = Math.min(1, s.meleePct)
      const a = Math.sin(p * Math.PI)
      ry += (0.95 - 1.95 * p) * a
      rz += 0.55 * a
      px -= 0.2 * a
      pz -= 0.24 * a
      py += 0.05 * a
      if (s.meleeHeavy) rx += 0.35 * a
    }

    rig.position.set(px, py, pz)
    rig.rotation.set(rx, ry, rz)

    const holder = holders[activeIndex]
    if (holder && adsTarget) {
      holder.position.set(
        pose.pos[0] + (adsTarget[0] - pose.pos[0]) * ads,
        pose.pos[1] + (adsTarget[1] - pose.pos[1]) * ads,
        pose.pos[2] + (adsTarget[2] - pose.pos[2]) * ads
      )
      holder.rotation.set(pose.rot[0] * (1 - ads), pose.rot[1] * (1 - ads), pose.rot[2] * (1 - ads))
      // 手臂挂在 rig 上，必须每帧跟随 holder 机位，否则开镜时双手会脱离握把
      holder.updateMatrix()
      if (armR) {
        armR.position.copy(gripLocalsR[activeIndex]).applyMatrix4(holder.matrix).sub(pR)
        armR.rotation.set(
          ARM_EULER_R.x - pose.rot[0] * ads,
          ARM_EULER_R.y - pose.rot[1] * ads,
          ARM_EULER_R.z - pose.rot[2] * ads
        )
      }
      if (armL && hasLeft[activeIndex]) {
        armL.position.copy(gripLocalsL[activeIndex]).applyMatrix4(holder.matrix).sub(pL)
        armL.rotation.set(
          ARM_EULER_L.x - pose.rot[0] * ads,
          ARM_EULER_L.y - pose.rot[1] * ads,
          ARM_EULER_L.z - pose.rot[2] * ads
        )
      }
    }
  }

  return {
    root: vm,
    state,
    update,
    setWeapon,
    getActiveIndex: () => activeIndex,
    hasWeapon: index => Boolean(rigs[index]),
    setVisible(flag) { vm.visible = Boolean(flag) },
    /** 枪口世界坐标（需在 camera.updateMatrixWorld 之后调用） */
    getMuzzleWorld(out) {
      const holder = holders[activeIndex]
      if (!holder) return out.copy(camera.position)
      return out.copy(muzzleLocals[activeIndex]).applyMatrix4(holder.matrixWorld)
    },
    getMuzzleQuat(out) {
      const holder = holders[activeIndex]
      if (!holder) return out.copy(camera.quaternion)
      return holder.getWorldQuaternion(out)
    },
    setCapacitor(pips, max) {
      if (!tubeMat) return
      const key = pips * 10 + max
      if (key === lastPips) return
      lastPips = key
      const k = 0.35 + 0.65 * (max > 0 ? pips / max : 0)
      tubeMat.color.setRGB(0.55 * k, 1.6 * k, 1.8 * k)
    },
    dispose() {
      for (const rig of rigs) if (rig) vm.remove(rig)
    }
  }
}
