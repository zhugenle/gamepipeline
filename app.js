const state = {
  brand: null,
  games: [],
  activeSlug: null,
  activeFilter: 'ALL',
  searchQuery: '',
  heroVideoEnabled: true,
  heroMuted: true,
  dossierSlug: null,
  dossierTab: 'arsenal',
  dossierMediaIdx: 0,
  playingSlug: null
}

const el = {
  brandName: document.getElementById('brand-name'),
  brandSub: document.getElementById('brand-sub'),
  scopeLabel: document.getElementById('scope-label'),
  scopeCount: document.getElementById('scope-count'),
  scopePill: document.getElementById('scope-pill'),
  searchInput: document.getElementById('search-input'),
  btnRandomPlay: document.getElementById('btn-random-play'),

  heroPoster: document.getElementById('hero-poster'),
  heroVideo: document.getElementById('hero-video'),
  heroCopy: document.getElementById('hero-copy'),
  heroBadges: document.getElementById('hero-badges'),
  heroTitle: document.getElementById('hero-title'),
  heroSubtitle: document.getElementById('hero-subtitle'),
  heroPitch: document.getElementById('hero-pitch'),
  heroTelemetry: document.getElementById('hero-telemetry'),
  heroBtnPlay: document.getElementById('hero-btn-play'),
  heroBtnNewtab: document.getElementById('hero-btn-newtab'),
  heroBtnDossier: document.getElementById('hero-btn-dossier'),
  heroVideoControls: document.getElementById('hero-video-controls'),
  heroToggleVideo: document.getElementById('hero-toggle-video'),
  heroVideoState: document.getElementById('hero-video-state'),
  heroToggleMute: document.getElementById('hero-toggle-mute'),
  heroMuteState: document.getElementById('hero-mute-state'),
  heroRail: document.getElementById('hero-rail'),
  heroRailIndex: document.getElementById('hero-rail-index'),

  filterBar: document.getElementById('filter-bar'),
  gamesGrid: document.getElementById('games-grid'),
  emptyState: document.getElementById('empty-state'),
  btnResetFilter: document.getElementById('btn-reset-filter'),

  dossierOverlay: document.getElementById('dossier-overlay'),
  dossierClose: document.getElementById('dossier-close'),
  dossierStage: document.getElementById('dossier-stage'),
  dossierThumbs: document.getElementById('dossier-thumbs'),
  dossierBadges: document.getElementById('dossier-badges'),
  dossierTitle: document.getElementById('dossier-title'),
  dossierTitleEn: document.getElementById('dossier-title-en'),
  dossierPitch: document.getElementById('dossier-pitch'),
  dossierPanel: document.getElementById('dossier-panel'),
  dossierBtnPlay: document.getElementById('dossier-btn-play'),
  dossierBtnNewtab: document.getElementById('dossier-btn-newtab'),

  lightbox: document.getElementById('lightbox'),
  lightboxClose: document.getElementById('lightbox-close'),
  lightboxImg: document.getElementById('lightbox-img'),
  lightboxCaption: document.getElementById('lightbox-caption'),

  playStage: document.getElementById('play-stage'),
  playDock: document.getElementById('play-dock'),
  playBtnExit: document.getElementById('play-btn-exit'),
  playGameSelect: document.getElementById('play-game-select'),
  playBtnControls: document.getElementById('play-btn-controls'),
  playBtnReload: document.getElementById('play-btn-reload'),
  playBtnFullscreen: document.getElementById('play-btn-fullscreen'),
  playBtnNewtab: document.getElementById('play-btn-newtab'),
  playBtnCollapse: document.getElementById('play-btn-collapse'),
  playDockReveal: document.getElementById('play-dock-reveal'),
  playRevealLabel: document.getElementById('play-reveal-label'),
  playFrameHost: document.getElementById('play-frame-host'),
  playLoading: document.getElementById('play-loading'),
  playLoadingTitle: document.getElementById('play-loading-title'),
  playControlsDrawer: document.getElementById('play-controls-drawer'),
  drawerGameTitle: document.getElementById('drawer-game-title'),
  drawerBody: document.getElementById('drawer-body'),
  drawerClose: document.getElementById('drawer-close')
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatBossDisplay(rawName) {
  const cleaned = String(rawName || '').replace(/\s*Boss\s*/gi, '').replace(/\s+/g, ' ').trim()
  if (!cleaned) return ''
  return cleaned.includes('「') ? cleaned : `「${cleaned}」`
}

function getGame(slug) {
  return state.games.find(g => g.slug === slug) || null
}

function applyThemePalette(game) {
  if (!game) return
  const root = document.documentElement.style
  root.setProperty('--accent', game.accent || '#ff7b29')
  root.setProperty('--accent-soft', game.accentSoft || game.accent || '#ffb35c')
  root.setProperty('--secondary', game.secondary || '#3fd4ff')
}

function setHeroVideoForGame(game) {
  const video = el.heroVideo
  video.classList.remove('is-ready')
  video.pause()

  if (!game?.media?.trailerVideo || !state.heroVideoEnabled || state.playingSlug || state.dossierSlug) {
    video.removeAttribute('src')
    video.load()
    el.heroVideoState.textContent = state.heroVideoEnabled ? '已暂挂预告' : '预告已暂停'
    return
  }

  video.muted = state.heroMuted
  el.heroMuteState.textContent = state.heroMuted ? '静音' : '原声开启'
  el.heroVideoState.textContent = '实机预告播放中'

  const targetSrc = game.media.trailerVideo
  if (video.getAttribute('src') !== targetSrc) {
    video.src = targetSrc
    video.load()
  }
  const playPromise = video.play()
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch(() => {
      // Autoplay fallback: stay cleanly on high-res hero screenshot
      video.classList.remove('is-ready')
    })
  }
}

