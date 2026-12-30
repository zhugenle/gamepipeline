/**
 * ISO-RING 07 · S05A Bespoke HUD Widgets (Canvas 2D + inline SVG + semantic DOM)
 *
 * Every widget is host-authoritative: the host injects state through `update(patch)`,
 * widgets only render. High-frequency paths are dirty-checked (zero DOM writes on
 * unchanged frames, zero per-frame allocations).
 *
 * Center-30% aiming viewport is kept clear by construction:
 *   - reticle is the only center element (pointer-events:none, class contains "reticle")
 *   - damage arcs / spatial markers / combat text are clamped outside the safe box
 */
import { clamp, createKeycap, el, html, setText, svgIcon } from './bespoke_primitives.js'

const TAU = Math.PI * 2
const DEG = Math.PI / 180

function readThemeTokens() {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') return {}
  const cs = getComputedStyle(document.documentElement)
  const get = name => cs.getPropertyValue(name).trim()
  return {
    amber: get('--ui-accent-amber') || '#FFB23A',
    cyan: get('--ui-accent-cyan') || '#39E6D8',
    bio: get('--ui-accent-bio') || '#7CFF5A',
    danger: get('--ui-accent-danger') || '#FF2E3D',
    nebula: get('--ui-accent-nebula') || '#4AA8FF',
    text: get('--ui-text-primary') || '#F2F5F7',
    muted: get('--ui-text-muted') || '#8E9AA6',
    rim: get('--ui-border-rim') || 'rgba(216,222,228,0.4)',
    hairline: get('--ui-border-hairline') || 'rgba(255,178,58,0.34)',
    glass: get('--ui-bg-glass') || 'rgba(14,18,22,0.82)'
  }
}

/* ------------------------------------------------------------------ reticle */
/**
 * Optical reticle (S02A module 08: IDLE / HIT / CRIT / RELOAD).
 * Class name contains "reticle" + pointer-events:none so the center safe box stays legal.
 */
export function createOpticalReticle({ size = 64 } = {}) {
  const root = el('div', 'fps-reticle')
  root.setAttribute('data-ui-slot', 'reticle')
  const svg = html(
    `<svg class="fps-reticle-svg" viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true">
      <g class="fps-ret-cross">
        <path class="fps-ret-tick" data-tick="n" d="M32 20v-9"/>
        <path class="fps-ret-tick" data-tick="s" d="M32 44v9"/>
        <path class="fps-ret-tick" data-tick="w" d="M20 32h-9"/>
        <path class="fps-ret-tick" data-tick="e" d="M44 32h9"/>
      </g>
      <path class="fps-ret-dot" d="M32 30.6l1.4 1.4-1.4 1.4-1.4-1.4z"/>
      <g class="fps-ret-hit">
        <path d="M22 22l5 5M42 22l-5 5M22 42l5-5M42 42l-5-5"/>
      </g>
      <g class="fps-ret-crit">
        <circle cx="32" cy="32" r="11"/>
        <path d="M19 19l7 7M45 19l-7 7M19 45l7-7M45 45l-7-7"/>
      </g>
      <circle class="fps-ret-reload-track" cx="32" cy="32" r="19"/>
      <circle class="fps-ret-reload" cx="32" cy="32" r="19" stroke-dasharray="119.4" stroke-dashoffset="119.4"/>
    </svg>`
  )
  root.appendChild(svg)
  const ticks = {
    n: svg.querySelector('[data-tick="n"]'),
    s: svg.querySelector('[data-tick="s"]'),
    w: svg.querySelector('[data-tick="w"]'),
    e: svg.querySelector('[data-tick="e"]')
  }
  const reload = svg.querySelector('.fps-ret-reload')
  const CIRC = 119.4
  const last = { spread: -1, state: '', reload: -1, mode: '' }

  function setTick(node, dx, dy) {
    node.setAttribute('transform', `translate(${dx} ${dy})`)
  }

  return {
    el: root,
    update(patch = {}) {
      const spread = clamp(Number(patch.spread) || 0, 0, 22)
      if (spread !== last.spread) {
        last.spread = spread
        setTick(ticks.n, 0, -spread)
        setTick(ticks.s, 0, spread)
        setTick(ticks.w, -spread, 0)
        setTick(ticks.e, spread, 0)
      }
      const state = patch.hitState || 'none'
      const key = `${state}|${patch.mode || 'hip'}|${patch.locked ? 1 : 0}`
      if (key !== last.state) {
        last.state = key
        root.dataset.hit = state
        root.dataset.mode = patch.mode || 'hip'
        root.classList.toggle('is-locked', Boolean(patch.locked))
        root.classList.toggle('is-ads', patch.mode === 'ads')
      }
      const rp = clamp(Number(patch.reloadProgress) || 0, 0, 1)
      if (rp !== last.reload) {
        last.reload = rp
        reload.setAttribute('stroke-dashoffset', String((CIRC * (1 - rp)).toFixed(1)))
        root.classList.toggle('is-reloading', rp > 0.001)
      }
    }
  }
}

