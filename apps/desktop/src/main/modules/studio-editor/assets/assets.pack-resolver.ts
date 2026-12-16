/** 统一主进程资产包解析器：封装 Bedrock ResourcePackStack 与 Java assets/<ns>/ 扩展槽，强制真实路径边界校验。 */
import { readFile, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import { createResourcePackStack, type ResourcePackStack } from '@etrnex-studio/jsonui-engine'
import type { TextureReferenceItem } from '../../../../shared/dto/studio-editor'
import type { ProjectEditorTarget } from '../studio-editor.ports'
import {
  collectSubdirJsonFiles,
  deduplicateRoots,
  extractModelIdsFromDoc,
  extractTopRecordKeys,
  findEntitiesReferencing,
  findTextureReferencesInProject,
  isInsideAnyAllowedRoot,
  isUnsafeRef,
  parseNamespacedRef,
  readSafeJsonc,
  resolveJavaParentChain,
  type JavaResolvedChain,
  type ResolverAccess
} from './assets.pack-links'
import {
  computeTextureRef,
  describeRootOrigin,
  listTexturesForFlavor,
  type ListedPackTexture
} from './assets.pack-textures'
import { toOwnedBytes } from './assets.image-meta'
import { isRealPathInsideDir } from './assets.paths'

const TEXTURE_EXTS = new Set(['.png', '.tga', '.jpg', '.jpeg'])
const MAX_READ_BYTES = 32 * 1024 * 1024
const MAX_TEXT_BYTES = 16 * 1024 * 1024
const DEFAULT_TEX_LIMIT = 200
const MAX_TEX_LIMIT = 500
const HINT_SCAN_LIMIT = 4000
const MAX_NAME_HINTS = 32

interface ResolvedPackSidecar {
  readonly filePath: string
  readonly kind: 'mcmeta' | 'nineslice' | 'texture_set' | 'flipbook'
  readonly text: string
}

interface PackContext {
  readonly project: ProjectEditorTarget
  readonly flavor: 'bedrock' | 'java'
  readonly stack: ResourcePackStack
  readonly resourceRoots: readonly string[]
  readonly overlayRoots: readonly string[]
  readonly allowedRoots: readonly string[]
  readonly access: ResolverAccess
}

type ListTexturesOptions = {
  readonly query?: string
  readonly includeBasePacks?: boolean
  readonly limit?: number
  readonly nameHints?: readonly string[]
}

export interface AssetPackResolver {
  readonly packFlavor: 'bedrock' | 'java'
  readonly overlayRoots: readonly string[]
  readonly builtinFontsDir: string | null
  fontPackRoots(): readonly string[]
  resolveGlyphSheetFile(page: string): Promise<string | null>
  resolveTexture(ref: string): Promise<ListedPackTexture | null>
  resolveTextureSidecar(refOrFilePath: string): Promise<ResolvedPackSidecar | null>
  resolveModel(idOrPath: string): Promise<string | null>
  resolveJavaModelChain(idOrPath: string): Promise<JavaResolvedChain | null>
  resolveAnimation(idOrPath: string): Promise<string | null>
  resolveController(idOrPath: string): Promise<string | null>
  findEntitiesForModelOrAnim(filePath: string): Promise<readonly string[]>
  listPackTextures(options?: ListTexturesOptions): Promise<readonly ListedPackTexture[]>
  findTextureReferences(
    textureRef: string | null,
    filePath: string
  ): Promise<readonly TextureReferenceItem[]>
  isPathAllowed(absPath: string): Promise<boolean>
  readFileBytes(absPath: string, maxBytes?: number): Promise<Uint8Array | null>
  readTextFile(absPath: string): Promise<string | null>
  resolveSafeRelativePath(baseDir: string, relPath: string): Promise<string | null>
}

function findMatchingRoot(roots: readonly string[], filePath: string): string | null {
  const abs = resolve(filePath).toLowerCase()
  const hits = roots.filter((r) => {
    const p = resolve(r).toLowerCase()
    return abs === p || abs.startsWith(p + '\\') || abs.startsWith(p + '/')
  })
  return hits.sort((a, b) => resolve(b).length - resolve(a).length)[0] ?? null
}

async function resolveFileCandidate(
  allowedRoots: readonly string[],
  candidate: string
): Promise<string | null> {
  try {
    const st = await stat(candidate)
    if (!st.isFile()) return null
  } catch {
    return null
  }
  return (await isInsideAnyAllowedRoot(allowedRoots, candidate)) ? resolve(candidate) : null
}

async function resolveTextureInRoots(
  roots: readonly string[],
  allowedRoots: readonly string[],
  relCandidates: readonly string[]
): Promise<{ readonly filePath: string; readonly root: string } | null> {
  for (const root of roots) {
    for (const rel of relCandidates) {
      const hit = await resolveFileCandidate(allowedRoots, join(root, rel))
      if (hit) return { filePath: hit, root }
    }
  }
  return null
}

function buildSidecarCandidates(
  filePath: string
): ReadonlyArray<{ readonly path: string; readonly kind: ResolvedPackSidecar['kind'] }> {
  const ext = extname(filePath)
  const stem = ext ? filePath.slice(0, -ext.length) : filePath
  return [
    { path: `${filePath}.mcmeta`, kind: 'mcmeta' },
    { path: `${stem}.png.mcmeta`, kind: 'mcmeta' },
    { path: `${stem}.texture_set.json`, kind: 'texture_set' },
    { path: `${stem}.json`, kind: 'nineslice' }
  ]
}

function normalizePackRef(raw: string): string {
  return raw
    .trim()
    .replace(/^pack:\/\//i, '')
    .replaceAll('\\', '/')
}

async function resolveRelativePathMatch(
  access: ResolverAccess,
  trimmed: string,
  javaSubDir?: string
): Promise<string | null> {
  const parsed = javaSubDir ? parseNamespacedRef(trimmed) : null
  if (parsed && javaSubDir) {
    const rel = join('assets', parsed.ns, javaSubDir, `${parsed.path.replace(/\.json$/i, '')}.json`)
    const hit = await resolveTextureInRoots(access.overlayRoots, access.allowedRoots, [rel])
    if (hit) return hit.filePath
  }
  return (
    (await resolveTextureInRoots(access.overlayRoots, access.allowedRoots, [trimmed]))?.filePath ??
    null
  )
}

async function resolveSafeByPathOrId(
  access: ResolverAccess,
  idOrPath: string,
  spec: {
    readonly subDirs: readonly string[]
    readonly matchDoc: (doc: Record<string, unknown>, id: string) => boolean
    readonly javaSubDir?: string
  }
): Promise<string | null> {
  const trimmed = idOrPath.trim()
  if (!trimmed) return null
  if (isAbsolute(trimmed)) return resolveFileCandidate(access.allowedRoots, trimmed)
  if (trimmed.includes('/') || trimmed.includes(':') || trimmed.endsWith('.json')) {
    const pathHit = await resolveRelativePathMatch(access, trimmed, spec.javaSubDir)
    if (pathHit) return pathHit
  }
  const files = await collectSubdirJsonFiles(access.packRoots, spec.subDirs, access.allowedRoots)
  for (const file of files) {
    if (basename(file, '.json') === trimmed || basename(file, '.geo.json') === trimmed) return file
    const doc = await readSafeJsonc(access.allowedRoots, file)
    if (doc && spec.matchDoc(doc, trimmed)) return file
  }
  return null
}

function buildBedrockTextureCandidates(rawRef: string): string[] {
  const clean = normalizePackRef(rawRef)
  if (!clean || isUnsafeRef(clean)) return []
  if (TEXTURE_EXTS.has(extname(clean).toLowerCase())) return [clean]
  return [clean, '.png', '.tga', '.jpg', '.jpeg'].map((e) => (e === clean ? clean : `${clean}${e}`))
}

function buildJavaTextureCandidates(rawRef: string): string[] {
  const parsed = parseNamespacedRef(rawRef)
  if (!parsed) return []
  const base = join('assets', parsed.ns, 'textures', parsed.path.replace(/\.(png|tga|jpe?g)$/i, ''))
  return ['.png', '.tga', '.jpg', '.jpeg'].map((e) => `${base}${e}`)
}

function toListedTexture(opts: {
  readonly project: ProjectEditorTarget
  readonly root: string
  readonly filePath: string
  readonly flavor: 'bedrock' | 'java'
}): ListedPackTexture {
  const origin = describeRootOrigin(opts.project, opts.root)
  return {
    textureRef: computeTextureRef(opts.root, opts.filePath, opts.flavor),
    filePath: resolve(opts.filePath),
    packKind: origin.packKind,
    packName: origin.packName,
    packRoot: opts.root
  }
}

async function resolveTextureImpl(
  ctx: PackContext,
  rawRef: string
): Promise<ListedPackTexture | null> {
  if (!rawRef || isUnsafeRef(rawRef)) return null
  if (ctx.flavor === 'bedrock') {
    const stackHit = ctx.stack.resolveTextureFile(normalizePackRef(rawRef))
    if (stackHit && (await isInsideAnyAllowedRoot(ctx.allowedRoots, stackHit))) {
      const root =
        findMatchingRoot(ctx.overlayRoots, stackHit) ?? ctx.overlayRoots[0] ?? ctx.project.dir
      return toListedTexture({ project: ctx.project, root, filePath: stackHit, flavor: 'bedrock' })
    }
  }
  const candidates =
    ctx.flavor === 'java'
      ? buildJavaTextureCandidates(rawRef)
      : buildBedrockTextureCandidates(rawRef)
  const hit =
    candidates.length > 0
      ? await resolveTextureInRoots(ctx.overlayRoots, ctx.allowedRoots, candidates)
      : null
  return hit
    ? toListedTexture({
        project: ctx.project,
        root: hit.root,
        filePath: hit.filePath,
        flavor: ctx.flavor
      })
    : null
}

async function readSafeBytes(
  allowedRoots: readonly string[],
  absPath: string,
  maxBytes = MAX_READ_BYTES
): Promise<Uint8Array | null> {
  try {
    const st = await stat(absPath)
    if (!st.isFile() || st.size === 0 || st.size > maxBytes) return null
    if (!(await isInsideAnyAllowedRoot(allowedRoots, absPath))) return null
    return toOwnedBytes(await readFile(absPath))
  } catch {
    return null
  }
}

async function readSafeText(
  allowedRoots: readonly string[],
  absPath: string
): Promise<string | null> {
  try {
    const st = await stat(absPath)
    if (!st.isFile() || st.size > MAX_TEXT_BYTES) return null
    if (!(await isInsideAnyAllowedRoot(allowedRoots, absPath))) return null
    return await readFile(absPath, 'utf8')
  } catch {
    return null
  }
}

async function resolveSidecarImpl(
  ctx: PackContext,
  refOrFilePath: string
): Promise<ResolvedPackSidecar | null> {
  const texPath = isAbsolute(refOrFilePath)
    ? await resolveFileCandidate(ctx.allowedRoots, refOrFilePath)
    : ((await resolveTextureImpl(ctx, refOrFilePath))?.filePath ?? null)
  if (texPath) {
    const candidates = buildSidecarCandidates(texPath)
    const texts = await Promise.all(candidates.map((c) => readSafeText(ctx.allowedRoots, c.path)))
    const idx = texts.findIndex((t) => t !== null)
    if (idx >= 0) {
      const hit = candidates[idx] as (typeof candidates)[number]
      return { filePath: resolve(hit.path), kind: hit.kind, text: texts[idx] as string }
    }
  }
  const cleanRef = normalizePackRef(refOrFilePath)
  const stackSidecar = !isUnsafeRef(cleanRef) ? ctx.stack.resolveTextureSidecar(cleanRef) : null
  const stackText = stackSidecar ? await readSafeText(ctx.allowedRoots, stackSidecar) : null
  return stackSidecar && stackText !== null
    ? { filePath: resolve(stackSidecar), kind: 'nineslice', text: stackText }
    : null
}

function scoreHintMatch(item: ListedPackTexture, hints: readonly string[]): number {
  const ref = item.textureRef.toLowerCase()
  const stem = basename(ref)
  let best = 0
  for (const h of hints) {
    if (ref === h || stem === h) return 2
    if (ref.includes(h)) best = 1
  }
  return best
}

async function listPackTexturesImpl(
  ctx: PackContext,
  options?: ListTexturesOptions
): Promise<ListedPackTexture[]> {
  const limit = Math.max(1, Math.min(MAX_TEX_LIMIT, options?.limit ?? DEFAULT_TEX_LIMIT))
  const hints = (options?.nameHints ?? [])
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, MAX_NAME_HINTS)
  const listed = await listTexturesForFlavor({
    roots: options?.includeBasePacks
      ? ctx.overlayRoots
      : deduplicateRoots([...ctx.resourceRoots, ctx.project.dir]),
    project: ctx.project,
    flavor: ctx.flavor,
    query: (options?.query ?? '').trim().toLowerCase(),
    limit: hints.length > 0 ? HINT_SCAN_LIMIT : limit
  })
  if (hints.length === 0) return listed.slice(0, limit)
  return listed
    .map((item, idx) => {
      const hs = scoreHintMatch(item, hints)
      return { item, idx, hs, matched: hs > 0 ? 1 : 0, proj: item.packKind !== 'devpack' ? 1 : 0 }
    })
    .sort((a, b) => b.matched - a.matched || b.proj - a.proj || b.hs - a.hs || a.idx - b.idx)
    .slice(0, limit)
    .map((e) => e.item)
}

function createPackAccess(
  project: ProjectEditorTarget,
  devPackPath: string | null,
  flavor: 'bedrock' | 'java'
): PackContext {
  const resourceRoots = project.packs.filter((p) => p.kind === 'resource').map((p) => p.path)
  const packRoots = deduplicateRoots([...project.packs.map((p) => p.path), project.dir])
  const stack = createResourcePackStack({
    projectPackRoots: [project.dir, ...resourceRoots],
    devPackPath
  })
  const orderedProjectRoots = deduplicateRoots([...resourceRoots, ...packRoots])
  const overlayRoots =
    flavor === 'java'
      ? orderedProjectRoots
      : deduplicateRoots([...orderedProjectRoots, ...stack.overlayRoots])
  const allowedRoots = deduplicateRoots([project.dir, ...overlayRoots])
  const access: ResolverAccess = {
    project,
    allowedRoots,
    overlayRoots,
    packRoots,
    resolveModelPath: (idOrPath) =>
      resolveSafeByPathOrId(access, idOrPath, {
        subDirs: ['models', 'assets'],
        javaSubDir: 'models',
        matchDoc: (doc, id) => extractModelIdsFromDoc(doc).includes(id)
      })
  }
  return { project, flavor, stack, resourceRoots, overlayRoots, allowedRoots, access }
}

/** 创建统一主进程资产包解析器（Bedrock / Java 扩展槽），所有解析结果强制执行真实路径边界检查。 */
export function createAssetPackResolver(
  project: ProjectEditorTarget,
  devPackPath: string | null,
  flavor: 'bedrock' | 'java' = 'bedrock'
): AssetPackResolver {
  const ctx = createPackAccess(project, devPackPath, flavor)
  return {
    packFlavor: flavor,
    overlayRoots: ctx.stack.overlayRoots,
    builtinFontsDir: ctx.stack.builtinFontsDir,
    fontPackRoots: () => ctx.stack.fontPackRoots(),
    async resolveGlyphSheetFile(page) {
      const hit = ctx.stack.resolveGlyphSheetFile(page)
      return hit && (await isInsideAnyAllowedRoot(ctx.allowedRoots, hit)) ? hit : null
    },
    resolveTexture: (ref) => resolveTextureImpl(ctx, ref),
    resolveTextureSidecar: (refOrFilePath) => resolveSidecarImpl(ctx, refOrFilePath),
    resolveModel: ctx.access.resolveModelPath,
    resolveJavaModelChain: (idOrPath) =>
      ctx.access
        .resolveModelPath(idOrPath)
        .then((file) => (file ? resolveJavaParentChain(ctx.access, file) : null)),
    resolveAnimation: (idOrPath) =>
      resolveSafeByPathOrId(ctx.access, idOrPath, {
        subDirs: ['animations', 'assets'],
        javaSubDir: 'animations',
        matchDoc: (doc, id) => extractTopRecordKeys(doc, 'animations').includes(id)
      }),
    resolveController: (idOrPath) =>
      resolveSafeByPathOrId(ctx.access, idOrPath, {
        subDirs: ['animation_controllers'],
        matchDoc: (doc, id) => extractTopRecordKeys(doc, 'animation_controllers').includes(id)
      }),
    findEntitiesForModelOrAnim: (filePath) => findEntitiesReferencing(ctx.access, filePath),
    listPackTextures: (options) => listPackTexturesImpl(ctx, options),
    findTextureReferences: (textureRef, filePath) =>
      findTextureReferencesInProject(ctx.access, textureRef, filePath),
    isPathAllowed: (absPath) => isInsideAnyAllowedRoot(ctx.allowedRoots, absPath),
    readFileBytes: (absPath, maxBytes) => readSafeBytes(ctx.allowedRoots, absPath, maxBytes),
    readTextFile: (absPath) => readSafeText(ctx.allowedRoots, absPath),
    async resolveSafeRelativePath(baseDir, relPath) {
      if (!relPath || isUnsafeRef(relPath)) return null
      const candidate = resolve(baseDir, relPath)
      if (!(await isRealPathInsideDir(baseDir, candidate))) return null
      return (await isInsideAnyAllowedRoot(ctx.allowedRoots, candidate)) ? candidate : null
    }
  }
}
