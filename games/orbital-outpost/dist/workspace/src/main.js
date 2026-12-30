/**
 * Action-FPS Runtime Core Entrypoint（S06 · 汇合关）
 * ---------------------------------------------------------------------------
 * 生命周期：loading → menu → playing ⇄ paused → victory / defeat → restart
 *
 * 唯一权威帧序：
 *   screenFx.step → player.frameStart → player.fixedStep × N → player.applyToCamera
 *   → camera.updateMatrixWorld → weapons → enemies → projectiles → worldFx → match
 *   → vfx.update → view.render(timestampMs / 1000) → screenFx.renderOverlay
 *
 * 硬约束：
 * - 单一 view.render 驱动渲染；零 renderer.render 绕过；零每帧 view.update(preset)
 * - S05A UI 视觉冻结：只读调用 hud.updateHud / setScreenState / pushToast /
 *   setBootProgress / hideBootSplash，不改写 src/ui/* 与 scene/menu_stage.js
 * - 零本地 SDK（render / ui / vfx 全 bespoke）
 * - window.__FPS_QA__ 在任何 await 之前同步注册，避免 QA 竞态
 */

import * as THREE from 'three'
import * as renderSetup from './render/lookdev_setup.js'
import { buildLevelScene } from './scene/level_scene.js'
import { resolveProjectUrl } from './scene/asset_loader.js'
import { createHudController } from './ui/hud_controller.js'
import { createVfxSystem } from './vfx/vfx_system.js'
import { createScreenFx } from './vfx/screen_fx.js'
import { createAudioEngine } from './audio/audio_engine.js'
import { createInput } from './gameplay/input.js'
import { createCollisionWorld } from './gameplay/collision_world.js'
import { createPlayerController } from './gameplay/player_controller.js'
import { createViewmodel } from './gameplay/viewmodel.js'
import { createProjectiles } from './gameplay/projectiles.js'
import { createWorldFx } from './gameplay/world_fx.js'
import { createEnemyManager } from './gameplay/enemy_ai.js'
import { createWeaponSystem } from './gameplay/weapon_system.js'
import { createMatch } from './gameplay/match.js'
import { PLAYER } from './gameplay/level_data.js'

const FIXED_DT = 1 / 60
const MAX_STEPS = 5

function nextFrame() {
  return new Promise(resolve => requestAnimationFrame(() => resolve()))
}

