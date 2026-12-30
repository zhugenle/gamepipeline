/**
 * Knowledge Recipes `render.env.sand` + `render.weather.sand` — sandstorm atmosphere (public `three` + `postprocessing`).
 *
 * - ONE height fog owner: `material.onBeforeCompile` injects `haze()` before `<opaque_fragment>` (never scene.fog / ShaderChunk fog).
 * - Dust curtains: 4 Beer-Lambert path bands integrated at low resolution, composited at full resolution against the
 *   scene depth with wavelength-dependent extinction and sun-forward in-scatter.
 * - Near flying sand: instanced wind-stretched streaks (single draw call, depth tested, no depth write).
 * - Wind: integrated speed (not phase) so scrubbing time is reversible and frame-rate independent.
 */
import * as THREE from 'three'
import { Pass } from 'postprocessing'

const WIND_OMEGA = [1.8, 3.71, 0.74]
const WIND_AMP = [0.44, 0.18, 0.27]
const BAND_STARTS = [0, 4, 11, 23]
const BAND_LENGTHS = [4, 7, 12, 24]

/** Deterministic sand wind: gust factor S, travelled distance R (m), volume surge G, instantaneous speed vS (m/s). */
export function sandWindAt(seconds, { speed = 6.2, gust = 0.68 } = {}) {
  const t = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  let s = 0
  let integral = 0
  for (let i = 0; i < 3; i++) {
    s += WIND_AMP[i] * Math.sin(WIND_OMEGA[i] * t)
    integral += (WIND_AMP[i] * (1 - Math.cos(WIND_OMEGA[i] * t))) / WIND_OMEGA[i]
  }
  const gustFactor = 1 + gust * s
  return {
    gustFactor,
    run: 0.36 * speed * (t + gust * integral),
    surge: 1 + 0.54 * (gustFactor - 1) * Math.min(1, speed),
    instantSpeed: speed * gustFactor
  }
}

/** 256^2 R8 periodic value noise (grid sizes 8/16/32/64/128, first amplitude 0.51, decay 0.5). */
export function createDustNoiseTexture(seed = 12282226) {
  const size = 256
  const grids = [8, 16, 32, 64, 128]
  let state = seed >>> 0
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const acc = new Float32Array(size * size)
  let amplitude = 0.51
  for (const k of grids) {
    const grid = Float32Array.from({ length: k * k }, () => rand())
    const at = (x, y) => grid[(((y % k) + k) % k) * k + (((x % k) + k) % k)]
    for (let y = 0; y < size; y++) {
      const v = (y * k) / size
      const iy = Math.floor(v)
      const fy = v - iy
      const sy = fy * fy * (3 - 2 * fy)
      for (let x = 0; x < size; x++) {
        const u = (x * k) / size
        const ix = Math.floor(u)
        const fx = u - ix
        const sx = fx * fx * (3 - 2 * fx)
        const top = at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx
        const bottom = at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx
        acc[y * size + x] += amplitude * (top * (1 - sy) + bottom * sy)
      }
    }
    amplitude *= 0.5
  }
  let max = 0
  for (let i = 0; i < acc.length; i++) max = Math.max(max, acc[i])
  const data = new Uint8Array(size * size)
  for (let i = 0; i < acc.length; i++) data[i] = Math.max(0, Math.min(255, Math.round((acc[i] / max) * 255)))
  const texture = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.UnsignedByteType)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.colorSpace = THREE.NoColorSpace
  texture.needsUpdate = true
  return texture
}

