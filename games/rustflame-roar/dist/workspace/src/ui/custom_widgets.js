/**
 * RUSTFLAME ROAR · S05A 原生 3A HUD 定制控件（Canvas 2D 仪表 + 内联 SVG + 脏检查）
 *
 * 全部控件对齐 concept/ui_gameplay_hud_concept.png 与 ui_components_sheet.png，
 * 并严格保证中心 30% 瞄准区零遮挡（仅光学准星一个豁免元素）。
 */

import { createDirtyGate, createKeycap, createPlate, createSvgIcon, el, readThemeToken } from './bespoke_primitives.js'

/** 1920x1080 设计空间下的中心 30% 瞄准框（准星以外禁止任何元素进入）。 */
export const CENTER_BOX = { x0: 672, y0: 378, x1: 1248, y1: 702 }

function clampToSafeArea(x, y, margin = 44) {
  let nx = Math.min(1860, Math.max(60, x))
  let ny = Math.min(1000, Math.max(84, y))
  const inside =
    nx > CENTER_BOX.x0 - margin && nx < CENTER_BOX.x1 + margin && ny > CENTER_BOX.y0 - margin && ny < CENTER_BOX.y1 + margin
  if (inside) {
    const dLeft = nx - (CENTER_BOX.x0 - margin)
    const dRight = CENTER_BOX.x1 + margin - nx
    const dTop = ny - (CENTER_BOX.y0 - margin)
    const dBottom = CENTER_BOX.y1 + margin - ny
    const nearest = Math.min(dLeft, dRight, dTop, dBottom)
    if (nearest === dTop) ny = CENTER_BOX.y0 - margin
    else if (nearest === dBottom) ny = CENTER_BOX.y1 + margin
    else if (nearest === dLeft) nx = CENTER_BOX.x0 - margin
    else nx = CENTER_BOX.x1 + margin
  }
  return { x: nx, y: ny }
}

/* ------------------------------------------------------------------ 光学准星 */

