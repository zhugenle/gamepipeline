/**
 * S06 Gameplay Configuration — 数值与空间单源（镜像自 S01 三支柱策划）
 *
 * 唯一真源：
 *   design/game_spec.json        → 玩家 / 武器 / 战术动作 / 敌人 / Boss / 流程 / 成长 / 难度
 *   design/level_layout.json     → 泵站 / 油桶 / 补给箱 / 出生点 / 环形车道
 *   design/world_story.json      → 叙事节拍（文本由 story_director 运行时读取）
 *   design/controls_onboarding.json → 键位与引导（文本由 onboarding 运行时读取）
 *
 * 视模握持姿态（hip/ads + armPose/armOffset）已用 ._tmp/S06/rev0/glb_probe/verify-viewmodel.mjs
 * 对齐 run-browser-qa.py 的视模穿模审计阈值（零重叠 / 零横截面外露 / 零交叉）。
 */

export const PLAYER_CONFIG = Object.freeze({
  health: 100,
  armorMax: 100,
  armorRegenDelaySec: 4,
  armorRegenPerSec: 22,
  postHitGraceSec: 0.25,
  walkMps: 5.2,
  sprintMps: 7.8,
  crouchMps: 2.8,
  jumpHeightM: 1.15,
  stepHeightM: 0.45,
  slideDistanceM: 4.5,
  slideDamageReduction: 0.3,
  dashCooldownSec: 1.8,
  radius: 0.42,
  standEyeHeight: 1.68,
  crouchEyeHeight: 1.08,
  gravity: 19.6
})

export const DIFFICULTY_TIERS = Object.freeze({
  recruit: { id: 'recruit', label: '入门', enemyDamageMult: 0.65, enemyHpMult: 0.85, timerSec: 1080, supplyMult: 1.4 },
  standard: { id: 'standard', label: '标准', enemyDamageMult: 1.0, enemyHpMult: 1.0, timerSec: 840, supplyMult: 1.0 },
  veteran: { id: 'veteran', label: '老兵', enemyDamageMult: 1.35, enemyHpMult: 1.15, timerSec: 720, supplyMult: 0.8 }
})

export const VIEWMODEL_CONFIG = Object.freeze({
  armsAsset: 'assets/models/hero/player_arms.glb',
  minEffectiveDepthM: 0.65,
  swayLerp: 12,
  adsLerp: 14,
  bobAmp: 0.012,
  wallRetractStartM: 1.05,
  wallRetractFullM: 0.5
})

/**
 * 三件武装（顺序 = 菜单槽位 1/2/3）。
 * gripMode / armPoseR / armPoseL / armOffsetL 即 alignArmsToWeaponSockets 的 gripProfile。
 */