const HAZE_PARS = /* glsl */ `
varying vec3 vWorld;
uniform vec2 uFogFlow;
uniform vec3 uFog;
uniform float uFogNear;
uniform float uFogHeight;
uniform float uFogFalloff;
uniform float uFogDensity;
vec4 hash4(vec4 i){ vec4 a=fract(mod(i,4093.)*.1031); a*=a+33.33; return fract((a+a)*a); }
float noise3(vec3 p){
  vec3 f=smoothstep(vec3(0.),vec3(1.),fract(p));
  vec4 k=dot(floor(p),vec3(1.,157.,113.))+vec4(0.,1.,157.,158.);
  vec4 r=mix(hash4(k),hash4(k+113.),f.z);
  vec2 pair=mix(r.xy,r.zw,f.y);
  return mix(pair.x,pair.y,f.x);
}
vec3 haze(vec3 rgb, vec3 p){
  vec3 r=p-cameraPosition;
  float distanceM=length(r), path=distanceM-uFogNear;
  if(path<=0.) return rgb;
  vec3 dir=r/distanceM;
  int n=5;
  float ds=path/float(n), mass=0., radiance=0.;
  float fine=1.-smoothstep(1.8,5.,ds);
  for(int i=0;i<n;i++){
    float t=(float(i)+.5)*ds;
    vec3 s=cameraPosition+dir*(t+uFogNear);
    s.xz-=uFogFlow;
    vec3 q=s*vec3(.121,.56,.121)+vec3(.4,1.3,2.2);
    float f=noise3(q);
    if(fine>0.) f=mix(f,noise3(q.zxy*2.13+f*.72),.28*fine);
    float b=mix(.5,smoothstep(.28,.73,f),1.-smoothstep(3.,12.,ds));
    float alt=s.y-uFogHeight;
    float rho=exp(-max(0.,alt+(1.-2.*b)*1.25)*uFogFalloff)*(.24+1.78*b)*smoothstep(0.,6.5,t);
    mass+=rho;
    radiance+=rho*(.31+.34*smoothstep(-3.,2.8,alt*min(1.,uFogFalloff*6.))+.13*b);
  }
  float tau=uFogDensity*ds*mass;
  vec3 air=uFog*radiance/max(.0001,mass)*(.7+.48*smoothstep(2.,13.,path));
  return mix(air,rgb,exp(-tau));
}
`

/** Shared uniforms for the single height-fog owner (`render.env.sand` owns `grade.fog`). */
export function createHazeUniforms({
  density = 0.03,
  near = 12,
  height = 2.4,
  falloff = 0.22,
  color = '#d98b4a'
} = {}) {
  return {
    uFogFlow: { value: new THREE.Vector2(0, 0) },
    uFog: { value: new THREE.Color(color) },
    uFogNear: { value: near },
    uFogHeight: { value: height },
    uFogFalloff: { value: falloff },
    uFogDensity: { value: density }
  }
}

/** Injects `haze()` into every opaque MeshStandardMaterial of the scene, chaining existing onBeforeCompile hooks. */
export function installHeightHaze(scene, uniforms) {
  if (!scene || !uniforms) return 0
  let patched = 0
  scene.traverse(node => {
    if (!node.isMesh || !node.material) return
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    for (const material of mats) {
      if (!material || !material.isMeshStandardMaterial || material.transparent) continue
      if (material.userData?.sandHazeApplied) continue
      const prevCompile = material.onBeforeCompile
      const prevCacheKey = material.customProgramCacheKey?.bind(material)
      material.userData.sandHazeApplied = true
      material.customProgramCacheKey = () => `${prevCacheKey ? prevCacheKey() : ''}|sand-haze-v1`
      material.onBeforeCompile = (shader, renderer) => {
        if (typeof prevCompile === 'function') prevCompile.call(material, shader, renderer)
        if (!shader.vertexShader.includes('#include <project_vertex>')) return
        const opaque = shader.fragmentShader.includes('#include <opaque_fragment>')
          ? '#include <opaque_fragment>'
          : '#include <output_fragment>'
        if (!shader.fragmentShader.includes(opaque)) return
        Object.assign(shader.uniforms, uniforms)
        shader.vertexShader =
          'varying vec3 vWorld;\n' +
          shader.vertexShader.replace(
            '#include <project_vertex>',
            '#include <project_vertex>\n  vWorld = cameraPosition + (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;'
          )
        shader.fragmentShader =
          HAZE_PARS +
          shader.fragmentShader.replace(opaque, 'outgoingLight = haze(outgoingLight, vWorld);\n' + opaque)
      }
      material.needsUpdate = true
      patched++
    }
  })
  return patched
}

