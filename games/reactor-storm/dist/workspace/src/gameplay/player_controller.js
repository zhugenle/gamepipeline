/**
 * REACTOR STORM · 第一人称胶囊体角色控制器（S08 终版）
 *
 * 数值来源：design/game_spec.json#movement / #player / level_layout.collision_contract。
 * - 走 5.2 / 冲刺 7.8 / 蹲 2.6 m/s，ADS 移动倍率 0.6
 * - 滑铲：0.75s、初速 9.5 m/s、冷却 1.2s、胶囊高度 0.9m
 * - 闪避：6m / 0.25s、2 充能、2.5s 回充、无敌帧 0.18s
 * - 跳跃顶点 1.1m（v0 = sqrt(2 * 18.5 * 1.1) ≈ 6.38）、空中控制 0.35
 * - 台阶 0.35m、胶囊半径 0.35m、眼高 1.65m
 *
 * 键位：WASD 移动 / Shift 冲刺 / C 或 Ctrl 蹲伏（冲刺中按下 = 滑铲）/ Space 跳跃 / V 闪避 / R 换弹 / 1·2·3 切枪。
 * 设置接入：`setLookSettings({ sensitivity, invertY })` 与 `setBaseFov(fov)` 由 main.js 在设置面板回调中驱动。
 *
 * 零逐帧堆分配：全部使用模块级 scratch 向量与常驻状态对象。
 */

import * as THREE from 'three'

const GRAVITY = 18.5
const JUMP_V0 = Math.sqrt(2 * GRAVITY * 1.1)

