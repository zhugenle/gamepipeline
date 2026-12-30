/**
 * S05A · 精密矢量图标集 + 自绘字标（100% 内联 SVG · 零位图 · 零 Unicode 占位符）
 * --------------------------------------------------------------------------
 * 全部图标以 24x24 网格手工绘制，统一 currentColor 描边，由 CSS Token 着色；
 * 字标 ORBITAL OUTPOST 以 6x8 倒角方形字形在 6.4x8 网格上自绘，不依赖任何系统字体。
 */

const SVG_NS = 'http://www.w3.org/2000/svg'

const STROKE = 'fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"'

/** 图标主体（24x24 viewBox） */
const ICON_BODIES = {
  // Q · SPORE BURST —— 六边孢子囊 + 放射触须
  spore:
    '<g ' + STROKE + ' stroke-width="1.4">' +
    '<path d="M12 3.4 19.3 7.6v8.8L12 20.6 4.7 16.4V7.6z"/>' +
    '<path d="M12 7.6 15.8 9.8v4.4L12 16.4 8.2 14.2V9.8z"/>' +
    '<path d="M12 3.4v4.2M19.3 7.6l-3.5 2.2M19.3 16.4l-3.5-2.2M12 20.6v-4.2M4.7 16.4l3.5-2.2M4.7 7.6l3.5 2.2"/>' +
    '</g>',
  // E · RESONANCE —— 同心谐振弧
  resonance:
    '<circle cx="12" cy="12" r="1.9" fill="currentColor"/>' +
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<path d="M7.6 8.4a6.2 6.2 0 0 0 0 7.2M16.4 8.4a6.2 6.2 0 0 1 0 7.2"/>' +
    '<path d="M4.7 5.7a10.1 10.1 0 0 0 0 12.6M19.3 5.7a10.1 10.1 0 0 1 0 12.6"/>' +
    '</g>',
  // F · CUTTER —— 热能切割刃
  cutter:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<path d="M3.6 20.4 7.4 16.6"/>' +
    '<path d="M7.4 16.6l2.3-2.3 2.4 2.4-2.3 2.3z"/>' +
    '<path d="M9.7 14.3 20.4 3.6l-1.5 6.6-6.6 6.6z"/>' +
    '<path d="M12.9 11.1l3.6 3.6"/>' +
    '</g>',
  deploy:
    '<g ' + STROKE + ' stroke-width="2" stroke-linecap="square">' +
    '<path d="M4.8 5.2 11.6 12l-6.8 6.8"/><path d="M12.2 5.2 19 12l-6.8 6.8"/>' +
    '</g>',
  lock:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<rect x="5.4" y="10.4" width="13.2" height="9.8" rx="1.2"/>' +
    '<path d="M8.4 10.4V7.6a3.6 3.6 0 0 1 7.2 0v2.8"/>' +
    '</g>',
  check: '<path ' + STROKE + ' stroke-width="2" d="M4.6 12.6l4.9 4.9L19.4 6.6"/>',
  gear:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<circle cx="12" cy="12" r="3.1"/><circle cx="12" cy="12" r="7.1"/>' +
    '<path d="M12 2.6v2.4M12 19v2.4M2.6 12H5M19 12h2.4M5.3 5.3 7 7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7"/>' +
    '</g>',
  close: '<path ' + STROKE + ' stroke-width="1.9" stroke-linecap="square" d="M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/>',
  plus: '<path ' + STROKE + ' stroke-width="1.9" stroke-linecap="square" d="M12 5.2v13.6M5.2 12h13.6"/>',
  minus: '<path ' + STROKE + ' stroke-width="1.9" stroke-linecap="square" d="M5.2 12h13.6"/>',
  diamond: '<path ' + STROKE + ' stroke-width="1.6" d="M12 3.6 20.4 12 12 20.4 3.6 12z"/>',
  mouse:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<rect x="7.2" y="3.2" width="9.6" height="17.6" rx="4.8"/><path d="M12 7.2v3.6"/>' +
    '</g>',
  gamepad:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<rect x="2.6" y="7.4" width="18.8" height="10.2" rx="3.2"/>' +
    '<path d="M7.2 10.4v4.2M5.1 12.5h4.2"/><circle cx="15.6" cy="11.2" r="0.9" fill="currentColor"/><circle cx="18.2" cy="13.8" r="0.9" fill="currentColor"/>' +
    '</g>',
  hazard:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<path d="M12 3.8 20.8 19.6H3.2z"/><path d="M12 9.6v4.4M12 16.8v.3"/>' +
    '</g>',
  orbital:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<circle cx="12" cy="12" r="5.1"/>' +
    '<ellipse cx="12" cy="12" rx="10.2" ry="3.3" transform="rotate(-18 12 12)"/>' +
    '</g>',
  crawler:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<path d="M3.2 16.4h17.6M5.6 16.4v-3.1h12.8v3.1M8.6 13.3V9.6h6.8v3.7M10.6 9.6V6.6h2.8v3"/>' +
    '<circle cx="7.1" cy="18.6" r="1.4"/><circle cx="16.9" cy="18.6" r="1.4"/>' +
    '</g>',
  drone:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<path d="M3.8 9.4h16.4M6.8 9.4 12 14.6l5.2-5.2M3.8 6.4v3M20.2 6.4v3"/>' +
    '<circle cx="12" cy="16.6" r="2.6"/>' +
    '</g>',
  ammo: '<path ' + STROKE + ' stroke-width="1.5" d="M12 3.2 20.4 9.3l-3.2 9.9H6.8L3.6 9.3z"/>',
  arrowRight: '<path ' + STROKE + ' stroke-width="1.8" stroke-linecap="square" d="M4.2 12h15.2M13.6 6.4 19.8 12l-6.2 5.6"/>',
  abort:
    '<g ' + STROKE + ' stroke-width="1.8">' +
    '<path d="M12 3.8v8.4"/><path d="M7.1 7.3a7.1 7.1 0 1 0 9.8 0"/>' +
    '</g>',
  restart:
    '<g ' + STROKE + ' stroke-width="1.8">' +
    '<path d="M19.4 12.2a7.4 7.4 0 1 1-2.3-5.4"/><path d="M19.8 3.8v4.7h-4.7"/>' +
    '</g>',
  shield: '<path ' + STROKE + ' stroke-width="1.5" d="M12 3.2 19.4 6v6.2c0 4.3-3 7.3-7.4 8.6-4.4-1.3-7.4-4.3-7.4-8.6V6z"/>',
  coolant: '<path ' + STROKE + ' stroke-width="1.5" d="M12 3.4c3.4 4.2 5.4 7 5.4 9.9a5.4 5.4 0 0 1-10.8 0c0-2.9 2-5.7 5.4-9.9z"/>',
  engine:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<path d="M7.2 3.8h9.6v8.6l-2.4 3.2H9.6l-2.4-3.2z"/><path d="M9.8 15.6v4.6M14.2 15.6v4.6"/>' +
    '</g>',
  target:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<circle cx="12" cy="12" r="7.4"/><path d="M12 2.6v4.8M12 16.6v4.8M2.6 12h4.8M16.6 12h4.8"/>' +
    '</g>',
  protocol:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<path d="M6.2 3.4h8.9L19 7.3v13.3H6.2z"/><path d="M9 10.2h7M9 13.6h7M9 17h4.2"/>' +
    '</g>',
  armory:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<path d="M3.8 8.6h16.4v11.2H3.8z"/><path d="M3.8 8.6 7.4 5.2h9.2l3.6 3.4M9.6 12v4.4M14.4 12v4.4"/>' +
    '</g>',
  chevronDown: '<path ' + STROKE + ' stroke-width="1.9" stroke-linecap="square" d="M5.4 9.2 12 15.8l6.6-6.6"/>',
  chevronRight: '<path ' + STROKE + ' stroke-width="1.9" stroke-linecap="square" d="M9.2 5.4 15.8 12l-6.6 6.6"/>',
  wave:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<path d="M2.8 12c2-4.4 4-4.4 6 0s4 4.4 6 0 4-4.4 6.4 0"/>' +
    '</g>',
  hostile:
    '<g ' + STROKE + ' stroke-width="1.5">' +
    '<path d="M12 3.6 20.4 12 12 20.4 3.6 12z"/><path d="M12 8.4v3.8M12 15.4v.3"/>' +
    '</g>'
}

