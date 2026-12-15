/** 视口材质工厂：按完整着色器参数池化 ShaderMaterial，并按实例持有程序化兜底纹理与线框材质。 */
import * as THREE from 'three'
import { createProceduralFallbackTexture } from '../fallback-texture'
import { createDirectionHelperShaderMaterial } from './direction-helper-shader'
import { createLayeredShaderMaterial } from './layered-shader'
import {
  colorToHex,
  fallbackPastelColorAt,
  normalizePoolSpec,
  paletteColorAt,
  resolveGhostSpec,
  serializePoolKey,
  type MaterialRequest,
  type PoolKeySpec,
  type SharedMaterialUniformsPatch
} from './material-pool-key'
import { createSolidShaderMaterial } from './solid-shader'
import { createTextureShaderMaterial } from './texture-shader'
import { createUvHelperShaderMaterial } from './uv-helper-shader'

export interface ViewportMaterialFactory {
  createMaterial(request: MaterialRequest): THREE.ShaderMaterial
  getWireframeLineMaterial(): THREE.LineBasicMaterial
  updateSharedUniforms(patch: SharedMaterialUniformsPatch): void
  ownsMaterial(material: THREE.Material): boolean
  getFallbackTexture(): THREE.DataTexture
  dispose(): void
}

interface PooledEntry {
  readonly mat: THREE.ShaderMaterial
  readonly spec: PoolKeySpec
}

function buildLayered(
  req: MaterialRequest,
  ctx: {
    readonly clipping: boolean
    readonly getFallback: () => THREE.DataTexture
    readonly ghostTint: THREE.Color | null
    readonly ghostOpacity: number
  }
): THREE.ShaderMaterial {
  const [t0, t1, t2] = req.layers ?? [null, null, null]
  return createLayeredShaderMaterial({
    t0: t0 ?? (!t1 && !t2 ? ctx.getFallback() : null),
    t1,
    t2,
    useCentroid: req.useCentroid,
    shade: req.shade,
    lightSide: req.lightSide,
    lightColor: req.lightColor,
    tintColor: ctx.ghostTint ?? req.tintColor,
    side: req.side,
    clipping: ctx.clipping,
    clippingPlanes: req.clippingPlanes,
    ghostOpacity: ctx.ghostOpacity,
    useDqsSkinning: req.useDqsSkinning
  })
}

function buildTextured(
  req: MaterialRequest,
  ctx: {
    readonly clipping: boolean
    readonly getFallback: () => THREE.DataTexture
    readonly ghostTint: THREE.Color | null
    readonly ghostOpacity: number
  }
): THREE.ShaderMaterial {
  if (req.layers) return buildLayered(req, ctx)
  const map = req.map ?? ctx.getFallback()
  const tintColor =
    ctx.ghostTint ?? req.tintColor ?? (req.map ? undefined : fallbackPastelColorAt(req.colorIndex))
  return createTextureShaderMaterial({
    map,
    useCentroid: req.useCentroid,
    shade: req.shade,
    lightSide: req.lightSide,
    lightColor: req.lightColor,
    emissive: req.emissive,
    aoShade: req.aoShade,
    tintColor,
    lightEmission: req.lightEmission,
    side: req.side,
    transparent: req.transparent || req.blending === THREE.AdditiveBlending,
    blending: req.blending,
    clipping: ctx.clipping,
    clippingPlanes: req.clippingPlanes,
    ghostOpacity: ctx.ghostOpacity,
    useDqsSkinning: req.useDqsSkinning
  })
}