export async function bootFpsGame({
  stageCanvas = document.getElementById('stage'),
  screenFxCanvas = document.getElementById('combat-screen-fx'),
  uiRoot = document.getElementById('ui-root'),
  levelLayout = {},
  presetFile = null,
  budgetTier = 'base'
} = {}) {
  let screenState = 'loading'
  let booted = false
  let ready = false
  let bootError = null
  let pendingState = null
  let matchActive = false
  let pendingOutcome = null
  let outcomeTimer = 0
  let selectedDifficulty = 'veteran'
  let selectedWeaponIndex = 0
  let bossStageOn = false
  let rafId = 0
  let lastMs = 0
  let accumulator = 0
  let bootPct = 6
  const bootClock = { readyMs: 0, bootedMs: 0 }

  let view = null
  let renderer = null
  let camera = null
  let budget = null
  let level = null
  let hud = null
  let vfx = null
  let screenFx = null
  let audio = null
  let input = null
  let world = null
  let player = null
  let viewmodel = null
  let projectiles = null
  let worldFx = null
  let enemies = null
  let weapons = null
  let match = null

  const settings = {
    masterVolume: 0.84,
    mouseSensitivity: 1,
    fov: 78,
    invertY: false,
    dynamicMusic: true,
    hudDensity: 'STANDARD'
  }

  const leavesDefault = []
  const leavesBoss = []
  const k1Barriers = []
  let debrisLight = null
  let debrisHeavy = null

  function reportBoot(pct, text) {
    if (pct > bootPct) bootPct = pct
    hud?.setBootProgress?.(bootPct, text)
  }

  function audioLive() {
    return Boolean(audio && audio.context && audio.context.state === 'running')
  }

  function resumeAudio() {
    try {
      audio?.resume?.()
      const ctx = audio?.context
      if (ctx && ctx.state === 'suspended') {
        const p = ctx.resume()
        if (p && typeof p.catch === 'function') p.catch(() => {})
      }
    } catch {
      /* 无手势环境下 resume 可能失败，不影响运行 */
    }
  }

  // ---------------------------------------------------------------- QA 桥（同步注册）
  const playerRef = { pos: null, vel: null, yaw: 0, invulnerable: false }
  function getPlayer() {
    if (!player) return null
    if (!playerRef.pos) {
      playerRef.pos = player.position
      playerRef.vel = player.velocity
    }
    playerRef.yaw = player.getYaw()
    playerRef.invulnerable = player.isInvulnerable()
    return playerRef
  }

  let transition = next => {
    if (!ready) {
      pendingState = next
      return
    }
    screenState = next
  }

  const qaBridge = {
    /** ready 之前不暴露 view：QA 会一直轮询到 boot 真正完成，避免与加载幕竞态 */
    get view() { return ready ? view : null },
    get camera() { return camera },
    get scene() { return level?.scene || null },
    setCameraShot(shot) {
      const pos = shot?.position || shot?.pos
      if (!camera || !shot || !Array.isArray(pos)) return false
      const look = shot.target || shot.lookAt || [0, 1.5, 0]
      level?.stageShot?.(shot)
      camera.position.set(pos[0], pos[1], pos[2])
      camera.lookAt(look[0], look[1], look[2])
      if (Number.isFinite(shot.fov)) {
        camera.fov = shot.fov
        camera.updateProjectionMatrix()
      }
      camera.updateMatrixWorld(true)
      view?.render?.(performance.now() / 1000)
      return true
    },
    runCoverageAudit(shots) {
      if (!renderer || !level?.scene || !camera || typeof renderSetup.auditGoldenShotCoverage !== 'function') return null
      return renderSetup.auditGoldenShotCoverage({ renderer, scene: level.scene, camera, shots, onBeforeShot: shot => level.stageShot?.(shot) })
    },
    getMaterialQuotas() {
      if (!renderer || !level?.scene || !camera || typeof renderSetup.auditMaterialQuotas !== 'function') return null
      return renderSetup.auditMaterialQuotas({ renderer, scene: level.scene, camera, shots: level.shots || [], onBeforeShot: shot => level.stageShot?.(shot) })
    },
    getAudit() {
      const stats = typeof view?.stats === 'function' ? view.stats() : null
      const budgetReport = typeof budget?.report === 'function' ? budget.report() : null
      return {
        booted,
        boot: { ...bootClock },
        error: bootError ? String(bootError.message || bootError) : null,
        screenState,
        mode: view?.mode || null,
        ...(typeof view?.renderAudit === 'function' ? view.renderAudit() : {}),
        scale: stats?.scale ?? 1,
        diagnostics: typeof view?.diagnostics === 'function' ? view.diagnostics() : [],
        budget: budgetReport,
        vfx: typeof vfx?.getAudit === 'function' ? vfx.getAudit() : null,
        audio: typeof audio?.getState === 'function' ? audio.getState() : null,
        match: typeof match?.getState === 'function' ? match.getState() : null,
        settings: { ...settings }
      }
    },
    transition: next => transition(next),
    triggerTestShot() {
      try {
        return weapons ? weapons.triggerPrimary() : false
      } catch {
        return false
      }
    },
    triggerTestSkill() {
      try {
        return match ? match.triggerTestSkill() : false
      } catch {
        return false
      }
    },
    setGodMode(flag = true) {
      return match ? match.setGodMode(flag) : false
    },
    killAllEnemies() {
      enemies?.killAll?.()
      return true
    },
    /** 调试 / 自动化：直接对玩家施加一次伤害（用于验证失败分支） */
    debugDamagePlayer(amount = 999) {
      match?.onPlayerDamaged({ damage: amount, angleRad: 0, severity: 1, source: 'debug' })
      return true
    },
    setPlayerPose(x, y, z, yaw, pitch) {
      if (!player) return false
      const cfg = typeof x === 'object' && x !== null ? x : { x, y, z, yaw, pitch }
      player.setPose(cfg)
      return true
    },
    getPlayerState() {
      if (!player) return null
      const st = match ? match.getState() : null
      return {
        position: [player.position.x, player.position.y, player.position.z],
        yaw: player.getYaw(),
        pitch: player.getPitch(),
        hp: st ? st.hp : null,
        armor: st ? st.armor : null
      }
    },
    aimAtWorld(tx, ty, tz) {
      if (!player) return false
      const dx = tx - player.position.x
      const dy = ty - (player.position.y + player.getEyeHeight())
      const dz = tz - player.position.z
      const horiz = Math.max(0.001, Math.hypot(dx, dz))
      player.setPose({ yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, horiz) })
      return true
    },
    spawnEnemy(kind = 'crawler', x = 0, y = 0, z = 10) {
      if (!enemies) return null
      // 自动化录屏脚本使用通用原型名（trooper / bulwark / wasp 等），映射到本作实际敌人种类
      const QA_KIND_ALIAS = { trooper: 'crawler', soldier: 'crawler', grunt: 'crawler', bulwark: 'hauler', heavy: 'hauler', elite: 'hauler', wasp: 'drone', flyer: 'drone' }
      const resolved = QA_KIND_ALIAS[kind] || kind
      const unit = enemies.spawn(resolved, 'E_south', { x, y, z, jitter: 0 })
      return unit ? { id: unit.id, kind: unit.kind, archetype: unit.kind, hp: unit.hp, maxHp: unit.maxHp } : null
    },
    listEnemies() {
      if (!enemies) return []
      // 自动化录屏契约：pos 为 [x, y, z] 数组，dead 标记存活状态
      const list = enemies.listEnemies().map(e => ({ ...e, pos: [e.x, e.y, e.z], dead: false }))
      // Boss 真实剩余血量 = 当前阶段 phaseHp + 后续阶段（applyDamage 只扣 phaseHp，u.hp 恒为初始值）
      const boss = enemies.getBossStatus({})
      if (boss && boss.visible) {
        for (const e of list) {
          if (e.isBoss) { e.hp = boss.hp; e.maxHp = boss.maxHp }
        }
      }
      return list
    },
    /** 自动化录屏契约：接收 0 基波次索引（match.jumpToWave 为 1 基波次号） */
    jumpToWave(waveIndex = 0) {
      return match ? match.jumpToWave(Number(waveIndex) + 1) : false
    },
    getGameSnapshot() {
      const ws = weapons ? weapons.getSnapshot() : null
      const ms = match ? match.getState() : null
      const bossStatus = enemies ? enemies.getBossStatus({}) : null
      return {
        screenState,
        matchActive,
        weapon: ws,
        match: ms,
        wave: { current: ms ? ms.wave : null, totalWaves: ms ? ms.waveCount : null },
        enemies: { alive: enemies ? enemies.aliveCount : 0, boss: bossStatus && bossStatus.visible ? bossStatus : null },
        enemiesAlive: enemies ? enemies.aliveCount : 0
      }
    }
  }
  if (typeof window !== 'undefined') {
    window.__FPS_QA__ = qaBridge
  }

  try {
    // ================================================================ 1. 冻结 HUD + 加载幕接管
    hud = createHudController({
      root: uiRoot,
      onStart: payload => {
        if (payload?.difficulty) selectedDifficulty = payload.difficulty
        if (Number.isInteger(payload?.weaponIndex)) selectedWeaponIndex = payload.weaponIndex
        matchActive = false
        transition('playing')
      },
      onMenuWeaponChange: idx => {
        if (Number.isInteger(idx)) selectedWeaponIndex = idx
      },
      onMenuDifficultyChange: diff => {
        if (diff) selectedDifficulty = diff
      },
      onSettingChange: (key, val) => {
        settings[key] = val
        if (key === 'masterVolume') audio?.setMasterVolume?.(val)
        else if (key === 'mouseSensitivity') player?.setSensitivity?.(val)
        else if (key === 'fov') player?.setBaseFov?.(val)
        else if (key === 'invertY') player?.setInvertY?.(val)
        else if (key === 'dynamicMusic' && audioLive()) audio.setBgmIntensity(val ? 1 : 0.55)
        // hudDensity：S05A 冻结样式未提供密度钩子，本步不改动冻结 UI（仅记录到 settings）
      },
      onResume: () => transition('playing'),
      onRestart: () => {
        matchActive = false
        transition('playing')
      },
      onReturnMenu: () => transition('menu')
    })
    reportBoot(8, 'INITIALIZING RUNTIME // NATIVE THREE.JS PBR')

    // ================================================================ 2. 音频与关卡并行加载
    audio = createAudioEngine({
      manifestUrl: resolveProjectUrl('assets/audio/audio_manifest.json'),
      baseUrl: resolveProjectUrl('')
    })
    let audioProgress = 0
    const audioTask = (async () => {
      try {
        await audio.load(p => {
          audioProgress = p.total > 0 ? p.loaded / p.total : 1
          reportBoot(16 + 22 * audioProgress, 'STREAMING AUDIO MANIFEST // CC0')
        })
        audioProgress = 1
      } catch (err) {
        console.warn('[S06] 音频清单加载失败，运行时静音：', err)
      }
    })()

    camera = new THREE.PerspectiveCamera(78, window.innerWidth / Math.max(1, window.innerHeight), 0.05, 2600)
    reportBoot(16, 'BUILDING LEVEL SCENE // PAD 07')
    level = await buildLevelScene({ camera, levelLayout })
    level.scene.add(camera)
    reportBoot(42, 'COMPILING SHADERS // IBL + BLOOM')

    const mounted = await renderSetup.mountFpsLookdev({
      canvas: stageCanvas,
      scene: level.scene,
      camera,
      presetFile,
      width: window.innerWidth,
      height: window.innerHeight,
      budgetTier
    })
    renderer = mounted.renderer
    view = mounted.view
    budget = mounted.budget
    view.use({ render(frame) { level.update?.(frame.time, camera) } })
    reportBoot(54, 'STREAMING HERO ASSETS // GLB + 4K PBR')

    screenFx = createScreenFx({ canvas: screenFxCanvas, stageCanvas, baseFov: 78 })
    vfx = createVfxSystem({ scene: level.scene, camera, stageCanvas, screenFx })

    // ================================================================ 3. 玩法模块
    input = createInput({ domElement: stageCanvas })
    world = createCollisionWorld({ level })
    player = createPlayerController({
      camera,
      input,
      world,
      onEvent: (name, data) => onPlayerEvent(name, data)
    })
    viewmodel = await createViewmodel({ camera })
    viewmodel.setVisible(false)
    reportBoot(66, 'STREAMING HERO ASSETS // GLB + 4K PBR')

    projectiles = createProjectiles({
      scene: level.scene,
      world,
      vfx,
      onPlayerHit: (damage, slot) => match?.onPlayerHit(damage, slot),
      onEngineHit: amount => match?.onEngineHit(amount)
    })
    worldFx = createWorldFx({
      scene: level.scene,
      vfx,
      audio,
      getPlayerPos: () => (player ? player.position : null),
      getEnemies: () => enemies,
      onPickup: () => match?.onPickup()
    })
    enemies = createEnemyManager({
      scene: level.scene,
      world,
      vfx,
      audio,
      projectiles,
      worldFx,
      getPlayer,
      onPlayerDamaged: payload => match?.onPlayerDamaged(payload),
      onEngineDamaged: (amount, unit) => match?.onEngineDamaged(amount, unit),
      onEnemyKilled: (unit, info) => match?.onEnemyKilled(unit, info),
      onBossPhase: (unit, phase) => match?.onBossPhase(unit, phase),
      onBossKilled: unit => match?.onBossKilled(unit),
      onBossSummon: unit => match?.onBossSummon(unit),
      onMarkPlayer: (bonus, time) => match?.onMarkPlayer(bonus, time)
    })
    weapons = createWeaponSystem({
      camera,
      world,
      viewmodel,
      vfx,
      audio,
      input,
      player,
      enemies,
      onHit: payload => match?.onHit(payload),
      onWeaponEvent: (name, payload) => match?.onWeaponEvent(name, payload)
    })
    match = createMatch({
      camera,
      input,
      player,
      weapons,
      enemies,
      worldFx,
      world,
      vfx,
      screenFx,
      audio,
      hud,
      onBossStage: on => applyBossStage(on),
      onOutcome: (result, payload) => {
        pendingOutcome = { result, payload }
        outcomeTimer = 1.5
      }
    })
    collectStageNodes()
    reportBoot(72, 'WARMING AUDIO MANIFEST // CC0')

    await audioTask
    try {
      await audio.warmUp(['explore', 'alert', 'combat'])
    } catch {
      /* 预热失败不阻断 */
    }
    reportBoot(88, 'WARMING AUDIO MANIFEST // CC0')

    // ================================================================ 4. 着色器 / 阴影预热（加载幕后方）
    vfx.prewarm?.(renderer, camera)
    // 屏幕特效层必须带一次真实采样（色散 + 径向模糊）预热，否则首次开火/技能会触发
    // 1080p 纹理上传与着色器首次链接（实测单帧 183ms 卡顿）
    screenFx.triggerChroma?.(0.05)
    screenFx.triggerRadialBlur?.({ strength: 0.05 })
    screenFx.prewarm?.(stageCanvas)
    screenFx.reset?.()
    view.prewarm?.()
    for (const id of ['G02', 'G03', 'G07']) {
      const shot = (level.shots || []).find(s => s.id === id)
      if (shot) qaBridge.setCameraShot(shot)
    }
    level.stageShot?.(null)
    viewmodel.setVisible(false)
    reportBoot(94, 'HANDOFF // MAIN MENU')

    // ================================================================ 5. 状态机 + 帧循环
    transition = next => {
      if (!ready) {
        pendingState = next
        return
      }
      if (screenState === next) return
      screenState = next
      const playing = next === 'playing'
      player.setActive(playing)
      input.setCapture(playing)
      weapons.setEnabled(playing)
      // 暂停 / 结算保留视模（结算卡有遮罩），主菜单与加载期必须隐藏（菜单舞台自带展示武器）
      viewmodel.setVisible(next !== 'menu' && next !== 'loading')
      view.setPaused(!playing)
      if (playing) {
        if (!matchActive) beginMatch()
        hud.setScreenState('playing')
        resumeAudio()
        input.requestLock()
      } else if (next === 'paused') {
        hud.setScreenState('paused')
        input.exitLock()
        screenFx.setMovementState({ sliding: false, sprinting: false, strafeSign: 0 })
      } else if (next === 'menu') {
        endMatch()
        hud.setScreenState('menu')
        input.exitLock()
        if (audioLive()) {
          audio.setBgmState('explore')
          audio.startAmbience?.()
        }
      } else if (next === 'victory' || next === 'defeat') {
        const payload = pendingOutcome?.payload || null
        pendingOutcome = null
        outcomeTimer = 0
        matchActive = false
        hud.setScreenState(next, payload)
        input.exitLock()
        weapons.setEnabled(false)
      }
    }

    input.setLockListener(locked => {
      if (!locked && screenState === 'playing' && input.everLocked) transition('paused')
    })

    function onResize() {
      const w = window.innerWidth
      const h = Math.max(1, window.innerHeight)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      view.resize(w, h, dpr)
    }
    window.addEventListener('resize', onResize)

    const fwd = new THREE.Vector3()
    const up = new THREE.Vector3(0, 1, 0)
    const weaponCtx = { sprinting: false, sliding: false, speed: 0, grounded: true, recoilPitch: 0, recoilRoll: 0, recoilZ: 0 }
    const hudFrame = {}

    function frame(timestampMs) {
      rafId = requestAnimationFrame(frame)
      const rawDt = lastMs ? Math.min(0.1, (timestampMs - lastMs) / 1000) : FIXED_DT
      lastMs = timestampMs
      const fxStep = screenFx.step(rawDt)
      const simDt = rawDt * fxStep.simScale
      const playing = screenState === 'playing'

      if (input.wasPressed('Escape')) {
        if (screenState === 'playing') transition('paused')
        else if (screenState === 'paused') transition('playing')
      }

      if (playing) {
        player.frameStart(rawDt)
        accumulator += simDt
        let steps = 0
        while (accumulator >= FIXED_DT && steps < MAX_STEPS) {
          player.fixedStep(FIXED_DT)
          accumulator -= FIXED_DT
          steps++
        }
        if (steps === MAX_STEPS) accumulator = 0
        const ms = player.getMovementState()
        screenFx.setMovementState(ms)

        player.applyToCamera(fxStep.cameraOffset)
        camera.updateMatrixWorld(true)

        weaponCtx.sprinting = ms.sprinting
        weaponCtx.sliding = ms.sliding
        weaponCtx.speed = ms.speed
        weaponCtx.grounded = ms.grounded
        weaponCtx.recoilPitch = fxStep.weaponRecoil.pitch
        weaponCtx.recoilRoll = fxStep.weaponRecoil.roll
        weaponCtx.recoilZ = fxStep.weaponRecoil.z
        weapons.update(simDt, weaponCtx)
        enemies.update(simDt)
        projectiles.update(simDt, player.position, PLAYER.height)
        worldFx.update(simDt)
        match.update(simDt)

        match.fillHudFrame(hudFrame)
        hud.updateHud(hudFrame)
        weapons.endFrame()
        match.endFrame()

        if (pendingOutcome) {
          outcomeTimer -= rawDt
          if (outcomeTimer <= 0) transition(pendingOutcome.result)
        }

        camera.getWorldDirection(fwd)
        audio.setListener(camera.position, fwd, up)
        audio.update(rawDt)
      }
      input.endFrame()

      vfx.update(playing ? simDt : 0, rawDt)
      // 单一权威渲染入口
      view.render(timestampMs / 1000)
      budget.record(rawDt * 1000, !document.hidden)
      screenFx.renderOverlay(window.innerWidth, window.innerHeight, stageCanvas)
    }

    ready = true
    bootClock.readyMs = Math.round(performance.now())
    rafId = requestAnimationFrame(frame)
    if (pendingState) {
      const next = pendingState
      pendingState = null
      transition(next)
    } else {
      // 菜单舞台首帧英雄机位（着色器首次链接）可能耗时数秒，加载幕期间继续推进进度
      reportBoot(97, 'STAGING MENU STAGE // HERO SHOT')
      transition('menu')
      await waitForMenuReady()
    }
    reportBoot(100, 'READY // MAIN MENU')
    hud.hideBootSplash()
    booted = true
    bootClock.bootedMs = Math.round(performance.now())
    const splash = document.getElementById('fps-boot-splash')
    if (splash) setTimeout(() => splash.remove(), 460)

    function dispose() {
      if (typeof window !== 'undefined' && window.__FPS_QA__ === qaBridge) delete window.__FPS_QA__
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', onResize)
      input?.dispose?.()
      weapons?.dispose?.()
      enemies?.dispose?.()
      projectiles?.dispose?.()
      worldFx?.dispose?.()
      viewmodel?.dispose?.()
      player?.dispose?.()
      vfx?.dispose?.()
      screenFx?.dispose?.()
      audio?.dispose?.()
      hud?.dispose?.()
      level?.dispose?.()
      view?.dispose?.()
      renderer?.dispose?.()
    }

    return { view, budget, hud, vfx, audio, match, dispose }
  } catch (err) {
    bootError = err
    throw err
  }

  // ---------------------------------------------------------------- 内部工具
  function collectStageNodes() {
    const scene = level?.scene
    if (!scene) return
    for (const name of ['arch_breach_gate_leaf_e_3.5', 'arch_breach_gate_leaf_w_3.5']) {
      const n = scene.getObjectByName(name)
      if (n) leavesDefault.push(n)
    }
    for (const name of ['arch_breach_gate_leaf_e_4.4', 'arch_breach_gate_leaf_w_4.4']) {
      const n = scene.getObjectByName(name)
      if (n) leavesBoss.push(n)
    }
    const debris = []
    scene.traverse(n => {
      if (n.name === 'gate_debris') debris.push(n)
    })
    debris.sort((a, b) => a.children.length - b.children.length)
    debrisLight = debris[0] || null
    debrisHeavy = debris[debris.length - 1] || null
    if (debrisLight === debrisHeavy) {
      debrisLight = null
      debrisHeavy = null
    }
    for (const child of scene.children) {
      if (child.name === 'prop_jersey_barrier' && Math.abs(child.position.z - 15.2) < 0.3) k1Barriers.push(child)
    }
  }

  /** 母机登场：换用 Boss 版闸门门扇 / 重型碎片，隐藏 K1 掩体（含碰撞），点亮核心灯 */
  function applyBossStage(on) {
    if (!level || on === bossStageOn) return
    bossStageOn = on
    for (const n of leavesDefault) n.visible = !on
    for (const n of leavesBoss) n.visible = on
    if (debrisLight) debrisLight.visible = !on
    if (debrisHeavy) debrisHeavy.visible = on
    for (const k of k1Barriers) k.visible = !on
    world?.setGroupEnabled?.('col_cov_K1_', !on)
    const core = level.scene.getObjectByName('boss_core')
    if (core) core.intensity = on ? 110 : 0
    const weak = level.scene.getObjectByName('enemy_weak')
    if (weak) weak.intensity = on ? 18 : 0
  }

  function beginMatch() {
    enemies.reset()
    projectiles.reset()
    worldFx.reset()
    vfx.reset()
    screenFx.reset()
    weapons.reset()
    player.reset()
    applyBossStage(false)
    weapons.setSlot(selectedWeaponIndex)
    viewmodel.setWeapon(selectedWeaponIndex)
    match.start({ difficulty: selectedDifficulty, weaponIndex: selectedWeaponIndex })
    matchActive = true
    accumulator = 0
    pendingOutcome = null
    outcomeTimer = 0
    screenFx.setHealthRatio(1)
    if (audioLive()) audio.startAmbience?.()
  }

  function endMatch() {
    match?.reset()
    enemies.reset()
    projectiles.reset()
    worldFx.reset()
    vfx.reset()
    screenFx.reset()
    weapons.reset()
    player.reset()
    applyBossStage(false)
    matchActive = false
    pendingOutcome = null
    outcomeTimer = 0
  }

  function onPlayerEvent(name, data) {
    if (name === 'footstep') {
      if (audioLive()) audio.play(world.zoneAt(player.position.y) > 0 ? 'footstep_metal' : 'footstep_dust')
    } else if (name === 'jump') {
      if (audioLive()) audio.play('jump')
    } else if (name === 'land') {
      if (audioLive()) audio.play('land')
      screenFx.addTrauma?.(0.14)
    } else if (name === 'slide') {
      if (audioLive()) audio.play('slide')
      vfx?.onMovementBurst?.({ position: data.position, direction: data.direction, kind: 'slide' })
    } else if (name === 'dash') {
      if (audioLive()) audio.play('dash')
      vfx?.onMovementBurst?.({ position: data.position, direction: data.direction, kind: 'dash' })
    }
  }

  async function waitForMenuReady(timeoutMs = 6000) {
    const t0 = performance.now()
    const maskGone = () => {
      const mask = document.querySelector('.fps-handoff')
      return !mask || mask.classList.contains('is-out')
    }
    while (performance.now() - t0 < timeoutMs) {
      if (maskGone()) {
        await nextFrame()
        await nextFrame()
        if (maskGone()) return true
      }
      await nextFrame()
    }
    return false
  }
}

if (typeof window !== 'undefined' && document.getElementById('stage')) {
  bootFpsGame().catch(err => console.error('[FPS Runtime Boot Error]', err))
}
