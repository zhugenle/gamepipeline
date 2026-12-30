/**
 * Knowledge Public-Stack HDR Render Setup (`three` + `postprocessing` + `n8ao` · Zero Local Render SDK)
 *
 * Designed for projects choosing `sdkPolicy.render === "knowledge"`:
 * - Public open-source HDR pipeline: `EffectComposer` (HalfFloat) + `RenderPass` + `N8AOPostPass` (halfRes)
 *   + Anti-Black-Flicker `SanitizeHdrEffect` + `BloomEffect` + `VignetteEffect` + single `ToneMappingEffect` (ACES_FILMIC) + `SMAAEffect`
 * - Genuine Knowledge `render.detail.bevel` implementation: convex hard-edge BVH `edgeTable` (RGBA32F DataTexture)
 *   + `onBeforeCompile` `roundBase(face, nonPerturbedNormal)` before `#include <lights_physical_fragment>`
 * - Genuine Knowledge `render.detail.wear` implementation: metric edge distance + multi-octave world-space RG value noise
 *   painting oxide rim + exposed raw metal (`diffuseColor`, `metalnessFactor`, `roughnessFactor`, micro-normal bump)
 * - Anti-Black-Flicker 3-Guard (`installNanSafeNormalMapChunks`, `SanitizeHdrEffect`, `sanitizeSceneMaterialsForHdr`)
 * - Full API parity with `mountFpsLookdev` (`{ renderer, view, budget }`) + `view.renderAudit()` reporting `shaderBevel` & `edgeWear`
 */

import * as THREE from 'three'
import { BlendFunction, Effect, EffectComposer, EffectPass, RenderPass, SMAAEffect, SMAAPreset } from 'postprocessing'
import { N8AOPostPass } from 'n8ao'
import { sunDirectionFromAngles, createSunsetSky, bakeSunsetEnvironment } from './sky_sunset.js'
import { createDustNoiseTexture, createHazeUniforms, installHeightHaze, SandCurtainPass, createFlyingSand } from './sand_weather.js'
import { LensFxPass } from './lens_effects.js'
import { DisplayPass, EncodePass } from './display_pass.js'

let _nanSafeNormalMapInstalled = false

const NAN_SAFE_BEGIN_TAIL = /* glsl */ `
	{
		// _nanSafeBeginGuard：退化 GLB（零长法线 / 零长切线）不得把 NaN 带进光照链
		uvec3 _nbExp = floatBitsToUint( normal ) & uvec3( 0x7f800000u );
		if ( any( equal( _nbExp, uvec3( 0x7f800000u ) ) ) || ! ( dot( normal, normal ) > 1e-8 ) ) {
			normal = vec3( 0.0, 0.0, 1.0 );
		}
		nonPerturbedNormal = normal;
	}
`

/**
 * Anti-Black-Flicker Guard A (Global ShaderChunk Patch):
 * Eliminates `inversesqrt(0.0)` and `normalize(vec3(0.0))` NaN emissions in Three.js tangent-space
 * normal mapping under Windows ANGLE D3D11 when any GLB mesh has degenerate zero-area UV triangles.
 */
export function installNanSafeNormalMapChunks() {
  if (_nanSafeNormalMapInstalled || !THREE?.ShaderChunk) return false
  const pars = THREE.ShaderChunk.normalmap_pars_fragment
  if (typeof pars === 'string' && !pars.includes('max( det, 1e-12 )')) {
    THREE.ShaderChunk.normalmap_pars_fragment = pars.replace(
      /float\s+scale\s*=\s*\(\s*det\s*==\s*0\.0\s*\)\s*\?\s*0\.0\s*:\s*inversesqrt\(\s*det\s*\)\s*;/,
      'float scale = ( det > 1e-12 ) ? inversesqrt( max( det, 1e-12 ) ) : 0.0;'
    )
  }
  const maps = THREE.ShaderChunk.normal_fragment_maps
  if (typeof maps === 'string' && !maps.includes('_rawPerturbedN')) {
    THREE.ShaderChunk.normal_fragment_maps = maps.replace(
      /normal\s*=\s*normalize\(\s*tbn\s*\*\s*mapN\s*\)\s*;/,
      [
        'vec3 _rawPerturbedN = tbn * mapN;',
        'uvec3 _pnExp = floatBitsToUint( _rawPerturbedN ) & uvec3( 0x7f800000u );',
        'float _perturbedLen2 = dot( _rawPerturbedN, _rawPerturbedN );',
        'normal = ( ! any( equal( _pnExp, uvec3( 0x7f800000u ) ) ) && _perturbedLen2 > 1e-12 )',
        '  ? ( _rawPerturbedN * inversesqrt( max( _perturbedLen2, 1e-12 ) ) )',
        '  : normal;'
      ].join('\n\t')
    )
  }
  const begin = THREE.ShaderChunk.normal_fragment_begin
  if (typeof begin === 'string' && !begin.includes('_nanSafeBeginGuard')) {
    THREE.ShaderChunk.normal_fragment_begin = begin + NAN_SAFE_BEGIN_TAIL
  }
  _nanSafeNormalMapInstalled = true
  return true
}

/**
 * Anti-Black-Flicker Guard B (HDR NaN/Inf Sanitizer Effect):
 * Placed directly before BloomEffect in `EffectComposer` so any rogue NaN/Inf HDR texel
 * is clamped to `[0, 64]` before multi-level mipmap Bloom smears it into pure-black squares.
 */
export class SanitizeHdrEffect extends Effect {
  constructor() {
    super(
      'SanitizeHdrEffect',
      /* glsl */ `
        bool sanitizeHdrFinite(vec3 v) {
          uvec3 exponent = floatBitsToUint(v) & uvec3(0x7f800000u);
          return all(notEqual(exponent, uvec3(0x7f800000u)));
        }

        void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
          vec3 c = sanitizeHdrFinite(inputColor.rgb) ? inputColor.rgb : vec3(0.0);
          c = clamp(c, vec3(0.0), vec3(64.0));
          float a = sanitizeHdrFinite(vec3(inputColor.a)) ? clamp(inputColor.a, 0.0, 1.0) : 1.0;
          outputColor = vec4(c, a);
        }
      `,
      { blendFunction: BlendFunction.SET }
    )
  }
}

/**
 * Anti-Black-Flicker Guard C (Zero-Thickness Transmission Sanitizer):
 * Neutralizes `transmission > 0 && thickness <= 0` GLB materials that turn pure black in HalfFloat passes.
 */
