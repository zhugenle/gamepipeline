/**
 * S08 第一人称胶囊体控制器（固定步长 1/60s，零每帧分配）
 *
 * 数值来自 design/game_spec.json#player_movement：walk 5.4 / sprint 7.4 / slide 9.5·0.65s /
 * dodge 8.5·0.28s（CD 1.4s，无敌帧 0.18s）/ jump 5.6 / crouch 2.6 / ADS fov 42。
 *
 * 关键设计：
 *   - 支撑高度用 nav_graph.surfaceHeight 解析式求值（平台矩形 + 坡道插值），不做每帧射线
 *   - 碰撞用 level.colliders（XZ 圆柱推挤）+ 控制平台护栏/坡道口隐形屏障（PLAYER_DEFS.deckRails），
 *     玩家被限制在高架控制平台上（符合「必须坚守高架控制平台」的玩法设定）
 *   - 相机抖动 / 后坐全部来自 S06 屏幕层 feedback.cameraOffset，本模块只负责玩家位姿
 */

import * as THREE from 'three'
import { PLAYER_DEFS } from './game_config.js'
import { LAYOUT } from '../scene/level_layout_data.js'
import { surfaceHeight } from './nav_graph.js'

const LOOK_SENS = 0.0022
const PITCH_LIMIT = Math.PI * 0.46