const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`

const INTEGRATE_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform mat4 uUnproject;
uniform vec3 uEye;
uniform bool uCover;
uniform float uFloor;
uniform sampler2D uDust;
uniform vec2 uWind;
uniform float uLift, uRun, uSurge;
uniform vec3 uBand;
uniform int uN;

vec3 ray(float z) {
  vec4 q = uUnproject * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  return q.xyz / q.w - uEye;
}
float outsideRoof(vec3 p) {
  if (!uCover) return 1.0;
  vec3 edge = vec3(abs(p.x + 4.0) - 2.0, p.y - uFloor - 3.0, abs(p.z + 2.0) - 2.0);
  return smoothstep(-.12, 0.0, max(edge.x, max(edge.y, edge.z)));
}
float N(float x, float y) { return texture2D(uDust, vec2(x, y) * .125).r; }
float field(vec3 p) {
  float h = max(p.y - uFloor, 0.0), z = h / uLift;
  float X = dot(p.xz, uWind), Y = dot(p.xz, vec2(-uWind.y, uWind.x));
  float bank = N(.14 * (X - uRun), .23 * Y + .09 * h);
  float curl = N(.28 * (X - 1.24 * uRun) + bank, .52 * h + .13 * Y - bank);
  float bend = curl * uBand.x;
  float streak = N(.29 * (X - 1.54 * uRun) * uBand.y + .4 * bend, .16 * Y * uBand.y + 2.18 * h - 1.65 * bend);
  float f = smoothstep(.37, .68, .58 * bank + .42 * curl);
  float plume = (.035 + 1.71 * f * f) * (1.0 - smoothstep(.16, 1.24 + .98 * f, z));
  float drift = 3.5 * uBand.z * smoothstep(.49, .77, streak + .22 * (curl - .5)) * exp(-1.4 * z);
  return outsideRoof(p) * (.24 * exp(-.31 * z) + uSurge * (plume + drift)) * (.31 + 1.37 * curl);
}
void main() {
  vec3 dir = normalize(ray(1.0));
  vec4 sums = vec4(0.0);
  for (int i = 0; i < 4; i++) {
    float stepM = vec4(4.0, 7.0, 12.0, 24.0)[i] / float(uN);
    for (int j = 0; j < uN; j++) {
      float t = vec4(0.0, 4.0, 11.0, 23.0)[i] + (float(j) + .5) * stepM;
      sums[i] += field(uEye + dir * t) * smoothstep(.35, 2.4, t);
    }
    sums[i] *= stepM;
  }
  gl_FragColor = sums;
}
`

const COMPOSITE_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform mat4 uUnproject;
uniform vec3 uEye;
uniform sampler2D uBase, uDepth, uColumns;
uniform vec3 uAir, uSun;
uniform float uDensity, uDirect;

