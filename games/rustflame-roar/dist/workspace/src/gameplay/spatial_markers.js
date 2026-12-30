/**
 * 3D-to-Screen Spatial Markers & Zero-Ground-Clipping Beacon Helper (`src/gameplay/spatial_markers.js`)
 *
 * Battle-tested 3A spatial guidance primitives:
 *  1) Projects 3D world anchors (objective beacons, prologue targets, Boss weakpoints) into
 *     clean screen-space markers while strictly protecting the Center-30% aiming zone via
 *     automatic upward elevation (`y <= cy0 - 14`) and viewport clamping.
 *  2) Symmetric 3-way Boss weakpoint anti-overlap layout (chest/core centered top, left/right
 *     shoulders fanned outward with directional pointers so labels never collide).
 *  3) Zero-ground-clipping 3D holographic ground beacon (`createGroundBeaconMesh`):
 *     horizontal rings baked flat via `.rotateX(-Math.PI / 2)` and rotated ONLY on `.rotation.y`,
 *     with `castShadow = false` & shadow/LOD opt-out metadata.
 */

import * as THREE from 'three'

const _projVec = new THREE.Vector3()

/**
 * Projects a 3D world position onto screen coordinates with Center-30% clear-zone elevation.
 * Returns `{ visible, x, y, offscreen, distanceM, angleRad }`.
 */
export function projectSpatialMarker(worldPos, camera, viewportW, viewportH, { avoidCenter30 = true, margin = 44 } = {}) {
  _projVec.copy(worldPos)
  const distM = camera.position.distanceTo(_projVec)
  _projVec.project(camera)

  const behind = _projVec.z > 1
  let sx = (_projVec.x * 0.5 + 0.5) * viewportW
  let sy = (-_projVec.y * 0.5 + 0.5) * viewportH

  if (behind) {
    sx = viewportW - sx
    sy = viewportH - margin
  }

  let offscreen = behind || sx < margin || sx > viewportW - margin || sy < margin || sy > viewportH - margin
  if (offscreen) {
    const cx = viewportW * 0.5
    const cy = viewportH * 0.5
    const dx = sx - cx
    const dy = sy - cy
    const ang = Math.atan2(dy, dx)
    const rx = Math.max(40, cx - margin)
    const ry = Math.max(40, cy - margin)
    const scale = Math.min(rx / Math.max(1e-4, Math.abs(Math.cos(ang))), ry / Math.max(1e-4, Math.abs(Math.sin(ang))))
    sx = cx + Math.cos(ang) * scale
    sy = cy + Math.sin(ang) * scale
    return { visible: true, x: sx, y: sy, offscreen: true, distanceM: distM, angleRad: ang }
  }

  // Strictly protect Center-30% aiming rectangle by auto-elevating the marker pill above cy0
  if (avoidCenter30) {
    const cx0 = viewportW * 0.35
    const cx1 = viewportW * 0.65
    const cy0 = viewportH * 0.35
    const cy1 = viewportH * 0.65
    if (sx >= cx0 && sx <= cx1 && sy >= cy0 && sy <= cy1) {
      sy = Math.max(margin, cy0 - 18)
    }
  }

  return {
    visible: true,
    x: Math.max(margin, Math.min(viewportW - margin, sx)),
    y: Math.max(margin, Math.min(viewportH - margin, sy)),
    offscreen: false,
    distanceM: distM,
    angleRad: 0
  }
}

/**
 * Symmetric anti-overlap screen offset for Boss weakpoints (`left` / `right` / `core`).
 * Prevents 3 weakpoint labels from ever stacking on top of each other during Boss Intro / combat.
 */
export function resolveWeakpointScreenSlot(basePt, slotHint = 'core', viewportW = 1920, viewportH = 1080) {
  const hint = String(slotHint || '').toLowerCase()
  let ox = 0
  let oy = -52
  if (/left|_l\b/.test(hint)) {
    ox = -132
    oy = -28
  } else if (/right|_r\b/.test(hint)) {
    ox = 132
    oy = -28
  } else {
    ox = 0
    oy = -76
  }
  const margin = 56
  return {
    x: Math.max(margin, Math.min(viewportW - margin, basePt.x + ox)),
    y: Math.max(margin, Math.min(viewportH - margin, basePt.y + oy)),
    anchorX: basePt.x,
    anchorY: basePt.y
  }
}

/**
 * Creates a zero-ground-clipping 3D holographic objective / prologue beacon.
 * Horizontal rings are baked flat into XZ via `.rotateX(-Math.PI / 2)` and MUST spin ONLY on `.rotation.y`.
 */
export function createGroundBeaconMesh({ radius = 1.65, height = 3.2, color = 0x00d4ff } = {}) {
  const group = new THREE.Group()
  group.name = 'prologue_ground_beacon'

  const outerGeo = new THREE.TorusGeometry(radius, 0.045, 10, 48).rotateX(-Math.PI / 2)
  const innerGeo = new THREE.RingGeometry(radius * 0.62, radius * 0.72, 36).rotateX(-Math.PI / 2)
  const columnGeo = new THREE.CylinderGeometry(radius * 0.78, radius * 0.94, height, 28, 1, true)
  columnGeo.translate(0, height * 0.5, 0)

  const ringMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    side: THREE.DoubleSide
  })
  const colMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending
  })

  const outerRing = new THREE.Mesh(outerGeo, ringMat)
  outerRing.position.y = 0.06
  const innerRing = new THREE.Mesh(innerGeo, ringMat)
  innerRing.position.y = 0.05
  const column = new THREE.Mesh(columnGeo, colMat)
  column.position.y = 0.04

  for (const m of [outerRing, innerRing, column]) {
    m.castShadow = false
    m.receiveShadow = false
    m.userData = { prismShadow: false, prismContact: false, shadowOptOut: true, contactShadowOptOut: true, noLOD: true }
  }

  group.add(outerRing, innerRing, column)

  return {
    group,
    update(dt, elapsedSec) {
      // Strictly rotate around Y axis ONLY — zero ground clipping!
      outerRing.rotation.y += dt * 1.15
      innerRing.rotation.y -= dt * 1.65
      colMat.opacity = 0.13 + Math.sin(elapsedSec * 4.2) * 0.05
    },
    dispose() {
      outerGeo.dispose()
      innerGeo.dispose()
      columnGeo.dispose()
      ringMat.dispose()
      colMat.dispose()
    }
  }
}
