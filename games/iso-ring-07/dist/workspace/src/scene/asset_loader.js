/**
 * Reusable GLB Asset Loader, ORM Sampler Deduplicator & Socket Extractor
 *
 * Eliminates per-project GLTFLoader boilerplate:
 * - Resolves assets cleanly in both `workspace/` (`..`) and `dist/` (`.`) via `window.__FPS_ASSET_BASE__`
 * - Deduplicates identical ORM/Roughness/Metalness/AO textures to stay strictly <= 16 fragment samplers
 * - Caches loaded GLTF templates and provides cheap `cloneGlbAsset()` + `extractSockets()`
 */

import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js'

export function resolveProjectUrl(relPath) {
  const clean = String(relPath || '').replace(/^\.?\//, '').replace(/^(\.\.\/)+/, '')
  const base = (typeof window !== 'undefined' && window.__FPS_ASSET_BASE__) || '..'
  return `${base.replace(/\/+$/, '')}/${clean}`
}

/**
 * Deduplicates identical ORM textures on PBR materials and tags surface metadata properties.
 */
export function optimizeGlbMaterials(root, { defaultSurface = 'metal' } = {}) {
  const sharedTex = new Map()
  const canonicalTex = tex => {
    if (!tex) return null
    const src = tex.source?.uuid || tex.uuid
    const key = `${src}|${tex.wrapS}|${tex.wrapT}|${tex.colorSpace}`
    if (!sharedTex.has(key)) sharedTex.set(key, tex)
    return sharedTex.get(key)
  }

  root.traverse(node => {
    if (!node.isMesh) return
    if (node.geometry?.userData?.detailShape && !Array.isArray(node.geometry.userData.detailShape)) {
      node.geometry.computeBoundingBox()
      const ext = node.geometry.boundingBox.getSize(new THREE.Vector3())
      node.geometry.userData.detailShape = [ext.x, ext.y, ext.z, 0]
    }
    const mats = Array.isArray(node.material) ? node.material : [node.material]
    for (const mat of mats) {
      if (!mat || !mat.isMeshStandardMaterial) continue
      if (mat.roughnessMap) mat.roughnessMap = canonicalTex(mat.roughnessMap)
      if (mat.metalnessMap) mat.metalnessMap = canonicalTex(mat.metalnessMap)
      if (mat.aoMap) mat.aoMap = canonicalTex(mat.aoMap)
      // Share single ORM texture reference when aoMap/roughnessMap/metalnessMap point to identical image
      if (mat.roughnessMap && mat.metalnessMap && mat.roughnessMap.source === mat.metalnessMap.source) {
        mat.metalnessMap = mat.roughnessMap
      }
      if (mat.roughnessMap && mat.aoMap && mat.roughnessMap.source === mat.aoMap.source) {
        mat.aoMap = mat.roughnessMap
      }
      mat.userData = mat.userData || {}
      if (!mat.userData.surface) mat.userData.surface = defaultSurface
    }
  })
  return root
}

/**
 * Extracts all `socket_*` empty nodes from a GLB hierarchy into a dictionary.
 */
export function extractSockets(root) {
  const sockets = {}
  root.traverse(node => {
    if (typeof node.name === 'string' && node.name.startsWith('socket_')) {
      sockets[node.name] = node
    }
  })
  return sockets
}

export function createAssetLoader() {
  const loader = new GLTFLoader()
  const cache = new Map()

  function loadGlb(relPath, { defaultSurface = 'metal' } = {}) {
    const url = resolveProjectUrl(relPath)
    if (!cache.has(url)) {
      cache.set(
        url,
        loader.loadAsync(url).then(gltf => {
          optimizeGlbMaterials(gltf.scene, { defaultSurface })
          return gltf
        })
      )
    }
    return cache.get(url)
  }

  async function instantiateGlb(relPath, opts = {}) {
    const gltf = await loadGlb(relPath, opts)
    let hasSkinned = false
    gltf.scene.traverse(n => {
      if (n.isSkinnedMesh) hasSkinned = true
    })
    const root = hasSkinned ? SkeletonUtils.clone(gltf.scene) : gltf.scene.clone(true)
    return { root, sockets: extractSockets(root), animations: gltf.animations || [], hasSkinned }
  }

  async function loadCollisionWorld(relPath = 'assets/models/collision.glb') {
    const gltf = await loadGlb(relPath)
    const walkMeshes = []
    const wallBoxes = []
    const coverMeshes = []
    gltf.scene.updateMatrixWorld(true)
    gltf.scene.traverse(node => {
      if (!node.isMesh) return
      node.visible = false
      const name = (node.name || '').toLowerCase()
      const ctype = String(node.userData?.collider_type || '').toLowerCase()
      if (ctype === 'floor' || ctype === 'platform' || ctype === 'ramp' || /floor|plat|ramp/.test(name)) {
        walkMeshes.push(node)
      } else {
        wallBoxes.push(new THREE.Box3().setFromObject(node))
        coverMeshes.push(node)
      }
    })
    return { root: gltf.scene, walkMeshes, wallBoxes, coverMeshes }
  }

  return { loadGlb, instantiateGlb, loadCollisionWorld, resolveProjectUrl }
}
