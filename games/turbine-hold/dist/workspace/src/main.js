/**
 * Action-FPS Runtime Core Entrypoint（S08 完整可玩整合版）
 *
 * 生命周期：loading -> menu -> playing -> paused -> victory / defeat -> restart
 *
 * S08 范围（严格遵守 S05 UI 视觉冻结）：
 *   - workspace/src/ui/*、menu_stage.js、#fps-boot-splash 样式零改动；真实局内数据只经 hud.updateHud(frame) 注入
 *   - 玩法全部在 workspace/src/gameplay/*（玩家控制器 / 武器与技能 / 敌人 AI / 对局导演 / 会话）
 *   - S06 viewmodel rig 与特效、S07 音频引擎在此接线；harness 切到「玩家真实操控」模式
 *   - 100% 不透明加载幕：HTML 第 0 帧起覆盖，主菜单英雄机位渲染 ≥2 帧后平滑淡出
 *
 * 渲染契约（与 S04 / S06 一致）：
 *   - Lookdev Mode C；每帧唯一一次 view.render(timestampMs / 1000)
 *   - 零 renderer.render(...) 绕过；零逐帧 view.update(preset)
 *   - window.__FPS_QA__ 在异步 boot 之前同步注册
 */

import * as THREE from 'three'
import { mountFpsLookdev, auditGoldenShotCoverage } from './render/lookdev_setup.js'
import { buildLevelScene } from './scene/level_scene.js'
import { createMenuStage } from './scene/menu_stage.js'
import { createHudController } from './ui/hud_controller.js'
import { createScreenFx } from './vfx/screen_fx.js'
import { createVfxSystem } from './vfx/vfx_system.js'
import { createCombatHarness } from './vfx/combat_harness.js'
import { createAudioEngine } from './audio/audio_engine.js'
import { createGameSession } from './gameplay/game_session.js'
import { ENEMY_DEFS, WAVE_DEFS } from './gameplay/game_config.js'

const FIXED_DT = 1 / 60
const MIN_SPLASH_MS = 1600
const SCREEN_FX_BASE_FOV = 78

/** S04 覆盖率审计用：读取 8 大黄金机位（拍摄脚本以项目根为 web root） */
async function loadGoldenShots() {
  try {
    const res = await fetch('../design/golden_shots.json', { cache: 'no-store' })
    if (!res.ok) return []
    const doc = await res.json()
    return (doc.shots || []).slice(0, 8)
  } catch {
    return []
  }
}