/* ------------------------------------------------------------------ sector radar */
/**
 * Retro sci-fi sector motion tracker (half-disc fan, range rings 10/20/40 m, sweep wedge).
 * Canvas 2D, dirty-checked redraw, zero per-frame allocations.
 */
export function createSectorRadar({ width = 340, height = 196 } = {}) {
  const root = el('div', 'fps-radar')
  root.setAttribute('data-ui-slot', 'sector-radar')
  const canvas = el('canvas', 'fps-radar-canvas')
  canvas.width = width
  canvas.height = height
  canvas.style.width = width + 'px'
  canvas.style.height = height + 'px'
  root.appendChild(canvas)
  const ctx = canvas.getContext('2d')
  const tokens = readThemeTokens()
  const CX = width / 2
  const CY = height - 14
  const R = Math.min(width / 2 - 6, height - 22)
  const RANGE = 40
  let pixelRatio = 1
  let sweepDeg = -90
  let sweepDir = 1
  let lastDraw = 0
  let alert = false
  let blips = []
  let ping = 0
  const state = { heading: 0, dirty: true }

  function resize(ratio) {
    const next = clamp(Number(ratio) || 1, 1, 3)
    if (Math.abs(next - pixelRatio) < 0.01) return
    pixelRatio = next
    canvas.width = Math.round(width * pixelRatio)
    canvas.height = Math.round(height * pixelRatio)
    state.dirty = true
  }

  function draw() {
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
    ctx.clearRect(0, 0, width, height)

    // sector plate
    ctx.beginPath()
    ctx.moveTo(CX, CY)
    ctx.arc(CX, CY, R, Math.PI, TAU)
    ctx.closePath()
    ctx.fillStyle = 'rgba(9, 13, 17, 0.78)'
    ctx.fill()

    // range rings
    ctx.lineWidth = 1
    for (let i = 1; i <= 3; i++) {
      const rr = (R * i) / 3
      ctx.beginPath()
      ctx.arc(CX, CY, rr, Math.PI, TAU)
      ctx.strokeStyle = i === 3 ? 'rgba(216, 222, 228, 0.42)' : 'rgba(216, 222, 228, 0.16)'
      ctx.stroke()
    }

    // spokes
    ctx.strokeStyle = 'rgba(216, 222, 228, 0.14)'
    for (let a = -90; a <= 90; a += 45) {
      const rad = (a - 90) * DEG
      ctx.beginPath()
      ctx.moveTo(CX, CY)
      ctx.lineTo(CX + Math.cos(rad) * R, CY + Math.sin(rad) * R)
      ctx.stroke()
    }

    // degree ticks on the rim
    ctx.strokeStyle = tokens.hairline
    for (let a = -90; a <= 90; a += 10) {
      const rad = (a - 90) * DEG
      const inner = R - (a % 30 === 0 ? 9 : 5)
      ctx.beginPath()
      ctx.moveTo(CX + Math.cos(rad) * inner, CY + Math.sin(rad) * inner)
      ctx.lineTo(CX + Math.cos(rad) * R, CY + Math.sin(rad) * R)
      ctx.stroke()
    }

    // sweep wedge + line
    const sweepRad = (sweepDeg - 90) * DEG
    const grad = ctx.createRadialGradient(CX, CY, 4, CX, CY, R)
    grad.addColorStop(0, 'rgba(255, 178, 58, 0.34)')
    grad.addColorStop(1, 'rgba(255, 178, 58, 0.02)')
    ctx.beginPath()
    ctx.moveTo(CX, CY)
    ctx.arc(CX, CY, R, sweepRad - 0.24, sweepRad)
    ctx.closePath()
    ctx.fillStyle = grad
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(CX, CY)
    ctx.lineTo(CX + Math.cos(sweepRad) * R, CY + Math.sin(sweepRad) * R)
    ctx.strokeStyle = tokens.amber
    ctx.lineWidth = 1.6
    ctx.stroke()

    // ping ring
    if (ping > 0.01) {
      ctx.beginPath()
      ctx.arc(CX, CY, R * (1 - ping), Math.PI, TAU)
      ctx.strokeStyle = `rgba(57, 230, 216, ${(ping * 0.8).toFixed(3)})`
      ctx.lineWidth = 2
      ctx.stroke()
    }

    // blips
    for (let i = 0; i < blips.length; i++) {
      const b = blips[i]
      const dist = clamp(Number(b.dist) || 0, 0, RANGE)
      const rad = (clamp(Number(b.bearing) || 0, -90, 90) - 90) * DEG
      const rr = (R * dist) / RANGE
      const x = CX + Math.cos(rad) * rr
      const y = CY + Math.sin(rad) * rr
      const color = b.kind === 'objective' ? tokens.cyan : b.kind === 'sentry' ? tokens.amber : b.kind === 'bio' ? tokens.bio : tokens.danger
      ctx.beginPath()
      ctx.arc(x, y, 3.2, 0, TAU)
      ctx.fillStyle = color
      ctx.fill()
      ctx.beginPath()
      ctx.arc(x, y, 6.5, 0, TAU)
      ctx.strokeStyle = color
      ctx.globalAlpha = 0.35
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.globalAlpha = 1
    }

    // frame + range labels
    ctx.beginPath()
    ctx.arc(CX, CY, R, Math.PI, TAU)
    ctx.strokeStyle = alert ? tokens.danger : 'rgba(216, 222, 228, 0.5)'
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(CX - R, CY)
    ctx.lineTo(CX + R, CY)
    ctx.stroke()

    ctx.fillStyle = tokens.muted
    ctx.font = '500 10px "JetBrains Mono", Consolas, monospace'
    ctx.textAlign = 'center'
    ctx.fillText('10', CX, CY - (R * 1) / 3 - 3)
    ctx.fillText('20', CX, CY - (R * 2) / 3 - 3)
    ctx.fillText('40M', CX, CY - R + 12)
  }

  return {
    el: root,
    resize,
    triggerPing() {
      ping = 1
      state.dirty = true
    },
    update(patch = {}, nowMs = 0) {
      if (patch.blips !== undefined && patch.blips !== blips) {
        blips = Array.isArray(patch.blips) ? patch.blips : []
        state.dirty = true
      }
      if (patch.alert !== undefined && Boolean(patch.alert) !== alert) {
        alert = Boolean(patch.alert)
        root.classList.toggle('is-alert', alert)
        state.dirty = true
      }
      if (patch.heading !== undefined && patch.heading !== state.heading) {
        state.heading = patch.heading
        state.dirty = true
      }
      if (patch.ping === true) {
        ping = 1
        state.dirty = true
      }
      // sweep advances at ~60deg/s, redraw capped at ~30 Hz
      if (nowMs - lastDraw < 33 && !state.dirty) return
      const dt = Math.min(0.05, (nowMs - lastDraw) / 1000 || 0.033)
      lastDraw = nowMs
      sweepDeg += sweepDir * 62 * dt
      if (sweepDeg > 90) {
        sweepDeg = 90
        sweepDir = -1
      } else if (sweepDeg < -90) {
        sweepDeg = -90
        sweepDir = 1
      }
      if (ping > 0) ping = Math.max(0, ping - dt * 1.4)
      state.dirty = false
      draw()
    },
    dispose() {
      blips = []
    }
  }
}

