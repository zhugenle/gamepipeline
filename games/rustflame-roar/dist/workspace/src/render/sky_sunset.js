/**
 * Knowledge Recipe `render.sky.sunset` — analytic sunset sky dome (linear HDR) + HalfFloat PMREM IBL probe.
 *
 * Public stack only (`three`). Zero local render SDK.
 * - Dome: `SphereGeometry(1,40,24)` + `ShaderMaterial` (BackSide, depthWrite:false, renderOrder 10000, scale 0.92 * far)
 *   so every sky pixel keeps depth = 1 for the sand curtain / lens passes.
 * - IBL: `PMREMGenerator.fromScene()` over an analytic HDR probe scene — broad warm sun lobe (never a second hard sun
 *   disc) plus a warm ground-bounce half so the lower hemisphere never crushes to black.
 */
import * as THREE from 'three'

/** Celestial direction: azimuth measured from -Z toward +X, elevation above the horizon. */
export function sunDirectionFromAngles(azimuthDeg, elevationDeg) {
  const a = (azimuthDeg * Math.PI) / 180
  const e = (elevationDeg * Math.PI) / 180
  return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize()
}

const SKY_VERTEX = /* glsl */ `
varying vec3 rayWorld;
void main() {
  rayWorld = (modelMatrix * vec4(position, 1.0)).xyz - cameraPosition;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const SKY_FRAGMENT = /* glsl */ `
varying vec3 rayWorld;
uniform vec4 uSun, uOptics, uBand, uCloud;
uniform vec3 uHorizon, uZenith, uCloudLow, uCloudHigh, uLightDir;
uniform vec2 uOver;

float densityAt(vec3 p) {
  float h = (p.y - 21.4) / 3.2;
  if (h <= 0.0 || h >= 1.0) return 0.0;
  vec2 q = (p.xz - uCloud.zw) / 34.0;
  float bank = .47*sin(3.7*q.x + 1.5*q.y) + .33*cos(5.6*q.y - q.x)
             + .20*sin(11.0*q.x - 8.3*q.y) + .08*cos(23.0*q.x + 14.0*q.y);
  return smoothstep(.04,.49,bank - 2.5*(h-.48)*(h-.48))
       * smoothstep(0.0,.17,h) * (1.0-smoothstep(.72,1.0,h));
}

vec3 deck(vec3 sky, vec3 d, vec3 air, float diffuse, float facing, float lobe) {
  if (uCloud.x <= 0.0 || d.y < .012) return sky;
  float power = uOptics.x;
  vec3 edge = mix(vec3(1,.19,.27),vec3(1.5,.48,.086),uOptics.y);
  vec3 dark = vec3(.146,.049,.117) + .065*edge*lobe;
  vec3 lit = vec3(.67,.16,.092) + edge*(.16+2.4*exp(-3.8*length(d-uLightDir)))
           * (.3+.7*uOptics.z)*power;
  dark = max(vec3(0),mix(vec3(.139,.255,.454),dark,uCloud.y));
  lit = max(vec3(0),mix(vec3(1,1.04,1.14)*(.39+.74*power),lit,uCloud.y));
  dark = mix(dark,.49*mix(uCloudHigh*uOver.y,air,.29),diffuse);
  lit = mix(lit,1.82*air,diffuse);
  edge *= 1.0-.975*diffuse;

  vec3 ray = vec3(d.x,sqrt(d.y*d.y+.011),d.z);
  int steps = int(25.0 + 24.0*(1.0-smoothstep(.11,.52,d.y)));
  float ds = 3.2/(float(steps)*ray.y);
  vec3 p = cameraPosition + ray*((21.4-cameraPosition.y)/ray.y + .5*ds);
  float tr = 1.0;
  vec3 sum = vec3(0);
  for (int i=0; i<steps; ++i,p+=ds*ray) {
    if (tr < .016) break;
    float rho = densityAt(p);
    if (rho < .004) continue;
    float block = .36*rho + .91*densityAt(p+.51*uLightDir)
                + 1.02*densityAt(p+1.32*uLightDir) + .93*densityAt(p+2.15*uLightDir);
    float h = clamp((p.y-21.4)/3.2,0.0,1.0);
    float direct = exp(-.76*block);
    float multiple = (.15+.26*h)*exp(-.26*block);
    vec3 c = dark*(.66+.62*h) + lit*(.71*direct+multiple)
           + edge*lobe*(.32+1.56*pow(facing,16.0))*direct;
    float a = 1.0-exp(-.68*rho*ds);
    sum += tr*a*c;
    tr *= 1.0-a;
  }
  return mix(sky,sky*tr+sum,smoothstep(.018,.24,d.y));
}

