/** 材质池化键归一化与色板解析：按完整渲染与虚影参数生成稳定的池化键值。 */
import * as THREE from 'three'
import type { ViewportMode } from '../types'

const ELEMENT_PALETTE_COLORS: readonly number[] = [
  0x60a5fa, 0x34d399, 0xfbbf24, 0xf87171, 0xa78bfa, 0xf472b6, 0x2dd4bf, 0xfb923c
]

const FALLBACK_PASTEL_COLORS: readonly number[] = [
  0xf1f5f9, 0xdbeafe, 0xd1fae5, 0xfef3c7, 0xfce7f3, 0xede9fe, 0xccfbf1, 0xffedd5
]

export interface MaterialRequest {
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

export interface SharedMaterialUniformsPatch {
  readonly shade?: boolean
  readonly lightSide?: number
  readonly lightColor?: THREE.ColorRepresentation
}

export interface PoolKeySpec {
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

export const colorToHex = (color: THREE.ColorRepresentation): string =>
  new THREE.Color(color).getHexString()

export const paletteColorAt = (index: number | undefined): number =>
  ELEMENT_PALETTE_COLORS[Math.abs(Math.trunc(index ?? 0)) % ELEMENT_PALETTE_COLORS.length] ??
  0x60a5fa

export const fallbackPastelColorAt = (index: number | undefined): number =>
  FALLBACK_PASTEL_COLORS[Math.abs(Math.trunc(index ?? 0)) % FALLBACK_PASTEL_COLORS.length] ??
  0xf1f5f9

const buildClippingSig = (planes: THREE.Plane[] | undefined): string =>
  !planes?.length
    ? ''
    : planes.map((p) => `${p.normal.x},${p.normal.y},${p.normal.z},${p.constant}`).join(';')

function resolveLayeredKey(layers: NonNullable<MaterialRequest['layers']>, ghostTintHex: string) {
  const [t0, t1, t2] = layers
  const t0Key = t0 ? t0.uuid : t1 || t2 ? 'null' : '__fallback__'
  return {
    mapKey: `L:${t0Key}:${t1?.uuid ?? 'null'}:${t2?.uuid ?? 'null'}`,
    tintColorHex: ghostTintHex || 'ffffff',
    transparent: true
  }
}

function resolveTexturedSpec(req: MaterialRequest, ghostTintHex: string) {
  if (req.layers) return resolveLayeredKey(req.layers, ghostTintHex)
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

export function resolveGhostSpec(req: MaterialRequest) {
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

export function normalizePoolSpec(req: MaterialRequest): PoolKeySpec {
  const clipping = req.mode !== 'normal' && req.mode !== 'uv' && Boolean(req.clippingPlanes?.length)
  const ghost = resolveGhostSpec(req)
  const texInfo =
    req.mode === 'textured'
      ? resolveTexturedSpec(req, ghost.tintHex)
      : { mapKey: '', tintColorHex: 'ffffff', transparent: false }
  const singleFlags = resolveSingleTexturedFlags(req)
  const blending = resolveMaterialBlending(req)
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

export function serializePoolKey(s: PoolKeySpec): string {
  return Object.values(s)
    .map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : v))
    .join('|')
}
