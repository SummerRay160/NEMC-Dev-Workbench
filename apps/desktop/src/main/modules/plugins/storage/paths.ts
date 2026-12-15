/** 插件存储路径解析与实时越界校验（支持 storageRoot 迁移与符号链接逃逸防护）。 */
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { isContainedPath } from '../../../infra/fs-probe'

export const PLUGINS_DIR = 'plugins'
export const PENDING_DELETE_DIR = '.pending-delete'

export interface PluginStoragePaths {
  readonly baseRoot: string
  readonly packagesRoot: string
  readonly dataRoot: string
  readonly sharedRoot: string
  readonly tmpRoot: string
  readonly pendingDeleteRoot: string
  readonly stateFile: string
  readonly registryCacheFile: string
  readonly iconsCacheDir: string
}

export interface PluginStoragePathDeps {
  readonly storageRoot: () => Promise<Result<string>>
  readonly userDataDir: string
}

export function isWithinPath(parent: string, child: string): boolean {
  return isContainedPath(resolve(parent), resolve(child), { allowEqual: true })
}

export async function resolvePluginStoragePaths(
  deps: PluginStoragePathDeps
): Promise<PluginStoragePaths> {
  const rootRes = await deps.storageRoot()
  const baseRoot = isOk(rootRes)
    ? join(rootRes.value, PLUGINS_DIR)
    : join(deps.userDataDir, PLUGINS_DIR)
  return {
    baseRoot,
    packagesRoot: join(baseRoot, 'packages'),
    dataRoot: join(baseRoot, 'data'),
    sharedRoot: join(baseRoot, 'shared'),
    tmpRoot: join(baseRoot, 'tmp'),
    pendingDeleteRoot: join(baseRoot, 'tmp', PENDING_DELETE_DIR),
    stateFile: join(deps.userDataDir, 'plugins-state.json'),
    registryCacheFile: join(deps.userDataDir, 'cache', 'plugins-registry.json'),
    iconsCacheDir: join(deps.userDataDir, 'cache', 'plugins-icons')
  }
}

export function pluginPackageDir(baseRoot: string, pluginId: string): string {
  return join(baseRoot, 'packages', pluginId)
}

export function pluginVersionsDir(baseRoot: string, pluginId: string): string {
  return join(baseRoot, 'packages', pluginId, 'versions')
}

export function pluginVersionDir(baseRoot: string, pluginId: string, version: string): string {
  return join(baseRoot, 'packages', pluginId, 'versions', version)
}

export function pluginDataDir(baseRoot: string, pluginId: string): string {
  return join(baseRoot, 'data', pluginId)
}

export function sharedToolDir(input: {
  readonly baseRoot: string
  readonly toolId: string
  readonly version: string
  readonly sha256: string
}): string {
  return join(
    input.baseRoot,
    'shared',
    input.toolId,
    `${input.version}-${input.sha256.toLowerCase()}`
  )
}

export function isSafeRelSegment(relPath: string): boolean {
  if (!relPath || isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath)) return false
  const parts = relPath.replace(/\\/g, '/').split('/').filter(Boolean)
  return parts.length > 0 && !parts.some((p) => p === '..' || p === '.')
}

/** 将相对路径解析并做 realpath containment 校验，防止符号链接越界读取。 */
export async function resolveSafeInside(root: string, relPath: string): Promise<Result<string>> {
  if (!isSafeRelSegment(relPath)) {
    return fail('invalid', '插件路径不安全或包含越界段', { code: 'plugin_unsafe_path' })
  }
  const candidate = resolve(root, relPath)
  if (!isWithinPath(root, candidate)) {
    return fail('invalid', '插件路径超出允许目录', { code: 'plugin_unsafe_path' })
  }
  const realRoot = await realpath(root).catch(() => null)
  const stat = await lstat(candidate).catch(() => null)
  if (!realRoot || !stat) {
    return fail('invalid', '目标文件不存在或根目录不可访问', { code: 'plugin_unsafe_path' })
  }
  const realTarget = await realpath(candidate).catch(() => null)
  if (!realTarget || !isWithinPath(realRoot, realTarget)) {
    return fail('invalid', '插件路径符号链接越界', { code: 'plugin_unsafe_path' })
  }
  return ok(realTarget)
}