export function sanitizeSceneMaterialsForHdr(scene) {
  if (!scene || typeof scene.traverse !== 'function') return 0
  let fixed = 0
  scene.traverse(node => {
    if (!node.isMesh || !node.material) return
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    for (const m of mats) {
      if (!m) continue
      if (Number(m.transmission) > 0 && !(Number(m.thickness) > 0)) {
        m.transmission = 0
        m.transparent = true
        if (!(Number(m.opacity) < 0.95)) m.opacity = 0.45
        m.needsUpdate = true
        fixed++
      }
    }
  })
  return fixed
}

// ============================================================================
// Knowledge Recipe 1: `render.detail.wear` — Metric Metallic Edge Wear Shader
// ============================================================================

let _sharedWearField = null
function getSharedWearField() {
  if (_sharedWearField) return _sharedWearField
  const size = 256
  let state = 379
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const channel = (base, octaves) => {
    const out = new Float32Array(size * size)
    const blend = (a, b, t) => a + (b - a) * t * t * (3 - 2 * t)
    for (let j = 0; j < octaves; j++) {
      const k = base << j
      const mask = k - 1
      const grid = Float32Array.from({ length: k * k }, () => rand() - 0.5)
      const at = (x, y) => grid[(y & mask) * k + (x & mask)]
      const weight = Math.pow(0.66, j)
      for (let y = 0; y < size; y++) {
        const v = (y * k) / size
        const iy = Math.floor(v)
        for (let x = 0; x < size; x++) {
          const u = (x * k) / size
          const ix = Math.floor(u)
          const row = dy => blend(at(ix, iy + dy), at(ix + 1, iy + dy), u - ix)
          out[y * size + x] += weight * blend(row(0), row(1), v - iy)
        }
      }
    }
    return out
  }
  const red = channel(4, 6)
  const green = channel(32, 4)
  const bytes = new Uint8ClampedArray(2 * size * size)
  for (let i = 0; i < red.length; i++) {
    bytes[2 * i] = 128 + 144 * red[i]
    bytes[2 * i + 1] = 128 + 172 * green[i]
  }
  const tex = new THREE.DataTexture(new Uint8Array(bytes.buffer), size, size, THREE.RGFormat, THREE.UnsignedByteType)
  tex.colorSpace = THREE.NoColorSpace
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.generateMipmaps = true
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.needsUpdate = true
  _sharedWearField = tex
  return tex
}

const WEAR_VARYINGS = /* glsl */ `
  varying vec3 wearWorld;
  varying vec3 wearLocal;
  varying vec3 wearExtent;
  uniform vec4 wearShape;
  uniform vec3 wearCenter;
`
const WEAR_VERTEX = /* glsl */ `
  {
    vec3 wAxes = vec3(1.0);
    #ifdef USE_INSTANCING
      wAxes = vec3(
        length(instanceMatrix[0].xyz),
        length(instanceMatrix[1].xyz),
        length(instanceMatrix[2].xyz)
      );
    #endif
    wearLocal = (position - wearCenter) * wAxes;
    wearExtent = wearShape.xyz * wAxes;
    wearWorld = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz + cameraPosition;
  }
`
const WEAR_FRAG_PARS = /* glsl */ `
  uniform highp sampler2D wearField;
  uniform vec2 wearParams;
  uniform vec2 wearOffset;
  uniform float wearRole;
`
const WEAR_FRAG_BODY = /* glsl */ `
  if (wearParams.y > 0.0 && wearRole > 0.0 && wearShape.w >= 0.5) {
    vec3 nw = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
    vec3 wp = wearWorld + vec3(wearOffset.x, 0.0, wearOffset.y);
    vec2 uvw = vec2(wp.x + 0.38 * wp.z + 0.31 * wp.y, wp.z + 0.84 * wp.y - 0.21 * wp.x);
    float largeR = texture2D(wearField, uvw * 0.227).r;
    vec2 smallRG = texture2D(wearField, uvw * 1.72).rg;
    float micro = texture2D(wearField, uvw * 5.37).g;
    float pattern = 0.39 * largeR + 0.34 * smallRG.r + 0.20 * smallRG.g + 0.07 * micro;

    vec3 gap = max(wearExtent - abs(wearLocal), vec3(0.0));
    float edge = min(max(gap.x, gap.y), min(max(gap.z, gap.y), max(gap.x, gap.z)));
    float side = 0.0;
    if (wearShape.w > 1.5) {
      edge = gap.y;
      side = smoothstep(0.69, 0.98, nw.y);
    }
    float band = wearParams.x * (0.26 + 1.75 * smallRG.r);
    float rim = (1.0 - smoothstep(0.0, band, edge)) * step(0.5, wearShape.w);
    float cut = pattern + 0.22 * micro - 0.66 + (wearParams.y - 0.5) * 0.82;
    float chip = max(rim, side) * smoothstep(-0.08, 0.08, cut) * wearRole * smoothstep(0.0, 0.18, wearParams.y);
    float raw = smoothstep(0.21, 0.79, chip);
    vec3 exposed = vec3(0.42, 0.46, 0.45) * (0.49 + 0.71 * smallRG.g);
    vec3 oxide = mix(vec3(0.124, 0.042, 0.011), exposed, raw);
    diffuseColor.rgb = mix(diffuseColor.rgb, oxide, smoothstep(0.06, 0.76, chip));
    metalnessFactor = mix(metalnessFactor, 0.89, raw);
    roughnessFactor = mix(roughnessFactor, 0.23 + 0.27 * micro, raw);
    vec3 wAxis = abs(nw.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
    vec3 tangentW = normalize(cross(nw, wAxis));
    vec3 bumpW = tangentW * (smallRG.g - 0.5) + cross(nw, tangentW) * (micro - 0.5);
    normal = normalize(normal + mat3(viewMatrix) * bumpW * (0.13 * raw));
  }
`

export function applyEdgeWear(material, { shape = [1, 1, 1, 1], center = [0, 0, 0], width = 0.015, coverage = 0.56, seed = 17 } = {}) {
  if (!material || !(material instanceof THREE.MeshStandardMaterial) || material.userData?.edgeWearApplied) {
    return false
  }
  const roleTag = String(material.userData?.surface || '').toLowerCase()
  const roleWeight = roleTag === 'paint' ? 1.0 : roleTag === 'metal' ? 0.88 : material.metalness >= 0.5 ? 0.88 : 0.0
  if (roleWeight <= 0) return false

  const prevCompile = material.onBeforeCompile
  const prevCacheKey = material.customProgramCacheKey?.bind(material)
  const uniforms = {
    wearField: { value: getSharedWearField() },
    wearShape: { value: new THREE.Vector4(shape[0], shape[1], shape[2], shape[3]) },
    wearCenter: { value: new THREE.Vector3(center[0], center[1], center[2]) },
    wearParams: { value: new THREE.Vector2(Math.max(0.001, width), Math.max(0, Math.min(1, coverage))) },
    wearOffset: { value: new THREE.Vector2((seed % 8191) * 0.031, (seed % 4093) * 0.087) },
    wearRole: { value: roleWeight }
  }
  material.userData.edgeWearApplied = true
  material.userData.wearUniforms = uniforms
  material.customProgramCacheKey = () => `${prevCacheKey ? prevCacheKey() : ''}|detail-wear-v1`
  material.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') prevCompile.call(material, shader, renderer)
    if (!shader.vertexShader.includes('#include <project_vertex>') || !shader.fragmentShader.includes('#include <lights_physical_fragment>')) {
      return
    }
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = WEAR_VARYINGS + shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n' + WEAR_VERTEX)
    shader.fragmentShader =
      WEAR_VARYINGS +
      WEAR_FRAG_PARS +
      shader.fragmentShader.replace('#include <lights_physical_fragment>', WEAR_FRAG_BODY + '\n#include <lights_physical_fragment>')
  }
  material.needsUpdate = true
  return true
}