function renderHero(slug) {
  const game = getGame(slug) || state.games[0]
  if (!game) return
  state.activeSlug = game.slug
  applyThemePalette(game)

  const idx = state.games.findIndex(g => g.slug === game.slug)
  el.heroRailIndex.textContent = `${String(idx + 1).padStart(2, '0')} / ${String(state.games.length).padStart(2, '0')}`

  el.heroPoster.src = game.media.heroThumb || game.media.heroImage || ''
  el.heroPoster.alt = game.fullTitle

  // Retrigger smooth foreground entrance animation
  el.heroCopy.style.animation = 'none'
  void el.heroCopy.offsetWidth
  el.heroCopy.style.animation = ''

  const badges = [
    `<span class="pill pill-accent">${esc(game.groupLabel)}全栈合成</span>`,
    `<span class="pill">${esc(game.genreTag)}</span>`,
    `<span class="pill pill-mono">WEBGL2 实机</span>`
  ]
  if (game.qa?.p95Ms) {
    badges.push(`<span class="pill pill-mono">实测 P95 ${esc(game.qa.p95Ms)}ms</span>`)
  }
  el.heroBadges.innerHTML = badges.join('')

  el.heroTitle.textContent = game.titleCn
  el.heroSubtitle.textContent = game.titleEn
  el.heroPitch.textContent = game.pitch

  const telemetry = [
    `<span class="telemetry-item"><strong>${game.weapons.length}</strong> 款特色武装</span>`,
    `<span class="telemetry-item"><strong>${game.enemies.length}</strong> 类敌军${game.bossName ? ` · 首领 ${esc(formatBossDisplay(game.bossName))}` : ''}</span>`,
    `<span class="telemetry-item">技术栈 <strong>${esc(game.techStack.llm)} × ${esc(game.techStack.concept)} × ${esc(game.techStack.model3d)}</strong></span>`
  ]
  el.heroTelemetry.innerHTML = telemetry.join('')

  el.heroBtnPlay.onclick = () => launchGame(game.slug)
  el.heroBtnNewtab.href = game.playUrl
  el.heroBtnDossier.onclick = () => openDossier(game.slug)

  el.heroVideoControls.classList.toggle('hidden', !game.media.trailerVideo)
  setHeroVideoForGame(game)

  // Highlight active rail card
  for (const btn of el.heroRail.querySelectorAll('.rail-card')) {
    const isAct = btn.dataset.slug === game.slug
    btn.classList.toggle('active', isAct)
    btn.setAttribute('aria-selected', isAct ? 'true' : 'false')
  }
}

