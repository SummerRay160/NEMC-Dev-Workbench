/** 3D 视口离屏截图、APNG/GIF 录制及目标格式导出适配。 */
import type { RecordFormat } from '../../rendering/types'
import {
  collectClipExportDiagnostics,
  prepareClipForTargetExport,
  type ClipExportTarget
} from '../timeline/export-flat-bake'
import { downloadBinaryFile, runMediaExport } from '../viewport-runtime/viewport-media-export'
import { buildRuntimePasses, hideRuntimeHelpers } from '../viewport-runtime/viewport-render-passes'
import type { ViewportRuntimeContext } from '../viewport-runtime/viewport-scene-runtime'
import {
  applyAnimationAtTime,
  createEvalMemo,
  resolveExportBlendLayers,
  resolveMemoClipDataEpoch,
  type ViewportLocalState,
  type ViewportOpts
} from './viewport-eval-memo'

export {
  createEvalMemo,
  resolveExportBlendLayers,
  resolveMemoClipDataEpoch,
  type ViewportLocalState,
  type ViewportOpts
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
