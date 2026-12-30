/**
 * S05A · 局内 HUD 部件库（Canvas 2D + 内联 SVG + 脏值门控，零本地 UI SDK）
 * --------------------------------------------------------------------------
 * 视觉圣经：concept/ui_gameplay_hud_concept.png + concept/ui_components_sheet.png
 * 四象限：top-left 任务 / top-center 罗盘 + 引擎充能 + Boss / top-right 武器名册 + 击杀流 /
 *         bottom-left 生命护甲 / bottom-center 技能槽 / bottom-right 弹药。
 * 中心 30% 瞄准区只允许「reticle / crosshair 标记 + pointer-events:none」的准星画布。
 */

import { createDirtyGate, createSvgIcon, createKeycap } from './bespoke_primitives.js'

const SVG_NS = 'http://www.w3.org/2000/svg'
const BLANK_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined && text !== null) node.textContent = String(text)
  return node
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  return node
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function readToken(node, name, fallback) {
  if (typeof getComputedStyle !== 'function' || !node) return fallback
  const v = getComputedStyle(node).getPropertyValue(name).trim()
  return v || fallback
}

// ================================================================ 光学准星
/**
 * 中心准星画布：动态十字 + 命中/暴击标记 + 受击方向弧 + 换弹环 + 伤害飘字池。
 * 唯一允许进入中心 30% 瞄准区的元素（class/data-ui-slot 含 reticle 且 pointer-events:none）。
 */