export function createOpticalReticle({ root = null, size = 200 } = {}) {
  const wrap = el('div', { class: 'fps-reticle', 'data-ui-slot': 'reticle' })
  const canvas = el('canvas', { class: 'fps-reticle-canvas', 'data-ui-slot': 'reticle', width: String(size), height: String(size) })
  wrap.appendChild(canvas)
  if (root) root.appendChild(wrap)

  const ctx = canvas.getContext('2d')
  const gate = createDirtyGate()
  const state = { hitAlpha: 0, hitCrit: false, dmgAngle: 0, dmgAlpha: 0, reload: 0 }

  function draw(ads, spread, reloading) {
    if (!ctx) return
    const ink = readThemeToken(wrap, ['--ui-text-main'], '#ede3d2')
    const accent = readThemeToken(wrap, ['--ui-accent-primary'], '#f5c518')
    const danger = readThemeToken(wrap, ['--ui-danger'], '#ff3b2f')
    const c = size / 2
    ctx.clearRect(0, 0, size, size)
    ctx.lineCap = 'round'

    const gap = ads ? 7 : 13 + Math.min(26, spread * 24)
    const len = ads ? 9 : 13
    const stroke = (color, width) => {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.beginPath()
      ctx.moveTo(c - gap - len, c)
      ctx.lineTo(c - gap, c)
      ctx.moveTo(c + gap, c)
      ctx.lineTo(c + gap + len, c)
      ctx.moveTo(c, c - gap - len)
      ctx.lineTo(c, c - gap)
      ctx.moveTo(c, c + gap)
      ctx.lineTo(c, c + gap + len)
      ctx.stroke()
    }
    stroke('rgba(5,6,8,0.85)', 5)
    stroke(reloading ? accent : ink, 2)

    // 中心点
    ctx.fillStyle = 'rgba(5,6,8,0.85)'
    ctx.beginPath()
    ctx.arc(c, c, 3.2, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = ink
    ctx.beginPath()
    ctx.arc(c, c, 1.7, 0, Math.PI * 2)
    ctx.fill()

    // 换弹进度环
    if (reloading) {
      ctx.strokeStyle = 'rgba(5,6,8,0.8)'
      ctx.lineWidth = 6
      ctx.beginPath()
      ctx.arc(c, c, 30, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.05, state.reload))
      ctx.stroke()
      ctx.strokeStyle = accent
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.arc(c, c, 30, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.05, state.reload))
      ctx.stroke()
    }

    // 命中确认（斜向 X 标记）
    if (state.hitAlpha > 0.02) {
      const a = state.hitAlpha
      const r0 = 20
      const r1 = state.hitCrit ? 34 : 28
      ctx.strokeStyle = state.hitCrit ? 'rgba(255,59,47,' + a.toFixed(2) + ')' : 'rgba(255,255,255,' + a.toFixed(2) + ')'
      ctx.lineWidth = state.hitCrit ? 4 : 3
      ctx.beginPath()
      for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        ctx.moveTo(c + dx * r0, c + dy * r0)
        ctx.lineTo(c + dx * r1, c + dy * r1)
      }
      ctx.stroke()
    }

    // 受击方向弧（绘制在准星画布内，天然豁免中心净空）
    if (state.dmgAlpha > 0.02) {
      const a = state.dmgAlpha
      ctx.strokeStyle = 'rgba(255,59,47,' + a.toFixed(2) + ')'
      ctx.lineWidth = 7
      ctx.beginPath()
      ctx.arc(c, c, size * 0.42, state.dmgAngle - 0.42, state.dmgAngle + 0.42)
      ctx.stroke()
      ctx.strokeStyle = 'rgba(255,220,210,' + (a * 0.7).toFixed(2) + ')'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(c, c, size * 0.42, state.dmgAngle - 0.3, state.dmgAngle + 0.3)
      ctx.stroke()
    }
    void danger
  }

  function update({ ads = false, spread = 0, hitConfirm = false, hitCrit = false, reloading = false, reloadProgress = 0 } = {}) {
    if (hitConfirm) {
      state.hitAlpha = 1
      state.hitCrit = Boolean(hitCrit)
    } else {
      state.hitAlpha = Math.max(0, state.hitAlpha - 0.14)
    }
    state.reload = reloading ? Math.min(1, Math.max(0, reloadProgress)) : 0
    const key =
      (ads ? 1 : 0) + '|' + Math.round(spread * 40) + '|' + Math.round(state.hitAlpha * 12) + '|' +
      (state.hitCrit ? 1 : 0) + '|' + (reloading ? Math.round(state.reload * 40) : -1) + '|' +
      Math.round(state.dmgAlpha * 12) + '|' + Math.round(state.dmgAngle * 20)
    if (gate.changed('reticle', key)) draw(ads, spread, reloading)
  }

  function setDamage(angleRad = 0, alpha = 1) {
    state.dmgAngle = angleRad
    state.dmgAlpha = Math.max(0, Math.min(1, alpha))
  }

  draw(false, 0, false)
  return { el: wrap, update, setDamage, dispose() { wrap.remove() } }
}

/* ------------------------------------------------------------------ Canvas 仪表（转速表 / 压力表） */

