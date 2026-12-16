/** 编辑器 Agent 画布快照与草稿提案差异计算：供窗口级代理适配器与 JSON UI 域适配器共用。 */
import type {
  EditorDraftPreviewResult,
  EditorDraftPreviewSide,
  JsonUiEditableNode
} from '../../../../../../shared/dto/studio-editor'

export interface EditorAgentCanvasSnapshot {
  readonly dataUrl: string
  readonly width: number
  readonly height: number
  readonly propsByPath: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

interface EditorAgentDiffChange {
  readonly key: string
  readonly before?: string
  readonly after?: string
}

export interface EditorAgentDiffEntry {
  readonly path: string
  readonly kind: 'added' | 'removed' | 'modified'
  readonly changes: readonly EditorAgentDiffChange[]
}

export interface EditorAgentDraftComparison {
  readonly draftId: string
  readonly label: string
  readonly baseChanged: boolean
  readonly before: EditorAgentCanvasSnapshot
  readonly after: EditorAgentCanvasSnapshot
  readonly diffs: readonly EditorAgentDiffEntry[]
}

export function collectEditablePropsMap(
  nodes: readonly JsonUiEditableNode[],
  out: Record<string, Readonly<Record<string, unknown>>>
): void {
  for (const n of nodes) {
    out[n.path] = { ...n.props, __key: n.key }
    if (n.children.length > 0) collectEditablePropsMap(n.children, out)
  }
}

function formatPropValue(v: unknown): string {
  const raw = JSON.stringify(v)
  return raw && raw.length > 80 ? `${raw.slice(0, 79)}…` : (raw ?? 'undefined')
}

function diffPropsMap(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>
): EditorAgentDiffChange[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  const changes: EditorAgentDiffChange[] = []
  for (const key of keys) {
    if (key === '__key') continue
    const bStr = before[key] === undefined ? undefined : formatPropValue(before[key])
    const aStr = after[key] === undefined ? undefined : formatPropValue(after[key])
    if (bStr !== aStr) changes.push({ key, before: bStr, after: aStr })
  }
  return changes
}

export function computePropsSnapshotDiff(
  before: EditorAgentCanvasSnapshot,
  after: EditorAgentCanvasSnapshot
): readonly EditorAgentDiffEntry[] {
  const entries: EditorAgentDiffEntry[] = []
  const paths = new Set([...Object.keys(before.propsByPath), ...Object.keys(after.propsByPath)])
  for (const path of paths) {
    const bProps = before.propsByPath[path]
    const aProps = after.propsByPath[path]
    if (!bProps && aProps) entries.push({ path, kind: 'added', changes: [] })
    else if (bProps && !aProps) entries.push({ path, kind: 'removed', changes: [] })
    else if (bProps && aProps) {
      const changes = diffPropsMap(bProps, aProps)
      if (changes.length > 0) entries.push({ path, kind: 'modified', changes })
    }
  }
  return entries
}

function previewSideToSnapshot(side: EditorDraftPreviewSide): EditorAgentCanvasSnapshot {
  const propsByPath: Record<string, Readonly<Record<string, unknown>>> = {}
  collectEditablePropsMap(side.tree, propsByPath)
  return { dataUrl: side.dataUrl, width: side.width, height: side.height, propsByPath }
}

export function buildDraftComparisonFromPreview(
  preview: EditorDraftPreviewResult
): EditorAgentDraftComparison | null {
  if (!preview.hasDraft || !preview.live || !preview.draft) return null
  const before = previewSideToSnapshot(preview.live)
  const after = previewSideToSnapshot(preview.draft)
  return {
    draftId: preview.draftId ?? `dr_${Date.now()}`,
    label: preview.draftLabel ?? 'Agent Draft',
    baseChanged: Boolean(preview.baseChanged),
    before,
    after,
    diffs: computePropsSnapshotDiff(before, after)
  }
}
