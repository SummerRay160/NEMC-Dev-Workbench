/** 插件项目资产轻量扫描、10 类工程语义分类与媒体预览路径安全解析。 */
import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import type {
  PluginManifest,
  PluginProjectAssetCategory,
  PluginProjectAssetEntry,
  ProjectAssetFilter,
  ProjectSnapshot
} from '@workbench/plugin-contract'
import { fail, isOk, mapConcurrent, ok, type Result } from '@workbench/shared'
import { isIgnoredStructureDir, isPackageSkipped } from '@workbench/workspace-core'
import type { PluginsDeps } from '../plugins.ports'
import { isWithinPath, type PersistedPluginRecord } from '../storage'

const MAX_SCAN_DEPTH = 12
const MAX_SCAN_DIRS = 2000
const MAX_SCAN_FILES = 10_000
const DEFAULT_LIMIT = 200
const MAX_LIMIT = 1000

const TEXTURE_EXTS = new Set(['.png', '.tga', '.jpg', '.jpeg', '.webp'])
const SCRIPT_EXTS = new Set(['.py', '.js', '.ts'])
const IGNORED_UI_FILES = new Set(['_ui_defs.json', '_global_variables.json'])
const TEXTURE_META_NAMES = new Set([
  'flipbook_textures.json',
  'terrain_texture.json',
  'item_texture.json'
])

const SAFE_MEDIA_MIME: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.tga': 'image/x-tga',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg'
}

interface PackRootInfo {
  readonly packKind: 'behavior' | 'resource'
  readonly packRoot: string
  readonly packName: string
}

interface RawAssetCandidate {
  readonly fullPath: string
  readonly entry: PluginProjectAssetEntry
}

function isUnsafeProjectAssetPath(rawPath: string): boolean {
  if (typeof rawPath !== 'string' || rawPath.length === 0) return true
  if (/%2e/i.test(rawPath) || rawPath.includes('\0') || rawPath.includes('\\')) return true
  if (rawPath.startsWith('/') || /^[A-Za-z]:/.test(rawPath)) return true
  if (rawPath.split('/').some((s) => s === '' || s === '.' || s === '..' || s.startsWith('.'))) {
    return true
  }
  return isPackageSkipped(rawPath)
}

function isTextureAsset(lower: string, base: string, ext: string): boolean {
  if (TEXTURE_EXTS.has(ext) || TEXTURE_META_NAMES.has(base)) return true
  if (lower.endsWith('.png.mcmeta') || lower.endsWith('.texture_set.json')) return true
  return lower.startsWith('textures/') && ext === '.json'
}

const hasSegOrExt = (lower: string, seg: string, suffix: string): boolean =>
  lower.startsWith(`${seg}/`) || lower.includes(`/${seg}/`) || lower.endsWith(suffix)

const isEntityAsset = (lower: string): boolean =>
  lower.startsWith('entity/') ||
  lower.startsWith('entities/') ||
  lower.endsWith('.entity.json') ||
  lower.startsWith('attachables/')

const isBlockAsset = (lower: string): boolean =>
  lower.startsWith('blocks/') || lower === 'blocks.json' || lower.endsWith('.block.json')

function classifyPluginProjectAsset(
  relInPack: string,
  packKind: 'behavior' | 'resource' | 'project'
): PluginProjectAssetCategory {
  const lower = relInPack.toLowerCase()
  const base = basename(lower)
  const ext = extname(lower)
  const rules: readonly [boolean, PluginProjectAssetCategory][] = [
    [lower === 'manifest.json' || lower === 'pack_icon.png', 'packs'],
    [isTextureAsset(lower, base, ext), 'textures'],
    [packKind !== 'behavior' && lower.startsWith('ui/') && !IGNORED_UI_FILES.has(base), 'ui'],
    [hasSegOrExt(lower, 'models', '.geo.json') || ext === '.bbmodel', 'models'],
    [
      hasSegOrExt(lower, 'animations', '.animation.json') ||
        hasSegOrExt(lower, 'animation_controllers', '.animation_controllers.json'),
      'animations'
    ],
    [isEntityAsset(lower), 'entities'],
    [lower.startsWith('items/') || lower.endsWith('.item.json'), 'items'],
    [isBlockAsset(lower), 'blocks'],
    [SCRIPT_EXTS.has(ext), 'scripts']
  ]
  return rules.find(([matched]) => matched)?.[1] ?? 'other'
}

