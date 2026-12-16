/** 开发测试能力集成适配器：辅助包注入、MCDK DLL 校验与冲突检测、窗口样式/options.txt 合并及 5s 有界钩子。 */
import type { PluginManifest, PluginWindowStyleOverride } from '@workbench/plugin-contract'
import { fail, isOk, ok, type Result } from '@workbench/shared'
import { isDirectory } from '../../../infra/fs-probe'
import { satisfiesVersionRange } from '../lifecycle'
import type {
  ContributedAuxPack,
  ContributedMcdkPlugin,
  PluginLaunchContextInput,
  PluginsDeps,
  PluginTestEndedInput,
  PluginWriteBackContextInput,
  TestingPluginsPort
} from '../plugins.ports'
import type { WorkerManager } from '../runtime'
import { resolveSafeInside, sha256File, type PersistedPluginRecord } from '../storage'

const HOOK_TIMEOUT_MS = 5_000

export interface LoadedActivePlugin {
  readonly record: PersistedPluginRecord
  readonly manifest: PluginManifest
  readonly rootDir: string
}

interface TestingAdapterDeps {
  readonly deps: PluginsDeps
  readonly workerManager: WorkerManager
  readonly listActivePlugins: () => Promise<readonly LoadedActivePlugin[]>
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('插件生命周期钩子超时')), ms)
    promise.then(
      (val) => {
        clearTimeout(timer)
        resolve(val)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

async function collectPacks(
  plugin: LoadedActivePlugin,
  out: ContributedAuxPack[]
): Promise<Result<null>> {
  const { record, manifest, rootDir } = plugin
  const packs = manifest.contributes?.packs ?? []
  if (!packs.length || !record.grantedPermissions.includes('testing:packs')) return ok(null)
  for (const pack of packs) {
    const resolved = await resolveSafeInside(rootDir, pack.path)
    if (!isOk(resolved) || !(await isDirectory(resolved.value))) {
      return fail('invalid', `插件 ${record.id} 的辅助包目录不可用：${pack.path}`, {
        code: 'plugin_unsafe_path'
      })
    }
    out.push({
      pluginId: record.id,
      packId: pack.id,
      kind: pack.kind,
      path: resolved.value,
      worldStateImpact: pack.worldStateImpact,
      hotReload: pack.hotReload ?? false
    })
  }
  return ok(null)
}

function selectMcdkVariant(
  manifest: PluginManifest,
  arch: 'x64' | 'x86' | 'arm64'
): Result<{
  readonly dllPath: string
  readonly sha256?: string
  readonly mcdkRange?: string
  readonly devpackRange?: string
} | null> {
  const mcdk = manifest.contributes?.mcdk
  if (!mcdk) return ok(null)
  if (mcdk.variants?.length) {
    const matched = mcdk.variants.find((v) => v.arch === arch)
    if (!matched) {
      return fail('invalid', `插件 ${manifest.id} 没有适配 ${arch} 架构的 MCDK 动态库`, {
        code: 'plugin_mcdk_incompatible'
      })
    }
    return ok({
      dllPath: matched.dllPath,
      sha256: matched.sha256 ?? mcdk.sha256,
      mcdkRange: matched.mcdkVersionRange ?? mcdk.mcdkVersionRange,
      devpackRange: matched.devpackVersionRange ?? mcdk.devpackVersionRange
    })
  }
  if (!mcdk.dllPath) return ok(null)
  return ok({
    dllPath: mcdk.dllPath,
    sha256: mcdk.sha256,
    mcdkRange: mcdk.mcdkVersionRange,
    devpackRange: mcdk.devpackVersionRange
  })
}

async function verifyMcdkDll(input: {
  readonly record: PersistedPluginRecord
  readonly rootDir: string
  readonly dllPath: string
  readonly sha256?: string
  readonly deps: PluginsDeps
}): Promise<Result<string>> {
  const resolved = await resolveSafeInside(input.rootDir, input.dllPath)
  if (!isOk(resolved)) return resolved
  const actualSha = await sha256File(resolved.value).catch(() => '')
  if (input.record.sourceKind !== 'dev-dir') {
    if (!input.sha256 || actualSha !== input.sha256.toLowerCase()) {
      return fail('invalid', `插件 ${input.record.id} 的 MCDK 动态库 SHA256 校验失败`, {
        code: 'plugin_dll_digest_mismatch'
      })
    }
    return ok(resolved.value)
  }
  if (input.sha256 && actualSha !== input.sha256.toLowerCase()) {
    return fail('invalid', `开发目录插件 ${input.record.id} 的动态库 SHA256 不匹配`, {
      code: 'plugin_dll_digest_mismatch'
    })
  }
  if (!input.sha256) {
    input.deps.logger.info(
      'plugins',
      `开发态插件 ${input.record.id} 未声明 DLL SHA256，已按开发模式放行`
    )
  }
  return ok(resolved.value)
}

function checkMcdkCompatibility(
  pluginId: string,
  selected: { readonly mcdkRange?: string; readonly devpackRange?: string },
  ctx: PluginLaunchContextInput
): Result<null> {
  if (
    selected.mcdkRange &&
    ctx.mcdkVersion &&
    !satisfiesVersionRange(ctx.mcdkVersion, selected.mcdkRange)
  ) {
    return fail('invalid', `插件 ${pluginId} 要求 MCDK ${selected.mcdkRange}`, {
      code: 'plugin_mcdk_incompatible'
    })
  }
  if (
    selected.devpackRange &&
    ctx.devpackVersion &&
    !satisfiesVersionRange(ctx.devpackVersion, selected.devpackRange)
  ) {
    return fail('invalid', `插件 ${pluginId} 要求开发包 ${selected.devpackRange}`, {
      code: 'plugin_mcdk_incompatible'
    })
  }
  return ok(null)
}

function reserveMcdkId(mcdkId: string | null, seenIds: Set<string>): Result<null> {
  if (!mcdkId) return ok(null)
  if (seenIds.has(mcdkId)) {
    return fail('invalid', `多个已启用插件声明了相同的 MCDK 插件标识：${mcdkId}`, {
      code: 'mcdk_plugin_conflict'
    })
  }
  seenIds.add(mcdkId)
  return ok(null)
}

function validateMcdkSelection(input: {
  readonly plugin: LoadedActivePlugin
  readonly ctx: PluginLaunchContextInput
  readonly arch: 'x64' | 'x86' | 'arm64'
  readonly seenIds: Set<string>
}) {
  const { record, manifest } = input.plugin
  const mcdk = manifest.contributes?.mcdk
  if (!mcdk || !record.grantedPermissions.includes('testing:mcdk-dll')) return ok(null)
  const selected = selectMcdkVariant(manifest, input.arch)
  if (!isOk(selected)) return selected
  if (!selected.value) return ok(null)
  const compat = checkMcdkCompatibility(record.id, selected.value, input.ctx)
  if (!isOk(compat)) return compat
  const mcdkId = mcdk.id?.trim() || null
  const reserved = reserveMcdkId(mcdkId, input.seenIds)
  if (!isOk(reserved)) return reserved
  return ok({ mcdk, mcdkId, variant: selected.value })
}

async function collectMcdkPlugin(
  input: {
    readonly plugin: LoadedActivePlugin
    readonly ctx: PluginLaunchContextInput
    readonly arch: 'x64' | 'x86' | 'arm64'
    readonly seenIds: Set<string>
    readonly deps: PluginsDeps
  },
  out: ContributedMcdkPlugin[]
): Promise<Result<null>> {
  const prep = validateMcdkSelection(input)
  if (!isOk(prep)) return prep
  if (!prep.value) return ok(null)
  const { mcdk, mcdkId, variant } = prep.value
  const verified = await verifyMcdkDll({
    record: input.plugin.record,
    rootDir: input.plugin.rootDir,
    dllPath: variant.dllPath,
    sha256: variant.sha256,
    deps: input.deps
  })
  if (!isOk(verified)) return verified
  out.push({
    pluginId: input.plugin.record.id,
    mcdkId,
    dllPath: verified.value,
    injectionMode: mcdk.injectionMode === 'env' ? 'env' : 'config',
    priority: mcdk.priority ?? 0,
    defaultConfig: mcdk.defaultConfig ?? {}
  })
  return ok(null)
}

async function runBoundedHook(input: {
  readonly adapter: TestingAdapterDeps
  readonly plugin: LoadedActivePlugin
  readonly method: string
  readonly payload: unknown
}): Promise<void> {
  if (input.plugin.manifest.tier === 'declarative') return
  try {
    await withTimeout(
      input.adapter.workerManager.call(
        input.plugin.record.id,
        { capability: 'lifecycle', method: input.method, payload: input.payload },
        { timeoutMs: HOOK_TIMEOUT_MS }
      ),
      HOOK_TIMEOUT_MS
    )
  } catch (error) {
    input.adapter.deps.logger.warn(
      'plugins',
      `插件 ${input.plugin.record.id} 钩子 ${input.method} 超时或异常，已忽略：${String(error)}`
    )
  }
}

async function collectAllContributions(input: {
  readonly plugins: readonly LoadedActivePlugin[]
  readonly ctx: PluginLaunchContextInput
  readonly arch: 'x64' | 'x86' | 'arm64'
  readonly deps: PluginsDeps
}) {
  const packs: ContributedAuxPack[] = []
  const mcdkPlugins: ContributedMcdkPlugin[] = []
  const seenIds = new Set<string>()
  let windowStyle: PluginWindowStyleOverride | null = null
  const optionsTxt: Record<string, string | number | boolean> = {}

  for (const plugin of input.plugins) {
    const packRes = await collectPacks(plugin, packs)
    if (!isOk(packRes)) return packRes
    const mcdkRes = await collectMcdkPlugin(
      { plugin, ctx: input.ctx, arch: input.arch, seenIds, deps: input.deps },
      mcdkPlugins
    )
    if (!isOk(mcdkRes)) return mcdkRes
    const mcdk = plugin.manifest.contributes?.mcdk
    if (mcdk?.windowStyle && plugin.record.grantedPermissions.includes('testing:window-style')) {
      windowStyle = { ...(windowStyle ?? {}), ...mcdk.windowStyle }
    }
    if (mcdk?.optionsTxt && plugin.record.grantedPermissions.includes('testing:options-txt')) {
      Object.assign(optionsTxt, mcdk.optionsTxt)
    }
  }
  return ok({
    activePluginIds: input.plugins.map((p) => p.record.id),
    packs,
    mcdkPlugins,
    windowStyle,
    optionsTxt
  })
}

async function notifyTestEndedImpl(
  adapter: TestingAdapterDeps,
  event: PluginTestEndedInput
): Promise<void> {
  const plugins = await adapter.listActivePlugins()
  const targets = plugins.filter(
    (p) =>
      p.manifest.tier !== 'declarative' &&
      (p.manifest.activationEvents.includes('onBeforeTestLaunch') ||
        p.record.grantedPermissions.includes('testing:mcdk-bridge'))
  )
  await Promise.allSettled(
    targets.map((plugin) =>
      runBoundedHook({ adapter, plugin, method: 'instanceEnded', payload: event })
    )
  )
}

async function notifyBeforeWriteBackImpl(
  adapter: TestingAdapterDeps,
  ctx: PluginWriteBackContextInput
) {
  const plugins = await adapter.listActivePlugins()
  const usedSet = ctx.usedPluginIds ? new Set(ctx.usedPluginIds) : null
  const mutating = plugins.filter((p) => {
    if (usedSet && !usedSet.has(p.record.id)) return false
    return Boolean(
      p.manifest.contributes?.packs?.some((pack) => pack.worldStateImpact === 'mutating')
    )
  })
  await Promise.allSettled(
    mutating.map((plugin) =>
      runBoundedHook({ adapter, plugin, method: 'beforeWriteBack', payload: ctx })
    )
  )
  return ok({
    hasMutatingPlugin: mutating.length > 0,
    mutatingPluginIds: mutating.map((p) => p.record.id)
  })
}

export function createTestingPluginsAdapter(adapter: TestingAdapterDeps): TestingPluginsPort {
  const rawArch = process.arch
  const defaultArch = rawArch === 'arm64' ? 'arm64' : rawArch === 'ia32' ? 'x86' : 'x64'
  const arch = adapter.deps.arch ?? defaultArch

  return {
    async getLaunchContributions(ctx) {
      if (ctx.safeMode) {
        return ok({
          activePluginIds: [],
          packs: [],
          mcdkPlugins: [],
          windowStyle: null,
          optionsTxt: {}
        })
      }
      const plugins = await adapter.listActivePlugins()
      const collected = await collectAllContributions({ plugins, ctx, arch, deps: adapter.deps })
      if (!isOk(collected)) return collected
      const hookTargets = plugins.filter((p) =>
        p.manifest.activationEvents.includes('onBeforeTestLaunch')
      )
      await Promise.allSettled(
        hookTargets.map((plugin) =>
          runBoundedHook({
            adapter,
            plugin,
            method: 'beforeTestLaunch',
            payload: { projectId: ctx.projectId, saveId: ctx.saveId, isolation: ctx.isolation }
          })
        )
      )
      return collected
    },
    notifyTestEnded: (event) => notifyTestEndedImpl(adapter, event),
    notifyBeforeWriteBack: (ctx) => notifyBeforeWriteBackImpl(adapter, ctx)
  }
}
