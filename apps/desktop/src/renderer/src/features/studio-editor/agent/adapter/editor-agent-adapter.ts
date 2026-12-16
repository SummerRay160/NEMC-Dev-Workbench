/** 全编辑器共享的 Agent 适配器契约：统一上下文摘要、结构化引用、画布截屏/框选与按标签寻址草稿/设计稿能力。 */
import type { AgentChatDomain } from '../../../../../../shared/dto/agent-chat'
import type {
  EditorDesignMockup,
  EditorDesignMockupSummary,
  EditorMockupChangedEvent,
  EditorTabSummary,
  JsonUiDiagnostic,
  ModelAnimDraftComparison,
  ProjectAssetCategory,
  ProjectAssetEntry
} from '../../../../../../shared/dto/studio-editor'
import { studioEditorApi } from '../../studio-editor-api'
import {
  buildDraftComparisonFromPreview,
  type EditorAgentCanvasSnapshot,
  type EditorAgentDiffEntry,
  type EditorAgentDraftComparison
} from './draft-comparison'

export const AGENT_NODE_DRAG_MIME = 'application/x-nw-agent-node'
export const AGENT_FILE_DRAG_MIME = 'application/x-nw-agent-file'

export interface AgentDragNodePayload {
  readonly path: string
  readonly name: string
  readonly type: string
  readonly editable: boolean
  readonly displayPath: string
}

export interface AgentDragFilePayload {
  readonly filePath: string
  readonly relativePath: string
  readonly name: string
  readonly category: ProjectAssetCategory
}

export interface EditorAgentMentionItem {
  readonly id: string
  readonly label: string
  readonly insertText: string
  readonly detail?: string
  readonly kind: 'canvas' | 'node' | 'file'
}

export type EditorAgentAttachment =
  | {
      readonly id: string
      readonly kind: 'node'
      readonly label: string
      readonly path: string
      readonly nodeType?: string
      readonly detail?: string
    }
  | {
      readonly id: string
      readonly kind: 'diagnostic'
      readonly label: string
      readonly path: string
      readonly severity: JsonUiDiagnostic['severity']
      readonly message: string
    }
  | {
      readonly id: string
      readonly kind: 'file'
      readonly label: string
      readonly relativePath: string
    }
  | {
      readonly id: string
      readonly kind: 'image'
      readonly label: string
      readonly width: number
      readonly height: number
      readonly dataUrl: string
      readonly base64: string
      readonly hitNodes?: readonly string[]
    }

export interface EditorAgentAdapter {
  readonly domain: AgentChatDomain
  readonly supportsCheckpoint: boolean
  readonly supportsCapture: boolean
  readonly supportsDraft?: boolean
  readonly supportsVisualDiff?: boolean
  projectId(): string | null
  tabId(): string | null
  buildContextSummary(): string
  mentionItems(): readonly EditorAgentMentionItem[]
  diagnostics(): readonly JsonUiDiagnostic[]
  selectedNodeInfo(): { readonly path: string; readonly name: string; readonly type: string } | null
  captureCanvas?(): EditorAgentAttachment | null
  startRegionCapture?(): void
  captureSnapshot?(): EditorAgentCanvasSnapshot | null
  computeDiff?(
    before: EditorAgentCanvasSnapshot,
    after: EditorAgentCanvasSnapshot
  ): readonly EditorAgentDiffEntry[]
  fetchDraftComparison?(tabId?: string): Promise<EditorAgentDraftComparison | null>
  applyDraft?(tabId?: string, overwrite?: boolean): Promise<boolean>
  discardDraft?(tabId?: string): Promise<boolean>
  listMockups?(tabId?: string): Promise<readonly EditorDesignMockupSummary[]>
  getMockup?(mockupId: string, tabId?: string): Promise<EditorDesignMockup | null>
  deleteMockup?(mockupId: string, tabId?: string): Promise<boolean>
  onMockupChanged?(listener: (event: EditorMockupChangedEvent) => void): () => void
  activateTab?(tabId: string): Promise<boolean>
  tabTitle?(tabId: string): string | null
  hasTab?(tabId: string): boolean
  selectNode?(nodePath: string): boolean
  openFile?(filePath: string, line?: number): void
  revealFile?(filePath: string): void
}