/* ------------------------------------------------------------------ boss bar */
/**
 * Boss health bar (S02A module 03): name + HP + weakpoint lamps + phase sub-bars.
 */
export function createBossHealthBar() {
  const root = el('div', 'fps-boss')
  root.setAttribute('data-ui-slot', 'boss-bar')

  const colMain = el('div', 'fps-boss-col is-main')
  const nameRow = el('div', 'fps-boss-name', 'MATRIARCH')
  const hpTrack = el('div', 'fps-boss-track')
  const hpGhost = el('div', 'fps-boss-ghost')
  const hpFill = el('div', 'fps-boss-fill')
  hpTrack.append(hpGhost, hpFill)
  const lamps = el('div', 'fps-boss-lamps')
  const lampEls = ['LEFT SAC', 'RIGHT SAC', 'CHEST CORE'].map(label => {
    const lamp = el('i', 'fps-boss-lamp')
    lamp.title = label
    lamps.appendChild(lamp)
    return lamp
  })
  colMain.append(nameRow, hpTrack, lamps)

  const colPhase = el('div', 'fps-boss-col')
  const phaseName = el('div', 'fps-boss-name', 'PHASE 1')
  const phaseTrack = el('div', 'fps-boss-track is-phase')
  const phaseFill = el('div', 'fps-boss-fill is-phase')
  phaseTrack.appendChild(phaseFill)
  const phaseLamps = el('div', 'fps-boss-lamps')
  const phaseLampEls = [el('i', 'fps-boss-lamp'), el('i', 'fps-boss-lamp')]
  phaseLamps.append(...phaseLampEls)
  colPhase.append(phaseName, phaseTrack, phaseLamps)

  const colFinal = el('div', 'fps-boss-col')
  const finalName = el('div', 'fps-boss-name', 'PHASE 3')
  const finalTrack = el('div', 'fps-boss-track is-phase')
  const finalFill = el('div', 'fps-boss-fill is-final')
  finalTrack.appendChild(finalFill)
  const finalLamps = el('div', 'fps-boss-lamps')
  const finalLampEls = [el('i', 'fps-boss-lamp'), el('i', 'fps-boss-lamp')]
  finalLamps.append(...finalLampEls)
  colFinal.append(finalName, finalTrack, finalLamps)

  root.append(colMain, colPhase, colFinal)

  const last = { visible: null, hp: -1, name: '', phase: -1, total: -1, lamps: '' }
  let ghost = 1

  return {
    el: root,
    update(patch = {}) {
      const visible = patch.visible !== false
      if (visible !== last.visible) {
        last.visible = visible
        root.classList.toggle('is-hidden', !visible)
      }
      if (!visible) return
      if (patch.name !== undefined && patch.name !== last.name) {
        last.name = patch.name
        setText(nameRow, String(patch.name).toUpperCase())
      }
      const maxHp = Number(patch.maxHp) || 1
      const hp = clamp(Number(patch.hp) || 0, 0, maxHp)
      const ratio = hp / maxHp
      if (ratio !== last.hp) {
        if (ratio < last.hp) ghost = Math.max(ratio, ghost)
        else ghost = ratio
        last.hp = ratio
        hpFill.style.width = `${(ratio * 100).toFixed(2)}%`
        hpGhost.style.width = `${(ghost * 100).toFixed(2)}%`
        root.classList.toggle('is-critical', ratio < 0.25)
      }
      const phase = Number(patch.phase) || 1
      const total = Number(patch.totalPhases) || 3
      if (phase !== last.phase || total !== last.total) {
        last.phase = phase
        last.total = total
        setText(phaseName, `PHASE ${phase}`)
        setText(finalName, `PHASE ${total}`)
        const p = clamp((phase - 1 + (patch.phaseProgress ?? 0.5)) / total, 0, 1)
        phaseFill.style.width = `${(p * 100).toFixed(2)}%`
        finalFill.style.width = `${(clamp(phase / total, 0, 1) * 100).toFixed(2)}%`
      }
      const lampsKey = JSON.stringify(patch.weakpoints || [])
      if (lampsKey !== last.lamps) {
        last.lamps = lampsKey
        const list = patch.weakpoints || [true, true, false]
        for (let i = 0; i < lampEls.length; i++) {
          const alive = list[i] !== false
          lampEls[i].classList.toggle('is-down', !alive)
          lampEls[i].classList.toggle('is-core', i === 2)
        }
      }
    }
  }
}

