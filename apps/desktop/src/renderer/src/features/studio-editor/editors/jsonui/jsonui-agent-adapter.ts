/** JSON UI 编辑域 Agent 适配器：上下文摘要、结构化引用、画布截屏/框选与按标签寻址草稿和设计稿。 */
import type {
  EditorMockupChangedEvent,
  JsonUiEditableNode,
  JsonUiSceneView,
  ProjectAssetEntry
} from '../../../../../../shared/dto/studio-editor'
import {
  buildDraftComparisonFromPreview,
  collectEditablePropsMap,
  computePropsSnapshotDiff,
  type EditorAgentAdapter,
  type EditorAgentAttachment,
  type EditorAgentCanvasSnapshot,
  type EditorAgentDraftComparison,
  type EditorAgentMentionItem
} from '../../agent/adapter'
import { studioEditorApi, type RenderParams } from '../../studio-editor-api'
import { formatControlTreePath } from './tree'

interface JsonUiAdapterInput {
  readonly projectId: () => string | null
  readonly tabId: () => string
  readonly activeFilePath: () => string | null
  readonly scene: () => JsonUiSceneView | null
  readonly selectedPath: () => string | null
  readonly renderQuery: () => RenderParams
  readonly projectFiles: () => readonly ProjectAssetEntry[]
  readonly captureCanvasImage: () => {
    readonly dataUrl: string
    readonly base64: string
    readonly width: number
    readonly height: number
  } | null
  readonly onStartRegionCapture: () => void
  readonly onSelectNode: (nodePath: string) => boolean
  readonly onOpenFile: (filePath: string) => void
  readonly onRevealFile: (filePath: string) => void
}

function flattenNodes(
  nodes: readonly JsonUiEditableNode[],
  out: EditorAgentMentionItem[],
  limit = 60
): void {
  for (const n of nodes) {
    if (out.length >= limit) return
    out.push({
      id: `node:${n.path}`,
      label: `${n.name} (${n.type})`,
      insertText: `@${n.path}`,
      detail: formatControlTreePath(n.path),
      kind: 'node'
    })
    if (n.children.length > 0) flattenNodes(n.children, out, limit)
  }
}

function buildContextSummary(input: JsonUiAdapterInput): string {
  const s = input.scene()
  return [
    `projectId: ${input.projectId() ?? '(none)'}`,
    `tabId: ${input.tabId()}`,
    `filePath: ${input.activeFilePath() ?? '(unknown)'}`,
    `ref: ${s?.ref ?? '(none)'}`,
    `selectedNodePath: ${input.selectedPath() ?? '(none)'}`,
    s ? `viewportUiUnits: ${s.width}x${s.height} (scale=${s.scale})` : '',
    s
      ? `dirty: ${s.dirty}, hasDraft: ${s.hasDraft ?? false}, diagnostics: ${s.diagnostics.length}`
      : '',
    'WORKFLOW RULES:',
    '1. NEVER directly write or overwrite ui/*.json files on disk, and do not blindly read dozens of disk JSON files before inspecting the live session. Always start with studio_ui_inspect(tabId, depth=2) to read top-level structure & reusableControls, then drill down layer-by-layer with nodePath + depth=2 (set includeProps=true only when inspecting target nodes).',
    '2. Prefer evolving the existing UI skeleton & reusing existing controls/bindings rather than drawing an unrelated poster from scratch. For visual redesign / style exploration (OpenDesign-style critique loop): after layered studio_ui_inspect + studio_ui_screenshot + studio_ui_design_assets, call studio_ui_design_preview(tabId, variantId, title, width, height, html, css, notes) with 1-2 zero-script HTML/CSS/SVG mockups embedding real controls via <mc-control node="/path/..." [scale="2" | width="..." height="..."] /> (isolated transparent render + native MC font), <mc-control ref="ns.ctrl" width="..." height="..." />, or <mc-control texture="pack://textures/..." width="..." height="..." scale="2" /> (real Bedrock nine-slice .json rendering instead of CSS stretching). IMPORTANT: studio_ui_design_preview returns a real rendered PNG screenshot plus each control\'s naturalWidth/naturalHeight — inspect it carefully for stretching, clipping, overlap, or contrast flaws and self-iterate with the same variantId until clean before presenting to the user. Wait for user approval before editing JSON UI unless explicitly asked.',
    '3. For implementing an approved mockup or targeted edits: use studio_ui_batch(target="draft") / studio_ui_mutate(target="draft") (isolated proposal draft that never disturbs the user canvas), then self-verify with studio_ui_screenshot(target="draft") before presenting the live-vs-draft comparison.'
  ]
    .filter(Boolean)
    .join('\n')
}

