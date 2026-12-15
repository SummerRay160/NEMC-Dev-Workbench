/** 模型上下文贴图绑定解析与 .bbmodel 贴图并发加载辅助。 */
import { basename, dirname } from 'node:path'
import { parseJsonc } from '@etrnex-studio/jsonui-engine'
import type { ModelAssetTextureBinding } from '../../../../shared/dto/studio-editor'
import { mapWithConcurrency, type AssetPackResolver } from '../assets'

const TEXTURE_LOAD_CONCURRENCY = 16

export function parseJsoncObj(raw: string): Record<string, unknown> | null {
  try {
    const obj = parseJsonc(raw)
    return obj && typeof obj === 'object' && !Array.isArray(obj)
      ? (obj as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

async function resolveTextureBinding(
  resolver: AssetPackResolver,
  ref: string
): Promise<ModelAssetTextureBinding | null> {
  const hit = await resolver.resolveTexture(ref)
  const bytes = hit ? await resolver.readFileBytes(hit.filePath) : null
  if (!hit || !bytes) return null
  const sidecar = await resolver.resolveTextureSidecar(hit.filePath)
  return {
    textureRef: hit.textureRef,
    filePath: hit.filePath,
    bytes,
    sidecarText: sidecar ? sidecar.text : null,
    packKind: hit.packKind,
    packName: hit.packName
  }
}

export async function resolveTextureBindings(
  resolver: AssetPackResolver,
  refs: readonly string[]
): Promise<ModelAssetTextureBinding[]> {
  const list = await mapWithConcurrency(refs, TEXTURE_LOAD_CONCURRENCY, (ref) =>
    resolveTextureBinding(resolver, ref)
  )
  return list.filter((b): b is ModelAssetTextureBinding => b !== null)
}

async function resolveBbmodelTexItem(
  resolver: AssetPackResolver,
  baseDir: string,
  rec: Record<string, unknown>
): Promise<ModelAssetTextureBinding | null> {
  const rel = typeof rec['relative_path'] === 'string' ? rec['relative_path'] : null
  const pathVal = typeof rec['path'] === 'string' ? rec['path'] : null
  const safeFile = rel ? await resolver.resolveSafeRelativePath(baseDir, rel) : null
  if (safeFile) {
    const bytes = await resolver.readFileBytes(safeFile)
    if (bytes) {
      return {
        textureRef: rel ?? basename(safeFile),
        filePath: safeFile,
        bytes,
        sidecarText: null,
        packKind: 'project',
        packName: basename(baseDir)
      }
    }
  }
  return pathVal ? resolveTextureBinding(resolver, pathVal) : null
}

export async function collectBbmodelTextures(
  resolver: AssetPackResolver,
  filePath: string,
  rawText: string
): Promise<ModelAssetTextureBinding[]> {
  const parsed = parseJsoncObj(rawText)
  const textures = parsed?.['textures']
  if (!Array.isArray(textures)) return []
  const baseDir = dirname(filePath)
  const items = textures.filter((item): item is Record<string, unknown> =>
    Boolean(item && typeof item === 'object')
  )
  const resolved = await mapWithConcurrency(items, TEXTURE_LOAD_CONCURRENCY, (item) =>
    resolveBbmodelTexItem(resolver, baseDir, item)
  )
  return resolved.filter((b): b is ModelAssetTextureBinding => b !== null)
}
