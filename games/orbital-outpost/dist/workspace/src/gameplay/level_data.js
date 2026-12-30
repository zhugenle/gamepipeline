/**
 * S06 · 玩法规格数据层（单一事实来源）
 * ---------------------------------------------------------------------------
 * 数值全部取自 design/game_spec.json（S01 定稿），本文件只做「可运行常量」转写，
 * 不引入任何渲染 / UI / VFX SDK。碰撞与坡道坐标与 S04 视觉几何 1:1 对齐。
 */

/** 竞技场可行走范围（围墙内侧） */
export const ARENA = { minX: -22.6, maxX: 22.6, minZ: -18.6, maxZ: 18.6 }

export const PLAYER = {
  radius: 0.36,
  height: 1.8,
  eye: 1.62,
  crouchEye: 1.02,
  walk: 5.4,
  sprint: 8,
  crouch: 2.8,
  slide: 9.6,
  slideTime: 0.75,
  slideCooldown: 1.2,
  dashSpeed: 25,
  dashTime: 0.24,
  dashCooldown: 2.2,
  dashInvuln: 0.15,
  jumpHeight: 1.15,
  gravity: 22,
  stepUp: 0.55,
  airStepUp: 0.85,
  accelGround: 62,
  accelAir: 16,
  hp: 100,
  armor: 60,
  armorRegenDelay: 5,
  armorRegen: 6,
  footstepStride: 2.3,
  spawn: { x: 0, y: 1.2, z: -8.8, yaw: Math.PI, pitch: 0 }
}

export const ENGINE = {
  chargeRate: 0.32,
  waveSurge: 8,
  integrity: 1000,
  milestones: [25, 50, 75, 100],
  halfChargeBelow: 50,
  lastStandBelow: 30,
  lastStandDamage: 1.2,
  lastStandCapSpeed: 1.5,
  center: [0, 1.2, -13.5],
  /** 敌人啃噬引擎的判定面（引擎正面 z = -10.6） */
  frontZ: -10.6,
  frontHalfWidth: 3.2,
  reach: 2.6,
  /** 引擎受击点（用于 HUD / 特效定位） */
  hitPoint: [0, 2.4, -10.4]
}

/** 武器规格（slot 0/1/2 与冻结 HUD 的 WEAPONS 顺序一致） */
export const WEAPONS = [
  {
    id: 'rail_rifle',
    asset: 'assets/models/hero/weapon_primary_rail_rifle.glb',
    audioId: 'weapon_primary_rail_rifle',
    kind: 'rail',
    name: 'RAIL RIFLE',
    auto: true,
    rpm: 540,
    damage: 24,
    critMult: 2.2,
    magazine: 30,
    reserve: 150,
    reload: 1.9,
    hipSpreadDeg: 2.4,
    adsSpreadDeg: 0.25,
    adsFov: 48,
    range: 120,
    capMax: 3,
    capHitsPerPip: 6,
    pierceCharge: 0.45,
    pierceMult: 3,
    pierceWeakBonus: 1.5,
    switchTime: 0.34,
    muzzleSocket: 'socket_muzzle',
    adsSocket: 'socket_optic'
  },
  {
    id: 'plasma_scatter',
    asset: 'assets/models/hero/weapon_secondary_plasma_scatter.glb',
    audioId: 'weapon_secondary_plasma_scatter',
    kind: 'scatter',
    name: 'PLASMA SCATTER',
    auto: false,
    pellets: 9,
    spreadDeg: 8.5,
    damage: 10,
    interval: 0.78,
    magazine: 6,
    reserve: 36,
    reload: 2.1,
    hipSpreadDeg: 8.5,
    adsSpreadDeg: 5.2,
    adsFov: 60,
    range: 42,
    meltDps: 6,
    meltTime: 2,
    meltMax: 3,
    meltSplash: 3,
    overloadAmmo: 2,
    overloadRange: 4,
    overloadStun: 1.2,
    switchTime: 0.36,
    muzzleSocket: 'socket_muzzle',
    adsSocket: 'socket_muzzle'
  },
  {
    id: 'thermal_cutter',
    asset: 'assets/models/hero/weapon_melee_thermal_cutter.glb',
    audioId: 'weapon_melee_thermal_cutter',
    kind: 'cutter',
    name: 'THERMAL CUTTER',
    auto: false,
    damage: 55,
    heavyDamage: 95,
    interval: 0.5,
    heavyInterval: 0.9,
    range: 2.4,
    parryWindow: 0.2,
    parryStun: 1.5,
    killArmor: 15,
    switchTime: 0.28,
    muzzleSocket: 'socket_blade_tip',
    adsSocket: null
  }
]