function buildPackRoots(snapshot: ProjectSnapshot): readonly PackRootInfo[] {
  const toInfo = (dirs: readonly string[], packKind: 'behavior' | 'resource'): PackRootInfo[] =>
    dirs.map((dir) => ({
      packKind,
      packRoot: resolve(dir),
      packName: resolve(dir) === resolve(snapshot.dir) ? snapshot.name : basename(dir)
    }))
  return [
    ...toInfo(snapshot.behaviorPackDirs, 'behavior'),
    ...toInfo(snapshot.resourcePackDirs, 'resource')
  ].sort((a, b) => b.packRoot.length - a.packRoot.length)
}

function resolvePackInfo(
  snapshot: ProjectSnapshot,
  packRoots: readonly PackRootInfo[],
  fullPath: string
): {
  readonly packKind: 'behavior' | 'resource' | 'project'
  readonly packRoot: string
  readonly packName: string
} {
  for (const item of packRoots) {
    if (isWithinPath(item.packRoot, fullPath)) return item
  }
  return { packKind: 'project', packRoot: snapshot.dir, packName: snapshot.name }
}

function shouldSkipEntry(name: string, isDir: boolean): boolean {
  if (name.startsWith('.') || isPackageSkipped(name)) return true
  return isDir && isIgnoredStructureDir(name)
}

function toRawCandidate(input: {
  readonly snapshot: ProjectSnapshot
  readonly packRoots: readonly PackRootInfo[]
  readonly fullPath: string
  readonly name: string
}): RawAssetCandidate | null {
  const relPath = relative(input.snapshot.dir, input.fullPath).replaceAll('\\', '/')
  if (!relPath || isUnsafeProjectAssetPath(relPath)) return null
  const pack = resolvePackInfo(input.snapshot, input.packRoots, input.fullPath)
  const relInPack = relative(pack.packRoot, input.fullPath).replaceAll('\\', '/')
  const parentDir = dirname(relPath)
  return {
    fullPath: input.fullPath,
    entry: {
      relativePath: relPath,
      dir: parentDir === '.' ? '' : parentDir,
      name: input.name,
      ext: extname(input.name).toLowerCase(),
      category: classifyPluginProjectAsset(relInPack, pack.packKind),
      packKind: pack.packKind,
      packName: pack.packName
    }
  }
}

async function scanOneDir(input: {
  readonly snapshot: ProjectSnapshot
  readonly packRoots: readonly PackRootInfo[]
  readonly node: { readonly dir: string; readonly depth: number }
  readonly queue: Array<{ readonly dir: string; readonly depth: number }>
  readonly out: RawAssetCandidate[]
}): Promise<void> {
  const entries = await readdir(input.node.dir, { withFileTypes: true }).catch(() => null)
  if (!entries) return
  for (const ent of entries) {
    if (ent.isSymbolicLink() || input.out.length >= MAX_SCAN_FILES) continue
    const isDir = ent.isDirectory()
    if ((!isDir && !ent.isFile()) || shouldSkipEntry(ent.name, isDir)) continue
    const fullPath = join(input.node.dir, ent.name)
    if (isDir) {
      if (input.node.depth < MAX_SCAN_DEPTH) {
        input.queue.push({ dir: fullPath, depth: input.node.depth + 1 })
      }
      continue
    }
    const candidate = toRawCandidate({
      snapshot: input.snapshot,
      packRoots: input.packRoots,
      fullPath,
      name: ent.name
    })
    if (candidate) input.out.push(candidate)
  }
}

async function walkProjectFiles(snapshot: ProjectSnapshot): Promise<readonly RawAssetCandidate[]> {
  const packRoots = buildPackRoots(snapshot)
  const out: RawAssetCandidate[] = []
  const queue: Array<{ readonly dir: string; readonly depth: number }> = [
    { dir: snapshot.dir, depth: 0 }
  ]
  let visitedDirs = 0
  while (queue.length > 0 && visitedDirs < MAX_SCAN_DIRS && out.length < MAX_SCAN_FILES) {
    const node = queue.shift()
    if (!node) break
    visitedDirs += 1
    await scanOneDir({ snapshot, packRoots, node, queue, out })
  }
  return out
}