function renderHeroRail() {
  el.heroRail.innerHTML = state.games.map(g => `
    <button
      class="rail-card ${g.slug === state.activeSlug ? 'active' : ''}"
      type="button"
      role="tab"
      data-slug="${esc(g.slug)}"
      style="--card-accent:${esc(g.accent)}"
      aria-selected="${g.slug === state.activeSlug ? 'true' : 'false'}"
    >
      <img src="${esc(g.media.coverThumb || g.media.cover || '')}" alt="${esc(g.titleCn)}" loading="eager" decoding="async" />
      <div class="rail-card-overlay">
        <span class="rail-card-title">${esc(g.titleCn)}</span>
        <span class="rail-card-sub">${esc(g.genreTag)} · ${esc(g.techStack.llm)}</span>
      </div>
    </button>
  `).join('')

  el.heroRail.querySelectorAll('.rail-card').forEach(btn => {
    btn.addEventListener('click', () => renderHero(btn.dataset.slug))
  })
}

function renderFilters() {
  const counts = new Map()
  for (const g of state.games) {
    counts.set(g.genreTag, (counts.get(g.genreTag) || 0) + 1)
  }
  const tags = ['ALL', ...counts.keys()]
  el.filterBar.innerHTML = tags.map(tag => {
    const label = tag === 'ALL' ? `全部 (${state.games.length})` : `${tag} (${counts.get(tag)})`
    return `<button class="filter-chip ${state.activeFilter === tag ? 'active' : ''}" type="button" data-filter="${esc(tag)}">${esc(label)}</button>`
  }).join('')

  el.filterBar.querySelectorAll('.filter-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      state.activeFilter = btn.dataset.filter
      renderFilters()
      renderGrid()
    })
  })
}

function getFilteredGames() {
  const q = state.searchQuery.trim().toLowerCase()
  return state.games.filter(g => {
    if (state.activeFilter !== 'ALL' && g.genreTag !== state.activeFilter) return false
    if (!q) return true
    const haystack = [
      g.titleCn,
      g.titleEn,
      g.genreTag,
      g.pitch,
      g.description,
      g.bossName || '',
      ...g.weapons.map(w => w.name),
      ...g.enemies.map(e => e.name),
      ...g.techStack.badges
    ].join(' ').toLowerCase()
    return haystack.includes(q)
  })
}

function attachCardHoverPreview(card, game) {
  if (!game.media.trailerVideo) return
  const mediaBox = card.querySelector('.card-media')
  const previewBadge = card.querySelector('.card-preview-badge')
  let hoverTimer = null
  let videoEl = null

  const stopPreview = () => {
    if (hoverTimer) {
      clearTimeout(hoverTimer)
      hoverTimer = null
    }
    if (videoEl) {
      videoEl.pause()
      videoEl.removeAttribute('src')
      videoEl.load()
      videoEl.remove()
      videoEl = null
    }
    if (previewBadge) previewBadge.textContent = '悬停预览实机'
  }

  mediaBox.addEventListener('mouseenter', () => {
    if (state.playingSlug || state.dossierSlug) return
    hoverTimer = setTimeout(() => {
      videoEl = document.createElement('video')
      videoEl.muted = true
      videoEl.loop = true
      videoEl.playsInline = true
      videoEl.preload = 'metadata'
      videoEl.src = game.media.trailerVideo
      videoEl.addEventListener('playing', () => {
        videoEl?.classList.add('is-playing')
        if (previewBadge) previewBadge.textContent = 'LIVE 实机片段'
      })
      mediaBox.insertBefore(videoEl, mediaBox.querySelector('.card-media-scrim'))
      videoEl.play().catch(() => stopPreview())
    }, 240)
  })

  mediaBox.addEventListener('mouseleave', stopPreview)
}