/** boot 预热机位（控制平台俯瞰主战场 = G01 黄金机位；局内由真实玩家相机接管） */
const PREVIEW_SHOT = { position: [0, 6.2, 20.5], target: [0, 3.2, -4], fov: 62 }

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
  let bootError = null
  let rafId = 0
  let lastMs = 0
  let view = null
  let budget = null
  let level = null
  let renderer = null
  let camera = null
  let hud = null
  let menuStage = null
  let screenFx = null
  let vfx = null
  let harness = null
  let audio = null
  let session = null
  let stressReport = null
  let captureMode = false
  let bootWarmup = null
  let warming = false
  let warmPose = null
  let shotsCache = null
  let menuFrames = 0
  let splashHidden = false
  let pendingResult = null
  const bootStartMs = typeof performance !== 'undefined' ? performance.now() : 0
  const settings = { mouseSensitivity: 1, masterVolume: 0.8, fov: 78, invertY: false, hudDensity: 'STANDARD' }
  let selectedWeaponIdx = 0
  let selectedDifficulty = 'standard'
  let forceFreshStart = false

  // Register QA bridge synchronously BEFORE async boot so browser QA never hits a null race
  let transition = next => {
    screenState = next
  }
  const qaBridge = {
    get view() {
      return view
    },
    get camera() {
      return camera
    },
    get scene() {
      return level ? level.scene : null
    },
    get menuStage() {
      return menuStage
    },
    get session() {
      return session
    },
    /** S08 诊断用：stepFrame 各子系统的实时引用（只读暴露，供性能归因脚本包裹计时） */
    get internals() {
      return { level, vfx, hud, screenFx, harness, budget, renderer }
    },
    setCameraShot(shot) {
      captureMode = true
      if (session) session.stop()
      if (harness) harness.setActive(false)
      if (menuStage) menuStage.setActive(false)
      if (view) view.setPaused(false)
      const look = shot.target || shot.lookAt || [0, 1.5, 0]
      camera.position.set(shot.position[0], shot.position[1], shot.position[2])
      camera.lookAt(look[0], look[1], look[2])
      if (shot.fov) {
        camera.fov = shot.fov
        camera.updateProjectionMatrix()
      }
      camera.updateMatrixWorld(true)
      return true
    },
    async runCoverageAudit(shots) {
      const list = shots || shotsCache || (shotsCache = await loadGoldenShots())
      if (!list.length) return { bareFloorRatios: [], error: 'no shots' }
      const ratios = auditGoldenShotCoverage({
        renderer,
        scene: level.scene,
        camera,
        shots: list,
        width: 640,
        height: 360
      })
      return { bareFloorRatios: ratios, width: 640, height: 360, shotIds: list.map(s => s.id || '') }
    },
    getMaterialQuotas() {
      return level ? level.getMaterialQuotas() : null
    },
    getAudit() {
      const stats = typeof view?.stats === 'function' ? view.stats() : null
      const budgetReport = typeof budget?.report === 'function' ? budget.report() : null
      const frame = session ? session.frame : null
      return {
        booted,
        error: bootError ? String(bootError.message || bootError) : null,
        screenState,
        bootWarmup,
        mode: view?.mode || null,
        scale: stats?.scale ?? 1,
        diagnostics: typeof view?.diagnostics === 'function' ? view.diagnostics() : [],
        budget: budgetReport,
        hp: frame ? frame.hp : 100,
        maxHp: frame ? frame.maxHp : 100,
        ui: hud ? hud.getState() : null,
        menuStage: menuStage ? menuStage.getState() : null,
        session: session ? session.getAudit() : null,
        vfx: vfx
          ? vfx.getAudit({
              render: {
                mode: view?.mode || null,
                scale: stats?.scale ?? 1,
                diagnostics: typeof view?.diagnostics === 'function' ? view.diagnostics() : [],
                viewUpdateCalls: 0,
                viewUpdateCallsSource: 'static-scan：workspace/src 内零 view.update 调用点'
              },
              taa: { presetUpdateCalls: 0 },
              harness: harness ? harness.getState() : null
            })
          : null,
        audio: audio ? audio.getAudit() : null
      }
    },
    transition: next => transition(next),
    // 真实战斗触发：局内走 gameplay 武器系统（QA 连发 / 手动验证共用）
    triggerTestShot: () => (session && session.isPlaying() ? session.qaFire() : harness ? harness.qaFire() : false),
    triggerTestSkill: () => (session && session.isPlaying() ? session.qaSkill() : harness ? harness.qaSkill() : false),
    // ── S09 官方 4 幕录屏脚本契约（pipeline/stages/s09_package/record-gameplay-showcase.py）──
    // 只读快照 + 受控摆拍；不改动任何玩法规则，仅在 QA 桥上被显式调用时生效
    getPlayerState() {
      if (!session) return null
      const p = session.player
      return { position: [p.position.x, p.position.y, p.position.z], yaw: p.getYaw(), pitch: p.getPitch() }
    },
    setPlayerPose(pose = {}) {
      if (!session) return false
      const p = session.player
      if (typeof pose.x === 'number' && typeof pose.z === 'number') {
        p.position.set(pose.x, typeof pose.y === 'number' ? pose.y : p.position.y, pose.z)
        if (p.velocity) p.velocity.set(0, 0, 0)
      }
      if (typeof pose.yaw === 'number' || typeof pose.pitch === 'number') {
        p.setLook(
          typeof pose.yaw === 'number' ? pose.yaw : p.getYaw(),
          typeof pose.pitch === 'number' ? pose.pitch : p.getPitch()
        )
      }
      return true
    },
    aimAtWorld(x, y, z) {
      if (!session) return false
      const p = session.player
      const dx = x - p.position.x
      const dy = y - (p.position.y + p.getEyeHeight())
      const dz = z - p.position.z
      p.setLook(Math.atan2(-dx, -dz), Math.atan2(dy, Math.max(0.05, Math.hypot(dx, dz))))
      return true
    },
    listEnemies() {
      if (!session) return []
      const units = session.enemies.units
      const out = []
      for (let i = 0; i < units.length; i++) {
        const u = units[i]
        if (!u.alive) continue
        out.push({
          id: u.id,
          archetype: u.def.id,
          name: u.def.name,
          pos: [u.position.x, u.position.y, u.position.z],
          hp: u.hp,
          maxHp: u.maxHp,
          yaw: u.yaw,
          dead: false,
          isBoss: Boolean(u.def.isBoss)
        })
      }
      return out
    },
    spawnEnemy(archetype, x, y, z) {
      if (!session) return null
      const raw = String(archetype || '').trim().toLowerCase()
      if (!raw) return null
      const id = ENEMY_DEFS[raw]
        ? raw
        : ENEMY_DEFS['enemy_' + raw]
          ? 'enemy_' + raw
          : Object.keys(ENEMY_DEFS).find(k => k.includes(raw) || raw.includes(k.replace(/^enemy_/, '')))
      if (!id) return null
      const unit = session.enemies.spawn(id, 'north_gate')
      if (!unit) return null
      unit.position.set(x, y, z)
      unit.velocity.set(0, 0, 0)
      unit.lastX = x
      unit.lastZ = z
      unit.path = null
      unit.repathTimer = 0
      if (unit.def.flying) {
        // 悬浮单位就地进入悬停攻击态，避免飞回远端空域槽位脱离镜头
        unit.approachPos.set(x, y, z)
        unit.slotPos.set(x, y, z)
        unit.state = 'hover'
        unit.stateTimer = 0.5
      }
      return { id: unit.id, archetype: unit.def.id, pos: [x, y, z], hp: unit.hp }
    },
    killAllEnemies() {
      if (!session) return false
      session.enemies.reset()
      return true
    },
    jumpToWave(index) {
      if (!session) return false
      const idx = Math.max(0, Math.min(WAVE_DEFS.length - 1, Math.floor(Number(index) || 0)))
      session.director.beginWave(idx)
      return idx
    },
    getGameSnapshot() {
      if (!session) return null
      const boss = session.enemies.getBoss()
      const df = session.director.getFrame()
      const sf = session.frame
      return {
        wave: { totalWaves: WAVE_DEFS.length, label: df.waveLabel },
        weapon: { id: sf.weaponId, ammo: sf.ammo },
        enemies: {
          count: session.enemies.getAliveCount(),
          boss: boss
            ? {
                name: boss.def.name,
                title: boss.def.name,
                hp: boss.hp,
                maxHp: boss.maxHp,
                phase: boss.phase,
                hudVisible: Boolean(df.boss && df.boss.visible)
              }
            : null
        }
      }
    },
    setGodMode(flag) {
      return session ? session.setGodMode(flag) : false
    }
  }
  if (typeof window !== 'undefined') {
    window.__FPS_QA__ = qaBridge
  }

  try {
    camera = new THREE.PerspectiveCamera(78, window.innerWidth / Math.max(1, window.innerHeight), 0.08, 260)

    hud = createHudController({
      root: uiRoot,
      onStart: ({ difficulty, weaponIndex } = {}) => {
        selectedDifficulty = difficulty || selectedDifficulty
        if (Number.isInteger(weaponIndex)) selectedWeaponIdx = weaponIndex
        if (audio) {
          // 按钮点击即有效用户手势：解锁 AudioContext 后挂环境床（配乐状态由对局导演驱动）
          Promise.resolve(audio.unlock())
            .then(() => {
              audio.startAmbient()
            })
            .catch(() => {})
        }
        transition('playing')
      },
      onMenuWeaponChange: idx => {
        selectedWeaponIdx = idx
        if (menuStage) menuStage.setWeapon(idx)
      },
      onMenuDifficultyChange: value => {
        selectedDifficulty = value
      },
      onResume: () => transition('playing'),
      onRestart: () => {
        forceFreshStart = true
        transition('playing')
      },
      onReturnMenu: () => transition('menu'),
      onSettingChange: (key, value) => {
        settings[key] = value
        if (key === 'masterVolume' && audio) audio.setVolumes({ master: Number(value) || 0 })
      },
      onNavSelect: () => {}
    })
    hud.setScreenState('loading')
    hud.setBootProgress(8, 'LOADING ASSETS · HALL TH-07')

    level = await buildLevelScene(levelLayout)
    hud.setBootProgress(52, 'LOADING ASSETS · 47 GLB · PBR 4K')

    menuStage = await createMenuStage({ scene: level.scene, camera, level })
    menuStage.setWeapon(selectedWeaponIdx)
    hud.setBootProgress(66, 'MOUNTING MENU STAGE · S03 GLB')

    // S06：零 TAA WebGL2 屏幕层 + Prism VFX 动态 SDK 引擎 + 真实战斗上下文 harness
    screenFx = createScreenFx({ canvas: screenFxCanvas, stageCanvas, baseFov: SCREEN_FX_BASE_FOV })
    vfx = createVfxSystem({ scene: level.scene, camera, stageCanvas, screenFx, platformFloorY: 4.5 })
    harness = await createCombatHarness({ scene: level.scene, camera, level, vfx, screenFx, platformFloorY: 4.5 })
    hud.setBootProgress(78, 'ARMING VFX · PRISM VFX DYNAMIC SDK')

    const mounted = await mountFpsLookdev({
      canvas: stageCanvas,
      scene: level.scene,
      camera,
      bindings: level.bindings,
      presetFile,
      width: window.innerWidth,
      height: window.innerHeight,
      budgetTier,
      foundation: level.foundation
    })
    renderer = mounted.renderer
    view = mounted.view
    budget = mounted.budget
    hud.setBootProgress(90, 'COMPILING SHADERS · LOOKDEV MODE C')

    // 预热 VFX 着色器 + 120Hz 全动作压力自检（boot 阶段一次性执行，结果记忆化供审计读取）
    camera.position.set(PREVIEW_SHOT.position[0], PREVIEW_SHOT.position[1], PREVIEW_SHOT.position[2])
    camera.lookAt(PREVIEW_SHOT.target[0], PREVIEW_SHOT.target[1], PREVIEW_SHOT.target[2])
    camera.updateMatrixWorld(true)
    vfx.prewarm(renderer, camera)
    // viewmodel 近场点光钳制（须在 Lookdev 挂载后安装，包裹其材质补丁）
    harness.installLightGuard()
    stressReport = vfx.runStressSelfCheck()
    screenFx.prewarm()

    // S07：清单驱动音频引擎（boot 期只加载清单 + 分级预解码，不创建可闻上下文）
    try {
      audio = createAudioEngine({ manifestUrl: 'assets/audio/audio_manifest.json' })
      await audio.loadManifest({})
      // S08：全量音轨在加载幕后面一次性解码完成（实测后台补解码会在局内首 5 秒制造主线程长帧：
      // QA idle P95 35ms / >50ms 占比 2.2%，且首次敌方开火可能因未解码而丢声），故改为 boot 期全量 await。
      hud.setBootProgress(93, 'DECODING AUDIO · WEAPONS + BGM')
      try {
        await audio.preload({
          prefixes: ['weapon:', 'bgm:', 'event:', 'loop:', 'ambient:'],
          concurrency: 6,
          onProgress: (done, total) => {
            const pct = 93 + Math.min(4, Math.round((done / Math.max(1, total)) * 4))
            hud.setBootProgress(pct, 'DECODING AUDIO · ' + done + '/' + total)
          }
        })
      } catch (err) {
        console.warn('[FPS Runtime] audio preload partial failure:', err && err.message ? err.message : err)
      }
      audio.setVolumes({ master: settings.masterVolume })
      audio.autoUnlock(window)
    } catch (err) {
      console.warn('[FPS Runtime] audio engine unavailable:', err && err.message ? err.message : err)
      audio = null
    }

    // S08：真实玩法会话（玩家 / 武器 / 敌人 / 对局导演），仅在进入局内时接管相机与 viewmodel
    session = createGameSession({
      scene: level.scene,
      camera,
      level,
      hud,
      vfx,
      screenFx,
      harness,
      audio,
      settings,
      domElement: stageCanvas,
      onOutcome: result => {
        pendingResult = result
        transition(result && result.outcome === 'victory' ? 'victory' : 'defeat')
      },
      onPauseRequest: () => {
        if (screenState === 'playing') transition('paused')
      },
      onToast: (message, tone, durationMs) => hud.pushToast({ message, tone, durationMs })
    })
    hud.setBootProgress(97, 'ARMING GAMEPLAY · WAVES + AI')

    transition = next => {
      const prev = screenState
      screenState = next
      hud.setScreenState(next, next === 'victory' || next === 'defeat' ? pendingResult : null)
      if (next !== 'victory' && next !== 'defeat') pendingResult = null
      if (menuStage) {
        menuStage.setActive(next === 'menu' && !captureMode)
        if (next === 'menu') menuStage.setWeapon(selectedWeaponIdx)
      }
      if (view) view.setPaused(next !== 'playing')

      if (next === 'playing') {
        if (session) {
          if (prev === 'paused' && !forceFreshStart && session.isPlaying()) session.setPaused(false)
          else session.start({ difficulty: selectedDifficulty, weaponIndex: selectedWeaponIdx })
        } else if (harness) {
          harness.setActive(true)
        }
        if (audio) audio.setAmbientLevel(1)
      } else if (next === 'paused') {
        if (session && session.isPlaying()) session.setPaused(true)
        if (audio) audio.setAmbientLevel(0.25)
      } else if (next === 'menu') {
        if (session) session.stop()
        if (harness) harness.setActive(false)
        if (audio) {
          audio.setAmbientLevel(1)
          audio.setCombatMusicState('explore', { fadeSec: 1.0 })
        }
      } else if (next === 'victory' || next === 'defeat') {
        if (session) session.player.releaseLock()
      }
      forceFreshStart = false

      // 外部（连拍 / QA 脚本）在加载幕淡出前直接切到局内：立即收起加载幕，避免遮住首张连拍
      if (!splashHidden && next !== 'menu' && next !== 'loading') {
        splashHidden = true
        booted = true
        hud.setBootProgress(100, 'READY · DEPLOY TO HOLD THE LINE')
        hud.hideBootSplash()
        document.querySelector('#fps-boot-splash')?.remove()
      }
    }

    function onResize() {
      const w = window.innerWidth
      const h = Math.max(1, window.innerHeight)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      view.resize(w, h, dpr)
    }

    window.addEventListener('resize', onResize)

    transition('menu')

    // 着色器预编译（同步完成于 boot 内）：加载幕后面真实渲染 5 帧「全动作爆发 + 三把 viewmodel + 敌方签名特效」，
    // 把首次开火 / 首次近战 / 首次敌人攻击的 VFX 着色器编译成本挪到 boot（否则首发会卡 3s）。
    {
      const warmT0 = typeof performance !== 'undefined' ? performance.now() : 0
      warming = true
      // S08：预热机位改用「局内玩家平台视角」，并把全部敌人实例摆进视野渲染若干帧。
      // 实测：沿用主菜单英雄机位预热时，首次进入局内那一帧 view.render 阻塞 0.64s、
      // 首波敌人出现那一帧阻塞 1.45s（玩家视野内的几何 / 4K PBR 贴图 / 敌人材质与阴影深度程序此前从未上传编译）。
      const deckPose = { position: PREVIEW_SHOT.position, target: PREVIEW_SHOT.target, fov: 78 }
      const backPose = {
        position: PREVIEW_SHOT.position,
        target: [PREVIEW_SHOT.position[0], PREVIEW_SHOT.target[1], PREVIEW_SHOT.position[2] + 30],
        fov: 78
      }
      warmPose = deckPose
      camera.position.set(deckPose.position[0], deckPose.position[1], deckPose.position[2])
      camera.lookAt(deckPose.target[0], deckPose.target[1], deckPose.target[2])
      camera.fov = deckPose.fov
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld(true)
      harness.setActive(true)
      harness.warmup()
      const warmPos = new THREE.Vector3(0, 6.0, 14.5)
      const warmDir = new THREE.Vector3(0, -0.2, 1).normalize()
      for (const kind of ['welder_flame', 'drone_hover', 'shield_break', 'burn_dissolve', 'tank_blast']) {
        vfx.onEnemySignature(kind, { position: warmPos, direction: warmDir, target: null, floorY: 4.5 })
      }
      const restoreEnemies = session && session.enemies && session.enemies.prewarm ? session.enemies.prewarm(camera) : null
      for (let i = 0; i < 3; i++) stepFrame(warmT0 + i * (1000 / 60))
      // 再朝平台背后（玩家转身可见）补 2 帧，覆盖南侧几何与贴图
      warmPose = backPose
      for (let i = 3; i < 5; i++) stepFrame(warmT0 + i * (1000 / 60))
      if (restoreEnemies) restoreEnemies()
      warmPose = null
      vfx.reset()
      screenFx.reset()
      harness.setActive(false)
      warming = false
      bootWarmup = {
        frames: 5,
        ms: Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - warmT0),
        pose: 'player-deck'
      }
    }

    function stepFrame(timestampMs) {
      const rawDt = lastMs ? Math.min(0.1, (timestampMs - lastMs) / 1000) : FIXED_DT
      lastMs = timestampMs

      level.update(timestampMs / 1000)

      // S06：屏幕层时钟（玩家真实操控模式下 timeScale 恒为 1）→ 相机 / viewmodel → VFX 世界步进
      const timeScale = harness && !captureMode ? harness.computeTimeScale(rawDt) : 1
      const feedback = screenFx.step(rawDt * timeScale)

      if (!captureMode) {
        if (screenState === 'menu') {
          menuStage.update(timestampMs / 1000, rawDt)
          if (warmPose) {
            // S08 boot 预热：临时覆盖主菜单英雄机位，改用局内玩家平台视角渲染（不动冻结的 menu_stage.js）
            camera.position.set(warmPose.position[0], warmPose.position[1], warmPose.position[2])
            camera.lookAt(warmPose.target[0], warmPose.target[1], warmPose.target[2])
            if (Math.abs(camera.fov - warmPose.fov) > 0.01) {
              camera.fov = warmPose.fov
              camera.updateProjectionMatrix()
            }
            camera.updateMatrixWorld(true)
          }
        } else if (screenState === 'playing' && session) {
          session.update(rawDt, feedback)
        }
      }
      const vfxDt = screenState === 'playing' || screenState === 'menu' || captureMode ? feedback.simDt : 0
      vfx.update(vfxDt, vfxDt > 0 ? feedback.realDt : 0)

      if (session && screenState === 'playing' && !captureMode) hud.updateHud(session.frame)

      // Single authoritative Render Core B + Lookdev Mode C draw per frame
      view.render(timestampMs / 1000)
      screenFx.renderOverlay(stageCanvas.width, stageCanvas.height)
      budget.record(rawDt * 1000, !document.hidden)

      // 加载幕：主菜单英雄机位渲染 ≥2 帧且最短展示时间达标后平滑淡出
      if (!splashHidden && screenState === 'menu' && !warming) {
        menuFrames += 1
        const now = typeof performance !== 'undefined' ? performance.now() : 0
        if (menuFrames >= 2 && now - bootStartMs >= MIN_SPLASH_MS) {
          splashHidden = true
          booted = true
          hud.setBootProgress(100, 'READY · DEPLOY TO HOLD THE LINE')
          hud.hideBootSplash()
        }
      }
    }

    function frame(timestampMs) {
      rafId = requestAnimationFrame(frame)
      stepFrame(timestampMs)
    }

    rafId = requestAnimationFrame(frame)

    function dispose() {
      if (typeof window !== 'undefined' && window.__FPS_QA__ === qaBridge) {
        delete window.__FPS_QA__
      }
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', onResize)
      if (session) session.dispose()
      if (audio) audio.dispose()
      if (harness) harness.dispose()
      if (vfx) vfx.dispose()
      if (screenFx) screenFx.dispose()
      hud.dispose()
      if (menuStage) menuStage.dispose()
      level.dispose()
      view.dispose()
      renderer.dispose()
    }

    return { view, budget, hud, menuStage, screenFx, vfx, harness, audio, session, stressReport, dispose }
  } catch (err) {
    bootError = err
    throw err
  }
}

if (typeof window !== 'undefined' && document.getElementById('stage')) {
  // 预设按模块位置解析（import.meta.url），workspace 与 dist（源码位于 workspace/src/）两种布局均成立
  bootFpsGame({ presetFile: new URL('./render/lookdev_preset.json', import.meta.url).href }).catch(err =>
    console.error('[FPS Runtime Boot Error]', err)
  )
}
