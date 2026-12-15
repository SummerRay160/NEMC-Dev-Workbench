/** 视觉设计稿弹窗跨标签查看、删除与落地草稿交互组合式函数。 */
import { computed, nextTick, ref, shallowRef, type Ref, type ShallowRef } from 'vue'
import type {
  EditorDesignMockup,
  EditorDesignMockupSummary
} from '../../../../../../shared/dto/studio-editor'
import type { EditorAgentAdapter } from '../adapter'

interface MockupViewerOptions {
  readonly getAdapter: () => EditorAgentAdapter
  readonly activeTabMockups: ShallowRef<readonly EditorDesignMockupSummary[]>
  readonly listMockups: (tabId?: string) => Promise<readonly EditorDesignMockupSummary[]>
  readonly getMockup: (id: string, tabId?: string) => Promise<EditorDesignMockup | null>
  readonly deleteMockup: (id: string, tabId?: string) => Promise<boolean>
  readonly isBusy: () => boolean
  readonly draft: Ref<string>
  readonly send: (prompt: string) => Promise<boolean>
  readonly formatImplementPrompt: (mockup: EditorDesignMockup) => string
}

async function runImplementMockup(
  opts: MockupViewerOptions,
  open: Ref<boolean>,
  mockup: EditorDesignMockup
): Promise<void> {
  open.value = false
  const adapter = opts.getAdapter()
  if (mockup.tabId && mockup.tabId !== adapter.tabId()) {
    const switched = await adapter.activateTab?.(mockup.tabId)
    if (switched) await nextTick()
  }
  const prompt = opts.formatImplementPrompt(mockup)
  if (opts.isBusy()) {
    opts.draft.value = prompt
    return
  }
  await opts.send(prompt)
}

export function useMockupViewer(opts: MockupViewerOptions) {
  const open = ref(false)
  const activeId = ref<string | null>(null)
  const activeTabId = ref<string | null>(null)
  const foreignSummaries = shallowRef<readonly EditorDesignMockupSummary[]>([])

  const summaries = computed<readonly EditorDesignMockupSummary[]>(() => {
    const targetTab = activeTabId.value
    if (!targetTab || targetTab === opts.getAdapter().tabId()) return opts.activeTabMockups.value
    return foreignSummaries.value
  })

  async function openViewer(mockupId?: string, tabId?: string): Promise<void> {
    const targetTab = tabId ?? opts.getAdapter().tabId()
    activeTabId.value = targetTab
    foreignSummaries.value =
      targetTab && targetTab !== opts.getAdapter().tabId() ? await opts.listMockups(targetTab) : []
    activeId.value = mockupId ?? summaries.value[0]?.id ?? null
    if (activeId.value) open.value = true
  }

  async function removeMockup(id: string): Promise<void> {
    const tabId = activeTabId.value ?? undefined
    if (!(await opts.deleteMockup(id, tabId))) return
    if (tabId && tabId !== opts.getAdapter().tabId()) {
      foreignSummaries.value = foreignSummaries.value.filter((m) => m.id !== id)
    }
    const remaining = summaries.value
    if (remaining.length === 0) {
      open.value = false
      activeId.value = null
    } else if (activeId.value === id) {
      activeId.value = remaining[0]?.id ?? null
    }
  }

  return {
    open,
    activeId,
    activeTabId,
    summaries,
    openViewer,
    loadMockup: (id: string) => opts.getMockup(id, activeTabId.value ?? undefined),
    removeMockup,
    implementMockup: (mockup: EditorDesignMockup) => runImplementMockup(opts, open, mockup)
  }
}
