import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { fail, ok, type Result } from '@workbench/shared'
import type { PluginDeclarativeViewState } from '../../../../shared/dto/plugins'
import { appendIframeContext, usePluginViewPanel } from './use-plugin-view-panel'

const mocks = vi.hoisted(() => ({
  panelState: vi.fn(),
  onViewUpdated: vi.fn(() => () => undefined),
  failureText: vi.fn((r: Result<unknown>) => (r.kind === 'ok' ? null : r.message))
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (k: string) => k })
}))

vi.mock('../../composables/use-request', () => ({
  useRequest: () => ({ failureText: mocks.failureText })
}))

vi.mock('./plugins-api', () => ({
  pluginsApi: {
    panelState: mocks.panelState,
    onViewUpdated: mocks.onViewUpdated
  }
}))

function makeViewState(
  overrides: Partial<PluginDeclarativeViewState> = {}
): PluginDeclarativeViewState {
  return {
    pluginId: 'demo-plugin',
    viewId: 'main-view',
    title: 'Main View',
    pluginName: 'Demo Plugin',
    trustLevel: 'community',
    sourceKind: 'archive',
    renderer: 'iframe',
    schema: null,
    iframeUrl: 'nw-plugin://demo-plugin/panel.html',
    loading: false,
    error: null,
    updatedAt: 1,
    ...overrides
  }
}

async function flushAsync(): Promise<void> {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

describe('usePluginViewPanel', () => {
  beforeEach(() => {
    mocks.panelState.mockReset()
    mocks.onViewUpdated.mockClear()
    mocks.failureText.mockClear()
  })

  it('为 iframe URL 附加 activeFilePath 上下文参数', () => {
    expect(appendIframeContext('nw-plugin://demo/panel.html', null)).toBe(
      'nw-plugin://demo/panel.html'
    )
    expect(appendIframeContext('nw-plugin://demo/panel.html', 'ui/hud.json')).toBe(
      'nw-plugin://demo/panel.html?activeFilePath=ui%2Fhud.json'
    )
    expect(appendIframeContext('nw-plugin://demo/panel.html?projectId=p1', 'a/b.json')).toBe(
      'nw-plugin://demo/panel.html?projectId=p1&activeFilePath=a%2Fb.json'
    )
  })

  it('挂载 iframe 与 declarative 视图前均经 panelState 校验并获取服务端地址', async () => {
    mocks.panelState.mockResolvedValueOnce(ok(makeViewState()))
    const pluginId = ref('demo-plugin')
    const viewId = ref('main-view')
    const projectId = ref<string | null>('proj-1')

    const scope = effectScope()
    const panel = scope.run(() =>
      usePluginViewPanel({
        pluginId: () => pluginId.value,
        viewId: () => viewId.value,
        projectId: () => projectId.value
      })
    )
    await flushAsync()

    expect(mocks.panelState).toHaveBeenCalledWith('demo-plugin', 'main-view', 'proj-1')
    expect(panel?.viewState.value?.iframeUrl).toBe('nw-plugin://demo-plugin/panel.html')
    expect(panel?.loadError.value).toBeNull()
    scope.stop()
  })

  it('ui:webview 权限缺失或插件故障时暴露错误信息而不返回 iframeUrl', async () => {
    mocks.panelState.mockResolvedValueOnce(
      fail('invalid', '插件未获得 ui:webview 权限', { code: 'plugin_permission_denied' })
    )

    const scope = effectScope()
    const panel = scope.run(() =>
      usePluginViewPanel({
        pluginId: () => 'demo-plugin',
        viewId: () => 'main-view'
      })
    )
    await flushAsync()

    expect(panel?.viewState.value).toBeNull()
    expect(panel?.loadError.value).toBe('插件未获得 ui:webview 权限')
    scope.stop()
  })

  it('切换视图时丢弃早先挂起的 panelState 响应', async () => {
    let resolveFirst!: (v: Result<PluginDeclarativeViewState>) => void
    const firstPromise = new Promise<Result<PluginDeclarativeViewState>>((resolve) => {
      resolveFirst = resolve
    })
    mocks.panelState
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce(ok(makeViewState({ viewId: 'second-view', title: 'Second' })))

    const viewId = ref('first-view')
    const scope = effectScope()
    const panel = scope.run(() =>
      usePluginViewPanel({
        pluginId: () => 'demo-plugin',
        viewId: () => viewId.value
      })
    )
    await nextTick()
    viewId.value = 'second-view'
    await flushAsync()

    resolveFirst(ok(makeViewState({ viewId: 'first-view', title: 'First' })))
    await flushAsync()

    expect(panel?.viewState.value?.viewId).toBe('second-view')
    expect(panel?.loading.value).toBe(false)
    scope.stop()
  })
})