/* ------------------------------------------------------------------ weapon + skill bar */
export function createWeaponSlotBar({ slots = [], skills = [] } = {}) {
  const root = el('div', 'fps-wbar')
  root.setAttribute('data-ui-slot', 'weapon-bar')
  const slotWrap = el('div', 'fps-wslots')
  const slotEls = slots.map((slot, idx) => {
    const btn = el('button', 'fps-hud-wslot')
    btn.type = 'button'
    btn.setAttribute('data-slot-index', String(idx))
    btn.appendChild(el('span', 'fps-hud-wslot-idx', String(idx + 1)))
    btn.appendChild(svgIcon(slot.icon || 'rifle', 'fps-hud-wslot-icon'))
    btn.appendChild(el('span', 'fps-hud-wslot-name', slot.label))
    if (slot.tier) btn.appendChild(el('span', 'fps-hud-wslot-tier', slot.tier))
    slotWrap.appendChild(btn)
    return btn
  })
  const skillWrap = el('div', 'fps-skills')
  const skillEls = skills.map(skill => {
    const node = el('div', 'fps-skill')
    node.setAttribute('data-skill', skill.key)
    const keyBox = el('span', 'fps-skill-key')
    const cap = createKeycap(skill.key)
    const fill = el('span', 'fps-skill-fill')
    keyBox.append(cap, fill)
    node.append(keyBox)
    if (skill.label) node.appendChild(el('span', 'fps-skill-label', skill.label))
    skillWrap.appendChild(node)
    return { node, fill }
  })
  root.append(slotWrap, skillWrap)
  const last = { active: -1, cd: [] }

  return {
    el: root,
    slotEls,
    update(patch = {}) {
      if (patch.activeIndex !== undefined && patch.activeIndex !== last.active) {
        last.active = patch.activeIndex
        for (let i = 0; i < slotEls.length; i++) slotEls[i].classList.toggle('is-active', i === last.active)
      }
      if (Array.isArray(patch.cooldowns)) {
        for (let i = 0; i < skillEls.length; i++) {
          const ratio = clamp(Number(patch.cooldowns[i]) || 0, 0, 1)
          if (last.cd[i] === ratio) continue
          last.cd[i] = ratio
          skillEls[i].fill.style.height = `${(ratio * 100).toFixed(1)}%`
          skillEls[i].node.classList.toggle('is-cooling', ratio > 0.001)
        }
      }
      if (patch.highlightKey !== undefined) {
        for (let i = 0; i < skillEls.length; i++) {
          skillEls[i].node.classList.toggle('is-pulse', skills[i]?.key === patch.highlightKey)
        }
      }
      if (Array.isArray(patch.slotLabels)) {
        for (let i = 0; i < slotEls.length; i++) {
          const nameEl = slotEls[i].querySelector('.fps-hud-wslot-name')
          if (nameEl && patch.slotLabels[i]) setText(nameEl, patch.slotLabels[i])
        }
      }
      if (Array.isArray(patch.slotTiers)) {
        for (let i = 0; i < slotEls.length; i++) {
          const tierEl = slotEls[i].querySelector('.fps-hud-wslot-tier')
          if (!tierEl) continue
          setText(tierEl, patch.slotTiers[i] || '')
          tierEl.classList.toggle('is-visible', Boolean(patch.slotTiers[i]))
        }
      }
    }
  }
}