function buildGridCards() {
  el.gamesGrid.innerHTML = ''
  for (const g of state.games) {
    const card = document.createElement('article')
    card.className = 'game-card'
    card.dataset.slug = g.slug
    card.style.setProperty('--card-accent', g.accent)
    card.innerHTML = `
      <div class="card-media" data-action="play" title="点击立即试玩《${esc(g.titleCn)}》">
        <img src="${esc(g.media.coverThumb || g.media.cover || '')}" alt="${esc(g.titleCn)}" loading="eager" decoding="async" />
        <div class="card-media-scrim"></div>
        <div class="card-top-tags">
          <span class="card-tag card-tag-accent">${esc(g.genreTag)}</span>
          <span class="card-tag">${esc(g.groupLabel)} · S07</span>
        </div>
        <span class="card-play-fab" aria-hidden="true">
          <svg viewBox="0 0 20 20" fill="currentColor"><polygon points="5.5,3.5 16.5,10 5.5,16.5" /></svg>
        </span>
        ${g.media.trailerVideo ? '<span class="card-preview-badge">悬停预览实机</span>' : ''}
      </div>
      <div class="card-body">
        <div class="card-title-row">
          <h3 class="card-title">${esc(g.titleCn)}</h3>
          <span class="card-en">${esc(g.titleEn)}</span>
        </div>
        <p class="card-pitch">${esc(g.pitch)}</p>
        <div class="card-meta-chips">
          <span class="mini-chip">${esc(g.techStack.llm)}</span>
          <span class="mini-chip">${esc(g.techStack.concept)}</span>
          <span class="mini-chip">${g.weapons.length} 武装 · ${g.enemies.length} 敌军</span>
          ${g.qa?.p95Ms ? `<span class="mini-chip">P95 ${esc(g.qa.p95Ms)}ms</span>` : ''}
        </div>
        <div class="card-actions">
          <button class="card-btn-play" type="button" data-action="play">
            <svg viewBox="0 0 20 20" fill="currentColor"><polygon points="5.5,3.5 16.5,10 5.5,16.5" /></svg>
            <span>立即试玩</span>
          </button>
          <button class="card-btn-info" type="button" data-action="dossier">档案画廊</button>
          <a class="card-btn-ext" href="${esc(g.playUrl)}" target="_blank" rel="noopener" title="在独立新窗口中运行">
            <svg viewBox="0 0 20 20" fill="none" width="15" height="15">
              <path d="M11 4h5v5m0-5-7 7M8.5 5.5H5a1.5 1.5 0 0 0-1.5 1.5v8A1.5 1.5 0 0 0 5 16.5h8a1.5 1.5 0 0 0 1.5-1.5v-3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </a>
        </div>
      </div>
    `

    card.querySelectorAll('[data-action="play"]').forEach(node => {
      node.addEventListener('click', () => launchGame(g.slug))
    })
    card.querySelector('[data-action="dossier"]')?.addEventListener('click', () => openDossier(g.slug))
    attachCardHoverPreview(card, g)
    el.gamesGrid.appendChild(card)
  }
}

function renderGrid() {
  if (!el.gamesGrid.children.length && state.games.length) {
    buildGridCards()
  }
  const visibleSlugs = new Set(getFilteredGames().map(g => g.slug))
  el.emptyState.classList.toggle('hidden', visibleSlugs.size > 0)
  for (const card of el.gamesGrid.querySelectorAll('.game-card')) {
    card.classList.toggle('hidden', !visibleSlugs.has(card.dataset.slug))
  }
}

/* ==================== Game Dossier Modal ==================== */

function buildDossierMediaItems(game) {
  const items = []
  if (game.media.trailerVideo) {
    items.push({
      type: 'video',
      label: '实机宣传片',
      url: game.media.trailerVideo,
      thumbUrl: game.media.coverThumb || game.media.cover
    })
  }
  for (const img of game.media.gallery || []) {
    items.push({
      type: 'image',
      label: img.label,
      url: img.url,
      thumbUrl: img.thumbUrl
    })
  }
  return items
}

function renderDossierStage(game, items) {
  const item = items[state.dossierMediaIdx] || items[0]
  if (!item) {
    el.dossierStage.innerHTML = ''
    return
  }
  if (item.type === 'video') {
    el.dossierStage.innerHTML = `
      <video controls autoplay muted playsinline poster="${esc(item.thumbUrl || '')}" src="${esc(item.url)}"></video>
    `
  } else {
    el.dossierStage.innerHTML = `
      <img src="${esc(item.url)}" alt="${esc(game.titleCn)} - ${esc(item.label)}" />
      <div class="dossier-stage-caption">${esc(item.label)} · 点击放大原图</div>
    `
    el.dossierStage.querySelector('img')?.addEventListener('click', () => {
      openLightbox(item.url, `${game.titleCn} · ${item.label}`)
    })
  }

  el.dossierThumbs.innerHTML = items.map((it, i) => `
    <button class="dthumb ${i === state.dossierMediaIdx ? 'active' : ''}" type="button" data-idx="${i}">
      <img src="${esc(it.thumbUrl || it.url)}" alt="${esc(it.label)}" loading="lazy" />
      <span>${it.type === 'video' ? '▶ ' : ''}${esc(it.label)}</span>
    </button>
  `).join('')

  el.dossierThumbs.querySelectorAll('.dthumb').forEach(btn => {
    btn.addEventListener('click', () => {
      state.dossierMediaIdx = Number(btn.dataset.idx)
      renderDossierStage(game, items)
    })
  })
}

