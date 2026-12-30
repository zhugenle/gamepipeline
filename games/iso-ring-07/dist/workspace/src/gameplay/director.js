/**
 * Match Director (S06) — waves, nest cores, airlocks, mods, bio-charge tiers, sentries, pickups,
 * narrative beats, playable onboarding, spatial guidance, escape pod and win / lose flow.
 *
 * Single source of truth: design/world_story.json + design/controls_onboarding.json (S01 Pillar 1)
 * and design/game_spec.json wave / core numbers (mirrored below).
 */

import * as THREE from 'three'
import { projectSpatialMarker, resolveWeakpointScreenSlot, createGroundBeaconMesh } from './spatial_markers.js'

// hud.setLetterbox() derives the bar height purely from `aspect` (its `active` flag only toggles an
// unused class), so switching the cinematic bars off must pass the native 16:9 frame aspect — otherwise
// the 2.35:1 bars stay on screen for the whole match and cover the radar / weapon slots / ammo counter.
const LETTERBOX_OFF = { aspect: 16 / 9 }

const DIFFICULTY = {
  recruit: { taken: 0.65, dealt: 1.35, enemyHp: 0.85 },
  standard: { taken: 1, dealt: 1, enemyHp: 1 },
  veteran: { taken: 1.35, dealt: 0.85, enemyHp: 1.2 }
}

export const WAVES = [
  { id: 'wave_1', label: 'WAVE 01', objective: '清除自通风管涌出的寄生幼体', core: null, killTarget: 8, concurrency: 4, composition: [['larva', 8]] },
  { id: 'wave_2', label: 'WAVE 02', objective: '摧毁西侧气闸巢核', core: 'west', concurrency: 5, composition: [['larva', 4], ['stalker', 2]] },
  { id: 'wave_3', label: 'WAVE 03', objective: '摧毁东侧气闸巢核', core: 'east', concurrency: 6, composition: [['larva', 3], ['stalker', 3], ['breaker', 1]] },
  { id: 'wave_4', label: 'WAVE 04', objective: '摧毁北侧气闸巢核', core: 'north', concurrency: 7, composition: [['larva', 4], ['stalker', 3], ['breaker', 2]] },
  { id: 'wave_final', label: 'FINAL', objective: '击杀破塔而出的异形母皇', core: null, boss: true, concurrency: 6, composition: [['larva', 3], ['stalker', 1]] }
]

export const MODS = [
  { id: 'mod_resonant_coil', name: '谐振线圈', effect: '脉冲步枪伤害 +20%' },
  { id: 'mod_thermite_core', name: '铝热核心', effect: '热能霰弹伤害 +25%' },
  { id: 'mod_sentry_link', name: '哨戒链路', effect: '哨戒射速 +30% · 弹药 +80' },
  { id: 'mod_capacitor_vest', name: '电容护甲', effect: '护甲上限 +40 · 回充更快' },
  { id: 'mod_bio_siphon', name: '生物虹吸', effect: '每次击杀回复 12 护甲' },
  { id: 'mod_tracker_array', name: '追踪阵列', effect: '追踪脉冲冷却 -40%' }
]

const CORE_HP = 520
const CORE_MEMBRANE = 260
const BIO_TIERS = [150, 320]
const PLAYER_HP = 120
const PLAYER_ARMOR = 80

const _v = new THREE.Vector3()
const _v2 = new THREE.Vector3()
const _proj = new THREE.Vector3()

