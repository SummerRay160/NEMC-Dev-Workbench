/** 插件全局状态：管理已安装插件列表、启用插件详情与命令、长任务队列及事件同步。 */
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, type Ref, type ShallowRef } from 'vue'
import { isOk, type Result } from '@workbench/shared'
import type { PluginCommandContribution } from '@workbench/plugin-contract'
import type {
  PluginDetail,
  PluginListSnapshot,
  PluginRuntimeStatus,
  PluginSidebarPageItem,
  PluginSummary,
  PluginTaskView
} from '../../../shared/dto/plugins'
import { subscribe } from '../ipc/client'
import { invoke } from '../ipc/invoke'

export interface RegisteredPluginCommand {
  readonly pluginId: string
  readonly pluginName: string
  readonly command: PluginCommandContribution
}

interface PluginStoreRefs {
  readonly plugins: ShallowRef<readonly PluginSummary[]>
  readonly tasks: ShallowRef<readonly PluginTaskView[]>
  readonly runtime: ShallowRef<PluginRuntimeStatus | null>
  readonly detailsById: ShallowRef<Readonly<Record<string, PluginDetail>>>
  readonly loading: Ref<boolean>
  readonly loaded: Ref<boolean>
}

const DETAIL_CONCURRENCY = 4

async function fetchEnabledDetails(
  list: readonly PluginSummary[]
): Promise<Record<string, PluginDetail>> {
  const enabledIds = list.filter((item) => item.enabled).map((item) => item.id)
  const nextMap: Record<string, PluginDetail> = {}
  for (let i = 0; i < enabledIds.length; i += DETAIL_CONCURRENCY) {
    const batch = enabledIds.slice(i, i + DETAIL_CONCURRENCY)
    const results = await Promise.all(batch.map((pluginId) => invoke('plugins:get', { pluginId })))
    for (const res of results) {
      if (isOk(res)) nextMap[res.value.id] = res.value
    }
  }
  return nextMap
}

function collectCommands(
  enabled: readonly PluginSummary[],
  detailsById: Readonly<Record<string, PluginDetail>>
): RegisteredPluginCommand[] {
  const out: RegisteredPluginCommand[] = []
  for (const summary of enabled) {
    const detail = detailsById[summary.id]
    if (!detail) continue
    for (const command of detail.commands) {
      out.push({ pluginId: summary.id, pluginName: summary.name, command })
    }
  }
  return out
}

function collectSidebarPages(
  enabled: readonly PluginSummary[],
  detailsById: Readonly<Record<string, PluginDetail>>
): PluginSidebarPageItem[] {
  const out: PluginSidebarPageItem[] = []
  for (const summary of enabled) {
    const detail = detailsById[summary.id]
    if (!detail) continue
    if (detail.sidebarPages !== undefined) {
      out.push(...detail.sidebarPages)
      continue
    }
    for (const view of detail.views) {
      if (view.slot !== 'sidebar-page') continue
      out.push({
        pluginId: detail.id,
        pluginName: detail.name,
        viewId: view.id,
        title: view.title,
        order: typeof view.order === 'number' && Number.isFinite(view.order) ? view.order : 100,
        icon: detail.icon,
        renderer: view.renderer,
        trustLevel: detail.trustLevel,
        sourceKind: detail.sourceKind
      })
    }
  }
  return out.sort(
    (a, b) =>
      a.order - b.order ||
      a.pluginName.localeCompare(b.pluginName) ||
      a.title.localeCompare(b.title) ||
      a.viewId.localeCompare(b.viewId)
  )
}

