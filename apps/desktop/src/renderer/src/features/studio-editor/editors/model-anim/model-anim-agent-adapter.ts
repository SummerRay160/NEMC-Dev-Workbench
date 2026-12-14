/** 模型与动作编辑域 Agent 适配器：上下文摘要、语义引用、诊断、离屏截图与草稿视觉对比。 */
import {
  diagnoseClipBoneMatch,
  diagnoseClipExportCompatibility,
  validateCombatFrames,
  type AnimationClip,
  type RigCombatFrame,
  type RigPhysicsMeta,
  type SceneDocument,
  type SingleSegmentBendConfig,
  type StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import type {
  EditorSubmode,
  JsonUiDiagnostic,
  ModelAnimDraftComparison,
  ProjectAssetEntry
} from '../../../../../../shared/dto/studio-editor'
import type {
  EditorAgentAdapter,
  EditorAgentAttachment,
  EditorAgentDiffEntry,
  EditorAgentDraftComparison,
  EditorAgentMentionItem
} from '../../agent/session'
import { studioEditorApi } from '../../studio-editor-api'

interface DraftSnapshotSide {
  readonly dataUrl: string
  readonly width: number
  readonly height: number
}
interface DraftSnapshotPair {
  readonly before: DraftSnapshotSide
  readonly after: DraftSnapshotSide
}
import type { AnimLayersApi } from './composables/anim-efficiency-handlers'
import type {
  ModelAnimSessionApi,
  UseModelAnimContextReturn
} from './composables/use-model-anim-context'
import type { UseModelAnimDraftReturn } from './composables/use-model-anim-draft'
import type { useModelAnimViewport } from './composables/use-model-anim-viewport'
import type { UseRigPhysicsReturn } from './composables/use-rig-physics'

export interface ModelAnimAdapterInput {
  readonly projectId: () => string | null
  readonly tabId: () => string
  readonly activeFilePath: () => string | null
  readonly submode: () => EditorSubmode
  readonly doc: () => SceneDocument | null
  readonly canEditModel?: () => boolean
  readonly selectedNodeIds: () => readonly string[]
  readonly projectFiles: () => readonly ProjectAssetEntry[]
  readonly dirty: () => boolean
  readonly mountedAnimPath?: () => string | null
  readonly clips?: () => readonly AnimationClip[]
  readonly activeClipId?: () => string | null
  readonly currentTime?: () => number
  readonly fps?: () => number
  readonly rigMeta?: () => RigPhysicsMeta | null
  readonly bendConfig?: () => SingleSegmentBendConfig | null
  readonly stanceBasePose?: () => StanceBasePoseConfig | null
  readonly attachmentsCount?: () => number
  readonly combatFramesByClip?: () => Readonly<Record<string, readonly RigCombatFrame[]>>
  readonly hasDraft?: () => boolean
  readonly onFlushMountedSync?: () => Promise<void>
  readonly onApplyDraft?: (overwrite?: boolean) => Promise<boolean>
  readonly onDiscardDraft?: () => Promise<boolean>
  readonly renderDraftSnapshots?: (
    cmp: ModelAnimDraftComparison
  ) => Promise<DraftSnapshotPair | null>
  readonly getLatestCanvasShot: () => {
    readonly width: number
    readonly height: number
    readonly dataUrl: string
    readonly base64: string
  } | null
  readonly onSelectNode: (nodeId: string) => boolean
  readonly onOpenFile: (filePath: string) => void
  readonly onRevealFile: (filePath: string) => void
}

export function pngBytesToAttachment(
  bytes: Uint8Array,
  label: string,
  dims: { readonly width: number; readonly height: number }
): EditorAgentAttachment {
  const chunks = Array.from({ length: Math.ceil(bytes.byteLength / 0x4000) }, (_, i) =>
    String.fromCharCode(...bytes.subarray(i * 0x4000, Math.min(bytes.byteLength, (i + 1) * 0x4000)))
  )
  const base64 = btoa(chunks.join(''))
  return {
    id: `img_3d_${Date.now()}`,
    kind: 'image',
    label,
    width: dims.width,
    height: dims.height,
    dataUrl: `data:image/png;base64,${base64}`,
    base64
  }
}

function resolveActiveClip(input: ModelAnimAdapterInput): AnimationClip | null {
  const list = input.clips?.() ?? []
  const cid = input.activeClipId?.()
  return (cid ? list.find((c) => c.id === cid) : undefined) ?? list[0] ?? null
}

function buildRigSummaryLine(input: ModelAnimAdapterInput): string {
  const meta = input.rigMeta?.()
  const bend = input.bendConfig?.()
  const stance = input.stanceBasePose?.()
  const parts: string[] = []
  if (meta) {
    parts.push(`rig=${meta.skeletonKind}`, `roles=${Object.keys(meta.boneRoles).length}`)
  }
  if (bend) {
    parts.push(
      `dqsBend=${bend.enabled ? (bend.splitTorso ? `on(${bend.torsoSplitMode ?? 'three_seg'})` : 'on') : 'off'}`
    )
  }
  if (stance) parts.push(`stance=${stance.enabled ? 'on' : 'off'}`)
  if (input.attachmentsCount) parts.push(`attachments=${input.attachmentsCount()}`)
  return parts.join(', ')
}

function formatActiveClipLine(input: ModelAnimAdapterInput): string {
  const clip = resolveActiveClip(input)
  if (!clip) return ''
  const t = (input.currentTime?.() ?? 0).toFixed(2)
  const fps = input.fps?.() ?? 30
  return `activeClip: ${clip.name} (len=${clip.length}s, time=${t}s, fps=${fps})`
}

function buildModelSummaryLines(input: ModelAnimAdapterInput): readonly string[] {
  const d = input.doc()
  if (!d) return []
  const clipCount = (input.clips?.() ?? d.animations).length
  return [
    `format: ${d.formatId}, modelId: ${d.modelIdentifier || d.name}`,
    `nodes: ${Object.keys(d.nodes).length}, textures: ${d.textures.length}, clips: ${clipCount}`
  ]
}

function buildSummary(input: ModelAnimAdapterInput): string {
  const sel = input.selectedNodeIds()
  const rigLine = buildRigSummaryLine(input)
  const mounted = input.mountedAnimPath?.()
  return [
    `projectId: ${input.projectId() ?? '(none)'}`,
    `tabId: ${input.tabId()}`,
    `filePath: ${input.activeFilePath() ?? '(unknown)'}`,
    `submode: ${input.submode()}`,
    mounted ? `mountedAnim: ${mounted}` : '',
    `canEditModel: ${input.canEditModel?.() ?? true}`,
    ...buildModelSummaryLines(input),
    formatActiveClipLine(input),
    rigLine ? `rigState: ${rigLine}` : '',
    `selectedNodes: ${sel.length > 0 ? sel.join(', ') : '(none)'}`,
    `dirty: ${input.dirty()}, hasDraft: ${input.hasDraft?.() ?? false}`
  ]
    .filter(Boolean)
    .join('\n')
}

function buildMentions(input: ModelAnimAdapterInput): readonly EditorAgentMentionItem[] {
  const d = input.doc()
  const roles = input.rigMeta?.()?.boneRoles
  const nodes: EditorAgentMentionItem[] = d
    ? Object.values(d.nodes)
        .filter((n) => n.kind === 'group')
        .slice(0, 48)
        .map((n) => ({
          id: `node:${n.id}`,
          label: roles?.[n.name] ? `${n.name} [${roles[n.name]}]` : `${n.name} (${n.kind})`,
          insertText: `@${n.name}`,
          detail: n.id,
          kind: 'node' as const
        }))
    : []
  const clips: EditorAgentMentionItem[] = (input.clips?.() ?? []).slice(0, 16).map((c) => ({
    id: `clip:${c.id}`,
    label: `${c.name} (${c.length}s)`,
    insertText: `@clip:${c.name}`,
    detail: `${c.tracks.length} tracks`,
    kind: 'node' as const
  }))
  const files: EditorAgentMentionItem[] = input
    .projectFiles()
    .filter((x) => x.openableInStudio)
    .slice(0, 20)
    .map((f) => ({
      id: `file:${f.relativePath}`,
      label: f.name,
      insertText: `@${f.relativePath}`,
      detail: f.relativePath,
      kind: 'file' as const
    }))
  return [...nodes, ...clips, ...files]
}

function buildDiagnostics(input: ModelAnimAdapterInput): readonly JsonUiDiagnostic[] {
  const doc = input.doc()
  const clip = resolveActiveClip(input)
  if (!doc || !clip) return []
  const out: JsonUiDiagnostic[] = []
  const bm = diagnoseClipBoneMatch(doc, clip)
  for (const missed of bm.missedTracks.slice(0, 8)) {
    out.push({
      severity: 'warning',
      code: 'anim_unmatched_bone',
      nodePath: missed.trackBone,
      message: `${clip.name}: bone "${missed.trackBone}" not found in active rig`
    })
  }
  for (const issue of diagnoseClipExportCompatibility(clip, 'bedrock_6', doc).slice(0, 6)) {
    out.push({
      severity: issue.severity,
      code: issue.code,
      nodePath: issue.path ?? clip.name,
      message: issue.message
    })
  }
  const combat = input.combatFramesByClip?.()[clip.name] ?? input.combatFramesByClip?.()[clip.id]
  if (combat && combat.length > 0) {
    for (const ci of validateCombatFrames(combat).slice(0, 6)) {
      out.push({
        severity: 'warning',
        code: ci.code,
        nodePath: clip.name,
        message: ci.message
      })
    }
  }
  return out
}

function mapDraftDiffs(cmp: ModelAnimDraftComparison): readonly EditorAgentDiffEntry[] {
  return cmp.diffs.map((d) => ({
    path: `${d.clipName}/${d.boneName}`,
    kind: d.kind,
    changes: [
      { key: 'keyframes', before: String(d.liveKeyframes), after: String(d.draftKeyframes) },
      ...d.details.map((detail, idx) => ({ key: `change_${idx + 1}`, after: detail }))
    ]
  }))
}

const toSnapshotSide = (shot?: DraftSnapshotSide | null) => ({
  dataUrl: shot?.dataUrl ?? '',
  width: shot?.width ?? 0,
  height: shot?.height ?? 0,
  propsByPath: {}
})

async function tryRenderSnapshots(
  input: ModelAnimAdapterInput,
  tid: string,
  cmp: ModelAnimDraftComparison
): Promise<DraftSnapshotPair | null> {
  if (tid !== input.tabId() || !input.renderDraftSnapshots) return null
  try {
    return await input.renderDraftSnapshots(cmp)
  } catch {
    return null
  }
}

function createDraftHandlers(input: ModelAnimAdapterInput) {
  const resolveTid = (tabId?: string) => tabId ?? input.tabId()
  return {
    async fetchDraftComparison(tabId?: string): Promise<EditorAgentDraftComparison | null> {
      const tid = resolveTid(tabId)
      if (tid === input.tabId() && input.onFlushMountedSync) await input.onFlushMountedSync()
      const res = await studioEditorApi.animDraftPreview(tid)
      if (res.kind !== 'ok' || !res.value.hasDraft) return null
      const shots = await tryRenderSnapshots(input, tid, res.value)
      return {
        draftId: res.value.draftId ?? `dr_${Date.now()}`,
        label: res.value.draftLabel ?? 'Anim Draft',
        baseChanged: res.value.baseChanged,
        before: toSnapshotSide(shots?.before),
        after: toSnapshotSide(shots?.after),
        diffs: mapDraftDiffs(res.value)
      }
    },
    async applyDraft(tabId?: string, overwrite?: boolean): Promise<boolean> {
      const tid = resolveTid(tabId)
      if (tid === input.tabId() && input.onApplyDraft) return input.onApplyDraft(overwrite)
      const res = await studioEditorApi.animDraftApply({
        tabId: tid,
        overwrite,
        notifyRenderer: true
      })
      return res.kind === 'ok' && res.value.applied
    },
    async discardDraft(tabId?: string): Promise<boolean> {
      const tid = resolveTid(tabId)
      if (tid === input.tabId() && input.onDiscardDraft) return input.onDiscardDraft()
      const res = await studioEditorApi.animDraftDiscard(tid, true)
      return res.kind === 'ok' && res.value.discarded
    }
  }
}

export function createModelAnimAgentAdapter(input: ModelAnimAdapterInput): EditorAgentAdapter {
  return {
    domain: 'model_anim',
    supportsCheckpoint: true,
    supportsCapture: true,
    supportsDraft: true,
    supportsVisualDiff: true,
    projectId: input.projectId,
    tabId: input.tabId,
    buildContextSummary: () => buildSummary(input),
    mentionItems: () => buildMentions(input),
    diagnostics: () => buildDiagnostics(input),
    selectedNodeInfo() {
      const id = input.selectedNodeIds()[0]
      if (!id) return null
      const node = input.doc()?.nodes[id]
      return node
        ? { path: node.id, name: node.name, type: node.kind }
        : { path: id, name: id, type: 'node' }
    },
    captureCanvas(): EditorAgentAttachment | null {
      const shot = input.getLatestCanvasShot()
      if (!shot) return null
      return {
        id: `img_3d_${Date.now()}`,
        kind: 'image',
        label: input.doc()?.name || 'model_viewport',
        width: shot.width,
        height: shot.height,
        dataUrl: shot.dataUrl,
        base64: shot.base64
      }
    },
    ...createDraftHandlers(input),
    selectNode: (nodeId) => input.onSelectNode(nodeId),
    openFile: (filePath) => input.onOpenFile(filePath),
    revealFile: (filePath) => input.onRevealFile(filePath)
  }
}

export function createRichModelAnimAdapter(opts: {
  readonly props: {
    readonly projectId: string | null
    readonly tabId: string
    readonly activeFilePath: string | null
    readonly projectFiles: readonly ProjectAssetEntry[]
  }
  readonly session: ModelAnimSessionApi
  readonly ctx: UseModelAnimContextReturn
  readonly rigPhysics: UseRigPhysicsReturn
  readonly vp: ReturnType<typeof useModelAnimViewport>
  readonly animLayers: AnimLayersApi
  readonly draft: UseModelAnimDraftReturn
  readonly fallbackAdapter: EditorAgentAdapter
  readonly onOpenFile: (fp: string) => void
  readonly onRevealFile: (fp: string) => void
}): EditorAgentAdapter {
  return createModelAnimAgentAdapter({
    projectId: () => opts.props.projectId,
    tabId: () => opts.props.tabId,
    activeFilePath: () => opts.props.activeFilePath,
    submode: () => opts.session.submode.value,
    doc: () => opts.ctx.effectiveDoc.value,
    canEditModel: () => opts.ctx.canEditModel.value,
    selectedNodeIds: () => opts.vp.tabState.value.selectedNodeIds,
    projectFiles: () => opts.props.projectFiles,
    dirty: () => opts.ctx.dirty.value,
    mountedAnimPath: () => opts.ctx.mountedAnim.targetRelativePath.value,
    clips: () => opts.ctx.effectiveClips.value,
    activeClipId: () => opts.vp.tabState.value.timeline.clipId,
    currentTime: () => opts.vp.tabState.value.timeline.currentTime,
    fps: () => opts.vp.tabState.value.timeline.fps,
    rigMeta: () => opts.rigPhysics.effectiveRenderMeta.value ?? opts.rigPhysics.baseRigMeta.value,
    bendConfig: () => opts.rigPhysics.bendConfig.value,
    stanceBasePose: () => opts.rigPhysics.stanceBasePose.value,
    attachmentsCount: () => opts.ctx.rigAttachments.attachments.value.length,
    combatFramesByClip: () => opts.animLayers.combatFramesByClip.value,
    hasDraft: () => opts.draft.hasDraft.value,
    onFlushMountedSync: () => opts.ctx.mountedAnim.flushSyncToMain(),
    onApplyDraft: (ow) => opts.draft.applyDraft(ow),
    onDiscardDraft: () => opts.draft.discardDraft(),
    renderDraftSnapshots: (cmp) => opts.draft.renderLiveVsDraftSnapshots(cmp),
    getLatestCanvasShot: () => {
      const att = opts.fallbackAdapter.captureCanvas?.()
      return att?.kind === 'image' ? att : null
    },
    onSelectNode: (id) => opts.fallbackAdapter.selectNode?.(id) ?? false,
    onOpenFile: opts.onOpenFile,
    onRevealFile: opts.onRevealFile
  })
}

export async function openModelAnimAgent(opts: {
  readonly ctx: { readonly hasModel: { readonly value: boolean } }
  readonly session: { readonly submode: { readonly value: EditorSubmode } }
  readonly activeFilePath: string | null
  readonly handleSendShotToAgent: () => Promise<void>
  readonly sendToAgent: (att: EditorAgentAttachment) => void
}): Promise<void> {
  if (opts.ctx.hasModel.value && opts.session.submode.value !== 'texture_inspector') {
    await opts.handleSendShotToAgent()
    return
  }
  const fp = opts.activeFilePath ?? 'model_anim'
  opts.sendToAgent({
    id: `file_${Date.now()}`,
    kind: 'file',
    label: fp.split(/[/\\]/).at(-1) ?? fp,
    relativePath: fp
  })
}