export function createDirector({
  hud = null,
  audio = null,
  vfx = null,
  scene = null,
  camera = null,
  world = null,
  player = null,
  weapons = null,
  enemies = null,
  sentries = null,
  design = null,
  layout = null,
  onStateChange = null
} = {}) {
  const spawns = layout?.spawn_points || {}
  const vents = spawns.vent_spawns || [[16.11, 2.8, 9.3]]
  const perches = spawns.rib_perches || [[13.09, 6.2, 3.51]]
  const playerSpawn = spawns.player_spawn || { position: [-1.9, 0, 14], yaw_deg: -7.7 }
  const bossSpawn = spawns.boss_spawn || { position: [0, 0, 0] }
  const escapePod = spawns.escape_pod || { position: [0, 0, 17.9] }
  const corePositions = {
    west: [-16.6, 0, 0],
    east: [16.6, 0, 0],
    north: [0, 0, -16.6]
  }

  const beats = design?.narrativeBeats || []
  const guided = design?.guidedBeats || []
  const opening = design?.openingSequence || null
  const bossIntro = design?.bossIntro || null
  const epilogue = design?.victoryEpilogue || null
  const bossCard = design?.bossTitleCard || null
  const prompts = design?.controlsOnboarding?.objective_and_spatial_guidance?.contextual_prompts || []
  const bossHints = design?.controlsOnboarding?.objective_and_spatial_guidance?.boss_combat_hints?.hints || []

  const state = {
    phase: 'idle',
    time: 0,
    matchTime: 0,
    waveIndex: -1,
    queue: [],
    spawnTimer: 0,
    kills: 0,
    waveKills: 0,
    bioCharge: 0,
    tier: 1,
    mods: new Set(),
    draftOpen: false,
    draftTimer: 0,
    draftOptions: [],
    onboardingIndex: -1,
    onboardingActive: false,
    onboardingMoved: 0,
    objective: '',
    escapeUnlocked: false,
    godMode: false,
    damageMult: 1,
    timeScale: 1,
    slowmoTimer: 0,
    cinematic: null,
    cinematicT: 0,
    bossSpawned: false,
    revealTimer: 0,
    pickups: [],
    metrics: { kills: 0, cores: 0, weakpoints: 0, damageTaken: 0 }
  }
  const hp = { hp: PLAYER_HP, maxHp: PLAYER_HP, armor: PLAYER_ARMOR, maxArmor: PLAYER_ARMOR, lastHit: -99, protection: 0, armorDelay: 3.2, armorRegen: 24 }

  // ------------------------------------------------------------------ nest cores
  const cores = Object.keys(corePositions).map(id => {
    const p = corePositions[id]
    const hitbox = new THREE.Mesh(new THREE.SphereGeometry(1.05, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, colorWrite: false }))
    hitbox.name = 'hitbox_nest_core_' + id
    hitbox.position.set(p[0], 1.35, p[2])
    hitbox.userData = { isHitbox: true, nestCore: id, partName: 'part_core', weakpoint: true, destructible: true, surface: 'bio' }
    hitbox.castShadow = false
    hitbox.receiveShadow = false
    hitbox.frustumCulled = false
    hitbox.userData.shadowOptOut = true
    hitbox.userData.contactShadowOptOut = true
    if (scene) scene.add(hitbox)
    return { id, position: new THREE.Vector3(p[0], 0, p[2]), hp: CORE_HP, maxHp: CORE_HP, membrane: CORE_MEMBRANE, maxMembrane: CORE_MEMBRANE, destroyed: false, active: false, hitbox }
  })

  // ------------------------------------------------------------------ onboarding beacons
  const beacons = guided.map(beat => {
    const anchor = beat.world_anchor || [0, 0, 9]
    const beacon = createGroundBeaconMesh({ radius: 1.1, height: 2.6, color: 0xffb23a })
    beacon.group.position.set(anchor[0], world ? world.groundHeight(anchor[0], anchor[2]) : 0, anchor[2])
    beacon.group.visible = false
    if (scene) scene.add(beacon.group)
    return { beat, beacon, anchor }
  })

  function currentCore() {
    const wave = WAVES[state.waveIndex]
    if (!wave || !wave.core) return null
    return cores.find(c => c.id === wave.core) || null
  }

  function playBeat(trigger) {
    const beat = beats.find(b => b.trigger === trigger)
    if (!beat || !hud) return
    const hijack = /劫持|hijack/i.test(String(beat.speaker) + String(beat.channel))
    hud.pushRadioBeat({
      speaker: beat.speaker,
      line: beat.line,
      channel: beat.channel,
      tone: hijack ? 'danger' : 'amber',
      portrait: hijack ? 'bio_static_waveform' : 'ringwarden_crt',
      durationMs: 5600
    })
    audio?.playComms?.(hijack ? 'hijack' : 'relay')
    audio?.playStoryBeat?.(trigger, {})
  }

  function toast(message, tone = 'info', durationMs = 3200) {
    hud?.pushToast?.({ message, tone, durationMs })
  }

  function promptById(id) {
    return prompts.find(p => p.id === id) || null
  }

  // ------------------------------------------------------------------ match flow
  function resetMatch() {
    enemies?.reset?.()
    sentries?.reset?.()
    for (const c of cores) {
      c.hp = c.maxHp
      c.membrane = c.maxMembrane
      c.destroyed = false
      c.active = false
      c.hitbox.visible = true
    }
    for (const p of state.pickups) {
      if (p.node.parent) p.node.parent.remove(p.node)
    }
    state.pickups.length = 0
    state.phase = 'idle'
    state.time = 0
    state.matchTime = 0
    state.waveIndex = -1
    state.queue.length = 0
    state.kills = 0
    state.waveKills = 0
    state.bioCharge = 0
    state.tier = 1
    state.mods.clear()
    state.draftOpen = false
    state.onboardingIndex = -1
    state.onboardingActive = false
    state.escapeUnlocked = false
    state.cinematic = null
    state.bossSpawned = false
    state.objective = ''
    state.timeScale = 1
    state.slowmoTimer = 0
    state.metrics = { kills: 0, cores: 0, weakpoints: 0, damageTaken: 0 }
    hp.hp = hp.maxHp
    hp.armor = hp.maxArmor
    hp.maxArmor = PLAYER_ARMOR
    hp.protection = 0
    hp.lastHit = -99
    hp.armorDelay = 3.2
    hp.armorRegen = 24
    for (const b of beacons) b.beacon.group.visible = false
    weapons?.setModifiers?.({ damageMult: 1, rpmMult: 1, reloadMult: 1, critBonus: 0, magBonus: 0, burnMult: 1 })
    sentries?.setModifiers?.({ rpmMult: 1, ammoBonus: 0, damageMult: 1 })
  }

  function startMatch({ difficulty = 'standard', weaponIndex = 0, skipPrologue = false } = {}) {
    resetMatch()
    state.difficulty = DIFFICULTY[difficulty] ? difficulty : 'standard'
    player?.reset?.({ position: playerSpawn.position })
    player?.setActive?.(true)
    weapons?.reset?.()
    if (weaponIndex > 0) weapons?.switchWeapon?.(weaponIndex)
    weapons?.setVisible?.(true)
    audio?.setCombatMusicState?.('explore')
    onStateChange?.('match_start')
    if (skipPrologue || !opening) {
      beginOnboarding()
    } else {
      startCinematic('opening', opening.duration_sec || 5.6, () => beginOnboarding())
      hud?.setScreenState?.('intro')
      hud?.setLetterbox?.(true, { aspect: Number(opening.aspect_ratio) || 2.35 })
      playBeat('opening_wake')
    }
  }

  function beginOnboarding() {
    hud?.setLetterbox?.(false, LETTERBOX_OFF)
    hud?.setCinemaSubtitle?.('')
    hud?.setLocationStamp?.([])
    hud?.setScreenState?.('playing')
    player?.applyToCamera?.(null)
    player?.requestLock?.()
    weapons?.setVisible?.(true)
    if (guided.length === 0) {
      startWave(0)
      return
    }
    state.phase = 'onboarding'
    state.onboardingActive = true
    state.onboardingIndex = 0
    state.onboardingMoved = 0
    state.onboardingStart = player ? player.position.clone() : new THREE.Vector3()
    for (const b of beacons) b.beacon.group.visible = false
    if (beacons[0]) beacons[0].beacon.group.visible = true
    showOnboardingStep()
    audio?.setCombatMusicState?.('explore')
  }

  function showOnboardingStep() {
    const beat = guided[state.onboardingIndex]
    if (!beat) return
    hud?.updateOnboarding?.({
      steps: guided.map((b, i) => ({ key: (b.keys || []).join(' '), keys: b.keys, label: b.taught_action, done: i < state.onboardingIndex, active: i === state.onboardingIndex })),
      visible: true
    })
    hud?.setActionPrompt?.({ key: (beat.keys || [])[0] || '', text: beat.marker_label || beat.title, progress: 0, tone: 'amber' })
    if (beat.narrative_hook?.line) {
      hud?.pushRadioBeat?.({
        speaker: beat.narrative_hook.speaker || '环务 // RINGWARDEN-7',
        line: beat.narrative_hook.line,
        channel: '上手引导',
        tone: 'amber',
        portrait: 'ringwarden_crt',
        durationMs: 5200
      })
    }
    audio?.playOnboardingBeat?.(beat.id)
    if (beat.tactical_slowmo_sec) {
      state.slowmoTimer = beat.tactical_slowmo_sec
    }
    if (beat.id === 'beat_tracker_ping') spawnOnboardingLarvae(3, 2.4)
    if (beat.id === 'beat_pulse_first_blood') spawnOnboardingLarvae(2, 2.0)
    if (beat.id === 'beat_thermal_switch') spawnOnboardingLarvae(4, 1.6)
  }

  function spawnOnboardingLarvae(count, delay) {
    state.onboardingSpawn = { count, timer: delay }
  }

  function advanceOnboarding() {
    const beat = guided[state.onboardingIndex]
    if (beat) toast(beat.completion_payoff || '引导完成', 'info', 2600)
    for (const b of beacons) b.beacon.group.visible = false
    state.onboardingIndex += 1
    if (state.onboardingIndex >= guided.length) {
      state.onboardingActive = false
      hud?.updateOnboarding?.({ steps: null, visible: false })
      hud?.setActionPrompt?.(null)
      startWave(0)
      return
    }
    if (beacons[state.onboardingIndex]) beacons[state.onboardingIndex].beacon.group.visible = true
    state.onboardingMoved = 0
    state.onboardingStart = player ? player.position.clone() : new THREE.Vector3()
    showOnboardingStep()
  }

  function startWave(index) {
    const wave = WAVES[index]
    if (!wave) return
    state.waveIndex = index
    state.phase = wave.boss ? 'boss' : 'wave'
    state.waveKills = 0
    state.queue.length = 0
    for (const [kind, count] of wave.composition) {
      for (let i = 0; i < count; i++) state.queue.push(kind)
    }
    state.spawnTimer = 1.2
    state.objective = wave.objective
    const core = currentCore()
    if (core) {
      core.active = true
      if (core.destroyed) core.active = false
    }
    for (const c of cores) if (!c.destroyed) c.active = wave.core === c.id
    audio?.setCombatMusicState?.(wave.boss ? 'boss' : 'combat')
    if (index === 0) playBeat('wave_1_start')
    toast(wave.label + ' · ' + wave.objective, 'warn', 3600)
    audio?.playAlarm?.()
    onStateChange?.('wave_start')
  }

  function spawnNext() {
    const kind = state.queue.shift()
    if (!kind) return
    const pts = kind === 'stalker' ? perches : kind === 'breaker' ? vents : vents
    let pick = pts[Math.floor(Math.random() * pts.length)]
    if (player) {
      for (let i = 0; i < 4; i++) {
        const cand = pts[Math.floor(Math.random() * pts.length)]
        if (Math.hypot(cand[0] - player.position.x, cand[2] - player.position.z) > 7) {
          pick = cand
          break
        }
      }
    }
    enemies?.spawnEnemy?.({ archetype: kind, position: _v.set(pick[0], pick[1], pick[2]) })
  }

  function completeWave() {
    const wave = WAVES[state.waveIndex]
    state.phase = 'intermission'
    state.intermission = 2.6
    audio?.setCombatMusicState?.('explore')
    if (wave && wave.boss) return
    dropSupply(player ? player.position : null)
    onStateChange?.('wave_clear')
  }

  function dropSupply(near) {
    if (!scene || !near) return
    const node = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.34, 0.34), new THREE.MeshStandardMaterial({ color: 0x2c3a44, emissive: 0xffb23a, emissiveIntensity: 0.9, roughness: 0.4, metalness: 0.6 }))
    node.name = 'supply_pickup'
    node.castShadow = false
    node.receiveShadow = false
    node.userData = { prismShadow: false, prismContact: false, shadowOptOut: true, contactShadowOptOut: true, noLOD: true }
    const x = near.x + (Math.random() - 0.5) * 3
    const z = near.z + (Math.random() - 0.5) * 3
    node.position.set(x, (world ? world.groundHeight(x, z) : 0) + 0.19, z)
    scene.add(node)
    state.pickups.push({ node, life: 40 })
    toast('补给已投放 · 靠近拾取', 'info', 2600)
  }

  // ------------------------------------------------------------------ cores / mods / bio
  function damageCore(coreId, damage, weaponId, molten) {
    const core = cores.find(c => c.id === coreId)
    if (!core || core.destroyed || !core.active) return null
    const thermal = weaponId === 'wpn_thermal_scatter'
    if (core.membrane > 0) {
      const md = damage * (thermal ? 1.6 : 0.5) * (molten ? 3 : 1)
      core.membrane = Math.max(0, core.membrane - md)
      core.hp = Math.max(0, core.hp - damage * 0.25)
      if (core.membrane <= 0) {
        toast('巢核护膜剥开 · 集火核心', 'warn', 3200)
        vfx?.onBioBurst?.({ position: _v.set(core.position.x, 1.35, core.position.z), radius: 2.6, floorY: 0, colorHex: 0x7cff5a })
        audio?.playNestCore?.('hit', core.position)
        const p = promptById('nest_core_shielded')
        if (p) hud?.setActionPrompt?.({ key: p.key || '2', text: p.text, progress: 0, tone: 'amber' })
      }
    } else {
      core.hp = Math.max(0, core.hp - damage * (thermal ? 1.2 : 1))
    }
    if (core.hp <= 0) destroyCore(core)
    return core
  }

  function destroyCore(core) {
    core.destroyed = true
    core.active = false
    core.hitbox.visible = false
    state.metrics.cores += 1
    vfx?.onExplosion?.({ position: _v.set(core.position.x, 1.35, core.position.z), radius: 5.5, kind: 'nest_core', floorY: 0, distanceToPlayer: player ? Math.hypot(player.position.x - core.position.x, player.position.z - core.position.z) : 8 })
    audio?.playNestCore?.('destroyed', core.position)
    audio?.playExplosion?.(core.position, 1)
    addBioCharge(90)
    playBeat('nest_core_destroyed')
    openModDraft()
    if (core.id === 'north') state.pendingBoss = true
  }

  function openModDraft() {
    const pool = MODS.filter(m => !state.mods.has(m.id))
    const options = []
    while (options.length < 3 && pool.length > 0) {
      options.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0])
    }
    if (options.length === 0) return
    state.draftOpen = true
    state.draftTimer = 8
    state.draftOptions = options
    hud?.showModDraft?.({ options: options.map(o => ({ id: o.id, name: o.name, effect: o.effect })), remainingMs: 8000 })
    audio?.playContextPrompt?.('mod_draft')
    const p = promptById('mod_draft')
    if (p) hud?.setActionPrompt?.({ key: p.key || '1-3', text: p.text, progress: 0, tone: 'amber' })
  }

  function applyMod(id) {
    const mod = MODS.find(m => m.id === id)
    if (!mod || state.mods.has(id)) return
    state.mods.add(id)
    state.draftOpen = false
    hud?.hideModDraft?.()
    switch (id) {
      case 'mod_resonant_coil':
        weapons?.setModifiers?.({ damageByWeapon: { wpn_pulse_rifle: 1.2 } })
        break
      case 'mod_thermite_core':
        weapons?.setModifiers?.({ damageByWeapon: { wpn_thermal_scatter: 1.25 } })
        break
      case 'mod_sentry_link':
        sentries?.setModifiers?.({ rpmMult: 1.3, ammoBonus: 80 })
        break
      case 'mod_capacitor_vest':
        hp.maxArmor += 40
        hp.armor = hp.maxArmor
        hp.armorDelay = 2.2
        break
      case 'mod_bio_siphon':
        state.siphon = true
        break
      case 'mod_tracker_array':
        weapons?.setTrackerCooldownMult?.(0.6)
        break
      default:
        break
    }
    toast('改装完成 · ' + mod.name, 'info', 3000)
    audio?.playUi?.('confirm')
    hud?.setActionPrompt?.(null)
  }

  function addBioCharge(amount) {
    state.bioCharge += amount
    let tier = 1
    if (state.bioCharge >= BIO_TIERS[1]) tier = 3
    else if (state.bioCharge >= BIO_TIERS[0]) tier = 2
    if (tier > state.tier) {
      state.tier = tier
      weapons?.setModifiers?.({ damageMult: 1 + (tier - 1) * 0.12, reserveMult: 1.5 })
      toast('生物电荷升阶 · 武装 MK-' + (tier === 2 ? 'II' : 'III'), 'info', 3600)
      audio?.playUi?.('skill_ready')
    }
  }

  // ------------------------------------------------------------------ player damage
  function damagePlayer({ damage = 0, angleRad = 0, kind = 'hit' } = {}) {
    if (state.godMode || damage <= 0) return
    if (hp.protection > 0) return
    const diff = DIFFICULTY[state.difficulty] || DIFFICULTY.standard
    const dmg = Math.max(1, Math.round(damage * diff.taken))
    hp.protection = 0.35
    hp.lastHit = state.time
    state.metrics.damageTaken += dmg
    let remaining = dmg
    if (hp.armor > 0) {
      const absorbed = Math.min(hp.armor, remaining)
      hp.armor -= absorbed
      remaining -= absorbed
    }
    if (remaining > 0) hp.hp = Math.max(0, hp.hp - remaining)
    vfx?.onPlayerDamaged?.({ angleRad, severity: Math.min(1, dmg / 40), hpRatio: hp.hp / hp.maxHp, acid: /acid/.test(kind) })
    audio?.playPlayerDamage?.()
    audio?.setLowHealth?.(hp.hp / hp.maxHp < 0.3)
    if (hp.hp <= 0) defeat()
  }

  function defeat() {
    if (state.phase === 'defeat') return
    state.phase = 'defeat'
    player?.setActive?.(false)
    audio?.setCombatMusicState?.('defeat')
    hud?.setScreenState?.('defeat')
    hud?.showResult?.({
      outcome: 'defeat',
      metrics: buildMetrics(),
      epilogue: design?.endings?.defeat || ''
    })
    onStateChange?.('defeat')
  }

  function buildMetrics() {
    const t = Math.max(1, Math.round(state.matchTime))
    const mm = String(Math.floor(t / 60)).padStart(2, '0')
    const ss = String(t % 60).padStart(2, '0')
    return [
      { label: 'TIME', value: mm + ':' + ss },
      { label: 'KILLS', value: String(state.metrics.kills).padStart(3, '0') },
      { label: 'NEST CORES', value: state.metrics.cores + ' / 3' },
      { label: 'WEAKPOINTS', value: String(state.metrics.weakpoints) },
      { label: 'RANK', value: state.metrics.weakpoints >= 3 && state.metrics.damageTaken < 400 ? 'S' : state.metrics.damageTaken < 900 ? 'A' : 'B' }
    ]
  }

  // ------------------------------------------------------------------ cinematics
  function startCinematic(kind, duration, onDone) {
    state.cinematic = { kind, duration, onDone, fired: {} }
    state.cinematicT = 0
    weapons?.setVisible?.(false)
    player?.setActive?.(false)
  }

  function endCinematic() {
    const c = state.cinematic
    state.cinematic = null
    hud?.setLetterbox?.(false, LETTERBOX_OFF)
    hud?.setCinemaSubtitle?.('')
    hud?.setLocationStamp?.([])
    if (c && c.onDone) c.onDone()
  }

  function updateCinematic(dt) {
    const c = state.cinematic
    if (!c) return
    state.cinematicT += dt
    const t = state.cinematicT
    if (c.kind === 'opening' && opening && opening.shots) {
      let acc = 0
      let shot = opening.shots[opening.shots.length - 1]
      let local = 0
      for (const s of opening.shots) {
        const d = s.duration_sec || 2.5
        if (t < acc + d) {
          shot = s
          local = (t - acc) / d
          break
        }
        acc += d
      }
      const k = Math.max(0, Math.min(1, local))
      camera.position.set(
        shot.camera_from[0] + (shot.camera_to[0] - shot.camera_from[0]) * k,
        shot.camera_from[1] + (shot.camera_to[1] - shot.camera_from[1]) * k,
        shot.camera_from[2] + (shot.camera_to[2] - shot.camera_from[2]) * k
      )
      _v.set(
        shot.look_from[0] + (shot.look_to[0] - shot.look_from[0]) * k,
        shot.look_from[1] + (shot.look_to[1] - shot.look_from[1]) * k,
        shot.look_from[2] + (shot.look_to[2] - shot.look_from[2]) * k
      )
      camera.rotation.order = 'YXZ'
      camera.lookAt(_v)
      camera.fov = shot.fov[0] + (shot.fov[1] - shot.fov[0]) * k
      camera.updateProjectionMatrix()
      if (shot.stamp && !c.fired.stamp) {
        c.fired.stamp = true
        hud?.setLocationStamp?.(shot.stamp)
      }
      if (shot.callout && !c.fired.callout) {
        c.fired.callout = true
        hud?.setCinemaSubtitle?.(shot.callout.line, { speaker: shot.callout.speaker })
      }
    } else if (c.kind === 'boss_intro' && bossIntro) {
      const k = Math.max(0, Math.min(1, t / c.duration))
      camera.position.set(
        bossIntro.camera_from[0] + (bossIntro.camera_to[0] - bossIntro.camera_from[0]) * k,
        bossIntro.camera_from[1] + (bossIntro.camera_to[1] - bossIntro.camera_from[1]) * k,
        bossIntro.camera_from[2] + (bossIntro.camera_to[2] - bossIntro.camera_from[2]) * k
      )
      _v.set(
        bossIntro.look_from[0] + (bossIntro.look_to[0] - bossIntro.look_from[0]) * k,
        bossIntro.look_from[1] + (bossIntro.look_to[1] - bossIntro.look_from[1]) * k,
        bossIntro.look_from[2] + (bossIntro.look_to[2] - bossIntro.look_from[2]) * k
      )
      camera.rotation.order = 'YXZ'
      camera.lookAt(_v)
      camera.fov = bossIntro.fov[0] + (bossIntro.fov[1] - bossIntro.fov[0]) * k
      camera.updateProjectionMatrix()
      if (t >= 1.6 && !c.fired.card) {
        c.fired.card = true
        hud?.showBossTitleCard?.({
          title: bossCard?.title || '异形母皇 // THE MATRIARCH',
          subtitle: bossCard?.subtitle || '培养主塔 · 寄生群落母体',
          durationMs: 2200
        })
        audio?.playBossEvent?.('entrance', _v.set(0, 2, 0))
        playBeat('boss_entrance')
      }
      if (t >= 2.2 && !c.fired.spawn) {
        c.fired.spawn = true
        spawnBoss()
      }
    } else if (c.kind === 'epilogue' && epilogue) {
      const k = Math.max(0, Math.min(1, t / c.duration))
      camera.position.set(
        epilogue.camera_from[0] + (epilogue.camera_to[0] - epilogue.camera_from[0]) * k,
        epilogue.camera_from[1] + (epilogue.camera_to[1] - epilogue.camera_from[1]) * k,
        epilogue.camera_from[2] + (epilogue.camera_to[2] - epilogue.camera_from[2]) * k
      )
      _v.set(
        epilogue.look_from[0] + (epilogue.look_to[0] - epilogue.look_from[0]) * k,
        epilogue.look_from[1] + (epilogue.look_to[1] - epilogue.look_from[1]) * k,
        epilogue.look_from[2] + (epilogue.look_to[2] - epilogue.look_from[2]) * k
      )
      camera.rotation.order = 'YXZ'
      camera.lookAt(_v)
      camera.fov = epilogue.fov[0] + (epilogue.fov[1] - epilogue.fov[0]) * k
      camera.updateProjectionMatrix()
    }
    if (t >= c.duration) endCinematic()
  }

  function spawnBoss() {
    if (state.bossSpawned) return
    state.bossSpawned = true
    enemies?.spawnEnemy?.({ archetype: 'matriarch', position: _v.set(bossSpawn.position[0], 1.0, bossSpawn.position[2] + 3.4) })
  }

  function startBossIntro() {
    state.phase = 'boss_intro'
    hud?.setScreenState?.('cutscene')
    hud?.setLetterbox?.(true, { aspect: 2.35 })
    audio?.setCombatMusicState?.('boss')
    startCinematic('boss_intro', bossIntro?.duration_sec || 4.2, () => {
      hud?.setScreenState?.('playing')
      player?.applyToCamera?.(null)
      player?.requestLock?.()
      weapons?.setVisible?.(true)
      state.phase = 'boss'
      state.waveIndex = WAVES.length - 1
      state.objective = WAVES[WAVES.length - 1].objective
      for (const [kind, count] of WAVES[WAVES.length - 1].composition) {
        for (let i = 0; i < count; i++) state.queue.push(kind)
      }
      state.spawnTimer = 2.5
    })
  }

  function startEpilogue() {
    state.phase = 'epilogue'
    hud?.setScreenState?.('cutscene')
    hud?.setLetterbox?.(true, { aspect: 2.35 })
    audio?.setCombatMusicState?.('victory')
    startCinematic('epilogue', epilogue?.duration_sec || 2.4, () => {
      state.phase = 'victory'
      hud?.setScreenState?.('victory')
      hud?.showResult?.({ outcome: 'victory', metrics: buildMetrics(), epilogue: design?.endings?.victory || '' })
      onStateChange?.('victory')
    })
  }

  // ------------------------------------------------------------------ frame
  function update(dt, rawDt) {
    state.time += dt
    if (state.phase !== 'idle' && state.phase !== 'defeat' && state.phase !== 'victory') state.matchTime += dt

    if (hp.protection > 0) hp.protection = Math.max(0, hp.protection - dt)
    if (state.time - hp.lastHit > hp.armorDelay && hp.armor < hp.maxArmor) {
      hp.armor = Math.min(hp.maxArmor, hp.armor + hp.armorRegen * dt)
    }

    if (state.slowmoTimer > 0) state.slowmoTimer = Math.max(0, state.slowmoTimer - rawDt)
    state.timeScale = state.draftOpen ? 0.25 : state.slowmoTimer > 0 ? 0.45 : 1

    if (state.cinematic) {
      updateCinematic(rawDt)
      return
    }

    if (state.draftOpen) {
      state.draftTimer -= rawDt
      if (state.draftTimer <= 0) {
        state.draftOpen = false
        hud?.hideModDraft?.()
        hud?.setActionPrompt?.(null)
      }
    }

    for (const b of beacons) {
      if (b.beacon.group.visible) b.beacon.update(dt, state.time)
    }

    // --- onboarding -------------------------------------------------------
    if (state.onboardingActive) {
      const beat = guided[state.onboardingIndex]
      if (state.onboardingSpawn) {
        state.onboardingSpawn.timer -= dt
        if (state.onboardingSpawn.timer <= 0 && state.onboardingSpawn.count > 0) {
          state.onboardingSpawn.count -= 1
          state.onboardingSpawn.timer = 0.7
          spawnNextOfKind('larva')
        }
      }
      if (beat && player) {
        if (beat.id === 'beat_wake_move') {
          const moved = Math.hypot(player.position.x - state.onboardingStart.x, player.position.z - state.onboardingStart.z)
          if (moved > 2.6) advanceOnboarding()
        } else if (beat.id === 'beat_tracker_ping' && state.onboardingFlag === 'tracker') {
          state.onboardingFlag = null
          advanceOnboarding()
        } else if (beat.id === 'beat_pulse_first_blood' && state.onboardingFlag === 'kill') {
          state.onboardingFlag = null
          advanceOnboarding()
        } else if (beat.id === 'beat_thermal_switch' && state.onboardingFlag === 'thermal') {
          state.onboardingFlag = null
          advanceOnboarding()
        } else if (beat.id === 'beat_sentry_deploy' && state.onboardingFlag === 'sentry') {
          state.onboardingFlag = null
          advanceOnboarding()
        }
      }
    }

    // --- waves ------------------------------------------------------------
    if (state.phase === 'wave' || state.phase === 'boss') {
      const wave = WAVES[state.waveIndex]
      const alive = enemies ? enemies.getAliveCount() : 0
      state.spawnTimer -= dt
      if (state.queue.length > 0 && alive < wave.concurrency && state.spawnTimer <= 0) {
        spawnNext()
        state.spawnTimer = 1.1 + Math.random() * 0.9
      }
      if (wave.boss) {
        const boss = enemies?.getBoss?.()
        if (boss && boss.state === 'dead' && state.phase === 'boss') {
          state.phase = 'escape'
          state.escapeUnlocked = true
          state.objective = '进入南侧逃生舱 · 弹射撤离'
          state.queue.length = 0
          enemies?.killAll?.()
          playBeat('victory_finale')
          const p = promptById('escape_pod')
          if (p) hud?.setActionPrompt?.({ key: '', text: p.text, progress: 0, tone: 'amber' })
        }
      } else {
        const core = currentCore()
        const coreDone = !core || core.destroyed
        const killDone = !wave.killTarget || state.waveKills >= wave.killTarget
        if (coreDone && killDone && state.queue.length === 0 && alive === 0) {
          if (state.pendingBoss) {
            state.pendingBoss = false
            startBossIntro()
          } else {
            completeWave()
          }
        }
      }
    } else if (state.phase === 'intermission') {
      state.intermission -= dt
      if (state.intermission <= 0) startWave(state.waveIndex + 1)
    } else if (state.phase === 'escape') {
      if (player) {
        const px = player.position.x
        const pz = player.position.z
        if (pz > escapePod.position[2] - 2.4 && pz < escapePod.position[2] - 0.7 && Math.abs(px - escapePod.position[0]) < 2.6 && player.position.y < 1.6) {
          startEpilogue()
        }
      }
    }

    // --- pickups ----------------------------------------------------------
    for (let i = state.pickups.length - 1; i >= 0; i--) {
      const p = state.pickups[i]
      p.life -= dt
      p.node.rotation.y += dt * 1.4
      const near = player ? Math.hypot(player.position.x - p.node.position.x, player.position.z - p.node.position.z) < 1.3 : false
      if (near) {
        hp.armor = Math.min(hp.maxArmor, hp.armor + 40)
        weapons?.setModifiers?.({ reserveMult: 1.35 })
        toast('补给已拾取 · 护甲 +40 · 备弹补充', 'info', 2600)
        audio?.playUi?.('objective')
      }
      if (near || p.life <= 0) {
        if (p.node.parent) p.node.parent.remove(p.node)
        state.pickups.splice(i, 1)
      }
    }
  }

  function spawnNextOfKind(kind) {
    const pts = vents
    const pick = pts[Math.floor(Math.random() * pts.length)]
    enemies?.spawnEnemy?.({ archetype: kind, position: _v.set(pick[0], pick[1], pick[2]) })
  }

  // ------------------------------------------------------------------ HUD frame
  function buildHudFrame() {
    const wave = WAVES[state.waveIndex] || WAVES[0]
    const boss = enemies?.getBoss?.() || null
    const blips = []
    if (player) {
      const yaw = player.getYaw()
      for (const unit of enemies?.enemies || []) {
        if (unit.state === 'dead' || unit.state === 'dying') continue
        const dx = unit.position.x - player.position.x
        const dz = unit.position.z - player.position.z
        const dist = Math.hypot(dx, dz)
        const bearing = Math.atan2(dx, -dz) + yaw
        const rel = Math.atan2(Math.sin(bearing), Math.cos(bearing))
        blips.push({ dist: Math.min(40, dist), bearing: (rel * 180) / Math.PI, kind: unit.isBoss ? 'boss' : 'bio' })
      }
      for (const s of sentries?.list?.() || []) {
        const dx = s.x - player.position.x
        const dz = s.z - player.position.z
        const bearing = Math.atan2(dx, -dz) + yaw
        blips.push({ dist: Math.min(40, Math.hypot(dx, dz)), bearing: (Math.atan2(Math.sin(bearing), Math.cos(bearing)) * 180) / Math.PI, kind: 'sentry' })
      }
      const core = currentCore()
      if (core && !core.destroyed) {
        const dx = core.position.x - player.position.x
        const dz = core.position.z - player.position.z
        const bearing = Math.atan2(dx, -dz) + yaw
        blips.push({ dist: Math.min(40, Math.hypot(dx, dz)), bearing: (Math.atan2(Math.sin(bearing), Math.cos(bearing)) * 180) / Math.PI, kind: 'objective' })
      }
    }

    const gates = cores.map(c => ({ progress: c.destroyed ? 1 : Math.max(0, 1 - c.hp / c.maxHp), state: c.destroyed ? 'OPEN' : c.membrane <= 0 ? 'EXPOSED' : 'SEALED' }))
    const frame = {
      waveLabel: wave.label + ' / ' + String(WAVES.length).padStart(2, '0'),
      hp: hp.hp,
      maxHp: hp.maxHp,
      armor: hp.armor,
      maxArmor: hp.maxArmor,
      gates,
      bioCharge: Math.min(1, state.bioCharge / BIO_TIERS[1]),
      sentry: (sentries?.getActiveCount?.() || 0) + '/' + 2,
      comms: { alerts: [], signal: state.phase === 'boss' ? 0.2 : 0.85 },
      modLabel: 'MK-' + (state.tier === 3 ? 'III' : state.tier === 2 ? 'II' : 'I'),
      modVisible: true,
      radar: { blips, alert: state.phase === 'wave' || state.phase === 'boss', ping: state.revealTimer > 0 },
      objective: state.objective,
      telemetry: 'ISO-RING 07',
      markers: buildMarkers(),
      actionPrompt: null
    }
    if (boss && boss.state !== 'dead') {
      const weakpoints = (boss.arch.weakpoints || []).map(w => {
        const ps = boss.rigState.parts[w.part]
        return { label: w.label, hp: ps ? ps.hp : 0, maxHp: ps ? ps.maxHp : 1, broken: ps ? ps.broken : false, progress: ps ? 1 - ps.hp / Math.max(1, ps.maxHp) : 0 }
      })
      frame.boss = {
        visible: true,
        name: boss.name,
        hp: boss.hp,
        maxHp: boss.maxHp,
        phase: boss.phase,
        totalPhases: 3,
        phaseProgress: 1 - boss.hp / boss.maxHp,
        weakpoints
      }
      frame.bossHint = bossHints[(boss.phase - 1) % Math.max(1, bossHints.length)] || ''
    } else {
      frame.boss = { visible: false }
      frame.bossHint = ''
    }
    return frame
  }

  function buildMarkers() {
    if (!camera || !player) return []
    const vw = window.innerWidth || 1920
    const vh = window.innerHeight || 1080
    const out = []
    const push = (pos, label, tone) => {
      const p = projectSpatialMarker(pos, camera, vw, vh, { avoidCenter30: true })
      out.push({ x: p.x / vw, y: p.y / vh, label, distance: Math.round(p.distanceM), tone })
    }
    const core = currentCore()
    if (core && !core.destroyed && state.phase === 'wave') push(_v2.set(core.position.x, 2.4, core.position.z), '巢核', 'objective')
    if (state.phase === 'escape') push(_v2.set(escapePod.position[0], 2.2, escapePod.position[2] - 1.2), '逃生舱', 'objective')
    if (state.onboardingActive && beacons[state.onboardingIndex]) {
      const b = beacons[state.onboardingIndex]
      push(_v2.set(b.anchor[0], 2.2, b.anchor[2]), b.beat.marker_label || '目标', 'objective')
    }
    const boss = enemies?.getBoss?.()
    if (boss && boss.state !== 'dead' && boss.state !== 'dying') {
      const slots = ['left', 'right', 'core']
      const wps = boss.arch.weakpoints || []
      for (let i = 0; i < wps.length; i++) {
        const node = boss.rig.nodes[wps[i].part]
        if (!node || !node.visible) continue
        node.getWorldPosition(_proj)
        const base = projectSpatialMarker(_proj, camera, vw, vh, { avoidCenter30: true })
        const slot = resolveWeakpointScreenSlot(base, slots[i] || 'core', vw, vh)
        out.push({ x: slot.x / vw, y: slot.y / vh, label: wps[i].label, distance: Math.round(base.distanceM), tone: 'weakpoint' })
      }
    }
    for (const p of state.pickups) push(_v2.copy(p.node.position).setY(p.node.position.y + 0.6), '补给', 'sentry')
    return out
  }

  // ------------------------------------------------------------------ QA / external hooks
  function handleKey(code) {
    if (state.draftOpen) {
      const idx = code === 'Digit1' ? 0 : code === 'Digit2' ? 1 : code === 'Digit3' ? 2 : -1
      if (idx >= 0 && state.draftOptions[idx]) {
        applyMod(state.draftOptions[idx].id)
        return true
      }
      return false
    }
    if (code === 'Space' && state.cinematic) {
      endCinematic()
      return true
    }
    if (code === 'Space' && state.onboardingActive) {
      state.onboardingActive = false
      for (const b of beacons) b.beacon.group.visible = false
      hud?.updateOnboarding?.({ steps: null, visible: false })
      hud?.setActionPrompt?.(null)
      enemies?.killAll?.()
      startWave(0)
      return true
    }
    return false
  }

  function notifyAction(action) {
    if (!state.onboardingActive) return
    if (action === 'tracker') state.onboardingFlag = 'tracker'
    else if (action === 'kill') state.onboardingFlag = 'kill'
    else if (action === 'thermal') state.onboardingFlag = 'thermal'
    else if (action === 'sentry') state.onboardingFlag = 'sentry'
  }

  function onEnemyKilled(unit) {
    state.kills += 1
    state.waveKills += 1
    state.metrics.kills += 1
    addBioCharge(unit.arch.bioCharge || 0)
    if (state.siphon) hp.armor = Math.min(hp.maxArmor, hp.armor + 12)
    if (unit.archKey === 'breaker') dropSupply(unit.position)
    notifyAction('kill')
  }

  function onPartBroken() {
    state.metrics.weakpoints += 1
  }

  function onBossEvent(name) {
    if (name === 'weakpoint_destroyed') playBeat('boss_weakpoint_destroyed')
  }

  function jumpToWave(index) {
    const idx = Math.max(0, Math.min(WAVES.length - 1, Math.round(Number(index) || 0)))
    enemies?.killAll?.()
    enemies?.reset?.()
    state.queue.length = 0
    state.pendingBoss = false
    state.cinematic = null
    state.onboardingActive = false
    for (const b of beacons) b.beacon.group.visible = false
    hud?.setLetterbox?.(false, LETTERBOX_OFF)
    hud?.setScreenState?.('playing')
    hud?.updateOnboarding?.({ steps: null, visible: false })
    player?.setActive?.(true)
    weapons?.setVisible?.(true)
    player?.applyToCamera?.(null)
    for (const c of cores) {
      if (WAVES[idx].core === c.id) {
        c.destroyed = false
        c.hp = c.maxHp
        c.membrane = c.maxMembrane
        c.hitbox.visible = true
      } else if (WAVES[idx].core && c.id !== WAVES[idx].core) {
        c.destroyed = false
      }
    }
    startWave(idx)
    if (WAVES[idx].boss) spawnBoss()
  }

  function getSnapshot() {
    const wave = WAVES[state.waveIndex] || null
    const boss = enemies?.getBoss?.() || null
    const weaponSnap = weapons?.getSnapshot?.() || {}
    return {
      phase: state.phase,
      screenState: state.phase === 'victory' ? 'victory' : state.phase === 'defeat' ? 'defeat' : state.cinematic ? 'cutscene' : 'playing',
      wave: {
        index: state.waveIndex,
        totalWaves: WAVES.length,
        label: wave ? wave.label : '',
        objective: state.objective,
        kills: state.waveKills,
        remaining: state.queue.length + (enemies ? enemies.getAliveCount() : 0)
      },
      totalWaves: WAVES.length,
      weapon: { id: weaponSnap.weaponId, name: weaponSnap.weaponName, ammo: weaponSnap.ammo, reserve: weaponSnap.reserve },
      enemies: { boss: boss ? { name: boss.name, hp: boss.hp, maxHp: boss.maxHp, phase: boss.phase, dead: boss.state === 'dead' } : null },
      boss: boss ? { name: boss.name, hp: boss.hp, maxHp: boss.maxHp, phase: boss.phase, dead: boss.state === 'dead' } : null,
      player: { hp: hp.hp, maxHp: hp.maxHp, armor: hp.armor, maxArmor: hp.maxArmor },
      cores: cores.map(c => ({ id: c.id, hp: c.hp, membrane: c.membrane, destroyed: c.destroyed, active: c.active })),
      sentries: sentries?.getActiveCount?.() || 0,
      bioCharge: state.bioCharge,
      tier: state.tier,
      mods: [...state.mods],
      escapeUnlocked: state.escapeUnlocked,
      onboarding: { active: state.onboardingActive, index: state.onboardingIndex }
    }
  }

  return {
    state,
    hp,
    cores,
    WAVES,
    MODS,
    startMatch,
    update,
    buildHudFrame,
    getSnapshot,
    handleKey,
    notifyAction,
    onEnemyKilled,
    onPartBroken,
    onBossEvent,
    damagePlayer,
    damageCore,
    getTargetHitboxes: () => cores.filter(c => c.active && !c.destroyed).map(c => c.hitbox),
    applyMod,
    jumpToWave,
    skipCinematic: () => {
      if (state.cinematic) endCinematic()
    },
    setGodMode: flag => {
      state.godMode = Boolean(flag)
    },
    setPlayerDamageMult: mult => {
      state.damageMult = Number.isFinite(mult) ? mult : 1
    },
    getPlayerDamageMult: () => state.damageMult,
    damageBoss: amount => {
      const boss = enemies?.getBoss?.()
      if (!boss) return false
      enemies.applyDamage(boss.id, Math.max(1, Number(amount) || 1), { crit: true, weaponId: 'qa' })
      return true
    },
    finishBoss: () => {
      const boss = enemies?.getBoss?.()
      if (!boss) return false
      if (typeof enemies?.forceKill === 'function') return enemies.forceKill(boss.id)
      for (const wp of boss.arch.weakpoints || []) {
        const ps = boss.rigState.parts[wp.part]
        if (ps && !ps.broken) enemies.applyDamage(boss.id, ps.hp + 1, { partName: wp.part, crit: true, weaponId: 'qa' })
      }
      enemies.applyDamage(boss.id, boss.hp + 9999, { crit: true, weaponId: 'qa' })
      return true
    },
    isCinematic: () => Boolean(state.cinematic),
    getTimeScale: () => state.timeScale,
    getDifficulty: () => DIFFICULTY[state.difficulty] || DIFFICULTY.standard,
    reset: resetMatch
  }
}
