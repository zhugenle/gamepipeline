/**
 * S04 Level Kit — 场景装配工具层
 *
 * - GLB 模板缓存：按 primitive 拆分 geometry + material，并把节点局部矩阵烘焙进几何（实例矩阵即摆放矩阵）
 * - 静态合批：重复刚体走 Render Core createStaticCells；程序化几何按材质 mergeGeometries
 * - 程序化 PBR 材质：albedo + normal + ORM（roughness/metalness/ao 共用同一贴图引用，零自定义 onBeforeCompile）
 * - 材质配额：纹理感知（读 ORM 贴图 G/B 通道均值 × 材质因子），避免 metal=1/rough=1 的标量法误判
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { createStaticCells } from '@prism/lookdev'
import { createAssetLoader, resolveProjectUrl } from './asset_loader.js'

export const HALL = Object.freeze({
  minX: -22,
  maxX: 22,
  minZ: -26,
  maxZ: 26,
  floor: 0,
  ceiling: 16,
  cell: 2
})

/** 确定性伪随机（布景可复现） */
export function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const _euler = new THREE.Euler()
const _quat = new THREE.Quaternion()

/** 位置 + YXZ 欧拉角 + 缩放（行列式恒为正，可直接喂 createStaticCells） */
export function trs(x, y, z, rotY = 0, sx = 1, sy = sx, sz = sx, rotX = 0, rotZ = 0) {
  _euler.set(rotX, rotY, rotZ, 'YXZ')
  _quat.setFromEuler(_euler)
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _quat, new THREE.Vector3(sx, sy, sz))
}

export function basisMatrix(xAxis, yAxis, zAxis, origin) {
  return new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis).setPosition(origin)
}

/** 按法线主轴做世界空间盒式投影 UV，使相邻构件纹理连续平铺 */
export function worldUv(geometry, density = 2) {
  const pos = geometry.attributes.position
  const nor = geometry.attributes.normal
  const uv = geometry.attributes.uv
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i))
    const ny = Math.abs(nor.getY(i))
    const nz = Math.abs(nor.getZ(i))
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    let u
    let v
    if (ny >= nx && ny >= nz) {
      u = x
      v = z
    } else if (nx >= nz) {
      u = z
      v = y
    } else {
      u = x
      v = y
    }
    uv.setXY(i, u / density, v / density)
  }
  uv.needsUpdate = true
  return geometry
}

export function boxAt(sx, sy, sz, x, y, z, rotY = 0, density = 2) {
  const g = new THREE.BoxGeometry(sx, sy, sz)
  g.applyMatrix4(trs(x, y, z, rotY))
  return worldUv(g, density)
}

export function cylAt(radius, height, x, y, z, { axis = 'y', seg = 14, density = 2, rotY = 0 } = {}) {
  const g = new THREE.CylinderGeometry(radius, radius, height, seg, 1, false)
  const m =
    axis === 'x'
      ? trs(x, y, z, rotY, 1, 1, 1, 0, Math.PI / 2)
      : axis === 'z'
        ? trs(x, y, z, rotY, 1, 1, 1, Math.PI / 2, 0)
        : trs(x, y, z, rotY)
  g.applyMatrix4(m)
  return worldUv(g, density)
}

/** 合并几何并挂上 Lookdev 细节形状元数据 */
export function mergeParts(geometries, name = 'level::merged') {
  const merged = mergeGeometries(geometries, false)
  if (!merged) throw new Error('mergeGeometries 失败：' + name)
  for (const g of geometries) g.dispose()
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  const size = merged.boundingBox.getSize(new THREE.Vector3())
  merged.userData.detailShape = [size.x, size.y, size.z, 0]
  return merged
}

