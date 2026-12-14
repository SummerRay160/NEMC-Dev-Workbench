/** 次级弹簧模拟轨迹抽稀与剪辑烘焙工具。 */
import type { AnimationClip, BoneTrack, Keyframe, Vec3 } from '../ir'
import {
  simulateSecondarySpringChain,
  type SecondarySpringFrameSample,
  type SecondarySpringSimOptions
} from './secondary-spring'

function decimateSpringBoneFrames(
  frames: readonly SecondarySpringFrameSample[],
  boneIndex: number,
  toleranceDeg: number
): Keyframe[] {
  const pts = frames.map((f) => f.bones[boneIndex]?.rotationDeg ?? ([0, 0, 0] as Vec3))
  const keep = new Set<number>([0, frames.length - 1])
  const split = (lo: number, hi: number): void => {
    if (hi - lo <= 1) return
    const [tLo, tHi] = [frames[lo]?.time ?? 0, frames[hi]?.time ?? 1]
    const span = Math.max(1e-8, tHi - tLo)
    const [a, b] = [pts[lo] as Vec3, pts[hi] as Vec3]
    let [maxErr, maxIdx] = [-1, -1]
    for (let i = lo + 1; i < hi; i++) {
      const alpha = ((frames[i]?.time ?? tLo) - tLo) / span
      const p = pts[i] as Vec3
      const err = Math.hypot(
        p[0] - (a[0] + (b[0] - a[0]) * alpha),
        p[1] - (a[1] + (b[1] - a[1]) * alpha),
        p[2] - (a[2] + (b[2] - a[2]) * alpha)
      )
      if (err > maxErr) [maxErr, maxIdx] = [err, i]
    }
    if (maxErr > toleranceDeg && maxIdx > lo) {
      keep.add(maxIdx)
      split(lo, maxIdx)
      split(maxIdx, hi)
    }
  }
  split(0, frames.length - 1)
  return [...keep]
    .sort((x, y) => x - y)
    .map((idx, seq) => {
      const v = pts[idx] as Vec3
      return {
        id: `kf_spr_${boneIndex}_${seq}`,
        time: frames[idx]?.time ?? 0,
        interpolation: 'linear' as const,
        uniform: false,
        dataPoints: [
          { pre: [Number(v[0].toFixed(4)), Number(v[1].toFixed(4)), Number(v[2].toFixed(4))] }
        ]
      }
    })
}

/** 将次级弹簧链模拟结果抽稀并烘焙回动画剪辑对应骨骼的 rotation 轨道（忽略链上既有旋转轨防重烘叠加）。 */
export function bakeSecondaryChainToClip(
  opts: SecondarySpringSimOptions & { readonly rotToleranceDeg?: number }
): AnimationClip {
  const sim = simulateSecondarySpringChain({ ...opts, ignoreChainRotationTracks: true })
  if (sim.frames.length === 0) return opts.clip
  const firstBones = sim.frames[0]?.bones ?? []
  const tol = opts.rotToleranceDeg ?? 0.5
  const replacedByLower = new Map<string, BoneTrack>()
  for (let bIdx = 0; bIdx < firstBones.length; bIdx++) {
    const bone = firstBones[bIdx]
    if (!bone) continue
    replacedByLower.set(bone.boneName.toLowerCase(), {
      boneName: bone.boneName,
      channel: 'rotation',
      keyframes: decimateSpringBoneFrames(sim.frames, bIdx, tol)
    })
  }
  const tracks = opts.clip.tracks.filter(
    (tr) => !(tr.channel === 'rotation' && replacedByLower.has(tr.boneName.toLowerCase()))
  )
  tracks.push(...replacedByLower.values())
  return { ...opts.clip, tracks }
}
