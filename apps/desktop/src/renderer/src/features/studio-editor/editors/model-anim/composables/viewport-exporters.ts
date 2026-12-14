/** 3D 视口离屏截图、APNG/GIF 录制导出器，及视口选项/求值缓存契约。 */
import type { Ref } from 'vue'
import type {
  AnimationBlendLayer,
  AnimationClip,
  ModelFormatProfile,
  RigPhysicsMeta,
  SceneDocument,
  SceneNode,
  SingleSegmentBendConfig,
  StanceBasePoseConfig,
  Vec3
} from '@workbench/mc-model-anim-engine'
import type * as THREE from 'three'
import type { EditorSubmode } from '../../../../../../../shared/dto/studio-editor'
import type { MannequinVariant } from '../display'
import type { ExtendedWebGLRendererHost } from '../rendering'
import type { PerTab3DState, RecordFormat } from '../rendering/types'
import type { TimelineWorkspaceMode } from '../timeline/timeline-ops'
import type {
  IkRigOverlayConfig,
  MotionTrailOverlayConfig,
  OnionSkinOverlayConfig,
  ViewportSlotRect
} from '../viewport'
import {
  applyEvaluatedPosesToGraph,
  evaluateComposedAnimPoses,
  type EvaluatedBonePose
} from './animation-pose-eval'
import type { AttachmentEntry } from './display-scene-builder'
import {
  collectClipExportDiagnostics,
  prepareClipForTargetExport,
  type ClipExportTarget
} from './export-flat-bake'
import type { MovingGroundConfig } from './use-controller-preview'
import type { MarqueeOverlayBox } from './viewport-pointer-controller'
import {
  buildRuntimePasses,
  hideRuntimeHelpers,
  type ViewportRuntimeContext
} from './viewport-scene-runtime'
import { downloadBinaryFile, runMediaExport } from './viewport-media-export'

interface ViewportAnimExtensions {
  readonly trailConfig?: Ref<MotionTrailOverlayConfig>
  readonly onionConfig?: Ref<OnionSkinOverlayConfig>
  readonly unlockTrailPosition?: Ref<boolean>
  readonly movingGround?: Ref<MovingGroundConfig>
  readonly timelineMode?: Ref<TimelineWorkspaceMode>
  readonly numericMolangVars?: Ref<Readonly<Record<string, number>>>
  readonly controllerActiveLayers?: Ref<readonly AnimationBlendLayer[]>
  readonly additiveLayersKey?: Ref<readonly unknown[]>
  readonly resolveAdditiveLayers?: (
    baseClip: AnimationClip,
    allClips: readonly AnimationClip[],
    timeSec: number
  ) => readonly AnimationBlendLayer[]
  readonly stepControllerTick?: (dtSec: number, playing: boolean) => void
  readonly onSuggestUnlockPosition?: (boneName: string) => void
  readonly rigMeta?: Ref<RigPhysicsMeta | null>
  readonly stanceBasePose?: Ref<StanceBasePoseConfig>
  readonly ikConfig?: Ref<IkRigOverlayConfig>
  readonly ikFbikMode?: Ref<boolean>
  readonly ikTorsoFollow?: Ref<boolean>
  readonly ikTorsoFollowStiffness?: Ref<number>
  readonly ikHeadLookAt?: Ref<boolean>
  readonly ikPinnedChainIds?: Ref<ReadonlySet<string>>
  readonly ikClampedBones?: Ref<ReadonlySet<string>>
  readonly ikActiveHandleKey?: Ref<string | null>
  readonly onSetIkActiveHandle?: (key: string | null) => void
  readonly onSetIkClampedBones?: (bones: ReadonlySet<string>) => void
  readonly onPreviewPoleVector?: (chainId: string, poleVector: Vec3) => void
  readonly onCommitPoleVector?: (chainId: string, poleVector: Vec3) => void
  readonly bendConfig?: Ref<SingleSegmentBendConfig>
}