export function createGaugeCanvas({ width = 168, height = 112, label = '', unit = '', value = 0.8 } = {}) {
  const canvas = el('canvas', { width: String(width), height: String(height), class: 'fps-gauge-canvas' })
  const ctx = canvas.getContext('2d')
  const gate = createDirtyGate()

  function draw(ratio, critical) {
    if (!ctx) return
    const ink = readThemeToken(canvas, ['--ui-text-main'], '#ede3d2')
    const accent = readThemeToken(canvas, ['--ui-accent-primary'], '#f5c518')
    const danger = readThemeToken(canvas, ['--ui-danger'], '#ff3b2f')
    const muted = readThemeToken(canvas, ['--ui-text-muted'], '#9aa6b4')
    const clamped = Math.max(0, Math.min(1, ratio))
    const cx = width / 2
    const cy = height * 0.86
    const radius = Math.min(width * 0.44, height * 0.74)
    const start = Math.PI * 0.86
    const end = Math.PI * 2.14
    ctx.clearRect(0, 0, width, height)

    // 轨道
    ctx.lineCap = 'butt'
    ctx.strokeStyle = 'rgba(11,14,18,0.85)'
    ctx.lineWidth = radius * 0.2
    ctx.beginPath()
    ctx.arc(cx, cy, radius, start, end)
    ctx.stroke()

    // 危险区（末端 18%）
    ctx.strokeStyle = 'rgba(255,59,47,0.42)'
    ctx.lineWidth = radius * 0.2
    ctx.beginPath()
    ctx.arc(cx, cy, radius, end - (end - start) * 0.18, end)
    ctx.stroke()

    // 数值弧
    const color = critical ? danger : accent
    ctx.strokeStyle = color
    ctx.lineWidth = radius * 0.13
    ctx.beginPath()
    ctx.arc(cx, cy, radius, start, start + (end - start) * clamped)
    ctx.stroke()

    // 刻度
    ctx.strokeStyle = muted
    ctx.lineWidth = 1.5
    for (let i = 0; i <= 8; i++) {
      const t = i / 8
      const angle = start + (end - start) * t
      const r0 = radius * 1.02
      const r1 = radius * (i % 4 === 0 ? 1.2 : 1.12)
      ctx.beginPath()
      ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0)
      ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1)
      ctx.stroke()
    }

    // 指针
    const needleAngle = start + (end - start) * clamped
    ctx.strokeStyle = ink
    ctx.lineWidth = 3
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(cx - Math.cos(needleAngle) * radius * 0.12, cy - Math.sin(needleAngle) * radius * 0.12)
    ctx.lineTo(cx + Math.cos(needleAngle) * radius * 0.84, cy + Math.sin(needleAngle) * radius * 0.84)
    ctx.stroke()
    ctx.fillStyle = ink
    ctx.beginPath()
    ctx.arc(cx, cy, radius * 0.11, 0, Math.PI * 2)
    ctx.fill()

    if (label) {
      ctx.fillStyle = muted
      ctx.font = '700 ' + Math.round(height * 0.14) + 'px "Barlow Condensed", "Arial Narrow", sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(label, cx, cy - radius * 0.36)
    }
    if (unit) {
      ctx.fillStyle = ink
      ctx.font = '700 ' + Math.round(height * 0.17) + 'px "Barlow Condensed", "Arial Narrow", sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(unit, cx, cy + radius * 0.02)
    }
  }

  function update(ratio, critical = false) {
    const key = Math.round(Math.max(0, Math.min(1, ratio)) * 200) + '|' + (critical ? 1 : 0)
    if (gate.changed('gauge', key)) draw(ratio, critical)
  }

  draw(value, false)
  return { el: canvas, update, dispose() { canvas.remove() } }
}

/* ------------------------------------------------------------------ Boss 血条与弱点 */

export function createBossHealthBar({ root = null, weakpoints = [] } = {}) {
  const host = el('div', { class: 'fps-hud-boss fps-plate is-danger', hidden: true })
  const head = el('div', { class: 'fps-boss-head' })
  const tag = el('span', { class: 'fps-boss-tag', text: 'BOSS' })
  const name = el('span', { class: 'fps-boss-name', text: '' })
  const phase = el('span', { class: 'fps-boss-phase', text: '' })
  const icon = createSvgIcon('derrick', { className: 'fps-boss-icon' })
  head.append(tag, name, icon, phase)

  const track = el('div', { class: 'fps-boss-track' })
  const ghost = el('div', { class: 'fps-boss-ghost' })
  const fill = el('div', { class: 'fps-boss-fill' })
  track.append(ghost, fill)

  const weakRow = el('div', { class: 'fps-boss-weak' })
  const weakItems = weakpoints.map(point => {
    const item = el('div', { class: 'fps-boss-weak-item' })
    const label = el('span', { class: 'fps-boss-weak-name', text: point.label })
    const bar = el('div', { class: 'fps-boss-weak-track' })
    const barFill = el('div', { class: 'fps-boss-weak-fill' })
    bar.appendChild(barFill)
    item.append(label, bar)
    weakRow.appendChild(item)
    return { item, barFill, label, id: point.id }
  })

  host.append(head, track, weakRow)
  if (root) root.appendChild(host)
  const gate = createDirtyGate()

  function update(boss) {
    const visible = Boolean(boss && boss.visible)
    if (gate.changed('visible', visible)) host.hidden = !visible
    if (!visible) return
    const ratio = boss.maxHp > 0 ? Math.max(0, Math.min(1, boss.hp / boss.maxHp)) : 0
    if (gate.changed('name', boss.name || '')) name.textContent = boss.name || ''
    if (gate.changed('phase', boss.phase || '')) phase.textContent = boss.phase ? 'PHASE ' + boss.phase : ''
    if (gate.changed('ratio', Math.round(ratio * 400))) {
      fill.style.width = (ratio * 100).toFixed(1) + '%'
      ghost.style.width = (ratio * 100).toFixed(1) + '%'
      host.classList.toggle('is-critical', ratio <= 0.3)
    }
    const points = Array.isArray(boss.weakpoints) ? boss.weakpoints : null
    if (points) {
      for (let i = 0; i < weakItems.length; i++) {
        const point = points[i]
        if (!point) continue
        const item = weakItems[i]
        const pointRatio = point.max > 0 ? Math.max(0, Math.min(1, point.hp / point.max)) : point.down ? 0 : 1
        if (gate.changed('weak' + i, Math.round(pointRatio * 100) + '|' + (point.label || ''))) {
          item.label.textContent = point.label || item.id
          item.barFill.style.width = (pointRatio * 100).toFixed(1) + '%'
          item.item.classList.toggle('is-down', pointRatio <= 0)
        }
      }
    }
  }

  return { el: host, update, dispose() { host.remove() } }
}