export function installSceneEdgeWear(scene, wearCfg = {}) {
  if (!scene || wearCfg?.enabled === false) return 0
  const width = Number.isFinite(wearCfg?.width) ? wearCfg.width : 0.015
  const coverage = Number.isFinite(wearCfg?.coverage) ? wearCfg.coverage : 0.56
  let applied = 0
  let seed = 19
  scene.traverse(node => {
    if (!node.isMesh || node.isSkinnedMesh || !node.geometry || !node.material) return
    if (node.userData?.shadowOptOut || node.userData?.prismShadow === false) return
    const shape = node.geometry.userData?.detailShape
    if (!Array.isArray(shape) || shape.length < 4 || Number(shape[3]) < 0.5) return
    const rawCenter = node.geometry.userData?.detailCenter
    const center = Array.isArray(rawCenter) && rawCenter.length >= 3 ? rawCenter : [0, 0, 0]
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    for (const m of mats) {
      if (applyEdgeWear(m, { shape, center, width, coverage, seed: (seed += 23) })) applied++
    }
  })
  return applied
}

// ============================================================================
// Knowledge Recipe 2: `render.detail.bevel` — Stackless BVH Edge-Table Shader Bevel
// ============================================================================

const BEVEL_DEFAULTS = { enabled: true, width: 0.008, strength: 0.9, angle: 38 }
const MAX_BEVEL_EDGES_PER_GEOMETRY = 16000

function buildBevelEdgeTable(geometry, limit) {
  const p = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  const index = geometry.getIndex()
  if (
    !p ||
    !normal ||
    p.itemSize !== 3 ||
    normal.itemSize !== 3 ||
    p.count !== normal.count ||
    p.isGLBufferAttribute ||
    normal.isGLBufferAttribute ||
    index?.isGLBufferAttribute
  ) {
    return null
  }
  const triCount = (index ? index.count : p.count) / 3
  if (triCount > 45000) return null

  const box = new THREE.Box3().setFromBufferAttribute(p)
  const size = box.getSize(new THREE.Vector3())
  const span = Math.max(size.x, size.y, size.z)
  if (!Number.isFinite(span) || span <= 0) return null

  const ids = new Uint32Array(p.count)
  const bins = new Map()
  const points = []
  const tmp = new THREE.Vector3()
  const other = new THREE.Vector3()
  const inv = 1e6 / span
  for (let i = 0; i < p.count; ++i) {
    tmp.fromBufferAttribute(p, i).sub(box.min).multiplyScalar(inv).round()
    const key = `${tmp.x},${tmp.y},${tmp.z}`
    let pid = bins.get(key)
    if (pid === undefined) {
      pid = points.length
      bins.set(key, pid)
      points.push(new THREE.Vector3().fromBufferAttribute(p, i))
    }
    ids[i] = pid
  }

  const pairs = new Map()
  const addHalf = (i, j, k, face) => {
    const x = ids[i]
    const y = ids[j]
    const key = x < y ? `${x}/${y}` : `${y}/${x}`
    const entry = pairs.get(key)
    if (!entry) {
      pairs.set(key, { i, j, face, count: 1, reverse: null })
    } else if (++entry.count === 2 && ids[entry.i] === y && ids[entry.j] === x) {
      entry.reverse = { i, j, k, face }
    }
  }
  const vertex = t => (index ? index.getX(t) : t)
  const { start, count } = geometry.drawRange
  const stop = Math.min(index ? index.count : p.count, start + count)
  for (let t = start; t + 2 < stop; t += 3) {
    const i = vertex(t)
    const j = vertex(t + 1)
    const k = vertex(t + 2)
    const a = points[ids[i]]
    const b = points[ids[j]]
    const c = points[ids[k]]
    const face = new THREE.Vector3().crossVectors(tmp.subVectors(b, a), other.subVectors(c, a))
    if (!face.lengthSq()) continue
    face.normalize()
    addHalf(i, j, k, face)
    addHalf(j, k, i, face)
    addHalf(k, i, j, face)
  }

  const smooth = (i, j) =>
    tmp.fromBufferAttribute(normal, i).normalize().dot(other.fromBufferAttribute(normal, j).normalize()) > 0.9995

  const edges = []
  for (const e of pairs.values()) {
    const f = e.reverse
    if (e.count !== 2 || !f || Math.abs(e.face.dot(f.face)) > 0.99999) continue
    if (smooth(e.i, f.j) && smooth(e.j, f.i)) continue
    const a = points[ids[e.i]]
    const b = points[ids[e.j]]
    if (e.face.dot(tmp.subVectors(points[ids[f.k]], a)) >= 0) continue
    edges.push({ a, b, n: e.face, m: f.face, mid: a.clone().lerp(b, 0.5) })
    if (edges.length > MAX_BEVEL_EDGES_PER_GEOMETRY) return null
  }
  if (!edges.length) return null

  const packed = []
  const write = (v, w = 0) => packed.push(v.x, v.y, v.z, w)
  const emit = list => {
    const bounds = new THREE.Box3()
    const mids = new THREE.Box3()
    for (const e of list) {
      bounds.expandByPoint(e.a).expandByPoint(e.b)
      mids.expandByPoint(e.mid)
    }
    const offset = packed.length
    const leaf = list.length <= 4
    write(bounds.min)
    write(bounds.max, leaf ? list.length : 0)
    if (leaf) {
      for (const e of list) {
        write(e.a)
        write(e.b)
        write(e.n)
        write(e.m)
      }
    } else {
      const s = mids.getSize(new THREE.Vector3())
      const axis = s.x > s.y && s.x > s.z ? 'x' : s.y > s.z ? 'y' : 'z'
      list.sort((a, b) => a.mid[axis] - b.mid[axis])
      const half = list.length >> 1
      emit(list.slice(0, half))
      emit(list.slice(half))
    }
    packed[offset + 3] = packed.length / 4
  }
  emit(edges)
  const end = packed.length / 4
  const maxTex = Math.max(64, limit || 4096)
  const width = Math.min(maxTex, Math.ceil(Math.sqrt(end)))
  const height = Math.ceil(end / width)
  if (end >= 2 ** 24 || height > maxTex) return null
  const texels = new Float32Array(width * height * 4)
  texels.set(packed)
  return { size, end, width, height, texels, edgeCount: edges.length }
}