export interface ViewportOpts {
  readonly host: ExtendedWebGLRendererHost
  readonly tabId: Ref<string>
  readonly projectId: Ref<string | null>
  readonly submode: Ref<EditorSubmode>
  readonly doc: Ref<SceneDocument | null>
  readonly sourceDoc?: Ref<SceneDocument | null>
  readonly profile: Ref<ModelFormatProfile | null>
  readonly clips: Ref<readonly AnimationClip[]>
  readonly threeTextures: ReadonlyMap<string, THREE.Texture>
  readonly pixelDataMap: ReadonlyMap<
    string,
    { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
  >
  readonly textureVersion: Ref<number>
  readonly attachments?: Ref<readonly AttachmentEntry[]>
  readonly canEditModel?: () => boolean
  readonly onCommitDoc: (nextDoc: SceneDocument, selectedPath?: string | null) => Promise<void>
  readonly onCommitClips: (nextClips: readonly AnimationClip[]) => Promise<void>
  readonly extensions?: ViewportAnimExtensions
}

export interface ViewportLocalState {
  readonly tabState: Ref<PerTab3DState>
  readonly w: Ref<number>
  readonly h: Ref<number>
  readonly activeViewportIndex: Ref<number>
  readonly boxSelectActive: Ref<boolean>
  readonly previewNodeMap: Ref<Readonly<Record<string, SceneNode>> | null>
  readonly previewClips: Ref<readonly AnimationClip[] | null>
  readonly trackedTrailCount: Ref<number>
  readonly contextLost: Ref<boolean>
  readonly recording: Ref<boolean>
  readonly marqueeBox: Ref<MarqueeOverlayBox | null>
  readonly molangVars: Ref<Record<string, number>>
  readonly mannequinVariant: Ref<MannequinVariant>
  readonly attachments: Ref<readonly AttachmentEntry[]>
  readonly vanillaSkin: Ref<THREE.Texture | null>
  readonly slots: Ref<readonly ViewportSlotRect[]>
  readonly playbackTime?: Ref<number>
  readonly updateTabState: (patch: Partial<PerTab3DState>) => void
}

export function resolveExportBlendLayers(
  opts: ViewportOpts,
  ctx: {
    readonly clips: readonly AnimationClip[]
    readonly clipId: string | null
    readonly timeSec: number
  }
): readonly AnimationBlendLayer[] | undefined {
  if (opts.extensions?.timelineMode?.value === 'controller') {
    const ctrlLayers = opts.extensions.controllerActiveLayers?.value
    if (ctrlLayers && ctrlLayers.length > 0) return ctrlLayers
  }
  const baseClip = ctx.clips.find((c) => c.id === ctx.clipId) ?? ctx.clips[0]
  if (!baseClip || !opts.extensions?.resolveAdditiveLayers) return undefined
  const layers = opts.extensions.resolveAdditiveLayers(baseClip, ctx.clips, ctx.timeSec)
  return layers.length > 0 ? layers : undefined
}

export interface EvalMemoState {
  extVars: Readonly<Record<string, number>> | undefined
  localVars: Readonly<Record<string, number>> | undefined
  mergedVars: Readonly<Record<string, number>>
  timelineMode: TimelineWorkspaceMode | undefined
  ctrlLayers: readonly AnimationBlendLayer[] | undefined
  addKey: readonly unknown[] | undefined
  clips: readonly AnimationClip[] | undefined
  clipId: string | null
  timeSec: number
  layers: readonly AnimationBlendLayer[] | undefined
  clipDataEpoch: number
  clipDoc: SceneDocument | null | undefined
  clipList: readonly AnimationClip[] | undefined
  clipIdForEpoch: string | null
  clipVars: Readonly<Record<string, number>> | undefined
  clipLayers: readonly AnimationBlendLayer[] | undefined
  clipStance: StanceBasePoseConfig | undefined
  clipRigMeta: RigPhysicsMeta | null | undefined
}

export function createEvalMemo(): EvalMemoState {
  return {
    extVars: undefined,
    localVars: undefined,
    mergedVars: {},
    timelineMode: undefined,
    ctrlLayers: undefined,
    addKey: undefined,
    clips: undefined,
    clipId: null,
    timeSec: Number.NaN,
    layers: undefined,
    clipDataEpoch: 0,
    clipDoc: undefined,
    clipList: undefined,
    clipIdForEpoch: null,
    clipVars: undefined,
    clipLayers: undefined,
    clipStance: undefined,
    clipRigMeta: undefined
  }
}

function areStringSetsEqual(a?: ReadonlySet<string>, b?: ReadonlySet<string>): boolean {
  if (a === b) return true
  if (!a || !b || a.size !== b.size) return false
  for (const v of a) if (!b.has(v)) return false
  return true
}

function isSingleLayerSame(x?: AnimationBlendLayer, y?: AnimationBlendLayer): boolean {
  if (!x || !y) return false
  return (
    x.clip === y.clip &&
    x.weight === y.weight &&
    Boolean(x.override) === Boolean(y.override) &&
    Boolean(x.additive) === Boolean(y.additive) &&
    areStringSetsEqual(x.maskBones, y.maskBones)
  )
}

function areLayersSameForClipData(
  a?: readonly AnimationBlendLayer[],
  b?: readonly AnimationBlendLayer[]
): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (!isSingleLayerSame(a[i], b[i])) return false
  return true
}

