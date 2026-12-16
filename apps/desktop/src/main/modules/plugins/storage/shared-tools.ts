/** 共享工具池管理：在 tmp/ 暂存并完成 SHA256 全量校验后原子落盘，禁止覆写已存在目录。 */
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import type { PluginSharedToolView } from '../../../../shared/dto/plugins'
import { pathExists, sha256OfFile } from '../../../infra/fs-probe'
import { removeTemp } from '../../../infra/fs-tree'
import { extractZip, zipBudget } from '../../../infra/zip-archive'
import { sharedToolDir } from './paths'

const TOOL_ID_RE = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/
const SHA256_RE = /^[0-9a-f]{64}$/i
const MARKER_FILE = '.nw-shared.json'
const locks = new Map<string, Promise<unknown>>()

interface SharedToolMarker {
  readonly id: string
  readonly version: string
  readonly sha256: string
  readonly installedAt: number
}

function withTargetLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  const tail = next.catch(() => undefined)
  locks.set(key, tail)
  void tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key)
  })
  return next
}

export const sha256File = sha256OfFile

function validateToolMeta(toolId: string, version: string, sha256: string): Result<string> {
  if (!TOOL_ID_RE.test(toolId)) {
    return fail('invalid', '共享工具标识不合法', { code: 'shared_tool_not_found' })
  }
  if (!version || /[\\/:*?"<>|]|\.\./.test(version)) {
    return fail('invalid', '共享工具版本号不合法', { code: 'shared_tool_not_found' })
  }
  if (!SHA256_RE.test(sha256)) {
    return fail('invalid', '共享工具摘要格式无效', { code: 'digest_mismatch' })
  }
  return ok(sha256.toLowerCase())
}

async function readMarker(dir: string): Promise<SharedToolMarker | null> {
  const raw = await readFile(join(dir, MARKER_FILE), 'utf8').catch(() => null)
  if (!raw) return null
  try {
    return JSON.parse(raw) as SharedToolMarker
  } catch {
    return null
  }
}

export interface CommitSharedToolInput {
  readonly baseRoot: string
  readonly tmpRoot: string
  readonly toolId: string
  readonly version: string
  readonly expectedSha256: string
  readonly archivePath: string
  readonly reuseIfVerified?: boolean
  readonly now?: () => number
}

/** 校验压缩包 SHA256，在 tmp 暂存解压后原子移入 shared/<tool>/<ver>-<sha256>/，目标存在时拒绝覆写。 */
export async function commitSharedToolArchive(
  input: CommitSharedToolInput
): Promise<Result<{ readonly path: string; readonly reused: boolean }>> {
  const meta = validateToolMeta(input.toolId, input.version, input.expectedSha256)
  if (!isOk(meta)) return meta
  const digest = meta.value
  const target = sharedToolDir({
    baseRoot: input.baseRoot,
    toolId: input.toolId,
    version: input.version,
    sha256: digest
  })
  return withTargetLock(target, () =>
    runCommitSharedTool({ ...input, expectedSha256: digest }, target)
  )
}

async function runCommitSharedTool(
  input: CommitSharedToolInput & { readonly expectedSha256: string },
  target: string
): Promise<Result<{ readonly path: string; readonly reused: boolean }>> {
  if (await pathExists(target)) {
    const marker = await readMarker(target)
    if (input.reuseIfVerified && marker?.sha256 === input.expectedSha256) {
      return ok({ path: target, reused: true })
    }
    return fail('invalid', '共享工具目录已存在，禁止覆写', { code: 'shared_tool_exists' })
  }
  const actualSha = await sha256File(input.archivePath).catch(() => '')
  if (actualSha !== input.expectedSha256) {
    return fail('invalid', '共享工具 SHA256 校验失败', { code: 'digest_mismatch' })
  }
  const staging = join(input.tmpRoot, `.shared-${input.toolId}-${randomUUID()}`)
  await mkdir(staging, { recursive: true })
  try {
    const extracted = await extractZip(input.archivePath, staging, zipBudget())
    if (!isOk(extracted)) return extracted
    const marker: SharedToolMarker = {
      id: input.toolId,
      version: input.version,
      sha256: input.expectedSha256,
      installedAt: (input.now ?? Date.now)()
    }
    await writeFile(join(staging, MARKER_FILE), JSON.stringify(marker, null, 2), 'utf8')
    if (await pathExists(target)) {
      return fail('invalid', '共享工具目录已存在，禁止覆写', { code: 'shared_tool_exists' })
    }
    await mkdir(join(input.baseRoot, 'shared', input.toolId), { recursive: true })
    await rename(staging, target)
    return ok({ path: target, reused: false })
  } finally {
    await removeTemp(staging)
  }
}

export async function findInstalledSharedTool(
  baseRoot: string,
  toolId: string,
  version: string
): Promise<string | null> {
  const prefix = `${version}-`
  const parent = join(baseRoot, 'shared', toolId)
  const entries = await readdir(parent, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue
    const candidate = join(parent, entry.name)
    const marker = await readMarker(candidate)
    if (marker && marker.id === toolId && marker.version === version) return candidate
  }
  return null
}

export async function listSharedToolsView(
  baseRoot: string,
  refs: readonly {
    readonly id: string
    readonly version: string
    readonly sha256: string
    readonly pluginId: string
  }[]
): Promise<readonly PluginSharedToolView[]> {
  const map = new Map<
    string,
    { id: string; version: string; sha256: string; plugins: Set<string> }
  >()
  for (const ref of refs) {
    const key = `${ref.id}@${ref.version}@${ref.sha256.toLowerCase()}`
    const item = map.get(key) ?? {
      id: ref.id,
      version: ref.version,
      sha256: ref.sha256.toLowerCase(),
      plugins: new Set<string>()
    }
    item.plugins.add(ref.pluginId)
    map.set(key, item)
  }
  const out: PluginSharedToolView[] = []
  for (const item of map.values()) {
    const dir = sharedToolDir({
      baseRoot,
      toolId: item.id,
      version: item.version,
      sha256: item.sha256
    })
    const marker = await readMarker(dir)
    const installed = marker?.sha256 === item.sha256
    out.push({
      id: item.id,
      version: item.version,
      sha256: item.sha256,
      installed,
      path: installed ? dir : null,
      usedByPlugins: [...item.plugins]
    })
  }
  return out
}