/* ------------------------------------------------------------------ 常驻任务目标追踪器 */

export function createObjectiveTracker({ root = null } = {}) {
  const host = el('div', { class: 'fps-hud-obj fps-plate' })
  const row = el('div', { class: 'fps-obj-row' })
  const icon = createSvgIcon('derrick', { className: 'fps-obj-icon' })
  const main = el('div', { class: 'fps-obj-main' })
  const stage = el('div', { class: 'fps-obj-stage', text: '' })
  const title = el('div', { class: 'fps-obj-title', text: '' })
  const hint = el('div', { class: 'fps-obj-hint', text: '' })
  main.append(stage, title, hint)
  const arrow = createSvgIcon('arrow', { className: 'fps-obj-arrow' })
  row.append(icon, main, arrow)
  const chips = el('div', { class: 'fps-obj-chips' })
  host.append(row, chips)
  if (root) root.appendChild(host)
  const gate = createDirtyGate()

  function update({ stageText = '', titleText = '', hintText = '', chips: chipList = [] } = {}) {
    if (gate.changed('stage', stageText)) stage.textContent = stageText
    if (gate.changed('title', titleText)) {
      title.textContent = titleText
      host.classList.remove('is-pulse')
      void host.offsetWidth
      host.classList.add('is-pulse')
    }
    if (gate.changed('hint', hintText)) hint.textContent = hintText
    const key = chipList.map(chip => chip.label + (chip.done ? '#1' : '#0')).join('|')
    if (gate.changed('chips', key)) {
      chips.textContent = ''
      for (const chip of chipList) {
        const node = el('span', { class: 'fps-obj-chip' + (chip.done ? ' is-done' : '') })
        node.append(el('i'), el('span', { text: chip.label }))
        chips.appendChild(node)
      }
    }
  }

  return { el: host, update, dispose() { host.remove() } }
}

/* ------------------------------------------------------------------ 通讯卡 + 无线电播报 */

