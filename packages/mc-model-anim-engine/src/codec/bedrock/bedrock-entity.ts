/** Bedrock .entity.json（client_entity）与 attachables/*.json 双向编解码器。 */
import { asObject, format, parseJsonc, readString, type JsonObject } from '@workbench/shared/jsonc'
import type { SceneDiagnostic } from '../../ir'
import type { CodecEncodeOptions, CodecEncodeResult } from '../types'

export type BedrockEntityKind = 'entity' | 'attachable'

export interface BedrockEntityResource {
  readonly kind: BedrockEntityKind
  readonly formatVersion: string
  readonly identifier: string
  readonly materials: Readonly<Record<string, string>>
  readonly textures: Readonly<Record<string, string>>
  readonly geometry: Readonly<Record<string, string>>
  readonly animations: Readonly<Record<string, string>>
  readonly scriptsAnimate: readonly (string | Readonly<Record<string, string>>)[]
  readonly renderControllers: readonly (string | Readonly<Record<string, string>>)[]
  readonly spawnEgg?: Readonly<Record<string, unknown>>
}

export interface BedrockEntityDecodeResult {
  readonly resource: BedrockEntityResource | null
  readonly diagnostics: readonly SceneDiagnostic[]
}

function readStringMap(obj: JsonObject | null): Record<string, string> {
  if (!obj) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'string') out[k] = v
  }
  return out
}

function readRefList(raw: unknown): (string | Readonly<Record<string, string>>)[] {
  if (!Array.isArray(raw)) return []
  const out: (string | Readonly<Record<string, string>>)[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      out.push(item)
      continue
    }
    const obj = asObject(item)
    if (!obj) continue
    const rec: Record<string, string> = {}
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === 'string') rec[k] = v
    }
    out.push(rec)
  }
  return out
}

/** 解析 Bedrock .entity.json 或 attachables JSON，抽取模型、贴图、动画与控制器映射。 */
export function decodeBedrockEntity(text: string): BedrockEntityDecodeResult {
  const diagnostics: SceneDiagnostic[] = []
  const root = asObject(parseJsonc(text))
  if (!root) {
    diagnostics.push({
      severity: 'error',
      code: 'entity_invalid_json',
      message: '无法解析实体 JSON'
    })
    return { resource: null, diagnostics }
  }
  const clientEntity = asObject(root['minecraft:client_entity'])
  const attachable = asObject(root['minecraft:attachable'])
  const kind: BedrockEntityKind | null = clientEntity ? 'entity' : attachable ? 'attachable' : null
  const container = clientEntity ?? attachable
  const desc = container ? asObject(container['description']) : null
  if (!kind || !desc) {
    diagnostics.push({
      severity: 'error',
      code: 'entity_missing_description',
      message: '缺少 minecraft:client_entity 或 minecraft:attachable description'
    })
    return { resource: null, diagnostics }
  }
  const scripts = asObject(desc['scripts'])
  return {
    resource: {
      kind,
      formatVersion: readString(root['format_version'], '1.10.0'),
      identifier: readString(desc['identifier']),
      materials: readStringMap(asObject(desc['materials'])),
      textures: readStringMap(asObject(desc['textures'])),
      geometry: readStringMap(asObject(desc['geometry'])),
      animations: readStringMap(asObject(desc['animations'])),
      scriptsAnimate: readRefList(scripts?.['animate']),
      renderControllers: readRefList(desc['render_controllers']),
      ...(asObject(desc['spawn_egg']) ? { spawnEgg: asObject(desc['spawn_egg']) ?? undefined } : {})
    },
    diagnostics
  }
}

/** 序列化 Bedrock 实体或附着物定义。 */
export function encodeBedrockEntity(
  resource: BedrockEntityResource,
  options: CodecEncodeOptions = {}
): CodecEncodeResult {
  const rootKey =
    resource.kind === 'attachable' ? 'minecraft:attachable' : 'minecraft:client_entity'
  const desc: Record<string, unknown> = {
    identifier: resource.identifier,
    materials: resource.materials,
    textures: resource.textures,
    geometry: resource.geometry
  }
  if (Object.keys(resource.animations).length > 0) desc['animations'] = resource.animations
  if (resource.scriptsAnimate.length > 0) desc['scripts'] = { animate: resource.scriptsAnimate }
  if (resource.renderControllers.length > 0) desc['render_controllers'] = resource.renderControllers
  if (resource.spawnEgg) desc['spawn_egg'] = resource.spawnEgg
  const payload = {
    format_version: options.formatVersion ?? resource.formatVersion,
    [rootKey]: { description: desc }
  }
  return { text: `${format(payload, '')}\n`, diagnostics: [] }
}