vec3 ray(float z) {
  vec4 q = uUnproject * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  return q.xyz / q.w - uEye;
}
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 src = texelFetch(uBase, px, 0);
  vec3 delta = ray(texelFetch(uDepth, px, 0).r), v = normalize(delta);
  vec4 part = clamp((length(delta) - vec4(0.0, 4.0, 11.0, 23.0)) / vec4(4.0, 7.0, 12.0, 24.0), 0.0, 1.0);
  float path = dot(texture2D(uColumns, vUv), part);
  float tau = path * uDensity * (.044 + .101 * uDensity);
  vec3 T = exp(-tau * vec3(.94, 1.0, 1.32));
  float forward = pow(max(0.0, dot(v, uSun)), 8.0) * uDirect;
  vec3 albedo = mix(vec3(.68, .325, .115), vec3(.99, .625, .287), smoothstep(-.25, .47, v.y));
  vec3 L = uAir * (albedo * (.88 + .2 * uDirect) + vec3(.79, .51, .26) * forward);
  gl_FragColor = vec4(L * (1.0 - T) + src.rgb * T, src.a);
}
`

/**
 * Low-resolution 4-band integral + full-resolution depth-truncated composite.
 * Reads the composer colour buffer and the stable depth texture; writes linear HDR.
 */
export class SandCurtainPass extends Pass {
  constructor({ camera, noiseTexture, sunDir, quality = 'high' } = {}) {
    super('SandCurtainPass')
    this.needsDepthTexture = true
    // Pass prototype has a setter-only `mainCamera` accessor (no-op) - use an own field.
    this.viewCamera = camera
    this.quality = quality
    this.samples = quality === 'high' ? 5 : quality === 'standard' ? 3 : 2
    this.scaleDivisor = quality === 'high' ? 2 : quality === 'standard' ? 3 : 4
    this.columns = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false
    })
    this.columns.texture.name = 'SandCurtain.Columns'
    const shared = {
      uUnproject: { value: new THREE.Matrix4() },
      uEye: { value: new THREE.Vector3() },
      uCover: { value: false },
      uFloor: { value: 0 },
      uDust: { value: noiseTexture },
      uWind: { value: new THREE.Vector2(1, 0) },
      uLift: { value: 2.2 },
      uRun: { value: 0 },
      uSurge: { value: 1 },
      uBand: { value: new THREE.Vector3(1.3, 2.2, 1.1) },
      uN: { value: this.samples },
      uBase: { value: null },
      uDepth: { value: null },
      uColumns: { value: this.columns.texture },
      uAir: { value: new THREE.Color(1.181, 0.422, 0.327) },
      uSun: { value: (sunDir || new THREE.Vector3(0, 1, 0)).clone().normalize() },
      uDensity: { value: 0.48 },
      uDirect: { value: 0.336 }
    }
    this.uniforms = shared
    this.integrate = new THREE.ShaderMaterial({
      name: 'sand::integrate',
      uniforms: shared,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: INTEGRATE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false
    })
    this.composite = new THREE.ShaderMaterial({
      name: 'sand::composite',
      uniforms: shared,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: COMPOSITE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false
    })
    this.fullscreenMaterial = this.composite
    this.config = { enabled: true, density: 0.48, speed: 6.2, direction: -21, gust: 0.68, lift: 2.2, bandShape: 1.3, bandFrequency: 2.2, bandContrast: 1.1 }
  }

  configure(cfg = {}) {
    Object.assign(this.config, cfg)
    const c = this.config
    const theta = (c.direction * Math.PI) / 180
    this.uniforms.uWind.value.set(Math.cos(theta), Math.sin(theta))
    this.uniforms.uLift.value = c.lift
    this.uniforms.uDensity.value = c.density
    this.uniforms.uBand.value.set(c.bandShape, c.bandFrequency, c.bandContrast)
    this.enabled = c.enabled !== false && c.density > 0
  }

  setDepthTexture(depthTexture) {
    this.uniforms.uDepth.value = depthTexture
  }

  setSize(width, height) {
    this.columns.setSize(Math.max(1, Math.ceil(width / this.scaleDivisor)), Math.max(1, Math.ceil(height / this.scaleDivisor)))
  }

  render(renderer, inputBuffer, outputBuffer) {
    const camera = this.viewCamera
    if (!camera) {
      this.needsSwap = false
      return
    }
    const u = this.uniforms
    u.uUnproject.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse)
    u.uEye.value.setFromMatrixPosition(camera.matrixWorld)
    u.uBase.value = inputBuffer.texture
    const wind = sandWindAt(this.seconds || 0, this.config)
    u.uRun.value = wind.run
    u.uSurge.value = wind.surge
    this.flowSpeed = wind.instantSpeed

    const previous = renderer.getRenderTarget()
    this.fullscreenMaterial = this.integrate
    renderer.setRenderTarget(this.columns)
    renderer.render(this.scene, this.camera)
    this.fullscreenMaterial = this.composite
    renderer.setRenderTarget(this.renderToScreen ? null : outputBuffer)
    renderer.render(this.scene, this.camera)
    renderer.setRenderTarget(previous)
  }

  dispose() {
    this.columns.dispose()
    this.integrate.dispose()
    this.composite.dispose()
  }
}

const GRAIN_VERTEX = /* glsl */ `
attribute vec4 salt;
uniform vec2 uWind;
uniform float uRun, uFlow, uDensity, uLift, uHeight, uFloor;
uniform vec3 uAir;
uniform bool uCover;
varying vec2 vLocal;
varying vec4 vGrain;

float outsideRoof(vec3 p) {
  if (!uCover) return 1.0;
  vec3 edge = vec3(abs(p.x + 4.0) - 2.0, p.y - uFloor - 3.0, abs(p.z + 2.0) - 2.0);
  return smoothstep(-.12, 0.0, max(edge.x, max(edge.y, edge.z)));
}