export const SKILLS = {
  spore: { id: 'spore', key: 'Q', cooldown: 12, radius: 4, duration: 5, dps: 14, slow: 0.35, range: 26 },
  resonance: { id: 'resonance', key: 'E', channel: 1.2, radius: 14, stun: 2.5, damage: 120 },
  cutter: { id: 'cutter', key: 'F', cooldown: 0 }
}

/** 敌人规格：命中体 = 局部空间 AABB（模型前方 +Z），弱点 = 局部球 */
export const ENEMIES = {
  crawler: {
    id: 'crawler',
    asset: 'enemy_drill_crawler',
    label: 'DRILL CRAWLER',
    icon: 'crawler',
    hp: 60,
    speed: 6.6,
    radius: 0.95,
    height: 0.85,
    flying: false,
    weakMult: 2.5,
    weakPenetration: 0.65,
    biteDamage: 12,
    biteInterval: 0.9,
    biteRange: 1.9,
    leapRange: 2.5,
    leapWindup: 0.35,
    engineDamage: 8,
    engineInterval: 1.1,
    score: 100,
    volumes: [{ x0: -0.94, y0: 0, z0: -0.95, x1: 0.94, y1: 0.81, z1: 0.95 }],
    weak: [
      { part: 'coolant', x: 0, y: 0.7, z: -0.5, r: 0.24, mult: 2.5 },
      { part: 'sensor', x: 0, y: 0.42, z: 0.86, r: 0.12, mult: 1.5 }
    ]
  },
  drone: {
    id: 'drone',
    asset: 'enemy_survey_drone',
    label: 'SURVEY DRONE',
    icon: 'drone',
    hp: 45,
    speed: 7.5,
    radius: 0.7,
    height: 0.45,
    flying: true,
    hoverMin: 2.6,
    hoverMax: 4.6,
    weakMult: 2.5,
    weakPenetration: 0.5,
    burst: 3,
    burstDamage: 8,
    burstGap: 0.16,
    interval: 2.4,
    range: 26,
    markBonus: 0.15,
    markTime: 4,
    projectileSpeed: 30,
    engineDamage: 0,
    score: 120,
    volumes: [{ x0: -0.63, y0: 0, z0: -0.7, x1: 0.63, y1: 0.43, z1: 0.7 }],
    weak: [
      { part: 'lens', x: 0, y: 0.03, z: 0.1, r: 0.24, mult: 2.5 },
      { part: 'tail', x: 0, y: 0.2, z: 0.66, r: 0.12, mult: 1.5 }
    ]
  },
  hauler: {
    id: 'hauler',
    asset: 'enemy_mining_hauler',
    label: 'MINING HAULER',
    icon: 'hostile',
    hp: 520,
    speed: 3.2,
    radius: 1.45,
    height: 2.9,
    flying: false,
    weakMult: 3,
    weakPenetration: 0.55,
    frontArmor: 0.6,
    lobDamage: 32,
    lobInterval: 3.2,
    lobRange: 30,
    lobSplash: 2.4,
    hammerDamage: 45,
    hammerRange: 3,
    hammerInterval: 1.6,
    engineDamage: 40,
    engineInterval: 2.2,
    overheatStun: 3,
    score: 400,
    volumes: [{ x0: -1.24, y0: 0, z0: -1.37, x1: 1.24, y1: 2.9, z1: 1.37 }],
    weak: [
      { part: 'canister_l', x: -0.55, y: 2.35, z: -1.25, r: 0.3, mult: 3 },
      { part: 'canister_r', x: 0.55, y: 2.35, z: -1.25, r: 0.3, mult: 3 },
      { part: 'sensor', x: 0, y: 2.1, z: 1.3, r: 0.2, mult: 2 }
    ]
  },
  boss: {
    id: 'boss',
    asset: 'enemy_boss_deepcore_rig',
    label: 'STARBREAKER // DEEPCORE MOTHER RIG',
    icon: 'hostile',
    hp: 5200,
    speed: 2.4,
    radius: 3.4,
    height: 5.08,
    flying: false,
    weakMult: 1.5,
    weakPenetration: 1.6,
    phases: [
      { id: 'P1', name: 'ARMORED', hp: 1800, hullMult: 0.15 },
      { id: 'P2', name: 'CORE EXPOSED', hp: 2200, hullMult: 0.4 },
      { id: 'P3', name: 'MELTDOWN', hp: 1200, hullMult: 0.6 }
    ],
    towerHp: 600,
    slamDamage: 38,
    slamRadius: 9,
    slamTelegraph: 1.1,
    slamInterval: 7.5,
    barrageDamage: 26,
    barrageCount: 8,
    barrageInterval: 6.5,
    beamDps: 22,
    beamSweep: 2.2,
    beamInterval: 9,
    summonInterval: 20,
    summonCrawlers: 4,
    summonDrones: 2,
    summonCap: 10,
    engineDamage: 90,
    score: 5000,
    /** 复合命中体：底盘 / 上层甲板 / 钻头 + 三座冷却塔（各自独立 HP） */
    volumes: [
      { id: 'hull', x0: -3.74, y0: 0, z0: -4.0, x1: 3.74, y1: 3.3, z1: 4.0 },
      { id: 'deck', x0: -2.8, y0: 3.3, z0: -3.4, x1: 2.8, y1: 3.9, z1: 1.2 },
      { id: 'drill', x0: -1.8, y0: 0.3, z0: 4.0, x1: 1.8, y1: 2.6, z1: 4.6 },
      { id: 'tower1', x0: -2.25, y0: 3.9, z0: -2.95, x1: -1.15, y1: 5.1, z1: -1.85, tower: 0 },
      { id: 'tower2', x0: 1.15, y0: 3.9, z0: -2.95, x1: 2.25, y1: 5.1, z1: -1.85, tower: 1 },
      { id: 'tower3', x0: -0.55, y0: 3.9, z0: -3.55, x1: 0.55, y1: 5.1, z1: -2.45, tower: 2 }
    ],
    weak: [{ part: 'core', x: 0, y: 2.9, z: 3.5, r: 0.62, mult: 1.5 }]
  }
}

