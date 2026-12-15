/** 3D 视口离屏动画录制（GIF/APNG）与二进制下载辅助。 */
import type {
  AnimationBlendLayer,
  AnimationClip,
  ModelFormatProfile,
  SceneDocument,
  StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import { crc32 } from '@workbench/shared'
import type * as THREE from 'three'
import type { Ref } from 'vue'
import { recordAnimationMedia } from '../../rendering'
import type { PerTab3DState, RecordFormat } from '../../rendering/types'
import type { ViewportSlotRect } from '../../viewport'
import { buildRuntimePasses, hideRuntimeHelpers } from './viewport-render-passes'
import type { ViewportRuntimeContext } from './viewport-scene-runtime'

interface MediaExportLocalState {
  readonly tabState: Ref<PerTab3DState>
  readonly w: Ref<number>
  readonly h: Ref<number>
  readonly activeViewportIndex: Ref<number>
  readonly previewClips: Ref<readonly AnimationClip[] | null>
  readonly recording: Ref<boolean>
  readonly molangVars: Ref<Record<string, number>>
  readonly slots: Ref<readonly ViewportSlotRect[]>
  readonly playbackTime?: Ref<number>
}

interface MediaExportOpts {
  readonly doc: Ref<SceneDocument | null>
  readonly profile: Ref<ModelFormatProfile | null>
  readonly clips: Ref<readonly AnimationClip[]>
  readonly host: { getRenderer(): THREE.WebGLRenderer | null }
  readonly extensions?: {
    readonly numericMolangVars?: Ref<Readonly<Record<string, number>>>
    readonly stanceBasePose?: Ref<StanceBasePoseConfig>
  }
}

export interface MediaExportCallbacks {
  readonly ls: MediaExportLocalState
  readonly format: RecordFormat
  readonly resolveBlendLayers: (ctx: {
    readonly clips: readonly AnimationClip[]
    readonly clipId: string | null
    readonly timeSec: number
  }) => readonly AnimationBlendLayer[] | undefined
  readonly applyAtTime: (ctx: {
    readonly clips: readonly AnimationClip[]
    readonly clipId: string | null
    readonly timeSec: number
    readonly vars: Readonly<Record<string, number>>
    readonly doc?: SceneDocument
    readonly profile?: ModelFormatProfile
    readonly layers?: readonly AnimationBlendLayer[]
    readonly stanceBasePose?: StanceBasePoseConfig
  }) => void
}

export function downloadBinaryFile(bytes: Uint8Array, fileName: string, mime: string): void {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const url = URL.createObjectURL(new Blob([copy.buffer], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function buildRecordSpec(input: {
  readonly ls: MediaExportLocalState
  readonly clips: readonly AnimationClip[]
  readonly docName: string | undefined
  readonly format: RecordFormat
}) {
  const tl = input.ls.tabState.value.timeline
  const clip = input.clips.find((c) => c.id === tl.clipId) ?? input.clips[0]
  const fps = tl.fps || 20
  const duration = Math.max(0.2, Math.min(8, clip?.length || tl.duration || 1.5))
  const ext = input.format === 'gif' ? 'gif' : 'png'
  return {
    clipId: tl.clipId,
    fps,
    duration,
    fileName: `${clip?.name || input.docName || 'animation'}.${ext}`,
    mime: input.format === 'gif' ? 'image/gif' : 'image/png'
  }
}

function buildRecordingSlots(
  ls: MediaExportLocalState,
  recW: number,
  recH: number
): readonly ViewportSlotRect[] {
  const scaleX = recW / Math.max(1, ls.w.value)
  const scaleY = recH / Math.max(1, ls.h.value)
  return ls.slots.value.map((s) => {
    const w = Math.max(1, s.width * scaleX)
    const h = Math.max(1, s.height * scaleY)
    return { ...s, x: s.x * scaleX, y: s.y * scaleY, width: w, height: h, aspect: w / h }
  })
}

function createExportFrameEvaluator(
  opts: MediaExportOpts,
  ctx: { readonly cb: MediaExportCallbacks; readonly activeClips: readonly AnimationClip[] }
) {
  const { ls } = ctx.cb
  return (t: number, clipId: string | null) => {
    const extVars = opts.extensions?.numericMolangVars?.value
    const vars = extVars ? { ...extVars, ...ls.molangVars.value } : ls.molangVars.value
    const layers = ctx.cb.resolveBlendLayers({ clips: ctx.activeClips, clipId, timeSec: t })
    ctx.cb.applyAtTime({
      clips: ctx.activeClips,
      clipId,
      timeSec: t,
      vars,
      doc: opts.doc.value ?? undefined,
      profile: opts.profile.value ?? undefined,
      layers,
      stanceBasePose: opts.extensions?.stanceBasePose?.value
    })
  }
}

/** 离屏渲染并导出 GIF/APNG 动画，在 finally 中恢复实时姿态与物理虚影可见性。 */
export async function runMediaExport(
  rt: ViewportRuntimeContext,
  opts: MediaExportOpts,
  cb: MediaExportCallbacks
): Promise<string | null> {
  const { ls, format } = cb
  const renderer = opts.host.getRenderer()
  if (!renderer || ls.recording.value) return null
  ls.recording.value = true
  const restoreHelpers = hideRuntimeHelpers(rt)
  const prevPhysicsGhostVisible = rt.overlayRuntime.physicsGhost.root.visible
  rt.overlayRuntime.physicsGhost.root.visible = false
  const tlSnapshot = ls.tabState.value.timeline
  const activeClips = ls.previewClips.value ?? opts.clips.value
  const [recW, recH] = [
    Math.min(720, Math.max(1, ls.w.value)),
    Math.min(540, Math.max(1, ls.h.value))
  ]
  const recSlots = buildRecordingSlots(ls, recW, recH)
  const evalAtTime = createExportFrameEvaluator(opts, { cb, activeClips })
  try {
    const spec = buildRecordSpec({ ls, clips: activeClips, docName: opts.doc.value?.name, format })
    const res = await recordAnimationMedia(
      {
        renderer,
        width: recW,
        height: recH,
        crc32,
        stepFrame: (t) => {
          evalAtTime(t, spec.clipId)
          return buildRuntimePasses(rt, {
            st: ls.tabState.value,
            slots: recSlots,
            width: recW,
            height: recH,
            hideHelpers: true,
            activeViewportIndex: ls.activeViewportIndex.value
          })
        }
      },
      { format, fps: spec.fps, duration: spec.duration, transparentBackground: true }
    )
    downloadBinaryFile(res.bytes, spec.fileName, spec.mime)
    return spec.fileName
  } finally {
    // 导出结束或异常后恢复实时播放头姿态与物理虚影可见性
    evalAtTime(ls.playbackTime?.value ?? tlSnapshot.currentTime, tlSnapshot.clipId)
    rt.overlayRuntime.physicsGhost.root.visible = prevPhysicsGhostVisible
    restoreHelpers()
    rt.requestRender()
    ls.recording.value = false
  }
}