export const UI_ICON_NAMES = Object.keys(ICON_BODIES)

export function hasUiIcon(name) {
  return Object.prototype.hasOwnProperty.call(ICON_BODIES, name)
}

/**
 * 生成一个定尺寸内联 SVG 图标（显式 width/height，避免 0x0 失效媒体）。
 */
export function createSvgIcon(name, size = 16, className = '') {
  const body = ICON_BODIES[name] || ICON_BODIES.diamond
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  if (className) svg.setAttribute('class', className)
  svg.innerHTML = body
  return svg
}

// ---------------------------------------------------------------- 自绘字标
/** 6x8 倒角方形字形中心线（y 轴向下，1.3 为倒角量） */
const GLYPHS = {
  O: 'M1.3 0H4.7L6 1.3V6.7L4.7 8H1.3L0 6.7V1.3Z',
  R: 'M0 8V0H4.7L6 1.3V3.1L4.7 4.4H0M3.3 4.4L6 8',
  B: 'M0 0H4.7L6 1.3V2.9L5 4L6 5.1V6.7L4.7 8H0ZM0 4H5',
  I: 'M1.2 0H4.8M3 0V8M1.2 8H4.8',
  T: 'M0 0H6M3 0V8',
  A: 'M0 8V1.3L1.3 0H4.7L6 1.3V8M0 4.7H6',
  L: 'M0 0V8H6',
  U: 'M0 0V6.7L1.3 8H4.7L6 6.7V0',
  P: 'M0 8V0H4.7L6 1.3V3.3L4.7 4.6H0',
  S: 'M6 1.3L4.7 0H1.3L0 1.3V2.9L1.3 4H4.7L6 5.1V6.7L4.7 8H1.3L0 6.7',
  N: 'M0 8V0L6 8V0'
}