void main() {
  vec3 d = normalize(rayWorld);
  float px = max(.00005,length(dFdy(d)));
  float y = max(0.0,d.y);
  float power = uOptics.x, w = uOptics.y, g = uOptics.z, tint = uOptics.w;
  float r = length(d-uSun.xyz);
  float grey = uOver.x;
  float visibility = 1.0-smoothstep(.14,.82,grey);
  vec3 base = mix(vec3(1.12,1.42,1.58),vec3(.038,.234,.594),smoothstep(-.08,.52,y));
  base = mix(base,vec3(.022,.127,.361),smoothstep(.6,1.0,y));

  float ripple = .052*sin(6.1*d.x+3.4*d.z)+.021*sin(15.7*d.z-8.3*d.x);
  float z = (y-uBand.z-ripple*uBand.w)/uBand.y;
  vec3 amber = mix(vec3(.83,.21,.32),vec3(2.45,.57,.094),w);
  vec3 upper = mix(vec3(.045,.056,.196),vec3(.038,.117,.277),w);
  vec3 air = mix(amber,vec3(.41,.089,.169),smoothstep(.01,.34,z));
  air = mix(air,upper,smoothstep(.035,.57,z));
  air = mix(air,vec3(.015,.031,.101),smoothstep(.54,1.0,z));
  vec3 sky = mix(base,air,min(1.0,uBand.x))*max(1.0,uBand.x);
  vec3 gradient = mix(uHorizon,uZenith,smoothstep(0.0,.76,y));
  sky = mix(sky,gradient,tint);
  if (power > 0.0) {
    float halo = g*(.39*exp(-6.0*abs(z-max(0.0,uSun.y)))
                  + 2.18*exp(-5.9*r) + 1.9*exp(-19.0*r));
    vec3 solar = amber*halo + vec3(.96,.36,.068)*1.07*g*exp(-4.0*r)
               * (1.0-smoothstep(0.0,.61,z));
    sky += solar*uBand.x*power*visibility;
    float disc = (1.0-smoothstep(uSun.w-px,uSun.w+px,r))
               * smoothstep(-.007,.006,d.y);
    vec3 core = vec3(6.1,4.4,1.56)*(.83+.17*smoothstep(0.0,.1,y));
    sky = mix(sky,core*power,disc*visibility*min(1.0,power));
  }

  float facing = clamp(dot(d,uLightDir),0.0,1.0);
  float lobe = pow(facing,5.0)*power;
  float diffuse = smoothstep(0.0,.94,grey);
  vec3 cloudAir = vec3(0);
  if (grey > 0.0) {
    vec3 palette = mix(uCloudLow,uCloudHigh,smoothstep(-.1,.75,y));
    palette = mix(palette,gradient,.64*tint);
    vec3 compressed = sky/(1.0+1.65*max(sky.r,max(sky.g,sky.b)));
    cloudAir = mix(palette,compressed,.44)*uOver.y*(1.09-.29*grey)
             * (1.0+.32*lobe+.09*exp(-4.6*y));
    sky = mix(sky,cloudAir,diffuse);
  }
  gl_FragColor = vec4(deck(sky,d,cloudAir,diffuse,facing,lobe),1.0);
}
`

/**
 * @param {object} options
 * @returns {{ mesh: THREE.Mesh, uniforms: object, update: (camera: THREE.Camera) => void, dispose: () => void }}
 */
export function createSunsetSky({
  sunDir,
  sunRadiusDeg = 2.1,
  power = 1.0,
  warmth = 0.84,
  glow = 1.0,
  tint = 0.0,
  bandStrength = 1.0,
  bandExtent = 1.0,
  overcast = 0.2,
  overcastBrightness = 0.9,
  cloud = 0,
  cloudTint = 0
} = {}) {
  const dir = sunDir ? sunDir.clone().normalize() : sunDirectionFromAngles(-45, 11)
  const uniforms = {
    uSun: { value: new THREE.Vector4(dir.x, dir.y, dir.z, THREE.MathUtils.degToRad(sunRadiusDeg)) },
    uOptics: { value: new THREE.Vector4(power, warmth, glow, tint) },
    uBand: { value: new THREE.Vector4(bandStrength, bandExtent, 0, 0) },
    uCloud: { value: new THREE.Vector4(cloud, cloudTint, 0, 0) },
    uHorizon: { value: new THREE.Color('#ffac68') },
    uZenith: { value: new THREE.Color('#594f91') },
    uCloudLow: { value: new THREE.Color('#3a2a3a') },
    uCloudHigh: { value: new THREE.Color('#c98a5a') },
    uLightDir: { value: dir.clone() },
    uOver: { value: new THREE.Vector2(overcast, overcastBrightness) }
  }
  const material = new THREE.ShaderMaterial({
    name: 'sky::sunset_dome',
    uniforms,
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    side: THREE.BackSide,
    depthTest: true,
    depthWrite: false,
    fog: false,
    toneMapped: false
  })
  const geometry = new THREE.SphereGeometry(1, 40, 24)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'sky_sunset_dome'
  mesh.frustumCulled = false
  mesh.renderOrder = 10000
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.userData = { shadowOptOut: true, prismShadow: false, contactShadowOptOut: true, noLOD: true, skyDome: true }

  return {
    mesh,
    uniforms,
    update(camera) {
      camera.getWorldPosition(mesh.position)
      mesh.scale.setScalar(0.92 * camera.far)
      mesh.updateMatrixWorld()
    },
    dispose() {
      geometry.dispose()
      material.dispose()
    }
  }
}

const BAKE_VERTEX = /* glsl */ `
varying vec3 vRay;
void main() {
  vRay = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

const BAKE_FRAGMENT = /* glsl */ `
varying vec3 vRay;
uniform vec3 uSun;
float lobe(vec3 d, vec3 axis, float n) { return pow(max(0.0, dot(d, normalize(axis))), n); }
void main() {
  vec3 d = normalize(vRay);
  float up = max(d.y, 0.0);
  vec3 horizon = vec3(1.55, 0.52, 0.14);
  vec3 mid = vec3(0.42, 0.20, 0.26);
  vec3 zenith = vec3(0.07, 0.10, 0.26);
  vec3 air = mix(horizon, mid, smoothstep(0.0, 0.28, up));
  air = mix(air, zenith, smoothstep(0.22, 0.85, up));
  vec3 soil = vec3(0.34, 0.20, 0.11) * (0.85 - 0.30 * d.x);
  vec3 land = mix(soil, vec3(0.09, 0.07, 0.06), smoothstep(-0.55, -0.02, d.y));
  float h = 0.03 + 0.02 * sin(8.0 * d.x + 3.0 * d.z);
  vec3 L = mix(land, air, smoothstep(h - 0.02, h + 0.02, d.y));
  L += vec3(6.4, 3.1, 0.95) * lobe(d, uSun, 34.0);
  L += vec3(1.5, 0.75, 0.34) * lobe(d, uSun, 5.0);
  L += vec3(0.55, 0.80, 1.25) * lobe(d, vec3(-uSun.x, 0.35, -uSun.z), 12.0);
  gl_FragColor = vec4(L, 1.0);
}
`

/** HalfFloat PMREM probe (6 prefiltered levels, base-level red peak > 2, non-black ground half). */
export function bakeSunsetEnvironment(renderer, { sunDir, size = 256 } = {}) {
  const dir = sunDir ? sunDir.clone().normalize() : sunDirectionFromAngles(-45, 11)
  const probeScene = new THREE.Scene()
  const material = new THREE.ShaderMaterial({
    name: 'sky::ibl_probe',
    uniforms: { uSun: { value: dir } },
    vertexShader: BAKE_VERTEX,
    fragmentShader: BAKE_FRAGMENT,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  })
  const geometry = new THREE.BoxGeometry(2, 2, 2)
  probeScene.add(new THREE.Mesh(geometry, material))
  const generator = new THREE.PMREMGenerator(renderer)
  const target = generator.fromScene(probeScene, 0, 0.1, 4, { size })
  generator.dispose()
  material.dispose()
  geometry.dispose()
  return target.texture
}