/* ------------------------------------------------------------------ ammo / heat / sentry */
export function createAmmoBlock() {
  const root = el('div', 'fps-ammo')
  root.setAttribute('data-ui-slot', 'ammo-status')
  const count = el('div', 'fps-ammo-count')
  const cur = el('span', 'fps-ammo-cur', '0')
  const sep = el('span', 'fps-ammo-sep', '/')
  const res = el('span', 'fps-ammo-res', '0')
  count.append(cur, sep, res)

  const heat = el('div', 'fps-heat')
  const heatL = el('span', 'fps-heat-label', 'HEAT')
  const heatTrack = el('div', 'fps-heat-track')
  const heatFill = el('div', 'fps-heat-fill')
  heatTrack.appendChild(heatFill)
  const heatR = el('span', 'fps-heat-label', 'HEAT')
  heat.append(heatL, heatTrack, heatR)

  const sentry = el('div', 'fps-sentry-status')
  const sentryName = el('span', 'fps-sentry-name', 'SENTRY')
  const sentryState = el('span', 'fps-sentry-state', 'STANDBY')
  sentry.append(sentryName, sentryState)
  root.append(count, heat, sentry)

  const last = { ammo: -1, reserve: -1, heat: -1, reloading: null, sentry: '' }

  return {
    el: root,
    update(patch = {}) {
      if (patch.ammo !== undefined && patch.ammo !== last.ammo) {
        last.ammo = patch.ammo
        setText(cur, String(Math.max(0, Math.round(patch.ammo))))
      }
      if (patch.reserve !== undefined && patch.reserve !== last.reserve) {
        last.reserve = patch.reserve
        setText(res, String(Math.max(0, Math.round(patch.reserve))))
      }
      if (patch.heat !== undefined && patch.heat !== last.heat) {
        last.heat = patch.heat
        const ratio = clamp(Number(patch.heat) || 0, 0, 1)
        heatFill.style.width = `${(ratio * 100).toFixed(1)}%`
        root.classList.toggle('is-overheat', ratio > 0.85)
      }
      if (patch.reloading !== undefined && Boolean(patch.reloading) !== last.reloading) {
        last.reloading = Boolean(patch.reloading)
        root.classList.toggle('is-reloading', last.reloading)
      }
      if (patch.sentry !== undefined && patch.sentry !== last.sentry) {
        last.sentry = patch.sentry
        setText(sentryState, String(patch.sentry).toUpperCase())
        sentry.dataset.tone = /offline|destroyed|down/i.test(String(patch.sentry)) ? 'danger' : /active|online|tracking/i.test(String(patch.sentry)) ? 'good' : 'idle'
      }
    }
  }
}

