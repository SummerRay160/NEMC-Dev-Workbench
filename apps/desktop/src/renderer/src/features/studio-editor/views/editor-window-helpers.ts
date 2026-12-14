/** 编辑器窗口辅助函数：Agent 面板宽度持久化、域标签切换定位与窗口级 WebGL 宿主管理。 */
import { onBeforeUnmount, provide, watch, type Ref } from 'vue'
import { crc32 } from '@workbench/shared'
import type { EditorTabSummary } from '../../../../../shared/dto/studio-editor'
import type { EditorDomainId } from '../components/EditorDomainBar.vue'
import {
  createWebGLRendererHost,
  STUDIO_WEBGL_HOST_KEY,
  type ExtendedWebGLRendererHost
} from '../editors/model-anim/rendering'

const AGENT_WIDTH_KEY = 'nw.studioEditor.agentWidth'
export const DEFAULT_AGENT_WIDTH = 400
export const MIN_AGENT_WIDTH = 300
export const MAX_AGENT_WIDTH = 720

export function loadAgentWidth(): number {
  try {
    const n = Number(localStorage.getItem(AGENT_WIDTH_KEY))
    if (Number.isFinite(n) && n >= MIN_AGENT_WIDTH && n <= MAX_AGENT_WIDTH) return n
  } catch {
    // 忽略存储异常
  }
  return DEFAULT_AGENT_WIDTH
}

export function saveAgentWidth(width: number): void {
  try {
    localStorage.setItem(AGENT_WIDTH_KEY, String(width))
  } catch {
    // 忽略存储异常
  }
}

export function provideWindowWebglHost(
  projectId: Ref<string | null>,
  tabs: Ref<readonly EditorTabSummary[]>,
  activeTabId: Ref<string | null>
): {
  readonly webglHost: ExtendedWebGLRendererHost
  readonly lastTabByDomain: Map<EditorDomainId, string>
} {
  const webglHost = createWebGLRendererHost({ crc32 })
  const lastTabByDomain = new Map<EditorDomainId, string>()
  provide(STUDIO_WEBGL_HOST_KEY, webglHost)

  watch(projectId, (next, prev) => {
    if (prev && prev !== next) webglHost.clearProjectTextures(prev)
  })
  watch(activeTabId, (id) => {
    const tab = id ? tabs.value.find((t) => t.tabId === id) : undefined
    if (tab && (tab.kind === 'jsonui' || tab.kind === 'model_anim')) {
      lastTabByDomain.set(tab.kind, tab.tabId)
    }
  })
  watch(
    () => tabs.value.map((t) => t.tabId),
    (nextIds, prevIds = []) => {
      const alive = new Set(nextIds)
      for (const id of prevIds) {
        if (!alive.has(id)) webglHost.releaseTabState(id)
      }
    }
  )
  onBeforeUnmount(() => webglHost.dispose())
  return { webglHost, lastTabByDomain }
}