/** 入口（E_south 为撕开的闸门，E_west / E_east 为侧门，E_air_* 为越墙空域） */
export const ENTRIES = {
  E_south: { pos: [0, 0, 19.2], dir: [0, 0, -1], air: false },
  E_west: { pos: [-23.2, 0, 16], dir: [1, 0, 0], air: false },
  E_east: { pos: [23.2, 0, 17], dir: [-1, 0, 0], air: false },
  E_air_s: { pos: [0, 7.6, 21.5], dir: [0, 0, -1], air: true },
  E_air_w: { pos: [-25.5, 7.6, 3], dir: [1, 0, 0], air: true },
  E_air_e: { pos: [25.5, 7.6, 2], dir: [-1, 0, 0], air: true }
}

export const WAVES = [
  {
    wave: 1,
    name: '侦察',
    objective: 'SCOUTING SWARM // DEFEND THE ENGINE',
    startDelay: 3,
    timeout: 0,
    composition: [
      { type: 'crawler', count: 6, entry: 'E_south' },
      { type: 'drone', count: 2, entry: 'E_air_s' }
    ]
  },
  {
    wave: 2,
    name: '集群',
    objective: 'SWARM SURGE // HOLD THE PAD',
    startDelay: 0,
    timeout: 70,
    composition: [
      { type: 'crawler', count: 6, entry: 'E_south' },
      { type: 'crawler', count: 4, entry: 'E_west' },
      { type: 'drone', count: 4, entry: 'E_air_w' }
    ]
  },
  {
    wave: 3,
    name: '重甲',
    objective: 'HEAVY ARMOR // FLANK THE HAULER',
    startDelay: 0,
    timeout: 80,
    composition: [
      { type: 'hauler', count: 1, entry: 'E_south' },
      { type: 'crawler', count: 8, entry: 'E_south' },
      { type: 'drone', count: 4, entry: 'E_air_e' }
    ]
  },
  {
    wave: 4,
    name: '合围',
    objective: 'ENCIRCLEMENT // ALL LANES HOT',
    startDelay: 0,
    timeout: 90,
    composition: [
      { type: 'hauler', count: 1, entry: 'E_west' },
      { type: 'hauler', count: 1, entry: 'E_east' },
      { type: 'crawler', count: 12, entry: 'E_south' },
      { type: 'drone', count: 6, entry: 'E_air_s' }
    ]
  },
  {
    wave: 5,
    name: '深岩母机',
    objective: 'STARBREAKER // BREAK THE CORE',
    startDelay: 0,
    timeout: 0,
    boss: true,
    composition: [{ type: 'boss', count: 1, entry: 'E_south' }]
  }
]