function createPluginActions(
  refs: PluginStoreRefs,
  refresh: () => Promise<Result<PluginListSnapshot>>
) {
  async function fetchDetail(pluginId: string): Promise<Result<PluginDetail>> {
    const result = await invoke('plugins:get', { pluginId })
    if (isOk(result))
      refs.detailsById.value = { ...refs.detailsById.value, [pluginId]: result.value }
    return result
  }

  async function setEnabled(pluginId: string, enabled: boolean): Promise<Result<PluginDetail>> {
    const result = await invoke('plugins:set-enabled', { pluginId, enabled })
    if (isOk(result)) {
      refs.detailsById.value = { ...refs.detailsById.value, [pluginId]: result.value }
      void refresh()
    }
    return result
  }

  async function rollback(pluginId: string): Promise<Result<PluginDetail>> {
    const result = await invoke('plugins:rollback', { pluginId })
    if (isOk(result)) {
      refs.detailsById.value = { ...refs.detailsById.value, [pluginId]: result.value }
      void refresh()
    }
    return result
  }

  async function uninstall(pluginId: string, removeData?: boolean): Promise<Result<null>> {
    const result = await invoke('plugins:uninstall', { pluginId, removeData })
    if (isOk(result)) {
      const next = { ...refs.detailsById.value }
      delete next[pluginId]
      refs.detailsById.value = next
      void refresh()
    }
    return result
  }

  const cancelTask = (taskId: string): Promise<Result<null>> =>
    invoke('plugins:cancel-task', { taskId })

  const dismissTask = (taskId: string): Promise<Result<null>> =>
    invoke('plugins:dismiss-task', { taskId })

  const clearFailedTasks = (): Promise<Result<null>> => invoke('plugins:clear-failed-tasks', null)

  const runCommand = (
    pluginId: string,
    commandId: string,
    projectId?: string | null
  ): Promise<Result<unknown>> => invoke('plugins:run-command', { pluginId, commandId, projectId })

  return {
    fetchDetail,
    setEnabled,
    rollback,
    uninstall,
    cancelTask,
    dismissTask,
    clearFailedTasks,
    runCommand
  }
}

function createSnapshotSync(refs: PluginStoreRefs) {
  let subscribed = false
  let inflight: Promise<Result<PluginListSnapshot>> | null = null

  function ensureSubscribed(): void {
    if (subscribed) return
    subscribed = true
    subscribe('plugins:changed', () => void refresh())
    subscribe('plugins:task-updated', (payload) => void (refs.tasks.value = payload.tasks))
  }

  async function refresh(): Promise<Result<PluginListSnapshot>> {
    ensureSubscribed()
    if (inflight) return inflight
    refs.loading.value = true
    inflight = invoke('plugins:list', null)
      .then(async (result) => {
        if (isOk(result)) {
          refs.plugins.value = result.value.plugins
          refs.tasks.value = result.value.tasks
          refs.runtime.value = result.value.runtime
          refs.loaded.value = true
          refs.detailsById.value = await fetchEnabledDetails(result.value.plugins)
        }
        return result
      })
      .finally(() => {
        refs.loading.value = false
        inflight = null
      })
    return inflight
  }

  function start(): void {
    ensureSubscribed()
    if (!refs.loaded.value) void refresh()
  }

  return { start, refresh }
}

export const usePluginsStore = defineStore('plugins', () => {
  const refs: PluginStoreRefs = {
    plugins: shallowRef<readonly PluginSummary[]>([]),
    tasks: shallowRef<readonly PluginTaskView[]>([]),
    runtime: shallowRef<PluginRuntimeStatus | null>(null),
    detailsById: shallowRef<Readonly<Record<string, PluginDetail>>>({}),
    loading: ref(false),
    loaded: ref(false)
  }

  const enabledPlugins = computed(() => refs.plugins.value.filter((plugin) => plugin.enabled))
  const runningTaskCount = computed(
    () => refs.tasks.value.filter((task) => task.status === 'running').length
  )
  const commands = computed<readonly RegisteredPluginCommand[]>(() =>
    collectCommands(enabledPlugins.value, refs.detailsById.value)
  )
  const sidebarPages = computed<readonly PluginSidebarPageItem[]>(() =>
    collectSidebarPages(enabledPlugins.value, refs.detailsById.value)
  )

  const sync = createSnapshotSync(refs)
  const actions = createPluginActions(refs, sync.refresh)

  return {
    ...refs,
    enabledPlugins,
    runningTaskCount,
    commands,
    sidebarPages,
    ...sync,
    ...actions
  }
})