function buildMentionItems(input: JsonUiAdapterInput): readonly EditorAgentMentionItem[] {
  const items: EditorAgentMentionItem[] = []
  const s = input.scene()
  if (s?.ref) {
    items.push({
      id: 'canvas:current',
      label: s.ref,
      insertText: `@${s.ref}`,
      detail: `${s.width}×${s.height}`,
      kind: 'canvas'
    })
  }
  if (s?.tree) flattenNodes(s.tree, items, 48)
  for (const f of input
    .projectFiles()
    .filter((x) => x.category === 'ui')
    .slice(0, 16)) {
    items.push({
      id: `file:${f.relativePath}`,
      label: f.name,
      insertText: `@${f.relativePath}`,
      detail: f.relativePath,
      kind: 'file'
    })
  }
  return items
}

function createDraftHandlers(input: JsonUiAdapterInput) {
  const queryFor = (tabId?: string): RenderParams =>
    tabId && tabId !== input.tabId() ? { tabId } : input.renderQuery()
  const tidFor = (tabId?: string): string => tabId ?? input.tabId()
  return {
    async fetchDraftComparison(tabId?: string): Promise<EditorAgentDraftComparison | null> {
      const res = await studioEditorApi.draftPreview(queryFor(tabId))
      return res.kind === 'ok' ? buildDraftComparisonFromPreview(res.value) : null
    },
    async applyDraft(tabId?: string): Promise<boolean> {
      const res = await studioEditorApi.draftApply(queryFor(tabId))
      return res.kind === 'ok'
    },
    async discardDraft(tabId?: string): Promise<boolean> {
      const res = await studioEditorApi.draftDiscard(tidFor(tabId))
      return res.kind === 'ok' && res.value.discarded
    },
    async listMockups(tabId?: string) {
      const res = await studioEditorApi.mockupList(tidFor(tabId))
      return res.kind === 'ok' ? res.value : []
    },
    async getMockup(mockupId: string, tabId?: string) {
      const res = await studioEditorApi.mockupGet(tidFor(tabId), mockupId)
      return res.kind === 'ok' ? res.value : null
    },
    async deleteMockup(mockupId: string, tabId?: string): Promise<boolean> {
      const res = await studioEditorApi.mockupDelete(tidFor(tabId), mockupId)
      return res.kind === 'ok' && res.value.deleted
    },
    onMockupChanged: (listener: (event: EditorMockupChangedEvent) => void) =>
      studioEditorApi.onMockupChanged((event) => {
        if (event.tabId === input.tabId()) listener(event)
      })
  }
}

export function createJsonUiAgentAdapter(input: JsonUiAdapterInput): EditorAgentAdapter {
  return {
    domain: 'jsonui',
    supportsCheckpoint: true,
    supportsCapture: true,
    projectId: input.projectId,
    tabId: input.tabId,
    buildContextSummary: () => buildContextSummary(input),
    mentionItems: () => buildMentionItems(input),
    diagnostics: () => input.scene()?.diagnostics ?? [],
    selectedNodeInfo() {
      const path = input.selectedPath()
      if (!path) return null
      const sn = input.scene()?.nodes.find((n) => n.path === path)
      return sn
        ? { path: sn.path, name: sn.name, type: sn.type }
        : { path, name: path.split('/').filter(Boolean).at(-1) ?? path, type: 'panel' }
    },
    captureCanvas(): EditorAgentAttachment | null {
      const shot = input.captureCanvasImage()
      if (!shot) return null
      return {
        id: `img_full_${Date.now()}`,
        kind: 'image',
        label: input.scene()?.ref || 'canvas',
        width: shot.width,
        height: shot.height,
        dataUrl: shot.dataUrl,
        base64: shot.base64
      }
    },
    startRegionCapture: () => input.onStartRegionCapture(),
    captureSnapshot(): EditorAgentCanvasSnapshot | null {
      const shot = input.captureCanvasImage()
      const s = input.scene()
      if (!shot || !s) return null
      const propsByPath: Record<string, Readonly<Record<string, unknown>>> = {}
      collectEditablePropsMap(s.tree, propsByPath)
      return { dataUrl: shot.dataUrl, width: shot.width, height: shot.height, propsByPath }
    },
    computeDiff: computePropsSnapshotDiff,
    ...createDraftHandlers(input),
    selectNode: (nodePath) => input.onSelectNode(nodePath),
    openFile: (filePath) => input.onOpenFile(filePath),
    revealFile: (filePath) => input.onRevealFile(filePath)
  }
}