export const DIFFICULTY = {
  recruit: { id: 'recruit', label: 'RECRUIT', enemyDamage: 0.7, enemyCount: 0.8, engineDamage: 0.7 },
  veteran: { id: 'veteran', label: 'VETERAN', enemyDamage: 1, enemyCount: 1, engineDamage: 1 },
  last_stand: { id: 'last_stand', label: 'LAST STAND', enemyDamage: 1.4, enemyCount: 1.25, engineDamage: 1.3 }
}

/** 高差分区（0 地面 / 1 台基 1.2m / 2 码头 1.8m / 3 栈桥 3.6m） */
export const ZONE_GROUND = 0
export const ZONE_PLINTH = 1
export const ZONE_DOCK = 2
export const ZONE_GALLERY = 3

/** 坡道门户：a = 低区端点，b = 高区端点（敌人寻路用，与视觉坡道 1:1） */
export const PORTALS = [
  { id: 'RP1', low: ZONE_GROUND, high: ZONE_PLINTH, a: [0, 0, -4.0], b: [0, 1.2, -8.6] },
  { id: 'RP2', low: ZONE_GROUND, high: ZONE_DOCK, a: [-12.3, 0, 11.0], b: [-16.7, 1.8, 11.0] },
  { id: 'RP3', low: ZONE_GROUND, high: ZONE_DOCK, a: [-13.1, 0, 5.0], b: [-16.7, 1.8, 5.0] },
  { id: 'ST1', low: ZONE_GROUND, high: ZONE_GALLERY, a: [21.0, 0, 14.7], b: [21.0, 3.6, 7.3] },
  { id: 'RP4', low: ZONE_PLINTH, high: ZONE_GALLERY, a: [8.3, 1.2, -13.5], b: [18.7, 3.6, -13.5] },
  { id: 'RP5', low: ZONE_PLINTH, high: ZONE_DOCK, a: [-8.3, 1.2, -13.5], b: [-16.7, 1.8, -13.5] }
]

/** 波次间隙补给点（与场景弹药托盘同位） */
export const SUPPLY_POINTS = [
  [-3.4, 0, -5.2],
  [3.6, 0, -5.2],
  [-13.0, 0, 4.4],
  [12.4, 0, 3.2]
]

export const KILL_VERBS = ['ELIMINATED', 'SHREDDED', 'OVERLOADED', 'VENTED', 'SCRAPPED']

/** 清波后的整备时间（秒）：刷补给箱 → 下一波 */
export const WAVE_INTERMISSION = 4.5

/** 四波清空但引擎尚未充到 100% 时的牵制刷新（避免空场等待） */
export const HOLD_SKIRMISH = { interval: 18, crawlers: 3, drones: 1, cap: 6 }

/** 补给箱效果 */
export const SUPPLY = { heal: 25, armor: 30 }