export function createOpticalReticle({ root }) {
  const wrap = el('div', 'fps-reticle-wrap')
  wrap.dataset.uiSlot = 'reticle'
  const canvas = el('canvas', 'fps-reticle-canvas')
  canvas.dataset.uiSlot = 'reticle'
  wrap.appendChild(canvas)
  root.appendChild(wrap)

  const W = 960
  const H = 720
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  const gate = createDirtyGate()
  const cx = W / 2
  const cy = H / 2

  const arcs = []
  const floats = []
  let hitAge = 9
  let hitCrit = false
  let reloadAge = 9
  let lastKey = ''

  function addDamageArc(angleRad, strength = 0.7) {
    arcs.push({ angle: angleRad, strength: clamp(strength, 0.2, 1), age: 0, life: 1.1 })
    if (arcs.length > 6) arcs.shift()
  }

  function addDamageNumber(value, crit = false) {
    floats.push({
      text: String(Math.max(1, Math.round(value))),
      crit,
      age: 0,
      life: 0.85,
      ox: (Math.random() - 0.5) * 120,
      oy: -40 - Math.random() * 40
    })
    if (floats.length > 10) floats.shift()
  }

  function draw(state) {
    if (!ctx) return
    const ink = readToken(wrap, '--ui-ink', '#EAF2F8')
    const cyan = readToken(wrap, '--ui-cyan', '#5CEEFF')
    const amber = readToken(wrap, '--ui-amber', '#FF9D2E')
    const crimson = readToken(wrap, '--ui-crimson', '#FF3B30')
    ctx.clearRect(0, 0, W, H)

    const ads = Boolean(state.ads)
    const spread = clamp(Number(state.spread) || 0, 0, 1)
    const gap = (ads ? 10 : 22) + spread * 46
    const len = ads ? 18 : 30
    ctx.lineWidth = 3
    ctx.strokeStyle = state.reloading ? amber : ink
    ctx.lineCap = 'butt'
    ctx.beginPath()
    ctx.moveTo(cx - gap - len, cy)
    ctx.lineTo(cx - gap, cy)
    ctx.moveTo(cx + gap, cy)
    ctx.lineTo(cx + gap + len, cy)
    ctx.moveTo(cx, cy - gap - len)
    ctx.lineTo(cx, cy - gap)
    ctx.moveTo(cx, cy + gap)
    ctx.lineTo(cx, cy + gap + len)
    ctx.stroke()

    ctx.fillStyle = state.reloading ? amber : cyan
    ctx.fillRect(cx - 2, cy - 2, 4, 4)

    if (state.reloading) {
      const pct = clamp(Number(state.reloadPct) || 0, 0, 1)
      ctx.strokeStyle = amber
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.arc(cx, cy, 56, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct)
      ctx.stroke()
    }

    if (hitAge < 0.24) {
      const t = 1 - hitAge / 0.24
      const d0 = 16 + t * 8
      const d1 = d0 + (hitCrit ? 26 : 18)
      ctx.strokeStyle = hitCrit ? crimson : amber
      ctx.lineWidth = hitCrit ? 5 : 4
      ctx.beginPath()
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        ctx.moveTo(cx + sx * d0, cy + sy * d0)
        ctx.lineTo(cx + sx * d1, cy + sy * d1)
      }
      ctx.stroke()
    }

    for (const arc of arcs) {
      const a = 1 - arc.age / arc.life
      if (a <= 0) continue
      ctx.strokeStyle = crimson
      ctx.globalAlpha = clamp(a * 1.2, 0, 1) * arc.strength
      ctx.lineWidth = 14
      ctx.beginPath()
      ctx.arc(cx, cy, 250, arc.angle - 0.32, arc.angle + 0.32)
      ctx.stroke()
      ctx.globalAlpha = 1
    }

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const f of floats) {
      const a = 1 - f.age / f.life
      if (a <= 0) continue
      ctx.globalAlpha = clamp(a * 1.4, 0, 1)
      ctx.font = (f.crit ? '800 40px ' : '700 30px ') + "'Bahnschrift', 'Arial Narrow', sans-serif"
      ctx.fillStyle = f.crit ? amber : ink
      ctx.fillText(f.text, cx + f.ox, cy + f.oy - f.age * 60)
      ctx.globalAlpha = 1
    }
  }

  function update(state = {}, dt = 1 / 60) {
    if (state.hit) {
      hitAge = 0
      hitCrit = Boolean(state.crit)
    }
    if (state.reloading) reloadAge = 0
    if (state.damageArc) addDamageArc(state.damageArc.angle, state.damageArc.strength)
    if (state.damageNumber) addDamageNumber(state.damageNumber.value, state.damageNumber.crit)

    let animating = hitAge < 0.3 || arcs.length > 0 || floats.length > 0 || Boolean(state.reloading)
    hitAge += dt
    reloadAge += dt
    for (const arc of arcs) arc.age += dt
    for (const f of floats) f.age += dt
    for (let i = arcs.length - 1; i >= 0; i--) if (arcs[i].age >= arcs[i].life) arcs.splice(i, 1)
    for (let i = floats.length - 1; i >= 0; i--) if (floats[i].age >= floats[i].life) floats.splice(i, 1)

    const key = [
      state.ads ? 1 : 0,
      Math.round(clamp(Number(state.spread) || 0, 0, 1) * 24),
      state.reloading ? Math.round((Number(state.reloadPct) || 0) * 40) : -1
    ].join('|')
    if (!animating && key === lastKey) return
    lastKey = key
    draw(state)
  }

  draw({})

  return {
    el: wrap,
    canvas,
    update,
    reset() {
      arcs.length = 0
      floats.length = 0
      hitAge = 9
      lastKey = ''
      draw({})
    },
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ 方位罗盘
/**
 * 顶部方位罗盘（Canvas 2D）：每 5 度刻度 + 15 度数字 + 四向字母 + 中心游标。
 */
export function createCompassStrip({ root }) {
  const wrap = el('div', 'fps-compass')
  const canvas = el('canvas', 'fps-compass__canvas')
  wrap.appendChild(canvas)
  root.appendChild(wrap)
  const W = 896
  const H = 56
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  const gate = createDirtyGate()
  const span = 32

  function draw(heading) {
    if (!ctx) return
    const ink = readToken(wrap, '--ui-ink', '#EAF2F8')
    const dim = readToken(wrap, '--ui-titanium', '#8E9EA8')
    const cyan = readToken(wrap, '--ui-cyan', '#5CEEFF')
    ctx.clearRect(0, 0, W, H)
    const pxPerDeg = W / span
    const base = Math.floor(heading - span / 2)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    for (let d = base; d <= base + span + 1; d++) {
      const x = (d - heading + span / 2) * pxPerDeg
      const major = d % 5 === 0
      ctx.fillStyle = major ? ink : dim
      ctx.globalAlpha = major ? 0.9 : 0.42
      ctx.fillRect(Math.round(x) - 1, 0, 2, major ? 14 : 7)
      if (major) {
        const norm = ((d % 360) + 360) % 360
        const cardinal = norm % 90 === 0
        const label = cardinal ? ['N', 'E', 'S', 'W'][norm / 90] : String(norm).padStart(3, '0')
        ctx.font = (cardinal ? '800 28px ' : '600 24px ') + "'Bahnschrift', 'Arial Narrow', sans-serif"
        ctx.fillStyle = cardinal ? cyan : ink
        ctx.globalAlpha = 0.94
        ctx.fillText(label, x, 19)
      }
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = cyan
    ctx.beginPath()
    ctx.moveTo(W / 2 - 9, 0)
    ctx.lineTo(W / 2 + 9, 0)
    ctx.lineTo(W / 2, 13)
    ctx.closePath()
    ctx.fill()
  }

  function update(headingDeg = 0) {
    const h = ((Number(headingDeg) || 0) % 360 + 360) % 360
    const bucket = Math.round(h * 4) / 4
    if (!gate.changed('heading', bucket)) return
    draw(bucket)
  }

  draw(0)

  return {
    el: wrap,
    update,
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ 任务牌
/**
 * 左上任务牌：琥珀竖条 + WAVE 03 // + DEFEND THE ENGINE + 引擎完整度斜板 + 敌数标签。
 */
export function createMissionBlock({ root }) {
  const wrap = el('div', 'fps-mission')
  const head = el('div', 'fps-mission__head')
  head.appendChild(el('span', 'fps-mission__bar'))
  const text = el('div', 'fps-mission__text')
  const waveEl = el('div', 'fps-mission__wave', 'WAVE 03 //')
  const objEl = el('div', 'fps-mission__objective', 'DEFEND THE ENGINE')
  text.append(waveEl, objEl)
  head.appendChild(text)

  const plate = el('div', 'fps-integrity')
  const line = el('div', 'fps-integrity__line')
  const row = el('div', 'fps-integrity__row')
  const label = el('span', 'fps-integrity__label', 'ENGINE INTEGRITY')
  const value = el('span', 'fps-integrity__value', '98.7%')
  row.append(label, value)
  plate.append(line, row)

  const hostiles = el('div', 'fps-mission__hostiles')
  hostiles.appendChild(createSvgIcon('hostile', 12))
  const hostilesText = el('span', 'fps-mission__hostilestext', '12 HOSTILE')
  hostiles.appendChild(hostilesText)

  wrap.append(head, plate, hostiles)
  root.appendChild(wrap)
  const gate = createDirtyGate()

  function update({ waveIndex = 3, objective = 'DEFEND THE ENGINE', integrityPct = 98.7, hostiles: n = 12 } = {}) {
    const wave = 'WAVE ' + String(waveIndex).padStart(2, '0') + ' //'
    if (gate.changed('wave', wave)) waveEl.textContent = wave
    if (gate.changed('obj', objective)) objEl.textContent = String(objective).toUpperCase()
    const pct = clamp(Number(integrityPct) || 0, 0, 100)
    const pctKey = pct.toFixed(1)
    if (gate.changed('integrity', pctKey)) {
      value.textContent = pctKey + '%'
      line.style.width = pctKey + '%'
      plate.classList.toggle('is-critical', pct < 40)
    }
    const hostKey = String(n)
    if (gate.changed('hostiles', hostKey)) hostilesText.textContent = hostKey + ' HOSTILE'
  }

  update({})

  return {
    el: wrap,
    update,
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ 引擎充能
/**
 * 顶部 4 段引擎充能条 + 居中百分比。
 */
export function createEngineCharge({ root }) {
  const wrap = el('div', 'fps-charge')
  const segs = el('div', 'fps-charge__segs')
  const fills = []
  for (let i = 0; i < 4; i++) {
    const seg = el('div', 'fps-charge__seg')
    const fill = el('div', 'fps-charge__segfill')
    seg.appendChild(fill)
    segs.appendChild(seg)
    fills.push(fill)
  }
  const pctEl = el('div', 'fps-charge__pct', '78%')
  wrap.append(segs, pctEl)
  root.appendChild(wrap)
  const gate = createDirtyGate()

  function update(pct = 78) {
    const v = clamp(Number(pct) || 0, 0, 100)
    const bucket = Math.round(v * 2) / 2
    if (!gate.changed('charge', bucket)) return
    for (let i = 0; i < 4; i++) {
      const segPct = clamp((bucket / 25) - i, 0, 1)
      fills[i].style.width = (segPct * 100).toFixed(1) + '%'
      fills[i].parentElement.classList.toggle('is-on', segPct > 0.02)
    }
    pctEl.textContent = Math.round(bucket) + '%'
  }

  update(78)

  return {
    el: wrap,
    update,
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ Boss 血条
/**
 * 顶部 Boss 分段血条：赤红→琥珀渐变 + 两端切角 + 4 处白色阶段刻度 + 图标标签行。
 */
export function createBossHealthBar({ root }) {
  const wrap = el('div', 'fps-boss')
  const track = el('div', 'fps-boss__track')
  const fill = el('div', 'fps-boss__fill')
  const ticks = el('div', 'fps-boss__ticks')
  for (const pct of [20, 40, 60, 80]) {
    const tick = el('span', 'fps-boss__tick')
    tick.style.left = pct + '%'
    ticks.appendChild(tick)
  }
  track.append(fill, ticks)
  const label = el('div', 'fps-boss__label')
  label.appendChild(createSvgIcon('hostile', 14))
  const nameEl = el('span', 'fps-boss__name', 'STARBREAKER // DEEPCORE MOTHER RIG')
  label.append(nameEl, createSvgIcon('hostile', 14))
  wrap.append(track, label)
  root.appendChild(wrap)
  const gate = createDirtyGate()

  function update({ visible = true, name = 'STARBREAKER // DEEPCORE MOTHER RIG', hpPct = 64, phase = 2 } = {}) {
    const show = Boolean(visible)
    if (gate.changed('vis', show)) wrap.style.display = show ? 'flex' : 'none'
    if (!show) return
    const v = clamp(Number(hpPct) || 0, 0, 100)
    if (gate.changed('name', name)) nameEl.textContent = String(name).toUpperCase()
    const bucket = Math.round(v * 4) / 4
    if (gate.changed('hp', bucket)) fill.style.width = bucket.toFixed(2) + '%'
    if (gate.changed('phase', phase)) wrap.dataset.phase = String(phase)
  }

  update({})

  return {
    el: wrap,
    update,
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ 武器名册
/**
 * 右上武器名册：3 行（首行琥珀顶线 + 白色剪影 + 名称）。
 */
export function createWeaponRoster({ root, weapons = [] }) {
  const wrap = el('div', 'fps-roster')
  const rows = []
  for (let i = 0; i < weapons.length; i++) {
    const row = el('div', 'fps-roster__row')
    row.dataset.slot = String(i)
    row.appendChild(el('span', 'fps-roster__idx', String(i + 1).padStart(2, '0')))
    const sil = el('img', 'fps-roster__sil')
    sil.alt = ''
    sil.src = BLANK_PIXEL
    sil.width = 120
    sil.height = 40
    row.appendChild(sil)
    row.appendChild(el('span', 'fps-roster__name', weapons[i].name))
    wrap.appendChild(row)
    rows.push({ row, sil })
  }
  root.appendChild(wrap)
  const gate = createDirtyGate()

  function update(slot = 0) {
    if (!gate.changed('slot', slot)) return
    for (let i = 0; i < rows.length; i++) rows[i].row.classList.toggle('is-active', i === slot)
  }

  function setSilhouette(slot, dataUrl) {
    const target = rows[slot]
    if (target && dataUrl) target.sil.src = dataUrl
  }

  update(0)

  return {
    el: wrap,
    update,
    setSilhouette,
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ 击杀流
/**
 * 右上击杀流：图标 + 目标 + 武器。
 */
export function createKillFeed({ root }) {
  const wrap = el('div', 'fps-killfeed')
  root.appendChild(wrap)
  const gate = createDirtyGate()

  function update(entries = []) {
    const list = Array.isArray(entries) ? entries.slice(0, 4) : []
    const key = list.map(e => (e.target || '') + '|' + (e.weapon || '') + '|' + (e.tone || '')).join(';')
    if (!gate.changed('feed', key)) return
    wrap.replaceChildren()
    for (const entry of list) {
      const row = el('div', 'fps-killfeed__row')
      if (entry.tone) row.dataset.tone = entry.tone
      row.appendChild(createSvgIcon(entry.icon || 'crawler', 12))
      row.appendChild(el('span', 'fps-killfeed__target', String(entry.target || '').toUpperCase()))
      row.appendChild(el('span', 'fps-killfeed__verb', String(entry.verb || 'ELIMINATED')))
      if (entry.weapon) row.appendChild(el('span', 'fps-killfeed__weapon', String(entry.weapon).toUpperCase()))
      wrap.appendChild(row)
    }
  }

  return {
    el: wrap,
    update,
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ 生命护甲
/**
 * 左下生命面板：超大等宽 ARMOR 读数 + 径向青色弧 + 中心菱形 + 3 条护甲插板 + COOLANT 条。
 */
export function createVitalsPanel({ root }) {
  const wrap = el('div', 'fps-vitals')
  const frame = el('div', 'fps-vitals__frame')
  for (const corner of ['tl', 'tr', 'bl']) {
    frame.appendChild(el('span', 'fps-vitals__corner fps-vitals__corner--' + corner))
  }

  const readout = el('div', 'fps-vitals__readout')
  readout.appendChild(el('span', 'fps-vitals__label', 'ARMOR'))
  const num = el('span', 'fps-vitals__num', '73')
  readout.appendChild(num)

  const arc = svgEl('svg', { class: 'fps-vitals__arc', viewBox: '0 0 100 100', width: 84, height: 84 })
  arc.appendChild(svgEl('circle', {
    cx: 50,
    cy: 50,
    r: 40,
    fill: 'none',
    stroke: 'rgba(234, 242, 248, 0.16)',
    'stroke-width': 6
  }))
  const arcProg = svgEl('circle', {
    cx: 50,
    cy: 50,
    r: 40,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 6,
    'stroke-dasharray': '0 999',
    transform: 'rotate(-90 50 50)'
  })
  arc.appendChild(arcProg)
  arc.appendChild(svgEl('path', {
    d: 'M50 37 L63 50 L50 63 L37 50 Z',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 3
  }))

  const bars = el('div', 'fps-vitals__bars')
  const plates = []
  for (let i = 0; i < 3; i++) {
    const plate = el('div', 'fps-vitals__plate')
    const fill = el('div', 'fps-vitals__platefill')
    plate.appendChild(fill)
    bars.appendChild(plate)
    plates.push(fill)
  }
  const coolant = el('div', 'fps-vitals__coolant')
  coolant.appendChild(el('span', 'fps-vitals__coolantlabel', 'COOLANT'))
  const coolantTrack = el('div', 'fps-vitals__coolanttrack')
  const coolantFill = el('div', 'fps-vitals__coolantfill')
  coolantTrack.appendChild(coolantFill)
  const coolantPctEl = el('span', 'fps-vitals__coolantpct', '92%')
  coolant.append(coolantTrack, coolantPctEl)
  bars.appendChild(coolant)

  frame.append(readout, arc, bars)
  wrap.appendChild(frame)
  root.appendChild(wrap)
  const gate = createDirtyGate()
  const CIRC = 2 * Math.PI * 40

  function update({ armor = 73, hp = 100, maxHp = 100, coolantPct = 92 } = {}) {
    const a = clamp(Math.round(Number(armor) || 0), 0, 999)
    if (gate.changed('armor', a)) {
      num.textContent = String(a)
      arcProg.setAttribute('stroke-dasharray', (clamp(a / 100, 0, 1) * CIRC).toFixed(2) + ' 999')
      wrap.classList.toggle('is-low', a < 35)
    }
    const ratio = clamp((Number(hp) || 0) / Math.max(1, Number(maxHp) || 100), 0, 1)
    const hpBucket = Math.round(ratio * 60) / 60
    if (gate.changed('hp', hpBucket)) {
      for (let i = 0; i < 3; i++) {
        const seg = clamp(hpBucket * 3 - i, 0, 1)
        plates[i].style.width = (seg * 100).toFixed(1) + '%'
      }
    }
    const c = clamp(Number(coolantPct) || 0, 0, 100)
    const cBucket = Math.round(c * 2) / 2
    if (gate.changed('coolant', cBucket)) {
      coolantFill.style.width = cBucket.toFixed(1) + '%'
      coolantPctEl.textContent = Math.round(cBucket) + '%'
    }
  }

  update({})

  return {
    el: wrap,
    update,
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ 技能槽
/**
 * 底中技能槽：顶部进度条（青 / 白 / 琥珀）+ 键帽 + 矢量图标 + 标签 + 冷却读数。
 */
export function createSkillTray({ root, skills = [] }) {
  const wrap = el('div', 'fps-skills')
  const slots = []
  for (const skill of skills) {
    const slot = el('div', 'fps-skill')
    slot.dataset.tone = skill.tone || 'cyan'
    const top = el('div', 'fps-skill__top')
    const topFill = el('div', 'fps-skill__topfill')
    top.appendChild(topFill)
    const key = createKeycap(skill.key, 'fps-skill__key')
    const icon = el('span', 'fps-skill__icon')
    icon.appendChild(createSvgIcon(skill.icon || 'diamond', 26))
    const label = el('span', 'fps-skill__label', skill.label)
    const cd = el('span', 'fps-skill__cd', '')
    slot.append(top, key, icon, label, cd)
    wrap.appendChild(slot)
    slots.push({ slot, topFill, cd, id: skill.id })
  }
  root.appendChild(wrap)
  const gate = createDirtyGate()

  function update(cooldowns = {}) {
    for (const item of slots) {
      const raw = Number(cooldowns[item.id] ?? 0)
      const frac = clamp(raw > 1 ? raw / 12 : raw, 0, 1)
      const bucket = Math.round(frac * 50) / 50
      if (!gate.changed('cd-' + item.id, bucket)) continue
      item.topFill.style.width = ((1 - bucket) * 100).toFixed(1) + '%'
      item.slot.classList.toggle('is-cooling', bucket > 0.01)
      item.cd.textContent = bucket > 0.01 ? (raw > 1 ? raw.toFixed(1) + 'S' : Math.round(bucket * 100) + '%') : ''
    }
  }

  update({})

  return {
    el: wrap,
    update,
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ 弹药面板
/**
 * 右下弹药面板：超大等宽弹匣读数 + 备弹 + 白色武器剪影 + 7 段琥珀电容条 + 武器代号。
 */
export function createAmmoPanel({ root }) {
  const wrap = el('div', 'fps-ammo')
  const frame = el('div', 'fps-ammo__frame')
  for (const corner of ['tl', 'tr', 'br']) {
    frame.appendChild(el('span', 'fps-ammo__corner fps-ammo__corner--' + corner))
  }

  const readout = el('div', 'fps-ammo__readout')
  const mag = el('span', 'fps-ammo__mag', '28')
  const reserve = el('span', 'fps-ammo__reserve', '/ 120')
  readout.append(mag, reserve)

  const right = el('div', 'fps-ammo__right')
  const sil = el('img', 'fps-ammo__sil')
  sil.alt = ''
  sil.src = BLANK_PIXEL
  sil.width = 220
  sil.height = 60
  const pips = el('div', 'fps-ammo__pips')
  const pipEls = []
  for (let i = 0; i < 7; i++) {
    const pip = el('span', 'fps-ammo__pip')
    pips.appendChild(pip)
    pipEls.push(pip)
  }
  const name = el('span', 'fps-ammo__name', 'RAIL RIFLE // RW-77')
  right.append(sil, pips, name)

  frame.append(readout, right)
  wrap.appendChild(frame)
  root.appendChild(wrap)
  const gate = createDirtyGate()

  function update({ ammo = 28, reserve: res = 120, name: label = 'RAIL RIFLE // RW-77', pips: pipCount = 5, low = false } = {}) {
    const a = Math.max(0, Math.round(Number(ammo) || 0))
    const r = Math.max(0, Math.round(Number(res) || 0))
    if (gate.changed('ammo', a)) {
      mag.textContent = String(a)
      wrap.classList.toggle('is-low', Boolean(low) || a <= 5)
    }
    if (gate.changed('reserve', r)) reserve.textContent = '/ ' + r
    if (gate.changed('name', label)) name.textContent = String(label).toUpperCase()
    const p = clamp(Math.round(Number(pipCount) || 0), 0, 7)
    if (gate.changed('pips', p)) {
      for (let i = 0; i < pipEls.length; i++) pipEls[i].classList.toggle('is-on', i < p)
    }
  }

  function setSilhouette(dataUrl) {
    if (dataUrl) sil.src = dataUrl
  }

  update({})

  return {
    el: wrap,
    update,
    setSilhouette,
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ 交互提示
/**
 * 准星下方交互提示（键帽 + 文案），空文案时整体隐藏。
 */
export function createInteractionPrompt({ root }) {
  const wrap = el('div', 'fps-prompt')
  const key = createKeycap('E', 'fps-prompt__key')
  const text = el('span', 'fps-prompt__text', '')
  wrap.append(key, text)
  wrap.style.display = 'none'
  root.appendChild(wrap)
  const gate = createDirtyGate()

  function update(prompt = '') {
    const value = String(prompt || '').trim()
    if (!gate.changed('prompt', value)) return
    wrap.style.display = value ? 'flex' : 'none'
    if (value) text.textContent = value.toUpperCase()
  }

  return {
    el: wrap,
    update,
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ 低血暗角
/**
 * 低血四边暗角（拆成四条边带，绝不覆盖中心 30% 瞄准区）。
 */
export function createLowHpVignette({ root }) {
  const wrap = el('div', 'fps-vignette')
  for (const side of ['top', 'bottom', 'left', 'right']) {
    wrap.appendChild(el('span', 'fps-vignette__bar fps-vignette__bar--' + side))
  }
  wrap.style.display = 'none'
  root.appendChild(wrap)
  const gate = createDirtyGate()

  function update(ratio = 1) {
    const r = clamp(Number(ratio) || 0, 0, 1)
    const show = r < 0.35
    if (!gate.changed('show', show)) return
    wrap.style.display = show ? 'block' : 'none'
    if (show) wrap.style.setProperty('--ui-vignette-alpha', (clamp((0.35 - r) / 0.35, 0.15, 1) * 0.85).toFixed(3))
  }

  return {
    el: wrap,
    update,
    dispose() {
      wrap.remove()
    }
  }
}

// ================================================================ 菜单标注
/**
 * 主菜单 3D 舞台标注：三条引线 + 三个标签（SVG 用户坐标 = CSS 像素，随视口高度等比缩放）。
 */
export function createMenuAnnotations({ root }) {
  const svg = svgEl('svg', { class: 'fps-annot', 'aria-hidden': 'true' })
  const groups = []
  const defs = [
    { id: 'rail', text: 'ACCEL. RAIL // 01', x: 1344, y: 541, from: [1310, 549], tone: 'ink' },
    { id: 'core', text: 'CAPACITOR CORE', x: 1549, y: 612, from: [1513, 622], tone: 'cyan' },
    { id: 'ammo', text: '28 / 120', x: 1703, y: 694, from: [1703, 703], tone: 'amber' }
  ]
  for (const def of defs) {
    const g = svgEl('g', { class: 'fps-annot__group', 'data-tone': def.tone })
    const line = svgEl('polyline', { class: 'fps-annot__line', points: '0,0 0,0' })
    const dot = svgEl('circle', { class: 'fps-annot__dot', r: 3.5, cx: 0, cy: 0 })
    const text = svgEl('text', { class: 'fps-annot__text', x: def.x, y: def.y })
    text.textContent = def.text
    // 概念图中「28 / 120」只有下划线 + 五边形图标，引线只给 RAIL / CORE 两处
    if (def.id !== 'ammo') g.append(line, dot)
    g.append(text)
    if (def.id === 'ammo') {
      g.appendChild(svgEl('line', { class: 'fps-annot__rule', x1: def.x, y1: def.y + 9, x2: def.x + 72, y2: def.y + 9 }))
      g.appendChild(svgEl('polygon', {
        class: 'fps-annot__pent',
        points: '0,-9 8.6,-2.8 5.3,7.3 -5.3,7.3 -8.6,-2.8',
        transform: 'translate(' + (def.x + 92) + ' ' + (def.y - 5) + ')'
      }))
    }
    svg.appendChild(g)
    groups.push({ def, line, dot, text })
  }
  root.appendChild(svg)
  const gate = createDirtyGate()
  let scale = 1

  function setViewportHeight(vh) {
    scale = clamp(vh / 1080, 0.4, 3)
    for (const item of groups) {
      const d = item.def
      item.text.setAttribute('x', (d.x * scale).toFixed(1))
      item.text.setAttribute('y', (d.y * scale).toFixed(1))
    }
    for (const node of svg.querySelectorAll('.fps-annot__rule')) {
      const d = defs[2]
      node.setAttribute('x1', (d.x * scale).toFixed(1))
      node.setAttribute('y1', ((d.y + 9) * scale).toFixed(1))
      node.setAttribute('x2', ((d.x + 72) * scale).toFixed(1))
      node.setAttribute('y2', ((d.y + 9) * scale).toFixed(1))
    }
    for (const node of svg.querySelectorAll('.fps-annot__pent')) {
      const d = defs[2]
      node.setAttribute('transform', 'translate(' + ((d.x + 92) * scale).toFixed(1) + ' ' + ((d.y - 5) * scale).toFixed(1) + ')')
    }
  }

  function update(anchors = null) {
    if (!anchors) return
    const keys = ['a', 'b1', 'b2']
    for (let i = 0; i < groups.length; i++) {
      const item = groups[i]
      if (item.def.id === 'ammo') continue
      const anchor = anchors[keys[i]]
      if (!anchor) continue
      const from = item.def.from
      const x0 = from[0] * scale
      const y0 = from[1] * scale
      const key = Math.round(x0) + ':' + Math.round(y0) + '>' + Math.round(anchor.x) + ':' + Math.round(anchor.y)
      if (!gate.changed('annot-' + i, key)) continue
      item.line.setAttribute('points', x0.toFixed(1) + ',' + y0.toFixed(1) + ' ' + anchor.x.toFixed(1) + ',' + anchor.y.toFixed(1))
      item.dot.setAttribute('cx', anchor.x.toFixed(1))
      item.dot.setAttribute('cy', anchor.y.toFixed(1))
    }
  }

  return {
    el: svg,
    update,
    setViewportHeight,
    dispose() {
      svg.remove()
    }
  }
}

// ================================================================ 武器卡
/**
 * 主菜单武器卡：标题带 + 右上琥珀斜纹 + 真实 GLB 肖像 + 3 行属性 + CAP 10 段条。
 */
export function createWeaponCard({ root, index, weapon, onSelect = () => {} }) {
  const card = el('button', 'fps-wcard fps-wslot')
  card.type = 'button'
  card.dataset.weaponIdx = String(index)
  card.setAttribute('aria-label', weapon.title)

  const strip = el('div', 'fps-wcard__strip')
  strip.appendChild(el('span', 'fps-wcard__title', weapon.title))
  strip.appendChild(el('span', 'fps-wcard__hazard'))

  const body = el('div', 'fps-wcard__body')
  const art = el('img', 'fps-wcard__art')
  art.alt = ''
  art.src = BLANK_PIXEL
  art.width = 300
  art.height = 120
  const stats = el('div', 'fps-wcard__stats')
  for (const [key, value] of weapon.stats || []) {
    const row = el('div', 'fps-wcard__stat')
    row.append(el('span', 'fps-wcard__statkey', key), el('span', 'fps-wcard__statval', value))
    stats.appendChild(row)
  }
  body.append(art, stats)

  const foot = el('div', 'fps-wcard__foot')
  foot.appendChild(el('span', 'fps-wcard__cap', 'CAP ' + String(index + 1).padStart(2, '0')))
  const pips = el('div', 'fps-wcard__pips')
  for (let i = 0; i < 10; i++) {
    const pip = el('span', 'fps-wcard__pip' + (i < (weapon.capPips || 6) ? ' is-on' : ''))
    pips.appendChild(pip)
  }
  foot.appendChild(pips)

  card.append(strip, body, foot)
  const onClick = () => onSelect(index)
  card.addEventListener('click', onClick)
  if (root) root.appendChild(card)

  return {
    el: card,
    setArt(dataUrl) {
      if (dataUrl) art.src = dataUrl
    },
    setActive(flag) {
      card.classList.toggle('is-active', Boolean(flag))
    },
    dispose() {
      card.removeEventListener('click', onClick)
      card.remove()
    }
  }
}

// ================================================================ 交接遮罩
/**
 * 加载幕 → 主菜单交接遮罩：main.js 在 boot 结束即隐藏 #fps-boot-splash，
 * 由本遮罩承接「菜单 UI 与 3D 舞台首帧尚未就绪」的空画布闪现，就绪后淡出。
 */
export function createHandoffMask({ root }) {
  const mask = el('div', 'fps-handoff')
  mask.appendChild(el('div', 'fps-handoff__glow'))
  mask.appendChild(el('div', 'fps-handoff__bar'))
  if (root) root.appendChild(mask)
  let released = false
  return {
    el: mask,
    release() {
      if (released) return
      released = true
      mask.classList.add('is-out')
      setTimeout(() => mask.remove(), 260)
    },
    dispose() {
      mask.remove()
    }
  }
}