/** 可见表面积（几何局部空间，按几何缓存） */
function geometryArea(geometry) {
  if (typeof geometry.userData.__area === 'number') return geometry.userData.__area
  const pos = geometry.attributes.position
  const idx = geometry.index
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const ab = new THREE.Vector3()
  const ac = new THREE.Vector3()
  let area = 0
  const count = idx ? idx.count : pos.count
  for (let i = 0; i + 2 < count; i += 3) {
    const ia = idx ? idx.getX(i) : i
    const ib = idx ? idx.getX(i + 1) : i + 1
    const ic = idx ? idx.getX(i + 2) : i + 2
    a.fromBufferAttribute(pos, ia)
    b.fromBufferAttribute(pos, ib)
    c.fromBufferAttribute(pos, ic)
    ab.subVectors(b, a)
    ac.subVectors(c, a)
    area += ab.cross(ac).length() * 0.5
  }
  geometry.userData.__area = area
  return area
}

/** ORM 贴图通道均值采样器（32×32 降采样） */
function createTextureMeans() {
  const cache = new Map()
  let canvas = null
  let ctx = null
  return texture => {
    if (!texture) return null
    const key = texture.source?.uuid ?? texture.uuid
    if (cache.has(key)) return cache.get(key)
    let result = null
    try {
      const image = texture.image
      if (image && (image.width || image.videoWidth)) {
        if (!canvas) {
          canvas = document.createElement('canvas')
          canvas.width = 32
          canvas.height = 32
          ctx = canvas.getContext('2d', { willReadFrequently: true })
        }
        ctx.clearRect(0, 0, 32, 32)
        ctx.drawImage(image, 0, 0, 32, 32)
        const data = ctx.getImageData(0, 0, 32, 32).data
        let r = 0
        let g = 0
        let b = 0
        for (let i = 0; i < data.length; i += 4) {
          r += data[i]
          g += data[i + 1]
          b += data[i + 2]
        }
        const n = (data.length / 4) * 255
        result = { r: r / n, g: g / n, b: b / n }
      }
    } catch {
      result = null
    }
    cache.set(key, result)
    return result
  }
}

/**
 * 表面积加权反射 / 金属占比（纹理感知）。
 * 反射：有效粗糙度 <= specularRoughnessMax；金属：有效金属度 >= metallicMin。
 */
export function computeMaterialQuotas(scene, { specularRoughnessMax = 0.55, metallicMin = 0.5 } = {}) {
  const means = createTextureMeans()
  const matrix = new THREE.Matrix4()
  const pos = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  let totalArea = 0
  let specularArea = 0
  let metallicArea = 0

  scene.updateMatrixWorld(true)
  scene.traverse(node => {
    if (!node.isMesh || !node.visible || node.userData?.prismShadow === false) return
    const materials = Array.isArray(node.material) ? node.material : [node.material]
    const std = materials.filter(m => m && m.isMeshStandardMaterial)
    if (!std.length || !node.geometry?.attributes?.position) return

    let area = geometryArea(node.geometry)
    if (node.isInstancedMesh && node.count > 0) {
      let scaleSum = 0
      for (let k = 0; k < node.count; k++) {
        node.getMatrixAt(k, matrix)
        matrix.decompose(pos, quat, scale)
        const s = (Math.abs(scale.x) + Math.abs(scale.y) + Math.abs(scale.z)) / 3
        scaleSum += s * s
      }
      area *= scaleSum
    } else {
      matrix.copy(node.matrixWorld)
      matrix.decompose(pos, quat, scale)
      const s = (Math.abs(scale.x) + Math.abs(scale.y) + Math.abs(scale.z)) / 3
      area *= s * s
    }

    const mat = std[0]
    const orm = mat.roughnessMap || mat.metalnessMap || mat.aoMap
    const sample = means(orm)
    const roughness = sample ? Number(mat.roughness ?? 1) * sample.g : Number(mat.roughness ?? 1)
    const metalness = sample ? Number(mat.metalness ?? 0) * sample.b : Number(mat.metalness ?? 0)

    totalArea += area
    if (roughness <= specularRoughnessMax) specularArea += area
    if (metalness >= metallicMin) metallicArea += area
  })

  return {
    totalArea: Number(totalArea.toFixed(2)),
    specularRatio: totalArea > 0 ? Number((specularArea / totalArea).toFixed(4)) : 0,
    metallicRatio: totalArea > 0 ? Number((metallicArea / totalArea).toFixed(4)) : 0
  }
}

