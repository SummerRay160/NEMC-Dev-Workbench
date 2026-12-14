/** 跨平台动作导出平级烘焙与兼容性诊断适配层：对接原版 6 骨 Bedrock、Java PAL 与 GeckoLib 4。 */
import {
  bakeHierarchicalClipToFlatSixBone,
  diagnoseClipExportCompatibility,
  encodeBedrockAnimation,
  encodeGeckoLib4Animation,
  encodePlayerAnimator,
  getFormatProfile,
  type AnimationClip,
  type EulerOrder,
  type ModelFormatProfile,
  type SceneDiagnostic,
  type SceneDocument,
  type StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'

export type ClipExportTarget = 'bedrock_6' | 'pal' | 'geckolib4'

export interface ClipTargetExportOptions {
  readonly target: ClipExportTarget
  readonly sourceDoc?: SceneDocument | null
  readonly profile?: ModelFormatProfile | null
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly bakeHierarchyToFlat?: boolean
  readonly isolateFirstPersonArms?: boolean
  readonly sampleFps?: number
  readonly tickRate?: number
  readonly mapForearmShinToBend?: boolean
}

export interface ClipTargetExportResult {
  readonly target: ClipExportTarget
  readonly text: string
  readonly clip: AnimationClip
  readonly diagnostics: readonly SceneDiagnostic[]
}

function dedupeDiagnostics(list: readonly SceneDiagnostic[]): readonly SceneDiagnostic[] {
  const seen = new Set<string>()
  const out: SceneDiagnostic[] = []
  for (const d of list) {
    const key = `${d.severity}:${d.code}:${d.path ?? ''}:${d.message}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(d)
  }
  return out
}

function resolveEulerOrder(opts: ClipTargetExportOptions): EulerOrder {
  if (opts.profile?.eulerOrder) return opts.profile.eulerOrder
  return opts.sourceDoc ? getFormatProfile(opts.sourceDoc.formatId).eulerOrder : 'ZYX'
}

const EXPORT_DIAG_I18N_KEYS: Readonly<Record<string, string>> = {
  flat_bake_torso_step_diff: 'exportWarnFlatTorsoStepDiff',
  geckolib_uv_rotation_unsupported: 'exportWarnGeckolibUvRotation',
  geckolib_display_slots_not_in_geo: 'exportWarnGeckolibDisplaySlots'
}

const MULTI_TORSO_BONES = new Set(['waist', 'chest', 'spine'])

function hasMultiSegmentTorsoBendTrack(clip: AnimationClip): boolean {
  return clip.tracks.some((tr) => {
    if (tr.channel !== 'rotation' || !MULTI_TORSO_BONES.has(tr.boneName.toLowerCase())) return false
    return tr.keyframes.some((kf) => {
      const v = kf.dataPoints[0]?.pre ?? kf.dataPoints[0]?.post
      if (!v) return false
      return v.some((n) => typeof n !== 'number' || Math.abs(n) > 1e-4)
    })
  })
}

function appendFlatTorsoStepWarningIfNeeded(
  clip: AnimationClip,
  diagnostics: readonly SceneDiagnostic[]
): readonly SceneDiagnostic[] {
  if (diagnostics.some((d) => d.code === 'flat_bake_torso_step_diff')) return diagnostics
  if (!hasMultiSegmentTorsoBendTrack(clip)) return diagnostics
  return dedupeDiagnostics([
    ...diagnostics,
    {
      severity: 'warning',
      code: 'flat_bake_torso_step_diff',
      message:
        '当前动画含分段躯干弯折，平级 6 骨烘焙合并腰胸为单骨 body 时约存在 3.1 像素腰胯阶梯近似差异。'
    }
  ])
}

/** 将导出诊断码解析为本地化提示文本（覆盖平级腰胯错位与 GeckoLib4 几何告警）。 */
export function resolveExportDiagnosticMessage(
  diag: SceneDiagnostic,
  tr: (key: string) => string
): string {
  const key = EXPORT_DIAG_I18N_KEYS[diag.code]
  return key ? tr(key) : diag.message
}

/** 收集目标导出格式在片段轨道、欧拉跳变、虚拟弯折与第一人称手臂位移上的兼容性诊断。 */
export function collectClipExportDiagnostics(
  clip: AnimationClip,
  target: ClipExportTarget,
  doc?: SceneDocument | null
): readonly SceneDiagnostic[] {
  return diagnoseClipExportCompatibility(clip, target, doc ?? undefined)
}

function exportPalTarget(
  clip: AnimationClip,
  opts: ClipTargetExportOptions
): ClipTargetExportResult {
  const eulerOrder = resolveEulerOrder(opts)
  const shouldBake = Boolean(opts.sourceDoc && opts.bakeHierarchyToFlat !== false)
  if (shouldBake && opts.sourceDoc) {
    const baked = bakeHierarchicalClipToFlatSixBone(clip, opts.sourceDoc, {
      target: 'pal',
      eulerOrder,
      sampleFps: opts.sampleFps,
      isolateFirstPersonArms: opts.isolateFirstPersonArms ?? true,
      stanceBasePose: opts.stanceBasePose
    })
    const encoded = encodePlayerAnimator(baked.clip, {
      tickRate: opts.tickRate,
      mapForearmShinToBend: opts.mapForearmShinToBend,
      eulerOrder: 'ZYX',
      bakeHierarchyToFlat: false,
      isolateFirstPersonArms: opts.isolateFirstPersonArms ?? true
    })
    const compat = collectClipExportDiagnostics(baked.clip, 'pal', opts.sourceDoc)
    return {
      target: 'pal',
      text: encoded.text,
      clip: baked.clip,
      diagnostics: dedupeDiagnostics([...baked.diagnostics, ...encoded.diagnostics, ...compat])
    }
  }
  const encoded = encodePlayerAnimator(clip, {
    tickRate: opts.tickRate,
    mapForearmShinToBend: opts.mapForearmShinToBend,
    eulerOrder,
    isolateFirstPersonArms: opts.isolateFirstPersonArms,
    stanceBasePose: opts.stanceBasePose
  })
  const compat = collectClipExportDiagnostics(clip, 'pal', opts.sourceDoc)
  return {
    target: 'pal',
    text: encoded.text,
    clip,
    diagnostics: appendFlatTorsoStepWarningIfNeeded(
      clip,
      dedupeDiagnostics([...encoded.diagnostics, ...compat])
    )
  }
}

function exportBedrock6Target(
  clip: AnimationClip,
  opts: ClipTargetExportOptions
): ClipTargetExportResult {
  const shouldBake = Boolean(opts.sourceDoc && opts.bakeHierarchyToFlat !== false)
  if (shouldBake && opts.sourceDoc) {
    const baked = bakeHierarchicalClipToFlatSixBone(clip, opts.sourceDoc, {
      target: 'bedrock_6',
      eulerOrder: resolveEulerOrder(opts),
      sampleFps: opts.sampleFps,
      isolateFirstPersonArms: opts.isolateFirstPersonArms ?? false,
      stanceBasePose: opts.stanceBasePose
    })
    const encoded = encodeBedrockAnimation([baked.clip], { preserveJsonc: false })
    const compat = collectClipExportDiagnostics(baked.clip, 'bedrock_6', opts.sourceDoc)
    return {
      target: 'bedrock_6',
      text: encoded.text,
      clip: baked.clip,
      diagnostics: dedupeDiagnostics([...baked.diagnostics, ...encoded.diagnostics, ...compat])
    }
  }
  const encoded = encodeBedrockAnimation([clip], { preserveJsonc: false })
  const compat = collectClipExportDiagnostics(clip, 'bedrock_6', opts.sourceDoc)
  return {
    target: 'bedrock_6',
    text: encoded.text,
    clip,
    diagnostics: appendFlatTorsoStepWarningIfNeeded(
      clip,
      dedupeDiagnostics([...encoded.diagnostics, ...compat])
    )
  }
}

function exportGeckoLib4Target(
  clip: AnimationClip,
  opts: ClipTargetExportOptions
): ClipTargetExportResult {
  const encoded = encodeGeckoLib4Animation([clip], { preserveJsonc: false })
  const compat = collectClipExportDiagnostics(clip, 'geckolib4', opts.sourceDoc)
  return {
    target: 'geckolib4',
    text: encoded.text,
    clip,
    diagnostics: dedupeDiagnostics([...encoded.diagnostics, ...compat])
  }
}

/** 按目标平台执行分层烘焙或原生编码，并返回序列化文本与合并去重后的诊断列表。 */
export function prepareClipForTargetExport(
  clip: AnimationClip,
  opts: ClipTargetExportOptions
): ClipTargetExportResult {
  if (opts.target === 'pal') return exportPalTarget(clip, opts)
  if (opts.target === 'bedrock_6') return exportBedrock6Target(clip, opts)
  return exportGeckoLib4Target(clip, opts)
}
