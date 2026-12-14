/** 资产包纹理目录枚举与引用路径规范化：按 Bedrock / Java 域格式遍历纹理目录。 */
import { readdir } from 'node:fs/promises'
import { basename, extname, join, relative, resolve } from 'node:path'
import type { ProjectAssetPackKind } from '../../../../shared/dto/studio-editor'
import type { ProjectEditorTarget } from '../studio-editor.ports'

const MAX_TEX_WALK_DEPTH = 12
const TEXTURE_EXTS = new Set(['.png', '.tga', '.jpg', '.jpeg'])

export interface ListedPackTexture {
  readonly textureRef: string
  readonly filePath: string
  readonly packKind: ProjectAssetPackKind | 'devpack'
  readonly packName: string
  readonly packRoot: string
}

export function describeRootOrigin(
  project: ProjectEditorTarget,
  root: string
): { readonly packKind: ProjectAssetPackKind | 'devpack'; readonly packName: string } {
  const absRoot = resolve(root).toLowerCase()
  const pack = project.packs.find((p) => resolve(p.path).toLowerCase() === absRoot)
  if (pack) {
    const packKind: ProjectAssetPackKind =
      pack.kind === 'behavior' || pack.kind === 'resource' ? pack.kind : 'project'
    return { packKind, packName: pack.name }
  }
  if (absRoot === resolve(project.dir).toLowerCase()) {
    return { packKind: 'project', packName: project.name }
  }
  return { packKind: 'devpack', packName: basename(root) || 'devpack' }
}

export function computeTextureRef(
  root: string,
  filePath: string,
  flavor: 'bedrock' | 'java'
): string {
  const rel = relative(root, filePath)
    .replaceAll('\\', '/')
    .replace(/\.[^/.]+$/, '')
  if (flavor === 'java') {
    const m = /^assets\/([^/]+)\/textures\/(.+)$/i.exec(rel)
    if (m && m[1] && m[2]) return `${m[1]}:${m[2]}`
  }
  return rel
}

async function walkTexturesDir(opts: {
  readonly root: string
  readonly dir: string
  readonly depth: number
  readonly limit: number
  readonly query: string
  readonly flavor: 'bedrock' | 'java'
  readonly project: ProjectEditorTarget
  readonly out: ListedPackTexture[]
  readonly seen: Set<string>
}): Promise<void> {
  if (opts.depth > MAX_TEX_WALK_DEPTH || opts.out.length >= opts.limit) return
  let entries
  try {
    entries = await readdir(opts.dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (opts.out.length >= opts.limit) return
    const full = join(opts.dir, entry.name)
    if (entry.isDirectory()) {
      await walkTexturesDir({ ...opts, dir: full, depth: opts.depth + 1 })
      continue
    }
    if (!entry.isFile() || !TEXTURE_EXTS.has(extname(entry.name).toLowerCase())) continue
    const ref = computeTextureRef(opts.root, full, opts.flavor)
    const dedup = `${ref.toLowerCase()}|${resolve(full).toLowerCase()}`
    if (opts.seen.has(dedup)) continue
    if (opts.query && !ref.toLowerCase().includes(opts.query)) continue
    opts.seen.add(dedup)
    const origin = describeRootOrigin(opts.project, opts.root)
    opts.out.push({
      textureRef: ref,
      filePath: resolve(full),
      packKind: origin.packKind,
      packName: origin.packName,
      packRoot: opts.root
    })
  }
}

export async function listTexturesForFlavor(opts: {
  readonly roots: readonly string[]
  readonly project: ProjectEditorTarget
  readonly flavor: 'bedrock' | 'java'
  readonly query: string
  readonly limit: number
}): Promise<ListedPackTexture[]> {
  const out: ListedPackTexture[] = []
  const seen = new Set<string>()
  for (const root of opts.roots) {
    if (out.length >= opts.limit) break
    if (opts.flavor === 'bedrock') {
      await walkTexturesDir({ ...opts, root, dir: join(root, 'textures'), depth: 0, out, seen })
      continue
    }
    let nsEntries
    try {
      nsEntries = await readdir(join(root, 'assets'), { withFileTypes: true })
    } catch {
      continue
    }
    for (const ns of nsEntries) {
      if (!ns.isDirectory() || out.length >= opts.limit) continue
      await walkTexturesDir({
        ...opts,
        root,
        dir: join(root, 'assets', ns.name, 'textures'),
        depth: 0,
        out,
        seen
      })
    }
  }
  return out
}