function matchesAssetFilter(input: {
  readonly entry: PluginProjectAssetEntry
  readonly cats: ReadonlySet<PluginProjectAssetCategory> | null
  readonly kinds: ReadonlySet<'behavior' | 'resource' | 'project'> | null
  readonly query: string
}): boolean {
  const { entry, cats, kinds, query } = input
  if (cats && !cats.has(entry.category)) return false
  if (kinds && !kinds.has(entry.packKind)) return false
  if (!query) return true
  return (
    entry.name.toLowerCase().includes(query) || entry.relativePath.toLowerCase().includes(query)
  )
}

function normalizePageSlice(filter?: ProjectAssetFilter): {
  readonly offset: number
  readonly limit: number
} {
  const rawOffset = filter?.offset
  const offset =
    typeof rawOffset === 'number' && Number.isFinite(rawOffset)
      ? Math.max(0, Math.floor(rawOffset))
      : 0
  const rawLimit = filter?.limit
  const limit =
    typeof rawLimit === 'number' && Number.isFinite(rawLimit)
      ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(rawLimit)))
      : DEFAULT_LIMIT
  return { offset, limit }
}

function applyFilterAndSlice<T extends { readonly entry: PluginProjectAssetEntry }>(
  items: readonly T[],
  filter?: ProjectAssetFilter
): readonly T[] {
  const cats = filter?.categories?.length ? new Set(filter.categories) : null
  const kinds = filter?.packKinds?.length ? new Set(filter.packKinds) : null
  const query = filter?.query?.trim().toLowerCase() ?? ''
  const filtered = items
    .filter(({ entry }) => matchesAssetFilter({ entry, cats, kinds, query }))
    .sort((a, b) => a.entry.relativePath.localeCompare(b.entry.relativePath))
  const { offset, limit } = normalizePageSlice(filter)
  return filtered.slice(offset, offset + limit)
}

export async function listProjectAssetsForPlugin(
  projects: PluginsDeps['projects'],
  projectId: string,
  filter?: ProjectAssetFilter
): Promise<Result<readonly PluginProjectAssetEntry[]>> {
  if (projects.listProjectAssets) {
    const custom = await projects.listProjectAssets(projectId, filter)
    return ok(
      applyFilterAndSlice(
        custom.map((entry) => ({ entry })),
        filter
      ).map((i) => i.entry)
    )
  }
  const snapshot = await projects.getSnapshot(projectId)
  if (!snapshot) return fail('invalid', '找不到指定项目', { code: 'unknown_project' })
  const dirInfo = await stat(snapshot.dir).catch(() => null)
  if (!dirInfo || !dirInfo.isDirectory()) return ok([])
  const candidates = await walkProjectFiles(snapshot)
  const page = applyFilterAndSlice(candidates, filter)
  const resolved = await mapConcurrent(page, 16, async ({ fullPath, entry }) => {
    const info = await stat(fullPath).catch(() => null)
    return info?.isFile() ? { ...entry, sizeBytes: info.size } : entry
  })
  return ok(resolved)
}

async function resolveTargetFileInRoot(
  realRoot: string,
  relativePath: string
): Promise<Result<{ readonly filePath: string; readonly mimeType: string } | null>> {
  const candidate = resolve(realRoot, relativePath)
  if (!isWithinPath(realRoot, candidate) || candidate === realRoot) {
    return fail('invalid', '请求路径超出项目目录', { code: 'plugin_unsafe_path' })
  }
  const lstatInfo = await lstat(candidate).catch(() => null)
  if (!lstatInfo) return ok(null)
  const realTarget = await realpath(candidate).catch(() => null)
  if (!realTarget || !isWithinPath(realRoot, realTarget)) {
    return fail('invalid', '项目资产路径符号链接越界', { code: 'plugin_unsafe_path' })
  }
  const targetInfo = await stat(realTarget).catch(() => null)
  if (!targetInfo || !targetInfo.isFile()) return ok(null)
  const mimeType = SAFE_MEDIA_MIME[extname(realTarget).toLowerCase()]
  return ok(mimeType ? { filePath: realTarget, mimeType } : null)
}