export const WEAPON_CONFIGS = Object.freeze([
  {
    id: 'weapon_rivet_flamer_smg',
    asset: 'assets/models/hero/weapon_rivet_flamer_smg.glb',
    name: '双管喷火铆钉冲锋枪',
    shortName: '铆钉冲锋枪',
    gripMode: 'two_handed',
    fireModeLabel: '铆钉连射',
    fireModeTone: 'rivet',
    hip: { pos: [0.165, -0.185, -0.4], rot: [0.015, 0.05, -0.02] },
    ads: { pos: [0.0, -0.262, -0.3], rot: [0, 0, 0] },
    adsFov: 40,
    gripProfile: {
      gripMode: 'two_handed',
      armPoseR: { rotation: [0, 0.25, 0] },
      armOffsetR: [0, 0, 0],
      armPoseL: { rotation: [1.2, 0.15, 0] },
      armOffsetL: [0, -0.14, 0]
    },
    muzzleSockets: { rivet: 'socket_muzzle_rivet', flame: 'socket_muzzle_flame' },
    colorHex: 0xffb347,
    modes: {
      rivet: {
        id: 'rivet',
        label: '铆钉连射',
        tone: 'rivet',
        damage: 14,
        rpm: 780,
        mag: 45,
        reserve: 270,
        rangeM: 45,
        headshotMult: 1.8,
        spreadDeg: 0.9,
        adsSpreadMult: 0.35,
        recoil: { kickZ: 0.018, kickPitch: 0.008, kickRoll: 0.004 }
      },
      flame: {
        id: 'flame',
        label: '喷火',
        tone: 'flame',
        dps: 55,
        rangeM: 9,
        coneDeg: 22,
        fuelMax: 100,
        fuelPerSec: 9,
        igniteDps: 12,
        igniteSec: 3,
        recoil: { kickZ: 0.004, kickPitch: 0.001, kickRoll: 0.002 }
      }
    },
    reloadSec: 2.2,
    switchSec: 0.34,
    sfx: { fire: 'weapon_rivet_fire', flame: 'weapon_flame_ignite', reload: 'rivet_reload' }
  },
  {
    id: 'weapon_sawblade_scattergun',
    asset: 'assets/models/hero/weapon_sawblade_scattergun.glb',
    name: '气动高温锯片弹跳霰弹炮',
    shortName: '锯片霰弹炮',
    gripMode: 'two_handed',
    fireModeLabel: '锯片弹射',
    fireModeTone: 'saw',
    hip: { pos: [0.175, -0.2, -0.42], rot: [0.015, 0.05, -0.02] },
    ads: { pos: [0.0, -0.336, -0.32], rot: [0, 0, 0] },
    adsFov: 40,
    gripProfile: {
      gripMode: 'two_handed',
      armPoseR: { rotation: [0, 0.25, 0] },
      armOffsetR: [0, 0, 0],
      armPoseL: { rotation: [1.2, 0.15, 0] },
      armOffsetL: [0, -0.14, 0]
    },
    muzzleSockets: { saw: 'socket_muzzle_saw' },
    colorHex: 0xff8a2a,
    fire: {
      damage: 120,
      bounces: 3,
      bounceDamageDecay: 0.65,
      bounceSeekRadiusM: 4,
      rpm: 55,
      mag: 5,
      reserve: 30,
      reloadSec: 2.6,
      spreadDeg: 6,
      adsSpreadMult: 0.6,
      rangeM: 60,
      speedMps: 58,
      shieldDamageMult: 3,
      armorPierce: true,
      recoil: { kickZ: 0.07, kickPitch: 0.05, kickRoll: 0.02 }
    },
    pressure: { full: 100, costPerShot: 34, regenPerSec: 55, regenDelaySec: 1.2 },
    switchSec: 0.4,
    sfx: { fire: 'weapon_saw_fire', reload: 'saw_reload' }
  },
  {
    id: 'gadget_fuel_arc_canister',
    asset: 'assets/models/hero/gadget_fuel_arc_canister.glb',
    name: '自制燃油电弧爆裂罐',
    shortName: '电弧爆裂罐',
    gripMode: 'one_handed',
    fireModeLabel: '蓄力投掷',
    fireModeTone: 'canister',
    hip: { pos: [0.24, -0.3, -0.45], rot: [0.02, 0.1, 0] },
    ads: { pos: [0.16, -0.24, -0.4], rot: [0.02, 0.1, 0] },
    adsFov: 62,
    gripProfile: {
      gripMode: 'one_handed',
      armPoseR: { rotation: [0.55, 0.75, 0] },
      armOffsetR: [0.14, 0.04, 0.02]
    },
    muzzleSockets: { throw: 'socket_throw' },
    colorHex: 0x6fd6ff,
    throw: {
      fuseSec: 0.8,
      carryMax: 3,
      cooldownSec: 1.5,
      radiusM: 5.5,
      damageCenter: 180,
      damageEdge: 60,
      minSpeedMps: 9,
      maxSpeedMps: 24,
      chargeSec: 0.9,
      bossTankMult: 2.5
    },
    arcChain: { targets: 3, rangeM: 6, damage: 45, stunSec: 1.2 },
    firePool: { durationSec: 6, dps: 20, radiusM: 3.2 },
    switchSec: 0.3,
    sfx: { fire: 'canister_throw', reload: 'canister_reload' }
  }
])

export const TACTICAL_CONFIG = Object.freeze({
  buttstock_bash: {
    id: 'buttstock_bash',
    key: 'KeyF',
    damage: 55,
    knockbackM: 3.5,
    shieldDamage: 250,
    staggerSec: 0.9,
    cooldownSec: 1.2,
    rangeM: 2.9,
    coneDeg: 70
  },
  interact: { key: 'KeyE', rangeM: 2.6 }
})