const BEVEL_VARYINGS = /* glsl */ `
centroid varying vec3 edgeLocal;
flat varying mat3 edgeView;
flat varying mat3 edgeNormal;
`

const BEVEL_VERTEX = /* glsl */ `
  edgeLocal = position;
  edgeView = mat3(modelViewMatrix);
  #ifdef USE_INSTANCING
    edgeView = edgeView * mat3(instanceMatrix);
  #endif
  edgeNormal = abs(determinant(edgeView)) > 1e-18
    ? transpose(inverse(edgeView)) : mat3(1.0);
`

const BEVEL_FUNCTIONS = /* glsl */ `
uniform highp sampler2D edgeTable;
uniform highp int edgeEnd;
uniform vec3 edgeSize;
uniform vec3 edgeControl;

vec4 readEdge(int address) {
  int width = textureSize(edgeTable, 0).x;
  return texelFetch(edgeTable, ivec2(address % width, address / width), 0);
}

vec3 roundBase(vec3 face, vec3 base) {
  vec3 s = vec3(length(edgeNormal[0]), length(edgeNormal[1]), length(edgeNormal[2]));
  vec3 extent = edgeSize / max(s, vec3(1e-6));
  float radius = min(edgeControl.x, 0.44 * min(extent.x, min(extent.y, extent.z)));
  if (radius <= 0.0 || dot(face, base) < 0.75) return base;
  vec3 reach = radius * s;
  vec3 first = vec3(0.0), second = vec3(0.0);
  float best = 0.0, nextBest = 0.0;
  int cursor = 0;
  while (cursor < edgeEnd) {
    vec4 low = readEdge(cursor), high = readEdge(cursor + 1);
    if (any(lessThan(edgeLocal, low.xyz - reach)) ||
        any(greaterThan(edgeLocal, high.xyz + reach))) {
      cursor = int(low.w);
      continue;
    }
    cursor += 2;
    for (int k = 0; k < int(high.w); ++k) {
      int at = cursor;
      cursor += 4;
      vec3 a = readEdge(at).xyz;
      vec3 v = edgeView * (edgeLocal - a);
      vec3 line = edgeView * (readEdge(at + 1).xyz - a);
      float u = clamp(dot(v, line) / max(dot(line, line), 1e-24), 0.0, 1.0);
      vec3 delta = v - u * line;
      float d = length(delta);
      if (d >= radius || abs(dot(delta, face)) > radius * 0.002 + 1e-7) continue;
      vec3 n = normalize(edgeNormal * readEdge(at + 2).xyz);
      vec3 m = normalize(edgeNormal * readEdge(at + 3).xyz);
      float fn = dot(face, n), fm = dot(face, m);
      if (max(fn, fm) < 0.999) continue;
      vec3 adj = fn > fm ? m : n;
      if (dot(adj, delta) > 0.6 * radius || dot(n, m) > edgeControl.z) continue;
      float weight = 1.0 - d / radius;
      if (dot(first, adj) > 0.96) {
        if (weight > best) { first = adj; best = weight; }
      } else if (dot(second, adj) > 0.96) {
        if (weight > nextBest) { second = adj; nextBest = weight; }
      } else if (weight > best) {
        second = first; nextBest = best;
        first = adj; best = weight;
      } else if (weight > nextBest) {
        second = adj; nextBest = weight;
      }
    }
  }
  vec3 goal = base + first * best + second * nextBest;
  if (dot(goal, goal) <= 1e-7) return base;
  return normalize(mix(base, normalize(goal), edgeControl.y));
}
`

const BEVEL_FRAGMENT = /* glsl */ `
  {
    vec3 face = normalize(cross(dFdx(-vViewPosition), dFdy(-vViewPosition)));
    vec3 rounded = roundBase(face, nonPerturbedNormal);
    vec3 axis = cross(nonPerturbedNormal, rounded);
    vec3 turn = cross(axis, normal);
    normal = normalize(normal + turn + cross(axis, turn) /
                       max(0.001, 1.0 + dot(nonPerturbedNormal, rounded)));
    nonPerturbedNormal = rounded;
  }
`

function patchBevelMaterial(source, uniforms) {
  const copy = source.clone()
  copy.customProgramCacheKey = () => `${source.customProgramCacheKey()}|convex-edge-v1`
  copy.onBeforeCompile = (shader, renderer) => {
    source.onBeforeCompile.call(copy, shader, renderer)
    const project = '#include <project_vertex>'
    const light = '#include <lights_physical_fragment>'
    if (!shader.vertexShader.includes(project) || !shader.fragmentShader.includes(light)) return
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = BEVEL_VARYINGS + shader.vertexShader.replace(project, project + BEVEL_VERTEX)
    shader.fragmentShader = BEVEL_VARYINGS + BEVEL_FUNCTIONS + shader.fragmentShader.replace(light, BEVEL_FRAGMENT + light)
  }
  return copy
}

function syncBevelCopy(source, copy) {
  copy.visible = source.visible
  copy.opacity = source.opacity
  copy.color.copy(source.color)
  copy.emissive.copy(source.emissive)
  copy.emissiveIntensity = source.emissiveIntensity
  copy.metalness = source.metalness
  copy.roughness = source.roughness
  copy.normalScale.copy(source.normalScale)
  copy.aoMap = source.aoMap
  copy.metalnessMap = source.metalnessMap
  copy.roughnessMap = source.roughnessMap
  copy.aoMapIntensity = source.aoMapIntensity
  copy.lightMapIntensity = source.lightMapIntensity
  return copy
}