export async function resolveProjectAssetMediaForPlugin(input: {
  readonly projects: PluginsDeps['projects']
  readonly protocols: PluginsDeps['protocols']
  readonly pluginId: string
  readonly projectId: string
  readonly relativePath: string
  readonly viewId?: string
}): Promise<Result<string | null>> {
  if (isUnsafeProjectAssetPath(input.relativePath)) {
    return fail('invalid', '请求路径不安全或包含隐藏受限目录', { code: 'plugin_unsafe_path' })
  }
  const viewPart = input.viewId ? { viewId: input.viewId } : {}
  if (input.projects.resolveProjectAssetFile) {
    const hit = await input.projects.resolveProjectAssetFile(input.projectId, input.relativePath)
    if (!hit) return ok(null)
    return ok(
      await input.protocols.registerMediaArtifact({
        pluginId: input.pluginId,
        ...viewPart,
        filePath: hit.filePath,
        mimeType: hit.mimeType
      })
    )
  }
  const snapshot = await input.projects.getSnapshot(input.projectId)
  if (!snapshot) return fail('invalid', '找不到指定项目', { code: 'unknown_project' })
  const realRoot = await realpath(snapshot.dir).catch(() => null)
  if (!realRoot) return fail('invalid', '找不到指定项目', { code: 'unknown_project' })
  const target = await resolveTargetFileInRoot(realRoot, input.relativePath)
  if (target.kind !== 'ok') return target
  if (!target.value) return ok(null)
  return ok(
    await input.protocols.registerMediaArtifact({
      pluginId: input.pluginId,
      ...viewPart,
      filePath: target.value.filePath,
      mimeType: target.value.mimeType,
      allowedRoots: [realRoot]
    })
  )
}

async function requireProjectReadPlugin(
  getPlugin: (pluginId: string) => Promise<{
    readonly record: PersistedPluginRecord
    readonly manifest: PluginManifest
    readonly rootDir: string
  } | null>,
  pluginId: string
): Promise<Result<null>> {
  const loaded = await getPlugin(pluginId)
  if (!loaded) return fail('invalid', '找不到指定插件', { code: 'plugin_not_found' })
  const { record } = loaded
  if (!record.enabled || record.state === 'installed_disabled') {
    return fail('invalid', '插件未启用', { code: 'plugin_disabled' })
  }
  if (record.state === 'faulted') {
    return fail('invalid', record.faultReason ?? '插件处于熔断故障状态', { code: 'plugin_faulted' })
  }
  if (record.state === 'incompatible') {
    return fail('invalid', '插件与当前环境不兼容', { code: 'plugin_incompatible' })
  }
  if (!record.grantedPermissions.includes('fs:project-read')) {
    return fail('invalid', '插件未获得 fs:project-read 权限', {
      code: 'plugin_permission_denied',
      params: { permission: 'fs:project-read' }
    })
  }
  return ok(null)
}

export function createProjectBridgeActions(ctx: {
  readonly getPlugin: (pluginId: string) => Promise<{
    readonly record: PersistedPluginRecord
    readonly manifest: PluginManifest
    readonly rootDir: string
  } | null>
  readonly projects: PluginsDeps['projects']
  readonly protocols: PluginsDeps['protocols']
}) {
  return {
    async projectList(pluginId: string): Promise<Result<readonly ProjectSnapshot[]>> {
      const guard = await requireProjectReadPlugin(ctx.getPlugin, pluginId)
      if (!isOk(guard)) return guard
      return ok(ctx.projects.listSnapshots ? await ctx.projects.listSnapshots() : [])
    },
    async projectSnapshot(input: {
      readonly pluginId: string
      readonly projectId: string
    }): Promise<Result<ProjectSnapshot | null>> {
      const guard = await requireProjectReadPlugin(ctx.getPlugin, input.pluginId)
      if (!isOk(guard)) return guard
      return ok(await ctx.projects.getSnapshot(input.projectId))
    },
    async projectAssets(input: {
      readonly pluginId: string
      readonly projectId: string
      readonly filter?: ProjectAssetFilter
    }): Promise<Result<readonly PluginProjectAssetEntry[]>> {
      const guard = await requireProjectReadPlugin(ctx.getPlugin, input.pluginId)
      if (!isOk(guard)) return guard
      return listProjectAssetsForPlugin(ctx.projects, input.projectId, input.filter)
    },
    async projectAssetMedia(input: {
      readonly pluginId: string
      readonly projectId: string
      readonly relativePath: string
      readonly viewId?: string
    }): Promise<Result<string | null>> {
      const guard = await requireProjectReadPlugin(ctx.getPlugin, input.pluginId)
      if (!isOk(guard)) return guard
      return resolveProjectAssetMediaForPlugin({
        projects: ctx.projects,
        protocols: ctx.protocols,
        pluginId: input.pluginId,
        projectId: input.projectId,
        relativePath: input.relativePath,
        viewId: input.viewId
      })
    }
  }
}
