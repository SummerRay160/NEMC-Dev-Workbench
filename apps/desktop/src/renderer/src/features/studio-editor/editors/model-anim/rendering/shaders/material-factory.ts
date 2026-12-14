/** 视口材质工厂：按完整着色器参数池化 ShaderMaterial，并按实例持有程序化兜底纹理。 */
import * as THREE from 'three'
import { createProceduralFallbackTexture } from '../fallback-texture'
import type { ViewportMode } from '../types'
import { createDirectionHelperShaderMaterial } from './direction-helper-shader'
import { createLayeredShaderMaterial } from './layered-shader'
import { createSolidShaderMaterial } from './solid-shader'
import { createTextureShaderMaterial } from './texture-shader'
import { createUvHelperShaderMaterial } from './uv-helper-shader'

const ELEMENT_PALETTE_COLORS: readonly number[] = [
  0x60a5fa, 0x34d399, 0xfbbf24, 0xf87171, 0xa78bfa, 0xf472b6, 0x2dd4bf, 0xfb923c
]

const FALLBACK_PASTEL_COLORS: readonly number[] = [
  0xf1f5f9, 0xdbeafe, 0xd1fae5, 0xfef3c7, 0xfce7f3, 0xede9fe, 0xccfbf1, 0xffedd5
]

interface MaterialRequest {
  readonly mode: ViewportMode
  readonly map?: THREE.Texture | null
  readonly layers?: readonly [THREE.Texture | null, THREE.Texture | null, THREE.Texture | null]
  readonly colorIndex?: number
  readonly shade?: boolean
  readonly lightSide?: number
  readonly lightColor?: THREE.ColorRepresentation
  readonly emissive?: boolean
  readonly aoShade?: number
  readonly tintColor?: THREE.ColorRepresentation
  readonly lightEmission?: number
  readonly side?: THREE.Side
  readonly transparent?: boolean
  readonly blending?: THREE.Blending
  readonly wrapMode?: 'clamp' | 'limited' | 'repeat'
  readonly useCentroid?: boolean
  readonly clippingPlanes?: THREE.Plane[]
  readonly ghostOpacity?: number
  readonly ghostTint?: readonly [number, number, number]
  readonly depthWrite?: boolean
  readonly useDqsSkinning?: boolean
}

export interface ViewportMaterialFactory {
  createMaterial(request: MaterialRequest): THREE.ShaderMaterial
  updateSharedUniforms(patch: SharedMaterialUniformsPatch): void
  ownsMaterial(material: THREE.Material): boolean
  getFallbackTexture(): THREE.DataTexture
  dispose(): void
}

interface SharedMaterialUniformsPatch {
  readonly shade?: boolean
  readonly lightSide?: number
  readonly lightColor?: THREE.ColorRepresentation
}

interface PoolKeySpec {
  mode: ViewportMode
  mapKey: string
  useCentroid: boolean
  shade: boolean
  lightSide: number
  lightColorHex: string
  emissive: boolean
  aoShade: number
  tintColorHex: string
  lightEmission: number
  side: THREE.Side
  transparent: boolean
  blending: THREE.Blending
  wrapMode: string
  clipping: boolean
  clippingSig: string
  baseColorHex: string
  ghostTintHex: string
  ghostOpacity: number
  depthWrite: boolean
  useDqsSkinning: boolean
}

interface PooledEntry {
  readonly mat: THREE.ShaderMaterial
  readonly spec: PoolKeySpec
}

const colorToHex = (color: THREE.ColorRepresentation): string =>
  new THREE.Color(color).getHexString()
const paletteColorAt = (index: number | undefined): number =>
  ELEMENT_PALETTE_COLORS[Math.abs(Math.trunc(index ?? 0)) % ELEMENT_PALETTE_COLORS.length] ??
  0x60a5fa
const fallbackPastelColorAt = (index: number | undefined): number =>
  FALLBACK_PASTEL_COLORS[Math.abs(Math.trunc(index ?? 0)) % FALLBACK_PASTEL_COLORS.length] ??
  0xf1f5f9
const buildClippingSig = (planes: THREE.Plane[] | undefined): string =>
  !planes?.length
    ? ''
    : planes.map((p) => `${p.normal.x},${p.normal.y},${p.normal.z},${p.constant}`).join(';')
