/** 开发测试期间的插件注入账本、残留 Addon 包清理与 full 隔离 options.txt 备份恢复。 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { PluginWindowStyleOverride } from '@workbench/plugin-contract'
import { type Result } from '@workbench/shared'
import { windowStyleOf } from '../../../../shared/mcdk-window-style'
import { pathExists } from '../../../infra/fs-probe'
import type { Logger } from '../../../infra/logger'
import { worldDirOf } from '../testing.isolation'
import type { TestingPaths } from '../testing.paths'
import type {
  ContributedAuxPack,
  ContributedMcdkPlugin,
  PluginLaunchContributions,
  TestingDeps
} from '../testing.ports'
import type { TestSave } from '../testing.schema'

const LEDGER_FILE = 'runtime-plugins.json'
const WORLD_PACK_FILES = ['world_behavior_packs.json', 'world_resource_packs.json'] as const

interface RuntimeAuxPackRecord {
  readonly pluginId: string
  readonly packId: string
  readonly kind: 'behavior' | 'resource'
  readonly path: string
  readonly uuid: string | null
}

export interface RuntimePluginsLedger {
  readonly injectedPlugins: readonly string[]
  readonly mutatingPluginIds: readonly string[]
  readonly auxPacks: readonly RuntimeAuxPackRecord[]
  readonly optionsTxtMarker: 'backup' | 'created' | null
}

const EMPTY_CONTRIBUTIONS: PluginLaunchContributions = {
  activePluginIds: [],
  packs: [],
  mcdkPlugins: [],
  windowStyle: null,
  optionsTxt: {}
}

const ledgerFileOf = (saveDir: string): string => join(saveDir, LEDGER_FILE)

export async function readRuntimePlugins(saveDir: string): Promise<RuntimePluginsLedger | null> {
  const raw = await readFile(ledgerFileOf(saveDir), 'utf8').catch(() => null)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<RuntimePluginsLedger>
    if (!parsed || typeof parsed !== 'object') return null
    return {
      injectedPlugins: Array.isArray(parsed.injectedPlugins) ? parsed.injectedPlugins : [],
      mutatingPluginIds: Array.isArray(parsed.mutatingPluginIds) ? parsed.mutatingPluginIds : [],
      auxPacks: Array.isArray(parsed.auxPacks) ? parsed.auxPacks : [],
      optionsTxtMarker:
        parsed.optionsTxtMarker === 'backup' || parsed.optionsTxtMarker === 'created'
          ? parsed.optionsTxtMarker
          : null
    }
  } catch {
    return null
  }
}

async function writeRuntimePlugins(saveDir: string, ledger: RuntimePluginsLedger): Promise<void> {
  await mkdir(saveDir, { recursive: true })
  await writeFile(ledgerFileOf(saveDir), `${JSON.stringify(ledger, null, 2)}\n`, 'utf8')
}

async function readPackUuid(packDir: string): Promise<string | null> {
  const raw = await readFile(join(packDir, 'manifest.json'), 'utf8').catch(() => null)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { header?: { uuid?: unknown } }
    const uuid = parsed?.header?.uuid
    return typeof uuid === 'string' && uuid.trim() ? uuid.trim() : null
  } catch {
    return null
  }
}

function optionsTxtPathOf(
  paths: TestingPaths,
  save: Pick<TestSave, 'id' | 'projectId' | 'isolation'>
): string | null {
  if (save.isolation !== 'full') return null
  return join(
    paths.lane(save.projectId, save.id),
    'MinecraftPE_Netease',
    'minecraftpe',
    'options.txt'
  )
}

function formatOptionValue(val: string | number | boolean): string {
  return typeof val === 'boolean' ? (val ? '1' : '0') : String(val)
}

function mergeOptionsTxtLines(
  existing: string,
  overrides: Readonly<Record<string, string | number | boolean>>
): string {
  const remaining = new Map(Object.entries(overrides))
  const lines = existing
    .split(/\r?\n/)
    .filter((line, idx, arr) => idx < arr.length - 1 || line !== '')
    .map((line) => {
      const sep = line.indexOf(':')
      if (sep <= 0) return line
      const key = line.slice(0, sep)
      const next = remaining.get(key)
      if (next === undefined) return line
      remaining.delete(key)
      return `${key}:${formatOptionValue(next)}`
    })
  for (const [key, val] of remaining) {
    lines.push(`${key}:${formatOptionValue(val)}`)
  }
  return lines.length > 0 ? `${lines.join('\n')}\n` : ''
}

/** 仅在 full 隔离下对 Lane 内 options.txt 执行临时覆盖，并生成 .nw-backup 或 .nw-created 标记。 */
export async function applyOptionsTxt(input: {
  readonly paths: TestingPaths
  readonly save: Pick<TestSave, 'id' | 'projectId' | 'isolation'>
  readonly overrides: Readonly<Record<string, string | number | boolean>>
  readonly logger: Logger
}): Promise<'backup' | 'created' | null> {
  if (Object.keys(input.overrides).length === 0) return null
  const file = optionsTxtPathOf(input.paths, input.save)
  if (!file) {
    input.logger.warn(
      'testing',
      `存档 ${input.save.id} 隔离级别为 ${input.save.isolation}，已跳过插件 options.txt 覆盖`
    )
    return null
  }
  await mkdir(dirname(file), { recursive: true })
  const backup = `${file}.nw-backup`
  const created = `${file}.nw-created`
  if (await pathExists(file)) {
    const existing = await readFile(file, 'utf8')
    if (!(await pathExists(backup))) await writeFile(backup, existing, 'utf8')
    await writeFile(file, mergeOptionsTxtLines(existing, input.overrides), 'utf8')
    return 'backup'
  }
  await writeFile(created, '1', 'utf8')
  await writeFile(file, mergeOptionsTxtLines('', input.overrides), 'utf8')
  return 'created'
}

