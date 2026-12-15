/** 多钩子视口叠加层拖拽调度器：按优先级顺序仲裁 IK 手柄与运动轨迹控制点交互。 */
import type { OverlayDragHook } from './pointer-overlay-hook'

type OverlayDragContext = Parameters<OverlayDragHook['beginDrag']>[0]

export interface OverlayDragHookEntry {
  readonly id: string
  readonly priority: number
  readonly hook: OverlayDragHook
}

export interface OverlayDragDispatcher extends OverlayDragHook {
  registerHook(entry: OverlayDragHookEntry): void
  unregisterHook(id: string): void
  getRegisteredIds(): readonly string[]
}

function cancelEntry(entry: OverlayDragHookEntry | null): null {
  entry?.hook.cancelDrag()
  return null
}

/** 创建支持动态注册与优先级仲裁的叠加层拖拽调度器（默认降序）。 */
export function createOverlayDragDispatcher(
  initialEntries: readonly OverlayDragHookEntry[] = []
): OverlayDragDispatcher {
  const entries: OverlayDragHookEntry[] = [...initialEntries].sort(
    (a, b) => b.priority - a.priority
  )
  let activeEntry: OverlayDragHookEntry | null = null

  return {
    registerHook(entry: OverlayDragHookEntry): void {
      const idx = entries.findIndex((e) => e.id === entry.id)
      if (idx >= 0) {
        if (activeEntry?.id === entry.id) activeEntry = cancelEntry(activeEntry)
        entries.splice(idx, 1)
      }
      entries.push(entry)
      entries.sort((a, b) => b.priority - a.priority)
    },
    unregisterHook(id: string): void {
      if (activeEntry?.id === id) activeEntry = cancelEntry(activeEntry)
      const idx = entries.findIndex((e) => e.id === id)
      if (idx >= 0) entries.splice(idx, 1)
    },
    getRegisteredIds: () => entries.map((e) => e.id),
    beginDrag(ctx: OverlayDragContext): boolean {
      if (activeEntry) activeEntry = cancelEntry(activeEntry)
      for (const entry of entries) {
        if (entry.hook.beginDrag(ctx)) {
          activeEntry = entry
          return true
        }
      }
      return false
    },
    updateDrag(ctx: OverlayDragContext): boolean {
      return activeEntry ? activeEntry.hook.updateDrag(ctx) : false
    },
    commitDrag(ctx: OverlayDragContext): void {
      if (!activeEntry) return
      const cur = activeEntry
      activeEntry = null
      cur.hook.commitDrag(ctx)
    },
    cancelDrag(): void {
      activeEntry = cancelEntry(activeEntry)
    }
  }
}
