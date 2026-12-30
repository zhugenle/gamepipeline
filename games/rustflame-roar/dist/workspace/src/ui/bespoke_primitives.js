/**
 * RUSTFLAME ROAR · S05A 原生 3A FUI 基础构件层（零本地 UI SDK）
 *
 * 视觉圣经：concept/ui_components_sheet.png / ui_main_menu_concept.png / ui_gameplay_hud_concept.png
 * 风格 DNA：.context/ui_slice/ui__style__scrapyard_rust_wasteland + ui__style__hazard_monolith
 *
 * 铁律：
 *   - 100% 原生 HTML/CSS + 内联 SVG + Canvas 2D，零私有 UI SDK 依赖
 *   - 零裸原生 <select> / <input type=checkbox|radio|range>
 *   - 零廉价 Unicode 占位图标（全部为内联矢量 path）
 *   - 高频更新路径内置脏检查（createDirtyGate）
 */

export const DESIGN_W = 1920
export const DESIGN_H = 1080
const SVG_NS = 'http://www.w3.org/2000/svg'

/* ------------------------------------------------------------------ DOM 工具 */

export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue
    if (key === 'class' || key === 'className') node.className = String(value)
    else if (key === 'text') node.textContent = String(value)
    else if (key === 'html') node.innerHTML = String(value)
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value)
    else if (key === 'dataset') Object.assign(node.dataset, value)
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value)
    } else node.setAttribute(key, value === true ? '' : String(value))
  }
  const list = Array.isArray(children) ? children : [children]
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue
    node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child)
  }
  return node
}

/** 脏检查闸门：值未变则不触碰 DOM / Canvas。 */
export function createDirtyGate() {
  const lastValues = new Map()
  return {
    changed(key, value) {
      if (lastValues.has(key) && lastValues.get(key) === value) return false
      lastValues.set(key, value)
      return true
    },
    peek(key) {
      return lastValues.get(key)
    },
    reset() {
      lastValues.clear()
    }
  }
}

/* ------------------------------------------------------------------ 内联矢量图标 */