export const ENEMY_CONFIGS = Object.freeze({
  enemy_welder_raider: {
    id: 'enemy_welder_raider',
    asset: 'assets/models/hero/enemy_welder_raider.glb',
    name: '焊枪掠夺狂徒',
    rig: 'skinned',
    hp: 90,
    speedMps: 5.6,
    radius: 0.55,
    height: 1.85,
    yawOffset: Math.PI,
    engageRangeM: 16,
    attacks: [
      { id: 'torch_flare', telegraphSec: 0.7, rangeM: 5, damage: 18, warnSfx: 'warn_torch_flare', fireSfx: 'torch_flare', cooldownSec: 1.6 },
      { id: 'arc_poke', telegraphSec: 0.6, rangeM: 14, damage: 12, warnSfx: 'warn_arc_poke', fireSfx: 'arc_poke', cooldownSec: 2.1 }
    ],
    gear: [
      { part: 'part_torch', asset: 'assets/models/props/prop_welder_torch.glb', socket: 'socket_hand_r', hp: 45, effect: 'disable_weapon', label: '焊枪', mount: { rotation: [-0.6078, 0.3026, 0.8146], scale: 0.7998, offset: [0.0665, -0.0721, 0.0126] } },
      { part: 'part_fuel_pack', asset: 'assets/models/props/prop_gas_cylinder.glb', socket: 'socket_back', hp: 40, effect: 'explode_core', label: '背部燃料罐', explodeRadiusM: 3.5, explodeDamage: 60, weakpoint: true, mount: { rotation: [-1.5708, 0, 0], scale: 0.3076, offset: [0, 0.2707, 0.2404] } }
    ],
    drops: ['rivet', 'fuel'],
    scrap: 6
  },
  enemy_chrome_brute: {
    id: 'enemy_chrome_brute',
    asset: 'assets/models/hero/enemy_chrome_brute.glb',
    name: '镀铬重装暴徒',
    rig: 'skinned',
    hp: 340,
    speedMps: 2.6,
    radius: 0.8,
    height: 2.35,
    yawOffset: Math.PI,
    engageRangeM: 18,
    frontBlockRatio: 0.85,
    attacks: [
      { id: 'shield_slam', telegraphSec: 1.0, rangeM: 3.2, damage: 45, knockbackM: 4, warnSfx: 'warn_shield_slam', fireSfx: 'shield_slam', cooldownSec: 2.2 },
      { id: 'scrap_shotgun', telegraphSec: 0.9, rangeM: 12, damage: 30, warnSfx: 'warn_scrap_shotgun', fireSfx: 'scrap_shotgun', cooldownSec: 2.6, requiresBrokenShield: true }
    ],
    gear: [
      { part: 'part_car_door_shield', asset: 'assets/models/props/prop_car_door_shield.glb', socket: 'socket_hand_l', hp: 260, effect: 'shatter_shield', label: '汽车钢门重盾', staggerSec: 2.6, isShield: true, mount: { rotation: [-1.6458, 0.6939, 2.5413], scale: 0.5712, offset: [0.1446, -0.1406, -0.265] } },
      { part: 'part_helmet', asset: 'assets/models/props/prop_jerrycan.glb', socket: 'socket_head', hp: 60, effect: 'detach_only', label: '头盔', weakpoint: true, headMult: 2, mount: { rotation: [1.5708, 0, 3.1416], scale: 0.596, offset: [-0.0003, -0.0001, -0.0362] } }
    ],
    drops: ['armor', 'saw'],
    scrap: 18
  },
  enemy_scrap_rotorcraft: {
    id: 'enemy_scrap_rotorcraft',
    asset: 'assets/models/hero/enemy_scrap_rotorcraft.glb',
    name: '废料旋翼机',
    rig: 'rigid',
    hp: 150,
    speedMps: 9,
    radius: 1.3,
    height: 1.3,
    hoverMinM: 6,
    hoverMaxM: 9,
    engageRangeM: 26,
    attacks: [
      { id: 'bomb_drop', telegraphSec: 0.9, damage: 55, radiusM: 3.5, warnSfx: 'warn_bomb_drop', fireSfx: 'bomb_drop', cooldownSec: 3.4 }
    ],
    parts: {
      part_rotor_l: { role: 'weakpoint', label: '左旋翼', hp: 60, mult: 1.4, onBreak: 'cripple_rotor' },
      part_rotor_r: { role: 'weakpoint', label: '右旋翼', hp: 60, mult: 1.4, onBreak: 'cripple_rotor' },
      part_gear: { role: 'weapon', label: '抛雷挂架', hp: 70, mult: 1.0, onBreak: 'disable_weapon' },
      part_body: { role: 'chassis', label: '机身', mult: 1.0 },
      part_tail: { role: 'chassis', label: '尾梁', mult: 0.9 }
    },
    crashRadiusM: 4,
    crashDamage: 70,
    drops: ['canister'],
    scrap: 10
  }
})

