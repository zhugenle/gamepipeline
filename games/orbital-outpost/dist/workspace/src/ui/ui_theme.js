/**
 * S05A · ORBITAL OUTPOST 项目皮肤 CSS（菜单 / 武器卡 / 面板 / 局内 HUD / 标注 / 交接遮罩）
 * --------------------------------------------------------------------------
 * 与 concept/ui_main_menu_concept.png、concept/ui_gameplay_hud_concept.png 1:1 对齐；
 * 全部尺寸以 em 表达（1em = 100vh / 67.5），720p 与 1080p 等比。
 */

export const ORBITAL_CSS = `  /* =====================================================================
     ORBITAL OUTPOST · 项目皮肤（S05A bespoke）
     1em = 100vh / 67.5（1080p = 16px），所有尺寸与 S02A L3 概念图 1:1 对齐
     ===================================================================== */

  /* ---------------- 主菜单 ---------------- */
  .fps-menu { position: absolute; inset: 0; display: none; }
  .fps-menu.is-open { display: block; }
  .fps-menu__scrim {
    position: absolute;
    inset: 0;
    background:
      linear-gradient(90deg, rgba(7, 10, 13, 0.9) 0%, rgba(7, 10, 13, 0.66) 22%, rgba(7, 10, 13, 0.22) 40%, rgba(7, 10, 13, 0) 55%),
      linear-gradient(0deg, rgba(7, 10, 13, 0.78) 0%, rgba(7, 10, 13, 0.28) 26%, rgba(7, 10, 13, 0) 44%);
    pointer-events: none;
  }
  .fps-menu__brand { position: absolute; left: 3.66em; top: 2.72em; }
  .fps-wordmark { display: block; width: 27.4em; height: auto; color: var(--ui-ink); }
  .fps-menu__zh {
    margin-top: 0.42em;
    font-family: var(--ui-font-cjk);
    font-size: 1.24em;
    font-weight: 600;
    letter-spacing: 0.44em;
    text-transform: none;
    color: var(--ui-ink-dim);
  }
  .fps-menu__rule { display: flex; align-items: center; gap: 0.55em; margin-top: 0.42em; }
  .fps-menu__rule-cyan { width: 11.7em; height: 0.25em; background: var(--ui-cyan); }
  .fps-menu__rule-grey { width: 7.4em; height: 1px; background: var(--ui-line-strong); }
  .fps-menu__rule-para { width: 6.9em; height: 0.68em; border: 1px solid var(--ui-line-strong); transform: skewX(-24deg); }

  .fps-menu__nav { position: absolute; left: 3.66em; top: 9.23em; display: flex; flex-direction: column; gap: 0.84em; width: 29.06em; }
  .fps-menu__nav .fps-btn { width: 100%; min-width: 0; height: 3em; }
  .fps-menu__nav .fps-btn__label { font-size: 0.92em; letter-spacing: 0.2em; }
  .fps-menu__nav .fps-btn.is-current { background: var(--ui-amber); }
  .fps-menu__nav .fps-btn.is-current::before { background: linear-gradient(90deg, rgba(56, 68, 57, 0.95) 0%, rgba(40, 50, 42, 0.82) 100%); }
  .fps-menu__nav .fps-btn.is-current .fps-btn__bar { background: var(--ui-amber); }
  .fps-menu__nav .fps-btn.is-current .fps-btn__label { color: var(--ui-amber); }

  .fps-menu__diff { position: absolute; left: 3.66em; top: 31.63em; width: 29.06em; }
  .fps-menu__difflabel { margin-bottom: 0.62em; font-size: 0.72em; font-weight: 700; letter-spacing: 0.26em; color: var(--ui-ink-dim); }
  .fps-menu__diff .fps-seg { width: 100%; }
  .fps-menu__diff .fps-seg__item { flex: 1 1 0; min-width: 0; height: 2.34em; padding: 0 0.7em; }

  .fps-menu__cta { position: absolute; left: 3.66em; top: 38em; }
  .fps-menu__cta .fps-btn { min-width: 16.75em; height: 3.63em; }
  .fps-menu__cta .fps-btn__label { font-size: 1.22em; }

  .fps-menu__cards { position: absolute; left: 3.66em; top: 49.94em; display: flex; gap: 1.69em; }

  /* ---------------- 武器卡 ---------------- */
  .fps-wcard {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 26.69em;
    height: 14.5em;
    padding: 0;
    background: var(--ui-line);
    border: 0;
    clip-path: var(--ui-chamfer);
    text-align: left;
  }
  .fps-wcard::before {
    content: '';
    position: absolute;
    inset: 1px;
    background: linear-gradient(180deg, rgba(17, 22, 26, 0.92) 0%, rgba(17, 22, 26, 0.7) 100%);
    clip-path: var(--ui-chamfer);
  }
  .fps-wcard > * { position: relative; z-index: 1; }
  .fps-wcard__strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 2.9em;
    padding: 0 0.9em;
    border-bottom: 1px solid var(--ui-line);
  }
  .fps-wcard__title { font-size: 0.82em; font-weight: 700; letter-spacing: 0.18em; }
  .fps-wcard__hazard {
    width: 5.2em;
    height: 0.62em;
    background: repeating-linear-gradient(-45deg, var(--ui-amber) 0 0.3em, transparent 0.3em 0.6em);
    opacity: 0.78;
  }
  .fps-wcard__body { flex: 1 1 auto; display: flex; align-items: center; gap: 0.8em; min-height: 0; padding: 0.3em 0.9em; }
  .fps-wcard__art { flex: 1 1 auto; width: 17.6em; height: 7em; object-fit: contain; }
  .fps-wcard__stats { display: flex; flex-direction: column; gap: 0.42em; width: 7.2em; }
  .fps-wcard__stat { display: flex; align-items: baseline; justify-content: space-between; gap: 0.4em; font-size: 0.62em; letter-spacing: 0.14em; color: var(--ui-ink-dim); }
  .fps-wcard__statval { font-family: var(--ui-font-mono); color: var(--ui-ink); }
  .fps-wcard__foot { display: flex; align-items: center; gap: 0.7em; height: 2.2em; padding: 0 0.9em; border-top: 1px solid var(--ui-line); }
  .fps-wcard__cap { font-family: var(--ui-font-mono); font-size: 0.62em; letter-spacing: 0.16em; color: var(--ui-ink-mute); }
  .fps-wcard__pips { display: flex; gap: 0.18em; flex: 1 1 auto; }
  .fps-wcard__pip { flex: 1 1 0; height: 0.34em; background: rgba(234, 242, 248, 0.16); }
  .fps-wcard__pip.is-on { background: var(--ui-cyan); }
  .fps-wcard:hover { filter: brightness(1.14); }
  .fps-wcard.is-active { background: var(--ui-amber); }
  .fps-wcard.is-active::before { background: linear-gradient(180deg, rgba(56, 68, 57, 0.94) 0%, rgba(17, 22, 26, 0.78) 100%); }
  .fps-wcard.is-active .fps-wcard__title { color: var(--ui-amber); }

  /* ---------------- 菜单面板（ARMORY / PROTOCOL） ---------------- */
  .fps-panel {
    position: absolute;
    right: 3.4em;
    top: 9.2em;
    width: 40em;
    max-height: 45em;
    display: none;
    flex-direction: column;
    background: var(--ui-glass-strong);
    border: 1px solid var(--ui-line-strong);
    clip-path: polygon(1.1em 0, 100% 0, 100% calc(100% - 1.1em), calc(100% - 1.1em) 100%, 0 100%, 0 1.1em);
    pointer-events: auto;
  }
  .fps-panel.is-open { display: flex; }
  .fps-panel__band {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1em;
    padding: 1em 1.4em 0.75em;
    background: linear-gradient(90deg, rgba(56, 68, 57, 0.96) 0%, rgba(40, 50, 42, 0.9) 100%);
  }
  .fps-panel__bandtext { display: flex; flex-direction: column; gap: 0.26em; }
  .fps-panel__title { font-size: 1.16em; font-weight: 800; letter-spacing: 0.2em; }
  .fps-panel__sub { font-size: 0.64em; letter-spacing: 0.24em; color: var(--ui-titanium); }
  .fps-panel__close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2em;
    height: 2em;
    padding: 0;
    background: rgba(17, 22, 26, 0.8);
    border: 1px solid var(--ui-line-strong);
    color: var(--ui-titanium);
  }
  .fps-panel__hazard {
    height: 0.42em;
    background: repeating-linear-gradient(-45deg, var(--ui-amber) 0 0.42em, rgba(17, 22, 26, 0.92) 0.42em 0.84em);
  }
  .fps-panel__body { display: flex; flex-direction: column; gap: 0.7em; padding: 1em 1.4em 1.2em; overflow: auto; }
  .fps-panel__row { display: flex; align-items: baseline; justify-content: space-between; gap: 1em; font-size: 0.74em; letter-spacing: 0.14em; color: var(--ui-ink-dim); }
  .fps-panel__row strong { font-family: var(--ui-font-mono); font-weight: 700; color: var(--ui-ink); }
  .fps-panel__text { font-size: 0.7em; line-height: 1.55; letter-spacing: 0.08em; color: var(--ui-ink-dim); text-transform: none; }
  .fps-panel__keys { display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5em 1.4em; }
  .fps-panel__keyrow { display: flex; align-items: center; gap: 0.6em; font-size: 0.68em; letter-spacing: 0.14em; color: var(--ui-ink-dim); }
  .fps-panel__armory { display: flex; flex-direction: column; gap: 0.55em; }
  .fps-panel__armoryrow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8em;
    padding: 0.55em 0.75em;
    background: rgba(17, 22, 26, 0.7);
    border-left: 2px solid var(--ui-line-strong);
  }
  .fps-panel__armoryrow.is-active { border-left-color: var(--ui-amber); }
  .fps-panel__armoryname { font-size: 0.78em; font-weight: 700; letter-spacing: 0.16em; }
  .fps-panel__armorymeta { font-family: var(--ui-font-mono); font-size: 0.62em; letter-spacing: 0.1em; color: var(--ui-ink-mute); }

  /* ---------------- 菜单 3D 标注 ---------------- */
  .fps-annot { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .fps-annot__line { fill: none; stroke: rgba(234, 242, 248, 0.5); stroke-width: 1.2; }
  .fps-annot__dot { fill: var(--ui-ink); }
  .fps-annot__text {
    font-family: var(--ui-font-display);
    font-size: calc(100vh / 83);
    font-weight: 700;
    letter-spacing: 0.2em;
    fill: var(--ui-ink);
    paint-order: stroke;
    stroke: rgba(7, 10, 13, 0.72);
    stroke-width: 3px;
  }
  .fps-annot__group[data-tone='cyan'] .fps-annot__text { fill: var(--ui-cyan); }
  .fps-annot__group[data-tone='cyan'] .fps-annot__dot { fill: var(--ui-cyan); }
  .fps-annot__group[data-tone='amber'] .fps-annot__text { fill: var(--ui-amber); }
  .fps-annot__rule { stroke: var(--ui-amber); stroke-width: 2; }
  .fps-annot__pent { fill: none; stroke: var(--ui-amber); stroke-width: 1.4; }

  /* ---------------- 局内 HUD ---------------- */
  .fps-hud { position: absolute; inset: 0; display: none; }
  .fps-hud.is-open { display: block; }

  .fps-mission { position: absolute; left: 2.86em; top: 1.92em; }
  .fps-mission__head { display: flex; align-items: stretch; gap: 1.3em; }
  .fps-mission__bar { width: 0.47em; background: var(--ui-amber); }
  .fps-mission__text { display: flex; flex-direction: column; justify-content: center; gap: 0.36em; }
  .fps-mission__wave { font-size: 1.14em; font-weight: 800; letter-spacing: 0.16em; }
  .fps-mission__objective { font-size: 0.74em; font-weight: 600; letter-spacing: 0.2em; color: var(--ui-ink-dim); }
  .fps-integrity {
    position: relative;
    width: 17.67em;
    height: 2.39em;
    margin-top: 0.85em;
    background: linear-gradient(90deg, rgba(17, 22, 26, 0.88) 0%, rgba(17, 22, 26, 0.52) 100%);
    clip-path: polygon(0 0, 100% 0, calc(100% - 0.9em) 100%, 0 100%);
  }
  .fps-integrity__line { position: absolute; left: 0; top: 0; height: 2px; width: 98.7%; background: var(--ui-cyan); }
  .fps-integrity__row { display: flex; align-items: baseline; justify-content: space-between; gap: 0.8em; padding: 0.5em 1.5em 0 0.7em; }
  .fps-integrity__label { font-size: 0.6em; letter-spacing: 0.22em; color: var(--ui-ink-dim); }
  .fps-integrity__value { font-family: var(--ui-font-mono); font-size: 1.02em; font-weight: 700; letter-spacing: 0.04em; }
  .fps-integrity.is-critical .fps-integrity__line { background: var(--ui-crimson); }
  .fps-integrity.is-critical .fps-integrity__value { color: var(--ui-crimson); }
  .fps-mission__hostiles { display: inline-flex; align-items: center; gap: 0.4em; margin-top: 0.45em; color: var(--ui-amber); }
  .fps-mission__hostilestext { font-family: var(--ui-font-mono); font-size: 0.66em; letter-spacing: 0.14em; }

  .fps-compass { position: absolute; left: 50%; top: 2.2em; transform: translateX(-50%); width: 28em; height: 1.75em; }
  .fps-compass__canvas { display: block; width: 28em; height: 1.75em; }

  .fps-charge { position: absolute; left: 50%; top: 5.3em; transform: translateX(-50%); width: 24.8em; }
  .fps-charge__segs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.26em; height: 0.8em; }
  .fps-charge__seg { position: relative; background: rgba(234, 242, 248, 0.16); }
  .fps-charge__segfill { height: 100%; width: 0%; background: var(--ui-cyan); }
  .fps-charge__seg.is-on { box-shadow: 0 0 0.5em rgba(92, 238, 255, 0.32); }
  .fps-charge__pct { margin-top: 0.3em; text-align: center; font-family: var(--ui-font-mono); font-size: 0.86em; font-weight: 700; letter-spacing: 0.08em; text-shadow: 0 0.05em 0.3em rgba(4, 6, 10, 0.92); }

  .fps-boss { position: absolute; left: 50%; top: 8.75em; transform: translateX(-50%); width: 36.6em; display: flex; flex-direction: column; gap: 0.42em; }
  .fps-boss__track {
    position: relative;
    height: 0.94em;
    background: rgba(17, 22, 26, 0.84);
    clip-path: polygon(0.6em 0, 100% 0, calc(100% - 0.6em) 100%, 0 100%);
  }
  .fps-boss__fill { height: 100%; width: 64%; background: linear-gradient(90deg, #ff3b30 0%, #ff6a2c 52%, #ff9d2e 100%); transition: width 120ms linear; }
  .fps-boss__ticks { position: absolute; inset: 0; }
  .fps-boss__tick { position: absolute; top: 0; bottom: 0; width: 2px; background: rgba(234, 242, 248, 0.9); }
  .fps-boss__label { display: flex; align-items: center; justify-content: center; gap: 0.7em; color: var(--ui-ink-dim); text-shadow: 0 0.05em 0.3em rgba(4, 6, 10, 0.92); }
  .fps-boss__name { font-size: 0.7em; font-weight: 700; letter-spacing: 0.2em; color: var(--ui-ink); }

  .fps-roster { position: absolute; right: 2.9em; top: 1.9em; display: flex; flex-direction: column; gap: 0.5em; width: 18.75em; }
  .fps-roster__row {
    display: flex;
    align-items: center;
    gap: 0.7em;
    height: 3em;
    padding: 0 0.8em;
    background: rgba(17, 22, 26, 0.58);
    border-top: 2px solid transparent;
  }
  .fps-roster__row.is-active { background: rgba(17, 22, 26, 0.84); border-top-color: var(--ui-amber); }
  .fps-roster__idx { font-family: var(--ui-font-mono); font-size: 0.66em; color: var(--ui-ink-mute); }
  .fps-roster__sil { width: 7.5em; height: 2.2em; object-fit: contain; opacity: 0.92; }
  .fps-roster__name { font-size: 0.7em; font-weight: 700; letter-spacing: 0.16em; color: var(--ui-ink-dim); }
  .fps-roster__row.is-active .fps-roster__name { color: var(--ui-ink); }

  .fps-killfeed { position: absolute; right: 2.9em; top: 12.7em; display: flex; flex-direction: column; align-items: flex-end; gap: 0.3em; }
  .fps-killfeed__row {
    display: flex;
    align-items: center;
    gap: 0.55em;
    padding: 0.26em 0.7em;
    background: rgba(17, 22, 26, 0.55);
    border-right: 2px solid var(--ui-cyan);
    font-size: 0.66em;
    letter-spacing: 0.14em;
  }
  .fps-killfeed__row[data-tone='amber'] { border-right-color: var(--ui-amber); }
  .fps-killfeed__row[data-tone='crimson'] { border-right-color: var(--ui-crimson); }
  .fps-killfeed__target { font-weight: 700; }
  .fps-killfeed__verb { color: var(--ui-ink-mute); }
  .fps-killfeed__weapon { font-family: var(--ui-font-mono); color: var(--ui-cyan); }

  .fps-vitals { position: absolute; left: 2.86em; bottom: 2.02em; width: 29.86em; height: 6.75em; }
  .fps-vitals__frame {
    position: relative;
    display: flex;
    align-items: center;
    gap: 1em;
    width: 100%;
    height: 100%;
    padding: 0 1.3em 0 1.1em;
    background: linear-gradient(90deg, rgba(17, 22, 26, 0.82) 0%, rgba(17, 22, 26, 0.46) 100%);
    clip-path: polygon(0 0, 100% 0, 100% calc(100% - 1em), calc(100% - 1em) 100%, 0 100%);
  }
  .fps-vitals__corner { position: absolute; width: 0.8em; height: 0.8em; border: 2px solid var(--ui-titanium); }
  .fps-vitals__corner--tl { left: 0.35em; top: 0.35em; border-right: 0; border-bottom: 0; }
  .fps-vitals__corner--tr { right: 0.35em; top: 0.35em; border-left: 0; border-bottom: 0; }
  .fps-vitals__corner--bl { left: 0.35em; bottom: 0.35em; border-right: 0; border-top: 0; }
  .fps-vitals__readout { display: flex; flex-direction: column; justify-content: center; gap: 0.1em; min-width: 5.4em; }
  .fps-vitals__label { font-size: 0.62em; letter-spacing: 0.26em; color: var(--ui-ink-dim); }
  .fps-vitals__num { font-family: var(--ui-font-mono); font-size: 3.2em; font-weight: 700; line-height: 0.94; letter-spacing: -0.02em; }
  .fps-vitals.is-low .fps-vitals__num { color: var(--ui-crimson); }
  .fps-vitals__arc { flex: 0 0 auto; color: var(--ui-cyan); }
  .fps-vitals__bars { display: flex; flex-direction: column; gap: 0.34em; flex: 1 1 auto; min-width: 0; }
  .fps-vitals__plate { height: 0.42em; background: rgba(234, 242, 248, 0.16); }
  .fps-vitals__platefill { height: 100%; width: 100%; background: var(--ui-ink); }
  .fps-vitals__coolant { display: flex; align-items: center; gap: 0.6em; margin-top: 0.2em; }
  .fps-vitals__coolantlabel { font-size: 0.58em; letter-spacing: 0.22em; color: var(--ui-ink-dim); }
  .fps-vitals__coolanttrack { flex: 1 1 auto; height: 0.34em; background: rgba(234, 242, 248, 0.16); }
  .fps-vitals__coolantfill { height: 100%; width: 92%; background: var(--ui-cyan); }
  .fps-vitals__coolantpct { font-family: var(--ui-font-mono); font-size: 0.66em; font-weight: 700; color: var(--ui-cyan); }

  .fps-skills { position: absolute; left: 50%; bottom: 2.6em; transform: translateX(-50%); display: flex; gap: 1.06em; }
  .fps-skill {
    position: relative;
    width: 8.88em;
    height: 4.2em;
    background: rgba(17, 22, 26, 0.7);
    clip-path: var(--ui-chamfer-sm);
  }
  .fps-skill__top { position: absolute; left: 0; right: 0; top: 0; height: 3px; background: rgba(234, 242, 248, 0.16); }
  .fps-skill__topfill { height: 100%; width: 100%; background: var(--ui-cyan); }
  .fps-skill[data-tone='white'] .fps-skill__topfill { background: var(--ui-ink); }
  .fps-skill[data-tone='amber'] .fps-skill__topfill { background: var(--ui-amber); }
  .fps-skill__key { position: absolute; left: 0.55em; top: 0.6em; }
  .fps-skill__icon { position: absolute; right: 0.65em; top: 50%; transform: translateY(-50%); color: var(--ui-ink); }
  .fps-skill[data-tone='cyan'] .fps-skill__icon { color: var(--ui-cyan); }
  .fps-skill[data-tone='amber'] .fps-skill__icon { color: var(--ui-amber); }
  .fps-skill__label { position: absolute; left: 0.55em; bottom: 0.5em; font-size: 0.62em; font-weight: 700; letter-spacing: 0.16em; }
  .fps-skill__cd { position: absolute; right: 0.65em; bottom: 0.5em; font-family: var(--ui-font-mono); font-size: 0.62em; color: var(--ui-amber); }
  .fps-skill.is-cooling .fps-skill__icon { opacity: 0.45; }
  .fps-skill.is-cooling .fps-skill__label { color: var(--ui-ink-mute); }

  .fps-ammo { position: absolute; right: 2.9em; bottom: 2.02em; width: 33.6em; height: 6.75em; }
  .fps-ammo__frame {
    position: relative;
    display: flex;
    align-items: center;
    gap: 1.2em;
    width: 100%;
    height: 100%;
    padding: 0 1.2em 0 1.4em;
    background: linear-gradient(270deg, rgba(17, 22, 26, 0.82) 0%, rgba(17, 22, 26, 0.46) 100%);
    clip-path: polygon(1em 0, 100% 0, 100% 100%, 0 100%, 0 1em);
  }
  .fps-ammo__corner { position: absolute; width: 0.8em; height: 0.8em; border: 2px solid var(--ui-titanium); }
  .fps-ammo__corner--tl { left: 0.35em; top: 0.35em; border-right: 0; border-bottom: 0; }
  .fps-ammo__corner--tr { right: 0.35em; top: 0.35em; border-left: 0; border-bottom: 0; }
  .fps-ammo__corner--br { right: 0.35em; bottom: 0.35em; border-left: 0; border-top: 0; }
  .fps-ammo__readout { display: flex; align-items: baseline; gap: 0.5em; min-width: 8.4em; }
  .fps-ammo__mag { font-family: var(--ui-font-mono); font-size: 3.2em; font-weight: 700; line-height: 0.94; letter-spacing: -0.02em; }
  .fps-ammo__reserve { font-family: var(--ui-font-mono); font-size: 1.06em; font-weight: 600; color: var(--ui-ink-dim); }
  .fps-ammo.is-low .fps-ammo__mag { color: var(--ui-crimson); }
  .fps-ammo__right { display: flex; flex-direction: column; align-items: flex-end; gap: 0.32em; flex: 1 1 auto; min-width: 0; }
  .fps-ammo__sil { width: 13.8em; height: 3.4em; object-fit: contain; }
  .fps-ammo__pips { display: flex; gap: 0.2em; width: 13.8em; }
  .fps-ammo__pip { flex: 1 1 0; height: 0.36em; background: rgba(234, 242, 248, 0.16); }
  .fps-ammo__pip.is-on { background: var(--ui-amber); }
  .fps-ammo__name { font-size: 0.64em; font-weight: 700; letter-spacing: 0.18em; color: var(--ui-ink-dim); }

  .fps-prompt {
    position: absolute;
    left: 50%;
    top: 68%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 0.6em;
    padding: 0.35em 0.9em 0.35em 0.5em;
    background: rgba(17, 22, 26, 0.72);
    border-left: 2px solid var(--ui-cyan);
  }
  .fps-prompt__text { font-size: 0.72em; font-weight: 700; letter-spacing: 0.18em; }

  .fps-vignette { position: absolute; inset: 0; pointer-events: none; --ui-vignette-alpha: 0.6; }
  .fps-vignette__bar { position: absolute; }
  .fps-vignette__bar--top { left: 0; right: 0; top: 0; height: 14%; background: linear-gradient(180deg, rgba(255, 59, 48, calc(var(--ui-vignette-alpha) * 0.5)) 0%, rgba(255, 59, 48, 0) 100%); }
  .fps-vignette__bar--bottom { left: 0; right: 0; bottom: 0; height: 14%; background: linear-gradient(0deg, rgba(255, 59, 48, calc(var(--ui-vignette-alpha) * 0.5)) 0%, rgba(255, 59, 48, 0) 100%); }
  .fps-vignette__bar--left { left: 0; top: 0; bottom: 0; width: 9%; background: linear-gradient(90deg, rgba(255, 59, 48, calc(var(--ui-vignette-alpha) * 0.5)) 0%, rgba(255, 59, 48, 0) 100%); }
  .fps-vignette__bar--right { right: 0; top: 0; bottom: 0; width: 9%; background: linear-gradient(270deg, rgba(255, 59, 48, calc(var(--ui-vignette-alpha) * 0.5)) 0%, rgba(255, 59, 48, 0) 100%); }

  /* ---------------- 准星（唯一豁免的中心元素） ---------------- */
  .fps-reticle-wrap { position: absolute; inset: 0; display: grid; place-items: center; pointer-events: none; }
  .fps-reticle-canvas { width: 30em; height: 22.5em; pointer-events: none; }

  /* ---------------- 交接遮罩 ---------------- */
  .fps-handoff { position: absolute; inset: 0; z-index: 60; background: #070a0e; pointer-events: none; transition: opacity 200ms ease; }
  .fps-handoff.is-out { opacity: 0; }
  .fps-handoff__glow {
    position: absolute;
    inset: 0;
    background: radial-gradient(ellipse 62% 54% at 50% 46%, rgba(36, 62, 82, 0.42) 0%, rgba(12, 16, 22, 0.92) 66%, #070a0e 100%);
  }
  .fps-handoff__bar { position: absolute; left: 50%; top: 52%; width: 16em; height: 2px; transform: translateX(-50%); background: rgba(234, 242, 248, 0.16); }

  /* ---------------- 退出确认 / 会话结束 ---------------- */
  .fps-modal--danger .fps-modal__band {
    background: linear-gradient(90deg, rgba(84, 26, 24, 0.96) 0%, rgba(48, 18, 18, 0.9) 100%);
  }
  .fps-session {
    position: absolute;
    inset: 0;
    display: none;
    align-items: center;
    justify-content: center;
    background: radial-gradient(ellipse at 50% 46%, rgba(8, 11, 14, 0.88) 0%, rgba(4, 6, 8, 0.97) 100%);
    pointer-events: auto;
  }
  .fps-session.is-open { display: flex; }
  .fps-session__frame {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.9em;
    padding: 2.2em 3em;
    background: var(--ui-glass-strong);
    border: 1px solid var(--ui-line-strong);
    clip-path: polygon(1.1em 0, 100% 0, 100% calc(100% - 1.1em), calc(100% - 1.1em) 100%, 0 100%, 0 1.1em);
  }
  .fps-session__title { font-size: 1.6em; font-weight: 800; letter-spacing: 0.24em; }
  .fps-session__sub { font-size: 0.68em; letter-spacing: 0.24em; color: var(--ui-titanium); }
`

export default ORBITAL_CSS
