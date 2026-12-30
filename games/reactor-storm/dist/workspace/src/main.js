/**
 * Action-FPS Runtime Core Entrypoint — S08 · FPS 核心玩法整合与完整可玩试玩
 *
 * 完整闭环：loading -> menu -> playing -> paused -> victory / defeat -> restart
 *
 * 渲染与帧序契约：
 * - 仅 Lookdev Mode C，每帧唯一一次 view.render(seconds)；零 renderer.render 旁路；零逐帧 view.update。
 * - 帧序：screenFx.step -> player.fixedStep -> player.applyToCamera -> viewmodel.update ->
 *   weapons -> enemies -> wave director -> vfx -> view.render -> screenFx.renderOverlay。
 * - window.__FPS_QA__ 在异步 boot 之前同步注册；view / camera 等渲染句柄仅在 booted 之后暴露，
 *   避免官方截图脚手架在启动中途抢跑。
 */

import * as THREE from 'three'
import { mountFpsLookdev, auditGoldenShotCoverage } from './render/lookdev_setup.js'
import { buildLevelScene } from './scene/level_scene.js'
import { resolveProjectUrl } from './scene/asset_loader.js'
import { createHudController } from './ui/hud_controller.js'
import { createMenuStage } from './scene/menu_stage.js'
import { createVfxSystem } from './vfx/vfx_system.js'
import { createScreenFx } from './vfx/screen_fx.js'
import { createAudioEngine } from './audio/audio_engine.js'
import { createPlayerController } from './gameplay/player_controller.js'
import { createWeaponSystem, SKILL_DEFS } from './gameplay/weapon_system.js'
import { createViewmodelRig } from './gameplay/viewmodel_rig.js'
import { createEnemyManager } from './gameplay/enemy_ai.js'
import { createEnemyModelPool } from './gameplay/enemy_models.js'
import { createWaveDirector, POOL_COUNTS, WAVE_DEFS } from './gameplay/wave_director.js'
import { createQaTargets } from './gameplay/qa_targets.js'

const FIXED_DT = 1 / 60

/** 玩家数值：design/game_spec.json#player（生命 100 / 护甲 100 / 4s 后每秒回 25 / 1 次应急复苏） */
const PLAYER = { maxHp: 100, maxArmor: 100, armorRegenDelay: 4, armorRegenPerS: 25, revives: 1, reviveHpPct: 0.5 }

/** 出生点：北侧管廊甲板。X 偏移 1.8m 避开 portal(0,-20) 南立柱，进战斗第一眼直视中央核反应堆 */
const PLAYER_SPAWN = [1.8, 3.6, -20]

/** 结算单目标时长：六波 duration 之和 */
const MATCH_TARGET_MS = WAVE_DEFS.reduce(function (sum, w) { return sum + w.duration }, 0) * 1000
const KILL_FEED_TTL = 5
const DAMAGE_HIT_TTL = 1.1
const COMBAT_TEXT_TTL = 0.9
const NOTICE_TTL = 4.5

/**
 * S04 documented camera micro-adjustments. The S01 G04 eye point (5.5, 8.85, -8) sits inside the
 * S03 gantry beam, so the camera is shifted 1.8 m south onto the walkway edge at the same eye height
 * and with the same target. design/golden_shots.json stays untouched.
 */
const SHOT_OVERRIDES = { G04: { position: [5.5, 8.85, -6.2] } }

function resolveShot(shot) {
  const patch = shot && SHOT_OVERRIDES[shot.id]
  return patch ? { ...shot, ...patch } : shot
}

async function loadJson(url) {
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) throw new Error('Failed to load ' + url + ' (' + res.status + ')')
  return res.json()
}

/** 武器系统 id → S05 HUD WEAPON_TABLE id（不改 S05 交付文件，仅在接线层做映射） */
const HUD_WEAPON_ID = {
  weapon_primary: 'primary_rifle',
  weapon_secondary: 'secondary_shotgun',
  weapon_melee: 'melee_blade'
}

/** 击杀流：武器系统 id → 击杀者名与线稿图标 */
const WEAPON_KILL_META = {
  weapon_primary: { name: 'ARC-9', icon: 'rifle' },
  weapon_secondary: { name: 'BREACH-12', icon: 'shotgun' },
  weapon_melee: { name: 'ARC-BLADE', icon: 'blade' },
  skill_Q: { name: 'OVERCHARGE', icon: 'rifle' },
  skill_E: { name: 'ARC NOVA', icon: 'rifle' },
  skill_F: { name: 'MELTDOWN', icon: 'flame' }
}

/** 击杀流：敌军 archetype → 线稿图标键 */
const ENEMY_ICON = { crawler: 'crawler', trooper: 'trooper', wasp: 'wasp', bulwark: 'bulwark', boss: 'boss' }

const SKILL_KEYS = ['Q', 'E', 'F']
/** HUD 技能槽（与武器系统 SKILL_DEFS 的 Q/E/F 一一对应；对象常驻，零逐帧分配） */
const SKILL_SLOTS = [
  { id: 'overcharge', binding: 'Q', label: 'OVERCHARGE', icon: 'bolt', state: 'ready', chargeRatio: 1, remainingMs: 0, totalMs: 9000 },
  { id: 'arc_nova', binding: 'E', label: 'ARC NOVA', icon: 'nova', state: 'ready', chargeRatio: 1, remainingMs: 0, totalMs: 14000 },
  { id: 'meltdown', binding: 'F', label: 'MELTDOWN', icon: 'flame', state: 'ready', chargeRatio: 1, remainingMs: 0, totalMs: 22000 }
]

/** boot 各阶段耗时（ms）：加载期归因与人工审核参考 */
const bootTimeline = {}
const BOOT_T0 = typeof performance !== 'undefined' ? performance.now() : 0
function markBoot(name) {
  bootTimeline[name] = Math.round(performance.now() - BOOT_T0)
}

/**
 * 3A 启动加载幕控制器（index.html 内联的 100% 不透明 #fps-boot-splash）。
 * boot 全程把真实阶段进度与文案写回加载幕：资产流 → 着色器预热 → 主菜单舞台；
 * 加载幕仅在主菜单 3D 英雄机位渲染就绪后平滑淡出（杜绝空 3D 视口与死黑裸屏）。
 */
const bootSplash = typeof window !== 'undefined' ? (window.__FPS_BOOT_SPLASH__ || null) : null
function bootStage(label, from, to, step, etaMs) {
  if (bootSplash) bootSplash.stage(label, from, to, step, etaMs)
}
function bootCommit(ratio, label, step) {
  if (bootSplash) bootSplash.commit(ratio, label, step)
}
/** 让出一帧给浏览器重绘加载幕（rAF + 60ms 兜底：后台标签页也不会卡死 boot） */
function nextPaint() {
  return new Promise(function (resolve) {
    let settled = false
    const done = function () { if (!settled) { settled = true; resolve() } }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(done)
    setTimeout(done, 60)
  })
}