const ICON_PATHS = {
  derrick:
    '<g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M6.5 22h11"/><path d="M8.6 22 12 3.2 15.4 22"/><path d="M7.8 14h8.4"/><path d="M9.2 9.4h5.6"/>' +
    '<path d="M10.2 18h3.6"/><path d="M12 3.2V1.6"/></g>' +
    '<path d="M12 0.4c1.6 1.2 2.1 2.5 1.4 3.7-.6 1-2.1 1.1-2.7 0-.5-.9-.1-2.1.6-2.9.3-.3.5-.5.7-.8z" fill="currentColor"/>',
  pin:
    '<path d="M12 22s7-6.4 7-11.6A7 7 0 0 0 5 10.4C5 15.6 12 22 12 22z" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
    '<circle cx="12" cy="10.4" r="2.6" fill="currentColor"/>',
  target:
    '<path d="M12 2 22 12 12 22 2 12z" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
    '<path d="M12 7.4 16.6 12 12 16.6 7.4 12z" fill="currentColor"/>',
  danger:
    '<path d="M12 3 21.5 20h-19z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>' +
    '<path d="M12 9v5.4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="12" cy="17.2" r="1.2" fill="currentColor"/>',
  hint:
    '<path d="M12 2 22 12 12 22 2 12z" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
    '<path d="M12 7.6v5.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="12" cy="16.2" r="1.2" fill="currentColor"/>',
  speaker:
    '<path d="M4 9.5h3.2L12 5.4v13.2l-4.8-4.1H4z" fill="currentColor"/>' +
    '<path d="M15.4 9a4.2 4.2 0 0 1 0 6M18 6.4a7.7 7.7 0 0 1 0 11.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  wave:
    '<path d="M2 12h3l2-6 3 12 3-14 3 10 2-4h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  arrow:
    '<path d="M4 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  arrowLeft:
    '<path d="M20 12H6M11 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  wrench:
    '<path d="M20.4 6.2a5 5 0 0 1-6.6 6.6L6.3 20.3a2 2 0 0 1-2.8-2.8l7.5-7.5a5 5 0 0 1 6.6-6.6l-3 3 .9 2.9 2.9.9z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
  twin:
    '<g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="2.5" y="6.8" width="13" height="4.2" rx="1"/>' +
    '<rect x="2.5" y="13" width="13" height="4.2" rx="1"/><path d="M15.5 8.9h6M15.5 15.1h6M18.4 8.9v6.2"/></g>',
  skull:
    '<path d="M12 3a7.5 7.5 0 0 0-7.5 7.5c0 2.6 1.3 4.6 3 5.9V19a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-2.6c1.7-1.3 3-3.3 3-5.9A7.5 7.5 0 0 0 12 3z" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
    '<circle cx="9.2" cy="11" r="1.6" fill="currentColor"/><circle cx="14.8" cy="11" r="1.6" fill="currentColor"/>' +
    '<path d="M10.5 17.4v2.2M13.5 17.4v2.2" stroke="currentColor" stroke-width="1.4"/>',
  bot:
    '<g fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4.5" y="8" width="15" height="10" rx="1.5"/>' +
    '<path d="M12 8V4.6M9 4.6h6M8 18v2.4M16 18v2.4"/></g>' +
    '<circle cx="9.5" cy="12.6" r="1.5" fill="currentColor"/><circle cx="14.5" cy="12.6" r="1.5" fill="currentColor"/>',
  check:
    '<path d="M4 12.6 9 17.6 20 6.6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  chevLeft:
    '<path d="M15 5 8 12l7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  chevRight:
    '<path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  close:
    '<path d="M5 5l14 14M19 5 5 19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  gear:
    '<g fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="3.2"/>' +
    '<path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/></g>',
  drop:
    '<path d="M12 3c3.2 4 5.5 6.9 5.5 9.9A5.5 5.5 0 0 1 6.5 12.9C6.5 9.9 8.8 7 12 3z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>' +
    '<path d="M9.8 13.4a2.4 2.4 0 0 0 2.2 2.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  shield:
    '<path d="M12 3l7.5 3v6c0 4.6-3.1 8-7.5 9-4.4-1-7.5-4.4-7.5-9V6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
  can:
    '<g fill="none" stroke="currentColor" stroke-width="1.6"><rect x="6" y="7" width="12" height="14" rx="1"/>' +
    '<path d="M9 7V4.5h6V7M6 11h12"/></g>',
  flame:
    '<path d="M12 2.5c3.6 3.6 6 6.6 6 10.2A6 6 0 0 1 6 12.7c0-2 1-3.6 2.2-5 .3 1.6 1 2.6 2 3.2.3-3 1-5.9 1.8-8.4z" fill="currentColor"/>',
  saw:
    '<g fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="4.2"/>' +
    '<path d="M12 2.4l1.7 3.3M21.6 12l-3.3 1.7M12 21.6l-1.7-3.3M2.4 12l3.3-1.7M18.8 5.2l-2 3.3M18.8 18.8l-3.3-2M5.2 18.8l2-3.3M5.2 5.2l3.3 2"/></g>',
  smg:
    '<g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M2.5 9.4h14v3.3h-14z"/>' +
    '<path d="M16.5 10.3h5v1.6h-5z"/><path d="M7 12.7v5.3h3v-5.3"/><path d="M12.4 12.7l1.2 4.2h2.6l-1-4.2"/></g>',
  canister:
    '<g fill="none" stroke="currentColor" stroke-width="1.6"><rect x="7" y="7.4" width="10" height="13.2" rx="1.5"/>' +
    '<path d="M10 7.4V5h4v2.4M12 5V3"/></g>' +
    '<path d="M12 11.2c1.6 1.6 2.6 2.9 2.6 4.4a2.6 2.6 0 0 1-5.2 0c0-1.5 1-2.8 2.6-4.4z" fill="currentColor"/>',
  info:
    '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
    '<path d="M12 11v6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="12" cy="7.6" r="1.3" fill="currentColor"/>',
  ring:
    '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
    '<circle cx="12" cy="12" r="4.4" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  fallback: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.7"/>'
}