export function createWorkspaceAgentAdapter(input: {
  readonly projectId: () => string | null
  readonly projectFiles: () => readonly ProjectAssetEntry[]
  readonly onOpenFile?: (filePath: string) => void
  readonly onRevealFile?: (filePath: string) => void
}): EditorAgentAdapter {
  return {
    domain: 'workspace',
    supportsCheckpoint: false,
    supportsCapture: false,
    projectId: input.projectId,
    tabId: () => null,
    buildContextSummary() {
      const files = input.projectFiles()
      const uiFiles = files
        .filter((f) => f.category === 'ui')
        .slice(0, 12)
        .map((f) => f.relativePath)
      const lines = [
        `projectId: ${input.projectId() ?? '(none)'}`,
        `totalFiles: ${files.length}`,
        uiFiles.length > 0 ? `uiFiles: ${uiFiles.join(', ')}` : 'uiFiles: (none)',
        'Tip: Use workbench MCP tools (projects_*, studio_ui_open, testing_*, docs_*) when operating on this project.'
      ]
      return lines.join('\n')
    },
    mentionItems() {
      return input
        .projectFiles()
        .slice(0, 40)
        .map((f) => ({
          id: `file:${f.relativePath}`,
          label: f.name,
          insertText: `@${f.relativePath}`,
          detail: f.relativePath,
          kind: 'file' as const
        }))
    },
    diagnostics: () => [],
    selectedNodeInfo: () => null,
    openFile: (fp) => input.onOpenFile?.(fp),
    revealFile: (fp) => input.onRevealFile?.(fp)
  }
}

function buildModelAnimDraftComparison(
  res: ModelAnimDraftComparison,
  shots?: {
    readonly before: EditorAgentCanvasSnapshot
    readonly after: EditorAgentCanvasSnapshot
  } | null
): EditorAgentDraftComparison {
  const emptySide = { dataUrl: '', width: 0, height: 0, propsByPath: {} }
  return {
    draftId: res.draftId ?? `dr_${Date.now()}`,
    label: res.draftLabel ?? 'Anim Draft',
    baseChanged: res.baseChanged,
    before: shots?.before ?? emptySide,
    after: shots?.after ?? emptySide,
    diffs: res.diffs.map((d) => ({
      path: `${d.clipName}/${d.boneName}`,
      kind: d.kind,
      changes: [
        { key: 'keyframes', before: String(d.liveKeyframes), after: String(d.draftKeyframes) },
        ...d.details.map((detail, idx) => ({ key: `change_${idx + 1}`, after: detail }))
      ]
    }))
  }
}

interface WindowTabLookup {
  readonly matchingActive: (tabId?: string) => EditorAgentAdapter | null
  readonly resolveTabId: (tabId?: string) => string | null
  readonly isModelAnimTab: (tid: string) => boolean
  readonly renderModelAnimSnapshots?: (cmp: ModelAnimDraftComparison) => Promise<{
    readonly before: EditorAgentCanvasSnapshot
    readonly after: EditorAgentCanvasSnapshot
  } | null>
}