export async function bootFpsGame({
  stageCanvas = document.getElementById('stage'),
  screenFxCanvas = document.getElementById('combat-screen-fx'),
  uiRoot = document.getElementById('ui-root'),
  levelLayout = null,
  goldenShots = null,
  presetFile = null,
  budgetTier = 'base'
} = {}) {
  let screenState = 'loading'
  let booted = false
  let bootError = null
  let rafId = 0
  let lastMs = 0
  let accumulator = 0
  let clockMs = 0
  let manual = false
  let view = null
  let budget = null
  let vfx = null
  let audio = null
  let weapons = null
  let level = null
  let camera = null
  let renderer = null
  let shots = null
  let hud = null
  let menuStage = null
  let player = null
  let screenFx = null
  let viewmodel = null
  let qaTargets = null
  let pool = null
  let enemies = null
  let director = null
  let stepFrame = null
  // 屏幕特效层：活跃帧结束后必须再补一帧清屏，之后才允许完全跳过绘制
  let fxNeedsClear = true
  // 实战预热期间由 warmUpCombat() 分片驱动模拟，rAF 主循环必须让位（避免与预热步进叠加）
  let warmingUp = false

  /* ---------------------------------------------------------- 玩法状态（零逐帧分配） */
  let playerHp = PLAYER.maxHp
  let playerArmor = PLAYER.maxArmor
  let ghostHp = PLAYER.maxHp
  let bossGhost = 0
  let armorDelay = 0
  let revivesLeft = PLAYER.revives
  let reviveShield = 0
  let godMode = false
  let firing = false
  let wasLocked = false
  let lastPauseAt = 0
  let heartbeatTimer = 0
  let reactorAlarmLevel = 0
  let lastMusicState = ''
  let damageNumbers = true
  let lastResult = null

  const killFeed = []
  const damageHits = []
  const combatTexts = []
  const notices = []

  const aimScratch = new THREE.Vector3()
  const forwardVec = new THREE.Vector3()
  const upVec = new THREE.Vector3(0, 1, 0)
  const lastPlayerPos = new THREE.Vector3()
  const moveFrame = { position: null, sprinting: false, sliding: false, strafeSign: 0, grounded: true, dt: FIXED_DT }
  const vmCtx = { recoil: null, sprinting: false, sliding: false, moving: false }
  const enemyPlayer = { position: null, yaw: 0, sprinting: false, sliding: false, invulnerable: false }
  const hudBoss = { name: '', title: '', hp: 0, maxHp: 1, ghostHp: 0, phase: 1, totalPhases: 3 }
  const hudFrame = {
    hp: PLAYER.maxHp, maxHp: PLAYER.maxHp, ghostHp: PLAYER.maxHp, armor: PLAYER.maxArmor,
    weaponId: '', ammo: 0, reserve: 0, reloading: false, reloadProgress: 0, overcharge: 0,
    ads: false, spread: 0, hitConfirm: false, hitCrit: false, heat: 0, headingDeg: 180,
    core: 1, boss: null, wave: 1, totalWaves: WAVE_DEFS.length,
    kills: killFeed, damageHits: damageHits, combatText: combatTexts, notices: notices,
    banner: null, skills: SKILL_SLOTS
  }

  /* ---------------------------------------------------------- 小工具 */
  function sfx(fn) {
    if (!audio) return
    try { fn() } catch (err) { /* 音频异常不阻断玩法 */ }
  }

  function exitLock() {
    try { if (document.pointerLockElement) document.exitPointerLock() } catch (err) { /* 忽略 */ }
  }

  function pushNotice(text, tone) {
    for (let i = 0; i < notices.length; i++) {
      if (notices[i].key === text) { notices[i].ttl = NOTICE_TTL; return }
    }
    if (notices.length >= 3) notices.shift()
    notices.push({ text: text, tone: tone || 'info', key: text, createdAt: 0, durationMs: 0, ttl: NOTICE_TTL })
  }

  function pushCombatText(text, tone, scale) {
    if (!damageNumbers) return
    if (combatTexts.length >= 6) combatTexts.shift()
    combatTexts.push({
      text: text,
      tone: tone || 'normal',
      scale: scale || 1,
      x: 0.5 + (Math.random() - 0.5) * 0.28,
      y: 0.4 + (Math.random() - 0.5) * 0.14,
      age: 0,
      progress: 0
    })
  }

  function pushKillFeed(weaponId, unit, crit) {
    const meta = WEAPON_KILL_META[weaponId] || WEAPON_KILL_META.weapon_primary
    if (killFeed.length >= 4) killFeed.shift()
    killFeed.push({
      killer: meta.name,
      victim: unit.def.name,
      weaponIcon: meta.icon,
      enemyIcon: ENEMY_ICON[unit.archetype] || 'wasp',
      crit: Boolean(crit),
      ttl: KILL_FEED_TTL
    })
  }

  /* ---------------------------------------------------------- 战斗结算回调 */
  function applyPlayerDamage(info) {
    if (screenState !== 'playing' || godMode || reviveShield > 0) return
    const damage = Math.max(0, Number(info.damage) || 0)
    if (damage <= 0) return
    const angleRad = info.angleRad || 0
    const severity = info.severity === undefined ? 0.6 : info.severity
    const absorbed = Math.min(playerArmor, damage)
    playerArmor -= absorbed
    playerHp = Math.max(0, playerHp - (damage - absorbed))
    armorDelay = PLAYER.armorRegenDelay
    if (director) director.markPlayerDamaged()
    if (vfx) vfx.onPlayerDamaged({ angleRad: angleRad, severity: severity, hpRatio: playerHp / PLAYER.maxHp })
    sfx(function () { audio.playSpatialSfx('player_damage', null, 0.9) })
    if (damageHits.length >= 6) damageHits.shift()
    damageHits.push({
      angleDeg: (angleRad * 180) / Math.PI,
      intensity: Math.min(1, 0.45 + severity * 0.55),
      kind: absorbed > 0 ? 'shield' : 'damage',
      ttl: DAMAGE_HIT_TTL
    })
    if (playerHp <= 0) {
      if (revivesLeft > 0) {
        revivesLeft -= 1
        playerHp = Math.round(PLAYER.maxHp * PLAYER.reviveHpPct)
        playerArmor = PLAYER.maxArmor
        ghostHp = playerHp
        reviveShield = 2.5
        pushNotice('EMERGENCY REVIVE // ARMOR RESTORED', 'success')
        if (screenFx && screenFx.triggerEmpGlitch) screenFx.triggerEmpGlitch(0.6)
        sfx(function () { audio.playSpatialSfx('alarm_buzzer', null, 0.8) })
      } else {
        transition('defeat')
      }
    }
  }

  function onReactorDamaged(info) {
    if (!director) return
    director.damageReactor(Math.max(0, Number(info.damage) || 0))
    const ratio = director.getSnapshot().reactor.ratio
    const level = ratio <= 0.25 ? 2 : ratio <= 0.5 ? 1 : 0
    if (level !== reactorAlarmLevel) {
      reactorAlarmLevel = level
      sfx(function () { audio.setAmbientState(level > 0 ? 'critical' : 'normal') })
      if (level === 1) {
        pushNotice('REACTOR INTEGRITY 50% // STRUCTURAL WARNING', 'warning')
        sfx(function () { audio.playUi('alert', 0.8) })
      } else if (level === 2) {
        pushNotice('REACTOR INTEGRITY 25% // MELTDOWN IMMINENT', 'urgent')
        sfx(function () { audio.playUi('nuclear', 0.9) })
      }
    }
  }

  function onEnemyKilled(info) {
    if (director) director.onEnemyKilled({ unit: info.unit, crit: info.crit })
    pushKillFeed(info.weaponId, info.unit, info.crit)
    // 击杀续航：护盾回充 + 弱点击杀少量回血，防止被围攻暴毙
    playerArmor = Math.min(PLAYER.maxArmor, playerArmor + (info.crit ? 12 : 8))
    if (info.crit) playerHp = Math.min(PLAYER.maxHp, playerHp + 2)
    if (info.unit.archetype === 'boss') pushNotice('MELTDOWN OVERSEER DESTROYED', 'success')
  }

  function onBossPhase(info) {
    const titles = ['I', 'II', 'III']
    pushNotice('OVERSEER PHASE ' + titles[info.phase - 1] + ' // CORE EXPOSED', info.phase === 3 ? 'urgent' : 'warning')
    if (screenFx && screenFx.addTrauma) screenFx.addTrauma(0.5)
  }

  function onPlayerKnockback(info) {
    if (!player) return
    const dx = player.position.x - info.from.x
    const dz = player.position.z - info.from.z
    const len = Math.hypot(dx, dz) || 1
    player.applyImpulse((dx / len) * info.strength, (dz / len) * info.strength)
  }

  function onBossSelfDestruct(info) {
    const pos = info.unit.inst.holder.position
    pushNotice('CORE DETONATION // REACTOR HIT', 'urgent')
    if (vfx && vfx.onSkill) {
      vfx.onSkill('F', { position: pos, radius: 8, distanceToPlayer: pos.distanceTo(player.position), chainTargets: null })
    }
    sfx(function () { audio.playExplosion(pos, 1.0) })
    if (screenFx && screenFx.addTrauma) screenFx.addTrauma(0.8)
    if (director) director.damageReactor(220)
  }

  /* ---------------------------------------------------------- 对局生命周期 */
  function resetMatch() {
    if (director) director.reset()
    if (enemies) enemies.reset()
    if (weapons) weapons.reset()
    if (vfx) vfx.reset()
    if (screenFx) { screenFx.reset(); screenFx.setHealthRatio(1) }
    if (player) { player.reset(); player.setAds(false) }
    playerHp = PLAYER.maxHp
    playerArmor = PLAYER.maxArmor
    ghostHp = playerHp
    bossGhost = 0
    armorDelay = 0
    revivesLeft = PLAYER.revives
    reviveShield = 0
    reactorAlarmLevel = 0
    heartbeatTimer = 0
    accumulator = 0
    firing = false
    lastResult = null
    killFeed.length = 0
    damageHits.length = 0
    combatTexts.length = 0
    notices.length = 0
    sfx(function () { audio.setAmbientState('normal') })
  }

  function beginMatch() {
    resetMatch()
    if (director) {
      director.setDifficulty(hud ? hud.getState().difficulty : 'standard')
      director.start()
    }
    // 开局首帧立刻握着菜单所选武器（immediate 跳过 0.26s 切枪动画，避免 HUD 与手里武器短暂错配）
    if (weapons && hud) weapons.switchWeapon(hud.getState().menuWeapon, { immediate: true })
  }

  function applySetting(id, value) {
    if (id === 'fov') {
      if (player) player.setBaseFov(Number(value))
    } else if (id === 'sensitivity') {
      if (player) player.setLookSettings({ sensitivity: Number(value) })
    } else if (id === 'invert_y') {
      if (player) player.setLookSettings({ invertY: Boolean(value) })
    } else if (id === 'volume') {
      sfx(function () { audio.setMasterVolume(Number(value) / 100) })
    } else if (id === 'damage_numbers') {
      damageNumbers = Boolean(value)
      if (!damageNumbers) combatTexts.length = 0
    }
  }

  function unlockAudio() {
    if (!audio) return
    try {
      audio.unlock()
      audio.startAmbient()
      if (lastMusicState) audio.setCombatMusicState(lastMusicState)
    } catch (err) { /* 音频不可用不影响玩法 */ }
  }

  function requestLockSafely() {
    try { if (player) player.requestLock() } catch (err) { /* 指针锁定不可用 */ }
  }

  /**
   * boot 期隐藏实战预热：在 100% 不透明的 #fps-boot-splash 后面把「首枪 / 三技能 / 命中 / 击杀爆炸 /
   * 受击弧 / Boss 血条 / HUD 合成路径」全部真实跑一遍，把着色器编译与合成层分配全部前移到加载阶段，
   * 避免进战斗头几秒与第一枪的数秒卡顿（实测冷启动首枪 4.2s）。
   * 预热分片让出主线程：加载幕的 COMPILING SHADERS & VFX 进度（75% → 98%）实时可见，绝无死黑裸屏。
   */
  async function warmUpCombat() {
    if (!stepFrame || !hud || !enemies || !weapons || !player) return
    warmingUp = true
    /** 预热专用：按最大生命比例削血 Boss，触发阶段切换与相关 VFX（弱点击杀倍率归一，避免伤害被放大） */
    function bossDamage(unit, ratio) {
      enemies.applyDamage(unit.id, {
        damage: unit.maxHp * ratio,
        crit: true,
        armorDamage: 99999,
        weaponWeakMult: unit.def.weakMult || 1,
        weaponId: 'weapon_primary'
      })
    }
    const prevScreen = screenState
    const prevVolume = audio ? audio.getVolumes().master : 0.8
    const prevGod = godMode
    try {
      if (audio) audio.setMasterVolume(0)
      godMode = true
      screenState = 'playing'
      hud.setScreenState('playing')
      viewmodel.setVisible(true)
      menuStage.setActive(false)
      player.applyToCamera(null)
      const ids = []
      let bossUnit = null
      const poses = [
        // 近处一批：围攻玩家，覆盖近战 / 射击 / 俯冲 / 冲撞 / Boss 技能
        ['crawler', -3.2, 0, -14],
        ['crawler', -2.0, 0, -13],
        ['crawler', 3.6, 0, -14],
        ['trooper', -1.2, 0, -14],
        ['trooper', 2.6, 0, -13],
        ['wasp', 1.4, 3.6, -14],
        ['wasp', -1.8, 4.4, -12],
        ['wasp', 3.2, 3.2, -12],
        ['bulwark', 4.2, 0, -14],
        ['bulwark', -4.6, 0, -12],
        ['boss', 0, 0, -11],
        // 反应堆旁一批：覆盖「打堆芯」目标分支
        ['crawler', -3.0, 0, -3.2],
        ['trooper', 3.2, 0, -3.0],
        ['wasp', 0, 4.5, -3.5]
      ]
      for (let i = 0; i < poses.length; i++) {
        const unit = enemies.spawn(poses[i][0], { x: poses[i][1], y: poses[i][2], z: poses[i][3] })
        if (!unit) continue
        ids.push(unit.id)
        if (poses[i][0] === 'boss') bossUnit = unit
      }
      // 真实跑一段 AI 交战（1/30 步长 ≈ 9 秒模拟）：把敌军开火 / 迫击 / 俯冲 / 冲撞 / 光束与命中 VFX
      // 的一次性着色器编译全部前移到加载期；godMode 期间玩家不掉血，堆芯伤害因导演未启动被丢弃
      for (let f = 0; f < 270; f++) {
        stepFrame(1 / 30)
        if (bossUnit && !bossUnit.dead) {
          if (f === 60) bossDamage(bossUnit, 0.45)
          else if (f === 150) bossDamage(bossUnit, 0.35)
          else if (f === 240) bossDamage(bossUnit, 99)
        }
        if (f % 30 === 29) {
          bootCommit(0.75 + ((f + 1) / 270) * 0.17, 'COMPILING SHADERS & VFX', 'shaders')
          await nextPaint()
        }
      }
      bootCommit(0.93, 'COMPILING SHADERS & VFX', 'shaders')
      await nextPaint()
      for (let w = 0; w < 3; w++) {
        weapons.switchWeapon(w)
        weapons.update(1)
        weapons.triggerPrimary(level.shootableMeshes)
        stepFrame(1 / 60)
      }
      const keys = ['Q', 'E', 'F']
      for (let k = 0; k < keys.length; k++) {
        weapons.triggerSkill(keys[k], level.shootableMeshes)
        stepFrame(1 / 60)
      }
      for (let i = 0; i < ids.length; i++) {
        enemies.applyDamage(ids[i], { damage: 99999, crit: true, armorDamage: 99999, weaponWeakMult: 1, weaponId: 'weapon_primary' })
      }
      stepFrame(1 / 60)
      applyPlayerDamage({ angleRad: 0.5, damage: 12, severity: 0.6 })
      stepFrame(1 / 60)
      stepFrame(1 / 60)
      bootCommit(0.98, 'COMPILING SHADERS & VFX', 'shaders')
      await nextPaint()
    } catch (err) {
      console.warn('[FPS] combat warm-up skipped:', err && err.message)
    }
    resetMatch()
    // 预热期间 HUD 会把菜单武器同步成最后使用的近战武器，这里恢复为菜单默认高亮的 ARC-9
    if (hud && hud.selectMenuWeapon) hud.selectMenuWeapon(0, { source: 'warmup' })
    // 预热收尾再显式归位一次视模：绝不允许残留 pendingIndex 把开局武器换成近战割刀
    if (viewmodel && viewmodel.setWeaponImmediate) viewmodel.setWeaponImmediate(0)
    godMode = prevGod
    if (audio) audio.setMasterVolume(prevVolume)
    viewmodel.setVisible(false)
    screenState = prevScreen
    warmingUp = false
  }

  // Register QA bridge synchronously BEFORE async Lookdev prewarm so browser QA never hits a null race
  let transition = next => { screenState = next }
  const qaBridge = {
    get view() { return booted ? view : null },
    getAudit() {
      const stats = typeof view?.stats === 'function' ? view.stats() : null
      const budgetReport = typeof budget?.report === 'function' ? budget.report() : null
      return {
        booted,
        error: bootError ? String(bootError.message || bootError) : null,
        bootTimeline: Object.assign({}, bootTimeline),
        // 启动完成（加载幕淡出、booted=true）之前对外一律报告 loading：
        // 预热期内部会临时切到 playing 跑真实交战，若如实暴露会让 QA / 截图脚手架在预热中途抢跑
        // （误判已启动、误测帧时间与 HUD 遮挡）。用户视角此刻也确实仍是 100% 不透明加载幕。
        screenState: booted ? screenState : 'loading',
        manual,
        mode: view?.mode || null,
        scale: stats?.scale ?? 1,
        diagnostics: typeof view?.diagnostics === 'function' ? view.diagnostics() : [],
        budget: budgetReport,
        hp: playerHp,
        maxHp: PLAYER.maxHp,
        armor: playerArmor,
        revives: revivesLeft,
        viewmodel: viewmodel ? {
          visible: viewmodel.isVisible(),
          weaponIndex: viewmodel.getWeaponIndex(),
          pendingSwitch: viewmodel.hasPendingSwitch ? viewmodel.hasPendingSwitch() : false
        } : null,
        vfx: typeof vfx?.getAudit === 'function' ? vfx.getAudit() : null,
        audio: typeof audio?.getAudit === 'function' ? audio.getAudit() : null,
        enemies: enemies ? enemies.getSnapshot() : null,
        wave: director ? director.getSnapshot() : null,
        pool: pool ? pool.stats() : null,
        lastResult
      }
    },
    transition: next => transition(next),
    triggerTestShot: () => (weapons && level ? weapons.triggerPrimary(level.shootableMeshes) : false),
    triggerTestSkill: (key = 'E') => (weapons && level ? weapons.triggerSkill(key, level.shootableMeshes) : false),
    switchTestWeapon: index => (weapons ? weapons.switchWeapon(index) : false),
    setTestAds: flag => (weapons ? (weapons.setAds(Boolean(flag)), true) : false),
    getWeaponSnapshot: () => (weapons ? weapons.getSnapshot() : null),
    /** 枪口挂点当前世界坐标与屏幕像素（用于连拍对齐自检） */
    getMuzzleInfo() {
      if (!viewmodel || !camera) return null
      const p = viewmodel.getMuzzleWorld(new THREE.Vector3())
      const n = p.clone().project(camera)
      const w = window.innerWidth
      const h = window.innerHeight
      return {
        world: [p.x, p.y, p.z],
        uv: [n.x * 0.5 + 0.5, n.y * 0.5 + 0.5],
        px: [(n.x * 0.5 + 0.5) * w, (1 - (n.y * 0.5 + 0.5)) * h],
        inFront: n.z >= -1 && n.z <= 1
      }
    },
    get camera() { return booted ? camera : null },
    setCameraShot(rawShot) {
      if (!camera || !rawShot || !Array.isArray(rawShot.position)) return false
      const shot = resolveShot(rawShot)
      const look = shot.target || shot.lookAt || [0, 1.5, 0]
      camera.position.set(shot.position[0], shot.position[1], shot.position[2])
      camera.lookAt(look[0], look[1], look[2])
      if (shot.fov) {
        camera.fov = shot.fov
        camera.updateProjectionMatrix()
      }
      camera.updateMatrixWorld(true)
      // S04 photography needs a live clock (rain streaks, TAA, beacon pulse).
      if (view && typeof view.setPaused === 'function') view.setPaused(false)
      return true
    },
    runCoverageAudit() {
      if (!renderer || !level || !camera || !Array.isArray(shots) || !shots.length) return null
      return auditGoldenShotCoverage({ renderer, scene: level.scene, camera, shots, width: 640, height: 360 })
    },
    get scene() { return booted && level ? level.scene : null },
    get ui() { return hud ? hud.getState() : null },
    get kitMeta() { return hud ? hud.kitMeta : null },
    get menuStage() { return menuStage ? menuStage.getState() : null },
    selectMenuWeapon: index => (hud ? hud.selectMenuWeapon(index, { source: 'qa' }) : false),
    setDifficulty: id => (hud ? hud.setDifficulty(id, { source: 'qa' }) : false),
    setNav: id => (hud ? hud.setNav(id, { source: 'qa' }) : false),
    setColorScheme: scheme => (hud ? hud.setScheme(scheme) : false),
    getRenderInfo() {
      if (!renderer) return null
      const info = renderer.info
      return {
        triangles: info.render.triangles,
        calls: info.render.calls,
        geometries: info.memory.geometries,
        textures: info.memory.textures
      }
    },
    getMaterialQuotas() {
      return level && typeof level.getMaterialQuotas === 'function' ? level.getMaterialQuotas() : null
    },

    /* ---------------------------------------------- S06 确定性连拍 / 靶标钩子 */
    setManual(flag) {
      manual = Boolean(flag)
      if (manual) clockMs = lastMs || (typeof performance !== 'undefined' ? performance.now() : 0)
      else lastMs = 0
      return manual
    },
    manualFrame(dtMs = 1000 / 60, count = 1) {
      if (typeof stepFrame !== 'function') return null
      const dt = Math.min(100, Math.max(0.1, Number(dtMs) || 16.667)) / 1000
      const n = Math.max(1, Math.min(600, count | 0))
      for (let i = 0; i < n; i++) stepFrame(dt)
      return clockMs
    },
    spawnTestTargets: specs => (qaTargets ? qaTargets.spawn(specs || []) : null),
    clearTestTargets() {
      if (!qaTargets) return false
      qaTargets.clear()
      return true
    },
    listTestTargets: () => (qaTargets ? qaTargets.list() : []),
    setPlayerPose(pose) {
      if (!player) return false
      player.setPose(pose || {})
      return true
    },
    aimAtWorld(x, y, z) {
      if (!player) return null
      const eyeY = player.position.y + player.getEyeHeight()
      const dx = x - player.position.x
      const dy = y - eyeY
      const dz = z - player.position.z
      const yaw = Math.atan2(-dx, -dz)
      const pitch = Math.atan2(dy, Math.hypot(dx, dz))
      player.setPose({ yaw, pitch })
      return { yaw, pitch }
    },
    aimAtTarget(id, weak = true) {
      if (!qaTargets) return null
      const p = qaTargets.getAimPoint(id, weak !== false)
      if (!p) return null
      return qaBridge.aimAtWorld(p.x, p.y, p.z)
    },
    applyTestDamage(opts = {}) {
      if (!vfx) return null
      if (opts.hp !== undefined) playerHp = Math.max(0, Math.min(PLAYER.maxHp, opts.hp))
      vfx.onPlayerDamaged({
        angleRad: opts.angleRad === undefined ? 0.6 : opts.angleRad,
        severity: opts.severity === undefined ? 0.9 : opts.severity,
        hpRatio: playerHp / PLAYER.maxHp
      })
      return { hp: playerHp }
    },
    setTestHealthRatio(ratio) {
      if (screenFx) screenFx.setHealthRatio(ratio)
      if (ratio >= 1) playerHp = PLAYER.maxHp
      return true
    },
    resetTestState() {
      if (weapons) weapons.reset()
      if (vfx) vfx.reset()
      if (screenFx) screenFx.reset()
      playerHp = PLAYER.maxHp
      accumulator = 0
      return true
    },

    /* ---------------------------------------------- S08 玩法闭环调试钩子（仅供 QA / 自检） */
    startMatch() {
      beginMatch()
      transition('playing')
      return true
    },
    setGodMode(flag) {
      godMode = Boolean(flag)
      return godMode
    },
    spawnEnemy(archetype, x, y, z) {
      if (!enemies) return null
      const unit = enemies.spawn(archetype, { x: x, y: y, z: z })
      return unit ? { id: unit.id, archetype: unit.archetype, hp: unit.hp } : null
    },
    listEnemies() {
      if (!enemies) return []
      return enemies.units.map(function (u) {
        const p = u.inst.holder.position
        return { id: u.id, archetype: u.archetype, hp: Math.round(u.hp), armor: Math.round(u.armor), state: u.state, dead: u.dead, pos: [p.x, p.y, p.z], yaw: u.yaw }
      })
    },
    damageEnemy(id, damage, crit) {
      if (!enemies) return null
      const unit = enemies.applyDamage(id, { damage: damage, crit: Boolean(crit), armorDamage: damage * 0.5, weaponWeakMult: 1, weaponId: 'weapon_primary' })
      return unit ? { hp: Math.round(unit.hp), dead: unit.dead } : null
    },
    killAllEnemies() {
      if (!enemies) return 0
      let n = 0
      const ids = enemies.units.map(function (u) { return u.id })
      for (let i = 0; i < ids.length; i++) {
        const unit = enemies.applyDamage(ids[i], { damage: 99999, crit: false, armorDamage: 99999, weaponWeakMult: 1, weaponId: 'weapon_primary' })
        if (unit) n++
      }
      return n
    },
    jumpToWave(index) {
      return director ? director.jumpToWave(index) : -1
    },
    damageReactor(amount) {
      if (!director) return null
      director.damageReactor(amount)
      return director.getSnapshot().reactor
    },
    setPlayerHealth(hp, armor) {
      if (hp !== undefined) playerHp = Math.max(0, Math.min(PLAYER.maxHp, hp))
      if (armor !== undefined) playerArmor = Math.max(0, Math.min(PLAYER.maxArmor, armor))
      return { hp: playerHp, armor: playerArmor }
    },
    getPlayerState() {
      if (!player) return null
      return {
        position: [player.position.x, player.position.y, player.position.z],
        yaw: player.getYaw(),
        pitch: player.getPitch(),
        locked: player.isLocked(),
        dashCharges: player.getDashCharges()
      }
    },
    getGameSnapshot() {
      return {
        screenState,
        player: { hp: playerHp, armor: playerArmor, revives: revivesLeft, ghostHp: ghostHp },
        wave: director ? director.getSnapshot() : null,
        enemies: enemies ? enemies.getSnapshot() : null,
        weapon: weapons ? weapons.getSnapshot() : null,
        music: lastMusicState
      }
    }
  }
  if (typeof window !== 'undefined') {
    window.__FPS_QA__ = qaBridge
  }

  try {
    // S07 音频：最早创建并启动清单预载，让解码（浏览器后台线程）与场景搭建并行，boot 结束前收口
    bootStage('MOUNTING LOOKDEV MODE C', 0.02, 0.13, 'assets', 4000)
    audio = createAudioEngine()
    const audioReady = audio.loadManifest().then(function (res) {
      if (res && res.ok === false) console.warn('[FPS] audio manifest unavailable:', res.reason)
      return res
    }).catch(function (err) {
      console.warn('[FPS] audio manifest load failed:', err && err.message)
      return null
    })

    const layout = levelLayout || await loadJson(resolveProjectUrl('design/level_layout.json'))
    const shotsDoc = goldenShots || await loadJson(resolveProjectUrl('design/golden_shots.json'))
    shots = (Array.isArray(shotsDoc) ? shotsDoc : (shotsDoc.shots || [])).map(resolveShot)
    camera = new THREE.PerspectiveCamera(78, window.innerWidth / Math.max(1, window.innerHeight), 0.08, 260)
    bootStage('LOADING INDUSTRIAL HALL & HERO MODELS', 0.14, 0.52, 'assets', 40000)
    level = await buildLevelScene(layout)

    const mounted = await mountFpsLookdev({
      canvas: stageCanvas,
      scene: level.scene,
      camera,
      bindings: level.bindings,
      presetFile: presetFile || new URL('./render/lookdev_preset.json', import.meta.url).href,
      foundation: level.foundation,
      passes: level.passes,
      width: window.innerWidth,
      height: window.innerHeight,
      budgetTier
    })
    renderer = mounted.renderer
    view = mounted.view
    budget = mounted.budget
    bootStage('LOADING INDUSTRIAL HALL & HERO MODELS', 0.54, 0.62, 'assets', 8000)

    screenFx = createScreenFx({ canvas: screenFxCanvas, stageCanvas, baseFov: 78 })
    // 真实第一人称视模：加载 S03 三把武器 GLB 并挂到相机子节点（camera 同时加入场景以便受光/编译）
    viewmodel = await createViewmodelRig({ camera, scene: level.scene })
    viewmodel.setVisible(false)
    vfx = createVfxSystem({ scene: level.scene, camera, stageCanvas, screenFx, viewmodel })
    bootStage('COMPILING SHADERS & VFX', 0.63, 0.7, 'shaders', 6000)
    // Prewarm VFX + ScreenFX + viewmodel shaders during boot to eliminate first-shot compilation stall
    vfx.prewarm?.(renderer, camera)
    screenFx.prewarm?.(stageCanvas)
    player = createPlayerController({
      camera,
      domElement: stageCanvas,
      bounds: level.bindings.bounds,
      floorY: level.bindings.floor,
      colliders: level.colliders,
      walkMeshes: level.walkMeshes,
      spawn: PLAYER_SPAWN,
      onEvent: function (name, payload) {
        if (screenState !== 'playing') return
        if (name === 'footstep') sfx(function () { audio.playFootstep(payload.material, null, payload.sprinting ? 0.7 : 0.5) })
        else if (name === 'jump') sfx(function () { audio.playSpatialSfx('jump', null, 0.6) })
        else if (name === 'land') sfx(function () { audio.playSpatialSfx('land', null, 0.7) })
        else if (name === 'slide') sfx(function () { audio.playSpatialSfx('slide', null, 0.8) })
        else if (name === 'dash') sfx(function () { audio.playSpatialSfx('dash', null, 0.8) })
      }
    })
    enemyPlayer.position = player.position
    qaTargets = createQaTargets({ scene: level.scene, shootableMeshes: level.shootableMeshes })

    // 敌军模型池：boot 阶段一次性实例化 5 类 S03 GLB，运行期零克隆 / 零着色器重编译
    pool = createEnemyModelPool({ scene: level.scene, shootableMeshes: level.shootableMeshes })
    await pool.prepare(POOL_COUNTS)
    bootStage('COMPILING SHADERS & VFX', 0.71, 0.75, 'shaders', 12000)

    enemies = createEnemyManager({
      scene: level.scene,
      shootableMeshes: level.shootableMeshes,
      pool,
      colliders: level.colliders,
      bounds: level.bindings.bounds,
      floorY: level.bindings.floor,
      vfx,
      audio,
      camera,
      reactorCenter: new THREE.Vector3(0, 0, 0),
      reactorAlertRadius: 9,
      onPlayerDamaged: function (info) { applyPlayerDamage(info) },
      onReactorDamaged: function (info) { onReactorDamaged(info) },
      onEnemyKilled: function (info) { onEnemyKilled(info) },
      onBossPhase: function (info) { onBossPhase(info) },
      onPlayerKnockback: function (info) { onPlayerKnockback(info) },
      onBossSelfDestruct: function (info) { onBossSelfDestruct(info) }
    })

    director = createWaveDirector({
      enemies,
      spawns: layout.spawns || {},
      onStateChange: function (info) {
        if (info.musicState && info.musicState !== lastMusicState) {
          lastMusicState = info.musicState
          sfx(function () { audio.setCombatMusicState(lastMusicState) })
        }
      },
      onVictory: function (info) {
        lastResult = info
        transition('victory')
      },
      onDefeat: function (info) {
        lastResult = info
        transition('defeat')
      }
    })

    weapons = createWeaponSystem({
      camera,
      scene: level.scene,
      vfx,
      audio,
      viewmodel,
      queryEnemies: function (opts) {
        const found = enemies.query(opts)
        if (found.length) return found
        return qaTargets.query(opts)
      },
      onHitTarget: function (hit) {
        if (!hit || !hit.enemyId) return
        camera.getWorldDirection(aimScratch)
        const unit = enemies.applyDamage(hit.enemyId, {
          damage: hit.damage,
          crit: hit.crit,
          armorDamage: hit.armorDamage,
          armorMult: hit.armorMult,
          weaponWeakMult: hit.weaponWeakMult,
          direction: aimScratch,
          weaponId: hit.weaponId
        })
        if (!unit) return
        if (unit.invulnTimer > 0) {
          pushCombatText('IMMUNE', 'miss', 0.9)
          return
        }
        pushCombatText(String(Math.round(unit.lastDamage || hit.damage)), hit.crit ? 'crit' : 'normal', hit.crit ? 1.25 : 1)
      },
      onAreaDamage: function (info) {
        enemies.applyAreaDamage(info)
      }
    })

    menuStage = await createMenuStage({ scene: level.scene, camera })

    hud = createHudController({
      root: uiRoot,
      onStart: function () {
        unlockAudio()
        requestLockSafely()
        transition('playing')
      },
      onResume: function () {
        requestLockSafely()
        transition('playing')
      },
      onRestart: function () {
        // 暂停态重开需显式重置；结算态重开由 transition('playing') 统一处理，避免 beginMatch 重复执行
        if (screenState === 'paused') beginMatch()
        requestLockSafely()
        transition('playing')
      },
      onReturnMenu: function () {
        transition('menu')
      },
      onMenuWeaponChange: function (index) {
        menuStage.setWeapon(index)
        sfx(function () { audio.playUi('click', 0.5) })
      },
      onMenuDifficultyChange: function (id) {
        if (director) director.setDifficulty(id)
        sfx(function () { audio.playUi('click', 0.5) })
      },
      onMenuNav: function () {
        sfx(function () { audio.playUi('click', 0.45) })
      },
      onSettingChange: function (id, value) {
        applySetting(id, value)
      },
      onExit: function () {
        hud.setLoadingState({
          mode: 'ready',
          title: 'SESSION TERMINATED',
          code: 'EXIT',
          keyHint: 'COLD SHUTDOWN',
          detail: 'REACTOR ENTERING COLD SHUTDOWN // SAFE TO CLOSE THIS WINDOW',
          tipText: 'PRESS F5 TO REBOOT'
        })
        transition('loading')
      }
    })
    hud.setWeaponSilhouettes(menuStage.getSilhouettes())
    const bootSettings = hud.getState().settings
    applySetting('fov', bootSettings.fov)
    applySetting('sensitivity', bootSettings.sensitivity)
    applySetting('invert_y', bootSettings.invert_y)
    applySetting('volume', bootSettings.volume)
    applySetting('damage_numbers', bootSettings.damage_numbers)
    director.setDifficulty(hud.getState().difficulty)

    transition = next => {
      const prev = screenState
      screenState = next
      if (next === 'playing' && (prev === 'menu' || prev === 'loading' || prev === 'victory' || prev === 'defeat')) {
        beginMatch()
      }
      if (next === 'menu') resetMatch()
      if (next === 'victory' || next === 'defeat') {
        firing = false
        exitLock()
        if (director) {
          hud.setResultSummary({
            elapsedMs: Math.round(director.getSnapshot().elapsedSec * 1000),
            durationMs: MATCH_TARGET_MS
          })
        }
        lastMusicState = next === 'victory' ? 'victory' : 'defeat'
        sfx(function () { audio.setCombatMusicState(lastMusicState) })
      }
      if (next === 'menu') {
        lastMusicState = 'explore'
        sfx(function () { audio.setCombatMusicState('explore') })
      }
      if (next === 'paused') {
        firing = false
        // 暂停必须释放指针锁定：否则鼠标事件仍被画布吃掉，暂停面板按钮点不到
        exitLock()
        sfx(function () { audio.playUi('pauseOpen', 0.6) })
      }
      hud.setScreenState(next)
      const inMenu = next === 'menu'
      menuStage.setActive(inMenu)
      if (inMenu) menuStage.applyCamera()
      else menuStage.restoreCamera()
      if (viewmodel) viewmodel.setVisible(next === 'playing')
      // 菜单态保持 Lookdev 时钟运行（暴雨 / 警示灯 / TAA 均为实时），仅暂停与结算冻结
      view.setPaused(next !== 'playing' && next !== 'menu')
    }

    /**
     * 严格镜像 @prism/vfx 屏幕特效引擎的 hasAnyOverlay 判定：
     * 全部通道空闲时 render() 只会 clear 一次画布，跳过它视觉零变化（preserveDrawingBuffer:false，
     * 已呈现内容不再重绘），省掉每帧一次 1080p 清屏与一层画布合成。
     */
    function fxOverlayActive() {
      const st = screenFx && screenFx.raw && screenFx.raw.state
      if (!st) return true
      const status = st.status || {}
      const lowHp = st.hpRatio < 0.35 ? (0.35 - st.hpRatio) / 0.35 : 0
      return (
        st.chroma > 0.015 ||
        st.radial > 0.015 ||
        st.emp > 0.015 ||
        lowHp > 0.01 ||
        (st.waves ? st.waves.length : 0) > 0 ||
        st.speedLines > 0.015 ||
        (st.arcs ? st.arcs.length : 0) > 0 ||
        st.hitFlash > 0.01 ||
        status.shieldCrack > 0.01 ||
        status.frost > 0.01 ||
        status.burn > 0.01 ||
        status.heal > 0.01
      )
    }

    function onResize() {
      const w = window.innerWidth
      const h = Math.max(1, window.innerHeight)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      view.resize(w, h, dpr)
      fxNeedsClear = true
    }

    function onMouseDown(e) {
      if (screenState !== 'playing') return
      if (!player.isLocked()) requestLockSafely()
      if (e.button === 0) {
        firing = true
        weapons.triggerPrimary(level.shootableMeshes)
      }
      if (e.button === 2) {
        weapons.setAds(true)
        player.setAds(true)
        sfx(function () { audio.playSpatialSfx('ads_focus', null, 0.5) })
      }
    }

    function onMouseUp(e) {
      if (e.button === 0) firing = false
      if (e.button === 2) {
        weapons.setAds(false)
        player.setAds(false)
      }
    }

    function onWheel(e) {
      if (screenState !== 'playing' || !weapons) return
      const total = weapons.arsenal.length
      const current = weapons.getSnapshot().weaponId
      const index = weapons.arsenal.findIndex(function (w) { return w.id === current })
      const next = (index + (e.deltaY > 0 ? 1 : total - 1)) % total
      if (weapons.switchWeapon(next)) sfx(function () { audio.playSpatialSfx('weapon_switch', null, 0.6) })
    }

    function onContextMenu(e) {
      if (screenState === 'playing') e.preventDefault()
    }

    function onPointerLockChange() {
      const locked = player.isLocked()
      if (screenState === 'playing' && wasLocked && !locked) {
        lastPauseAt = performance.now()
        transition('paused')
      }
      wasLocked = locked
    }

    function onKeyDown(e) {
      if (e.code === 'Escape') {
        if (screenState === 'playing') transition('paused')
        else if (screenState === 'paused' && performance.now() - lastPauseAt > 250) {
          requestLockSafely()
          transition('playing')
          sfx(function () { audio.playUi('pauseClose', 0.6) })
        }
      }
      if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
        const index = Number(e.code.slice(5)) - 1
        if (screenState === 'menu') hud.selectMenuWeapon(index, { source: 'keyboard' })
        else if (screenState === 'playing' && weapons.switchWeapon(index)) {
          sfx(function () { audio.playSpatialSfx('weapon_switch', null, 0.6) })
        }
      }
      if (screenState !== 'playing') return
      if (e.code === 'KeyR') weapons.startReload()
      if (e.repeat) return
      if (e.code === 'KeyQ') weapons.triggerSkill('Q', level.shootableMeshes)
      if (e.code === 'KeyE') weapons.triggerSkill('E', level.shootableMeshes)
      if (e.code === 'KeyF') weapons.triggerSkill('F', level.shootableMeshes)
    }

    window.addEventListener('resize', onResize)
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('wheel', onWheel, { passive: true })
    window.addEventListener('contextmenu', onContextMenu)
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerlockchange', onPointerLockChange)

    markBoot('assetsReady')
    // 音频清单在 boot 结束前收口（最多等 120s，超时也照常进入菜单）
    await Promise.race([audioReady, new Promise(function (resolve) { setTimeout(resolve, 120000) })])
    markBoot('audioReady')
    sfx(function () { audio.startAmbient() })
    player.applyToCamera(null)

    let showcaseTick = 0

    /** 单帧权威步进：模拟 + 唯一一次 Lookdev Mode C 绘制 + 独立屏幕层绘制 */
    stepFrame = function stepFrameImpl(rawDt) {
      clockMs += rawDt * 1000

      const fxStep = screenFx.step(rawDt)
      const simDt = rawDt * fxStep.simScale

      if (screenState === 'playing') {
        accumulator += simDt
        let moveState = null
        while (accumulator >= FIXED_DT) {
          moveState = player.fixedStep(FIXED_DT)
          accumulator -= FIXED_DT
        }

        // Authoritative frame order: camera world pose updated BEFORE viewmodel / weapons / VFX
        const baseFov = player.getBaseFov()
        const adsFov = weapons.getAdsFov()
        const fov = adsFov ? baseFov + (adsFov - baseFov) * weapons.getAdsBlend() : baseFov
        player.applyToCamera(fxStep.cameraOffset, fov)

        let moving = false
        if (moveState) {
          moveFrame.position = player.position
          moveFrame.sprinting = moveState.sprinting
          moveFrame.sliding = moveState.sliding
          moveFrame.strafeSign = moveState.strafeSign
          moveFrame.grounded = moveState.grounded
          moveFrame.dt = FIXED_DT
          vfx.setMovementState(moveFrame)
          moving = lastPlayerPos.distanceToSquared(player.position) > 1e-7
          lastPlayerPos.copy(player.position)
        }
        vmCtx.recoil = fxStep.weaponRecoil
        vmCtx.sprinting = moveFrame.sprinting
        vmCtx.sliding = moveFrame.sliding
        vmCtx.moving = moving
        viewmodel.update(simDt, vmCtx)

        weapons.update(simDt)
        if (firing) weapons.triggerPrimary(level.shootableMeshes)

        enemyPlayer.yaw = player.getYaw()
        enemyPlayer.sprinting = moveFrame.sprinting
        enemyPlayer.sliding = moveFrame.sliding
        enemyPlayer.invulnerable = player.isInvulnerable() || reviveShield > 0 || godMode
        enemies.update(simDt, enemyPlayer)
        director.update(simDt)
        vfx.update(simDt, rawDt)

        // 护甲回充 / 复苏保护 / 低血心跳
        armorDelay = Math.max(0, armorDelay - simDt)
        if (armorDelay <= 0 && playerArmor < PLAYER.maxArmor) {
          playerArmor = Math.min(PLAYER.maxArmor, playerArmor + PLAYER.armorRegenPerS * simDt)
        }
        reviveShield = Math.max(0, reviveShield - simDt)
        if (ghostHp > playerHp) ghostHp = Math.max(playerHp, ghostHp - 28 * rawDt)
        else ghostHp = playerHp
        if (playerHp / PLAYER.maxHp < 0.35) {
          heartbeatTimer -= rawDt
          if (heartbeatTimer <= 0) {
            heartbeatTimer = 0.85
            sfx(function () { audio.playSpatialSfx('heartbeat', null, 0.7) })
          }
        } else {
          heartbeatTimer = 0
        }
        screenFx.setHealthRatio(playerHp / PLAYER.maxHp)

        // HUD 事件流老化（击杀流 / 受击弧 / 伤害飘字 / 通知）
        for (let i = killFeed.length - 1; i >= 0; i--) {
          killFeed[i].ttl -= rawDt
          if (killFeed[i].ttl <= 0) killFeed.splice(i, 1)
        }
        for (let i = damageHits.length - 1; i >= 0; i--) {
          const hit = damageHits[i]
          hit.ttl -= rawDt
          if (hit.ttl <= 0) { damageHits.splice(i, 1); continue }
          hit.intensity = Math.max(0.05, hit.intensity * Math.exp(-2.2 * rawDt))
        }
        for (let i = combatTexts.length - 1; i >= 0; i--) {
          const entry = combatTexts[i]
          entry.age += rawDt
          if (entry.age >= COMBAT_TEXT_TTL) { combatTexts.splice(i, 1); continue }
          entry.progress = entry.age / COMBAT_TEXT_TTL
        }
        for (let i = notices.length - 1; i >= 0; i--) {
          notices[i].ttl -= rawDt
          if (notices[i].ttl <= 0) notices.splice(i, 1)
        }

        camera.getWorldDirection(forwardVec)
        audio.updateListener(camera.position, forwardVec, upVec)
        audio.update()

        const ws = weapons.getSnapshot()
        for (let i = 0; i < SKILL_SLOTS.length; i++) {
          const key = SKILL_KEYS[i]
          const slot = SKILL_SLOTS[i]
          const cd = (ws.skills && ws.skills[key]) || 0
          const total = ((SKILL_DEFS[key] && SKILL_DEFS[key].cooldown) || 1) * 1000
          slot.totalMs = total
          if (cd > 0) {
            slot.state = 'cooldown'
            slot.remainingMs = cd * 1000
            slot.chargeRatio = Math.max(0, Math.min(1, 1 - (cd * 1000) / total))
          } else {
            slot.state = 'ready'
            slot.remainingMs = 0
            slot.chargeRatio = 1
          }
        }

        const waveSnap = director.getSnapshot()
        if (waveSnap.musicState !== lastMusicState) {
          lastMusicState = waveSnap.musicState
          sfx(function () { audio.setCombatMusicState(lastMusicState) })
        }
        const enemySnap = enemies.getSnapshot()
        const boss = enemySnap.boss
        if (boss) {
          hudBoss.name = boss.name
          hudBoss.title = boss.title
          hudBoss.hp = boss.hp
          hudBoss.maxHp = boss.maxHp
          hudBoss.phase = boss.phase
          hudBoss.totalPhases = boss.totalPhases
          if (bossGhost < boss.hp) bossGhost = boss.hp
          bossGhost = Math.max(boss.hp, bossGhost - boss.maxHp * 0.12 * rawDt)
          hudBoss.ghostHp = bossGhost
          hudFrame.boss = hudBoss
        } else {
          hudFrame.boss = null
          bossGhost = 0
        }

        hudFrame.hp = playerHp
        hudFrame.maxHp = PLAYER.maxHp
        hudFrame.ghostHp = ghostHp
        hudFrame.armor = playerArmor
        hudFrame.ammo = ws.ammo
        hudFrame.reserve = ws.reserve
        hudFrame.ads = ws.ads
        hudFrame.spread = ws.spread
        hudFrame.hitConfirm = ws.hitConfirm
        hudFrame.hitCrit = ws.hitCrit
        hudFrame.heat = ws.heat
        hudFrame.overcharge = Math.min(1, (ws.overchargeShots || 0) / 6)
        hudFrame.weaponId = HUD_WEAPON_ID[ws.weaponId] || ws.weaponId
        hudFrame.reloading = ws.reloading
        hudFrame.reloadProgress = ws.reloadProgress
        hudFrame.headingDeg = ((180 - (player.getYaw() * 180) / Math.PI) % 360 + 360) % 360
        hudFrame.core = waveSnap.reactor.ratio
        hudFrame.wave = waveSnap.wave
        hudFrame.totalWaves = waveSnap.totalWaves
        hudFrame.banner = waveSnap.banner
        hud.updateHud(hudFrame)
      }

      if (screenState === 'menu') {
        menuStage.update(rawDt, clockMs / 1000)
        showcaseTick += rawDt
        if (showcaseTick >= 0.1) {
          showcaseTick = 0
          hud.setShowcaseRect(menuStage.getShowcaseRect())
        }
      }

      // Single authoritative Render Core B + Lookdev Mode C draw per frame
      view.render(clockMs / 1000)
      budget.record(rawDt * 1000, !document.hidden)
      if (fxOverlayActive()) {
        screenFx.renderOverlay(window.innerWidth, window.innerHeight)
        fxNeedsClear = true
      } else if (fxNeedsClear) {
        screenFx.renderOverlay(window.innerWidth, window.innerHeight)
        fxNeedsClear = false
      }
    }

    function frame(timestampMs) {
      rafId = requestAnimationFrame(frame)
      if (manual) {
        // 确定性连拍：模拟只由 manualFrame() 推进；这里仅重绘当前状态，保证截图稳定并让 TAA 收敛
        if (view) view.render(clockMs / 1000)
        if (screenFx) screenFx.renderOverlay(window.innerWidth, window.innerHeight)
        return
      }
      if (warmingUp) {
        // 预热期间模拟由 warmUpCombat() 分片驱动；这里只保持时钟连续，避免与预热步进叠加
        lastMs = timestampMs
        return
      }
      const rawDt = lastMs ? Math.min(0.1, (timestampMs - lastMs) / 1000) : FIXED_DT
      lastMs = timestampMs
      stepFrame(rawDt)
    }

    rafId = requestAnimationFrame(frame)

    // 帧步进就绪后再做隐藏实战预热（预热依赖 stepFrame），随后原子地进入菜单并置 booted
    markBoot('warmStart')
    await warmUpCombat()
    markBoot('warmEnd')
    bootCommit(0.99, 'DEPLOYING MENU STAGE', 'menu')
    transition('menu')
    // 主菜单 3D 英雄机位至少渲染 2 帧真实画面后，才允许淡出加载幕（杜绝空 3D 视口穿帮）
    await nextPaint()
    await nextPaint()
    markBoot('menuRendered')
    bootCommit(1, 'REACTOR HALL ONLINE', 'menu')
    await new Promise(function (resolve) { setTimeout(resolve, 240) })
    if (bootSplash) await bootSplash.dismiss()
    markBoot('splashDismissed')
    booted = true

    // 仅在 ?diag=1 下暴露运行时句柄，供性能归因探针逐个旁路子系统（正常游玩不挂载）
    if (typeof window !== 'undefined' && /[?&]diag=1/.test(window.location.search)) {
      window.__FPS_RUNTIME__ = {
        view, budget, hud, vfx, screenFx, audio, enemies, director, weapons, player, menuStage, viewmodel, level, pool
      }
    }

    function dispose() {
      if (typeof window !== 'undefined' && window.__FPS_QA__ === qaBridge) {
        delete window.__FPS_QA__
      }
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerlockchange', onPointerLockChange)
      player.dispose()
      qaTargets.clear()
      if (enemies) enemies.dispose()
      if (pool) pool.dispose()
      viewmodel.dispose()
      vfx.dispose()
      screenFx.dispose()
      audio.dispose()
      menuStage.dispose()
      hud.dispose()
      level.dispose()
      view.dispose()
      renderer.dispose()
    }

    return { view, budget, hud, vfx, audio, enemies, director, weapons, player, dispose }
  } catch (err) {
    bootError = err
    throw err
  }
}

if (typeof window !== 'undefined' && document.getElementById('stage')) {
  bootFpsGame().catch(err => {
    console.error('[FPS Runtime Boot Error]', err)
    // 启动失败时加载幕必须给出可读诊断，而不是永远停在进度条上
    if (window.__FPS_BOOT_SPLASH__) window.__FPS_BOOT_SPLASH__.fail(String((err && err.message) || err))
  })
}