export function createCommsCard({ root = null } = {}) {
  const host = el('div', { class: 'fps-hud-comms fps-plate' })
  const icon = createSvgIcon('drop', { className: 'fps-comms-icon' })
  const main = el('div', { class: 'fps-comms-main' })
  const title = el('div', { class: 'fps-comms-title', text: '水窖守望者频段' })
  const sub = el('div', { class: 'fps-comms-sub', text: '水窖守望者频段 92.7' })
  main.append(title, sub)
  const signal = el('span', { class: 'fps-signal' })
  const bars = [8, 13, 19, 26].map(height => {
    const bar = el('i', { class: 'is-on' })
    bar.style.height = height + 'px'
    signal.appendChild(bar)
    return bar
  })
  const hijack = el('span', { class: 'fps-comms-hijack' })
  hijack.append(createSvgIcon('wave'), el('span', { text: '频段劫持' }))
  host.append(icon, main, signal, hijack)

  const radio = el('div', { class: 'fps-hud-radio fps-plate', hidden: true })
  const radioIcon = createSvgIcon('speaker', { className: 'fps-radio-icon' })
  const radioBody = el('div', { class: 'fps-radio-body' })
  const speaker = el('div', { class: 'fps-radio-speaker', text: '' })
  const line = el('div', { class: 'fps-radio-line', text: '' })
  radioBody.append(speaker, line)
  const keys = el('div', { class: 'fps-radio-keys' })
  keys.append(createKeycap('H'), el('span', { text: '键位速查' }))
  radio.append(radioIcon, radioBody, keys)

  if (root) root.append(host, radio)
  const gate = createDirtyGate()
  let hideTimer = 0

  function update({ titleText = '水窖守望者频段', subText = '', signalLevel = 4, hijacked = false } = {}) {
    if (gate.changed('title', titleText)) title.textContent = titleText
    if (gate.changed('sub', subText)) sub.textContent = subText
    if (gate.changed('signal', signalLevel)) {
      bars.forEach((bar, index) => bar.classList.toggle('is-on', index < signalLevel))
    }
    if (gate.changed('hijack', hijacked)) host.classList.toggle('is-hijack', Boolean(hijacked))
  }

  function pushBeat({ speakerName = '', channel = '', text = '', tone = 'ally', durationMs = 5000 } = {}) {
    if (!text) return
    speaker.textContent = (speakerName || '老驼') + (channel ? ' · ' + channel : '')
    speaker.style.color = tone === 'danger' ? 'var(--ui-danger)' : 'var(--ui-arc)'
    line.textContent = text
    radio.hidden = false
    host.classList.toggle('is-hijack', tone === 'danger')
    if (hideTimer) clearTimeout(hideTimer)
    hideTimer = setTimeout(() => {
      radio.hidden = true
    }, Math.max(1200, Number(durationMs) || 5000))
  }

  function clearBeat() {
    if (hideTimer) clearTimeout(hideTimer)
    radio.hidden = true
  }

  return { el: host, radio, update, pushBeat, clearBeat, dispose() { if (hideTimer) clearTimeout(hideTimer); host.remove(); radio.remove() } }
}

/* ------------------------------------------------------------------ 世界空间指引标（3D 投影 + 屏外箭头） */

export function createWorldMarkers({ root = null, project = null, max = 8 } = {}) {
  const host = el('div', { class: 'fps-markers' })
  if (root) root.appendChild(host)
  const pool = []
  const gate = createDirtyGate()

  function ensure(count) {
    while (pool.length < Math.min(count, max)) {
      const node = el('div', { class: 'fps-marker is-hidden' })
      const icon = createSvgIcon('target')
      const label = el('span', { class: 'fps-marker-label' })
      const dist = el('span', { class: 'fps-marker-dist' })
      node.append(icon, label, dist)
      host.appendChild(node)
      pool.push({ node, icon, label, dist, tone: 'objective', kind: 'target' })
    }
  }

  function update(markers = []) {
    const list = Array.isArray(markers) ? markers.slice(0, max) : []
    ensure(list.length)
    for (let i = 0; i < pool.length; i++) {
      const slot = pool[i]
      const marker = list[i]
      if (!marker) {
        if (gate.changed('hidden' + i, true)) slot.node.classList.add('is-hidden')
        continue
      }
      let x = Number(marker.screenX)
      let y = Number(marker.screenY)
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        if (typeof project === 'function' && Array.isArray(marker.world)) {
          const projected = project(marker.world)
          if (!projected || !projected.visible) {
            slot.node.classList.add('is-hidden')
            continue
          }
          x = projected.x
          y = projected.y
          if (Number.isFinite(projected.distance) && !Number.isFinite(Number(marker.distance))) {
            marker.distance = projected.distance
          }
        } else {
          slot.node.classList.add('is-hidden')
          continue
        }
      }
      const safe = clampToSafeArea(x, y)
      const tone = marker.tone || 'objective'
      const kind = marker.offscreen ? 'arrow' : marker.kind || 'target'
      const key = Math.round(safe.x) + ',' + Math.round(safe.y) + '|' + tone + '|' + kind + '|' + (marker.label || '') + '|' + Math.round(Number(marker.distance) || 0)
      if (!gate.changed('marker' + i, key)) continue
      slot.node.classList.remove('is-hidden')
      slot.node.style.left = safe.x.toFixed(1) + 'px'
      slot.node.style.top = safe.y.toFixed(1) + 'px'
      slot.node.dataset.tone = tone
      if (slot.tone !== tone || slot.kind !== kind) {
        slot.tone = tone
        slot.kind = kind
        const replacement = createSvgIcon(kind === 'arrow' ? 'arrow' : kind === 'danger' ? 'danger' : kind === 'hint' ? 'hint' : 'target')
        slot.node.replaceChild(replacement, slot.icon)
        slot.icon = replacement
      }
      slot.icon.style.transform = marker.offscreen && Number.isFinite(marker.angle) ? 'rotate(' + marker.angle.toFixed(1) + 'deg)' : ''
      slot.label.textContent = marker.label || ''
      slot.dist.textContent = Number.isFinite(Number(marker.distance)) ? Math.round(Number(marker.distance)) + ' m' : ''
    }
  }

  return { el: host, update, dispose() { host.remove() } }
}

