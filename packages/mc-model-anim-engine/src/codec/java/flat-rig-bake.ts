/** 分层骨架世界空间平级烘焙器：支持 Java PAL 与原版 6 骨 Bedrock 导出及第一人称手臂位移隔离。 */
import { unwrapEulerTrack } from '../../animation'
import type {
  AnimationClip,
  BoneTrack,
  EulerOrder,
  Keyframe,
  SceneDiagnostic,
  SceneDocument,
  Vec3
} from '../../ir'
import { getFormatProfile } from '../../profile'
import {
  CANONICAL_SPECS,
  VIRTUAL_LIMB_SPECS,
  sampleClipFrames,
  type FlatBakeTarget,
  type FlatSixBoneBakeOptions,
  type SampledFrameData
} from './flat-rig-bake-sample'

export type { FlatBakeTarget, FlatSixBoneBakeOptions } from './flat-rig-bake-sample'

function buildLinearTrack(
  boneName: string,
  channel: BoneTrack['channel'],
  series: { readonly times: readonly number[]; readonly values: readonly Vec3[] }
): BoneTrack {
  const keyframes: Keyframe[] = series.times.map((time, idx) => ({
    id: `bake_${boneName}_${channel}_${idx}`,
    time,
    interpolation: 'linear',
    uniform: false,
    dataPoints: [{ pre: series.values[idx] ?? [0, 0, 0] }]
  }))
  return { boneName, channel, keyframes }
}

const warnDiag = (code: string, message: string): SceneDiagnostic => ({
  severity: 'warning',
  code,
  message
})

function collectBakeDiagnostics(
  data: SampledFrameData,
  target: FlatBakeTarget,
  isolateArms: boolean
): SceneDiagnostic[] {
  const out: SceneDiagnostic[] = []
  if (data.hadTorsoBend) {
    out.push(
      warnDiag(
        'flat_bake_torso_step_diff',
        '当前片段含多段躯干弯折，平级 6 骨烘焙合并腰胸为单骨 body 时约存在 3.1 像素腰胯阶梯近似差异。'
      )
    )
  }
  if (
    target === 'pal' &&
    (data.hasNonZeroPos.has('rightArm') || data.hasNonZeroPos.has('leftArm'))
  ) {
    out.push(
      isolateArms
        ? warnDiag(
            'pal_first_person_arm_translation_isolated',
            '已隔离左右手臂位移轨道，防止站姿或下蹲偏移影响第一人称手臂视角。'
          )
        : warnDiag(
            'pal_first_person_arm_offset_risk',
            '手臂轨道包含非零位置偏移，可能影响 Java PAL 第一人称手臂渲染位置。'
          )
    )
  }
  if (target === 'bedrock_6' && data.hadVirtualBend) {
    out.push(
      warnDiag(
        'bedrock_6_bend_flattened',
        '原版 6 骨 Bedrock 导出不支持前臂与小腿二次弯折，已扁平化并忽略虚拟子段旋转。'
      )
    )
  }
  return out
}

interface AppendTrackCtx {
  readonly outOrder: EulerOrder
  readonly isolateArms: boolean
  readonly inputNames: ReadonlySet<string>
  readonly tracks: BoneTrack[]
}

function appendBoneTracks(boneName: string, data: SampledFrameData, opts: AppendTrackCtx): void {
  const skipPos = opts.isolateArms && (boneName === 'rightArm' || boneName === 'leftArm')
  const pos = data.posByBone.get(boneName)
  if (pos && data.hasNonZeroPos.has(boneName) && !skipPos)
    opts.tracks.push(buildLinearTrack(boneName, 'position', { times: data.times, values: pos }))
  const rot = data.rotByBone.get(boneName)
  if (rot && (data.hasNonZeroRot.has(boneName) || opts.inputNames.has(boneName.toLowerCase()))) {
    opts.tracks.push(
      unwrapEulerTrack(buildLinearTrack(boneName, 'rotation', { times: data.times, values: rot }), {
        order: opts.outOrder
      })
    )
  }
  const scale = data.scaleByBone.get(boneName)
  if (scale && data.hasNonUnitScale.has(boneName))
    opts.tracks.push(buildLinearTrack(boneName, 'scale', { times: data.times, values: scale }))
}

/** 将分层骨架（含分段躯干/站姿基准偏移）烘焙为平级 6 骨（或 PAL 含 bend 四肢）动作片段。 */
export function bakeHierarchicalClipToFlatSixBone(
  clip: AnimationClip,
  doc: SceneDocument,
  options: FlatSixBoneBakeOptions = {}
): { readonly clip: AnimationClip; readonly diagnostics: readonly SceneDiagnostic[] } {
  const target: FlatBakeTarget = options.target ?? 'pal'
  const evalOrder: EulerOrder = options.eulerOrder ?? getFormatProfile(doc.formatId).eulerOrder
  const outOrder: EulerOrder = 'ZYX'
  const isolateArms = options.isolateFirstPersonArms ?? target === 'pal'
  const data = sampleClipFrames(clip, doc, { target, evalOrder, outOrder, options })
  const diagnostics = collectBakeDiagnostics(data, target, isolateArms)
  const inputNames = new Set(clip.tracks.map((tr) => tr.boneName.toLowerCase()))
  const baseNames = CANONICAL_SPECS.map((s) => s[0])
  const names =
    target === 'bedrock_6' ? baseNames : [...baseNames, ...VIRTUAL_LIMB_SPECS.map(([n]) => n)]
  const tracks: BoneTrack[] = []
  for (const name of names)
    appendBoneTracks(name, data, { outOrder, isolateArms, inputNames, tracks })
  return { clip: { ...clip, tracks }, diagnostics }
}