function createByMode(
  req: MaterialRequest,
  getFallback: () => THREE.DataTexture
): THREE.ShaderMaterial {
  const clipping = Boolean(req.clippingPlanes?.length)
  const ghost = resolveGhostSpec(req)
  const common = {
    lightSide: req.lightSide,
    lightColor: req.lightColor,
    clipping,
    clippingPlanes: req.clippingPlanes,
    ghostOpacity: ghost.opacity,
    useDqsSkinning: req.useDqsSkinning
  }
  let mat: THREE.ShaderMaterial
  if (req.mode === 'textured') {
    mat = buildTextured(req, {
      clipping,
      getFallback,
      ghostTint: ghost.tintColor,
      ghostOpacity: ghost.opacity
    })
  } else if (req.mode === 'normal') {
    mat = createDirectionHelperShaderMaterial({
      shade: req.shade,
      lightSide: req.lightSide,
      ghostOpacity: ghost.opacity,
      useDqsSkinning: req.useDqsSkinning
    })
  } else if (req.mode === 'uv') {
    mat = createUvHelperShaderMaterial({
      useCentroid: req.useCentroid,
      shade: req.shade,
      lightSide: req.lightSide,
      side: req.side,
      ghostOpacity: ghost.opacity,
      useDqsSkinning: req.useDqsSkinning
    })
  } else {
    const isWire = req.mode === 'wireframe'
    const fb = isWire ? 0x94a3b8 : req.mode === 'solid' ? 0xe2e8f0 : paletteColorAt(req.colorIndex)
    mat = createSolidShaderMaterial({
      ...common,
      baseColor: ghost.tintColor ?? fb,
      shade: isWire ? false : req.shade,
      side: isWire ? THREE.DoubleSide : req.side
    })
    if (isWire) mat.wireframe = true
  }
  mat.depthWrite = ghost.depthWrite
  if (ghost.opacity < 1) mat.transparent = true
  return mat
}

function applySharedPatchToEntry(entry: PooledEntry, patch: SharedMaterialUniformsPatch): void {
  const { mat, spec } = entry
  if (patch.shade !== undefined && spec.mode !== 'wireframe' && mat.uniforms.SHADE) {
    mat.uniforms.SHADE.value = patch.shade
    spec.shade = patch.shade
  }
  if (patch.lightSide !== undefined && mat.uniforms.LIGHTSIDE) {
    mat.uniforms.LIGHTSIDE.value = patch.lightSide
    spec.lightSide = patch.lightSide
  }
  if (patch.lightColor !== undefined && mat.uniforms.LIGHTCOLOR) {
    ;(mat.uniforms.LIGHTCOLOR.value as THREE.Color).set(patch.lightColor)
    spec.lightColorHex = colorToHex(patch.lightColor)
  }
}

/** 创建按工厂实例隔离的池化材质工厂，支持共享光照刷新、公共线框材质与统一释放。 */
export function createViewportMaterialFactory(): ViewportMaterialFactory {
  const pool = new Map<string, PooledEntry>()
  const tracked = new Set<PooledEntry>()
  const owned = new Set<THREE.Material>()
  let fallbackTex: THREE.DataTexture | null = null
  let wireLineMat: THREE.LineBasicMaterial | null = null
  const getFallback = (): THREE.DataTexture => (fallbackTex ??= createProceduralFallbackTexture(16))

  return {
    createMaterial(request: MaterialRequest): THREE.ShaderMaterial {
      const spec = normalizePoolSpec(request)
      const key = serializePoolKey(spec)
      const cached = pool.get(key)
      if (cached) return cached.mat
      const mat = createByMode(request, getFallback)
      const entry: PooledEntry = { mat, spec }
      pool.set(key, entry)
      tracked.add(entry)
      owned.add(mat)
      return mat
    },
    getWireframeLineMaterial(): THREE.LineBasicMaterial {
      if (!wireLineMat) {
        wireLineMat = new THREE.LineBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.75
        })
        owned.add(wireLineMat)
      }
      return wireLineMat
    },
    updateSharedUniforms(patch: SharedMaterialUniformsPatch): void {
      pool.clear()
      for (const entry of tracked) {
        applySharedPatchToEntry(entry, patch)
        pool.set(serializePoolKey(entry.spec), entry)
      }
    },
    ownsMaterial: (material: THREE.Material): boolean => owned.has(material),
    getFallbackTexture: getFallback,
    dispose(): void {
      for (const entry of tracked) entry.mat.dispose()
      wireLineMat?.dispose()
      wireLineMat = null
      pool.clear()
      tracked.clear()
      owned.clear()
      fallbackTex?.dispose()
      fallbackTex = null
    }
  }
}
