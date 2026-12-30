/**
 * S05A · 概念图基准预览驱动（Preview Telemetry）
 * --------------------------------------------------------------------------
 * 作用：S05A 是「界面定稿 + 冻结」步骤，局内数据由 S06 合龙后按 S01 hud_data_contract 注入。
 * 在外部遥测尚未接入时，由本驱动提供与 concept/ui_gameplay_hud_concept.png 一致的基准状态
 * （73 ARMOR / 92% COOLANT / 28 / 120 / WAVE 03 / 98.7% / 78% / Boss 64%），保证三张 1080p
 * 定稿图与概念图 1:1 对齐。
 *
 * 切换规则：一旦 updateHud(frame) 收到携带 S01 hud_data_contract 字段名（snake_case）的帧，
 * 或外部显式调用 hud.setTelemetryMode('external')，本驱动立即停用，HUD 100% 只读消费真实遥测。
 */

const KILL_FEED = [
  { icon: 'crawler', target: 'CRAWLER-07', verb: 'ELIMINATED', weapon: 'RAIL RIFLE', tone: 'cyan' },
  { icon: 'drone', target: 'DRONE-12', verb: 'ELIMINATED', weapon: 'PLASMA SCATTER', tone: 'amber' },
  { icon: 'crawler', target: 'HAULER-03', verb: 'CRITICAL', weapon: 'RAIL RIFLE', tone: 'crimson' }
]

export function createPreviewDriver() {
  const state = {
    hp: 100,
    maxHp: 100,
    armor: 73,
    coolant: 92,
    weaponSlot: 0,
    ammo: 28,
    reserve: 120,
    pips: 5,
    engineCharge: 78,
    engineIntegrity: 98.7,
    waveIndex: 3,
    objective: 'DEFEND THE ENGINE',
    hostiles: 12,
    bossVisible: true,
    bossName: 'STARBREAKER // DEEPCORE MOTHER RIG',
    bossHpPct: 64,
    bossPhase: 2,
    skillCooldowns: { spore: 0, resonance: 0, cutter: 0 },
    heading: 0.4,
    killFeed: KILL_FEED.slice(0, 2),
    interactionPrompt: '',
    ads: false,
    spread: 0.18,
    reloading: false,
    reloadPct: 0,
    hit: false,
    crit: false,
    damageArc: null,
    damageNumber: null
  }

  let t = 0

  function reset() {
    t = 0
    state.hp = 100
    state.armor = 73
    state.coolant = 92
    state.ammo = 28
    state.reserve = 120
    state.pips = 5
    state.engineCharge = 78
    state.engineIntegrity = 98.7
    state.hostiles = 12
    state.bossHpPct = 64
    state.heading = 0.4
    state.spread = 0.18
    state.ads = false
    state.reloading = false
    state.reloadPct = 0
    state.hit = false
    state.crit = false
    state.damageArc = null
    state.damageNumber = null
    state.killFeed = KILL_FEED.slice(0, 2)
    state.skillCooldowns = { spore: 0, resonance: 0, cutter: 0 }
    state.interactionPrompt = ''
  }

  /**
   * 推进演示时钟并返回当前基准状态（对象复用，零分配）。
   * 动画刻意缓慢：进入 playing 后 0.5s 的定稿抓图时刻与概念图基准完全一致。
   */
  function sample(dt = 1 / 60) {
    t += dt
    state.heading = 0.4 + Math.sin(t * 0.35) * 5.5
    state.spread = 0.18 + Math.sin(t * 1.7) * 0.03
    state.engineCharge = 78 + Math.min(6, t * 0.4)
    state.engineIntegrity = 98.7 - Math.min(1.2, t * 0.05)
    state.hit = t > 1.6 && t < 1.72
    state.crit = t > 1.6 && t < 1.72
    state.damageNumber = t > 1.6 && t < 1.66 ? { value: 142, crit: true } : null
    state.damageArc = t > 2.1 && t < 2.16 ? { angle: -2.2, strength: 0.7 } : null
    state.killFeed = t > 2.2 ? KILL_FEED : KILL_FEED.slice(0, 2)
    state.skillCooldowns.resonance = t > 2.4 ? Math.min(1, (t - 2.4) / 8) : 0
    return state
  }

  return {
    state,
    sample,
    reset,
    get time() {
      return t
    }
  }
}

export default createPreviewDriver