export const BOSS_CONFIG = Object.freeze({
  id: 'boss_raider_war_rig',
  name: '轰鸣改造战车巨械',
  hp: 9000,
  radius: 3.4,
  turnRateRad: 0.9,
  turnRadiusM: 6,
  cruiseSpeedMps: 6.2,
  ramSpeedMps: 15.5,
  ringRoad: { center: [0, 0], innerRadiusM: 17, outerRadiusM: 23, laneRadiusM: 20 },
  phases: [
    { id: 'p1', name: '碾压巡游', hpAbove: 0.66 },
    { id: 'p2', name: '烈焰拖网', hpAbove: 0.33 },
    { id: 'p3', name: '殉爆临界', hpAbove: 0 }
  ],
  attacks: {
    ram: { telegraphSec: 1.2, damage: 70, cooldownSec: 6.5, warnSfx: 'warn_ram', hitSfx: 'saw_arm_hit', bandWidthM: 5.2, lengthM: 22 },
    turret_sweep: { telegraphSec: 0.9, dps: 28, durationSec: 2.6, cooldownSec: 7.5, warnSfx: 'warn_turret_sweep', fireSfx: 'turret_sweep', rangeM: 17, arcDeg: 120 },
    saw_arm: { telegraphSec: 1.0, damage: 55, cooldownSec: 8.5, phase: 2, warnSfx: 'warn_saw_arm', hitSfx: 'saw_arm_hit', radiusM: 7.5 },
    fuel_spray: { telegraphSec: 0.8, damage: 20, cooldownSec: 10, phase: 2, warnSfx: 'warn_fuel_spray', fireSfx: 'fuel_spray', radiusM: 6 },
    meltdown: { telegraphSec: 1.5, damage: 120, cooldownSec: 15, phase: 3, warnSfx: 'warn_meltdown', fireSfx: 'meltdown', radiusM: 13, interruptible: true }
  },
  weakpoints: [
    { id: 'tank_l', part: 'part_turbine_l', socket: 'socket_turbine_l', label: '左侧镀铬涡轮油箱', hp: 1000, breakDamage: 1200, turnPenalty: 0.35, ramCooldownAdd: 2, phase: 1 },
    { id: 'tank_r', part: 'part_turbine_r', socket: 'socket_turbine_r', label: '右侧镀铬涡轮油箱', hp: 1000, breakDamage: 1200, turnPenalty: 0.35, ramCooldownAdd: 2, phase: 1 },
    { id: 'turret', part: 'part_turret', socket: 'socket_turret_pivot', label: '车顶喷火炮塔', hp: 1200, breakDamage: 900, phase: 2 },
    { id: 'reactor', part: 'socket_reactor', socket: 'socket_reactor', label: '驾驶舱后反应炉', hp: 0, mult: 2, phase: 3 }
  ],
  interruptStaggerSec: 2.2,
  deathDurationSec: 2.4
})

export const LEVEL_POINTS = Object.freeze({
  bounds: [-34, -34, 34, 34],
  floorY: 0,
  playerSpawn: { position: [0, 0, 29], yaw: 0 },
  bossEntry: { position: [15, 0, -21], heading: [0, 0, 1] },
  gantryY: 5.5,
  derrickDeckY: 1.2,
  pumps: [
    { id: 'pump_west', label: '西泵', position: [-25, 0, 8], hp: 900 },
    { id: 'pump_east', label: '东泵', position: [24, 0, -8], hp: 900 },
    { id: 'pump_north', label: '北泵', position: [0, 5.5, -26], hp: 900 }
  ],
  drums: [
    { id: 'drum_inner_sw', position: [-14, 0, 14], hp: 60, explosionRadiusM: 4, explosionDamage: 90, instanceIndex: 0 },
    { id: 'drum_inner_ne', position: [14, 0, -14], hp: 60, explosionRadiusM: 4, explosionDamage: 90, instanceIndex: 1 },
    { id: 'drum_west_yard', position: [-22, 0, 4], hp: 60, explosionRadiusM: 4, explosionDamage: 90, instanceIndex: 2 },
    { id: 'drum_east_yard', position: [22, 0, -2], hp: 60, explosionRadiusM: 4, explosionDamage: 90, instanceIndex: 3 }
  ],
  supplyCrates: [
    { id: 'crate_s1', position: [-6, 0, 22] },
    { id: 'crate_s2', position: [6, 0, 22] },
    { id: 'crate_w1', position: [-24, 0, 2] },
    { id: 'crate_e1', position: [24, 0, 6] },
    { id: 'crate_n1', position: [-12, 5.5, -26] },
    { id: 'crate_n2', position: [12, 5.5, -26] }
  ],
  breachSpawns: [
    [-5, 0, 17], [5, 0, 17], [0, 0, 13]
  ]
})