function renderKeybindsHtml(controls) {
  return `
    <div class="keybind-grid">
      ${(controls || []).map(c => `
        <div class="keybind-row">
          <div class="keybind-keys">${(c.keys || []).map(k => `<kbd>${esc(k)}</kbd>`).join('')}</div>
          <div class="keybind-label">
            ${esc(c.label)}
            ${c.description ? `<small>${esc(c.description)}</small>` : ''}
          </div>
        </div>
      `).join('')}
    </div>
  `
}

function renderDossierTab(game) {
  document.querySelectorAll('.dtab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.dtab === state.dossierTab)
  })

  if (state.dossierTab === 'arsenal') {
    const settingHtml = game.setting
      ? `<div class="intel-card"><div class="intel-card-head"><strong>战场空间与氛围</strong><span class="intel-slot">WORLD</span></div><p>${esc(game.setting)}</p></div>`
      : ''
    const weaponsHtml = game.weapons.map(w => `
      <div class="intel-card">
        <div class="intel-card-head">
          <strong>${esc(w.name)}</strong>
          <span class="intel-slot">槽位 ${esc(w.slot)}</span>
        </div>
        ${w.role ? `<p>${esc(w.role)}</p>` : ''}
        ${w.special ? `<p>特性：${esc(w.special)}</p>` : ''}
      </div>
    `).join('')
    el.dossierPanel.innerHTML = `<div class="intel-list">${settingHtml}${weaponsHtml}</div>`
    return
  }

  if (state.dossierTab === 'enemies') {
    el.dossierPanel.innerHTML = `
      <div class="intel-list">
        ${game.enemies.map(e => `
          <div class="intel-card ${e.isBoss ? 'is-boss' : ''}">
            <div class="intel-card-head">
              <strong>${esc(e.name)}</strong>
              <span class="intel-slot">${e.isBoss ? 'BOSS 首领' : '敌方单位'}</span>
            </div>
            ${e.role ? `<p>${esc(e.role)}</p>` : ''}
          </div>
        `).join('')}
      </div>
    `
    return
  }

  if (state.dossierTab === 'controls') {
    el.dossierPanel.innerHTML = renderKeybindsHtml(game.controls)
    return
  }

  if (state.dossierTab === 'tech') {
    el.dossierPanel.innerHTML = `
      <div class="intel-list">
        <div class="intel-card">
          <div class="intel-card-head"><strong>策划与主程序模型</strong><span class="intel-slot">LLM</span></div>
          <p>${esc(game.techStack.llm)}（纯国产模型全流程合成）</p>
        </div>
        <div class="intel-card">
          <div class="intel-card-head"><strong>概念视觉与原画模型</strong><span class="intel-slot">CONCEPT</span></div>
          <p>${esc(game.techStack.concept)}</p>
        </div>
        <div class="intel-card">
          <div class="intel-card-head"><strong>核心 3D 资产合成</strong><span class="intel-slot">3D ASSET</span></div>
          <p>${esc(game.techStack.model3d)} + Blender 程序化精修管线</p>
        </div>
        <div class="intel-card">
          <div class="intel-card-head"><strong>实时渲染与验收状态</strong><span class="intel-slot">WEBGL2</span></div>
          <p>${esc(game.techStack.renderArch)} · S07 独立离线封装通过${game.qa?.p95Ms ? ` · 真机实测 P95 ${esc(game.qa.p95Ms)}ms` : ''}</p>
        </div>
      </div>
    `
  }
}