void main() {
  float phi = 6.283185 * salt.w, t = uRun * (.77 + .52 * salt.z), f = salt.z * salt.z;
  vec2 q = salt.xy * 30.0 + uWind * 1.84 * t + vec2(-uWind.y, uWind.x) * .25 * sin(phi + .81 * t);
  q = mod(q - cameraPosition.xz + 15.0, 30.0) - 15.0;
  float y = uFloor + .05 + uLift * (1.84 * f + (.045 + .19 * f) * (1.0 + sin(phi + .93 * t)));
  vec3 world = vec3(q.x + cameraPosition.x, y, q.y + cameraPosition.z);
  vec4 view = viewMatrix * vec4(world, 1.0);
  float d = max(.1, -view.z);
  vec3 m = mat3(viewMatrix) * vec3(uWind.x, .15 * cos(phi + .93 * t), uWind.y);
  vec2 v = m.xy + view.xy * m.z / d;
  vec2 axis = normalize(v + vec2(.00001, 0.0));
  float r = clamp((.005 + .011 * salt.w) * uHeight / d, 1.28, 5.0);
  float trail = clamp(length(v) * uFlow * uHeight * .005 / d, 0.0, 15.0);
  vLocal = position.xy;
  vec2 px = axis * vLocal.x * (r + trail) + vec2(-axis.y, axis.x) * vLocal.y * r;
  gl_Position = projectionMatrix * view;
  gl_Position.xy += 2.0 * gl_Position.w / uHeight * px * vec2(projectionMatrix[0][0] / projectionMatrix[1][1], 1.0);
  float alpha = smoothstep(.65, 2.7, d) * (1.0 - smoothstep(8.0, 14.9, length(q))) * outsideRoof(world);
  vec3 c = mix(vec3(.073, .032, .011), vec3(2.3, 1.31, .53), step(.48, fract(phi * 5.71)));
  vGrain = vec4(c * uAir, alpha * sqrt(uDensity) * (.55 + .45 * salt.w));
}
`

const GRAIN_FRAGMENT = /* glsl */ `
varying vec2 vLocal;
varying vec4 vGrain;
void main() {
  float r2 = dot(vLocal, vLocal);
  gl_FragColor = vec4(vGrain.rgb, vGrain.a * exp(-3.5 * r2) * (1.0 - smoothstep(.6, 1.0, r2)));
}
`

/** Instanced near-field flying sand (pool of 22000, single draw call, renderOrder 1501). */
export function createFlyingSand({ seed = 12282226, poolSize = 22000, uniforms = {} } = {}) {
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  let state = (seed ^ 0x9e3779b9) >>> 0
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const salt = new Float32Array(poolSize * 4)
  for (let i = 0; i < salt.length; i++) salt[i] = rand()
  geometry.setAttribute('salt', new THREE.InstancedBufferAttribute(salt, 4))
  geometry.instanceCount = poolSize
  const material = new THREE.ShaderMaterial({
    name: 'sand::flying_grains',
    uniforms: {
      uWind: { value: new THREE.Vector2(1, 0) },
      uRun: { value: 0 },
      uFlow: { value: 0 },
      uDensity: { value: 0.48 },
      uLift: { value: 2.2 },
      uHeight: { value: 720 },
      uFloor: { value: 0 },
      uAir: { value: new THREE.Color(1.181, 0.422, 0.327) },
      uCover: { value: false },
      ...uniforms
    },
    vertexShader: GRAIN_VERTEX,
    fragmentShader: GRAIN_FRAGMENT,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    toneMapped: false
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'sand_flying_grains'
  mesh.frustumCulled = false
  mesh.renderOrder = 1501
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.userData = { shadowOptOut: true, prismShadow: false, contactShadowOptOut: true, noLOD: true, sandGrains: true }
  return {
    mesh,
    uniforms: material.uniforms,
    setInstanceCount(count) {
      geometry.instanceCount = Math.max(0, Math.min(poolSize, Math.floor(count)))
    },
    setHeight(pixels) {
      material.uniforms.uHeight.value = Math.max(1, pixels)
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    }
  }
}
