/** 洁净室 64x64 玩家占位皮肤生成、统一场景解码与内置/外部模型几何解析辅助。 */
import {
  buildProceduralPlayerRigDocument,
  decodeSceneByFormat,
  hasRenderableSceneNodes,
  type AnimationClip,
  type SceneDocument,
  type TextureResource
} from '@workbench/mc-model-anim-engine'
import type { VanillaPlayerAssetsResult } from '../../../../../../../../shared/dto/studio-editor'
import type { GpuTextureCache } from '../../rendering'

function fillSkinRect(
  rgba: Uint8Array,
  rect: readonly [number, number, number, number],
  color: readonly [number, number, number, number]
): void {
  const [x0, y0, w, h] = rect
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const shade = ((x + y) & 1) === 0 ? 0 : -8
      const idx = (y * 64 + x) * 4
      rgba[idx] = Math.max(0, Math.min(255, color[0] + shade))
      rgba[idx + 1] = Math.max(0, Math.min(255, color[1] + shade))
      rgba[idx + 2] = Math.max(0, Math.min(255, color[2] + shade))
      rgba[idx + 3] = color[3]
    }
  }
}

/** 生成洁净室程序化 64x64 RGBA 玩家占位皮肤，无任何外部素材依赖。 */
export function buildProceduralPlayerSkinRgba(variant: 'steve' | 'alex' = 'steve'): Uint8Array {
  const rgba = new Uint8Array(64 * 64 * 4)
  const isAlex = variant === 'alex'
  type Quad = readonly [number, number, number, number]
  const skin: Quad = isAlex ? [226, 178, 146, 255] : [198, 150, 118, 255]
  const hair: Quad = isAlex ? [180, 96, 48, 255] : [68, 46, 30, 255]
  const shirt: Quad = isAlex ? [98, 166, 86, 255] : [54, 158, 174, 255]
  const pants: Quad = isAlex ? [84, 72, 62, 255] : [58, 70, 148, 255]
  const parts: readonly (readonly [Quad, Quad])[] = [
    [[0, 0, 32, 16], skin],
    [[8, 0, 8, 8], hair],
    [[8, 8, 8, 2], hair],
    [[16, 16, 24, 16], shirt],
    [[40, 16, 16, 16], shirt],
    [[40, 24, 16, 8], skin],
    [[32, 48, 16, 16], shirt],
    [[32, 56, 16, 8], skin],
    [[0, 16, 16, 16], pants],
    [[16, 48, 16, 16], pants]
  ]
  for (const [rect, col] of parts) fillSkinRect(rgba, rect, col)
  return rgba
}

const countNodes = (doc: SceneDocument | null, k1: string, k2: string): number =>
  doc ? Object.values(doc.nodes).filter((n) => n.kind === k1 || n.kind === k2).length : 0

export const countSceneBones = (doc: SceneDocument | null): number =>
  countNodes(doc, 'group', 'armature_bone')

export const countSceneCubes = (doc: SceneDocument | null): number =>
  countNodes(doc, 'cube', 'mesh')

function ensureVanillaSkinResource(doc: SceneDocument, variant: 'steve' | 'alex'): SceneDocument {
  if (doc.textures.some((t) => t.id === 'vanilla_player_skin')) return doc
  const entry: TextureResource = {
    id: 'vanilla_player_skin',
    name: `${variant}.png`,
    path: 'vanilla_player_skin',
    relativePath: 'vanilla_player_skin',
    width: 64,
    height: 64,
    uvWidth: 64,
    uvHeight: 64,
    wrapMode: 'clamp',
    renderSides: 'front',
    frameCount: 1,
    frameTime: 1
  }
  return { ...doc, textures: [entry, ...doc.textures] }
}

export function decodePreviewModelByKind(
  kind: 'model' | 'bbmodel',
  text: string
): SceneDocument | null {
  const decoded = decodeSceneByFormat(kind === 'bbmodel' ? 'generic_mesh' : 'bedrock_entity', text)
  return hasRenderableSceneNodes(decoded.document) ? decoded.document : null
}

export function resolveBuiltinPlayerGeoDoc(
  res: VanillaPlayerAssetsResult | undefined,
  variant: 'steve' | 'alex'
): { readonly doc: SceneDocument; readonly usedVanillaGeo: boolean } {
  const geoId = variant === 'alex' ? 'geometry.humanoid.customSlim' : 'geometry.humanoid.custom'
  if (res?.available && res.geometryText) {
    const candidate = decodeSceneByFormat('bedrock_entity', res.geometryText, {
      geometryIdentifier: geoId
    }).document
    if (countSceneBones(candidate) >= 6 && countSceneCubes(candidate) > 0) {
      return { doc: ensureVanillaSkinResource(candidate, variant), usedVanillaGeo: true }
    }
  }
  return {
    doc: ensureVanillaSkinResource(buildProceduralPlayerRigDocument(variant), variant),
    usedVanillaGeo: false
  }
}

export function createProceduralPlayerSkinTexture(
  cache: GpuTextureCache,
  projectId: string | null,
  variant: 'steve' | 'alex'
) {
  const rgba = buildProceduralPlayerSkinRgba(variant)
  const tex = cache.setFromRgba({
    key: `procedural_player_skin:${variant}`,
    projectId: projectId ?? 'default',
    rgba,
    width: 64,
    height: 64,
    wrapMode: 'clamp'
  })
  return { tex, pixelData: { width: 64, height: 64, rgba } as const }
}

export function mergeUniqueAnimationClips(
  groups: readonly (readonly AnimationClip[])[]
): readonly AnimationClip[] {
  const out: AnimationClip[] = []
  const seen = new Set<string>()
  for (const clip of groups.flat()) {
    if (seen.has(clip.name)) continue
    seen.add(clip.name)
    out.push(clip)
  }
  return out
}