function openDossier(slug, { pushHash = true } = {}) {
  const game = getGame(slug)
  if (!game) return
  state.dossierSlug = game.slug
  state.dossierTab = 'arsenal'
  state.dossierMediaIdx = 0
  applyThemePalette(game)

  // Pause hero background video while dossier modal is open
  el.heroVideo.pause()

  el.dossierBadges.innerHTML = [
    `<span class="pill pill-accent">${esc(game.groupLabel)}</span>`,
    `<span class="pill">${esc(game.genreTag)}</span>`,
    `<span class="pill pill-mono">${esc(game.badge)}</span>`
  ].join('')
  el.dossierTitle.textContent = game.titleCn
  el.dossierTitleEn.textContent = game.titleEn
  el.dossierPitch.textContent = game.description || game.pitch
  el.dossierBtnPlay.onclick = () => {
    closeDossier({ restoreHeroVideo: false, pushHash: false })
    launchGame(game.slug)
  }
  el.dossierBtnNewtab.href = game.playUrl

  const mediaItems = buildDossierMediaItems(game)
  renderDossierStage(game, mediaItems)
  renderDossierTab(game)

  el.dossierOverlay.classList.remove('hidden')
  document.documentElement.classList.add('modal-open')
  document.body.classList.add('modal-open')
  if (pushHash) history.replaceState(null, '', `#game/${encodeURIComponent(game.slug)}`)
}

function closeDossier({ restoreHeroVideo = true, pushHash = true } = {}) {
  if (!state.dossierSlug) return
  state.dossierSlug = null
  const vid = el.dossierStage.querySelector('video')
  if (vid) {
    vid.pause()
    vid.removeAttribute('src')
    vid.load()
  }
  el.dossierStage.innerHTML = ''
  el.dossierOverlay.classList.add('hidden')
  document.documentElement.classList.remove('modal-open')
  document.body.classList.remove('modal-open')
  if (pushHash && !state.playingSlug) history.replaceState(null, '', '#home')
  if (restoreHeroVideo && !state.playingSlug) {
    setHeroVideoForGame(getGame(state.activeSlug))
  }
}

function openLightbox(url, caption) {
  el.lightboxImg.src = url
  el.lightboxCaption.textContent = caption || ''
  el.lightbox.classList.remove('hidden')
}

function closeLightbox() {
  el.lightbox.classList.add('hidden')
  el.lightboxImg.removeAttribute('src')
}

/* ==================== Embedded Play Stage ==================== */

function destroyActiveGameIframe() {
  const existing = el.playFrameHost.querySelector('iframe')
  if (existing) {
    try { existing.src = 'about:blank' } catch {}
    existing.remove()
  }
}

function mountGameIframe(game) {
  destroyActiveGameIframe()
  el.playLoading.classList.remove('fade-out')
  el.playLoadingTitle.textContent = `正在启动《${game.titleCn}》WebGL2 实机引擎...`

  const iframe = document.createElement('iframe')
  iframe.title = `${game.titleCn} 实机试玩`
  iframe.setAttribute('allow', 'autoplay; fullscreen; pointer-lock; gamepad; clipboard-read; clipboard-write')
  iframe.allowFullscreen = true
  iframe.src = game.playUrl

  const finishLoading = () => {
    el.playLoading.classList.add('fade-out')
    try { iframe.focus() } catch {}
  }

  iframe.addEventListener('load', () => {
    setTimeout(finishLoading, 280)
  }, { once: true })

  el.playFrameHost.appendChild(iframe)
}

function setDockCollapsed(collapsed) {
  el.playStage.classList.toggle('dock-collapsed', collapsed)
  el.playDockReveal.classList.toggle('hidden', !collapsed)
}

function launchGame(slug, { pushHash = true } = {}) {
  const game = getGame(slug)
  if (!game) return

  if (state.dossierSlug) closeDossier({ restoreHeroVideo: false, pushHash: false })
  state.playingSlug = game.slug
  applyThemePalette(game)

  // Pause hero video completely to save CPU/GPU decoding during WebGL2 gameplay
  el.heroVideo.pause()
  el.heroVideo.removeAttribute('src')
  el.heroVideo.load()

  el.playGameSelect.innerHTML = state.games.map(g =>
    `<option value="${esc(g.slug)}" ${g.slug === game.slug ? 'selected' : ''}>${esc(g.titleCn)} · ${esc(g.genreTag)}</option>`
  ).join('')
  el.playBtnNewtab.href = game.playUrl
  el.playRevealLabel.textContent = `${game.titleCn} · 控制台`
  el.drawerGameTitle.textContent = `${game.titleCn} · 操作键位`
  el.drawerBody.innerHTML = renderKeybindsHtml(game.controls)
  el.playControlsDrawer.classList.add('hidden')
  setDockCollapsed(false)

  el.playStage.classList.remove('hidden')
  document.documentElement.classList.add('playing-mode')
  document.body.classList.add('playing-mode')
  if (pushHash) history.replaceState(null, '', `#play/${encodeURIComponent(game.slug)}`)

  mountGameIframe(game)
}

