/**
 * S06 真实战斗上下文 Harness（连拍 / QA / 手动验证共用）
 *
 * 职责（只为「特效在真实战斗语境里被验证」服务，S08 接入真实玩法后由 weapon_system 接管）：
 * - 挂载真实 S03 武器 viewmodel（weapon_primary / weapon_secondary / weapon_melee GLB + socket 挂点）
 * - 相机瞄准真实敌人弱点（主武器 → Boss 胸腔核心；副武器 → 东侧哨兵护盾；近战 → 临时摆位到平台近前的猎犬）
 * - QA 触发钩子：triggerTestShot / triggerTestSkill（连拍脚本与 run-browser-qa.py --scenario combat 共用）
 * - 抓拍时钟（capture clock）：QA 触发后把 VFX / 屏幕层时钟同步快进到英雄时刻并**按帧计数定格**，
 *   随后按真实时间定步长追赶（1/120 s）。这样 page.screenshot() 无论延迟多少都拍到确定的战斗瞬间，
 *   p05 / p06（衰减 / 零残留）也不会因低帧率停在同一帧；审计中以 capture 字段披露
 * - viewmodel 近场点光钳制：S04 控制台辉光 PointLight 距眼位仅 0.3m，抛光金属 viewmodel 会被直照过曝。
 *   这里只在 viewmodel 材质的点光循环里加软上限（不改 S04 场景、不加灯、不触发 NUM_POINT_LIGHTS 重编译）
 * - HUD 帧补丁：在 mock.update() 之后、hud.updateHud() 之前把武器 / 弹药 / 命中 / 技能冷却同步为真实战斗状态
 *
 * 铁律：零 view.update、零 renderer.render、每帧唯一一次 view.render(timestampMs/1000)（由 main.js 负责）。
 */

import * as THREE from 'three'
import { createAssetLoader } from '../scene/asset_loader.js'
import { prepareFirstPersonViewmodel } from '../render/lookdev_setup.js'

const WEAPON_IDS = ['weapon_primary', 'weapon_secondary', 'weapon_melee']

const HUD_NAMES = {
  weapon_primary: 'MK-7 BALLAST',
  weapon_secondary: 'LP-9',
  weapon_melee: 'MELT-CUT'
}

const AMMO = {
  weapon_primary: { mag: 30, reserve: 120, rpm: 660 },
  weapon_secondary: { mag: 6, reserve: 24, rpm: 90 },
  weapon_melee: { mag: 0, reserve: 0, rpm: 110 }
}

/** 相机基础视场（与 screen_fx / lookdev_preset 一致） */
const BASE_FOV = 78

/**
 * viewmodel 相机空间摆位（武器正面朝 -Z，底面 y=0）
 * - pos 向右下外移，让枪口远离屏幕中心、给弹道飞行窗留出画面
 * - zoom：副武器 LP-9 开镜变焦（fov 78 → 57.7），让 23m 外的哨兵护盾可读
 */
const VIEWMODEL_POSE = {
  weapon_primary: { pos: [0.36, -0.4, -0.86], euler: [0.0, 0.045, 0.0], zoom: 1.0 },
  weapon_secondary: { pos: [0.34, -0.4, -1.02], euler: [0.0, 0.04, 0.0], zoom: 0.74 },
  weapon_melee: { pos: [0.3, -0.3, -0.56], dir: [-0.34, 0.56, -0.75], zoom: 1.0 }
}

/** 近战挥砍关键帧（刀身方向由 setFromUnitVectors 从模型 -Z 映射） */
const MELEE_SWING = {
  start: { pos: [0.4, -0.08, -0.52], dir: [0.5, 0.72, -0.48] },
  end: { pos: [-0.1, -0.38, -0.66], dir: [-0.66, -0.36, -0.66] },
  duration: 0.3,
  recover: 0.24
}

const SWITCH_SEC = 0.2
const SKILL_CD = 16

/**
 * 英雄帧时刻（VFX / 屏幕层模拟时间，秒）与定格帧数
 * - minFrames：触发后至少渲染多少帧英雄帧再放行（低帧率抓拍环境下等价于更长的真实时间，
 *   60fps 实时 QA 下仅 2~3 帧，不会拖慢 run-browser-qa.py --scenario combat 的帧时间测量）
 */
const HERO = {
  primary: 0.13,
  secondary: 0.15,
  melee: 0.13,
  skill: 0.22,
  holdMs: { primary: 400, secondary: 400, melee: 400, skill: 300 },
  minFrames: { primary: 3, secondary: 3, melee: 3, skill: 2 }
}

/**
 * 实时连发判定（run-browser-qa.py --scenario combat：每 12 帧开火 / 每 45 帧放技能，全程不切武器）：
 * 触发间隔 < BURST_GAP_MS 且期间未切武器 → 进入「实时会话」（LIVE_SESSION_MS 内所有触发都不快进、不定格），
 * 让帧时间测量反映真实战斗；连拍脚本每次触发前都会切武器（Digit1/2/3），因此始终走英雄帧定格路径。
 */
