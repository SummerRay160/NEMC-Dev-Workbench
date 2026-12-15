/** 插件图标抓取、魔数校验（<= 64 KB 光栅格式）与渐变首字母回退解析。 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PluginIconSpec, PluginManifest } from '@workbench/plugin-contract'
import { isOk } from '@workbench/shared'
import { pathExists } from '../../../infra/fs-probe'
import { removeTemp } from '../../../infra/fs-tree'
import type { PluginNetPort } from '../plugins.ports'
import { resolveSafeInside } from '../storage'

const MAX_PLUGIN_ICON_BYTES = 64 * 1024
type SupportedIconExt = 'png' | 'jpg' | 'webp' | 'ico'

const ICON_MAGIC_RULES: readonly {
  readonly ext: SupportedIconExt
  readonly minLen: number
  readonly signatures: readonly (readonly [number, readonly number[]])[]
}[] = [
  { ext: 'png', minLen: 8, signatures: [[0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]]] },
  { ext: 'jpg', minLen: 3, signatures: [[0, [0xff, 0xd8, 0xff]]] },
  {
    ext: 'webp',
    minLen: 12,
    signatures: [
      [0, [0x52, 0x49, 0x46, 0x46]],
      [8, [0x57, 0x45, 0x42, 0x50]]
    ]
  },
  { ext: 'ico', minLen: 4, signatures: [[0, [0x00, 0x00, 0x01, 0x00]]] }
]

function matchesBytes(bytes: Uint8Array, offset: number, seq: readonly number[]): boolean {
  return seq.every((b, idx) => bytes[offset + idx] === b)
}

export function validateIconMagicBytes(bytes: Uint8Array): SupportedIconExt | null {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PLUGIN_ICON_BYTES) return null
  for (const rule of ICON_MAGIC_RULES) {
    if (
      bytes.byteLength >= rule.minLen &&
      rule.signatures.every(([offset, seq]) => matchesBytes(bytes, offset, seq))
    ) {
      return rule.ext
    }
  }
  return null
}

function deterministicGradientPreset(pluginId: string): number {
  let hash = 2166136261
  for (let i = 0; i < pluginId.length; i += 1) {
    hash ^= pluginId.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % 8
}

export function fallbackIconSpec(
  manifest: Pick<PluginManifest, 'id' | 'name' | 'icon'>
): PluginIconSpec {
  const custom = manifest.icon?.label?.trim()
  const first = custom || manifest.name.trim().slice(0, 1).toUpperCase() || 'P'
  return {
    kind: 'fallback',
    gradientPreset: manifest.icon?.gradientPreset ?? deterministicGradientPreset(manifest.id),
    label: first
  }
}

export async function resolveLocalPackageIcon(input: {
  readonly manifest: PluginManifest
  readonly rootDir: string
  readonly previewId?: string
}): Promise<PluginIconSpec> {
  const rel = input.manifest.icon?.path
  if (!rel) return fallbackIconSpec(input.manifest)
  const resolved = await resolveSafeInside(input.rootDir, rel)
  if (!isOk(resolved)) return fallbackIconSpec(input.manifest)
  const info = await stat(resolved.value).catch(() => null)
  if (!info || !info.isFile() || info.size > MAX_PLUGIN_ICON_BYTES) {
    return fallbackIconSpec(input.manifest)
  }
  const buf = await readFile(resolved.value).catch(() => null)
  if (!buf || !validateIconMagicBytes(buf)) return fallbackIconSpec(input.manifest)
  const cleanRel = rel.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '')
  const url = input.previewId
    ? `nw-plugin-icon://preview/${encodeURIComponent(input.previewId)}/${cleanRel}`
    : `nw-plugin-icon://pkg/${encodeURIComponent(input.manifest.id)}/${cleanRel}`
  return {
    kind: 'file',
    url,
    ...(input.manifest.icon?.pixelated ? { pixelated: true } : {})
  }
}

/** 解析单个插件视图声明的局部图标；缺省或魔数校验失败时回退至插件主图标。 */
export async function resolveLocalViewIcon(input: {
  readonly manifest: PluginManifest
  readonly rootDir: string
  readonly iconRelPath?: string
  readonly pluginIcon: PluginIconSpec
}): Promise<PluginIconSpec> {
  const rel = input.iconRelPath?.trim()
  if (!rel) return input.pluginIcon
  const resolved = await resolveSafeInside(input.rootDir, rel)
  if (!isOk(resolved)) return input.pluginIcon
  const info = await stat(resolved.value).catch(() => null)
  if (!info || !info.isFile() || info.size > MAX_PLUGIN_ICON_BYTES) return input.pluginIcon
  const buf = await readFile(resolved.value).catch(() => null)
  if (!buf || !validateIconMagicBytes(buf)) return input.pluginIcon
  const cleanRel = rel.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '')
  return {
    kind: 'file',
    url: `nw-plugin-icon://pkg/${encodeURIComponent(input.manifest.id)}/${cleanRel}`
  }
}

function cacheFileBase(pluginId: string, version: string, iconUrl: string): string {
  const safeId = pluginId.replace(/[^a-z0-9-]/gi, '_')
  const digest = createHash('sha256').update(`${pluginId}@${version}:${iconUrl}`).digest('hex')
  return `${safeId}-${digest.slice(0, 16)}`
}

async function findCachedIcon(cacheDir: string, base: string): Promise<string | null> {
  const exts: readonly SupportedIconExt[] = ['png', 'jpg', 'webp', 'ico']
  for (const ext of exts) {
    const name = `${base}.${ext}`
    if (await pathExists(join(cacheDir, name))) return name
  }
  return null
}

/** 抓取远程图标并在主进程校验魔数与体积上限后写入图标缓存目录。 */
export async function resolveAndCacheRemoteIcon(input: {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly iconUrl?: string
  readonly net: PluginNetPort
  readonly iconsCacheDir: string
  readonly tmpRoot: string
}): Promise<PluginIconSpec> {
  const fb = fallbackIconSpec({ id: input.id, name: input.name })
  if (!input.iconUrl || !input.iconUrl.startsWith('https://')) return fb
  const base = cacheFileBase(input.id, input.version, input.iconUrl)
  const existing = await findCachedIcon(input.iconsCacheDir, base)
  if (existing) return { kind: 'file', url: `nw-plugin-icon://cache/${existing}` }

  const tmpFile = join(input.tmpRoot, `.icon-${randomUUID()}.bin`)
  await mkdir(input.tmpRoot, { recursive: true })
  try {
    await input.net.downloadFile(input.iconUrl, tmpFile, {
      maxBytes: MAX_PLUGIN_ICON_BYTES,
      timeoutMs: 8_000
    })
    const bytes = await readFile(tmpFile)
    const ext = validateIconMagicBytes(bytes)
    if (!ext) return fb
    const fileName = `${base}.${ext}`
    await mkdir(input.iconsCacheDir, { recursive: true })
    await writeFile(join(input.iconsCacheDir, fileName), bytes)
    return { kind: 'file', url: `nw-plugin-icon://cache/${fileName}` }
  } catch {
    return fb
  } finally {
    await removeTemp(tmpFile)
  }
}