export function createSvgIcon(name, { className = '', viewBox = '0 0 24 24' } = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', viewBox)
  svg.setAttribute('class', ('fps-icon ' + className).trim())
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.innerHTML = ICON_PATHS[name] || ICON_PATHS.fallback
  return svg
}

export const ICON_NAMES = Object.keys(ICON_PATHS)

/* ------------------------------------------------------------------ 原子构件 */

export function createKeycap(label, { wide = false, dark = false } = {}) {
  return el('span', {
    class: 'fps-keycap' + (wide ? ' is-wide' : '') + (dark ? ' is-dark' : ''),
    text: label
  })
}

export function createPlate({ className = '', hazard = false, danger = false, glass = false } = {}) {
  return el('div', {
    class: ('fps-plate ' + className + (hazard ? ' is-hazard' : '') + (danger ? ' is-danger' : '') + (glass ? ' is-glass' : '')).trim()
  })
}

export function createLabel(text, className = '') {
  return el('span', { class: ('fps-label ' + className).trim(), text })
}

/* ------------------------------------------------------------------ 按钮族 */

export function createActionButton({
  root = null,
  label = '',
  variant = 'default',
  action = '',
  icon = null,
  keycap = '',
  subLabel = '',
  className = '',
  ariaLabel = '',
  onClick = () => {}
} = {}) {
  const btn = el('button', {
    type: 'button',
    class: ('fps-btn ' + className).trim(),
    'data-variant': variant,
    'data-action': action || null,
    'aria-label': ariaLabel || null
  })
  if (icon) btn.appendChild(createSvgIcon(icon, { className: 'fps-btn-icon' }))
  const labelEl = el('span', { class: 'fps-btn-label', text: label })
  btn.appendChild(labelEl)
  if (subLabel) btn.appendChild(el('span', { class: 'fps-btn-sub', text: subLabel }))
  if (keycap) btn.appendChild(createKeycap(keycap))
  const handler = event => {
    event.preventDefault()
    onClick(event)
  }
  btn.addEventListener('click', handler)
  if (root) root.appendChild(btn)
  return {
    el: btn,
    setLabel(text) {
      labelEl.textContent = String(text)
    },
    setDisabled(flag) {
      btn.disabled = Boolean(flag)
      btn.setAttribute('aria-disabled', flag ? 'true' : 'false')
    },
    dispose() {
      btn.removeEventListener('click', handler)
      btn.remove()
    }
  }
}

/* ------------------------------------------------------------------ 分段选择器（option_selector 契约） */

export function createSegmentedControl({
  root = null,
  options = [],
  value = '',
  itemClass = 'fps-seg-item',
  ariaLabel = '',
  onChange = () => {}
} = {}) {
  const group = el('div', { class: 'fps-seg', role: 'radiogroup', 'aria-label': ariaLabel || null })
  const items = []
  let current = value

  function setValue(next, silent = false) {
    current = next
    for (const item of items) {
      const on = item.value === next
      item.el.setAttribute('aria-checked', on ? 'true' : 'false')
      item.el.dataset.active = on ? 'true' : 'false'
      item.el.tabIndex = on ? 0 : -1
    }
    if (!silent) onChange(next)
  }

  options.forEach(option => {
    const btn = el('button', {
      type: 'button',
      class: itemClass,
      role: 'radio',
      'aria-checked': 'false',
      'data-active': 'false',
      'data-value': option.value
    })
    btn.appendChild(el('span', { class: 'fps-seg-label', text: option.label }))
    if (option.subLabel) btn.appendChild(el('span', { class: 'fps-seg-sub', text: option.subLabel }))
    btn.addEventListener('click', () => setValue(option.value))
    btn.addEventListener('keydown', event => {
      const index = items.findIndex(item => item.value === current)
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault()
        const next = items[(index + 1) % items.length]
        next.el.focus()
        setValue(next.value)
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault()
        const prev = items[(index - 1 + items.length) % items.length]
        prev.el.focus()
        setValue(prev.value)
      }
    })
    group.appendChild(btn)
    items.push({ el: btn, value: option.value })
  })

  setValue(value, true)
  if (root) root.appendChild(group)
  return {
    el: group,
    items: items.map(item => item.el),
    setValue,
    getValue: () => current,
    dispose() {
      group.remove()
    }
  }
}