export function resolveMemoClipDataEpoch(
  memo: EvalMemoState,
  ctx: {
    readonly doc: SceneDocument | null
    readonly clips: readonly AnimationClip[]
    readonly clipId: string | null
    readonly vars: Readonly<Record<string, number>>
    readonly layers: readonly AnimationBlendLayer[] | undefined
    readonly stanceBasePose: StanceBasePoseConfig | undefined
    readonly rigMeta: RigPhysicsMeta | null | undefined
  }
): number {
  const unchanged =
    memo.clipDoc === ctx.doc &&
    memo.clipList === ctx.clips &&
    memo.clipIdForEpoch === ctx.clipId &&
    memo.clipVars === ctx.vars &&
    areLayersSameForClipData(memo.clipLayers, ctx.layers) &&
    memo.clipStance === ctx.stanceBasePose &&
    memo.clipRigMeta === ctx.rigMeta
  if (unchanged) return memo.clipDataEpoch
  memo.clipDoc = ctx.doc
  memo.clipList = ctx.clips
  memo.clipIdForEpoch = ctx.clipId
  memo.clipVars = ctx.vars
  memo.clipLayers = ctx.layers
  memo.clipStance = ctx.stanceBasePose
  memo.clipRigMeta = ctx.rigMeta
  memo.clipDataEpoch += 1
  return memo.clipDataEpoch
}

export function resolveMemoVars(
  memo: EvalMemoState,
  opts: ViewportOpts,
  ls: ViewportLocalState
): Readonly<Record<string, number>> {
  const ext = opts.extensions?.numericMolangVars?.value
  const loc = ls.molangVars.value
  if (memo.extVars === ext && memo.localVars === loc) return memo.mergedVars
  memo.extVars = ext
  memo.localVars = loc
  if (!ext) memo.mergedVars = loc
  else if (Object.keys(loc).length === 0) memo.mergedVars = ext
  else memo.mergedVars = { ...ext, ...loc }
  return memo.mergedVars
}

function isMemoLayerHit(
  memo: EvalMemoState,
  opts: ViewportOpts,
  ctx: {
    readonly clips: readonly AnimationClip[]
    readonly clipId: string | null
    readonly timeSec: number
  }
): boolean {
  const ext = opts.extensions
  return (
    memo.timelineMode === ext?.timelineMode?.value &&
    memo.ctrlLayers === ext?.controllerActiveLayers?.value &&
    memo.addKey === ext?.additiveLayersKey?.value &&
    memo.clips === ctx.clips &&
    memo.clipId === ctx.clipId &&
    memo.timeSec === ctx.timeSec
  )
}

export function resolveMemoLayers(
  memo: EvalMemoState,
  opts: ViewportOpts,
  ctx: {
    readonly clips: readonly AnimationClip[]
    readonly clipId: string | null
    readonly timeSec: number
  }
): readonly AnimationBlendLayer[] | undefined {
  if (isMemoLayerHit(memo, opts, ctx)) return memo.layers
  const ext = opts.extensions
  memo.timelineMode = ext?.timelineMode?.value
  memo.ctrlLayers = ext?.controllerActiveLayers?.value
  memo.addKey = ext?.additiveLayersKey?.value
  memo.clips = ctx.clips
  memo.clipId = ctx.clipId
  memo.timeSec = ctx.timeSec
  memo.layers = resolveExportBlendLayers(opts, ctx)
  return memo.layers
}