const GLYPH_ADVANCE = 8.4
const WORD_GAP = 5.2
const GLYPH_STROKE = 1.9

/**
 * 生成 ORBITAL OUTPOST 自绘字标 SVG（viewBox 约 -1 -1 120 10）。
 */
export function createWordmark(text = 'ORBITAL OUTPOST', className = 'fps-wordmark') {
  const svg = document.createElementNS(SVG_NS, 'svg')
  let cursor = 0
  const parts = []
  for (const word of String(text).toUpperCase().split(/\s+/)) {
    for (const ch of word) {
      const d = GLYPHS[ch]
      if (d) parts.push('<path transform="translate(' + cursor.toFixed(2) + ' 0)" d="' + d + '"/>')
      cursor += GLYPH_ADVANCE
    }
    cursor += WORD_GAP - (GLYPH_ADVANCE - 6)
  }
  const width = cursor - WORD_GAP + (GLYPH_ADVANCE - 6)
  svg.setAttribute('viewBox', '-1 -1 ' + (width + 2).toFixed(2) + ' 10')
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', String(text).toUpperCase())
  if (className) svg.setAttribute('class', className)
  svg.innerHTML =
    '<g fill="none" stroke="currentColor" stroke-width="' + GLYPH_STROKE + '" stroke-linejoin="miter" stroke-linecap="butt">' +
    parts.join('') +
    '</g>'
  return svg
}