/* ------------------------------------------------------------------ 动作提示舱（铆钉钢键帽） */

export function createActionPromptDock({ root = null } = {}) {
  const host = el('div', { class: 'fps-hud-dock fps-plate is-hidden' })
  const keys = el('span', { class: 'fps-dock-keys' })
  const text = el('span', { class: 'fps-dock-text' })
  const bar = el('span', { class: 'fps-dock-bar' })
  const barFill = el('i')
  bar.appendChild(barFill)
  host.append(keys, text, bar)
  if (root) root.appendChild(host)
  const gate = createDirtyGate()
  let hideTimer = 0

  function setPrompt({ keyLabels = [], text: promptText = '', progress = null, durationMs = 0 } = {}) {
    const key = keyLabels.join('+') + '|' + promptText + '|' + (progress === null ? 'n' : Math.round(progress * 100))
    if (gate.changed('prompt', key)) {
      keys.textContent = ''
      for (const label of keyLabels) keys.appendChild(createKeycap(label))
      text.textContent = promptText
      bar.style.display = progress === null ? 'none' : ''
      if (progress !== null) barFill.style.width = Math.round(Math.max(0, Math.min(1, progress)) * 100) + '%'
      host.classList.remove('is-hidden')
    }
    if (hideTimer) clearTimeout(hideTimer)
    if (durationMs > 0) {
      hideTimer = setTimeout(() => host.classList.add('is-hidden'), durationMs)
    }
  }

  function hide() {
    if (hideTimer) clearTimeout(hideTimer)
    host.classList.add('is-hidden')
  }

  return { el: host, setPrompt, hide, dispose() { if (hideTimer) clearTimeout(hideTimer); host.remove() } }
}

/* ------------------------------------------------------------------ 常驻键位图例（右下两行紧凑） */

export function createKeybindLegend({ root = null, items = [] } = {}) {
  const host = el('div', { class: 'fps-hud-legend' })
  const nodes = []
  for (const item of items) {
    const node = el('span', { class: 'fps-legend-item' })
    node.append(createKeycap(item.key), el('span', { text: item.label }))
    host.appendChild(node)
    nodes.push({ node, key: item.key })
  }
  if (root) root.appendChild(host)

  function setCollapsed(flag) {
    host.classList.toggle('is-collapsed', Boolean(flag))
  }

  function pulse(key) {
    const found = nodes.find(entry => entry.key === key)
    if (!found) return
    found.node.classList.remove('is-pulse')
    void found.node.offsetWidth
    found.node.classList.add('is-pulse')
  }

  return { el: host, setCollapsed, pulse, dispose() { host.remove() } }
}

/* ------------------------------------------------------------------ 燃料 / 热量液位管 */

export function createFuelTube({ root = null, label = '热量' } = {}) {
  const host = el('div', { class: 'fps-hud-fuel fps-plate' })
  const labelEl = el('span', { class: 'fps-fuel-label', text: label })
  const tube = el('div', { class: 'fps-fuel-tube' })
  const fill = el('div', { class: 'fps-fuel-fill' })
  tube.appendChild(fill)
  const num = el('span', { class: 'fps-fuel-num', text: '0' })
  host.append(labelEl, tube, num)
  if (root) root.appendChild(host)
  const gate = createDirtyGate()

  function update(ratio) {
    const clamped = Math.max(0, Math.min(1, Number(ratio) || 0))
    if (!gate.changed('fuel', Math.round(clamped * 100))) return
    fill.style.height = (clamped * 100).toFixed(1) + '%'
    num.textContent = String(Math.round(clamped * 100))
  }

  return { el: host, update, setLabel(text) { labelEl.textContent = text }, dispose() { host.remove() } }
}

/* ------------------------------------------------------------------ 弹药与武器槽模块 */

