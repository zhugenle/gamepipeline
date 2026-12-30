/**
 * S05 独立 Mock 遥测驱动（仅用于 S05 预览与冻结截图；S08 接入真实局内数据后即可移除）
 *
 * 产出与 hud.updateHud(frame) 完全同构的帧对象，初始值对齐 concept/ui_gameplay_hud_concept.png：
 *   WAVE 03 / BOSS 62% / HP 100 / AMMO 28 / 120 / TARGET ELIMINATED · MECH UNIT 07
 * 全部动画为确定性时间函数（无随机数），保证每次冻结截图一致。
 */

export function createMockTelemetry() {
  const frame = {
    hp: 100,
    maxHp: 100,
    armor: 62,
    armorMax: 100,
    coolant: 0.64,
    temp: 0.42,
    ammo: 28,
    magSize: 30,
    reserve: 120,
    weaponId: 'weapon_primary',
    weaponName: 'MK-7 BALLAST',
    reloading: false,
    reloadProgress: 0,
    ads: false,
    spread: 0.35,
    hitConfirm: false,
    hitCrit: false,
    heading: 0,
    waveLabel: 'WAVE 03',
    objectiveLabel: 'TURBINE HALL',
    objectiveProgress: 0.62,
    boss: { visible: true, name: 'BOSS', hp: 620, maxHp: 1000, phase: 2, phaseMarks: [0.34, 0.67] },
    killfeed: { label: 'TARGET ELIMINATED', title: 'MECH UNIT 07' },
    skills: {
      skill_steam_pulse: { remaining: 0, total: 8 },
      skill_blast_guard: { remaining: 3.4, total: 10 },
      skill_coolant_flush: { remaining: 0, total: 12 }
    }
  }

  let t = 0
  let fireTimer = 0
  let reloadTimer = 0
  let hitTimer = 1.4
  let critTimer = 5.2
  let hitHold = 0
  let critHold = 0
  const listeners = []

  function reset() {
    t = 0
    fireTimer = 0
    reloadTimer = 0
    hitTimer = 1.4
    critTimer = 5.2
    hitHold = 0
    critHold = 0
    frame.hp = 100
    frame.ammo = 28
    frame.reserve = 120
    frame.reloading = false
    frame.reloadProgress = 0
    frame.boss.hp = 620
    frame.objectiveProgress = 0.62
  }

  function update(dt = 0, screenState = 'playing') {
    if (screenState !== 'playing') return
    t += dt

    // 开火节奏：每 1.6s 消耗 1 发；打空后进入 1.5s 换弹
    if (reloadTimer > 0) {
      reloadTimer = Math.max(0, reloadTimer - dt)
      frame.reloading = reloadTimer > 0
      frame.reloadProgress = 1 - reloadTimer / 1.5
      if (reloadTimer === 0) {
        frame.ammo = frame.magSize
        frame.reserve = Math.max(0, frame.reserve - frame.magSize)
      }
    } else {
      fireTimer += dt
      if (fireTimer >= 1.6) {
        fireTimer = 0
        if (frame.ammo > 0) {
          frame.ammo -= 1
          frame.spread = 0.35 + 0.25 * Math.abs(Math.sin(t * 3.1))
        }
        if (frame.ammo === 0) reloadTimer = 1.5
      }
      frame.reloading = false
      frame.reloadProgress = 0
    }

    // 命中 / 暴击反馈
    hitTimer -= dt
    critTimer -= dt
    hitHold = Math.max(0, hitHold - dt)
    critHold = Math.max(0, critHold - dt)
    if (hitTimer <= 0) {
      hitTimer = 2.4
      hitHold = 0.16
    }
    if (critTimer <= 0) {
      critTimer = 7.3
      critHold = 0.2
    }
    frame.hitConfirm = hitHold > 0
    frame.hitCrit = critHold > 0

    // Boss 血量缓慢下降（到底后回满，模拟阶段循环）
    frame.boss.hp = Math.max(120, frame.boss.hp - dt * 9)
    if (frame.boss.hp <= 120) frame.boss.hp = frame.boss.maxHp
    frame.boss.phase = frame.boss.hp / frame.boss.maxHp > 0.67 ? 1 : frame.boss.hp / frame.boss.maxHp > 0.34 ? 2 : 3

    frame.heading = Math.sin(t * 0.45) * 7
    frame.temp = 0.42 + 0.05 * Math.sin(t * 0.8)
    frame.coolant = 0.64 - 0.04 * Math.sin(t * 0.5)
    frame.armor = Math.max(0, 62 - 0.35 * t)
    frame.objectiveProgress = Math.min(1, 0.62 + 0.004 * t)
    frame.spread = 0.32 + 0.1 * Math.abs(Math.sin(t * 2.3))

    for (const id of Object.keys(frame.skills)) {
      const s = frame.skills[id]
      s.remaining = Math.max(0, s.remaining - dt)
      if (s.remaining === 0 && t % 12 < dt) s.remaining = s.total
    }
  }

  return {
    frame,
    update,
    reset,
    onToast(fn) {
      listeners.push(fn)
    },
    /** 进入局内时推送概念图同款 ALERT / DANGER 警报条 */
    emitInitialToasts(push) {
      push({ message: 'ALERT · DRONE SWARM', tone: 'warning', durationMs: 4200 })
      push({ message: 'DANGER · SENTINEL', tone: 'danger', durationMs: 4200 })
    }
  }
}