export function createPlayerController({ camera, domElement, level, settings = {}, onEvent = () => {}, onLockChange = () => {} }) {
  const P = PLAYER_DEFS
  const bounds = LAYOUT.bounds
  const spawn = new THREE.Vector3().fromArray(LAYOUT.playerSpawn)
  const position = spawn.clone()
  const velocity = new THREE.Vector3()
  const radius = P.radius

  const colliders = []
  if (level && Array.isArray(level.colliders)) {
    for (let i = 0; i < level.colliders.length; i++) colliders.push(level.colliders[i])
  }
  for (const rail of P.deckRails) {
    colliders.push(new THREE.Box3(new THREE.Vector3().fromArray(rail.min), new THREE.Vector3().fromArray(rail.max)))
  }

  let yaw = 0
  let pitch = 0
  let eyeHeight = P.standEye
  let grounded = true
  let sliding = false
  let slideTimer = 0
  let dodgeTimer = 0
  let dodgeCooldown = 0
  let iFrame = 0
  let sprinting = false
  let crouching = false
  let stamina = 1
  let staminaDelay = 0
  let stepDist = 0
  let adsTarget = 0
  let adsBlend = 0
  let adsRate = 1 / P.adsSec
  let enabled = false
  let locked = false

  const keys = new Set()
  const forward = new THREE.Vector3()
  const right = new THREE.Vector3()
  const moveDir = new THREE.Vector3()
  const dodgeDir = new THREE.Vector3()

  const state = {
    position,
    velocity,
    sprinting: false,
    sliding: false,
    crouching: false,
    grounded: true,
    strafeSign: 0,
    speed: 0,
    adsBlend: 0,
    invulnerable: false,
    stamina: 1,
    yaw: 0,
    pitch: 0
  }

  function emit(type, data) {
    onEvent(type, data)
  }

  function startSlide() {
    sliding = true
    slideTimer = P.slideSec
    forward.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    velocity.x = forward.x * P.slideSpeed
    velocity.z = forward.z * P.slideSpeed
    emit('slide', { speed: P.slideSpeed })
  }

  function startDodge() {
    if (dodgeCooldown > 0 || !grounded) return false
    if (moveDir.lengthSq() > 0.001) dodgeDir.copy(moveDir)
    else dodgeDir.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    dodgeTimer = P.dodgeSec
    dodgeCooldown = P.dodgeCooldown
    iFrame = P.dodgeIFrameSec
    sliding = false
    velocity.x = dodgeDir.x * P.dodgeImpulse
    velocity.z = dodgeDir.z * P.dodgeImpulse
    emit('dodge', { speed: P.dodgeImpulse })
    return true
  }

  function onKeyDown(e) {
    if (!enabled) return
    const code = e.code || ''
    keys.add(code)
    if (code === 'Space') {
      e.preventDefault()
      if (grounded && !sliding) {
        velocity.y = P.jumpSpeed
        grounded = false
        emit('jump', { speed: P.jumpSpeed })
      }
    } else if (code === 'KeyC' || code === 'ControlLeft') {
      if (grounded && sprinting && !sliding) startSlide()
    } else if (code === 'KeyX' || code === 'AltLeft') {
      e.preventDefault()
      startDodge()
    } else if (code === 'Tab') {
      e.preventDefault()
    }
  }

  function onKeyUp(e) {
    keys.delete(e.code || '')
  }

  function onBlur() {
    keys.clear()
  }

  function onMouseMove(e) {
    if (!enabled || !locked) return
    const sens = LOOK_SENS * (Number(settings.mouseSensitivity) || 1)
    const invert = settings.invertY ? -1 : 1
    yaw -= (e.movementX || 0) * sens
    pitch -= (e.movementY || 0) * sens * invert
    if (pitch > PITCH_LIMIT) pitch = PITCH_LIMIT
    else if (pitch < -PITCH_LIMIT) pitch = -PITCH_LIMIT
  }

  function onPointerLockChange() {
    locked = typeof document !== 'undefined' && document.pointerLockElement === domElement
    onLockChange(locked)
  }

  function requestLock() {
    try {
      const p = domElement && domElement.requestPointerLock ? domElement.requestPointerLock() : null
      if (p && typeof p.catch === 'function') p.catch(() => {})
    } catch {
      /* 无指针锁定环境（自动化 QA）静默降级 */
    }
  }

  function releaseLock() {
    if (typeof document !== 'undefined' && document.pointerLockElement === domElement) document.exitPointerLock()
  }

  function resolveCollisions() {
    if (position.x < bounds[0] + radius) position.x = bounds[0] + radius
    else if (position.x > bounds[2] - radius) position.x = bounds[2] - radius
    if (position.z < bounds[1] + radius) position.z = bounds[1] + radius
    else if (position.z > bounds[3] - radius) position.z = bounds[3] - radius

    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i]
      if (position.y >= box.max.y - 0.05 || position.y + 1.75 <= box.min.y) continue
      const cx = position.x < box.min.x ? box.min.x : position.x > box.max.x ? box.max.x : position.x
      const cz = position.z < box.min.z ? box.min.z : position.z > box.max.z ? box.max.z : position.z
      const dx = position.x - cx
      const dz = position.z - cz
      const distSq = dx * dx + dz * dz
      if (distSq >= radius * radius) continue
      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq)
        const push = radius - dist
        position.x += (dx / dist) * push
        position.z += (dz / dist) * push
      } else {
        // 圆心落在盒内：沿最近面推出
        const toMinX = position.x - box.min.x
        const toMaxX = box.max.x - position.x
        const toMinZ = position.z - box.min.z
        const toMaxZ = box.max.z - position.z
        const m = Math.min(toMinX, toMaxX, toMinZ, toMaxZ)
        if (m === toMinX) position.x = box.min.x - radius
        else if (m === toMaxX) position.x = box.max.x + radius
        else if (m === toMinZ) position.z = box.min.z - radius
        else position.z = box.max.z + radius
      }
    }
  }

  function fixedStep(dt) {
    if (!enabled) return state
    dodgeCooldown = Math.max(0, dodgeCooldown - dt)
    iFrame = Math.max(0, iFrame - dt)
    if (dodgeTimer > 0) dodgeTimer = Math.max(0, dodgeTimer - dt)

    const fwd = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0)
    const str = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)
    forward.set(-Math.sin(yaw), 0, -Math.cos(yaw))
    right.set(Math.cos(yaw), 0, -Math.sin(yaw))
    moveDir.set(0, 0, 0)
    moveDir.addScaledVector(forward, fwd)
    moveDir.addScaledVector(right, str)
    const hasInput = moveDir.lengthSq() > 0.0001
    if (hasInput) moveDir.normalize()

    const wantCrouch = keys.has('ControlLeft') || keys.has('KeyC')
    crouching = wantCrouch || sliding
    sprinting = keys.has('ShiftLeft') && fwd > 0 && !crouching && stamina > 0.02 && adsTarget < 0.5

    if (sprinting) {
      stamina = Math.max(0, stamina - dt / P.staminaDrainSec)
      staminaDelay = 0.8
    } else if (staminaDelay > 0) {
      staminaDelay -= dt
    } else {
      stamina = Math.min(1, stamina + dt / P.staminaRefillSec)
    }

    if (sliding) {
      slideTimer -= dt
      const k = Math.exp(-2.2 * dt)
      velocity.x *= k
      velocity.z *= k
      if (slideTimer <= 0 || !grounded) sliding = false
    } else if (dodgeTimer > 0) {
      velocity.x = dodgeDir.x * P.dodgeImpulse
      velocity.z = dodgeDir.z * P.dodgeImpulse
    } else {
      const speed = crouching ? P.crouchSpeed : sprinting ? P.sprintSpeed : P.walkSpeed
      const accel = grounded ? 14 : 3.5
      const blend = 1 - Math.exp(-accel * dt)
      velocity.x += (moveDir.x * speed - velocity.x) * blend
      velocity.z += (moveDir.z * speed - velocity.z) * blend
    }

    velocity.y -= P.gravity * dt
    position.addScaledVector(velocity, dt)
    resolveCollisions()

    const support = surfaceHeight(position.x, position.z, position.y, 0.55)
    if (position.y <= support && velocity.y <= 0.1) {
      if (!grounded && velocity.y < -3.5) emit('land', { speed: -velocity.y })
      position.y = support
      velocity.y = 0
      grounded = true
    } else if (position.y > support + 0.12) {
      grounded = false
    }

    const targetEye = crouching ? P.crouchEye : P.standEye
    eyeHeight += (targetEye - eyeHeight) * (1 - Math.exp(-15 * dt))

    const horizSpeed = Math.sqrt(velocity.x * velocity.x + velocity.z * velocity.z)
    if (grounded && !sliding && horizSpeed > 1.2) {
      stepDist += horizSpeed * dt
      if (stepDist > (sprinting ? 2.6 : 2.1)) {
        stepDist = 0
        emit('step', { sprinting, speed: horizSpeed })
      }
    }

    const adsStep = dt * adsRate
    if (adsBlend < adsTarget) adsBlend = Math.min(adsTarget, adsBlend + adsStep)
    else if (adsBlend > adsTarget) adsBlend = Math.max(adsTarget, adsBlend - adsStep)

    state.sprinting = sprinting
    state.sliding = sliding
    state.crouching = crouching
    state.grounded = grounded
    state.strafeSign = str
    state.speed = horizSpeed
    state.adsBlend = adsBlend
    state.invulnerable = iFrame > 0
    state.stamina = stamina
    state.yaw = yaw
    state.pitch = pitch
    return state
  }

  /** 把玩家位姿写入相机（叠加屏幕层抖动 / 后坐 / FOV 偏移） */
  function applyToCamera(feedback, baseFov, adsFov, screenFxBaseFov) {
    const o = feedback ? feedback.cameraOffset : null
    camera.position.set(
      position.x + (o ? o.posX || 0 : 0),
      position.y + eyeHeight + (o ? o.posY || 0 : 0),
      position.z + (o ? o.posZ || 0 : 0)
    )
    camera.rotation.order = 'YXZ'
    camera.rotation.set(pitch + (o ? o.pitch || 0 : 0), yaw + (o ? o.yaw || 0 : 0), o ? o.roll || 0 : 0)
    const fovDelta = o && o.fov !== undefined ? o.fov - screenFxBaseFov : 0
    const fov = baseFov + (adsFov - baseFov) * adsBlend + fovDelta
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld(true)
  }

  function addImpulse(ix, iz) {
    velocity.x += ix
    velocity.z += iz
  }

  function reset() {
    position.copy(spawn)
    velocity.set(0, 0, 0)
    yaw = 0
    pitch = 0
    eyeHeight = P.standEye
    grounded = true
    sliding = false
    slideTimer = 0
    dodgeTimer = 0
    dodgeCooldown = 0
    iFrame = 0
    sprinting = false
    crouching = false
    stamina = 1
    staminaDelay = 0
    stepDist = 0
    adsTarget = 0
    adsBlend = 0
    keys.clear()
    state.yaw = 0
    state.pitch = 0
    state.adsBlend = 0
    state.invulnerable = false
    state.stamina = 1
    state.speed = 0
  }

  function setEnabled(flag) {
    enabled = Boolean(flag)
    if (!enabled) {
      keys.clear()
      sliding = false
      sprinting = false
      adsTarget = 0
    }
  }

  function setAds(flag, adsSec) {
    adsTarget = flag ? 1 : 0
    if (adsSec) adsRate = 1 / adsSec
  }

  function dispose() {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
    window.removeEventListener('mousemove', onMouseMove)
    document.removeEventListener('pointerlockchange', onPointerLockChange)
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  window.addEventListener('mousemove', onMouseMove)
  document.addEventListener('pointerlockchange', onPointerLockChange)

  /** 脚本化视角（QA 取证 / 未来手柄右摇杆共用）：与鼠标 look 同一套 yaw / pitch 语义 */
  function setLook(nextYaw, nextPitch) {
    yaw = nextYaw
    pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, nextPitch))
    state.yaw = yaw
    state.pitch = pitch
  }

  return {
    state,
    position,
    velocity,
    fixedStep,
    applyToCamera,
    addImpulse,
    reset,
    setEnabled,
    setAds,
    requestLock,
    releaseLock,
    isLocked: () => locked,
    isEnabled: () => enabled,
    getYaw: () => yaw,
    getPitch: () => pitch,
    getEyeHeight: () => eyeHeight,
    setLook,
    dispose
  }
}