function createWindowDraftHandlers(lookup: WindowTabLookup) {
  return {
    async fetchDraftComparison(tabId?: string): Promise<EditorAgentDraftComparison | null> {
      const matched = lookup.matchingActive(tabId)
      if (matched?.fetchDraftComparison) return matched.fetchDraftComparison(tabId)
      const tid = lookup.resolveTabId(tabId)
      if (!tid) return null
      if (lookup.isModelAnimTab(tid)) {
        const res = await studioEditorApi.animDraftPreview(tid)
        if (res.kind !== 'ok' || !res.value.hasDraft) return null
        const shots = await lookup.renderModelAnimSnapshots?.(res.value).catch(() => null)
        return buildModelAnimDraftComparison(res.value, shots)
      }
      const res = await studioEditorApi.draftPreview({ tabId: tid })
      return res.kind === 'ok' ? buildDraftComparisonFromPreview(res.value) : null
    },
    async applyDraft(tabId?: string, overwrite?: boolean): Promise<boolean> {
      const matched = lookup.matchingActive(tabId)
      if (matched?.applyDraft) return matched.applyDraft(tabId, overwrite)
      const tid = lookup.resolveTabId(tabId)
      if (!tid) return false
      if (lookup.isModelAnimTab(tid)) {
        const res = await studioEditorApi.animDraftApply({
          tabId: tid,
          overwrite: Boolean(overwrite),
          notifyRenderer: true
        })
        return res.kind === 'ok' && res.value.applied
      }
      const res = await studioEditorApi.draftApply({ tabId: tid })
      return res.kind === 'ok'
    },
    async discardDraft(tabId?: string): Promise<boolean> {
      const matched = lookup.matchingActive(tabId)
      if (matched?.discardDraft) return matched.discardDraft(tabId)
      const tid = lookup.resolveTabId(tabId)
      if (!tid) return false
      if (lookup.isModelAnimTab(tid)) {
        const res = await studioEditorApi.animDraftDiscard(tid, true)
        return res.kind === 'ok' && res.value.discarded
      }
      const res = await studioEditorApi.draftDiscard(tid)
      return res.kind === 'ok' && res.value.discarded
    }
  }
}

function createWindowMockupHandlers(resolveTabId: (tabId?: string) => string | null) {
  return {
    async listMockups(tabId?: string): Promise<readonly EditorDesignMockupSummary[]> {
      const tid = resolveTabId(tabId)
      if (!tid) return []
      const res = await studioEditorApi.mockupList(tid)
      return res.kind === 'ok' ? res.value : []
    },
    async getMockup(mockupId: string, tabId?: string): Promise<EditorDesignMockup | null> {
      const tid = resolveTabId(tabId)
      if (!tid) return null
      const res = await studioEditorApi.mockupGet(tid, mockupId)
      return res.kind === 'ok' ? res.value : null
    },
    async deleteMockup(mockupId: string, tabId?: string): Promise<boolean> {
      const tid = resolveTabId(tabId)
      if (!tid) return false
      const res = await studioEditorApi.mockupDelete(tid, mockupId)
      return res.kind === 'ok' && res.value.deleted
    },
    onMockupChanged: (listener: (event: EditorMockupChangedEvent) => void) =>
      studioEditorApi.onMockupChanged(listener)
  }
}

function createWindowTabHandlers(opts: {
  readonly active: () => EditorAgentAdapter | null
  readonly cur: () => EditorAgentAdapter
  readonly openTabs: () => readonly EditorTabSummary[]
  readonly renderModelAnimSnapshots?: WindowTabLookup['renderModelAnimSnapshots']
}) {
  const lookup: WindowTabLookup = {
    matchingActive: (tabId?: string) => {
      const a = opts.active()
      if (!a) return null
      return !tabId || a.tabId() === tabId ? a : null
    },
    resolveTabId: (tabId?: string) => tabId ?? opts.cur().tabId(),
    isModelAnimTab: (tid: string) =>
      opts.openTabs().find((t) => t.tabId === tid)?.kind === 'model_anim',
    renderModelAnimSnapshots: opts.renderModelAnimSnapshots
  }
  return {
    ...createWindowDraftHandlers(lookup),
    ...createWindowMockupHandlers(lookup.resolveTabId)
  }
}

function formatWindowContextSummary(
  target: EditorAgentAdapter,
  tabs: readonly EditorTabSummary[]
): string {
  const tabsLine =
    tabs.length > 0
      ? `openTabs: ${tabs.map((t) => `${t.title}(${t.kind}, tabId=${t.tabId}${t.dirty ? ', dirty' : ''})`).join('; ')}`
      : ''
  return [`activeDomain: ${target.domain}`, tabsLine, target.buildContextSummary()]
    .filter(Boolean)
    .join('\n')
}