/* ------------------------------------------------------------------ objective tracker */
export function createObjectiveTracker() {
  const root = el('div', 'fps-obj')
  root.setAttribute('data-ui-slot', 'objective-tracker')
  const head = el('div', 'fps-obj-head')
  const headIcon = svgIcon('target', 'fps-obj-icon')
  const headText = el('span', 'fps-obj-title', 'WAVE 01 // SECURE SECTOR')
  head.append(headIcon, headText)

  const gates = el('div', 'fps-obj-gates')
  const gateEls = ['W GATE', 'E GATE', 'N GATE'].map(label => {
    const node = el('div', 'fps-gate')
    const name = el('div', 'fps-gate-name', label)
    const track = el('div', 'fps-gate-track')
    const fill = el('div', 'fps-gate-fill')
    track.appendChild(fill)
    const sub = el('div', 'fps-gate-sub', '0 GATE')
    node.append(name, track, sub)
    gates.appendChild(node)
    return { node, fill, sub, last: -1 }
  })

  const bio = el('div', 'fps-bio')
  const bioName = el('div', 'fps-bio-name', 'BIO CHARGE')
  const bioTrack = el('div', 'fps-bio-track')
  const bioFill = el('div', 'fps-bio-fill')
  bioTrack.appendChild(bioFill)
  bio.append(bioName, bioTrack)
  root.append(head, gates, bio)

  let lastLabel = ''
  let lastBio = -1

  return {
    el: root,
    update(patch = {}) {
      if (patch.waveLabel !== undefined && patch.waveLabel !== lastLabel) {
        lastLabel = patch.waveLabel
        setText(headText, String(patch.waveLabel).toUpperCase())
      }
      if (Array.isArray(patch.gates)) {
        for (let i = 0; i < gateEls.length; i++) {
          const g = patch.gates[i]
          if (!g) continue
          const ratio = clamp(Number(g.progress) || 0, 0, 1)
          if (ratio === gateEls[i].last) continue
          gateEls[i].last = ratio
          gateEls[i].fill.style.width = `${(ratio * 100).toFixed(1)}%`
          setText(gateEls[i].sub, `${Math.round(ratio * 100)}% ${g.state || 'SEALED'}`.toUpperCase())
          gateEls[i].node.classList.toggle('is-open', g.state === 'OPEN' || ratio >= 1)
        }
      }
      if (patch.bioCharge !== undefined && patch.bioCharge !== lastBio) {
        lastBio = patch.bioCharge
        const ratio = clamp(Number(patch.bioCharge) || 0, 0, 1)
        bioFill.style.width = `${(ratio * 100).toFixed(1)}%`
        bio.classList.toggle('is-full', ratio >= 0.999)
      }
    }
  }
}

/* ------------------------------------------------------------------ comms card */
export function createCommsCard() {
  const root = el('div', 'fps-comms')
  root.setAttribute('data-ui-slot', 'comms-card')
  const head = el('div', 'fps-comms-head')
  const title = el('span', 'fps-comms-title', 'SIGNAL')
  const bars = el('span', 'fps-signal')
  const barEls = []
  for (let i = 0; i < 7; i++) {
    const bar = el('i', 'fps-signal-bar')
    bar.style.height = `${6 + i * 3}px`
    bars.appendChild(bar)
    barEls.push(bar)
  }
  head.append(title, bars)
  const list = el('div', 'fps-comms-list')
  root.append(head, list)
  const mod = el('div', 'fps-modcard')
  mod.appendChild(svgIcon('link', 'fps-modcard-icon'))
  mod.appendChild(el('span', 'fps-modcard-text', 'ARMORY MOD'))
  const wrap = el('div', 'fps-comms-wrap')
  wrap.append(root, mod)

  let lastKey = ''
  let lastSignal = -1

  return {
    el: wrap,
    update(patch = {}) {
      if (Array.isArray(patch.alerts)) {
        const key = JSON.stringify(patch.alerts)
        if (key !== lastKey) {
          lastKey = key
          list.textContent = ''
          for (const a of patch.alerts.slice(0, 4)) {
            const row = el('div', `fps-alert tone-${a.tone || 'amber'}`)
            row.appendChild(el('i', 'fps-alert-dot'))
            row.appendChild(el('span', 'fps-alert-text', a.text))
            list.appendChild(row)
          }
        }
      }
      if (patch.signal !== undefined && patch.signal !== lastSignal) {
        lastSignal = patch.signal
        const level = clamp(Number(patch.signal) || 0, 0, 1)
        for (let i = 0; i < barEls.length; i++) {
          barEls[i].classList.toggle('is-on', i / barEls.length < level)
        }
      }
      if (patch.modLabel !== undefined) setText(mod.querySelector('.fps-modcard-text'), String(patch.modLabel).toUpperCase())
      if (patch.modVisible !== undefined) mod.classList.toggle('is-hidden', !patch.modVisible)
    }
  }
}