/** 根据 .nw-backup 或 .nw-created 标记恢复或删除临时覆盖的 options.txt。 */
export async function restoreOptionsTxt(
  paths: TestingPaths,
  save: Pick<TestSave, 'id' | 'projectId' | 'isolation'>
): Promise<void> {
  const file = optionsTxtPathOf(paths, save)
  if (!file) return
  const backup = `${file}.nw-backup`
  const created = `${file}.nw-created`
  if (await pathExists(backup)) {
    const raw = await readFile(backup, 'utf8')
    await writeFile(file, raw, 'utf8')
    await rm(backup, { force: true })
    await rm(created, { force: true })
    return
  }
  if (await pathExists(created)) {
    await rm(file, { force: true })
    await rm(created, { force: true })
  }
}

async function stripStaleWorldPacks(worldDir: string, staleUuids: Set<string>): Promise<void> {
  for (const name of WORLD_PACK_FILES) {
    const file = join(worldDir, name)
    const raw = await readFile(file, 'utf8').catch(() => null)
    if (!raw) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      continue
    }
    if (!Array.isArray(parsed)) continue
    const filtered = parsed.filter((entry) => {
      if (!entry || typeof entry !== 'object') return true
      const id = (entry as { pack_id?: unknown }).pack_id
      return typeof id !== 'string' || !staleUuids.has(id.toLowerCase())
    })
    if (filtered.length !== parsed.length) {
      await writeFile(file, `${JSON.stringify(filtered, null, 2)}\n`, 'utf8')
    }
  }
}

/** 清理上次异常退出遗留的 options.txt 标记与世界包列表中的陈旧插件包条目。 */
export async function cleanupStaleRuntimePlugins(
  paths: TestingPaths,
  save: Pick<TestSave, 'id' | 'projectId' | 'isolation'>
): Promise<void> {
  await restoreOptionsTxt(paths, save)
  const saveDir = paths.saveDir(save.projectId, save.id)
  const ledger = await readRuntimePlugins(saveDir)
  if (!ledger) return
  const uuids = new Set(
    ledger.auxPacks.map((p) => p.uuid?.toLowerCase()).filter((u): u is string => Boolean(u))
  )
  const worldDir = uuids.size > 0 ? worldDirOf(paths, save) : null
  if (worldDir) await stripStaleWorldPacks(worldDir, uuids)
  if (ledger.auxPacks.length > 0 || ledger.optionsTxtMarker !== null) {
    await writeRuntimePlugins(saveDir, { ...ledger, auxPacks: [], optionsTxtMarker: null })
  }
}

export async function recordLaunchLedger(input: {
  readonly paths: TestingPaths
  readonly save: Pick<TestSave, 'id' | 'projectId' | 'isolation'>
  readonly contributions: PluginLaunchContributions
  readonly optionsTxtMarker: 'backup' | 'created' | null
}): Promise<readonly string[]> {
  const { contributions } = input
  const injectedPlugins = [
    ...new Set([
      ...contributions.activePluginIds,
      ...contributions.packs.map((p) => p.pluginId),
      ...contributions.mcdkPlugins.map((p) => p.pluginId)
    ])
  ]
  const mutatingPluginIds = [
    ...new Set(
      contributions.packs.filter((p) => p.worldStateImpact === 'mutating').map((p) => p.pluginId)
    )
  ]
  const auxPacks = await Promise.all(
    contributions.packs.map(async (pack: ContributedAuxPack) => ({
      pluginId: pack.pluginId,
      packId: pack.packId,
      kind: pack.kind,
      path: pack.path,
      uuid: await readPackUuid(pack.path)
    }))
  )
  const saveDir = input.paths.saveDir(input.save.projectId, input.save.id)
  await writeRuntimePlugins(saveDir, {
    injectedPlugins,
    mutatingPluginIds,
    auxPacks,
    optionsTxtMarker: input.optionsTxtMarker
  })
  return injectedPlugins
}