export const FLOW_CONFIG = Object.freeze({
  timer: { label: '油库引爆倒计时', bonusPerPumpSec: 90 },
  stages: {
    breach: {
      id: 'breach',
      name: '南闸门突入',
      objective: '突入堡垒并抵达钻塔底院',
      hint: '沿闸门通道前进，清掉挡路的焊枪狂徒',
      spawns: [{ enemy: 'enemy_welder_raider', count: 3 }]
    },
    pumps: {
      id: 'pumps',
      name: '摧毁三座劫持输油泵',
      guards: {
        pump_west: [{ enemy: 'enemy_welder_raider', count: 5 }, { enemy: 'enemy_scrap_rotorcraft', count: 2 }],
        pump_east: [{ enemy: 'enemy_chrome_brute', count: 2 }, { enemy: 'enemy_welder_raider', count: 4 }],
        pump_north: [{ enemy: 'enemy_welder_raider', count: 4 }, { enemy: 'enemy_chrome_brute', count: 1 }, { enemy: 'enemy_scrap_rotorcraft', count: 3 }]
      },
      reinforcementPool: [
        { enemy: 'enemy_welder_raider', count: 3 },
        { enemy: 'enemy_scrap_rotorcraft', count: 1 }
      ]
    },
    boss: {
      id: 'boss',
      name: '击败帮派领主',
      objective: '击败「轰鸣改造战车巨械」',
      reinforcements: [{ enemy: 'enemy_scrap_rotorcraft', count: 2 }, { enemy: 'enemy_welder_raider', count: 3 }]
    }
  },
  pumpDamageMult: { weapon_sawblade_scattergun: 1.6, gadget_fuel_arc_canister: 1.8 }
})

/** S01 成长：8 张改装卡；4 张由冻结 UI 改装台 4 选 1 呈现，其余随泵毁自动附赠。 */
export const MOD_CATALOG = Object.freeze({
  sharp: { uiId: 'sharp', specId: 'mod_rivet_core', name: '穿甲铆钉弹芯', effect: '铆钉伤害 +35% 并穿透 1 个目标' },
  melt: { uiId: 'melt', specId: 'mod_pressure_tank', name: '加压燃料罐', effect: '喷火射程 +40%、燃料上限 +50%' },
  pierce: { uiId: 'pierce', specId: 'mod_saw_rebound', name: '锯片回弹', effect: '锯片弹跳次数 +2' },
  salvage: { uiId: 'salvage', specId: 'mod_scrap_recycle', name: '废料回收', effect: '补给掉落 +50%、弹药上限 +25%' }
})

export const AUTO_MOD_SEQUENCE = Object.freeze([
  ['mod_chrome_plate'],
  ['mod_arc_chain'],
  ['mod_overdrive_bolt', 'mod_turbo_boots']
])

export function createModState() {
  return {
    list: [],
    rivetDamageMult: 1,
    rivetPierce: 0,
    flameRangeMult: 1,
    fuelMaxMult: 1,
    sawBounceBonus: 0,
    arcTargetBonus: 0,
    canisterCooldownMult: 1,
    armorMaxBonus: 0,
    armorRegenDelayReduce: 0,
    supplyMult: 1,
    ammoMaxMult: 1,
    sprintMult: 1,
    slideMult: 1,
    fireRateMult: 1,
    reloadMult: 1
  }
}

export function applySpecMod(state, specId) {
  if (!state || !specId) return state
  if (!state.list.includes(specId)) state.list.push(specId)
  switch (specId) {
    case 'mod_rivet_core':
      state.rivetDamageMult *= 1.35
      state.rivetPierce += 1
      break
    case 'mod_pressure_tank':
      state.flameRangeMult *= 1.4
      state.fuelMaxMult *= 1.5
      break
    case 'mod_saw_rebound':
      state.sawBounceBonus += 2
      break
    case 'mod_arc_chain':
      state.arcTargetBonus += 2
      state.canisterCooldownMult *= 0.75
      break
    case 'mod_chrome_plate':
      state.armorMaxBonus += 50
      state.armorRegenDelayReduce += 1
      break
    case 'mod_scrap_recycle':
      state.supplyMult *= 1.5
      state.ammoMaxMult *= 1.25
      break
    case 'mod_turbo_boots':
      state.sprintMult *= 1.15
      state.slideMult *= 1.3
      break
    case 'mod_overdrive_bolt':
      state.fireRateMult *= 1.2
      state.reloadMult *= 0.8
      break
    default:
      break
  }
  return state
}