function exitPlayStage({ pushHash = true } = {}) {
  if (!state.playingSlug) return
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {})
  }
  destroyActiveGameIframe()
  state.playingSlug = null
  el.playControlsDrawer.classList.add('hidden')
  el.playStage.classList.add('hidden')
  document.documentElement.classList.remove('playing-mode')
  document.body.classList.remove('playing-mode')
  if (pushHash) history.replaceState(null, '', '#home')
  setHeroVideoForGame(getGame(state.activeSlug))
}

/* ==================== Event Bindings & Bootstrap ==================== */

function bindEvents() {
  el.heroVideo.addEventListener('playing', () => {
    el.heroVideo.classList.add('is-ready')
  })

  el.heroToggleVideo.addEventListener('click', () => {
    state.heroVideoEnabled = !state.heroVideoEnabled
    setHeroVideoForGame(getGame(state.activeSlug))
  })

  el.heroToggleMute.addEventListener('click', () => {
    state.heroMuted = !state.heroMuted
    el.heroVideo.muted = state.heroMuted
    el.heroMuteState.textContent = state.heroMuted ? '静音' : '原声开启'
  })

  el.searchInput.addEventListener('input', () => {
    state.searchQuery = el.searchInput.value
    renderGrid()
  })

  el.btnResetFilter.addEventListener('click', () => {
    state.activeFilter = 'ALL'
    state.searchQuery = ''
    el.searchInput.value = ''
    renderFilters()
    renderGrid()
  })

  el.btnRandomPlay.addEventListener('click', () => {
    if (!state.games.length) return
    const pick = state.games[Math.floor(Math.random() * state.games.length)]
    launchGame(pick.slug)
  })

  document.getElementById('brand-home')?.addEventListener('click', e => {
    e.preventDefault()
    if (state.playingSlug) exitPlayStage()
    if (state.dossierSlug) closeDossier()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  })

  // Dossier modal events
  el.dossierClose.addEventListener('click', () => closeDossier())
  el.dossierOverlay.querySelectorAll('[data-close-dossier]').forEach(n => {
    n.addEventListener('click', () => closeDossier())
  })
  document.querySelectorAll('.dtab').forEach(btn => {
    btn.addEventListener('click', () => {
      state.dossierTab = btn.dataset.dtab
      const g = getGame(state.dossierSlug)
      if (g) renderDossierTab(g)
    })
  })

  // Lightbox events
  el.lightboxClose.addEventListener('click', closeLightbox)
  el.lightbox.addEventListener('click', e => {
    if (e.target === el.lightbox) closeLightbox()
  })

  // Play stage events
  el.playBtnExit.addEventListener('click', () => exitPlayStage())
  el.playGameSelect.addEventListener('change', () => {
    const nextSlug = el.playGameSelect.value
    if (nextSlug && nextSlug !== state.playingSlug) {
      launchGame(nextSlug)
    }
  })
  el.playBtnControls.addEventListener('click', () => {
    el.playControlsDrawer.classList.toggle('hidden')
  })
  el.drawerClose.addEventListener('click', () => {
    el.playControlsDrawer.classList.add('hidden')
  })
  el.playBtnReload.addEventListener('click', () => {
    const g = getGame(state.playingSlug)
    if (g) mountGameIframe(g)
  })
  el.playBtnFullscreen.addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {})
    } else {
      el.playStage.requestFullscreen?.().catch(() => {})
    }
  })
  el.playBtnNewtab.addEventListener('click', () => {
    // Exit embedded stage when opening standalone tab so only one WebGL2 context runs
    setTimeout(() => exitPlayStage(), 120)
  })
  el.playBtnCollapse.addEventListener('click', () => setDockCollapsed(true))
  el.playDockReveal.addEventListener('click', () => setDockCollapsed(false))

  document.addEventListener('fullscreenchange', () => {
    const inFs = Boolean(document.fullscreenElement)
    el.playBtnFullscreen.textContent = inFs ? '退出全屏' : '全屏沉浸'
  })

  // Global keyboard shortcuts (non-intrusive when inside play stage or input)
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (!el.lightbox.classList.contains('hidden')) {
        closeLightbox()
        return
      }
      if (state.dossierSlug) {
        closeDossier()
        return
      }
      if (!el.playControlsDrawer.classList.contains('hidden')) {
        el.playControlsDrawer.classList.add('hidden')
      }
      return
    }
    if (state.playingSlug || state.dossierSlug) return
    if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return
    if (e.key === 'ArrowRight' && state.games.length > 1) {
      const idx = state.games.findIndex(g => g.slug === state.activeSlug)
      const next = state.games[(idx + 1) % state.games.length]
      renderHero(next.slug)
    } else if (e.key === 'ArrowLeft' && state.games.length > 1) {
      const idx = state.games.findIndex(g => g.slug === state.activeSlug)
      const prev = state.games[(idx - 1 + state.games.length) % state.games.length]
      renderHero(prev.slug)
    }
  })

  window.addEventListener('hashchange', applyRouteFromHash)

  document.querySelectorAll('[data-copy]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const value = btn.dataset.copy || ''
      if (!value) return
      const orig = btn.dataset.origLabel || btn.textContent
      btn.dataset.origLabel = orig
      try {
        await navigator.clipboard.writeText(value)
      } catch {
        const ta = document.createElement('textarea')
        ta.value = value
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        try { document.execCommand('copy') } catch {}
        ta.remove()
      }
      btn.textContent = '已复制'
      btn.classList.add('is-copied')
      clearTimeout(btn._copyTimer)
      btn._copyTimer = setTimeout(() => {
        btn.textContent = orig
        btn.classList.remove('is-copied')
      }, 1400)
    })
  })
}