function applyPosesToGraphs(
  rt: ViewportRuntimeContext,
  poses: ReadonlyMap<string, EvaluatedBonePose>
): void {
  if (rt.graph) applyEvaluatedPosesToGraph(rt.graph, poses)
  if (rt.fpGraph) applyEvaluatedPosesToGraph(rt.fpGraph, poses)
  rt.poseEpoch += 1
}

export function applyAnimationAtTime(
  rt: ViewportRuntimeContext,
  opts: {
    readonly clips: readonly AnimationClip[]
    readonly clipId: string | null
    readonly timeSec: number
    readonly vars: Readonly<Record<string, number>>
    readonly doc?: SceneDocument
    readonly profile?: ModelFormatProfile
    readonly layers?: readonly AnimationBlendLayer[]
    readonly stanceBasePose?: StanceBasePoseConfig
  }
): void {
  if (!rt.graph && !rt.fpGraph) return
  const clip = opts.clips.find((c) => c.id === opts.clipId) ?? opts.clips[0] ?? null
  if (!opts.layers?.length && !clip && !opts.stanceBasePose?.enabled) {
    applyPosesToGraphs(rt, new Map())
    return
  }
  applyPosesToGraphs(
    rt,
    evaluateComposedAnimPoses({
      clip,
      timeSec: opts.timeSec,
      vars: opts.vars,
      doc: opts.doc,
      profile: opts.profile,
      layers: opts.layers,
      stanceBasePose: opts.stanceBasePose
    })
  )
}

function resolveActiveViewportClip(opts: ViewportOpts, ls: ViewportLocalState) {
  const active = ls.previewClips.value ?? opts.clips.value
  return active.find((c) => c.id === ls.tabState.value.timeline.clipId) ?? active[0] ?? null
}

function runTargetClipExport(opts: ViewportOpts, ls: ViewportLocalState, target: ClipExportTarget) {
  const clip = resolveActiveViewportClip(opts, ls)
  if (!clip) return null
  return prepareClipForTargetExport(clip, {
    target,
    sourceDoc: opts.sourceDoc?.value ?? opts.doc.value,
    profile: opts.profile.value,
    stanceBasePose: opts.extensions?.stanceBasePose?.value
  })
}

export function createViewportExporters(
  rt: ViewportRuntimeContext,
  opts: ViewportOpts,
  ls: ViewportLocalState
) {
  const passesForShot = () =>
    buildRuntimePasses(rt, {
      st: ls.tabState.value,
      slots: ls.slots.value,
      width: ls.w.value,
      height: ls.h.value,
      hideHelpers: true,
      activeViewportIndex: ls.activeViewportIndex.value
    })
  const capturePngBytes = async (scale: 1 | 2 = 1) => {
    const restoreHelpers = hideRuntimeHelpers(rt)
    try {
      return await opts.host.captureOffscreenPng(passesForShot(), {
        scale,
        transparentBackground: true,
        hideGrid: true,
        hideGizmo: true,
        viewportIndex: ls.activeViewportIndex.value
      })
    } finally {
      restoreHelpers()
    }
  }
  const exportScreenshot = async (scale: 1 | 2 = 1): Promise<string | null> => {
    const bytes = await capturePngBytes(scale)
    if (!bytes) return null
    const fileName = `${opts.doc.value?.name || 'model'}_${scale}x.png`
    downloadBinaryFile(bytes, fileName, 'image/png')
    return fileName
  }
  return {
    capturePngBytes,
    exportScreenshot,
    exportRecording: (format: RecordFormat) =>
      runMediaExport(rt, opts, {
        ls,
        format,
        resolveBlendLayers: (ctx) => resolveExportBlendLayers(opts, ctx),
        applyAtTime: (ctx) => applyAnimationAtTime(rt, ctx)
      }),
    exportClipForTarget: (target: ClipExportTarget) => runTargetClipExport(opts, ls, target),
    diagnoseClipForTarget: (target: ClipExportTarget) => {
      const clip = resolveActiveViewportClip(opts, ls)
      return clip
        ? collectClipExportDiagnostics(clip, target, opts.sourceDoc?.value ?? opts.doc.value)
        : []
    }
  }
}