export function createAmmoModule({ root = null, weapons = [], onSelect = () => {} } = {}) {
  const host = el('div', { class: 'fps-hud-ammo fps-plate' })
  const top = el('div', { class: 'fps-ammo-top' })
  const mag = el('span', { class: 'fps-ammo-mag', text: '00' })
  const pips = el('span', { class: 'fps-ammo-pips' })
  const pipNodes = []
  for (let i = 0; i < 8; i++) {
    const pip = el('i')
    pips.appendChild(pip)
    pipNodes.push(pip)
  }
  const reserve = el('div', { class: 'fps-ammo-res' })
  const reserveLabel = el('div', { class: 'fps-ammo-res-label', text: '备弹' })
  const reserveNum = el('div', { class: 'fps-ammo-res-num', text: '0' })
  reserve.append(reserveLabel, reserveNum)
  const cans = el('div', { class: 'fps-ammo-cans' })
  const canNodes = []
  for (let i = 0; i < 2; i++) {
    const can = el('span', { class: 'fps-ammo-can' })
    can.append(createSvgIcon('can'), el('span', { text: i === 0 ? '喷火' : '燃料' }))
    cans.appendChild(can)
    canNodes.push(can)
  }
  const mode = el('span', { class: 'fps-ammo-mode', text: '铆钉连射' })
  top.append(mag, pips, reserve, cans, mode)

  const bottom = el('div', { class: 'fps-ammo-bottom' })
  const slots = weapons.map((weapon, index) => {
    const btn = el('button', { type: 'button', class: 'fps-hud-wslot', 'data-weapon-slot': String(index) })
    btn.append(
      el('span', { class: 'fps-hud-wslot-idx', text: String(index + 1) }),
      createSvgIcon(weapon.icon || 'smg'),
      el('span', { class: 'fps-hud-wslot-name', text: weapon.shortName || weapon.name })
    )
    btn.addEventListener('click', () => onSelect(index))
    bottom.appendChild(btn)
    return btn
  })

  host.append(top, bottom)
  if (root) root.appendChild(host)
  const gate = createDirtyGate()

  function update({ ammo = 0, reserve: reserveCount = 0, reloading = false, fireMode = '铆钉连射', fireModeTone = 'rivet', activeWeapon = 0, magSize = 0 } = {}) {
    if (gate.changed('ammo', ammo)) mag.textContent = String(Math.max(0, Math.round(ammo))).padStart(2, '0')
    if (gate.changed('reserve', reserveCount)) reserveNum.textContent = String(Math.max(0, Math.round(reserveCount)))
    if (gate.changed('reloading', reloading)) host.classList.toggle('is-reloading', Boolean(reloading))
    if (gate.changed('mode', fireMode + fireModeTone)) {
      mode.textContent = fireMode
      mode.dataset.mode = fireModeTone === 'flame' ? 'flame' : 'rivet'
    }
    const total = magSize > 0 ? magSize : pipNodes.length
    const lit = total > 0 ? Math.round((Math.max(0, ammo) / total) * pipNodes.length) : 0
    if (gate.changed('pips', lit)) pipNodes.forEach((pip, index) => pip.classList.toggle('is-on', index < lit))
    if (gate.changed('active', activeWeapon)) {
      slots.forEach((slot, index) => slot.classList.toggle('is-active', index === activeWeapon))
    }
  }

  return { el: host, update, dispose() { host.remove() } }
}

/* ------------------------------------------------------------------ 生命 / 护甲 / 改装槽 */