/* ------------------------------------------------------------------ 定制开关（零裸 checkbox） */

export function createCustomToggle({ root = null, checked = false, ariaLabel = '', onChange = () => {} } = {}) {
  const btn = el('button', {
    type: 'button',
    class: 'fps-toggle',
    role: 'switch',
    'aria-checked': checked ? 'true' : 'false',
    'aria-label': ariaLabel || null
  })
  const knob = el('span', { class: 'fps-toggle-knob' })
  const text = el('span', { class: 'fps-toggle-text', text: checked ? '开' : '关' })
  btn.append(knob, text)
  let state = Boolean(checked)

  function setChecked(next, silent = false) {
    state = Boolean(next)
    btn.setAttribute('aria-checked', state ? 'true' : 'false')
    text.textContent = state ? '开' : '关'
    if (!silent) onChange(state)
  }

  btn.addEventListener('click', () => setChecked(!state))
  if (root) root.appendChild(btn)
  return {
    el: btn,
    setChecked,
    getChecked: () => state,
    dispose() {
      btn.remove()
    }
  }
}

/* ------------------------------------------------------------------ 定制滑杆（零裸 range） */

export function createCustomSlider({
  root = null,
  min = 0,
  max = 1,
  step = 0.01,
  value = 0,
  ariaLabel = '',
  onChange = () => {}
} = {}) {
  const wrap = el('div', {
    class: 'fps-slider',
    role: 'slider',
    tabindex: '0',
    'aria-valuemin': String(min),
    'aria-valuemax': String(max),
    'aria-valuenow': String(value),
    'aria-label': ariaLabel || null
  })
  const rail = el('div', { class: 'fps-slider-rail' })
  const fill = el('div', { class: 'fps-slider-fill' })
  const thumb = el('div', { class: 'fps-slider-thumb' })
  rail.appendChild(fill)
  wrap.append(rail, thumb)
  let current = Math.min(max, Math.max(min, Number(value) || 0))

  function paint() {
    const ratio = max > min ? (current - min) / (max - min) : 0
    fill.style.width = (ratio * 100).toFixed(2) + '%'
    thumb.style.left = (ratio * 100).toFixed(2) + '%'
    wrap.setAttribute('aria-valuenow', String(Number(current.toFixed(3))))
  }

  function setValue(next, silent = false) {
    const clamped = Math.min(max, Math.max(min, Number(next)))
    const snapped = step > 0 ? Math.round((clamped - min) / step) * step + min : clamped
    current = Number(snapped.toFixed(4))
    paint()
    if (!silent) onChange(current)
  }

  function pointerToValue(clientX) {
    const rect = rail.getBoundingClientRect()
    if (!rect.width) return current
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    return min + ratio * (max - min)
  }

  let dragging = false
  const onPointerDown = event => {
    dragging = true
    if (wrap.setPointerCapture) {
      try {
        wrap.setPointerCapture(event.pointerId)
      } catch {}
    }
    setValue(pointerToValue(event.clientX))
  }
  const onPointerMove = event => {
    if (!dragging) return
    setValue(pointerToValue(event.clientX))
  }
  const onPointerUp = event => {
    if (!dragging) return
    dragging = false
    if (wrap.releasePointerCapture) {
      try {
        wrap.releasePointerCapture(event.pointerId)
      } catch {}
    }
  }
  const onKeyDown = event => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault()
      setValue(current + step)
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault()
      setValue(current - step)
    } else if (event.key === 'Home') {
      event.preventDefault()
      setValue(min)
    } else if (event.key === 'End') {
      event.preventDefault()
      setValue(max)
    }
  }

  wrap.addEventListener('pointerdown', onPointerDown)
  wrap.addEventListener('pointermove', onPointerMove)
  wrap.addEventListener('pointerup', onPointerUp)
  wrap.addEventListener('pointercancel', onPointerUp)
  wrap.addEventListener('keydown', onKeyDown)
  paint()
  if (root) root.appendChild(wrap)
  return {
    el: wrap,
    setValue,
    getValue: () => current,
    dispose() {
      wrap.removeEventListener('pointerdown', onPointerDown)
      wrap.removeEventListener('pointermove', onPointerMove)
      wrap.removeEventListener('pointerup', onPointerUp)
      wrap.removeEventListener('pointercancel', onPointerUp)
      wrap.removeEventListener('keydown', onKeyDown)
      wrap.remove()
    }
  }
}

