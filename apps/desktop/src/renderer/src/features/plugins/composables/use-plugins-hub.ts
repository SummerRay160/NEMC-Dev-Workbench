/** 插件中心组合式状态：拆分列表过滤、详情同步、市场与安装动作以控制函数规模。 */
import { computed, onBeforeUnmount, ref, shallowRef, watch, type Ref, type ShallowRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { isOk } from '@workbench/shared'
import { useMessage } from 'naive-ui'
import type {
  PluginDetail,
  PluginInspectSourceInput,
  PluginInstallPreview,
  PluginMarketCatalog,
  PluginRegistryEntry,
  PluginSummary
} from '../../../../../shared/dto/plugins'
import { useRequest } from '../../../composables/use-request'
import { pluginsApi } from '../../../domains/plugins'
import { usePluginsStore } from '../../../stores/plugins.store'

export type PluginsHubTab = 'installed' | 'market' | 'sources'

interface HubState {
  readonly activeTab: Ref<PluginsHubTab>
  readonly search: Ref<string>
  readonly selectedId: Ref<string | null>
  readonly selectedViewId: Ref<string | null>
  readonly selectedDetail: ShallowRef<PluginDetail | null>
  readonly liveLogs: Ref<string[]>
}

function useMarketLoader(activeTab: Ref<PluginsHubTab>) {
  const { run } = useRequest()
  const marketCatalog = shallowRef<PluginMarketCatalog | null>(null)
  const marketLoading = ref(false)

  async function loadMarket(forceRefresh = false): Promise<void> {
    marketLoading.value = true
    try {
      const catalog = await run(() => pluginsApi.marketList(forceRefresh))
      if (catalog) marketCatalog.value = catalog
    } finally {
      marketLoading.value = false
    }
  }

  watch(activeTab, (tab) => {
    if (tab === 'market' && !marketCatalog.value) void loadMarket(false)
  })

  return { marketCatalog, marketLoading, loadMarket }
}

function useInstallFlow(activeTab: Ref<PluginsHubTab>, selectPlugin: (pluginId: string) => void) {
  const { t } = useI18n()
  const { run } = useRequest()
  const store = usePluginsStore()
  const inspectBusy = ref(false)
  const installPreview = shallowRef<PluginInstallPreview | null>(null)
  const installBusy = ref(false)

  async function inspectSource(input: PluginInspectSourceInput): Promise<void> {
    inspectBusy.value = true
    try {
      const preview = await run(() => pluginsApi.inspectSource(input))
      if (preview) installPreview.value = preview
    } finally {
      inspectBusy.value = false
    }
  }

  async function pickAndInspectArchive(): Promise<void> {
    const filePath = await run(() => pluginsApi.pickArchive())
    if (filePath) await inspectSource({ kind: 'archive', filePath })
  }

  async function pickAndInspectDevDir(): Promise<void> {
    const dirPath = await run(() => pluginsApi.pickDevDir())
    if (dirPath) await inspectSource({ kind: 'dev-dir', dirPath })
  }

  async function confirmInstall(enableNow: boolean): Promise<void> {
    const preview = installPreview.value
    if (!preview) return
    installBusy.value = true
    try {
      const detail = await run(
        () =>
          pluginsApi.installConfirm({
            previewId: preview.previewId,
            enableNow,
            grantedPermissions: preview.permissions.map((item) => item.permission)
          }),
        enableNow ? t('plugins.toast.installedAndEnabled') : t('plugins.toast.installed')
      )
      if (!detail) return
      installPreview.value = null
      activeTab.value = 'installed'
      await store.refresh()
      selectPlugin(detail.id)
    } finally {
      installBusy.value = false
    }
  }

  return {
    inspectBusy,
    installPreview,
    installBusy,
    inspectSource,
    pickAndInspectArchive,
    pickAndInspectDevDir,
    confirmInstall
  }
}

function createDetailLoader(state: HubState) {
  const store = usePluginsStore()
  const detailLoading = ref(false)
  let generation = 0

  async function loadDetail(pluginId: string | null): Promise<void> {
    const current = ++generation
    if (!pluginId) {
      state.selectedDetail.value = null
      state.liveLogs.value = []
      detailLoading.value = false
      return
    }
    detailLoading.value = true
    try {
      const result = await store.fetchDetail(pluginId)
      if (current === generation && isOk(result) && state.selectedId.value === pluginId) {
        state.selectedDetail.value = result.value
        state.liveLogs.value = [...result.value.recentLogs]
      }
    } finally {
      if (current === generation) detailLoading.value = false
    }
  }

  return { detailLoading, loadDetail }
}

function usePluginSelection(state: HubState) {
  const route = useRoute()
  const router = useRouter()
  const store = usePluginsStore()
  const { detailLoading, loadDetail } = createDetailLoader(state)

  watch(
    () => [route.params.pluginId, route.params.viewId] as const,
    () => {
      const pId = typeof route.params.pluginId === 'string' ? route.params.pluginId : ''
      const vId = typeof route.params.viewId === 'string' ? route.params.viewId : ''
      if (pId) {
        state.activeTab.value = 'installed'
        state.selectedId.value = pId
        state.selectedViewId.value = vId || null
      } else if (!state.selectedId.value && store.plugins.length > 0) {
        state.selectedId.value = store.plugins[0]?.id ?? null
      }
    },
    { immediate: true }
  )

  watch(
    () => store.plugins,
    (list) => {
      if (state.selectedId.value && list.some((p) => p.id === state.selectedId.value)) {
        void loadDetail(state.selectedId.value)
      } else {
        state.selectedId.value = list[0]?.id ?? null
      }
    }
  )

  watch(state.selectedId, (id) => void loadDetail(id), { immediate: true })

  const unsubLog = pluginsApi.onLogLine((ev) => {
    if (ev.pluginId === state.selectedId.value) {
      state.liveLogs.value = [...state.liveLogs.value, ...ev.lines].slice(-500)
    }
  })
  onBeforeUnmount(unsubLog)

  function selectPlugin(pluginId: string, viewId?: string | null): void {
    state.selectedId.value = pluginId
    state.selectedViewId.value = viewId ?? null
    void router.replace({
      name: 'plugins',
      params: { pluginId, ...(viewId ? { viewId } : {}) }
    })
  }

  return { detailLoading, loadDetail, selectPlugin }
}

function usePluginLifecycle(state: HubState) {
  const { t } = useI18n()
  const message = useMessage()
  const { run } = useRequest()
  const store = usePluginsStore()
  const actionBusy = ref(false)

  async function withBusy(fn: () => Promise<void>): Promise<void> {
    actionBusy.value = true
    try {
      await fn()
    } finally {
      actionBusy.value = false
    }
  }

  const toggleEnabled = (pluginId: string, enabled: boolean): Promise<void> =>
    withBusy(async () => {
      const toast = enabled ? t('plugins.toast.enabled') : t('plugins.toast.disabled')
      const detail = await run(() => store.setEnabled(pluginId, enabled), toast)
      if (detail && state.selectedId.value === pluginId) state.selectedDetail.value = detail
    })

  const reloadPlugin = (pluginId: string): Promise<void> =>
    withBusy(async () => {
      if (!(await run(() => store.setEnabled(pluginId, false)))) return
      const on = await run(() => store.setEnabled(pluginId, true), t('plugins.toast.reloaded'))
      if (on && state.selectedId.value === pluginId) state.selectedDetail.value = on
    })

  const rollbackPlugin = (pluginId: string): Promise<void> =>
    withBusy(async () => {
      const detail = await run(() => store.rollback(pluginId), t('plugins.toast.rolledBack'))
      if (detail && state.selectedId.value === pluginId) state.selectedDetail.value = detail
    })

  const uninstallPlugin = (pluginId: string, removeData: boolean): Promise<void> =>
    withBusy(async () => {
      const ok = await run(
        () => store.uninstall(pluginId, removeData),
        t('plugins.toast.uninstalled')
      )
      if (ok !== undefined && state.selectedId.value === pluginId) {
        state.selectedId.value = null
        state.selectedDetail.value = null
      }
    })

  async function executeCommand(pluginId: string, commandId: string): Promise<void> {
    const res = await run(() => store.runCommand(pluginId, commandId))
    if (res !== undefined) message.success(t('plugins.toast.commandRan'))
  }

  async function openViewWindow(pluginId: string, viewId: string): Promise<void> {
    await run(() => pluginsApi.openView({ pluginId, viewId, mode: 'window' }))
  }

  return {
    actionBusy,
    toggleEnabled,
    reloadPlugin,
    rollbackPlugin,
    uninstallPlugin,
    executeCommand,
    openViewWindow
  }
}

function matchesSearch<
  T extends Pick<PluginSummary | PluginRegistryEntry, 'id' | 'name' | 'description'>
>(items: readonly T[], query: string): readonly T[] {
  const q = query.trim().toLowerCase()
  if (!q) return items
  return items.filter(
    (item) =>
      item.name.toLowerCase().includes(q) ||
      item.id.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q)
  )
}

export function usePluginsHub() {
  const store = usePluginsStore()
  const state: HubState = {
    activeTab: ref<PluginsHubTab>('installed'),
    search: ref(''),
    selectedId: ref<string | null>(null),
    selectedViewId: ref<string | null>(null),
    selectedDetail: shallowRef<PluginDetail | null>(null),
    liveLogs: ref<string[]>([])
  }

  const selection = usePluginSelection(state)
  const market = useMarketLoader(state.activeTab)
  const install = useInstallFlow(state.activeTab, selection.selectPlugin)
  const lifecycle = usePluginLifecycle(state)

  const filteredPlugins = computed(() => matchesSearch(store.plugins, state.search.value))
  const filteredMarket = computed(() =>
    matchesSearch(market.marketCatalog.value?.entries ?? [], state.search.value)
  )

  async function refreshAll(): Promise<void> {
    await store.refresh()
    if (state.selectedId.value) await selection.loadDetail(state.selectedId.value)
  }

  return {
    store,
    ...state,
    filteredPlugins,
    filteredMarket,
    refreshAll,
    clearLogs: (): void => void (state.liveLogs.value = []),
    ...selection,
    ...market,
    ...install,
    ...lifecycle
  }
}
