/** 可交互拖拽停靠布局状态：支持按编辑域隔离存储键与面板集合的通用停靠状态工厂。 */
import { shallowRef, watch, type ShallowRef } from 'vue'

export type DockSlot = 'leftTop' | 'leftBottom' | 'bottom' | 'right'
export type DockPanelId = 'outline' | 'palette' | 'assets' | 'inspector'
export type ModelAnimDockPanelId = 'outliner' | 'textures' | 'timeline' | 'inspector'

export interface DockLayoutState<TPanel extends string = DockPanelId> {
  readonly slots: Readonly<Record<DockSlot, TPanel>>
  readonly leftWidth: number
  readonly leftTopRatio: number
  readonly bottomHeight: number
  readonly rightWidth: number
  readonly showLeft: boolean
  readonly showBottom: boolean
  readonly showRight: boolean
  readonly collapsed: Readonly<Record<TPanel, boolean>>
}

export interface DockLayoutFactoryOptions<TPanel extends string> {
  readonly storageKey: string
  readonly panels: readonly TPanel[]
  readonly defaults: DockLayoutState<TPanel>
}

const JSONUI_STORAGE_KEY = 'nw.studioEditor.dockLayout.v2'
const JSONUI_PANELS: readonly DockPanelId[] = ['outline', 'palette', 'assets', 'inspector']
const JSONUI_DEFAULTS: DockLayoutState<DockPanelId> = {
  slots: {
    leftTop: 'outline',
    leftBottom: 'palette',
    bottom: 'assets',
    right: 'inspector'
  },
  leftWidth: 276,
  leftTopRatio: 0.56,
  bottomHeight: 244,
  rightWidth: 344,
  showLeft: true,
  showBottom: true,
  showRight: true,
  collapsed: { outline: false, palette: false, assets: false, inspector: false }
}

const MODEL_ANIM_STORAGE_KEY = 'nw.studioEditor.modelAnim.dockLayout.v3'
const MODEL_ANIM_PANELS: readonly ModelAnimDockPanelId[] = [
  'outliner',
  'textures',
  'timeline',
  'inspector'
]
const MODEL_ANIM_DEFAULTS: DockLayoutState<ModelAnimDockPanelId> = {
  slots: {
    leftTop: 'outliner',
    leftBottom: 'textures',
    bottom: 'timeline',
    right: 'inspector'
  },
  leftWidth: 276,
  leftTopRatio: 0.56,
  bottomHeight: 244,
  rightWidth: 344,
  showLeft: true,
  showBottom: true,
  showRight: true,
  collapsed: { outliner: false, textures: false, timeline: true, inspector: false }
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val))
}

function isValidSlots<TPanel extends string>(
  raw: unknown,
  panels: readonly TPanel[]
): raw is Record<DockSlot, TPanel> {
  if (!raw || typeof raw !== 'object') return false
  const rec = raw as Record<string, unknown>
  const vals = [rec['leftTop'], rec['leftBottom'], rec['bottom'], rec['right']]
  return (
    panels.every((p) => vals.includes(p)) &&
    vals.every((v) => typeof v === 'string' && panels.includes(v as TPanel)) &&
    new Set(vals).size === panels.length
  )
}

function loadSavedLayout<TPanel extends string>(
  options: DockLayoutFactoryOptions<TPanel>
): DockLayoutState<TPanel> {
  const { defaults, panels, storageKey } = options
  try {
    const text = window.localStorage.getItem(storageKey)
    if (!text) return defaults
    const parsed = JSON.parse(text) as Partial<DockLayoutState<TPanel>>
    if (!isValidSlots(parsed.slots, panels)) return defaults
    return {
      slots: parsed.slots,
      leftWidth: clamp(Number(parsed.leftWidth ?? defaults.leftWidth), 200, 460),
      leftTopRatio: clamp(Number(parsed.leftTopRatio ?? defaults.leftTopRatio), 0.25, 0.78),
      bottomHeight: clamp(Number(parsed.bottomHeight ?? defaults.bottomHeight), 130, 420),
      rightWidth: clamp(Number(parsed.rightWidth ?? defaults.rightWidth), 260, 520),
      showLeft: parsed.showLeft ?? true,
      showBottom: parsed.showBottom ?? true,
      showRight: parsed.showRight ?? true,
      collapsed: { ...defaults.collapsed, ...(parsed.collapsed ?? {}) }
    }
  } catch {
    return defaults
  }
}

function persistLayout<TPanel extends string>(
  storageKey: string,
  next: DockLayoutState<TPanel>
): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(next))
  } catch {
    // 隐私模式或存储受限时静默忽略持久化错误
  }
}

function swapPanelSlot<TPanel extends string>(
  state: DockLayoutState<TPanel>,
  panelId: TPanel,
  targetSlot: DockSlot
): DockLayoutState<TPanel> {
  const cur = state.slots
  const sourceSlot = (Object.keys(cur) as DockSlot[]).find((s) => cur[s] === panelId)
  if (!sourceSlot || sourceSlot === targetSlot) return state
  return {
    ...state,
    slots: { ...cur, [sourceSlot]: cur[targetSlot], [targetSlot]: panelId }
  }
}

