/**
 * Non-Blocking Onboarding · 键位唯一真源与上手引导 (S06 · 锈焰轰鸣)
 *
 * 单源：design/controls_onboarding.json（经 design_loader.js 归一化）。
 * - 4 步非阻塞序章（ob_01 移动 / ob_02 开火 / ob_03 切枪破盾 / ob_04 投罐），实时检测操作打勾淡出
 * - 40s 未完成任一步自动收起为右下角键位图例，战斗照常进行；支持一键跳过
 * - 情境提示（弹匣见底 / 首次遭遇重盾 / 改装台就绪 / 爆裂罐耗尽 / 护甲归零）与 Boss 交战提示
 * - 全部提示走动作提示坞（屏幕下缘，中心 30% 瞄准框之外），绝不阻断输入
 */

const STEP_KEYS = {
  ob_01_move: ['W', 'A', 'S', 'D', 'SHIFT'],
  ob_02_fire: ['LMB', 'RMB', 'R'],
  ob_03_swap: ['2', 'LMB'],
  ob_04_gadget: ['3', 'LMB', 'H']
}

const DEFAULT_STEPS = [
  { id: 'ob_01_move', title: '突入闸门', objective: '沿闸门通道进入钻塔底院', prompt: '按 WASD 移动，按住 Shift 冲刺', timeout_sec: 12 },
  { id: 'ob_02_fire', title: '压制焊枪狂徒', objective: '用铆钉连射击倒第一波掠夺狂徒', prompt: '鼠标左键开火，右键精确瞄准，R 换弹', timeout_sec: 20 },
  { id: 'ob_03_swap', title: '切枪破盾', objective: '切换到锯片霰弹炮切开钢门重盾', prompt: '按 2 切换武器，左键发射锯片弹', timeout_sec: 25, slow_motion: { enabled: true, scale: 0.35, duration_sec: 1.2 } },
  { id: 'ob_04_gadget', title: '投出爆裂罐', objective: '用燃油电弧爆裂罐炸开泵房守卫', prompt: '按 3 取出爆裂罐，左键投掷；按 H 查看全部键位', timeout_sec: 25 }
]