/* ------------------------------------------------------------------ 步进选择器 */

export function createOptionStepper({
  root = null,
  options = [],
  value = '',
  ariaLabel = '',
  onChange = () => {}
} = {}) {
  const wrap = el('div', { class: 'fps-stepper' })
  const prev = el('button', { type: 'button', class: 'fps-stepper-btn', 'aria-label': '上一个：' + ariaLabel })
  prev.appendChild(createSvgIcon('chevLeft'))
  const text = el('span', { class: 'fps-stepper-text' })
  const next = el('button', { type: 'button', class: 'fps-stepper-btn', 'aria-label': '下一个：' + ariaLabel })
  next.appendChild(createSvgIcon('chevRight'))
  wrap.append(prev, text, next)
  let index = Math.max(0, options.findIndex(option => option.value === value))

  function paint(silent = false) {
    const option = options[index] || { label: '' }
    text.textContent = option.label
    prev.disabled = index <= 0
    next.disabled = index >= options.length - 1
    if (!silent) onChange(option.value)
  }

  prev.addEventListener('click', () => {
    if (index > 0) {
      index -= 1
      paint()
    }
  })
  next.addEventListener('click', () => {
    if (index < options.length - 1) {
      index += 1
      paint()
    }
  })
  paint(true)
  if (root) root.appendChild(wrap)
  return {
    el: wrap,
    setValue(nextValue) {
      const found = options.findIndex(option => option.value === nextValue)
      if (found >= 0) {
        index = found
        paint(true)
      }
    },
    getValue: () => (options[index] ? options[index].value : ''),
    dispose() {
      wrap.remove()
    }
  }
}

/* ------------------------------------------------------------------ 模态框骨架 */