function resolveLayeredKey(layers: NonNullable<MaterialRequest['layers']>) {
  const [t0, t1, t2] = layers
  const t0Key = t0 ? t0.uuid : t1 || t2 ? 'null' : '__fallback__'
  return {
    mapKey: `L:${t0Key}:${t1?.uuid ?? 'null'}:${t2?.uuid ?? 'null'}`,
    tintColorHex: 'ffffff',
    transparent: true
  }
}
function resolveTexturedSpec(req: MaterialRequest) {
  if (req.layers) return resolveLayeredKey(req.layers)
  const effectiveTint =
    req.tintColor ?? (req.map ? 0xffffff : fallbackPastelColorAt(req.colorIndex))
  return {
    mapKey: req.map ? req.map.uuid : '__fallback__',
    tintColorHex: colorToHex(effectiveTint),
    transparent: req.transparent ?? false
  }
}
function resolveBaseColorHex(mode: ViewportMode, colorIndex: number | undefined): string {
  if (mode === 'solid') return 'e2e8f0'
  if (mode === 'colored_solid') return colorToHex(paletteColorAt(colorIndex))
  return mode === 'wireframe' ? '94a3b8' : '000000'
}
function resolveMaterialSide(mode: ViewportMode, side: THREE.Side | undefined): THREE.Side {
  return mode === 'wireframe' || mode === 'normal' ? THREE.DoubleSide : (side ?? THREE.FrontSide)
}
function resolveSingleTexturedFlags(req: MaterialRequest) {
  if (req.mode !== 'textured' || req.layers)
    return { emissive: false, aoShade: 1.0, lightEmission: 0.0 }
  return {
    emissive: req.emissive ?? false,
    aoShade: req.aoShade ?? 1.0,
    lightEmission: req.lightEmission ?? 0.0
  }
}
function resolveUseCentroidFlag(req: MaterialRequest): boolean {
  return req.mode === 'textured' || req.mode === 'uv' ? (req.useCentroid ?? true) : false
}
function resolveWrapKey(req: MaterialRequest): string {
  if (req.wrapMode) return req.wrapMode === 'repeat' ? 'repeat' : 'clamp'
  return req.map?.wrapS === THREE.RepeatWrapping ? 'repeat' : 'clamp'
}
function resolveMaterialBlending(req: MaterialRequest): THREE.Blending {
  return req.mode === 'textured' && !req.layers
    ? (req.blending ?? THREE.NormalBlending)
    : THREE.NormalBlending
}

function resolveGhostSpec(req: MaterialRequest) {
  const opacity =
    req.ghostOpacity !== undefined
      ? Math.max(0, Math.min(1, Number(req.ghostOpacity.toFixed(4))))
      : 1
  const tintColor = req.ghostTint
    ? new THREE.Color(req.ghostTint[0], req.ghostTint[1], req.ghostTint[2])
    : null
  return {
    tintColor,
    tintHex: tintColor ? tintColor.getHexString() : '',
    opacity,
    depthWrite: req.depthWrite ?? !(opacity < 1)
  }
}

function resolvePoolColors(
  req: MaterialRequest,
  texTintHex: string,
  ghostTintHex: string
): { readonly tintColorHex: string; readonly baseColorHex: string } {
  return {
    tintColorHex: ghostTintHex && req.mode === 'textured' ? ghostTintHex : texTintHex,
    baseColorHex: ghostTintHex || resolveBaseColorHex(req.mode, req.colorIndex)
  }
}