/** 资产目录约定：arch_* → arch/，prop_* → props/，其余（英雄 / 敌人 / 地标）→ hero/ */
function modelPath(name) {
  const folder = name.startsWith('arch_') ? 'arch' : name.startsWith('prop_') ? 'props' : 'hero'
  return 'assets/models/' + folder + '/' + name + '.glb'
}

export function createLevelKit() {
  const loader = createAssetLoader()
  const textureLoader = new THREE.TextureLoader()
  const templates = new Map()
  const textureSets = new Map()
  const materials = new Map()
  const placements = new Map()
  const batches = new Map()
  const disposables = []

  /** 载入并缓存 GLB 模板（几何已烘焙到资产根空间） */
  function template(name) {
    if (templates.has(name)) return templates.get(name)
    const job = (async () => {
      const gltf = await loader.loadGlb(modelPath(name))
      const root = gltf.scene
      root.updateMatrixWorld(true)
      const parts = []
      const sockets = {}
      root.traverse(node => {
        if (typeof node.name === 'string' && node.name.startsWith('socket_')) {
          sockets[node.name] = node.getWorldPosition(new THREE.Vector3())
        }
        if (!node.isMesh) return
        const material = Array.isArray(node.material) ? node.material[0] : node.material
        if (!material) return
        const geometry = node.geometry.clone()
        geometry.applyMatrix4(node.matrixWorld)
        geometry.computeBoundingBox()
        geometry.computeBoundingSphere()
        const size = geometry.boundingBox.getSize(new THREE.Vector3())
        geometry.userData.detailShape = [size.x, size.y, size.z, 0]
        parts.push({ geometry, material })
        disposables.push(geometry)
      })
      const box = new THREE.Box3()
      for (const part of parts) box.union(part.geometry.boundingBox)
      return { name, parts, sockets, box, size: box.getSize(new THREE.Vector3()) }
    })()
    templates.set(name, job)
    return job
  }

  /** 登记一次资产摆放（延后合批） */
  function place(name, matrix, { tag = 'detail', cast = true, receive = true, walk = false, shoot = false } = {}) {
    const key = name + '|' + tag + '|' + (cast ? 1 : 0) + '|' + (receive ? 1 : 0) + '|' + (walk ? 1 : 0) + '|' + (shoot ? 1 : 0)
    let entry = placements.get(key)
    if (!entry) {
      entry = { name, tag, cast, receive, walk, shoot, transforms: [] }
      placements.set(key, entry)
    }
    entry.transforms.push(matrix)
  }

  /** 把登记的摆放合批为 InstancedMesh 单元并挂入场景 */
  async function flush(scene) {
    const groups = []
    for (const entry of placements.values()) {
      const tpl = await template(entry.name)
      for (const part of tpl.parts) {
        if (part.material.transparent) {
          for (const matrix of entry.transforms) {
            const mesh = new THREE.Mesh(part.geometry, part.material)
            mesh.applyMatrix4(matrix)
            mesh.castShadow = false
            mesh.receiveShadow = entry.receive
            mesh.name = 'level::' + entry.name + '::blend'
            if (entry.tag !== 'detail') mesh.userData[entry.tag] = true
            scene.add(mesh)
            groups.push({ name: entry.name, tag: entry.tag, walk: entry.walk, shoot: entry.shoot, group: mesh, cells: [mesh], handle: null })
          }
          continue
        }
        const cells = createStaticCells(part.geometry, part.material, entry.transforms, 4096)
        for (const cell of cells.cells) {
          cell.castShadow = entry.cast
          cell.receiveShadow = entry.receive
          cell.name = 'level::' + entry.name + '::' + entry.tag
          if (entry.tag !== 'detail') cell.userData[entry.tag] = true
        }
        scene.add(cells.group)
        groups.push({ name: entry.name, tag: entry.tag, walk: entry.walk, shoot: entry.shoot, group: cells.group, cells: cells.cells, handle: cells })
      }
    }
    placements.clear()
    return groups
  }

  async function pbrSet(set) {
    if (textureSets.has(set)) return textureSets.get(set)
    const job = (async () => {
      const base = 'assets/textures/pbr/pbr_' + set + '/'
      const [albedo, normal, orm] = await Promise.all([
        textureLoader.loadAsync(resolveProjectUrl(base + 'albedo.png')),
        textureLoader.loadAsync(resolveProjectUrl(base + 'normal.png')),
        textureLoader.loadAsync(resolveProjectUrl(base + 'orm.png'))
      ])
      albedo.colorSpace = THREE.SRGBColorSpace
      for (const texture of [albedo, normal, orm]) {
        texture.wrapS = THREE.RepeatWrapping
        texture.wrapT = THREE.RepeatWrapping
        texture.anisotropy = 8
        texture.needsUpdate = true
        disposables.push(texture)
      }
      return { albedo, normal, orm }
    })()
    textureSets.set(set, job)
    return job
  }

  /** 程序化 PBR 材质（按 key 缓存） */
  async function material(
    key,
    { set, surface = 'metal', color = 0xffffff, roughness = 1, metalness = 1, normalScale = 1, emissive = null, emissiveIntensity = 1 } = {}
  ) {
    if (materials.has(key)) return materials.get(key)
    const tex = await pbrSet(set)
    const mat = new THREE.MeshStandardMaterial({
      name: 'level::' + key,
      color,
      map: tex.albedo,
      normalMap: tex.normal,
      roughnessMap: tex.orm,
      metalnessMap: tex.orm,
      aoMap: tex.orm,
      roughness,
      metalness
    })
    mat.normalScale.set(normalScale, normalScale)
    mat.userData.surface = surface
    if (emissive !== null) {
      mat.emissive = new THREE.Color(emissive)
      mat.emissiveIntensity = emissiveIntensity
    }
    materials.set(key, mat)
    disposables.push(mat)
    return mat
  }

  /** 累积程序化几何（按 name 合批） */
  function add(material, geometry, { name = null, tag = 'detail', cast = true, receive = true } = {}) {
    const key = name || material.name + '::' + tag + '::' + (cast ? 1 : 0)
    let batch = batches.get(key)
    if (!batch) {
      batch = { material, tag, cast, receive, geometries: [] }
      batches.set(key, batch)
    }
    batch.geometries.push(geometry)
  }

  /** 合并累积的几何并挂入场景，返回 name -> Mesh */
  function buildBatches(scene) {
    const built = new Map()
    for (const [key, batch] of batches) {
      if (!batch.geometries.length) continue
      const merged = mergeParts(batch.geometries, key)
      const mesh = new THREE.Mesh(merged, batch.material)
      mesh.name = key
      mesh.castShadow = batch.cast
      mesh.receiveShadow = batch.receive
      if (batch.tag !== 'detail') mesh.userData[batch.tag] = true
      scene.add(mesh)
      disposables.push(merged)
      built.set(key, mesh)
    }
    batches.clear()
    return built
  }

  /** 立即合并为一个独立网格（地面等需要单独引用的网格） */
  function mergedMesh(geometries, material, { name, tag = 'detail', cast = true, receive = true } = {}) {
    const merged = mergeParts(geometries, name)
    const mesh = new THREE.Mesh(merged, material)
    mesh.name = name || 'level::merged'
    mesh.castShadow = cast
    mesh.receiveShadow = receive
    if (tag !== 'detail') mesh.userData[tag] = true
    disposables.push(merged)
    return mesh
  }

  function dispose() {
    for (const item of disposables) item.dispose?.()
    disposables.length = 0
    templates.clear()
    textureSets.clear()
    materials.clear()
    placements.clear()
    batches.clear()
  }

  return { template, place, flush, pbrSet, material, add, buildBatches, mergedMesh, dispose }
}