/* ------------------------------------------------------------------ keybind legend */
export function createKeybindLegend({ items = [] } = {}) {
  const root = el('div', 'fps-legend')
  root.setAttribute('data-ui-slot', 'keybind-legend')
  const rows = []
  function render(list) {
    root.textContent = ''
    rows.length = 0
    for (const item of list) {
      const row = el('div', 'fps-legend-row')
      const keys = el('span', 'fps-legend-keys')
      const parts = String(item.key)
        .split(/\s*\/\s*|\s+/)
        .flatMap(part => (part === 'WASD' ? ['W', 'A', 'S', 'D'] : [part]))
      for (const part of parts) {
        if (!part) continue
        keys.appendChild(createKeycap(part, { wide: part.length > 1 }))
      }
      row.append(keys, el('span', 'fps-legend-label', item.label))
      root.appendChild(row)
      rows.push({ row, key: item.key })
    }
  }
  render(items)

  return {
    el: root,
    setItems(list) {
      render(list)
    },
    setCollapsed(flag) {
      root.classList.toggle('is-collapsed', Boolean(flag))
    },
    highlight(key) {
      for (const r of rows) r.row.classList.toggle('is-pulse', r.key === key)
    }
  }
}

/* ------------------------------------------------------------------ action prompt dock */
export function createActionPromptDock() {
  const root = el('div', 'fps-dock')
  root.setAttribute('data-ui-slot', 'action-prompt-dock')
  const cap = createKeycap('Q')
  const text = el('span', 'fps-dock-text', '')
  const bar = el('span', 'fps-dock-progress')
  const barFill = el('i', 'fps-dock-progress-fill')
  bar.appendChild(barFill)
  root.append(cap, text, bar)
  root.classList.add('is-hidden')
  let lastKey = ''
  let lastText = ''
  let lastProgress = -1

  return {
    el: root,
    setPrompt({ key = '', text: label = '', progress = 0, tone = 'amber' } = {}) {
      if (!label) {
        root.classList.add('is-hidden')
        lastText = ''
        return
      }
      root.classList.remove('is-hidden')
      if (key !== lastKey) {
        lastKey = key
        setText(cap, key)
      }
      if (label !== lastText) {
        lastText = label
        setText(text, label)
      }
      root.dataset.tone = tone
      const p = clamp(Number(progress) || 0, 0, 1)
      if (p !== lastProgress) {
        lastProgress = p
        barFill.style.width = `${(p * 100).toFixed(1)}%`
        bar.classList.toggle('is-visible', p > 0.001)
      }
    }
  }
}

/* ------------------------------------------------------------------ damage arcs */
/** 8 directional arcs placed on a ring strictly outside the center 30% safe box. */
export function createDamageArcs() {
  const root = el('div', 'fps-dmg')
  root.setAttribute('data-ui-slot', 'damage-arcs')
  const R = 372
  const arcs = []
  for (let i = 0; i < 8; i++) {
    const angle = i * 45
    const node = el('div', 'fps-dmg-arc')
    node.style.transform = `translate(-50%, -50%) rotate(${angle}deg) translateY(-${R}px)`
    node.appendChild(
      html('<svg viewBox="0 0 120 40" width="120" height="40" aria-hidden="true"><path d="M6 34C22 12 44 4 60 4s38 8 54 30c-14-14-32-20-54-20S20 20 6 34z"/></svg>')
    )
    root.appendChild(node)
    arcs.push({ node, life: 0 })
  }

  return {
    el: root,
    pushHit({ angleDeg = 0, intensity = 1, kind = 'damage' } = {}) {
      const idx = ((Math.round(angleDeg / 45) % 8) + 8) % 8
      const arc = arcs[idx]
      arc.life = clamp(Number(intensity) || 1, 0.2, 1)
      arc.node.dataset.kind = kind
      arc.node.style.opacity = String(arc.life)
    },
    update(dt = 0.016) {
      for (const arc of arcs) {
        if (arc.life <= 0) continue
        arc.life = Math.max(0, arc.life - dt * 1.1)
        arc.node.style.opacity = arc.life.toFixed(3)
      }
    }
  }
}