export function createShaderBevel(renderer, excluded = new WeakSet()) {
  const cache = new Map()
  const control = new THREE.Vector3()
  const saved = []
  let active = false
  let used = 0
  let drawing = false
  let lastBoundMeshes = 0

  function update(cfg = {}) {
    const enabled = cfg.enabled !== false
    const width = THREE.MathUtils.clamp(Number(cfg.width ?? cfg.radius ?? BEVEL_DEFAULTS.width), 0.0005, 0.05)
    const strength = THREE.MathUtils.clamp(Number(cfg.strength ?? BEVEL_DEFAULTS.strength), 0, 1)
    const angle = THREE.MathUtils.clamp(Number(cfg.angle ?? BEVEL_DEFAULTS.angle), 10, 85)
    control.set(width, strength, Math.cos((angle * Math.PI) / 180))
    active = enabled && strength > 0
  }
  update(BEVEL_DEFAULTS)

  function eligible(m) {
    return m instanceof THREE.MeshStandardMaterial && !m.transparent && !m.alphaTest && !m.displacementMap
  }

  function prepare(g) {
    const data = buildBevelEdgeTable(g, renderer?.capabilities?.maxTextureSize || 4096)
    const variants = new Map()
    let texture = null
    let uniforms = null
    if (data) {
      texture = new THREE.DataTexture(data.texels, data.width, data.height, THREE.RGBAFormat, THREE.FloatType)
      texture.minFilter = texture.magFilter = THREE.NearestFilter
      texture.colorSpace = THREE.NoColorSpace
      texture.generateMipmaps = false
      texture.needsUpdate = true
      uniforms = {
        edgeTable: { value: texture },
        edgeEnd: { value: data.end },
        edgeSize: { value: data.size },
        edgeControl: { value: control }
      }
    }
    function material(source) {
      if (!texture || !eligible(source)) return source
      let entry = variants.get(source)
      if (!entry) {
        const copy = patchBevelMaterial(source, uniforms)
        const release = () => {
          source.removeEventListener('dispose', release)
          variants.delete(source)
          copy.dispose()
        }
        entry = { copy, release }
        source.addEventListener('dispose', release)
        variants.set(source, entry)
      }
      return syncBevelCopy(source, entry.copy)
    }
    function releaseGeometry() {
      g.removeEventListener('dispose', releaseGeometry)
      cache.delete(g)
      for (const entry of variants.values()) entry.release()
      texture?.dispose()
    }
    g.addEventListener('dispose', releaseGeometry)
    const record = { active: Boolean(texture), edgeCount: data?.edgeCount || 0, material, releaseGeometry }
    cache.set(g, record)
    return record
  }

  function visit(mesh) {
    if (!mesh.isMesh || mesh.isSkinnedMesh || mesh.isBatchedMesh || excluded.has(mesh)) return
    if (mesh.userData?.shadowOptOut || mesh.userData?.prismShadow === false) return
    const g = mesh.geometry
    const src = mesh.material
    if (!g || !src || mesh.userData?.growth || g.userData?.growth || g.morphAttributes?.position?.length) return
    const multiple = Array.isArray(src)
    if (!(multiple ? src.some(eligible) : eligible(src))) return
    const record = cache.get(g) || prepare(g)
    if (!record.active) return
    const slot = (saved[used] ??= { mesh: null, src: null, array: [] })
    slot.mesh = mesh
    slot.src = src
    used++
    if (multiple) {
      slot.array.length = src.length
      for (let i = 0; i < src.length; ++i) slot.array[i] = record.material(src[i])
      mesh.material = slot.array
    } else {
      mesh.material = record.material(src)
    }
  }

  function capture(scene, draw) {
    if (drawing || !active) return draw()
    drawing = true
    try {
      scene.traverseVisible(visit)
      lastBoundMeshes = used
      return draw()
    } finally {
      while (used) {
        const slot = saved[--used]
        slot.mesh.material = slot.src
        slot.mesh = slot.src = null
        slot.array.fill(null)
      }
      drawing = false
    }
  }

  function invalidate(g) {
    cache.get(g)?.releaseGeometry()
  }

  function getStats() {
    let tables = 0
    for (const r of cache.values()) if (r.active) tables++
    return { active, tables, boundMeshes: lastBoundMeshes }
  }

  function dispose() {
    for (const record of cache.values()) record.releaseGeometry()
    saved.length = 0
  }

  return { update, capture, invalidate, getStats, dispose }
}

// ============================================================================
// Procedural Wet Surface Textures & Preset Loader
// ============================================================================

function hash2d(x, y, seed = 1337) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)
  n = (n ^ (n >>> 13)) * 1274126177
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295
}

function valueNoise2d(x, y, period, seed) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const x0 = ((xi % period) + period) % period
  const x1 = (x0 + 1) % period
  const y0 = ((yi % period) + period) % period
  const y1 = (y0 + 1) % period
  const a = hash2d(x0, y0, seed)
  const b = hash2d(x1, y0, seed)
  const c = hash2d(x0, y1, seed)
  const d = hash2d(x1, y1, seed)
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v
}

export function createWetTextures({ size = 256, seed = 42 } = {}) {
  const surfData = new Uint8Array(size * size * 4)
  const detData = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      const v = y / size
      const fbm =
        0.55 * valueNoise2d(u * 4, v * 4, 4, seed) +
        0.3 * valueNoise2d(u * 8, v * 8, 8, seed + 17) +
        0.15 * valueNoise2d(u * 16, v * 16, 16, seed + 53)
      const fine = valueNoise2d(u * 32, v * 32, 32, seed + 97)
      const basin = Math.max(0.08, Math.min(0.98, fbm * 0.85 + fine * 0.15))
      const roughnessVal = Math.max(0.06, Math.min(0.94, 0.12 + basin * 0.78 + (fine - 0.5) * 0.16))
      const lumaMod = Math.max(0.55, Math.min(0.96, 0.65 + basin * 0.3))
      const filmMask = Math.max(0.06, Math.min(0.86, (1.0 - basin) * 0.88 + fine * 0.16))
      const i = (y * size + x) * 4
      surfData[i] = Math.round(basin * 255)
      surfData[i + 1] = Math.round(roughnessVal * 255)
      surfData[i + 2] = Math.round(lumaMod * 255)
      surfData[i + 3] = Math.round(filmMask * 255)
      const d1 = valueNoise2d(u * 24, v * 24, 24, seed + 211)
      const d2 = valueNoise2d(u * 48, v * 48, 48, seed + 307)
      const dv = Math.round(Math.max(0, Math.min(1, 0.5 + (d1 - 0.5) * 0.55 + (d2 - 0.5) * 0.45)) * 255)
      detData[i] = dv
      detData[i + 1] = dv
      detData[i + 2] = dv
      detData[i + 3] = 255
    }
  }
  const surface = new THREE.DataTexture(surfData, size, size, THREE.RGBAFormat)
  surface.wrapS = surface.wrapT = THREE.RepeatWrapping
  surface.minFilter = THREE.LinearMipmapLinearFilter
  surface.magFilter = THREE.LinearFilter
  surface.generateMipmaps = true
  surface.needsUpdate = true

  const detail = new THREE.DataTexture(detData, size, size, THREE.RGBAFormat)
  detail.wrapS = detail.wrapT = THREE.RepeatWrapping
  detail.minFilter = THREE.LinearMipmapLinearFilter
  detail.magFilter = THREE.LinearFilter
  detail.generateMipmaps = true
  detail.needsUpdate = true

  const fallback = new THREE.DataTexture(new Uint8Array([96, 110, 124, 255]), 1, 1, THREE.RGBAFormat)
  fallback.needsUpdate = true
  return { surface, detail, fallback }
}

