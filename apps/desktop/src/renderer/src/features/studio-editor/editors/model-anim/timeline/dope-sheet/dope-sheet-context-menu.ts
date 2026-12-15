/** 摄影表右键上下文菜单构建与插值/镜像/复制操作。 */
import {
  invertMolang,
  type AnimationClip,
  type BoneChannel,
  type InterpolationMode,
  type Keyframe,
  type MolangScalar,
  type MolangVec3,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import type { DropdownOption } from 'naive-ui'
import { applyGraphEasingPreset } from '../graph/timeline-graph-ops'

export type DopeContextAction =
  | 'interp:linear'
  | 'interp:step'
  | 'interp:catmullrom'
  | 'interp:clamped_bezier'
  | 'copy'
  | 'paste'
  | 'duplicate'
  | 'mirror'
  | 'delete'

export function buildDopeSheetContextOptions(
  t: (key: string) => string,
  state: { readonly hasSelection: boolean; readonly canPaste: boolean }
): DropdownOption[] {
  return [
    {
      label: t('studioEditor.modelAnim.timeline.interpLinear'),
      key: 'interp:linear',
      disabled: !state.hasSelection
    },
    {
      label: t('studioEditor.modelAnim.timeline.interpStep'),
      key: 'interp:step',
      disabled: !state.hasSelection
    },
    {
      label: t('studioEditor.modelAnim.timeline.interpCatmullrom'),
      key: 'interp:catmullrom',
      disabled: !state.hasSelection
    },
    {
      label: t('studioEditor.modelAnim.timeline.presetClampedSmooth'),
      key: 'interp:clamped_bezier',
      disabled: !state.hasSelection
    },
    { type: 'divider', key: 'div-interp' },
    {
      label: t('studioEditor.modelAnim.timeline.copyKeyframes'),
      key: 'copy',
      disabled: !state.hasSelection
    },
    {
      label: t('studioEditor.modelAnim.timeline.pasteKeyframes'),
      key: 'paste',
      disabled: !state.canPaste
    },
    {
      label: t('studioEditor.modelAnim.timeline.duplicateSelected'),
      key: 'duplicate',
      disabled: !state.hasSelection
    },
    {
      label: t('studioEditor.modelAnim.timeline.mirrorSelected'),
      key: 'mirror',
      disabled: !state.hasSelection
    },
    { type: 'divider', key: 'div-del' },
    {
      label: t('studioEditor.modelAnim.timeline.deleteKeyframe'),
      key: 'delete',
      disabled: !state.hasSelection
    }
  ]
}

/** 批量切换选中关键帧的插值曲线类型（支持防过冲贝塞尔平滑）。 */
export function applySelectionInterpolation(
  clip: AnimationClip,
  keyframeIds: ReadonlySet<string>,
  mode: InterpolationMode | 'clamped_bezier'
): AnimationClip {
  if (keyframeIds.size === 0) return clip
  const tracks = clip.tracks.map((tr) => {
    let changed = false
    const keyframes = tr.keyframes.map((kf, idx) => {
      if (!keyframeIds.has(kf.id)) return kf
      changed = true
      if (mode === 'clamped_bezier') {
        const nextKf = tr.keyframes[idx + 1]
        const dtNext = nextKf ? Math.max(0.05, nextKf.time - kf.time) : 0.5
        return applyGraphEasingPreset({ keyframe: kf, preset: 'clampedSmooth', dtNext })
      }
      return { ...kf, interpolation: mode }
    })
    return changed ? { ...tr, keyframes } : tr
  })
  return { ...clip, tracks }
}

function mirrorMaskForChannel(channel: BoneChannel): readonly [boolean, boolean, boolean] {
  if (channel === 'position') return [true, false, false]
  if (channel === 'rotation') return [false, true, true]
  return [false, false, false]
}

function mirrorMolangVec(vec: MolangVec3, mask: readonly [boolean, boolean, boolean]): MolangVec3 {
  const invert = (v: MolangScalar, flag: boolean): MolangScalar => (flag ? invertMolang(v) : v)
  return [invert(vec[0], mask[0]), invert(vec[1], mask[1]), invert(vec[2], mask[2])]
}

function mirrorNumVec(vec: Vec3, mask: readonly [boolean, boolean, boolean]): Vec3 {
  const neg = (v: number, flag: boolean): number => (flag ? (v === 0 ? 0 : -v) : v)
  return [neg(vec[0], mask[0]), neg(vec[1], mask[1]), neg(vec[2], mask[2])]
}

function mirrorKeyframeValues(kf: Keyframe, mask: readonly [boolean, boolean, boolean]): Keyframe {
  return {
    ...kf,
    dataPoints: kf.dataPoints.map((dp) => ({
      pre: mirrorMolangVec(dp.pre, mask),
      ...(dp.post ? { post: mirrorMolangVec(dp.post, mask) } : {})
    })),
    ...(kf.bezierLeftValue ? { bezierLeftValue: mirrorNumVec(kf.bezierLeftValue, mask) } : {}),
    ...(kf.bezierRightValue ? { bezierRightValue: mirrorNumVec(kf.bezierRightValue, mask) } : {})
  }
}

/** 对选中关键帧执行对称轴向镜像（位移动翻转 X，旋转翻转 Y/Z）。 */
export function mirrorSelectedKeyframes(
  clip: AnimationClip,
  keyframeIds: ReadonlySet<string>
): AnimationClip {
  if (keyframeIds.size === 0) return clip
  const tracks = clip.tracks.map((tr) => {
    const mask = mirrorMaskForChannel(tr.channel)
    let changed = false
    const keyframes = tr.keyframes.map((kf) => {
      if (!keyframeIds.has(kf.id)) return kf
      changed = true
      return mirrorKeyframeValues(kf, mask)
    })
    return changed ? { ...tr, keyframes } : tr
  })
  return { ...clip, tracks }
}