function applyRouteFromHash() {
  const hash = decodeURIComponent(window.location.hash || '')
  const playMatch = hash.match(/^#play\/([a-zA-Z0-9_-]+)$/)
  if (playMatch && getGame(playMatch[1])) {
    if (state.playingSlug !== playMatch[1]) launchGame(playMatch[1], { pushHash: false })
    return
  }
  const gameMatch = hash.match(/^#game\/([a-zA-Z0-9_-]+)$/)
  if (gameMatch && getGame(gameMatch[1])) {
    if (state.playingSlug) exitPlayStage({ pushHash: false })
    if (state.dossierSlug !== gameMatch[1]) openDossier(gameMatch[1], { pushHash: false })
    return
  }
  if (state.playingSlug) exitPlayStage({ pushHash: false })
  if (state.dossierSlug) closeDossier({ pushHash: false })
}

async function fetchPortalCatalog() {
  const candidates = window.location.protocol === 'file:'
    ? ['./catalog.json']
    : ['./catalog.json', '/api/catalog']
  let lastErr = null
  for (const url of candidates) {
    try {
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`)
      const ct = (res.headers.get('content-type') || '').toLowerCase()
      if (!ct.includes('json')) throw new Error(`Non-JSON response (${url})`)
      const data = await res.json()
      if (data && Array.isArray(data.games)) return data
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr || new Error('catalog load failed')
}

async function init() {
  bindEvents()
  try {
    const data = await fetchPortalCatalog()
    state.brand = data.brand || {}
    state.games = Array.isArray(data.games) ? data.games : []

    if (state.brand.name) {
      el.brandName.textContent = state.brand.name
      document.title = state.brand.name
    }
    if (state.brand.shortName) {
      el.brandSub.textContent = `${state.brand.shortName} · WEBGL2 PLAYABLE SHOWCASE`
    }
    if (state.brand.scopeLabel) el.scopeLabel.textContent = state.brand.scopeLabel
    if (state.brand.scopeNote) el.scopePill.title = state.brand.scopeNote
    el.scopeCount.textContent = `${state.games.length} 款实机可玩`

    renderHeroRail()
    renderFilters()
    renderGrid()
    if (state.games.length > 0) {
      renderHero(state.games[0].slug)
    } else {
      el.heroTitle.textContent = '暂无可试玩的纯国产游戏'
      el.heroPitch.textContent = '请检查 projects/cn-domestic/ 目录下是否包含已完成 S07 封装（dist/index.html）的游戏项目。'
    }
    applyRouteFromHash()
  } catch (err) {
    el.heroTitle.textContent = '试玩中心目录加载失败'
    el.heroPitch.textContent = `无法读取 /api/catalog：${err?.message || err}`
  }
}

init()
