/**
 * S08 玩法数值配置（逐项转写自 design/game_spec.json，武器/技能/敌人/波次/难度）
 *
 * 约定：
 *   - 武器 id 与 S05 冻结 HUD 的 DEFAULT_WEAPONS 对齐（weapon_primary / weapon_secondary / weapon_melee），
 *     名称保持 MK-7 BALLAST / LP-9 / MELT-CUT，HUD 弹药面板线稿与菜单武器卡条才能零改动复用
 *   - 技能 id 与 S05 冻结技能托盘默认三槽对齐（skill_steam_pulse / skill_blast_guard / skill_coolant_flush）
 *   - 敌人 id 与 assets/models/hero/*.glb 文件名一致
 */

export const PLAYER_DEFS = {
  hp: 100,
  armor: 100,
  walkSpeed: 5.4,
  sprintSpeed: 7.4,
  crouchSpeed: 2.6,
  jumpSpeed: 5.6,
  gravity: 18.5,
  slideSpeed: 9.5,
  slideSec: 0.65,
  dodgeImpulse: 8.5,
  dodgeSec: 0.28,
  dodgeCooldown: 1.4,
  dodgeIFrameSec: 0.18,
  staminaDrainSec: 6.0,
  staminaRefillSec: 3.5,
  radius: 0.42,
  standEye: 1.68,
  crouchEye: 1.08,
  armorAbsorb: 0.6,
  armorRegenDelay: 5.0,
  armorRegenPerSec: 14,
  adsFov: 42,
  // 控制平台护栏（含三处坡道口的隐形屏障）：玩家必须坚守高架控制平台
  deckRails: [
    { min: [-10.2, 4.5, 15.95], max: [-2.8, 6.9, 16.3] },
    { min: [2.8, 4.5, 15.95], max: [10.2, 6.9, 16.3] },
    { min: [-2.8, 4.5, 15.9], max: [2.8, 6.9, 16.2] },
    { min: [9.8, 4.5, 16.0], max: [10.2, 6.9, 26.0] },
    { min: [-10.2, 4.5, 16.0], max: [-9.8, 6.9, 26.0] }
  ]
}

export const WEAPON_DEFS = [
  {
    id: 'weapon_primary',
    slot: 'PRIMARY',
    name: 'MK-7 BALLAST',
    subLabel: 'ARC-RIVET RIFLE',
    kind: 'firearm',
    auto: true,
    magSize: 36,
    reserve: 216,
    rpm: 660,
    damage: 24,
    weakMult: 2.0,
    reloadSec: 2.1,
    rangeM: 38,
    spreadBase: 0.3,
    spreadMove: 0.28,
    spreadAds: 0.06,
    heatPerShot: 0.026,
    ventSec: 1.6,
    overheatEvery: 12,
    overheatMult: 1.8,
    fuseHits: 3,
    fuseStaggerSec: 0.6,
    recoil: { kickZ: 0.05, kickPitch: 0.042, kickRoll: 0.014 },
    zoom: 1.0,
    adsSec: 0.18,
    switchSec: 0.22,
    tracerSpeed: 190
  },
  {
    id: 'weapon_secondary',
    slot: 'SECONDARY',
    name: 'LP-9',
    subLabel: 'RAIL CARBINE',
    kind: 'firearm',
    auto: false,
    magSize: 6,
    reserve: 36,
    rpm: 90,
    damage: 145,
    weakMult: 2.5,
    shieldMult: 2.0,
    reloadSec: 2.6,
    rangeM: 70,
    chargeSec: 0.35,
    coolantPerShot: 0.12,
    spreadBase: 0.08,
    spreadMove: 0.2,
    spreadAds: 0.0,
    recoil: { kickZ: 0.085, kickPitch: 0.07, kickRoll: 0.02 },
    zoom: 0.74,
    adsSec: 0.26,
    switchSec: 0.26,
    tracerSpeed: 0
  },
  {
    id: 'weapon_melee',
    slot: 'MELEE',
    name: 'MELT-CUT',
    subLabel: 'PLASMA BLADE',
    kind: 'melee',
    auto: false,
    magSize: 0,
    reserve: 0,
    rpm: 80,
    damage: 120,
    weakMult: 1.0,
    swingSec: 0.42,
    cooldownSec: 0.75,
    rangeM: 2.9,
    arcDeg: 78,
    paralyzeSec: 0.8,
    executeRatio: 0.25,
    reloadBoostSec: 1.5,
    reloadBoostMult: 1.3,
    zoom: 1.0,
    adsSec: 0.1,
    switchSec: 0.2,
    recoil: { kickZ: 0.03, kickPitch: 0.02, kickRoll: 0.04 }
  }
]

export const SKILL_DEFS = [
  {
    id: 'skill_steam_pulse',
    key: 'KeyQ',
    label: 'STEAM PULSE',
    cooldown: 16,
    radius: 9,
    knockback: 6,
    blindSec: 3
  },
  {
    id: 'skill_blast_guard',
    key: 'KeyE',
    label: 'BLAST GUARD',
    cooldown: 10,
    duration: 4,
    arcDeg: 150
  },
  {
    id: 'skill_coolant_flush',
    key: 'KeyF',
    label: 'COOLANT FLUSH',
    cooldown: 12,
    armorGain: 35,
    fastReloadSec: 1.5
  }
]

/**
 * 敌人原型。weakLocal / muzzleLocal 为模型局部坐标（模型正面朝 -Z，底面 y=0，单位米），
 * 由 GLB 包围盒实测推导（见 ._tmp/S08/rev0/probe_enemy_glb.mjs）。
 */
