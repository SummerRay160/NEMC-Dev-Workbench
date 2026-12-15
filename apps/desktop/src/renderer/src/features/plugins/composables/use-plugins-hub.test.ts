import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, reactive, ref, shallowRef } from 'vue'
import { ok, type Result } from '@workbench/shared'
import type { PluginDetail, PluginSummary } from '../../../../../shared/dto/plugins'
import { usePluginsHub } from './use-plugins-hub'

const mocks = vi.hoisted(() => {
  const routeParams: Record<string, string | undefined> = {}
  return {
    routeParams,
    replace: vi.fn(),
    fetchDetail: vi.fn(),
    onLogLine: vi.fn(() => () => undefined)
  }
})

const storeState = reactive({
  plugins: shallowRef<readonly PluginSummary[]>([]),
  loaded: ref(false),
  loading: ref(false),
  refresh: vi.fn(async () => ok({ plugins: [], tasks: [], runtime: null })),
  start: vi.fn(),
  fetchDetail: mocks.fetchDetail,
  setEnabled: vi.fn(),
  rollback: vi.fn(),
  uninstall: vi.fn(),
  runCommand: vi.fn()
})

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: reactive(mocks.routeParams) }),
  useRouter: () => ({ replace: mocks.replace })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (k: string) => k })
}))

vi.mock('naive-ui', () => ({
  useMessage: () => ({ success: vi.fn(), error: vi.fn() })
}))

vi.mock('../../../composables/use-request', () => ({
  useRequest: () => ({ run: vi.fn(), failureText: () => null })
}))

vi.mock('../../../domains/plugins', () => ({
  pluginsApi: {
    marketList: vi.fn(),
    inspectSource: vi.fn(),
    pickArchive: vi.fn(),
    pickDevDir: vi.fn(),
    installConfirm: vi.fn(),
    openView: vi.fn(),
    onLogLine: mocks.onLogLine
  }
}))

vi.mock('../../../stores/plugins.store', () => ({
  usePluginsStore: () => storeState
}))

function makeSummary(id: string): PluginSummary {
  return {
    id,
    name: `Plugin ${id}`,
    version: '1.0.0',
    previousVersion: null,
    description: 'desc',
    author: 'author',
    tier: 'worker',
    state: 'enabled_dormant',
    enabled: true,
    trustLevel: 'community',
    sourceKind: 'archive',
    devLinkPath: null,
    icon: { kind: 'fallback', label: 'P', gradientPreset: 0 },
    hasHighRisk: false,
    faultReason: null,
    crashCount: 0,
    activeTaskCount: 0,
    installedAt: 1,
    updatedAt: 1
  }
}

function makeDetail(id: string): PluginDetail {
  return {
    ...makeSummary(id),
    manifest: {
      schemaVersion: 1,
      id,
      name: `Plugin ${id}`,
      version: '1.0.0',
      tier: 'worker',
      engines: { pluginApi: '^1.0.0' },
      main: 'index.js',
      activationEvents: ['onStartup'],
      permissions: []
    },
    grantedPermissions: [],
    commands: [],
    views: [],
    mcpTools: [],
    editorSlots: { domains: [], dockTabs: [] },
    memoryLimitMb: 96,
    workerPid: null,
    recentLogs: [`boot:${id}`]
  }
}

async function flushAsync(): Promise<void> {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

describe('usePluginsHub', () => {
  beforeEach(() => {
    delete mocks.routeParams.pluginId
    delete mocks.routeParams.viewId
    storeState.plugins = []
    storeState.loaded = false
    mocks.fetchDetail.mockReset()
    mocks.replace.mockReset()
  })

  it('store 已预热时进入 /plugins 立即加载首项详情', async () => {
    const first = makeSummary('alpha')
    const detail = makeDetail('alpha')
    storeState.plugins = [first, makeSummary('beta')]
    storeState.loaded = true
    mocks.fetchDetail.mockResolvedValueOnce(ok(detail))

    const scope = effectScope()
    const hub = scope.run(() => usePluginsHub())
    await flushAsync()

    expect(hub?.selectedId.value).toBe('alpha')
    expect(mocks.fetchDetail).toHaveBeenCalledWith('alpha')
    expect(hub?.selectedDetail.value?.id).toBe('alpha')
    expect(hub?.liveLogs.value).toEqual(['boot:alpha'])
    scope.stop()
  })

  it('store 已预热且路由带 pluginId/viewId 时立即加载对应插件详情', async () => {
    mocks.routeParams.pluginId = 'beta'
    mocks.routeParams.viewId = 'panel-1'
    storeState.plugins = [makeSummary('alpha'), makeSummary('beta')]
    storeState.loaded = true
    mocks.fetchDetail.mockResolvedValueOnce(ok(makeDetail('beta')))

    const scope = effectScope()
    const hub = scope.run(() => usePluginsHub())
    await flushAsync()

    expect(hub?.selectedId.value).toBe('beta')
    expect(hub?.selectedViewId.value).toBe('panel-1')
    expect(mocks.fetchDetail).toHaveBeenCalledWith('beta')
    expect(hub?.selectedDetail.value?.id).toBe('beta')
    scope.stop()
  })

  it('store 冷启动后列表到达时自动选中首项并加载详情', async () => {
    mocks.fetchDetail.mockResolvedValue(ok(makeDetail('gamma')))

    const scope = effectScope()
    const hub = scope.run(() => usePluginsHub())
    await flushAsync()
    expect(hub?.selectedId.value).toBeNull()
    expect(mocks.fetchDetail).not.toHaveBeenCalled()

    storeState.plugins = [makeSummary('gamma')]
    await flushAsync()

    expect(hub?.selectedId.value).toBe('gamma')
    expect(mocks.fetchDetail).toHaveBeenCalledWith('gamma')
    expect(hub?.selectedDetail.value?.id).toBe('gamma')
    scope.stop()
  })

  it('切换选中插件时丢弃已过期请求的响应', async () => {
    let resolveSlow!: (v: Result<PluginDetail>) => void
    const slowPromise = new Promise<Result<PluginDetail>>((resolve) => {
      resolveSlow = resolve
    })
    storeState.plugins = [makeSummary('alpha'), makeSummary('beta')]
    mocks.fetchDetail.mockReturnValueOnce(slowPromise).mockResolvedValueOnce(ok(makeDetail('beta')))

    const scope = effectScope()
    const hub = scope.run(() => usePluginsHub())
    await nextTick()
    hub?.selectPlugin('beta')
    await flushAsync()

    resolveSlow(ok(makeDetail('alpha')))
    await flushAsync()

    expect(hub?.selectedId.value).toBe('beta')
    expect(hub?.selectedDetail.value?.id).toBe('beta')
    expect(hub?.detailLoading.value).toBe(false)
    scope.stop()
  })
})
