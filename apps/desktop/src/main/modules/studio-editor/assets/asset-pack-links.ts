/** 资产包模型/动作/实体关联与 Java 继承链解析，所有路径均经真实目录边界校验。 */
import { readdir, readFile, realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { parseJsonc } from '@etrnex-studio/jsonui-engine'
import type { TextureReferenceItem } from '../../../../shared/dto/studio-editor'
import type { ProjectEditorTarget } from '../studio-editor.ports'
import { classifyPackAsset } from './assets.scan'

const MAX_SCAN_DEPTH = 10
const MAX_JAVA_PARENT_DEPTH = 32
const MAX_JSON_READ_BYTES = 8 * 1024 * 1024
const MAX_REF_RESULTS = 64
const ENTITY_SCAN_CONCURRENCY = 16

/** 有界并发批处理：按固定并发上限执行任务并保持输入顺序。 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return []
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const laneCount = Math.min(Math.max(1, concurrency), items.length)
  const runLane = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const idx = nextIndex
      nextIndex += 1
      results[idx] = await worker(items[idx] as T)
    }
  }
  await Promise.all(Array.from({ length: laneCount }, () => runLane()))
  return results
}

export interface ResolverAccess {
  readonly project: ProjectEditorTarget
  readonly allowedRoots: readonly string[]
  readonly overlayRoots: readonly string[]
  readonly packRoots: readonly string[]
  readonly resolveModelPath: (idOrPath: string) => Promise<string | null>
}

export interface JavaResolvedChain {
  readonly filePath: string
  readonly text: string
  readonly parentChain: readonly string[]
  readonly textures: Readonly<Record<string, string>>
}

export interface EntityLinkDescription {
  readonly geometryIds: readonly string[]
  readonly animationIds: readonly string[]
  readonly textureRefs: readonly string[]
}

export function isUnsafeRef(raw: string): boolean {
  if (!raw || raw.includes('\0')) return true
  if (/^[a-z]+:\/\//i.test(raw) && !/^pack:\/\//i.test(raw)) return true
  const norm = raw.replace(/^pack:\/\//i, '').replaceAll('\\', '/')
  if (norm.startsWith('/') || /^[a-z]:/i.test(norm)) return true
  return norm.split('/').some((seg) => seg === '..')
}

export function parseNamespacedRef(
  raw: string,
  defaultNs = 'minecraft'
): { readonly ns: string; readonly path: string } | null {
  const clean = raw
    .trim()
    .replace(/^pack:\/\//i, '')
    .replaceAll('\\', '/')
  if (!clean || isUnsafeRef(clean)) return null
  const idx = clean.indexOf(':')
  if (idx < 0) return { ns: defaultNs, path: clean }
  const ns = clean.slice(0, idx).trim()
  const path = clean.slice(idx + 1).trim()
  if (!ns || !path || !/^[a-z0-9_.-]+$/i.test(ns)) return null
  return { ns, path }
}

export function deduplicateRoots(roots: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const r of roots) {
    const abs = resolve(r)
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs
    if (!seen.has(key)) {
      seen.add(key)
      out.push(abs)
    }
  }
  return out
}

const REAL_ROOTS_CACHE = new WeakMap<readonly string[], Promise<readonly string[]>>()

function normalizeComparePath(target: string): string {
  const abs = resolve(target)
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

function isLexicalInsideDir(dir: string, file: string, allowSame = false): boolean {
  const rel = relative(normalizeComparePath(dir), normalizeComparePath(file))
  if (rel === '') return allowSame
  return !rel.startsWith('..') && !isAbsolute(rel)
}

function resolveAllowedRealRoots(roots: readonly string[]): Promise<readonly string[]> {
  const cached = REAL_ROOTS_CACHE.get(roots)
  if (cached) return cached
  const pending = Promise.all(roots.map((r) => realpath(r).catch(() => null))).then((resolved) =>
    resolved.filter((r): r is string => r !== null)
  )
  REAL_ROOTS_CACHE.set(roots, pending)
  return pending
}

export async function isInsideAnyAllowedRoot(
  roots: readonly string[],
  candidate: string
): Promise<boolean> {
  let realFile: string
  try {
    realFile = await realpath(resolve(candidate))
  } catch {
    return false
  }
  const realRoots = await resolveAllowedRealRoots(roots)
  return realRoots.some((root) => isLexicalInsideDir(root, realFile))
}

export async function readSafeJsonc(
  roots: readonly string[],
  filePath: string
): Promise<Record<string, unknown> | null> {
  if (!(await isInsideAnyAllowedRoot(roots, filePath))) return null
  try {
    const raw = await readFile(filePath, 'utf8')
    if (raw.length > MAX_JSON_READ_BYTES) return null
    const parsed = parseJsonc(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

async function walkJsonFiles(dir: string, out: string[], depth = 0): Promise<void> {
  if (depth > MAX_SCAN_DEPTH || out.length >= 500) return
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (out.length >= 500) return
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      await walkJsonFiles(full, out, depth + 1)
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) {
      out.push(full)
    }
  }
}

async function appendDirJsonFiles(opts: {
  readonly dir: string
  readonly allowedRoots: readonly string[]
  readonly seen: Set<string>
  readonly out: string[]
}): Promise<void> {
  const files: string[] = []
  await walkJsonFiles(opts.dir, files)
  for (const f of files) {
    const key = f.toLowerCase()
    if (opts.seen.has(key) || !(await isInsideAnyAllowedRoot(opts.allowedRoots, f))) continue
    opts.seen.add(key)
    opts.out.push(f)
  }
}

export async function collectSubdirJsonFiles(
  roots: readonly string[],
  subDirs: readonly string[],
  allowedRoots: readonly string[]
): Promise<string[]> {
  const out: string[] = []
  const seen = new Set<string>()
  for (const root of roots) {
    for (const sub of subDirs) {
      await appendDirJsonFiles({ dir: join(root, sub), allowedRoots, seen, out })
    }
  }
  return out
}

function extractGeoItemId(item: unknown): string | null {
  if (!item || typeof item !== 'object') return null
  const desc = (item as Record<string, unknown>)['description']
  if (!desc || typeof desc !== 'object') return null
  const id = (desc as Record<string, unknown>)['identifier']
  return typeof id === 'string' && id ? id : null
}

export function extractModelIdsFromDoc(doc: Record<string, unknown>): string[] {
  const ids: string[] = []
  const mcGeo = doc['minecraft:geometry']
  if (Array.isArray(mcGeo)) {
    for (const item of mcGeo) {
      const id = extractGeoItemId(item)
      if (id) ids.push(id)
    }
  }
  for (const key of Object.keys(doc)) {
    if (key.startsWith('geometry.')) ids.push(key)
  }
  return ids
}

export function extractTopRecordKeys(
  doc: Record<string, unknown>,
  field: 'animations' | 'animation_controllers'
): string[] {
  const obj = doc[field]
  return obj && typeof obj === 'object' ? Object.keys(obj as Record<string, unknown>) : []
}

function collectStringValues(raw: unknown): string[] {
  if (!raw || typeof raw !== 'object') return []
  const out: string[] = []
  for (const v of Object.values(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v) out.push(v)
  }
  return out
}

export function parseEntityAnimationShortNames(
  doc: Record<string, unknown>
): Record<string, string> {
  const root =
    (doc['minecraft:client_entity'] as Record<string, unknown> | undefined) ??
    (doc['minecraft:attachable'] as Record<string, unknown> | undefined)
  const desc = root?.['description']
  if (!desc || typeof desc !== 'object') return {}
  const rawAnims = (desc as Record<string, unknown>)['animations']
  if (!rawAnims || typeof rawAnims !== 'object' || Array.isArray(rawAnims)) return {}
  const out: Record<string, string> = {}
  for (const [key, val] of Object.entries(rawAnims as Record<string, unknown>)) {
    if (typeof val === 'string' && key && val) out[key] = val
  }
  return out
}

export function parseEntityLinkDescription(doc: Record<string, unknown>): EntityLinkDescription {
  const root =
    (doc['minecraft:client_entity'] as Record<string, unknown> | undefined) ??
    (doc['minecraft:attachable'] as Record<string, unknown> | undefined)
  const desc = root?.['description']
  if (!desc || typeof desc !== 'object') {
    return { geometryIds: [], animationIds: [], textureRefs: [] }
  }
  const d = desc as Record<string, unknown>
  return {
    geometryIds: collectStringValues(d['geometry']),
    animationIds: collectStringValues(d['animations']),
    textureRefs: collectStringValues(d['textures'])
  }
}

async function matchEntityFile(opts: {
  readonly file: string
  readonly targetIds: ReadonlySet<string>
  readonly needles: readonly string[]
}): Promise<boolean> {
  let raw: string
  try {
    raw = await readFile(opts.file, 'utf8')
  } catch {
    return false
  }
  if (raw.length > MAX_JSON_READ_BYTES) return false
  const lower = raw.toLowerCase()
  if (!opts.needles.some((n) => lower.includes(n))) return false
  try {
    const parsed = parseJsonc(raw)
    if (!parsed || typeof parsed !== 'object') return false
    const desc = parseEntityLinkDescription(parsed as Record<string, unknown>)
    return (
      desc.geometryIds.some((id) => opts.targetIds.has(id)) ||
      desc.animationIds.some((id) => opts.targetIds.has(id))
    )
  } catch {
    return false
  }
}

export async function findEntitiesReferencing(
  access: ResolverAccess,
  targetFilePath: string
): Promise<readonly string[]> {
  const doc = await readSafeJsonc(access.allowedRoots, targetFilePath)
  const targetIds = new Set<string>([
    basename(targetFilePath, '.json'),
    basename(targetFilePath, '.geo.json'),
    basename(targetFilePath, '.animation.json')
  ])
  if (doc) {
    for (const id of extractModelIdsFromDoc(doc)) targetIds.add(id)
    for (const id of extractTopRecordKeys(doc, 'animations')) targetIds.add(id)
    for (const id of extractTopRecordKeys(doc, 'animation_controllers')) targetIds.add(id)
  }
  const needles = [...targetIds].filter((id) => id.length > 0).map((id) => id.toLowerCase())
  const entityFiles = await collectSubdirJsonFiles(
    access.packRoots,
    ['entity', 'entities', 'attachables'],
    access.allowedRoots
  )
  // collectSubdirJsonFiles 已完成 allowedRoots 真实路径边界校验，无需在批处理中重复校验
  const flags = await mapWithConcurrency(entityFiles, ENTITY_SCAN_CONCURRENCY, (file) =>
    matchEntityFile({ file, targetIds, needles })
  )
  return entityFiles.filter((_, idx) => Boolean(flags[idx]))
}

function extractTexturesRecord(parsed: Record<string, unknown>): Record<string, string> {
  const texMap: Record<string, string> = {}
  const raw = parsed['textures']
  if (!raw || typeof raw !== 'object') return texMap
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') texMap[k] = v
  }
  return texMap
}

export async function resolveJavaParentChain(
  access: ResolverAccess,
  entryFilePath: string
): Promise<JavaResolvedChain | null> {
  if (!(await isInsideAnyAllowedRoot(access.allowedRoots, entryFilePath))) return null
  let entryText: string
  try {
    entryText = await readFile(entryFilePath, 'utf8')
  } catch {
    return null
  }
  const visited = new Set<string>([resolve(entryFilePath).toLowerCase()])
  const parentChain: string[] = []
  const layers: Record<string, string>[] = []
  let currentPath: string | null = entryFilePath

  for (let depth = 0; depth < MAX_JAVA_PARENT_DEPTH && currentPath; depth++) {
    const parsed = await readSafeJsonc(access.allowedRoots, currentPath)
    if (!parsed) break
    layers.push(extractTexturesRecord(parsed))
    const parentRef = typeof parsed['parent'] === 'string' ? parsed['parent'].trim() : ''
    if (!parentRef) break
    const resolvedParent = await access.resolveModelPath(parentRef)
    if (!resolvedParent) break
    const key = resolve(resolvedParent).toLowerCase()
    if (visited.has(key)) break
    visited.add(key)
    parentChain.push(parentRef)
    currentPath = resolvedParent
  }

  const mergedTextures: Record<string, string> = {}
  for (let i = layers.length - 1; i >= 0; i--) {
    Object.assign(mergedTextures, layers[i])
  }
  return { filePath: entryFilePath, text: entryText, parentChain, textures: mergedTextures }
}

function normalizeTexNeedle(textureRef: string | null, filePath: string): readonly string[] {
  const out = new Set<string>()
  if (textureRef) {
    const clean = textureRef
      .replace(/^pack:\/\//i, '')
      .replace(/\.[^/.]+$/, '')
      .toLowerCase()
    if (clean) out.add(clean)
  }
  const stem = basename(filePath, extname(filePath)).toLowerCase()
  if (stem.length >= 3) out.add(stem)
  return [...out]
}

function findMatchingNeedle(rawText: string, needles: readonly string[]): string | null {
  const lower = rawText.toLowerCase()
  for (const needle of needles) {
    if (lower.includes(needle)) return needle
  }
  return null
}

export async function findTextureReferencesInProject(
  access: ResolverAccess,
  textureRef: string | null,
  filePath: string
): Promise<readonly TextureReferenceItem[]> {
  const needles = normalizeTexNeedle(textureRef, filePath)
  if (needles.length === 0) return []
  const candidates = await collectSubdirJsonFiles(
    access.packRoots,
    ['ui', 'models', 'entity', 'entities', 'attachables', 'textures', 'assets'],
    access.allowedRoots
  )
  const refs: TextureReferenceItem[] = []
  const selfLower = resolve(filePath).toLowerCase()
  for (const candidate of candidates) {
    if (refs.length >= MAX_REF_RESULTS) break
    if (resolve(candidate).toLowerCase() === selfLower) continue
    let raw: string
    try {
      raw = await readFile(candidate, 'utf8')
    } catch {
      continue
    }
    const matched = findMatchingNeedle(raw, needles)
    if (!matched) continue
    const cls = classifyPackAsset(access.project, candidate)
    refs.push({
      sourceKind: cls.assetKind,
      filePath: candidate,
      relativePath: relative(access.project.dir, candidate).replaceAll('\\', '/'),
      matchField: matched
    })
  }
  return refs
}
