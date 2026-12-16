/** 场景节点材质装配器：处理纹理侧向、emissive/additive/layered 渲染模式与回退贴图解析。 */
import * as THREE from 'three'
import type { ViewportMaterialFactory } from '../shaders'
import type { ViewportMode } from '../types'
import type { CubeGeometryGroup } from './cube-geometry'
import type { CubeNode, RenderProfileHints, SceneDocumentLike } from './node-types'
import {
  findResolvedTextureMeta,
  resolveLayeredTextureStack,
  resolveMappedTextureAsset
} from './texture-resolver'

export interface MaterialResolveContext {
  doc: SceneDocumentLike
  readonly profile: RenderProfileHints
  readonly viewportMode: ViewportMode
  readonly texturesById?: ReadonlyMap<string, THREE.Texture>
  readonly materialFactory: ViewportMaterialFactory
  readonly useCentroid?: boolean
  readonly shade?: boolean
}

export interface NodeMaterialRequest {
  readonly textureId: string | null
  readonly usesFallbackUv?: boolean
  readonly colorIndex?: number
  readonly shade?: boolean
  readonly lightSide?: number
  readonly lightEmission?: number
  readonly defaultSide?: THREE.Side
}

/** 将格式能力或纹理的 renderSides 映射为 Three.js 渲染面枚举。 */
export function toThreeSide(renderSides: RenderProfileHints['renderSides']): THREE.Side {
  if (renderSides === 'double') return THREE.DoubleSide
  if (renderSides === 'back') return THREE.BackSide
  return THREE.FrontSide
}

function buildBaseMaterialSpec(
  ctx: MaterialResolveContext,
  req: NodeMaterialRequest,
  texMeta: ReturnType<typeof findResolvedTextureMeta>
) {
  return {
    mode: ctx.viewportMode,
    colorIndex: req.colorIndex ?? 0,
    shade: req.shade ?? ctx.shade ?? true,
    lightSide: req.lightSide ?? 0,
    lightEmission: req.lightEmission ?? 0,
    side: req.defaultSide ?? toThreeSide(texMeta?.renderSides ?? ctx.profile.renderSides),
    wrapMode: texMeta?.wrapMode,
    useCentroid: ctx.useCentroid ?? true
  }
}

function isGlobalLayeredActive(ctx: MaterialResolveContext): boolean {
  const isSingleMode =
    ctx.profile.singleTexture === true || ctx.profile.singleTextureDefault === true
  if (!isSingleMode || ctx.doc.textures.length < 2) return false
  return ctx.doc.textures.some((t) => t.renderMode === 'layered')
}

/** 为 Cube、Mesh 或 TextureMesh 节点解析并创建匹配的 ShaderMaterial。 */
export function createNodeTexturedMaterial(
  ctx: MaterialResolveContext,
  req: NodeMaterialRequest
): THREE.ShaderMaterial {
  const texMeta = req.usesFallbackUv ? undefined : findResolvedTextureMeta(req.textureId, ctx.doc)
  const renderMode = texMeta?.renderMode ?? 'default'
  const isTextured = ctx.viewportMode === 'textured'
  const base = buildBaseMaterialSpec(ctx, req, texMeta)
  if (
    isTextured &&
    (isGlobalLayeredActive(ctx) || (!req.usesFallbackUv && renderMode === 'layered'))
  ) {
    return ctx.materialFactory.createMaterial({
      ...base,
      layers: resolveLayeredTextureStack(ctx.doc, ctx.texturesById)
    })
  }
  return createSingleTextureMaterial(ctx, base, {
    textureId: req.textureId,
    usesFallbackUv: req.usesFallbackUv === true,
    isTextured,
    renderMode
  })
}

function createSingleTextureMaterial(
  ctx: MaterialResolveContext,
  base: {
    readonly mode: ViewportMode
    readonly colorIndex: number
    readonly shade: boolean
    readonly lightSide: number
    readonly lightEmission: number
    readonly side: THREE.Side
    readonly wrapMode: 'clamp' | 'limited' | 'repeat' | undefined
    readonly useCentroid: boolean
  },
  opts: {
    readonly textureId: string | null
    readonly usesFallbackUv: boolean
    readonly isTextured: boolean
    readonly renderMode: 'default' | 'emissive' | 'additive' | 'layered'
  }
): THREE.ShaderMaterial {
  const map = opts.usesFallbackUv
    ? null
    : resolveMappedTextureAsset(opts.textureId, ctx.doc, ctx.texturesById)
  return ctx.materialFactory.createMaterial({
    ...base,
    map,
    emissive: opts.isTextured && opts.renderMode === 'emissive',
    blending:
      opts.isTextured && opts.renderMode === 'additive'
        ? THREE.AdditiveBlending
        : THREE.NormalBlending
  })
}

/** 按 Cube 分组生成单材质或材质数组。 */
export function resolveCubeNodeMaterials(
  node: CubeNode,
  groups: readonly CubeGeometryGroup[],
  ctx: MaterialResolveContext
): THREE.Material | THREE.Material[] {
  const shared = {
    colorIndex: node.colorIndex ?? 0,
    shade: node.shade,
    lightSide: node.shadeDirectionOverride ?? 0,
    lightEmission: node.lightEmission ?? 0
  }
  const byIndex: THREE.ShaderMaterial[] = []
  for (const g of groups) {
    if (byIndex[g.materialIndex]) continue
    byIndex[g.materialIndex] = createNodeTexturedMaterial(ctx, {
      ...shared,
      textureId: g.textureId,
      usesFallbackUv: g.usesFallbackUv
    })
  }
  if (byIndex.length === 0) {
    return createNodeTexturedMaterial(ctx, { ...shared, textureId: null, usesFallbackUv: true })
  }
  return byIndex.length === 1 && byIndex[0] ? byIndex[0] : byIndex
}