export function createPlayerController({
  camera,
  domElement,
  bounds = [-26, -26, 26, 26],
  floorY = 0,
  colliders = [],
  walkMeshes = [],
  // 出生点 X 偏移 1.8m：避开 level_scene.js 北侧门式刚架 portal(0,-20) 的南立柱（[0,5.0,-19.45]），
  // 该立柱距原出生点仅 0.46m 且正对视线，会直接挡满进战斗第一眼画面。
  spawn = [1.8, 3.6, -20],
  spawnYaw = Math.PI,
  onEvent = null
} = {}) {
  const spawnPos = new THREE.Vector3(spawn[0], spawn[1], spawn[2])
  const position = spawnPos.clone()
  const velocity = new THREE.Vector3()

  const radius = 0.35
  const standEyeHeight = 1.65
  const crouchEyeHeight = 1.05
  const slideEyeHeight = 0.78
  const maxStepHeight = 0.35

  const WALK_SPEED = 5.2
  const SPRINT_SPEED = 7.8
  const CROUCH_SPEED = 2.6
  const ADS_MULT = 0.6
  const AIR_CONTROL = 0.35
  const SLIDE_SEC = 0.75
  const SLIDE_SPEED = 9.5
  const SLIDE_COOLDOWN = 1.2
  const DASH_DISTANCE = 6
  const DASH_SEC = 0.25
  const DASH_CHARGES = 2
  const DASH_RECHARGE = 2.5
  const DASH_IFRAMES = 0.18

  let yaw = spawnYaw
  let pitch = 0
  let eyeHeight = standEyeHeight
  let grounded = true
  let sliding = false
  let slideTimer = 0
  let slideCooldown = 0
  let dashCharges = DASH_CHARGES
  let dashRecharge = 0
  let dashTimer = 0
  let iframeTimer = 0
  let dashDirX = 0
  let dashDirZ = 0
  let locked = false
  let ads = false
  let sensitivity = 1
  let invertY = false
  let baseFov = 78
  let stepDistance = 0
  let wasGrounded = true

  const keys = new Set()
  const forward = new THREE.Vector3()
  const right = new THREE.Vector3()
  const moveDir = new THREE.Vector3()
  const downRay = new THREE.Raycaster()
  const rayOrigin = new THREE.Vector3()
  const downDir = new THREE.Vector3(0, -1, 0)

  const moveState = {
    position,
    sprinting: false,
    sliding: false,
    dashing: false,
    strafeSign: 0,
    grounded: true,
    speed: 0
  }
  const stateOut = {
    position,
    yaw: 0,
    sprinting: false,
    sliding: false,
    invulnerable: false
  }

  function emit(name, payload) {
    if (onEvent) onEvent(name, payload)
  }

  function currentMoveDir(out) {
    forward.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    right.set(Math.cos(yaw), 0, -Math.sin(yaw))
    out.set(0, 0, 0)
    if (keys.has('KeyW')) out.add(forward)
    if (keys.has('KeyS')) out.sub(forward)
    if (keys.has('KeyD')) out.add(right)
    if (keys.has('KeyA')) out.sub(right)
    if (out.lengthSq() > 0) out.normalize()
    return out
  }

  function tryDash() {
    if (dashCharges <= 0 || dashTimer > 0) return false
    dashCharges -= 1
    if (dashRecharge <= 0) dashRecharge = DASH_RECHARGE
    dashTimer = DASH_SEC
    iframeTimer = DASH_IFRAMES
    currentMoveDir(moveDir)
    if (moveDir.lengthSq() < 1e-6) {
      dashDirX = -Math.sin(yaw)
      dashDirZ = -Math.cos(yaw)
    } else {
      dashDirX = moveDir.x
      dashDirZ = moveDir.z
    }
    sliding = false
    emit('dash')
    return true
  }

  function onKeyDown(e) {
    if (e.repeat) return
    keys.add(e.code)
    if (e.code === 'Space' && grounded) {
      velocity.y = JUMP_V0
      grounded = false
      sliding = false
      emit('jump')
    }
    if (e.code === 'KeyC' || e.code === 'ControlLeft') {
      const sprinting = keys.has('ShiftLeft') && keys.has('KeyW')
      if (grounded && sprinting && !sliding && slideCooldown <= 0) {
        sliding = true
        slideTimer = SLIDE_SEC
        slideCooldown = SLIDE_COOLDOWN
        forward.set(-Math.sin(yaw), 0, -Math.cos(yaw))
        velocity.x = forward.x * SLIDE_SPEED
        velocity.z = forward.z * SLIDE_SPEED
        emit('slide')
      }
    }
    if (e.code === 'KeyV') tryDash()
  }

  function onKeyUp(e) {
    keys.delete(e.code)
  }

  function onMouseMove(e) {
    if (!locked) return
    const sens = 0.0022 * sensitivity
    yaw -= e.movementX * sens
    const dy = e.movementY * sens
    pitch = Math.max(-Math.PI * 0.46, Math.min(Math.PI * 0.46, invertY ? pitch + dy : pitch - dy))
  }

  function onPointerLockChange() {
    locked = document.pointerLockElement === domElement
  }

  function bindInput() {
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('mousemove', onMouseMove)
    document.addEventListener('pointerlockchange', onPointerLockChange)
  }

  function requestLock() {
    try {
      const pending = domElement?.requestPointerLock?.()
      // 新版浏览器返回 Promise：无头环境 / 拒绝授权 / Esc 后立即重锁都会 reject，必须吞掉以免产生未捕获错误
      if (pending && typeof pending.catch === 'function') pending.catch(function () {})
    } catch (err) {
      // 指针锁定不可用：不影响状态机
    }
  }

  /** 外部冲量（Boss 阶段冲击波 / 爆炸击退）：只叠加水平速度，不打断落地状态 */
  function applyImpulse(vx, vz) {
    velocity.x += vx
    velocity.z += vz
  }

  function sampleSupportHeight() {
    let supportY = floorY
    if (walkMeshes && walkMeshes.length > 0) {
      rayOrigin.set(position.x, position.y + maxStepHeight + 0.15, position.z)
      downRay.set(rayOrigin, downDir)
      downRay.far = maxStepHeight + 1.6
      const hits = downRay.intersectObjects(walkMeshes, true)
      for (const h of hits) {
        if (h.point.y <= position.y + maxStepHeight && h.point.y > supportY) supportY = h.point.y
      }
    }
    return supportY
  }

  function resolveCollisions() {
    position.x = Math.max(bounds[0] + radius, Math.min(bounds[2] - radius, position.x))
    position.z = Math.max(bounds[1] + radius, Math.min(bounds[3] - radius, position.z))
    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i]
      if (position.y >= box.max.y - 0.05 || position.y + 1.75 <= box.min.y) continue
      const cx = Math.max(box.min.x, Math.min(position.x, box.max.x))
      const cz = Math.max(box.min.z, Math.min(position.z, box.max.z))
      const dx = position.x - cx
      const dz = position.z - cz
      const distSq = dx * dx + dz * dz
      if (distSq < radius * radius) {
        const dist = Math.sqrt(distSq) || 0.0001
        const push = radius - dist
        position.x += (dx / dist) * push
        position.z += (dz / dist) * push
      }
    }
  }

  function fixedStep(dt) {
    slideCooldown = Math.max(0, slideCooldown - dt)
    iframeTimer = Math.max(0, iframeTimer - dt)
    if (dashCharges < DASH_CHARGES) {
      dashRecharge -= dt
      if (dashRecharge <= 0) {
        dashCharges += 1
        dashRecharge = dashCharges < DASH_CHARGES ? DASH_RECHARGE : 0
      }
    }

    const crouching = sliding || keys.has('ControlLeft') || keys.has('KeyC')
    const sprinting = !crouching && keys.has('ShiftLeft') && keys.has('KeyW') && !ads

    if (dashTimer > 0) {
      dashTimer -= dt
      const dashSpeed = DASH_DISTANCE / DASH_SEC
      velocity.x = dashDirX * dashSpeed
      velocity.z = dashDirZ * dashSpeed
      if (dashTimer <= 0) {
        // 闪避结束保留部分速度，避免急停
        velocity.x = dashDirX * SPRINT_SPEED
        velocity.z = dashDirZ * SPRINT_SPEED
      }
    } else if (sliding) {
      slideTimer -= dt
      const decay = Math.exp(-2.6 * dt)
      velocity.x *= decay
      velocity.z *= decay
      if (slideTimer <= 0) sliding = false
    } else {
      currentMoveDir(moveDir)
      let speed = crouching ? CROUCH_SPEED : sprinting ? SPRINT_SPEED : WALK_SPEED
      if (ads) speed *= ADS_MULT
      const accel = grounded ? 14 : 14 * AIR_CONTROL
      const blend = 1 - Math.exp(-accel * dt)
      velocity.x += (moveDir.x * speed - velocity.x) * blend
      velocity.z += (moveDir.z * speed - velocity.z) * blend
    }

    velocity.y -= GRAVITY * dt
    position.addScaledVector(velocity, dt)
    resolveCollisions()

    const supportY = sampleSupportHeight()
    if (position.y <= supportY && velocity.y <= 0.1) {
      position.y = supportY
      if (!wasGrounded && velocity.y < -3) emit('land')
      velocity.y = 0
      grounded = true
    } else if (position.y > supportY + 0.08) {
      grounded = false
    }
    wasGrounded = grounded

    const targetEye = sliding ? slideEyeHeight : crouching ? crouchEyeHeight : standEyeHeight
    eyeHeight += (targetEye - eyeHeight) * (1 - Math.exp(-15 * dt))

    // 脚步：按移动距离触发，材质按所在高度区分（甲板 = 金属 / 地面 = 湿混凝土）
    const horizontal = Math.hypot(velocity.x, velocity.z)
    if (grounded && !sliding && horizontal > 1.2) {
      stepDistance += horizontal * dt
      const stride = sprinting ? 2.6 : 2.1
      if (stepDistance >= stride) {
        stepDistance = 0
        emit('footstep', { material: position.y > 0.5 ? 'metal' : 'wet', sprinting })
      }
    }

    moveState.sprinting = sprinting
    moveState.sliding = sliding
    moveState.dashing = dashTimer > 0
    moveState.strafeSign = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)
    moveState.grounded = grounded
    moveState.speed = horizontal
    return moveState
  }

  function applyToCamera(cameraOffset = null, fov = null) {
    camera.position.set(
      position.x + (cameraOffset?.posX || 0),
      position.y + eyeHeight + (cameraOffset?.posY || 0),
      position.z + (cameraOffset?.posZ || 0)
    )
    camera.rotation.order = 'YXZ'
    camera.rotation.y = yaw + (cameraOffset?.yaw || 0)
    camera.rotation.x = pitch + (cameraOffset?.pitch || 0)
    camera.rotation.z = cameraOffset?.roll || 0
    const nextFov = fov === null || fov === undefined ? baseFov : fov
    if (Math.abs(camera.fov - nextFov) > 0.02) {
      camera.fov = nextFov
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld(true)
  }

  function setPose({ x, y, z, yaw: nextYaw, pitch: nextPitch } = {}) {
    if (x !== undefined) position.x = x
    if (y !== undefined) position.y = y
    if (z !== undefined) position.z = z
    if (nextYaw !== undefined) yaw = nextYaw
    if (nextPitch !== undefined) pitch = Math.max(-Math.PI * 0.46, Math.min(Math.PI * 0.46, nextPitch))
    velocity.set(0, 0, 0)
    grounded = true
    sliding = false
    slideTimer = 0
    eyeHeight = standEyeHeight
  }

  function reset() {
    position.copy(spawnPos)
    velocity.set(0, 0, 0)
    yaw = spawnYaw
    pitch = 0
    eyeHeight = standEyeHeight
    grounded = true
    sliding = false
    slideTimer = 0
    slideCooldown = 0
    dashCharges = DASH_CHARGES
    dashRecharge = 0
    dashTimer = 0
    iframeTimer = 0
    stepDistance = 0
    keys.clear()
  }

  function dispose() {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('pointerlockchange', onPointerLockChange)
  }

  bindInput()

  return {
    position,
    velocity,
    getYaw: () => yaw,
    getPitch: () => pitch,
    getEyeHeight: () => eyeHeight,
    requestLock,
    applyImpulse,
    isLocked: () => locked,
    fixedStep,
    applyToCamera,
    setPose,
    reset,
    dispose,
    isInvulnerable: () => iframeTimer > 0,
    getDashCharges: () => dashCharges,
    getDashRechargeRatio: () => (dashCharges >= DASH_CHARGES ? 1 : 1 - dashRecharge / DASH_RECHARGE),
    getState() {
      stateOut.yaw = yaw
      stateOut.sprinting = moveState.sprinting
      stateOut.sliding = sliding
      stateOut.invulnerable = iframeTimer > 0
      return stateOut
    },
    setLookSettings({ sensitivity: nextSens, invertY: nextInvert } = {}) {
      if (typeof nextSens === 'number' && nextSens > 0) sensitivity = nextSens
      if (typeof nextInvert === 'boolean') invertY = nextInvert
    },
    setBaseFov(fov) {
      if (typeof fov === 'number' && fov >= 40 && fov <= 120) baseFov = fov
    },
    getBaseFov: () => baseFov,
    setAds(flag) {
      ads = Boolean(flag)
    }
  }
}
