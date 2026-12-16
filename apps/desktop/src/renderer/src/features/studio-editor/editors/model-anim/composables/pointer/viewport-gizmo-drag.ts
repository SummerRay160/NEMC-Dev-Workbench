/** 3D 视口 Gizmo 拖拽瞬态预览、取消复位与关键帧/节点提交辅助。 */
import type { AnimationBlendLayer, AnimationClip } from '@workbench/mc-model-anim-engine'
import { bumpGraphPoseEpoch, syncGizmoTargetToObject } from '../viewport-eval/viewport-dqs-sync'
import {
  applyAnimationGizmoKeyframe,
  applyAnimationPreviewToGraph,
  applyGizmoDragToDocument,
  applyPreviewNodesToGraph,
  resolveTargetBoneForAnimation,
  restoreNodesInGraph,
  type GizmoDragPayload
} from '../viewport-eval/gizmo-node-apply'
import {
  applyAnimationAtTime,
  resolveExportBlendLayers,
  type ViewportLocalState,
  type ViewportOpts
} from '../viewport-eval/viewport-eval-memo'
import {
  syncGizmoState,
  type ViewportRuntimeContext
} from '../viewport-runtime/viewport-scene-runtime'

export interface ActiveAnimPreview {
  readonly drag: GizmoDragPayload
  readonly boneId: string
}

export interface DragHostBundle {
  readonly rt: ViewportRuntimeContext
  readonly opts: ViewportOpts
  readonly ls: ViewportLocalState
  readonly animRef: { value: ActiveAnimPreview | null }
}

export function resolveDragVars(
  opts: ViewportOpts,
  ls: ViewportLocalState
): Readonly<Record<string, number>> {
  const ext = opts.extensions?.numericMolangVars?.value
  return ext ? { ...ext, ...ls.molangVars.value } : ls.molangVars.value
}

export function previewAnimBoneOnGraph(ctx: {
  readonly rt: ViewportRuntimeContext
  readonly vpOpts: ViewportOpts
  readonly bone: Parameters<typeof applyAnimationPreviewToGraph>[0]['bone']
  readonly activeClips: readonly AnimationClip[]
  readonly clipId: string | null
  readonly timeSec: number
  readonly vars: Readonly<Record<string, number>>
  readonly drag: GizmoDragPayload
  readonly layers?: readonly AnimationBlendLayer[]
}): void {
  const doc = ctx.vpOpts.doc.value
  if (!ctx.rt.graph || !doc) return
  const clip = ctx.activeClips.find((c) => c.id === ctx.clipId) ?? ctx.activeClips[0] ?? null
  const layers =
    ctx.layers ??
    resolveExportBlendLayers(ctx.vpOpts, {
      clips: ctx.activeClips,
      clipId: ctx.clipId,
      timeSec: ctx.timeSec
    })
  applyAnimationPreviewToGraph({
    graph: ctx.rt.graph,
    bone: ctx.bone,
    clip,
    timeSec: ctx.timeSec,
    vars: ctx.vars,
    drag: ctx.drag,
    doc,
    profile: ctx.vpOpts.profile.value ?? undefined,
    layers,
    stanceBasePose: ctx.vpOpts.extensions?.stanceBasePose?.value
  })
}

export function handleAnimationPreview(
  b: DragHostBundle,
  drag: GizmoDragPayload
): ActiveAnimPreview | null {
  const doc = b.opts.doc.value
  if (!doc || !b.rt.graph) return null
  const bone = resolveTargetBoneForAnimation(doc, b.ls.tabState.value.selectedNodeIds)
  if (!bone) return null
  const activeClips = b.ls.previewClips.value ?? b.opts.clips.value
  previewAnimBoneOnGraph({
    rt: b.rt,
    vpOpts: b.opts,
    bone,
    activeClips,
    clipId: b.ls.tabState.value.timeline.clipId,
    timeSec: b.ls.playbackTime?.value ?? b.ls.tabState.value.timeline.currentTime,
    vars: resolveDragVars(b.opts, b.ls),
    drag
  })
  const parentObj = bone.parentId ? b.rt.graph.nodeObjects.get(bone.parentId) : undefined
  b.rt.graph.dqsController?.syncPoses()
  bumpGraphPoseEpoch(b.rt.graph)
  syncGizmoTargetToObject(b.rt.gizmo, b.rt.graph.nodeObjects.get(bone.id), parentObj)
  b.rt.requestRender()
  return { drag, boneId: bone.id }
}