/** 窗口级跨编辑域代理适配器：切换标签时不重建 ACP 连接，并直接支持按 tabId 寻址草稿与设计稿。 */
export function createWindowAgentAdapter(input: {
  readonly fallback: EditorAgentAdapter
  readonly active: () => EditorAgentAdapter | null
  readonly domain?: () => AgentChatDomain
  readonly openTabs: () => readonly EditorTabSummary[]
  readonly renderModelAnimSnapshots?: WindowTabLookup['renderModelAnimSnapshots']
  readonly onActivateTab?: (tabId: string) => Promise<boolean>
}): EditorAgentAdapter {
  const cur = (): EditorAgentAdapter => input.active() ?? input.fallback
  return {
    get domain() {
      return input.domain ? input.domain() : cur().domain
    },
    get supportsCheckpoint() {
      return cur().supportsCheckpoint
    },
    get supportsCapture() {
      return cur().supportsCapture
    },
    get supportsDraft() {
      const a = cur()
      return a.supportsDraft ?? Boolean(a.fetchDraftComparison)
    },
    get supportsVisualDiff() {
      const a = cur()
      return a.supportsVisualDiff ?? Boolean(a.fetchDraftComparison)
    },
    projectId: () => cur().projectId() ?? input.fallback.projectId(),
    tabId: () => cur().tabId(),
    buildContextSummary: () => formatWindowContextSummary(cur(), input.openTabs()),
    mentionItems: () => cur().mentionItems(),
    diagnostics: () => cur().diagnostics(),
    selectedNodeInfo: () => cur().selectedNodeInfo(),
    captureCanvas: () => cur().captureCanvas?.() ?? null,
    startRegionCapture: () => cur().startRegionCapture?.(),
    captureSnapshot: () => cur().captureSnapshot?.() ?? null,
    computeDiff: (before, after) => cur().computeDiff?.(before, after) ?? [],
    ...createWindowTabHandlers({
      active: input.active,
      cur,
      openTabs: input.openTabs,
      renderModelAnimSnapshots: input.renderModelAnimSnapshots
    }),
    activateTab: (tabId) => input.onActivateTab?.(tabId) ?? Promise.resolve(false),
    tabTitle: (tabId) => input.openTabs().find((t) => t.tabId === tabId)?.title ?? null,
    hasTab: (tabId) => input.openTabs().some((t) => t.tabId === tabId),
    selectNode: (nodePath) => cur().selectNode?.(nodePath) ?? false,
    openFile: (fp, line) => (cur().openFile ?? input.fallback.openFile)?.(fp, line),
    revealFile: (fp) => (cur().revealFile ?? input.fallback.revealFile)?.(fp)
  }
}

export function resolveAgentDragKind(dt: DataTransfer | null): 'node' | 'file' | null {
  const types = dt?.types
  if (!types) return null
  if (types.includes(AGENT_NODE_DRAG_MIME)) return 'node'
  return types.includes(AGENT_FILE_DRAG_MIME) ? 'file' : null
}

export function parseAgentDropAttachment(dt: DataTransfer | null): EditorAgentAttachment | null {
  if (!dt) return null
  const rawNode = dt.getData(AGENT_NODE_DRAG_MIME)
  if (rawNode) {
    try {
      const node = JSON.parse(rawNode) as AgentDragNodePayload
      return {
        id: `node:${node.path}`,
        kind: 'node',
        label: node.name,
        path: node.path,
        nodeType: node.type,
        detail: node.displayPath
      }
    } catch {
      return null
    }
  }
  const rawFile = dt.getData(AGENT_FILE_DRAG_MIME)
  if (!rawFile) return null
  try {
    const file = JSON.parse(rawFile) as AgentDragFilePayload
    return {
      id: `file:${file.relativePath}`,
      kind: 'file',
      label: file.name,
      relativePath: file.relativePath
    }
  } catch {
    return null
  }
}