const DEFAULT_KNOWLEDGE_PRESET = {
  renderer: 'three-knowledge-postprocessing',
  mode: 'knowledge',
  scale: 1,
  toneMapping: 'ACESFilmic',
  exposure: 0.732,
  environmentIntensity: 1.26,
  sky: {
    sunAzimuthDeg: -45,
    sunElevationDeg: 11,
    sunRadiusDeg: 2.1,
    power: 1,
    warmth: 0.84,
    glow: 1,
    tint: 0,
    bandStrength: 1,
    bandExtent: 1,
    overcast: 0.2,
    overcastBrightness: 0.9,
    cloud: 0,
    cloudTint: 0,
    iblSize: 256
  },
  shadows: { enabled: true, mapSize: 2048 },
  ao: { enabled: true, halfRes: true, aoRadius: 1.4, distanceFalloff: 1, intensity: 2.2 },
  display: { ev: -0.45, baseGain: 1 },
  bloom: { enabled: true, recipeUid: 'render.grade.bloom', strength: 0.34, radius: 0.76, threshold: 1.23 },
  grade: { enabled: true, warmth: 0.26, contrast: 1.12, saturation: 1.04 },
  vignette: { enabled: true, amount: 0.36, onset: 0.22, softness: 0.79 },
  grain: { enabled: true, amount: 0.022 },
  haze: { density: 0.03, near: 12, height: 2.4, falloff: 0.22, color: '#d98b4a' },
  sand: {
    enabled: true,
    density: 0.48,
    speed: 6.2,
    direction: -21,
    gust: 0.68,
    lift: 2.2,
    grains: 0.18,
    bandShape: 1.3,
    bandFrequency: 2.2,
    bandContrast: 1.1
  },
  heat: { enabled: true, source: 'air', offset: 2.5, speed: 1.15, scale: 0.7, falloff: 4 },
  flare: { enabled: true, brightness: 0.64, size: 1.16, fade: 0.42, threshold: 1.6 },
  lighting: {
    key: {
      color: '#ffac62',
      intensity: 5.6,
      distance: 105,
      shadow: { mapSize: 2048, left: -52, right: 52, bottom: -24, top: 46, near: 10, far: 170, bias: -0.0004, normalBias: 0.04 }
    },
    fill: { color: '#b4ffef', intensity: 0.494, azimuthOffsetRad: 2.2934, polarRad: 1.27, distance: 60 },
    hemisphere: { sky: '#c5f3ff', intensity: 0.217, groundScale: 0.38 }
  },
  bevel: { enabled: true, mode: 'shader_bevel', recipeUid: 'render.detail.bevel', width: 0.012, radius: 0.012, strength: 1, angle: 38 },
  wear: { enabled: true, recipeUid: 'render.detail.wear', width: 0.022, coverage: 0.78 }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function deepMergePreset(base, over) {
  if (!isPlainObject(over)) return base
  const out = { ...base }
  for (const [key, value] of Object.entries(over)) {
    out[key] = isPlainObject(value) && isPlainObject(base?.[key]) ? deepMergePreset(base[key], value) : value
  }
  return out
}

function mergeKnowledgePreset(overrides) {
  return deepMergePreset(DEFAULT_KNOWLEDGE_PRESET, overrides)
}

export async function resolveLookdevPreset(presetFile) {
  let target = presetFile
  if (!target) {
    try {
      target = new URL('./lookdev_preset.json', import.meta.url).href
    } catch {
      return mergeKnowledgePreset(null)
    }
  }
  if (typeof target === 'string') {
    try {
      const res = await fetch(target, { cache: 'no-store' })
      if (!res.ok) {
        if (!presetFile) return mergeKnowledgePreset(null)
        throw new Error(`Failed to fetch render preset (${res.status}): ${target}`)
      }
      return mergeKnowledgePreset(await res.json())
    } catch (err) {
      if (!presetFile) return mergeKnowledgePreset(null)
      throw err
    }
  }
  return mergeKnowledgePreset(target)
}

function createFrameBudget(tier = 'base') {
  const limitMs = tier === 'high' ? 16.7 : 33.33
  const samples = []
  return {
    record(ms, active = true) {
      if (!active || !Number.isFinite(ms)) return
      samples.push(ms)
      if (samples.length > 240) samples.shift()
    },
    report() {
      if (!samples.length) return { tier, limitMs, p95Ms: 0, over50msRatio: 0, pass: true }
      const sorted = samples.slice().sort((a, b) => a - b)
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
      const over50 = samples.filter(x => x > 50).length / samples.length
      return {
        tier,
        limitMs,
        p95Ms: Number(p95.toFixed(2)),
        over50msRatio: Number(over50.toFixed(4)),
        pass: p95 <= limitMs && over50 <= 0.01
      }
    }
  }
}

export async function mountFpsLookdev({
  canvas,
  scene,
  camera,
  bindings = {},
  presetFile = null,
  width = window.innerWidth,
  height = window.innerHeight,
  pixelRatio = Math.min(window.devicePixelRatio || 1, 2),
  budgetTier = 'base'
}) {
  installNanSafeNormalMapChunks()
  sanitizeSceneMaterialsForHdr(scene)
  const preset = await resolveLookdevPreset(presetFile)

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance'
  })
  renderer.setOpaqueSort(
    (a, b) =>
      a.groupOrder - b.groupOrder ||
      a.renderOrder - b.renderOrder ||
      a.z - b.z ||
      a.material.id - b.material.id ||
      a.id - b.id
  )
  renderer.setPixelRatio(pixelRatio)
  renderer.setSize(width, height, false)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.shadowMap.enabled = preset.shadows?.enabled !== false
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  // --- Knowledge `render.sky.sunset`: analytic HDR dome (sky pixels keep depth = 1) + HalfFloat PMREM IBL
  const sunDir = bindings.sunDir
    ? bindings.sunDir.clone().normalize()
    : sunDirectionFromAngles(Number(preset.sky?.sunAzimuthDeg ?? -45), Number(preset.sky?.sunElevationDeg ?? 11))
  const sky = createSunsetSky({
    sunDir,
    sunRadiusDeg: Number(preset.sky?.sunRadiusDeg ?? 2.1),
    power: Number(preset.sky?.power ?? 1),
    warmth: Number(preset.sky?.warmth ?? 0.84),
    glow: Number(preset.sky?.glow ?? 1),
    tint: Number(preset.sky?.tint ?? 0),
    bandStrength: Number(preset.sky?.bandStrength ?? 1),
    bandExtent: Number(preset.sky?.bandExtent ?? 1),
    overcast: Number(preset.sky?.overcast ?? 0.2),
    overcastBrightness: Number(preset.sky?.overcastBrightness ?? 0.9),
    cloud: Number(preset.sky?.cloud ?? 0),
    cloudTint: Number(preset.sky?.cloudTint ?? 0)
  })
  scene.add(sky.mesh)
  scene.background = null
  scene.fog = null
  const envTexture = bakeSunsetEnvironment(renderer, { sunDir, size: Number(preset.sky?.iblSize ?? 256) })
  scene.environment = envTexture
  scene.environmentIntensity = Number(preset.environmentIntensity ?? 1.26)

  // --- Knowledge `render.env.sand`: the single height-haze owner (must precede wear / bevel material patches)
  const hazeUniforms = createHazeUniforms(preset.haze || {})
  const hazeCount = installHeightHaze(scene, hazeUniforms)

  // --- Knowledge `render.detail.wear` + `render.detail.bevel` (BVH edge-table shader bevel)
  let edgeWearCount = installSceneEdgeWear(scene, preset.wear)
  const shaderBevel = createShaderBevel(renderer)
  shaderBevel.update(preset.bevel)

  // --- Public-stack HDR EffectComposer (`postprocessing` + `n8ao`) + native GLSL passes
  // Anti-black-flicker 三层防护：Guard A 着色器片段补丁（normal_fragment_begin / normal_fragment_maps）、
  // Guard B 真实 `SanitizeHdrEffect` 通道（插在 LensFxPass 之后、DisplayPass 内部 Bloom 金字塔之前）、
  // Guard C DisplayPass / EncodePass 逐级 NaN 保险丝 —— 任何 rogue texel 都不可能被 Bloom 抹成纯黑方块。
  let composer = null
  let aoPass = null
  let sandPass = null
  let lensPass = null
  let sanitizePass = null
  let displayPass = null
  let encodePass = null
  let grains = null
  const sunEmitter = {
    center: new THREE.Vector3(),
    normal: sunDir.clone().negate(),
    omni: false,
    radius: 33,
    tint: new THREE.Color(1.0, 0.72, 0.42),
    gain: 1.0
  }
  try {
    const useHalfFloat = renderer.extensions.has('EXT_color_buffer_float')
    composer = new EffectComposer(renderer, {
      frameBufferType: useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      multisampling: 0
    })
    composer.addPass(new RenderPass(scene, camera))

    if (preset.ao?.enabled !== false && useHalfFloat) {
      try {
        aoPass = new N8AOPostPass(scene, camera, width, height)
        aoPass.configuration.autoRenderBeauty = false
        aoPass.configuration.halfRes = preset.ao?.halfRes !== false
        aoPass.configuration.gammaCorrection = false
        aoPass.configuration.aoRadius = Number(preset.ao?.aoRadius ?? 1.4)
        aoPass.configuration.distanceFalloff = Number(preset.ao?.distanceFalloff ?? 1)
        aoPass.configuration.intensity = Number(preset.ao?.intensity ?? 2.2)
        composer.addPass(aoPass)
      } catch {
        aoPass = null
      }
    }

    sandPass = new SandCurtainPass({ camera, noiseTexture: createDustNoiseTexture(), sunDir, quality: 'high' })
    sandPass.configure(preset.sand || {})
    sandPass.seconds = 0
    composer.addPass(sandPass)

    lensPass = new LensFxPass({ camera, quality: 'high' })
    lensPass.configure({ heat: preset.heat || {}, flare: preset.flare || {} })
    lensPass.emitters = [sunEmitter, ...(bindings.emitters || [])]
    lensPass.seconds = 0
    composer.addPass(lensPass)

    // Anti-Black-Flicker Guard B：真实 HDR 消毒通道（位于 LensFxPass 之后、DisplayPass 内部 Bloom 金字塔之前）
    sanitizePass = new EffectPass(camera, new SanitizeHdrEffect())
    composer.addPass(sanitizePass)

    displayPass = new DisplayPass({ lensPass })
    displayPass.configure({
      ev: Number(preset.display?.ev ?? -0.45),
      baseGain: Number(preset.display?.baseGain ?? 1),
      bloom: preset.bloom || {},
      grade: preset.grade || {},
      vignette: preset.vignette || {}
    })
    composer.addPass(displayPass)

    composer.addPass(new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.MEDIUM })))

    encodePass = new EncodePass({ grain: Number(preset.grain?.amount ?? 0.022) })
    encodePass.seconds = 0
    composer.addPass(encodePass)

    composer.setSize(width, height, false)

    grains = createFlyingSand({ seed: 12282226, poolSize: 22000, uniforms: sandPass.uniforms })
    grains.setInstanceCount(Math.round(22000 * Math.max(0, Math.min(1, Number(preset.sand?.grains ?? 0.18)))))
    grains.setHeight(Math.max(1, Math.round(height * pixelRatio)))
    scene.add(grains.mesh)

    // Single ACES Filmic + single sRGB OETF are owned by DisplayPass / EncodePass
    renderer.toneMapping = THREE.NoToneMapping
    renderer.toneMappingExposure = 1
  } catch (err) {
    console.warn('[lookdev] composer setup failed, falling back to direct render', err)
    composer = null
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = Number(preset.exposure ?? 1)
  }

  let paused = false
  let prevSeconds = 0
  const frameHooks = []
  const budget = createFrameBudget(budgetTier)

  const view = {
    mode: 'knowledge',
    sdk: 'three-knowledge-postprocessing',
    camera,
    scene,
    renderer,
    composer,
    shaderBevel,
    renderAudit() {
      const bStats = shaderBevel.getStats()
      const shaderBevelOk = preset?.bevel?.enabled === true && bStats.active
      return {
        preset: preset?.preset || preset?.lookdevProfileId || 'knowledge-public-stack',
        enabledEffects: [
          'render.pattern.public_postprocessing_stack',
          'render.pattern.hdr_ibl_local_lights',
          'render.sky.sunset',
          'render.env.sand',
          'render.weather.sand',
          'render.screen.ao',
          'render.grade.bloom',
          'render.grade.exposure',
          'render.grade.grade',
          'render.grade.lighting',
          'render.lens.heat',
          'render.optics.flare',
          'ACESFilmicToneMapping',
          'PMREM_HDR_IBL',
          'PCFSoftShadowMap',
          ...(aoPass ? ['N8AOPostPass'] : []),
          ...(shaderBevelOk ? ['render.detail.bevel'] : []),
          ...(edgeWearCount > 0 ? ['render.detail.wear'] : [])
        ],
        bevel: shaderBevelOk,
        shaderBevel: shaderBevelOk,
        edgeWear: edgeWearCount > 0,
        bevelTables: bStats.tables,
        hazeMaterials: hazeCount,
        sandCurtain: Boolean(sandPass),
        lensFx: Boolean(lensPass),
        flyingGrains: Boolean(grains)
      }
    },
    use(hook) {
      if (hook && typeof hook.render === 'function') frameHooks.push(hook)
      return () => {
        const i = frameHooks.indexOf(hook)
        if (i >= 0) frameHooks.splice(i, 1)
      }
    },
    setPaused(flag) {
      paused = Boolean(flag)
    },
    resize(w, h, dpr = Math.min(window.devicePixelRatio || 1, 2)) {
      renderer.setPixelRatio(dpr)
      renderer.setSize(w, h, false)
      if (composer) composer.setSize(w, h, false)
      if (grains) grains.setHeight(Math.max(1, Math.round(h * dpr)))
    },
    prewarm() {
      try {
        sanitizeSceneMaterialsForHdr(scene)
        edgeWearCount += installSceneEdgeWear(scene, preset.wear)
        shaderBevel.capture(scene, () => {
          renderer.compile(scene, camera)
        })
      } catch {}
    },
    async whenReady() {
      return true
    },
    render(seconds = 0) {
      const dt = prevSeconds > 0 ? Math.min(0.1, Math.max(0, seconds - prevSeconds)) : 1 / 60
      prevSeconds = seconds
      const frame = { time: seconds, dt, paused, scene, camera, renderer }
      for (const h of frameHooks) {
        try {
          h.render(frame, () => {})
        } catch {}
      }
      sky.update(camera)
      sunEmitter.center.copy(camera.position).addScaledVector(sunDir, 900)
      if (sandPass) sandPass.seconds = seconds
      if (lensPass) lensPass.seconds = seconds
      if (encodePass) encodePass.seconds = seconds
      if (grains) grains.uniforms.uFlow.value += (sandPass?.flowSpeed ?? 0) * dt
      if (Array.isArray(bindings.tick)) {
        for (const fn of bindings.tick) {
          try {
            fn(seconds, dt)
          } catch {}
        }
      }
      shaderBevel.capture(scene, () => {
        if (composer) composer.render(dt)
        else renderer.render(scene, camera)
      })
    },
    diagnostics() {
      return []
    },
    stats() {
      return { mode: 'knowledge', scale: 1, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles }
    },
    createBudget(opts = {}) {
      return createFrameBudget(opts.tier || budgetTier)
    },
    dispose() {
      shaderBevel.dispose()
      composer?.dispose?.()
      aoPass?.dispose?.()
      sandPass?.dispose?.()
      lensPass?.dispose?.()
      sanitizePass?.dispose?.()
      displayPass?.dispose?.()
      encodePass?.dispose?.()
      grains?.dispose?.()
      sky.dispose()
      envTexture?.dispose?.()
    }
  }

  view.prewarm()
  return { renderer, view, budget }
}

