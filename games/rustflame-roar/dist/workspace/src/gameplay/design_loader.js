/**
 * Single-Source S01 Design Loader (`src/gameplay/design_loader.js`)
 *
 * Loads `design/world_story.json` and `design/controls_onboarding.json` at runtime
 * with graceful fallback so S05A UI and S06 Narrative Director stay 100% aligned
 * with S01 Pillar 1 (Experience & Narrative Core) without hardcoded copy duplication.
 */

export function extractReadableText(val) {
  if (!val) return ''
  if (typeof val === 'string') return val.trim()
  if (typeof val === 'object' && !Array.isArray(val)) {
    return Object.values(val)
      .filter(v => typeof v === 'string' && v.trim())
      .join(' · ')
      .trim()
  }
  return ''
}

export function normalizeCommsPortraits(raw) {
  if (!raw) return new Map()
  const out = new Map()
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const id = String(item.id || item.portrait || item.speaker || '').trim()
      if (!id) continue
      out.set(id, {
        id,
        speaker: item.speaker || item.name || id,
        color: item.color || item.color_hex || '#00D4FF',
        channel: item.channel || 'TACTICAL',
        role: item.role || (/劫持|hijack|boss|villain/i.test(`${item.channel || ''} ${item.speaker || ''}`) ? 'villain_hijack' : 'ally'),
        emblem: item.emblem || item.portrait || 'comms'
      })
    }
  } else if (typeof raw === 'object') {
    for (const [id, item] of Object.entries(raw)) {
      if (!item || typeof item !== 'object') continue
      out.set(id, {
        id,
        speaker: item.speaker || item.name || id,
        color: item.color || item.color_hex || '#00D4FF',
        channel: item.channel || 'TACTICAL',
        role: item.role || (/劫持|hijack|boss|villain/i.test(`${item.channel || ''} ${item.name || ''}`) ? 'villain_hijack' : 'ally'),
        emblem: item.emblem || item.portrait || id
      })
    }
  }
  return out
}

async function fetchJsonOptional(urls) {
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: 'no-cache' })
      if (!res.ok) continue
      return await res.json()
    } catch {
      // try next relative candidate (works in both workspace/ and standalone dist/)
    }
  }
  return null
}

function isNonEmptyEntry(item) {
  if (typeof item === 'string') return item.trim().length > 0
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false
  return Object.values(item).some(v => {
    if (typeof v === 'string') return v.trim().length > 0
    if (Array.isArray(v)) return v.some(el => isNonEmptyEntry(el) || (typeof el === 'number' && Number.isFinite(el)))
    if (v && typeof v === 'object') return Object.keys(v).length > 0
    return v !== null && v !== undefined && v !== false
  })
}

function firstNonEmptyArray(candidates) {
  for (const list of candidates) {
    if (!Array.isArray(list)) continue
    const filtered = list.filter(isNonEmptyEntry)
    if (filtered.length > 0) return filtered
  }
  return []
}

function normalizeKeybindings(controlsOnboarding) {
  if (!controlsOnboarding || typeof controlsOnboarding !== 'object') return []
  if (Array.isArray(controlsOnboarding.keybindings)) {
    const filtered = controlsOnboarding.keybindings.filter(isNonEmptyEntry)
    if (filtered.length > 0) return filtered
  }
  const rawControls = controlsOnboarding.controls
  if (Array.isArray(rawControls)) {
    return rawControls.filter(isNonEmptyEntry)
  }
  if (rawControls && typeof rawControls === 'object') {
    return Object.entries(rawControls)
      .filter(([action, key]) => {
        if (!String(action || '').trim()) return false
        if (Array.isArray(key)) return key.some(k => String(k ?? '').trim().length > 0)
        return key !== null && key !== undefined && String(key).trim().length > 0
      })
      .map(([action, key]) => ({
        action,
        keys: Array.isArray(key) ? key : [String(key)],
        label: action
      }))
  }
  return []
}

/**
 * Pure normalizer aligning runtime consumption with every S01 schema alias accepted by
 * `validate-design.mjs` and `gates.mjs`.
 */
export function normalizeDesignBundle(worldStoryRaw, controlsRaw, fallbacks = {}) {
  const worldStory = worldStoryRaw || fallbacks.worldStory || {}
  const controlsOnboarding = controlsRaw || fallbacks.controlsOnboarding || {}
  const delivery = worldStory.in_game_delivery || {}
  const flow = controlsOnboarding.onboarding_flow || null
  const legacyFlow = controlsOnboarding.onboarding || null
  const uiGuide = controlsOnboarding.ui_guidance_mode || null
  const legacyUiGuide = controlsOnboarding.player_guidance || null

  return {
    worldStory,
    controlsOnboarding,
    loadingDossier: extractReadableText(delivery.loading_dossier),
    menuBriefing: extractReadableText(delivery.menu_briefing),
    openingSequence: delivery.opening_sequence || worldStory.opening_sequence || null,
    commsPortraits: normalizeCommsPortraits(delivery.comms_portraits || worldStory.comms_portraits),
    bossTitleCard:
      delivery.boss_title_card ||
      delivery.setpieces?.boss_intro?.boss_title_card ||
      delivery.boss_intro?.boss_title_card ||
      null,
    bossIntro: delivery.setpieces?.boss_intro || delivery.boss_intro || delivery.boss_title_card || null,
    victoryEpilogue: delivery.victory_epilogue_scene || delivery.setpieces?.victory_epilogue || null,
    narrativeBeats: firstNonEmptyArray([
      delivery.narrative_beats,
      delivery.tactical_radio_beats,
      worldStory.narrative_beats,
      worldStory.tactical_radio_beats
    ]),
    endings: {
      victory: extractReadableText(worldStory.story_arc?.endings?.victory),
      defeat: extractReadableText(worldStory.story_arc?.endings?.defeat)
    },
    keybindings: normalizeKeybindings(controlsOnboarding),
    guidedBeats: firstNonEmptyArray([
      flow?.guided_beats,
      flow?.steps,
      flow?.hints,
      legacyFlow?.guided_beats,
      legacyFlow?.steps,
      legacyFlow?.hints,
      controlsOnboarding.guided_beats,
      controlsOnboarding.steps,
      controlsOnboarding.hints
    ]),
    hudLegendItems: firstNonEmptyArray([
      uiGuide?.hud_legend_items,
      uiGuide?.items,
      legacyUiGuide?.hud_legend_items,
      legacyUiGuide?.items
    ])
  }
}

/**
 * Fetches Pillar 1 S01 narrative & onboarding contracts with safe fallbacks.
 */
export async function loadProjectDesignBundle(fallbacks = {}) {
  const base = ((typeof window !== 'undefined' && window.__FPS_ASSET_BASE__) || '..').replace(/\/+$/, '')
  const candidateUrls = rel => {
    const primary = `${base}/${rel}`
    const fallbacksList = [primary, `./${rel}`, `../${rel}`]
    return [...new Set(fallbacksList)]
  }
  const [worldStoryRaw, controlsRaw] = await Promise.all([
    fetchJsonOptional(candidateUrls('design/world_story.json')),
    fetchJsonOptional(candidateUrls('design/controls_onboarding.json'))
  ])

  return normalizeDesignBundle(worldStoryRaw, controlsRaw, fallbacks)
}