export const ENEMY_DEFS = {
  enemy_drone_welder: {
    id: 'enemy_drone_welder',
    name: 'WELDER BEE',
    pool: 8,
    hp: 90,
    speed: 9.5,
    radius: 0.6,
    height: 0.5,
    weakMult: 2.5,
    weakLocal: [0, 0.3, 0.34],
    weakRadius: 0.3,
    muzzleLocal: [0, 0.12, -0.44],
    coreColor: [0.4, 2.6, 3.4],
    coreLocal: [0, 0.3, 0.3],
    coreRadius: 0.11,
    flame: { range: 7.0, dps: 32, duration: 1.8, coneDeg: 34, telegraph: 0.45 },
    dive: { damage: 18, selfDamageRatio: 0.2, speed: 16, telegraph: 0.5, reach: 1.5 },
    hoverSec: [1.2, 2.4],
    coreDrain: 0,
    flying: true
  },
  enemy_hound_crawler: {
    id: 'enemy_hound_crawler',
    name: 'DUCT HOUND',
    pool: 10,
    hp: 70,
    speed: 11,
    radius: 0.45,
    height: 0.7,
    weakMult: 2.0,
    weakLocal: [0, 0.6, 0.0],
    weakRadius: 0.26,
    muzzleLocal: [0, 0.44, -0.68],
    coreColor: [3.2, 1.4, 0.3],
    coreLocal: [0, 0.66, 0.02],
    coreRadius: 0.08,
    bite: { damage: 22, telegraph: 0.35, triggerRange: 5.5, leapSpeed: 14, leapSec: 0.45, reach: 1.7 },
    maul: { hits: 3, damage: 10, interval: 0.3, range: 2.1 },
    coreDrain: 4,
    flying: false
  },
  enemy_sentinel_shield: {
    id: 'enemy_sentinel_shield',
    name: 'SHIELD SENTINEL',
    pool: 4,
    hp: 420,
    speed: 2.6,
    radius: 0.85,
    height: 2.46,
    weakMult: 3.0,
    weakLocal: [0, 1.35, 0.95],
    weakRadius: 0.4,
    muzzleLocal: [0, 1.574, -1.174],
    shieldLocal: [0, 1.3, -1.25],
    coreColor: [3.4, 0.9, 0.25],
    coreLocal: [0, 1.35, 1.0],
    coreRadius: 0.13,
    frontalReduction: 0.85,
    shieldHp: 260,
    overheatSec: 4,
    burst: { shots: 3, damage: 14, interval: 0.16, range: 30, telegraph: 0.7, hitChance: 0.75 },
    bash: { damage: 45, range: 3.2, knockback: 3, telegraph: 0.5 },
    coreDrain: 6,
    flying: false
  },
  enemy_boss_warden: {
    id: 'enemy_boss_warden',
    name: 'TURBINE WARDEN',
    pool: 1,
    hp: 3200,
    speed: 2.2,
    radius: 2.0,
    height: 4.3,
    weakMult: 2.5,
    weakLocal: [0, 2.15, -0.36],
    weakRadius: 0.55,
    muzzleLocal: [0, 2.663, -0.761],
    cannonL: [-1.25, 2.2, -1.15],
    cannonR: [1.25, 2.2, -1.15],
    coreColor: [5.2, 1.9, 0.45],
    coreLocal: [0, 2.15, -0.36],
    coreRadius: 0.36,
    phaseThresholds: [0.66, 0.33],
    cannon: { shots: 5, damage: 22, interval: 0.18, telegraph: 0.8, hitChance: 0.7 },
    steam: { dps: 12, duration: 4, telegraph: 1.5 },
    sweep: { damage: 40, telegraph: 1.2 },
    ram: { damage: 30, range: 4.2, telegraph: 0.9 },
    summon: { phase1: { every: 20, drones: 2, hounds: 0 }, phase2: { drones: 3, hounds: 3 } },
    home: [0, 1.2, 4.5],
    roam: { minX: -5.5, maxX: 5.5, minZ: 1.6, maxZ: 8.4 },
    coreDrain: 0,
    flying: false,
    isBoss: true
  }
}

/** 波次编排（design/game_spec.json#waves）：5 波，第 5 波含 Boss */
export const WAVE_DEFS = [
  { drones: 4, hounds: 2, sentinels: 0, boss: 0 },
  { drones: 3, hounds: 6, sentinels: 0, boss: 0 },
  { drones: 4, hounds: 3, sentinels: 2, boss: 0 },
  { drones: 5, hounds: 6, sentinels: 3, boss: 0 },
  { drones: 4, hounds: 4, sentinels: 0, boss: 1 }
]

export const DIFFICULTY_DEFS = {
  standard: { id: 'standard', label: 'STANDARD', hpScale: 1, damageScale: 1, coreHp: 1000 },
  overpressure: { id: 'overpressure', label: 'OVERPRESSURE', hpScale: 1.25, damageScale: 1.3, coreHp: 800 },
  meltdown: { id: 'meltdown', label: 'MELTDOWN', hpScale: 1.5, damageScale: 1.6, coreHp: 600 }
}

export const MATCH_DEFS = {
  introSec: 2.6,
  intermissionSec: 12,
  victoryDelaySec: 2.2,
  maxConcurrent: 12,
  spawnIntervalSec: 1.5,
  supplyCoreRepair: 0.15,
  coreWarnRatio: 0.5,
  killfeedSec: 3.2
}

export const SURFACE_FOOTSTEP = {
  control: 'footstep_metal',
  service: 'footstep_metal',
  east: 'footstep_metal',
  west: 'footstep_metal',
  floor: 'footstep_wet'
}
