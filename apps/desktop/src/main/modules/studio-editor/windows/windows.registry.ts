/** 编辑器多窗口标签编排表（纯逻辑）：支持同项目合页、分页与跨窗口归属查询。 */
import { randomBytes } from 'node:crypto'
import type { WindowRecord, WindowRegistry } from '../studio-editor.ports'

const nextWindowId = (): string => `ew_${randomBytes(4).toString('hex')}`

function createRecord(
  map: Map<string, WindowRecord>,
  project?: { readonly id: string; readonly name: string }
): WindowRecord {
  const rec: WindowRecord = {
    windowId: nextWindowId(),
    projectId: project?.id ?? null,
    projectName: project?.name ?? null,
    tabs: [],
    activeTabId: null
  }
  map.set(rec.windowId, rec)
  return rec
}

function removeTabFromMap(
  map: Map<string, WindowRecord>,
  windowId: string,
  tabId: string
): WindowRecord | undefined {
  const rec = map.get(windowId)
  if (!rec) return undefined
  const idx = rec.tabs.indexOf(tabId)
  if (idx < 0) return rec
  rec.tabs.splice(idx, 1)
  if (rec.activeTabId === tabId) {
    rec.activeTabId = rec.tabs[Math.max(0, idx - 1)] ?? null
  }
  return rec
}

function detachTabFromMap(
  map: Map<string, WindowRecord>,
  windowId: string,
  tabId: string
): { from: WindowRecord; to: WindowRecord } | null {
  const from = map.get(windowId)
  if (!from || !from.tabs.includes(tabId)) return null
  removeTabFromMap(map, windowId, tabId)
  const proj =
    from.projectId && from.projectName ? { id: from.projectId, name: from.projectName } : undefined
  const to = createRecord(map, proj)
  to.tabs.push(tabId)
  to.activeTabId = tabId
  return { from, to }
}

function mergeTabInMap(
  map: Map<string, WindowRecord>,
  options: { readonly fromWindowId: string; readonly toWindowId: string; readonly tabId: string }
): { from: WindowRecord; to: WindowRecord; shouldCloseSource: boolean } | null {
  if (options.fromWindowId === options.toWindowId) return null
  const from = map.get(options.fromWindowId)
  const to = map.get(options.toWindowId)
  if (!from || !to || from.projectId !== to.projectId || !from.tabs.includes(options.tabId)) {
    return null
  }
  removeTabFromMap(map, options.fromWindowId, options.tabId)
  if (!to.tabs.includes(options.tabId)) to.tabs.push(options.tabId)
  to.activeTabId = options.tabId
  return { from, to, shouldCloseSource: from.tabs.length === 0 }
}

export function createWindowRegistry(): WindowRegistry {
  const map = new Map<string, WindowRecord>()
  return {
    create: (project) => createRecord(map, project),
    get: (id) => map.get(id),
    all: () => [...map.values()],
    findByProject: (projectId) => [...map.values()].find((w) => w.projectId === projectId),
    windowOfTab: (tabId) => [...map.values()].find((w) => w.tabs.includes(tabId)),
    attachTab(windowId, tabId, activate = true) {
      const rec = map.get(windowId)
      if (!rec) return undefined
      if (!rec.tabs.includes(tabId)) rec.tabs.push(tabId)
      if (activate) rec.activeTabId = tabId
      return rec
    },
    activate(windowId, tabId) {
      const rec = map.get(windowId)
      if (!rec) return undefined
      if (tabId === null || rec.tabs.includes(tabId)) rec.activeTabId = tabId
      return rec
    },
    removeTab: (windowId, tabId) => removeTabFromMap(map, windowId, tabId),
    detachTab: (windowId, tabId) => detachTabFromMap(map, windowId, tabId),
    mergeTab: (options) => mergeTabInMap(map, options),
    removeWindow(windowId) {
      const rec = map.get(windowId)
      if (!rec) return []
      map.delete(windowId)
      return [...rec.tabs]
    }
  }
}