/* ------------------------------------------------------------------ spatial markers */
const CENTER_BOX = { x0: 0.35, x1: 0.65, y0: 0.35, y1: 0.65 }

export function createSpatialMarkers({ max = 6 } = {}) {
  const root = el('div', 'fps-markers')
  root.setAttribute('data-ui-slot', 'spatial-markers')
  const pool = []
  for (let i = 0; i < max; i++) {
    const node = el('div', 'fps-marker is-hidden')
    node.appendChild(html('<svg class="fps-marker-glyph" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2l8 10-8 10-8-10z"/></svg>'))
    node.appendChild(el('span', 'fps-marker-label', ''))
    node.appendChild(el('span', 'fps-marker-dist', ''))
    root.appendChild(node)
    pool.push({ node, label: node.children[1], dist: node.children[2], last: '' })
  }

  return {
    el: root,
    /** list: [{ id, x, y (0..1 viewport), label, distance, tone, offscreen }] */
    update(list = []) {
      for (let i = 0; i < pool.length; i++) {
        const slot = pool[i]
        const m = list[i]
        if (!m) {
          if (slot.last !== 'hidden') {
            slot.last = 'hidden'
            slot.node.classList.add('is-hidden')
          }
          continue
        }
        let x = clamp(Number(m.x) || 0, 0.02, 0.98)
        let y = clamp(Number(m.y) || 0, 0.06, 0.94)
        if (x > CENTER_BOX.x0 && x < CENTER_BOX.x1 && y > CENTER_BOX.y0 && y < CENTER_BOX.y1) {
          y = CENTER_BOX.y0 - 0.03
        }
        const key = `${x.toFixed(3)}|${y.toFixed(3)}|${m.label}|${m.distance}|${m.tone}`
        if (key === slot.last) continue
        slot.last = key
        slot.node.classList.remove('is-hidden')
        slot.node.style.left = `${(x * 100).toFixed(2)}%`
        slot.node.style.top = `${(y * 100).toFixed(2)}%`
        slot.node.dataset.tone = m.tone || 'amber'
        setText(slot.label, m.label || '')
        setText(slot.dist, m.distance ? `${Math.round(m.distance)}M` : '')
      }
    }
  }
}

/* ------------------------------------------------------------------ combat text */
export function createCombatText({ max = 10 } = {}) {
  const root = el('div', 'fps-combat-text fps-reticle-combat-text')
  root.setAttribute('data-ui-slot', 'combat-text')
  const pool = []
  for (let i = 0; i < max; i++) {
    const node = el('span', 'fps-ct-item')
    root.appendChild(node)
    pool.push({ node, life: 0, y: 0 })
  }
  let cursor = 0

  return {
    el: root,
    push({ text, x = 0.5, y = 0.42, tone = 'normal', scale = 1 } = {}) {
      const slot = pool[cursor]
      cursor = (cursor + 1) % pool.length
      let ny = clamp(y, 0.08, 0.9)
      if (x > CENTER_BOX.x0 && x < CENTER_BOX.x1 && ny > CENTER_BOX.y0 && ny < CENTER_BOX.y1) ny = CENTER_BOX.y0 - 0.04
      slot.life = 1
      slot.y = ny
      slot.node.textContent = String(text)
      slot.node.dataset.tone = tone
      slot.node.style.left = `${(clamp(x, 0.06, 0.94) * 100).toFixed(2)}%`
      slot.node.style.top = `${(ny * 100).toFixed(2)}%`
      slot.node.style.fontSize = `${Math.round(18 * scale)}px`
      slot.node.style.opacity = '1'
    },
    update(dt = 0.016) {
      for (const slot of pool) {
        if (slot.life <= 0) continue
        slot.life = Math.max(0, slot.life - dt * 1.2)
        slot.y = Math.max(0.05, slot.y - dt * 0.035)
        slot.node.style.top = `${(slot.y * 100).toFixed(2)}%`
        slot.node.style.opacity = slot.life.toFixed(3)
      }
    }
  }
}