export function createOnboarding({
  hud = null,
  audio = null,
  design = null,
  onSlowMo = null,
  onStepComplete = null,
  onComplete = null,
  onCollapse = null
} = {}) {
  const steps = Array.isArray(design?.guidedBeats) && design.guidedBeats.length > 0
    ? design.guidedBeats.map(s => ({ ...s }))
    : DEFAULT_STEPS.map(s => ({ ...s }))
  const flow = design?.controlsOnboarding?.onboarding_flow || {}
  const skippable = flow.skippable !== false
  const fallbackSec = 40

  let index = 0
  let stepElapsed = 0
  let totalElapsed = 0
  let collapsed = false
  let completed = false
  let started = false
  const counters = { moved: 0, kills: 0, shields: 0, sawShots: 0, canisterThrows: 0 }
  let contextual = null
  let bossHint = null

  function step() {
    return steps[index] || null
  }

  function satisfied(s) {
    if (!s) return true
    if (s.id === 'ob_01_move') return counters.moved >= 12
    if (s.id === 'ob_02_fire') return counters.kills >= 1
    if (s.id === 'ob_03_swap') return counters.shields >= 1 || counters.sawShots >= 2
    if (s.id === 'ob_04_gadget') return counters.canisterThrows >= 1
    return true
  }

  function progressOf(s) {
    if (!s) return 0
    if (s.id === 'ob_01_move') return Math.min(1, counters.moved / 12)
    if (s.id === 'ob_02_fire') return Math.min(1, counters.kills / 1)
    if (s.id === 'ob_03_swap') return Math.min(1, Math.max(counters.shields, counters.sawShots / 2))
    if (s.id === 'ob_04_gadget') return Math.min(1, counters.canisterThrows / 1)
    return 0
  }

  function advance() {
    const s = step()
    if (!s) return
    audio?.playSpatialSfx?.('onboarding_step', null, 0.8)
    hud?.pushToast?.({ message: '上手引导完成：' + (s.title || s.id), tone: 'info', durationMs: 1800 })
    onStepComplete?.({ id: s.id, index })
    index += 1
    stepElapsed = 0
    totalElapsed = 0
    const next = step()
    if (!next) {
      completed = true
      audio?.playSpatialSfx?.('onboarding_complete', null, 0.9)
      onComplete?.({})
      return
    }
    if (next.slow_motion?.enabled) onSlowMo?.(next.slow_motion.scale || 0.35, next.slow_motion.duration_sec || 1.2)
  }

  function start() {
    started = true
    collapsed = false
    completed = false
    index = 0
    stepElapsed = 0
    totalElapsed = 0
    counters.moved = 0
    counters.kills = 0
    counters.shields = 0
    counters.sawShots = 0
    counters.canisterThrows = 0
    const s = step()
    if (s?.slow_motion?.enabled) onSlowMo?.(s.slow_motion.scale || 0.35, s.slow_motion.duration_sec || 1.2)
    audio?.playSpatialSfx?.('onboarding_step', null, 0.7)
  }

  function collapse(reason = 'timeout') {
    if (collapsed) return
    collapsed = true
    audio?.playGuidance?.('controls_lookup')
    onCollapse?.({ reason })
  }

  function skip() {
    if (!skippable || collapsed || completed) return false
    collapse('skipped')
    return true
  }

  function note(event, payload = {}) {
    if (event === 'move') counters.moved += Number(payload.distance) || 0
    else if (event === 'kill') counters.kills += 1
    else if (event === 'shield_broken') counters.shields += 1
    else if (event === 'saw_shot') counters.sawShots += 1
    else if (event === 'canister_throw') counters.canisterThrows += 1
    else if (event === 'low_ammo') setContextual('low_ammo', ['R'], '弹匣见底 · 按 R 换弹', 2.5)
    else if (event === 'shielded_enemy') setContextual('shielded_enemy', ['2'], '镀铬重盾 · 按 2 切到锯片霰弹炮破盾', 4)
    else if (event === 'upgrade_ready') setContextual('upgrade_pick', ['B'], '改装台就绪 · 按 B 打开，数字键 1–4 或点击选择', 8)
    else if (event === 'canister_empty') setContextual('canister_empty', ['E'], '爆裂罐耗尽 · 击杀精英或补给箱补充', 4)
    else if (event === 'armor_broken') setContextual('armor_broken', ['SHIFT'], '护甲归零 · 躲到掩体后 4 秒回复', 4)
    else if (event === 'boss_hint') setBossHint(payload.id, payload.text)
    const s = step()
    if (started && !collapsed && !completed && s && satisfied(s)) advance()
  }

  function setContextual(id, keyLabels, text, durationSec = 3) {
    contextual = { id, keyLabels, text, life: durationSec }
    audio?.playGuidance?.(id)
  }

  function setBossHint(id, text) {
    const map = {
      ram: '侧向滑铲离开橙红预警带',
      turret_sweep: '贴地掩体后或绕到车后',
      tank: '打爆镀铬油箱：殉爆并削弱转向',
      meltdown: '打爆车顶喷火炮塔可打断熔毁'
    }
    const label = map[id] || text
    if (!label) return
    bossHint = { id, text: label, life: 3.2 }
    audio?.playGuidance?.('boss_hint_' + id)
  }

  function update(dt) {
    if (contextual) {
      contextual.life -= dt
      if (contextual.life <= 0) contextual = null
    }
    if (bossHint) {
      bossHint.life -= dt
      if (bossHint.life <= 0) bossHint = null
    }
    if (!started || collapsed || completed) return
    stepElapsed += dt
    totalElapsed += dt
    const s = step()
    if (!s) return
    if (satisfied(s)) {
      advance()
      return
    }
    if (stepElapsed >= (s.timeout_sec || 20)) {
      index += 1
      stepElapsed = 0
      if (!step()) {
        completed = true
        onComplete?.({})
        return
      }
    }
    if (totalElapsed >= fallbackSec) collapse('timeout')
  }

  function getPrompt() {
    if (bossHint) return { keyLabels: ['!'], text: bossHint.text, progress: null, durationMs: 0 }
    const s = step()
    if (started && !collapsed && !completed && s) {
      const timeout = s.timeout_sec || 20
      return {
        keyLabels: STEP_KEYS[s.id] || ['H'],
        text: (s.title ? s.title + ' · ' : '') + (s.prompt || s.objective || ''),
        progress: Math.max(0, Math.min(1, progressOf(s))),
        durationMs: 0
      }
    }
    if (contextual) return { keyLabels: contextual.keyLabels, text: contextual.text, progress: null, durationMs: 0 }
    return null
  }

  function getBeacon() {
    const s = step()
    if (!started || collapsed || completed || !s || s.id !== 'ob_01_move') return null
    return { x: 0, y: 0, z: 18, radius: 2.2 }
  }

  return {
    start,
    skip,
    note,
    update,
    getPrompt,
    getBeacon,
    isActive: () => started && !collapsed && !completed,
    isCompleted: () => completed,
    isCollapsed: () => collapsed,
    getCurrentStepId: () => step()?.id || null,
    getKeybindings: () => design?.keybindings || [],
    getHudLegendItems: () => design?.hudLegendItems || [],
    reset() {
      started = false
      collapsed = false
      completed = false
      index = 0
      stepElapsed = 0
      totalElapsed = 0
      contextual = null
      bossHint = null
    }
  }
}