export function createModalFrame({ root = null, title = '', sub = '', wide = false, onClose = () => {} } = {}) {
  const backdrop = el('div', { class: 'fps-modal-backdrop', 'data-open': 'false', 'data-modal': '' })
  const card = el('div', {
    class: 'fps-modal-card' + (wide ? ' is-wide' : ''),
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': title || '对话框'
  })
  const head = el('div', { class: 'fps-modal-head' })
  const headMain = el('div', { class: 'fps-modal-head-main' })
  const subEl = el('div', { class: 'fps-modal-sub', text: sub })
  const titleEl = el('h2', { class: 'fps-modal-title', text: title })
  headMain.append(subEl, titleEl)
  const closeBtn = el('button', { type: 'button', class: 'fps-modal-close', 'data-close': 'true', 'aria-label': '关闭' })
  closeBtn.append(createSvgIcon('close'), el('span', { text: '关闭' }))
  head.append(headMain, closeBtn)
  const body = el('div', { class: 'fps-modal-body' })
  const foot = el('div', { class: 'fps-modal-foot' })
  card.append(head, body, foot)
  backdrop.appendChild(card)

  let open = false
  function setOpen(flag) {
    open = Boolean(flag)
    backdrop.dataset.open = open ? 'true' : 'false'
    if (!open) backdrop.dataset.modal = ''
  }
  closeBtn.addEventListener('click', () => {
    setOpen(false)
    onClose()
  })
  backdrop.addEventListener('pointerdown', event => {
    if (event.target === backdrop) {
      setOpen(false)
      onClose()
    }
  })
  if (root) root.appendChild(backdrop)
  return {
    el: backdrop,
    card,
    head,
    body,
    foot,
    closeBtn,
    isOpen: () => open,
    setOpen,
    setTitle(nextTitle, nextSub) {
      titleEl.textContent = String(nextTitle || '')
      card.setAttribute('aria-label', String(nextTitle || '对话框'))
      if (nextSub !== undefined) subEl.textContent = String(nextSub || '')
    },
    setModalId(id) {
      backdrop.dataset.modal = id || ''
    },
    clearBody() {
      body.textContent = ''
      foot.textContent = ''
    },
    dispose() {
      backdrop.remove()
    }
  }
}

/* ------------------------------------------------------------------ 轻提示栈 */

export function createToastStack({ root = null, max = 2 } = {}) {
  const stack = el('div', { class: 'fps-toast-stack', 'aria-live': 'polite' })
  if (root) root.appendChild(stack)
  const timers = new Set()

  function push({ message = '', tone = 'info', durationMs = 2600 } = {}) {
    if (!message) return
    const icon = tone === 'danger' ? 'danger' : tone === 'warn' ? 'target' : 'info'
    const item = el('div', { class: 'fps-toast', 'data-tone': tone })
    item.append(createSvgIcon(icon), el('span', { text: message }))
    stack.appendChild(item)
    while (stack.children.length > max) stack.firstChild.remove()
    const timer = setTimeout(() => {
      item.remove()
      timers.delete(timer)
    }, Math.max(600, Number(durationMs) || 2600))
    timers.add(timer)
  }

  return {
    el: stack,
    push,
    dispose() {
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      stack.remove()
    }
  }
}

/* ------------------------------------------------------------------ 设计空间（1920x1080 等比缩放） */

export function createDesignSpace(root, { width = DESIGN_W, height = DESIGN_H } = {}) {
  const host = el('div', { class: 'fps-design' })
  const state = { scale: 1, offsetX: 0, offsetY: 0 }

  function update() {
    const vw = window.innerWidth || width
    const vh = window.innerHeight || height
    const scale = Math.min(vw / width, vh / height)
    state.scale = scale
    state.offsetX = Math.round((vw - width * scale) / 2)
    state.offsetY = Math.round((vh - height * scale) / 2)
    host.style.transform = 'translate(' + state.offsetX + 'px,' + state.offsetY + 'px) scale(' + scale.toFixed(5) + ')'
  }

  window.addEventListener('resize', update)
  update()
  if (root) root.appendChild(host)

  return {
    el: host,
    state,
    update,
    /** 视口像素 → 设计空间像素 */
    toDesign(clientX, clientY) {
      return {
        x: (clientX - state.offsetX) / (state.scale || 1),
        y: (clientY - state.offsetY) / (state.scale || 1)
      }
    },
    dispose() {
      window.removeEventListener('resize', update)
      host.remove()
    }
  }
}

/** 读取主题语义色（Canvas 2D 动态换色用）。 */
export function readThemeToken(node, names, fallback) {
  if (typeof getComputedStyle !== 'function' || !node) return fallback
  const styles = getComputedStyle(node)
  for (const name of names) {
    const value = styles.getPropertyValue(name)
    if (value && value.trim()) return value.trim()
  }
  return fallback
}