function normalizePoolSpec(req: MaterialRequest): PoolKeySpec {
  const clipping = req.mode !== 'normal' && req.mode !== 'uv' && Boolean(req.clippingPlanes?.length)
  const texInfo =
    req.mode === 'textured'
      ? resolveTexturedSpec(req)
      : { mapKey: '', tintColorHex: 'ffffff', transparent: false }
  const singleFlags = resolveSingleTexturedFlags(req)
  const blending = resolveMaterialBlending(req)
  const ghost = resolveGhostSpec(req)
  const { tintColorHex, baseColorHex } = resolvePoolColors(req, texInfo.tintColorHex, ghost.tintHex)
  return {
    mode: req.mode,
    mapKey: texInfo.mapKey,
    useCentroid: resolveUseCentroidFlag(req),
    shade: req.mode === 'wireframe' ? false : (req.shade ?? true),
    lightSide: req.lightSide ?? 0,
    lightColorHex: colorToHex(req.lightColor ?? 0xffffff),
    emissive: singleFlags.emissive,
    aoShade: singleFlags.aoShade,
    tintColorHex,
    lightEmission: singleFlags.lightEmission,
    side: resolveMaterialSide(req.mode, req.side),
    transparent: texInfo.transparent || blending === THREE.AdditiveBlending || ghost.opacity < 1,
    blending,
    wrapMode: resolveWrapKey(req),
    clipping,
    clippingSig: clipping ? buildClippingSig(req.clippingPlanes) : '',
    baseColorHex,
    ghostTintHex: ghost.tintHex,
    ghostOpacity: ghost.opacity,
    depthWrite: ghost.depthWrite,
    useDqsSkinning: Boolean(req.useDqsSkinning)
  }
}

function serializePoolKey(s: PoolKeySpec): string {
  return Object.values(s)
    .map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v))
    .join('|')
}

function buildLayered(
  req: MaterialRequest,
  clipping: boolean,
  getFallback: () => THREE.DataTexture
): THREE.ShaderMaterial {
  const [t0, t1, t2] = req.layers ?? [null, null, null]
  return createLayeredShaderMaterial({
    t0: t0 ?? (!t1 && !t2 ? getFallback() : null),
    t1,
    t2,
    useCentroid: req.useCentroid,
    shade: req.shade,
    lightSide: req.lightSide,
    lightColor: req.lightColor,
    side: req.side,
    clipping,
    clippingPlanes: req.clippingPlanes,
    useDqsSkinning: req.useDqsSkinning
  })
}

function buildTextured(
  req: MaterialRequest,
  ctx: {
    readonly clipping: boolean
    readonly getFallback: () => THREE.DataTexture
    readonly ghostTint: THREE.Color | null
  }
): THREE.ShaderMaterial {
  if (req.layers) return buildLayered(req, ctx.clipping, ctx.getFallback)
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
    useDqsSkinning: req.useDqsSkinning
  })
}

function applyGhostOptions(
  mat: THREE.ShaderMaterial,
  ghost: ReturnType<typeof resolveGhostSpec>
): THREE.ShaderMaterial {
  mat.depthWrite = ghost.depthWrite
  if (ghost.opacity < 1) {
    mat.transparent = true
    mat.uniforms.GHOST_OPACITY = { value: ghost.opacity }
    mat.fragmentShader = mat.fragmentShader
      .replace('out vec4 fragColor;', 'uniform float GHOST_OPACITY;\nout vec4 fragColor;')
      .replace('clamp(outSrgb, 0.0, 1.0), 1.0)', 'clamp(outSrgb, 0.0, 1.0), GHOST_OPACITY)')
      .replace(', outAlpha)', ', outAlpha * GHOST_OPACITY)')
      .replace(', alpha)', ', alpha * GHOST_OPACITY)')
  }
  return mat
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
    useDqsSkinning: req.useDqsSkinning
  }
  let mat: THREE.ShaderMaterial
  if (req.mode === 'textured') {
    mat = buildTextured(req, { clipping, getFallback, ghostTint: ghost.tintColor })
  } else if (req.mode === 'normal') {
    mat = createDirectionHelperShaderMaterial({
      shade: req.shade,
      lightSide: req.lightSide,
      useDqsSkinning: req.useDqsSkinning
    })
  } else if (req.mode === 'uv') {
    mat = createUvHelperShaderMaterial({
      useCentroid: req.useCentroid,
      shade: req.shade,
      lightSide: req.lightSide,
      side: req.side,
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
  return applyGhostOptions(mat, ghost)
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

/** 创建按工厂实例隔离的池化材质工厂，支持共享光照刷新与统一释放。 */
export function createViewportMaterialFactory(): ViewportMaterialFactory {
  const pool = new Map<string, PooledEntry>()
  const tracked = new Set<PooledEntry>()
  const owned = new Set<THREE.Material>()
  let fallbackTex: THREE.DataTexture | null = null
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
      pool.clear()
      tracked.clear()
      owned.clear()
      fallbackTex?.dispose()
      fallbackTex = null
    }
  }
}