export async function resolveContributions(input: {
  readonly deps: TestingDeps
  readonly save: TestSave
  readonly devpackVersion: string
  readonly safeMode?: boolean
}): Promise<Result<PluginLaunchContributions>> {
  if (input.safeMode || !input.deps.plugins) return { kind: 'ok', value: EMPTY_CONTRIBUTIONS }
  const status = await input.deps.mcdk.status()
  return input.deps.plugins.getLaunchContributions({
    projectId: input.save.projectId,
    saveId: input.save.id,
    isolation: input.save.isolation,
    mcdkVersion: status?.version ?? null,
    devpackVersion: input.devpackVersion,
    safeMode: false
  })
}

const normPath = (p: string): string =>
  process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p)

interface UserMcdkPluginEntry {
  readonly path?: unknown
  readonly id?: unknown
  readonly enable?: unknown
}

function userPluginKeys(options: Record<string, unknown>): {
  readonly entries: Record<string, unknown>[]
  readonly paths: Set<string>
  readonly ids: Set<string>
} {
  const raw = Array.isArray(options['plugins']) ? options['plugins'] : []
  const entries = raw.filter(
    (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object'
  )
  const paths = new Set<string>()
  const ids = new Set<string>()
  for (const entry of entries as UserMcdkPluginEntry[]) {
    if (typeof entry.path === 'string' && entry.path.trim()) paths.add(normPath(entry.path))
    if (typeof entry.id === 'string' && entry.id.trim()) ids.add(entry.id.trim())
  }
  return { entries, paths, ids }
}

function isUserOverridden(
  plugin: ContributedMcdkPlugin,
  user: { readonly paths: Set<string>; readonly ids: Set<string> }
): boolean {
  if (user.paths.has(normPath(plugin.dllPath))) return true
  const id = plugin.mcdkId?.trim()
  return Boolean(id && user.ids.has(id))
}

function toConfigPlugin(p: ContributedMcdkPlugin): Record<string, unknown> {
  return {
    enable: true,
    path: p.dllPath,
    ...(p.mcdkId ? { id: p.mcdkId } : {}),
    config: p.defaultConfig,
    priority: p.priority
  }
}

/** 按“用户显式配置 > 插件贡献”拆分 config 与 env 通道的 MCDK DLL 列表。 */
export function resolveMcdkPlugins(
  options: Record<string, unknown>,
  contributed: readonly ContributedMcdkPlugin[]
): {
  readonly configPlugins: readonly Record<string, unknown>[]
  readonly envPlugins: readonly string[]
  readonly activeDllPaths: readonly string[]
} {
  const user = userPluginKeys(options)
  const configPlugins = [...user.entries]
  const envPlugins: string[] = []
  const seen = new Set<string>(user.paths)

  for (const p of contributed) {
    const key = normPath(p.dllPath)
    if (isUserOverridden(p, user) || seen.has(key)) continue
    seen.add(key)
    if (p.injectionMode === 'env') {
      envPlugins.push(p.dllPath)
    } else {
      configPlugins.push(toConfigPlugin(p))
    }
  }

  const enabledConfigPaths = configPlugins
    .filter((e) => e['enable'] !== false && typeof e['path'] === 'string')
    .map((e) => e['path'] as string)
  return { configPlugins, envPlugins, activeDllPaths: [...enabledConfigPaths, ...envPlugins] }
}

export function applyWindowStyleOverride(
  options: Record<string, unknown>,
  windowStyle: PluginWindowStyleOverride | null | undefined,
  mapper?: (style: PluginWindowStyleOverride) => Record<string, unknown>
): Record<string, unknown> | undefined {
  const base =
    options['window_style'] && typeof options['window_style'] === 'object'
      ? (options['window_style'] as Record<string, unknown>)
      : undefined
  if (!windowStyle) return base
  const override = (mapper ?? windowStyleOf)(windowStyle)
  return { ...(base ?? {}), ...override }
}