function toggleDockRegion<TPanel extends string>(
  state: DockLayoutState<TPanel>,
  region: 'left' | 'bottom' | 'right'
): DockLayoutState<TPanel> {
  if (region === 'left') return { ...state, showLeft: !state.showLeft }
  if (region === 'bottom') return { ...state, showBottom: !state.showBottom }
  return { ...state, showRight: !state.showRight }
}

function setDockRegionVisible<TPanel extends string>(
  state: DockLayoutState<TPanel>,
  region: 'left' | 'bottom' | 'right',
  visible: boolean
): DockLayoutState<TPanel> {
  if (region === 'left') return state.showLeft === visible ? state : { ...state, showLeft: visible }
  if (region === 'bottom') {
    return state.showBottom === visible ? state : { ...state, showBottom: visible }
  }
  return state.showRight === visible ? state : { ...state, showRight: visible }
}

export interface DockLayoutApi<TPanel extends string> {
  readonly layout: ShallowRef<DockLayoutState<TPanel>>
  readonly draggingPanel: ShallowRef<TPanel | null>
  movePanel(panelId: TPanel, targetSlot: DockSlot): void
  resizeLeft(delta: number): void
  resizeRight(delta: number): void
  resizeBottom(delta: number): void
  resizeLeftSplit(delta: number, totalHeight: number): void
  toggleRegion(region: 'left' | 'bottom' | 'right'): void
  setRegionVisible(region: 'left' | 'bottom' | 'right', visible: boolean): void
  toggleCollapse(panelId: TPanel): void
  setPanelCollapsed(panelId: TPanel, collapsed: boolean): void
  resetLayout(): void
}

function buildDockResizeActions<TPanel extends string>(
  layout: ShallowRef<DockLayoutState<TPanel>>
) {
  return {
    resizeLeft: (delta: number): void => {
      layout.value = {
        ...layout.value,
        leftWidth: clamp(Math.round(layout.value.leftWidth + delta), 200, 460)
      }
    },
    resizeRight: (delta: number): void => {
      layout.value = {
        ...layout.value,
        rightWidth: clamp(Math.round(layout.value.rightWidth - delta), 260, 520)
      }
    },
    resizeBottom: (delta: number): void => {
      layout.value = {
        ...layout.value,
        bottomHeight: clamp(Math.round(layout.value.bottomHeight - delta), 130, 420)
      }
    },
    resizeLeftSplit: (delta: number, totalHeight: number): void => {
      if (totalHeight < 120) return
      const next = layout.value.leftTopRatio + delta / totalHeight
      layout.value = {
        ...layout.value,
        leftTopRatio: clamp(Number(next.toFixed(3)), 0.25, 0.78)
      }
    }
  }
}

function buildDockApiActions<TPanel extends string>(
  layout: ShallowRef<DockLayoutState<TPanel>>,
  draggingPanel: ShallowRef<TPanel | null>,
  defaults: DockLayoutState<TPanel>
): DockLayoutApi<TPanel> {
  return {
    layout,
    draggingPanel,
    ...buildDockResizeActions(layout),
    movePanel: (panelId: TPanel, targetSlot: DockSlot): void => {
      layout.value = swapPanelSlot(layout.value, panelId, targetSlot)
    },
    toggleRegion: (region: 'left' | 'bottom' | 'right'): void => {
      layout.value = toggleDockRegion(layout.value, region)
    },
    setRegionVisible: (region: 'left' | 'bottom' | 'right', visible: boolean): void => {
      layout.value = setDockRegionVisible(layout.value, region, visible)
    },
    toggleCollapse: (panelId: TPanel): void => {
      layout.value = {
        ...layout.value,
        collapsed: { ...layout.value.collapsed, [panelId]: !layout.value.collapsed[panelId] }
      }
    },
    setPanelCollapsed: (panelId: TPanel, collapsed: boolean): void => {
      if (layout.value.collapsed[panelId] === collapsed) return
      layout.value = {
        ...layout.value,
        collapsed: { ...layout.value.collapsed, [panelId]: collapsed }
      }
    },
    resetLayout: (): void => {
      layout.value = defaults
    }
  }
}

/** 创建独立域配置的停靠布局组合式函数工厂。 */
export function createUseDockLayout<TPanel extends string>(
  options: DockLayoutFactoryOptions<TPanel>
): () => DockLayoutApi<TPanel> {
  return function useDomainDockLayout(): DockLayoutApi<TPanel> {
    const layout = shallowRef(loadSavedLayout(options)) as ShallowRef<DockLayoutState<TPanel>>
    const draggingPanel = shallowRef(null) as ShallowRef<TPanel | null>
    watch(layout, (val) => persistLayout(options.storageKey, val), { deep: true })
    return buildDockApiActions(layout, draggingPanel, options.defaults)
  }
}

export const useDockLayout = createUseDockLayout<DockPanelId>({
  storageKey: JSONUI_STORAGE_KEY,
  panels: JSONUI_PANELS,
  defaults: JSONUI_DEFAULTS
})

export const useModelAnimDockLayout = createUseDockLayout<ModelAnimDockPanelId>({
  storageKey: MODEL_ANIM_STORAGE_KEY,
  panels: MODEL_ANIM_PANELS,
  defaults: MODEL_ANIM_DEFAULTS
})