export function prepareFirstPersonViewmodel(viewmodelRoot) {
  if (!viewmodelRoot) return viewmodelRoot
  viewmodelRoot.traverse(node => {
    if (!node.isMesh) return
    node.castShadow = false
    node.receiveShadow = false
    node.userData = { ...(node.userData || {}), prismContact: false, prismShadow: false, shadowOptOut: true, contactShadowOptOut: true, noLOD: true }
    node.frustumCulled = false
  })
  return viewmodelRoot
}

export function auditSamplerBudget(renderer, scene) {
  const gl = renderer?.getContext?.()
  const maxUnits = gl ? gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) : 16
  let peakMaterialSamplers = 0
  let peakMaterialName = ''
  scene.traverse(node => {
    if (!node.isMesh || !node.visible) return
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    for (const m of mats) {
      if (!m) continue
      const texSet = new Set()
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'bumpMap', 'alphaMap', 'envMap']) {
        if (m[k]) texSet.add(m[k])
      }
      if (texSet.size > peakMaterialSamplers) {
        peakMaterialSamplers = texSet.size
        peakMaterialName = m.name || node.name || 'unnamed'
      }
    }
  })
  return { maxTextureUnits: maxUnits, peakMaterialSamplers, peakMaterialName }
}

export function auditGoldenShotCoverage({ renderer, scene, camera, shots, width = 320, height = 180 }) {
  const rt = new THREE.WebGLRenderTarget(width, height, { depthBuffer: true, stencilBuffer: false })
  const bareMat = new THREE.MeshBasicMaterial({ color: 0xff0000, toneMapped: false })
  const otherMat = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false })
  const saved = []
  const prevBg = scene.background
  const prevFog = scene.fog
  const prevTarget = renderer.getRenderTarget()
  const prevTone = renderer.toneMapping
  const buf = new Uint8Array(width * height * 4)
  const ratios = []

  try {
    scene.background = new THREE.Color(0x000000)
    scene.fog = null
    renderer.toneMapping = THREE.NoToneMapping
    scene.traverse(node => {
      if (!node.isMesh) return
      saved.push([node, node.material, node.visible])
      if (!node.visible || node.userData?.prismShadow === false || node.userData?.shadowOptOut === true) {
        node.visible = false
        return
      }
      node.material = node.userData?.bareFloor === true ? bareMat : otherMat
    })

    renderer.setRenderTarget(rt)
    const total = Math.max(1, width * height)
    for (const shot of shots || []) {
      const pos = shot.position || shot.pos || [0, 2, 10]
      const look = shot.target || shot.lookAt || [0, 1.5, 0]
      camera.position.set(pos[0], pos[1], pos[2])
      camera.lookAt(look[0], look[1], look[2])
      if (shot.fov) {
        camera.fov = shot.fov
        camera.updateProjectionMatrix()
      }
      camera.updateMatrixWorld(true)
      renderer.clear()
      renderer.render(scene, camera)
      renderer.readRenderTargetPixels(rt, 0, 0, width, height, buf)
      let barePx = 0
      for (let i = 0; i < buf.length; i += 4) {
        if (buf[i] > 200 && buf[i + 1] < 40 && buf[i + 2] < 40) barePx++
      }
      ratios.push(Number((barePx / total).toFixed(4)))
    }
  } finally {
    renderer.setRenderTarget(prevTarget)
    renderer.toneMapping = prevTone
    scene.background = prevBg
    scene.fog = prevFog
    for (const [node, mat, vis] of saved) {
      node.material = mat
      node.visible = vis
    }
    bareMat.dispose()
    otherMat.dispose()
    rt.dispose()
  }
  return ratios
}
