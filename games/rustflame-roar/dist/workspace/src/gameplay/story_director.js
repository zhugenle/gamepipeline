/**
 * Story Director · 实机叙事导演 (S06 · 锈焰轰鸣)
 *
 * 单源：design/world_story.json（经 design_loader.js 归一化）。
 * - 开场定调：4 镜 13.5s 实机运镜（高空远景 → 低机位横移 → Boss 提前亮相 → 交还第一人称），可跳过
 * - Boss 出场：3 镜 6.5s（撞穿管廊 → 环形车道跟拍 → 正对车头定格 + 名牌 + 弱点扫描），可跳过
 * - 胜利尾声：2 镜 2.6s（残骸燃烧 → 拉回第一人称），可跳过
 * - 8 条局内动态播报（边缘通讯卡，非阻塞），含铁颚频段劫持与延迟触发
 * - 运镜只用 Matrix4.lookAt 计算相机朝向，不使用 Object3D.lookAt；机位全部落在净空区域
 */

import * as THREE from 'three'
import { loadProjectDesignBundle, extractReadableText } from './design_loader.js'

const UP = new THREE.Vector3(0, 1, 0)

export function createStoryDirector({
  camera = null,
  hud = null,
  audio = null,
  vfx = null,
  level = null,
  boss = null,
  getPlayerPose = () => null,
  onCinematicStart = null,
  onCinematicEnd = null,
  onBeat = null
} = {}) {
  let design = null
  let active = null
  let beatQueue = []
  const fired = new Set()
  const _eye = new THREE.Vector3()
  const _target = new THREE.Vector3()
  const _m = new THREE.Matrix4()
  const _q = new THREE.Quaternion()
  const _pos = new THREE.Vector3()
  const _dir = new THREE.Vector3()
  let bossHome = null
  // 过场镜头触发的喷火流句柄：跳过（skip）与自然结束都必须熄灭，否则火舌会残留整局
  let flameShotActive = false

  async function init() {
    design = await loadProjectDesignBundle({})
    return design
  }

  function getDesign() {
    return design
  }

  function beats() {
    return Array.isArray(design?.narrativeBeats) ? design.narrativeBeats : []
  }

  function pushBeat(id) {
    const beat = beats().find(b => b && b.id === id)
    if (!beat || fired.has(id)) return false
    fired.add(id)
    const hijack = /铁颚|劫持/.test(String(beat.speaker || '') + String(beat.channel || ''))
    hud?.pushRadioBeat?.({
      speakerName: beat.speaker || '老驼',
      channel: beat.channel || '',
      text: beat.line || '',
      tone: hijack ? 'danger' : 'ally',
      durationMs: Math.round((beat.duration_sec || 5) * 1000)
    })
    audio?.playNarrative?.(id)
    onBeat?.({ id, beat, hijack })
    if (id === 'beat_03_hijack') beatQueue.push({ id: 'beat_04_second_pump', delay: (beat.duration_sec || 5) + 2 })
    return true
  }

  function trigger(event) {
    if (event === 'opening_end') return pushBeat('beat_01_breach')
    if (event === 'pump_1') return pushBeat('beat_02_first_pump')
    if (event === 'pump_2') return pushBeat('beat_03_hijack')
    if (event === 'pump_3') return pushBeat('beat_05_last_pump')
    if (event === 'boss_intro_end') return pushBeat('beat_06_boss_intro')
    if (event === 'boss_p2') return pushBeat('beat_07_weakpoint')
    if (event === 'boss_death_end') return pushBeat('beat_08_victory')
    return false
  }

  /* ------------------------------------------------------------------ 运镜 */

  function applyShot(shot, t01) {
    if (!camera) return
    const from = shot.position
    const to = shot.target
    _eye.set(from[0], from[1], from[2])
    _target.set(to[0], to[1], to[2])
    if (Array.isArray(shot.drift)) _eye.addScaledVector(_dir.set(shot.drift[0], shot.drift[1], shot.drift[2]), t01)
    if (shot.trackBoss && boss?.actor) {
      _target.copy(boss.actor.position)
      _target.y = 2.4
    }
    if (shot.frontOfBoss && boss?.actor) {
      const yaw = boss.unit?.yaw || 0
      _eye.set(boss.actor.position.x - Math.sin(yaw) * 11, 2.4, boss.actor.position.z - Math.cos(yaw) * 11)
      _target.set(boss.actor.position.x, 2.4, boss.actor.position.z)
    }
    _m.lookAt(_eye, _target, UP)
    _q.setFromRotationMatrix(_m)
    camera.position.copy(_eye)
    camera.quaternion.copy(_q)
    const fov = shot.fov || 50
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld(true)
  }

  function startSequence(kind, shots, { onEnd = null, titleCard = null } = {}) {
    active = { kind, shots, index: 0, elapsed: 0, onEnd, titleCard, total: shots.reduce((s, x) => s + (x.duration_sec || 2), 0), shownTitle: false }
    hud?.setLetterbox?.(true, { stampLines: kind === 'opening' ? ['乌焦盆地 · 铬牙炼油堡', '行动代号「铆钉」'] : kind === 'boss_intro' ? ['铬牙帮领主 · 铁颚', '环形车道'] : ['行动完成', '油库压力回落绿区'] })
    hud?.setCinemaSubtitle?.('')
    if (kind === 'opening') audio?.playOpening?.()
    onCinematicStart?.({ kind })
    applyShot(shots[0], 0)
  }

  function finish(reason = 'ended') {
    if (!active) return false
    const kind = active.kind
    const cb = active.onEnd
    active = null
    if (flameShotActive) {
      flameShotActive = false
      vfx?.onFlamethrower?.({ active: false, origin: _pos, direction: _dir.set(0, 0, -1), range: 1, coneDeg: 10, intensity: 0, floorY: 0 })
    }
    hud?.setLetterbox?.(false)
    hud?.setCinemaSubtitle?.('')
    if (kind === 'opening') audio?.skipOpening?.()
    if (kind === 'boss_intro') boss?.setCinematic?.(false)
    if (bossHome && boss?.actor && kind === 'opening') {
      boss.actor.position.copy(bossHome.position)
      boss.actor.rotation.set(0, bossHome.rotationY, 0)
      boss.actor.updateMatrixWorld(true)
      bossHome = null
    }
    onCinematicEnd?.({ kind, reason })
    cb?.()
    return true
  }

  function skip() {
    if (!active) return false
    return finish('skipped')
  }

  function isCinematic() {
    return Boolean(active)
  }

  function playOpening() {
    const seq = design?.openingSequence
    const shots = (seq?.shots || []).map(s => ({ ...s }))
    if (shots.length === 0) return false
    const bossShot = shots.find(s => s.id === 'open_03')
    if (bossShot) {
      bossShot.position = [10, 4.5, 20]
      bossShot.target = [4, 6, -4]
      bossShot.fov = 46
      bossShot.drift = [-2.5, 0.4, -3]
      bossShot.bossPose = [14.1, 0, -14.1]
      bossShot.flame = true
    }
    const last = shots[shots.length - 1]
    if (last) last.drift = [0, 0, -4]
    startSequence('opening', shots, {
      onEnd: () => trigger('opening_end')
    })
    return true
  }

  function playBossIntro() {
    const intro = design?.bossIntro
    const raw = intro?.shots || []
    const shots = raw.map((s, i) => ({
      id: s.id,
      duration_sec: s.duration_sec || 2,
      position: i === 0 ? [9, 2.2, -6] : i === 1 ? [0, 4, 0] : [0, 2.4, 0],
      target: i === 0 ? [15, 2.6, -21] : [0, 2.4, 0],
      fov: i === 0 ? 48 : i === 1 ? 52 : 44,
      trackBoss: i >= 1,
      frontOfBoss: i === 2,
      drift: i === 0 ? [1.5, 0.2, -1.5] : null
    }))
    if (shots.length === 0) return false
    boss?.setCinematic?.(true)
    startSequence('boss_intro', shots, {
      titleCard: intro?.boss_title_card || design?.bossTitleCard || null,
      onEnd: () => trigger('boss_intro_end')
    })
    return true
  }

  function playVictoryEpilogue() {
    const epi = design?.victoryEpilogue
    const raw = epi?.shots || []
    const shots = raw.map((s, i) => ({
      id: s.id,
      duration_sec: s.duration_sec || 1.2,
      position: i === 0 ? [0, 5.5, 14] : null,
      target: [0, 2.4, 0],
      fov: i === 0 ? 46 : 78,
      trackBoss: i === 0,
      playerView: i === 1,
      drift: i === 0 ? [0, -1.2, -3] : null
    }))
    if (shots.length === 0) return false
    startSequence('victory_epilogue', shots, {})
    return true
  }

  function update(dt) {
    for (let i = beatQueue.length - 1; i >= 0; i--) {
      beatQueue[i].delay -= dt
      if (beatQueue[i].delay <= 0) {
        const item = beatQueue.splice(i, 1)[0]
        pushBeat(item.id)
      }
    }
    if (!active) return
    const shot = active.shots[active.index]
    active.elapsed += dt
    const dur = Math.max(0.1, shot.duration_sec || 2)
    const t01 = Math.min(1, active.elapsed / dur)
    if (shot.bossPose && boss?.actor && !bossHome) {
      bossHome = { position: boss.actor.position.clone(), rotationY: boss.actor.rotation.y }
      boss.actor.position.set(shot.bossPose[0], shot.bossPose[1], shot.bossPose[2])
      boss.actor.rotation.set(0, Math.atan2(-(10 - shot.bossPose[0]), -(20 - shot.bossPose[2])), 0)
      boss.actor.updateMatrixWorld(true)
      if (shot.flame) {
        vfx?.onFlamethrower?.({
          active: true,
          origin: _pos.set(shot.bossPose[0], 3.4, shot.bossPose[2]),
          direction: _dir.set(10 - shot.bossPose[0], 0.2, 20 - shot.bossPose[2]).normalize(),
          range: 12,
          coneDeg: 24,
          intensity: 1,
          floorY: 0
        })
        audio?.playSpatialSfx?.('boss_turret_flame', boss.actor.position, 0.9)
        flameShotActive = true
      }
    }
    if (shot.playerView) {
      const pose = getPlayerPose()
      if (pose && camera) {
        camera.position.set(pose.x, pose.y + 1.68, pose.z)
        camera.rotation.order = 'YXZ'
        camera.rotation.set(pose.pitch || 0, pose.yaw || 0, 0)
        if (Math.abs(camera.fov - 78) > 0.05) {
          camera.fov = 78
          camera.updateProjectionMatrix()
        }
        camera.updateMatrixWorld(true)
      }
    } else {
      applyShot(shot, t01)
    }
    if (shot.subtitle) hud?.setCinemaSubtitle?.(shot.subtitle)
    if (active.titleCard && active.index === active.shots.length - 1 && !active.shownTitle && t01 > 0.15) {
      active.shownTitle = true
      hud?.showBossTitleCard?.({
        title: active.titleCard.title || '轰鸣改造战车巨械',
        subtitle: active.titleCard.subtitle || '铬牙帮领主 · 铁颚',
        durationMs: 3200
      })
    }
    if (active.elapsed >= dur) {
      if (shot.bossPose && boss?.actor) {
        vfx?.onFlamethrower?.({ active: false, origin: _pos, direction: _dir.set(0, 0, -1), range: 1, coneDeg: 10, intensity: 0, floorY: 0 })
        flameShotActive = false
      }
      active.index += 1
      active.elapsed = 0
      if (active.index >= active.shots.length) finish('ended')
    }
  }

  function getLoadingDossier() {
    return {
      title: extractReadableText(design?.worldStory?.in_game_delivery?.loading_dossier?.title) || '行动档案 · 乌焦盆地',
      body: design?.loadingDossier || ''
    }
  }

  return {
    init,
    getDesign,
    isCinematic,
    skip,
    update,
    trigger,
    pushBeat,
    playOpening,
    playBossIntro,
    playVictoryEpilogue,
    getLoadingDossier,
    resetBeats() {
      fired.clear()
      beatQueue = []
    }
  }
}