const BURST_GAP_MS = 450
const LIVE_SESSION_MS = 3000


/** 抓拍时钟：定步长追赶 + 单帧上限 + 最长有效期 */
const QA_STEP = 1 / 120
const QA_MAX_STEPS_PER_FRAME = 60
const QA_CLOCK_MAX_MS = 8000

/** viewmodel 点光辐照软上限（three 点光 color 在 BRDF 之前的上限，钳制近场过曝） */
const VM_LIGHT_CEILING = 1.5

/** 厂房短路点（level_fx.js 金属火星源）→ 暴击电弧链的跳点 */
const CHAIN_NODE = new THREE.Vector3(-11.6, 1.47, 2.9)

function easeOutCubic(t) {
  const k = 1 - Math.min(1, Math.max(0, t))
  return 1 - k * k * k
}

function easeInOut(t) {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}

export async function createCombatHarness({
  scene,
  camera,
  level,
  vfx,
  screenFx,
  platformFloorY = 4.5,
  eye = [0, 6.2, 20.5],
  chainNode = CHAIN_NODE
} = {}) {
  if (!scene || !camera || !level || !vfx || !screenFx) {
    throw new Error('createCombatHarness requires { scene, camera, level, vfx, screenFx }')
  }
  if (!camera.parent) scene.add(camera)

  function makeProbe(parent, worldPos) {
    const node = new THREE.Object3D()
    node.name = 's06::blade_probe'
    parent.updateWorldMatrix(true, false)
    node.position.copy(parent.worldToLocal(worldPos.clone()))
    parent.add(node)
    return node
  }

  const loader = createAssetLoader()
  const rig = new THREE.Group()
  rig.name = 's06::viewmodel_rig'
  rig.visible = false
  camera.add(rig)
  if (level?.foundation?.localProbe?.exclude) level.foundation.localProbe.exclude.push(rig)

  const weapons = []
  for (let i = 0; i < WEAPON_IDS.length; i++) {
    const id = WEAPON_IDS[i]
    const { root: model, sockets } = await loader.instantiateGlb('assets/models/hero/' + id + '.glb')
    const slot = new THREE.Group()
    slot.name = 's06::viewmodel_slot::' + id
    const holder = new THREE.Group()
    holder.name = 's06::viewmodel_holder::' + id
    holder.add(model)
    slot.add(holder)
    rig.add(slot)
    prepareFirstPersonViewmodel(slot)

    const pose = VIEWMODEL_POSE[id]
    holder.position.fromArray(pose.pos)
    if (pose.euler) {
      holder.rotation.set(pose.euler[0], pose.euler[1], pose.euler[2])
    } else {
      holder.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 0, -1),
        new THREE.Vector3().fromArray(pose.dir).normalize()
      )
    }
    holder.updateWorldMatrix(true, true)

    const muzzleNode = sockets.socket_muzzle || model
    const ejectNode = sockets.socket_eject || muzzleNode
    const bladeBaseNode = sockets.socket_blade_base || model
    const bladeTipNode = sockets.socket_blade_tip || model

    // 刀光余辉探针：只采样刀身外段（38% → 100%），避免整条刀身宽度的光带横贯画面
    const probeA = new THREE.Vector3()
    const probeB = new THREE.Vector3()
    bladeBaseNode.getWorldPosition(probeA)
    bladeTipNode.getWorldPosition(probeB)
    const trailHiltNode = makeProbe(holder, probeA.lerp(probeB, 0.38))
    const trailTipNode = makeProbe(holder, probeB)

    weapons.push({
      id,
      slot,
      holder,
      model,
      sockets,
      muzzleNode,
      ejectNode,
      bladeBaseNode,
      bladeTipNode,
      trailHiltNode,
      trailTipNode,
      zoom: pose.zoom ?? 1,
      basePos: holder.position.clone(),
      baseQuat: holder.quaternion.clone()
    })
  }

  // 近战挥砍姿态（相机空间）
  const swingStartPos = new THREE.Vector3().fromArray(MELEE_SWING.start.pos)
  const swingEndPos = new THREE.Vector3().fromArray(MELEE_SWING.end.pos)
  const swingStartQuat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3().fromArray(MELEE_SWING.start.dir).normalize()
  )
  const swingEndQuat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3().fromArray(MELEE_SWING.end.dir).normalize()
  )

  /* ── 目标解析（真实 S04 演员） ── */
  const actors = level.actors || null
  const bossCore = actors?.getObjectByName?.('actor::boss_core') || null
  const sentinel = actors?.getObjectByName?.('actor::sentinel_east') || null
  const hound = actors?.getObjectByName?.('actor::hound_gallery') || null

  const eyePos = new THREE.Vector3().fromArray(eye)
  const primaryTarget = new THREE.Vector3()
  const secondaryTarget = new THREE.Vector3()
  const shieldCenter = new THREE.Vector3()
  const meleeTarget = new THREE.Vector3()
  const aimCurrent = new THREE.Vector3()
  const aimGoal = new THREE.Vector3()
  const skillPos = new THREE.Vector3()

  if (bossCore) bossCore.getWorldPosition(primaryTarget)
  else primaryTarget.set(0, 3.4, 5)

  if (sentinel) {
    // 哨兵正面朝 -Z（rotY=2.05 → 面向控制平台），护盾中心取其正前方
    const front = new THREE.Vector3(0, 0, -1).transformDirection(sentinel.matrixWorld)
    sentinel.getWorldPosition(secondaryTarget)
    shieldCenter.copy(secondaryTarget).addScaledVector(front, 0.95)
    shieldCenter.y += 1.35
    secondaryTarget.copy(shieldCenter)
  } else {
    secondaryTarget.set(14.6, 4.95, 4.4)
    shieldCenter.copy(secondaryTarget)
  }

  /* ── 近战：把猎犬临时摆到平台近前（换枪即复位） ── */
  const houndSaved = hound
    ? { position: hound.position.clone(), quaternion: hound.quaternion.clone(), scale: hound.scale.clone() }
    : null
  const houndBox = new THREE.Box3()
  const houndSize = new THREE.Vector3()
  const houndCenter = new THREE.Vector3()
  let meleeEngaged = false
  const MELEE_SPOT = new THREE.Vector3(0.75, platformFloorY, 18.7)

  function engageMeleeTarget() {
    if (!hound || meleeEngaged) return
    hound.updateWorldMatrix(true, true)
    houndBox.setFromObject(hound)
    houndBox.getSize(houndSize)
    houndBox.getCenter(houndCenter)
    const minYOffset = houndBox.min.y - hound.position.y
    const cxOffset = houndCenter.x - hound.position.x
    const czOffset = houndCenter.z - hound.position.z
    hound.position.set(
      MELEE_SPOT.x - cxOffset,
      platformFloorY - minYOffset,
      MELEE_SPOT.z - czOffset
    )
    hound.rotation.set(0, Math.PI - 0.32, 0)
    hound.updateWorldMatrix(true, true)
    houndBox.setFromObject(hound)
    houndBox.getCenter(meleeTarget)
    meleeTarget.y += houndSize.y * 0.12
    meleeEngaged = true
  }

  function releaseMeleeTarget() {
    if (!hound || !meleeEngaged || !houndSaved) return
    hound.position.copy(houndSaved.position)
    hound.quaternion.copy(houndSaved.quaternion)
    hound.scale.copy(houndSaved.scale)
    hound.updateWorldMatrix(true, true)
    meleeEngaged = false
  }

  /* ── 状态 ── */
  let activeIdx = 0
  let prevIdx = 0
  let switchT = 1
  let active = false
  let playerMode = false
  const ammo = WEAPON_IDS.map(id => AMMO[id].mag)
  const reserve = WEAPON_IDS.map(id => AMMO[id].reserve)
  let skillCd = 0
  let hitTimer = 0
  let critTimer = 0
  let pendingHit = null
  const burst = { remaining: 0, timer: 0, interval: 60 / AMMO.weapon_primary.rpm }
  const swing = { active: false, t: 0, recovering: false }
  let qa = null
  let lastHero = null
  let shotsFired = 0
  let lightGuard = { installed: 0, supported: false, ceiling: VM_LIGHT_CEILING }

  /* ── 草稿 ── */
  const _ray = new THREE.Raycaster()
  const _dir = new THREE.Vector3()
  const _nrm = new THREE.Vector3()
  const _nm = new THREE.Matrix3()
  const _muzzle = new THREE.Vector3()
  const _eject = new THREE.Vector3()
  const _hitPoint = new THREE.Vector3()
  const _bladeBase = new THREE.Vector3()
  const _bladeTip = new THREE.Vector3()
  const _tmp = new THREE.Vector3()
  const _up = new THREE.Vector3(0, 1, 0)
  const raycastTargets = []
  if (Array.isArray(level.shootableMeshes)) raycastTargets.push(...level.shootableMeshes)
  if (actors) raycastTargets.push(actors)

  // 真实射线命中缓存：相机与瞄准点静止时复用（避免每发都对 47 个 GLB 做全场景射线）
  const hitCache = {
    id: '',
    aim: new THREE.Vector3(1e9, 0, 0),
    point: new THREE.Vector3(),
    normal: new THREE.Vector3(0, 0, 1),
    obj: null
  }

  function activeWeaponId() {
    return WEAPON_IDS[activeIdx]
  }

  function resolveAimGoal() {
    const id = activeWeaponId()
    if (id === 'weapon_secondary') aimGoal.copy(secondaryTarget)
    else if (id === 'weapon_melee') aimGoal.copy(meleeTarget)
    else aimGoal.copy(primaryTarget)
  }

  function resolveHit(id) {
    if (hitCache.id === id && hitCache.aim.distanceToSquared(aimGoal) < 1e-6) return hitCache
    // 射线从眼位指向瞄准目标（不含相机抖动），命中点稳定可缓存；换枪 / 激活时预解析，首发不再卡 1s+
    _dir.subVectors(aimGoal, eyePos).normalize()
    _ray.set(eyePos, _dir)
    _ray.far = 140
    const hits = _ray.intersectObjects(raycastTargets, true)
    if (hits.length > 0) {
      hitCache.point.copy(hits[0].point)
      hitCache.obj = hits[0].object
      if (hits[0].face) {
        _nm.getNormalMatrix(hits[0].object.matrixWorld)
        hitCache.normal.copy(hits[0].face.normal).applyMatrix3(_nm).normalize()
        if (hitCache.normal.dot(_dir) > 0) hitCache.normal.negate()
      } else {
        hitCache.normal.copy(_dir).negate()
      }
    } else {
      hitCache.point.copy(aimCurrent)
      hitCache.normal.copy(_dir).negate()
      hitCache.obj = null
    }
    hitCache.id = id
    hitCache.aim.copy(aimGoal)
    return hitCache
  }

  /* ── 相机 + viewmodel 姿态 ── */
  function applyRigPose() {
    const k = easeOutCubic(switchT)
    for (let i = 0; i < weapons.length; i++) {
      const w = weapons[i]
      const isActive = i === activeIdx
      const isPrev = i === prevIdx && switchT < 0.5
      w.slot.visible = isActive || isPrev
      if (!w.slot.visible) continue
      const out = isActive ? 1 - k : switchT * 2
      w.slot.position.set(0, -out * 0.3, 0)
      w.slot.rotation.set(out * 0.55, 0, 0)
    }

    const melee = weapons[2]
    if (swing.active || swing.recovering) {
      if (swing.recovering) {
        const r = easeInOut(swing.t)
        melee.holder.position.lerpVectors(swingEndPos, melee.basePos, r)
        melee.holder.quaternion.slerpQuaternions(swingEndQuat, melee.baseQuat, r)
      } else {
        const s = easeInOut(swing.t)
        melee.holder.position.lerpVectors(swingStartPos, swingEndPos, s)
        melee.holder.quaternion.slerpQuaternions(swingStartQuat, swingEndQuat, s)
      }
    } else {
      melee.holder.position.copy(melee.basePos)
      melee.holder.quaternion.copy(melee.baseQuat)
    }
  }

  function applyCamera(feedback) {
    if (playerMode) {
      // S08 玩家真实操控：相机位姿 / FOV 由 player_controller 接管，这里只保留 viewmodel 后坐
      if (feedback?.weaponRecoil) {
        const rr = feedback.weaponRecoil
        rig.position.set(0, 0, rr.offsetZ || 0)
        rig.rotation.set(rr.pitch || 0, 0, rr.roll || 0)
      }
      camera.updateMatrixWorld(true)
      return
    }
    camera.position.copy(eyePos)
    camera.up.copy(_up)
    camera.lookAt(aimCurrent)
    if (feedback?.cameraOffset) {
      const o = feedback.cameraOffset
      camera.translateX(o.posX || 0)
      camera.translateY(o.posY || 0)
      camera.translateZ(o.posZ || 0)
      camera.rotateX(o.pitch || 0)
      camera.rotateY(o.yaw || 0)
      camera.rotateZ(o.roll || 0)
    }
    // 副武器开镜变焦：屏幕层仍按 baseFov 投影（瞄准点恒在画面中心，冲击波 / 色散中心不受影响）
    const zoom = weapons[activeIdx]?.zoom ?? 1
    const fov = (feedback?.cameraOffset?.fov ?? BASE_FOV) * zoom
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    if (feedback?.weaponRecoil) {
      const r = feedback.weaponRecoil
      rig.position.set(0, 0, r.offsetZ || 0)
      rig.rotation.set(r.pitch || 0, 0, r.roll || 0)
    }
    camera.updateMatrixWorld(true)
  }

  /* ── 开火 ── */
  function fireShot() {
    const w = weapons[activeIdx]
    const id = w.id
    w.muzzleNode.getWorldPosition(_muzzle)
    w.ejectNode.getWorldPosition(_eject)

    const hit = resolveHit(id)
    _hitPoint.copy(hit.point)
    _nrm.copy(hit.normal)
    const hitObj = hit.obj

    const actorId = hitObj?.userData?.actor || null
    const isEnemy = Boolean(actorId)
    const isCore = hitObj?.name === 'actor::boss_core' || actorId === 'boss_warden'
    const surface = isEnemy ? (id === 'weapon_secondary' ? 'shield' : 'metal') : (hitObj?.userData?.surface || 'metal')
    const crit = id === 'weapon_secondary' ? true : isCore
    const chainTo = id === 'weapon_primary' && crit ? chainNode : null
    const dist = Math.max(0.5, _hitPoint.distanceTo(_muzzle))
    const speed = id === 'weapon_secondary' ? 0 : 190
    const delay = id === 'weapon_secondary' ? 0.085 : dist / speed

    vfx.onWeaponFire({
      weaponId: id,
      muzzlePos: _muzzle,
      muzzleQuat: camera.quaternion,
      targetPos: _hitPoint,
      targetNormal: _nrm,
      recoil: { kickZ: id === 'weapon_secondary' ? 0.085 : 0.05, kickPitch: id === 'weapon_secondary' ? 0.07 : 0.042, kickRoll: id === 'weapon_secondary' ? 0.02 : 0.014 },
      surface,
      crit,
      chainTo,
      shieldCenter: id === 'weapon_secondary' ? shieldCenter : null,
      decal: !isEnemy,
      ejectPos: _eject,
      floorY: platformFloorY
    })

    if (ammo[activeIdx] > 0) ammo[activeIdx] -= 1
    shotsFired += 1
    pendingHit = { delay, crit }
    return true
  }

  function fireMelee() {
    const w = weapons[2]
    // 等离子割炬取挥砍中点姿态（刀身经过该处的时刻与割炬寿命重叠）
    w.holder.position.lerpVectors(swingStartPos, swingEndPos, 0.5)
    w.holder.quaternion.slerpQuaternions(swingStartQuat, swingEndQuat, 0.5)
    w.holder.updateWorldMatrix(true, true)
    w.bladeBaseNode.getWorldPosition(_bladeBase)
    w.bladeTipNode.getWorldPosition(_bladeTip)
    w.holder.position.copy(swingStartPos)
    w.holder.quaternion.copy(swingStartQuat)
    w.holder.updateWorldMatrix(true, true)

    _dir.subVectors(meleeTarget, camera.position).normalize()
    _nrm.copy(_dir).negate()
    swing.active = true
    swing.recovering = false
    swing.t = 0

    vfx.onMeleeSlash({
      origin: camera.position,
      quaternion: camera.quaternion,
      hit: true,
      hitPoint: meleeTarget,
      hitNormal: _nrm,
      hitDirection: _tmp.set(-0.55, -0.45, -0.7).applyQuaternion(camera.quaternion).normalize(),
      bladeBase: _bladeBase,
      bladeTip: _bladeTip,
      bladeBaseNode: w.trailHiltNode,
      bladeTipNode: w.trailTipNode,
      floorY: platformFloorY
    })
    hitTimer = 0.2
    critTimer = 0.24
    shotsFired += 1
    return true
  }

  /* ── 逐帧推进（姿态 / 相机 / 连发 / 命中计时 / 引导激光） ── */
  function advance(feedback, simDt, rawDt) {
    if (switchT < 1) switchT = Math.min(1, switchT + rawDt / SWITCH_SEC)
    if (!playerMode) aimCurrent.lerp(aimGoal, 1 - Math.exp(-18 * rawDt))

    if (swing.active) {
      swing.t += simDt / MELEE_SWING.duration
      if (swing.t >= 1) {
        swing.active = false
        swing.recovering = true
        swing.t = 0
      }
    } else if (swing.recovering) {
      swing.t += simDt / MELEE_SWING.recover
      if (swing.t >= 1) {
        swing.recovering = false
        swing.t = 0
      }
    }

    applyRigPose()
    applyCamera(feedback)

    if (!playerMode && burst.remaining > 0) {
      burst.timer -= simDt
      while (burst.remaining > 0 && burst.timer <= 0) {
        fireShot()
        burst.remaining -= 1
        burst.timer += burst.interval
      }
    }

    if (!playerMode && pendingHit) {
      pendingHit.delay -= simDt
      if (pendingHit.delay <= 0) {
        hitTimer = 0.18
        critTimer = pendingHit.crit ? 0.22 : 0
        pendingHit = null
      }
    }
    hitTimer = Math.max(0, hitTimer - simDt)
    critTimer = Math.max(0, critTimer - simDt)
    skillCd = Math.max(0, skillCd - simDt)

    if (!playerMode) {
      if (activeWeaponId() === 'weapon_secondary') {
        weapons[1].muzzleNode.getWorldPosition(_muzzle)
        vfx.setGuideLaser({ origin: _muzzle, target: aimCurrent, color: '#7ff3ff', gain: 4.5 })
      } else {
        vfx.setGuideLaser({ enabled: false })
      }
    }
  }

  /** 同步快进：定步长推进屏幕层 → 姿态 → VFX 世界，直到模拟时间达标（顿帧期间自动多走几步） */
  function fastForward(simSeconds) {
    const dt = 1 / 120
    let acc = 0
    let guard = 0
    while (acc < simSeconds && guard < 3600) {
      const fb = screenFx.step(dt)
      advance(fb, fb.simDt, dt)
      vfx.update(fb.simDt, fb.realDt)
      acc += fb.simDt
      guard += 1
    }
    return acc
  }

  /** 英雄帧定格：先同步快进到英雄时刻，再按「时间 + 帧数」双门限冻结 */
  function beginHold(simTarget, holdMs, minFrames) {
    const reached = fastForward(simTarget)
    qa = { real: 0, holdReal: 0, frames: 0, holdMs, minFrames, clock: 0, simReached: Number(reached.toFixed(4)) }
    lastHero = { simReached: qa.simReached, holdMs, minFrames }
    return qa
  }

  /**
   * 每帧调用一次（main.js）：返回屏幕层时间倍率。
   * 抓拍时钟生效期间恒返回 0 —— 屏幕层不再按 rawDt 推进，模拟时间完全由 update() 内的定步长追赶驱动，
   * 因此截图时刻对应的战斗状态是确定的（与帧率无关）。
   */
  function computeTimeScale(rawDt) {
    if (playerMode || !qa) return 1
    const ms = rawDt * 1000
    qa.real += ms
    qa.frames += 1
    if (qa.frames <= qa.minFrames || qa.real < qa.holdMs) {
      qa.holdReal += ms
      return 0
    }
    if (qa.real > QA_CLOCK_MAX_MS) {
      qa = null
      return 1
    }
    return 0
  }

  /* ── 对外动作 ── */
  function setWeapon(idx) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= weapons.length) return false
    switchedSinceLastTrigger = true
    if (idx === activeIdx) return true
    prevIdx = activeIdx
    activeIdx = idx
    switchT = 0
    burst.remaining = 0
    pendingHit = null
    swing.active = false
    swing.recovering = false
    qa = null
    if (!playerMode) {
      if (WEAPON_IDS[idx] === 'weapon_melee') engageMeleeTarget()
      else releaseMeleeTarget()
      resolveAimGoal()
      if (WEAPON_IDS[idx] !== 'weapon_melee') resolveHit(WEAPON_IDS[idx])
    }
    return true
  }

  function setActive(flag) {
    active = Boolean(flag)
    rig.visible = active
    if (flag) {
      lastTriggerMs = -1e9
      liveUntilMs = -1e9
      switchedSinceLastTrigger = false
    }
    if (!active) {
      if (!playerMode) releaseMeleeTarget()
      qa = null
      vfx.setGuideLaser({ enabled: false })
    } else if (!playerMode) {
      resolveAimGoal()
      aimCurrent.copy(aimGoal)
      if (activeWeaponId() !== 'weapon_melee') resolveHit(activeWeaponId())
    }
  }

  /** 实时连发会话：间隔 < BURST_GAP_MS 且期间未切武器 → 会话内不做英雄帧快进 / 定格，保持真实帧时间测量 */
  let lastTriggerMs = -1e9
  let liveUntilMs = -1e9
  let switchedSinceLastTrigger = false
  function isLiveBurst() {
    const now = typeof performance !== 'undefined' ? performance.now() : 0
    const gap = now - lastTriggerMs
    const switched = switchedSinceLastTrigger
    lastTriggerMs = now
    switchedSinceLastTrigger = false
    if (gap < BURST_GAP_MS && !switched) liveUntilMs = now + LIVE_SESSION_MS
    return now <= liveUntilMs
  }

  function qaFire() {
    if (!active) setActive(true)
    const id = activeWeaponId()
    const kind = id === 'weapon_melee' ? 'melee' : id === 'weapon_secondary' ? 'secondary' : 'primary'
    const live = isLiveBurst()
    if (kind === 'melee') {
      fireMelee()
    } else if (kind === 'secondary') {
      fireShot()
    } else {
      // 主武器：按真实 660rpm 节奏打 3 发连射（英雄帧落在第 1 发命中 + 第 2 发飞行中）
      burst.remaining = 2
      burst.timer = burst.interval
      fireShot()
    }
    if (live) {
      qa = null
      return true
    }
    beginHold(HERO[kind], HERO.holdMs[kind], HERO.minFrames[kind])
    return true
  }

  function qaSkill() {
    if (!active) setActive(true)
    const live = isLiveBurst()
    // 泄压蒸汽脉冲落在平台近前 4.2m：领域环完整入画、不再糊满整帧，Boss 仍在画面上半部
    skillPos.set(eyePos.x + 0.2, platformFloorY + 0.02, eyePos.z - 4.2)
    aimGoal.set(eyePos.x + 0.2, platformFloorY + 1.1, eyePos.z - 5.4)
    vfx.onSkillShockwave({
      position: skillPos,
      radius: 4.6,
      ringRadius: 2.2,
      distanceToPlayer: 4.2,
      floorY: platformFloorY + 0.02
    })
    skillCd = SKILL_CD
    if (live) {
      qa = null
      return true
    }
    beginHold(HERO.skill, HERO.holdMs.skill, HERO.minFrames.skill)
    return true
  }

  function patchHudFrame(frame) {
    if (!frame || playerMode) return
    const id = activeWeaponId()
    frame.weaponId = id
    frame.weaponName = HUD_NAMES[id]
    if (id === 'weapon_melee') {
      // 近战无弹药：读数沿用主武器（避免弹药面板进入红色告警态）
      frame.ammo = ammo[0]
      frame.magSize = AMMO.weapon_primary.mag
      frame.reserve = reserve[0]
    } else {
      frame.ammo = ammo[activeIdx]
      frame.magSize = AMMO[id].mag
      frame.reserve = reserve[activeIdx]
    }
    frame.hitConfirm = hitTimer > 0
    frame.hitCrit = critTimer > 0
    if (frame.skills?.skill_steam_pulse) {
      frame.skills.skill_steam_pulse.total = SKILL_CD
      frame.skills.skill_steam_pulse.remaining = skillCd
    }
  }

  function update(feedback, simDt, rawDt) {
    if (!active) return
    if (!qa) {
      advance(feedback, simDt, rawDt)
      return
    }
    if (qa.frames <= qa.minFrames || qa.real < qa.holdMs) {
      // 定格帧：模拟时间≈0，仅刷新姿态 / 相机 / 引导激光
      advance(feedback, simDt, rawDt)
      return
    }
    // 放行后按真实时间定步长追赶：低帧率抓拍环境下 p05 / p06 仍能推进到衰减 / 零残留状态
    const target = Math.max(0, (qa.real - qa.holdReal) / 1000)
    let steps = 0
    while (qa.clock < target - 1e-6 && steps < QA_MAX_STEPS_PER_FRAME) {
      const fb = screenFx.step(QA_STEP)
      advance(fb, fb.simDt, QA_STEP)
      vfx.update(fb.simDt, fb.realDt)
      qa.clock += QA_STEP
      steps += 1
    }
  }

  /**
   * viewmodel 近场点光钳制（须在 Lookdev 挂载之后调用，包裹已存在的 onBeforeCompile）：
   * 在 MeshStandardMaterial 的点光循环里对 directLight.color 做软上限，
   * 避免 0.3m 外的控制台辉光把抛光金属 viewmodel 照成一片白。IBL / 自发光 / 法线细节完全不受影响。
   *
   * 关键约束：Lookdev 的云影材质补丁可能在本钩子**之后**才包裹执行 —— 它会把
   * `#include <lights_fragment_begin>` 展开成自己的 chunk 副本并声明 cloudLight。
   * 因此绝不能就地吞掉 include 令牌（否则 cloudLight 未声明 → 着色器链接失败 → 渲染核抛错停帧）。
   * 做法：若补丁时点光循环已展开则直接注入；否则给 shader.fragmentShader 装 getter/setter，
   * 在最终读取（WebGLProgram 构造）时对「已展开」的点光循环幂等注入软上限。
   */
  function installLightGuard(ceiling = VM_LIGHT_CEILING) {
    const chunk = THREE.ShaderChunk?.lights_fragment_begin
    const needle = 'getPointLightInfo( pointLight, geometryPosition, directLight );'
    if (!chunk || !chunk.includes(needle)) {
      lightGuard = { installed: 0, supported: false, ceiling, applied: 0 }
      return lightGuard
    }
    const k = ceiling.toFixed(3)
    const guard =
      '{ float vmPeak = max( directLight.color.r, max( directLight.color.g, directLight.color.b ) ); ' +
      'if ( vmPeak > ' + k + ' ) directLight.color *= ' + k + ' / vmPeak; }'
    const applyGuard = text => {
      if (typeof text !== 'string') return text
      if (!text.includes(needle) || text.includes('vmPeak')) return text
      lightGuard.applied += 1
      return text.replace(needle, needle + '\n\t\t' + guard)
    }
    const seen = new Set()
    for (let i = 0; i < weapons.length; i++) {
      weapons[i].slot.traverse(node => {
        if (!node.isMesh) return
        const mats = Array.isArray(node.material) ? node.material : [node.material]
        for (let j = 0; j < mats.length; j++) {
          const mat = mats[j]
          if (!mat || seen.has(mat) || !mat.isMeshStandardMaterial) continue
          seen.add(mat)
          const prevCompile = mat.onBeforeCompile
          const prevKey = mat.customProgramCacheKey
          mat.onBeforeCompile = function (shader, renderer) {
            prevCompile.call(this, shader, renderer)
            const current = shader.fragmentShader
            const patched = applyGuard(current)
            if (patched !== current) {
              shader.fragmentShader = patched
              return
            }
            let src = current
            Object.defineProperty(shader, 'fragmentShader', {
              configurable: true,
              enumerable: true,
              get() {
                return applyGuard(src)
              },
              set(value) {
                src = value
              }
            })
          }
          mat.customProgramCacheKey = function () {
            return String(prevKey.call(this)) + '-vm-light-ceiling-' + k
          }
          mat.needsUpdate = true
        }
      })
    }
    lightGuard = { installed: seen.size, supported: true, ceiling, applied: 0 }
    return lightGuard
  }

  /**
   * 着色器预编译：在加载幕后面真实触发全部动作特效 + 真实刀身探针（配合 main.js 渲染若干帧），
   * 消除首次开火 / 首次近战时 VFX 与 viewmodel 着色器现场编译造成的 3s 卡顿。
   */
  function warmup() {
    if (!active) setActive(true)
    const w = weapons[2]
    w.holder.updateWorldMatrix(true, true)
    w.bladeBaseNode.getWorldPosition(_bladeBase)
    w.bladeTipNode.getWorldPosition(_bladeTip)
    vfx.triggerAllActions({ eye: eyePos, quat: camera.quaternion })
    _dir.set(0, 0, -1).applyQuaternion(camera.quaternion)
    _tmp.copy(eyePos).addScaledVector(_dir, 2.2)
    vfx.onMeleeSlash({
      origin: eyePos,
      quaternion: camera.quaternion,
      hit: true,
      hitPoint: _tmp,
      hitNormal: _nrm.copy(_dir).negate(),
      hitDirection: _dir,
      bladeBase: _bladeBase,
      bladeTip: _bladeTip,
      bladeBaseNode: w.trailHiltNode,
      bladeTipNode: w.trailTipNode,
      floorY: platformFloorY
    })
    return true
  }

  function getState() {
    return {
      active,
      activeWeapon: activeWeaponId(),
      ammo: [...ammo],
      reserve: [...reserve],
      skillCooldown: Number(skillCd.toFixed(3)),
      shotsFired,
      meleeEngaged,
      capture: qa
        ? {
            frames: qa.frames,
            minFrames: qa.minFrames,
            holdMs: qa.holdMs,
            clock: Number(qa.clock.toFixed(3)),
            realMs: Math.round(qa.real),
            simReached: qa.simReached
          }
        : null,
      lastHero,
      heroConfig: { ...HERO },
      adsZoom: weapons[activeIdx]?.zoom ?? 1,
      cameraFov: Number(camera.fov.toFixed(2)),
      lightGuard,
      aim: aimCurrent.toArray().map(n => Number(n.toFixed(3))),
      targets: {
        primary: primaryTarget.toArray().map(n => Number(n.toFixed(3))),
        secondary: secondaryTarget.toArray().map(n => Number(n.toFixed(3))),
        melee: meleeTarget.toArray().map(n => Number(n.toFixed(3))),
        chainNode: chainNode.toArray()
      },
      viewmodel: weapons.map(w => ({
        id: w.id,
        sockets: Object.keys(w.sockets || {}),
        pos: w.basePos.toArray().map(n => Number(n.toFixed(3))),
        zoom: w.zoom
      }))
    }
  }

  function dispose() {
    releaseMeleeTarget()
    camera.remove(rig)
    if (level?.foundation?.localProbe?.exclude) {
      const list = level.foundation.localProbe.exclude
      const i = list.indexOf(rig)
      if (i >= 0) list.splice(i, 1)
    }
  }

  /** S08：切换「玩家真实操控」模式（相机 / 瞄准 / 弹药 / HUD 全部由 gameplay 层接管） */
  function setPlayerMode(flag) {
    playerMode = Boolean(flag)
    if (playerMode) {
      qa = null
      burst.remaining = 0
      pendingHit = null
      releaseMeleeTarget()
    }
  }

  /** S08：启动一次近战挥砍，并按挥砍中点姿态采样刀身两端世界坐标（供 vfx.onMeleeSlash 使用） */
  function startMeleeSwing(outBase, outTip) {
    const w = weapons[2]
    w.holder.position.lerpVectors(swingStartPos, swingEndPos, 0.5)
    w.holder.quaternion.slerpQuaternions(swingStartQuat, swingEndQuat, 0.5)
    w.holder.updateWorldMatrix(true, true)
    w.bladeBaseNode.getWorldPosition(outBase)
    w.bladeTipNode.getWorldPosition(outTip)
    w.holder.position.copy(swingStartPos)
    w.holder.quaternion.copy(swingStartQuat)
    w.holder.updateWorldMatrix(true, true)
    swing.active = true
    swing.recovering = false
    swing.t = 0
    return { hiltNode: w.trailHiltNode, tipNode: w.trailTipNode }
  }

  resolveAimGoal()
  aimCurrent.copy(aimGoal)

  return {
    rig,
    weapons,
    update,
    setPlayerMode,
    startMeleeSwing,
    computeTimeScale,
    fastForward,
    setWeapon,
    setActive,
    qaFire,
    qaSkill,
    patchHudFrame,
    installLightGuard,
    warmup,
    getState,
    dispose
  }
}