export function createVitalsPanel({ root = null, mods = [], onModOpen = () => {} } = {}) {
  const host = el('div', { class: 'fps-hud-vitals fps-plate' })
  const head = el('div', { class: 'fps-vitals-head' })
  const title = el('span', { class: 'fps-vitals-title', text: '生命' })
  const hp = el('div', { class: 'fps-vitals-hp' })
  const hpNum = el('span', { class: 'fps-vitals-hp-num', text: '100' })
  const hpMax = el('span', { class: 'fps-vitals-hp-max', text: '/ 100' })
  hp.append(hpNum, hpMax)
  const skill = el('span', { class: 'fps-vitals-skill' })
  const skillKey = createKeycap('E')
  const skillBar = el('span', { class: 'fps-vitals-skill-bar' })
  const skillFill = el('i')
  skillBar.appendChild(skillFill)
  skill.append(skillKey, skillBar)
  head.append(title, hp, skill)

  const body = el('div', { class: 'fps-vitals-body' })
  const gauge = createGaugeCanvas({ width: 168, height: 112, label: 'HP' })
  const dial = el('div', { class: 'fps-vitals-dial' })
  dial.appendChild(gauge.el)
  const right = el('div', { class: 'fps-vitals-right' })

  const armorRow = el('div', { class: 'fps-armor-row' })
  const armorLabel = el('span', { class: 'fps-armor-label', text: '护甲' })
  const armorTrack = el('div', { class: 'fps-armor-track' })
  const armorFill = el('div', { class: 'fps-armor-fill' })
  armorTrack.appendChild(armorFill)
  const armorNum = el('span', { class: 'fps-armor-num', text: '100' })
  armorRow.append(armorLabel, armorTrack, armorNum)

  const modRow = el('div', { class: 'fps-mod-row' })
  const modNodes = mods.map(mod => {
    const slot = el('span', { class: 'fps-mod-slot', title: mod.label })
    slot.appendChild(createSvgIcon(mod.icon))
    modRow.appendChild(slot)
    return { slot, id: mod.id }
  })
  const modBtn = el('button', { type: 'button', class: 'fps-mod-btn', 'data-action': 'mods', text: '改装' })
  modBtn.addEventListener('click', () => onModOpen())
  modRow.appendChild(modBtn)

  right.append(armorRow, modRow)
  body.append(dial, right)
  host.append(head, body)
  if (root) root.appendChild(host)
  const gate = createDirtyGate()

  function update({ hp: hpValue = 100, maxHp = 100, armor = null, skillCooldown = 0, activeMods = [] } = {}) {
    const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hpValue / maxHp)) : 0
    if (gate.changed('hp', Math.round(hpValue))) hpNum.textContent = String(Math.max(0, Math.round(hpValue)))
    if (gate.changed('maxHp', Math.round(maxHp))) hpMax.textContent = '/ ' + Math.round(maxHp)
    if (gate.changed('ratio', Math.round(ratio * 200))) {
      gauge.update(ratio, ratio <= 0.3)
      host.classList.toggle('is-low', ratio <= 0.3)
    }
    if (armor !== null && armor !== undefined) {
      const armorRatio = Math.max(0, Math.min(1, Number(armor) || 0))
      if (gate.changed('armor', Math.round(armorRatio * 100))) {
        armorFill.style.width = (armorRatio * 100).toFixed(1) + '%'
        armorNum.textContent = String(Math.round(armorRatio * 100))
      }
    }
    if (gate.changed('skill', Math.round(Math.max(0, Math.min(1, skillCooldown)) * 50))) {
      skillFill.style.width = ((1 - Math.max(0, Math.min(1, skillCooldown))) * 100).toFixed(1) + '%'
    }
    const modKey = activeMods.join(',')
    if (gate.changed('mods', modKey)) {
      modNodes.forEach(entry => entry.slot.classList.toggle('is-on', activeMods.includes(entry.id)))
    }
  }

  return { el: host, update, dispose() { host.remove() } }
}

/* ------------------------------------------------------------------ 油库倒计时压力表 */

export function createTimerPlate({ root = null } = {}) {
  const host = el('div', { class: 'fps-hud-timer fps-plate' })
  const gauge = createGaugeCanvas({ width: 92, height: 68, label: 'PSI' })
  const dial = el('div', { class: 'fps-timer-dial' })
  dial.appendChild(gauge.el)
  const main = el('div', { class: 'fps-timer-main' })
  const label = el('div', { class: 'fps-timer-label', text: '油库引爆倒计时' })
  const value = el('div', { class: 'fps-timer-value', text: '00:00' })
  const sub = el('div', { class: 'fps-timer-sub', text: '' })
  main.append(label, value, sub)
  host.append(dial, main)
  if (root) root.appendChild(host)
  const gate = createDirtyGate()

  function update({ labelText = '油库引爆倒计时', timeText = '00:00', pressure = 0, subText = '', critical = false } = {}) {
    if (gate.changed('label', labelText)) label.textContent = labelText
    if (gate.changed('time', timeText)) value.textContent = timeText
    if (gate.changed('sub', subText)) sub.textContent = subText
    if (gate.changed('critical', critical)) value.classList.toggle('is-critical', Boolean(critical))
    gauge.update(pressure, critical)
  }

  return { el: host, update, dispose() { host.remove() } }
}

export { clampToSafeArea }