export function handleModelPreview(
  b: DragHostBundle,
  ctx: { readonly drag: GizmoDragPayload; readonly symmetric: boolean }
): void {
  const doc = b.opts.doc.value
  if (!doc || !b.rt.graph) return
  const sel = b.ls.tabState.value.selectedNodeIds
  const nextDoc = applyGizmoDragToDocument(doc, sel, {
    drag: ctx.drag,
    symmetric: ctx.symmetric
  })
  b.ls.previewNodeMap.value = nextDoc.nodes
  applyPreviewNodesToGraph({
    graph: b.rt.graph,
    baseDoc: doc,
    previewNodes: nextDoc.nodes,
    ids: sel,
    profile: b.opts.profile.value
  })
  const firstId = sel[0]
  const pId = firstId ? nextDoc.nodes[firstId]?.parentId : undefined
  if (firstId) {
    syncGizmoTargetToObject(
      b.rt.gizmo,
      b.rt.graph.nodeObjects.get(firstId),
      pId ? b.rt.graph.nodeObjects.get(pId) : undefined
    )
  }
  b.rt.requestRender()
}

export function cancelDragSession(b: DragHostBundle): void {
  b.animRef.value = null
  b.ls.previewNodeMap.value = null
  b.ls.previewClips.value = null
  const d = b.opts.doc.value
  if (d && b.rt.graph) {
    const activeClips = b.opts.clips.value
    const timeSec = b.ls.playbackTime?.value ?? b.ls.tabState.value.timeline.currentTime
    const clipId = b.ls.tabState.value.timeline.clipId
    restoreNodesInGraph(b.rt.graph, d, {
      ids: b.ls.tabState.value.selectedNodeIds,
      profile: b.opts.profile.value
    })
    applyAnimationAtTime(b.rt, {
      clips: activeClips,
      clipId,
      timeSec,
      vars: resolveDragVars(b.opts, b.ls),
      doc: d,
      profile: b.opts.profile.value ?? undefined,
      layers: resolveExportBlendLayers(b.opts, { clips: activeClips, clipId, timeSec }),
      stanceBasePose: b.opts.extensions?.stanceBasePose?.value
    })
  }
  syncGizmoState(b.rt, b.ls.tabState.value, b.opts.doc.value)
  b.rt.requestRender()
}

function commitAnimGizmoDrag(
  b: DragHostBundle,
  ctx: {
    readonly doc: NonNullable<ViewportOpts['doc']['value']>
    readonly sel: readonly string[]
    readonly drag: GizmoDragPayload
  }
): void {
  const bone = resolveTargetBoneForAnimation(ctx.doc, ctx.sel)
  if (!bone) return
  const activeClips = b.ls.previewClips.value ?? b.opts.clips.value
  const clipId = b.ls.tabState.value.timeline.clipId
  const timeSec = b.ls.playbackTime?.value ?? b.ls.tabState.value.timeline.currentTime
  const nextClips = applyAnimationGizmoKeyframe({
    clips: activeClips,
    clipId,
    bone,
    timeSec,
    vars: resolveDragVars(b.opts, b.ls),
    drag: ctx.drag,
    doc: ctx.doc,
    profile: b.opts.profile.value ?? undefined,
    layers: resolveExportBlendLayers(b.opts, { clips: activeClips, clipId, timeSec }),
    stanceBasePose: b.opts.extensions?.stanceBasePose?.value
  })
  if (nextClips) void b.opts.onCommitClips(nextClips)
}

export function commitDragSession(
  b: DragHostBundle,
  ctx: { readonly drag: GizmoDragPayload; readonly symmetric: boolean }
): void {
  b.animRef.value = null
  b.ls.previewNodeMap.value = null
  const d = b.opts.doc.value
  if (!d) return
  const sel = b.ls.tabState.value.selectedNodeIds
  if (b.opts.submode.value === 'animation') {
    commitAnimGizmoDrag(b, { doc: d, sel, drag: ctx.drag })
    return
  }
  if (b.opts.canEditModel && !b.opts.canEditModel()) return
  const next = applyGizmoDragToDocument(d, sel, { drag: ctx.drag, symmetric: ctx.symmetric })
  if (next !== d) void b.opts.onCommitDoc(next, sel[0] ?? null)
}
