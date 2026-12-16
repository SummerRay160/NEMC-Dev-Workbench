/** 动画剪辑预编译缓存：一次性排序关键帧、预编译静态分段并解析 Molang AST。 */
import type { AnimationClip, BoneChannel, Keyframe, MolangVec3 } from '../../ir'
import { parseMolang, type MolangProgram } from '../../molang'
import { compileTrackSegments, type CompiledStaticSegment } from '../curves/bezier-segment-cache'

export interface CompiledBoneTrack {
  readonly boneName: string
  readonly boneKeyLower: string
  readonly channel: BoneChannel
  readonly rotationGlobal: boolean
  readonly quaternionInterpolation: boolean
  readonly sortedKeyframes: readonly Keyframe[]
  readonly hasMolang: boolean
}

export interface CompiledAnimationClip {
  readonly clip: AnimationClip
  readonly length: number
  readonly tracks: readonly CompiledBoneTrack[]
}

export interface CompiledClipMeta {
  readonly astMap: ReadonlyMap<string, MolangProgram>
  readonly hasAnyMolang: boolean
  readonly hasGlobalRotation: boolean
  readonly explicitQuatFlags: readonly (boolean | undefined)[]
  readonly trackSegments: readonly (readonly (CompiledStaticSegment | null)[])[]
}

const CLIP_COMPILE_CACHE = new WeakMap<AnimationClip, CompiledAnimationClip>()
const CLIP_META_CACHE = new WeakMap<CompiledAnimationClip, CompiledClipMeta>()

function isKeyframesSorted(keyframes: readonly Keyframe[]): boolean {
  for (let i = 1; i < keyframes.length; i++) {
    const prev = keyframes[i - 1]
    const cur = keyframes[i]
    if (prev && cur && cur.time < prev.time) return false
  }
  return true
}

function collectAstForVec(
  vec: MolangVec3 | undefined,
  astMap: Map<string, MolangProgram>
): boolean {
  if (!vec) return false
  let found = false
  for (const scalar of vec) {
    if (typeof scalar !== 'string') continue
    found = true
    if (!astMap.has(scalar) && scalar.trim().length > 0) {
      try {
        astMap.set(scalar, parseMolang(scalar))
      } catch {
        // 解析失败时保留回退路径
      }
    }
  }
  return found
}

function compileTrackMeta(
  keyframes: readonly Keyframe[],
  astMap: Map<string, MolangProgram>
): boolean {
  let hasMolang = false
  for (const kf of keyframes) {
    for (const dp of kf.dataPoints) {
      if (collectAstForVec(dp.pre, astMap)) hasMolang = true
      if (collectAstForVec(dp.post, astMap)) hasMolang = true
    }
  }
  return hasMolang
}

function resolveClipLength(clip: AnimationClip, tracks: readonly CompiledBoneTrack[]): number {
  if (clip.length > 0) return clip.length
  let maxTime = 0
  for (const tr of tracks) {
    const last = tr.sortedKeyframes[tr.sortedKeyframes.length - 1]
    if (last && last.time > maxTime) maxTime = last.time
  }
  return Math.max(0.01, maxTime || 1)
}

/** 预编译动画剪辑：一次性排序关键帧、预编译静态贝塞尔段并解析 Molang AST。 */
export function compileAnimationClip(clip: AnimationClip): CompiledAnimationClip {
  const astMap = new Map<string, MolangProgram>()
  let hasGlobalRotation = false
  let hasAnyMolang = false
  const explicitQuatFlags: (boolean | undefined)[] = []
  const trackSegments: (readonly (CompiledStaticSegment | null)[])[] = []
  const tracks: CompiledBoneTrack[] = clip.tracks.map((tr) => {
    const sortedKeyframes = isKeyframesSorted(tr.keyframes)
      ? tr.keyframes
      : [...tr.keyframes].sort((a, b) => a.time - b.time)
    const hasMolang = compileTrackMeta(sortedKeyframes, astMap)
    if (hasMolang) hasAnyMolang = true
    const rotationGlobal = tr.rotationGlobal === true
    if (rotationGlobal && tr.channel === 'rotation') hasGlobalRotation = true
    explicitQuatFlags.push(tr.quaternionInterpolation)
    trackSegments.push(compileTrackSegments(sortedKeyframes))
    return {
      boneName: tr.boneName,
      boneKeyLower: tr.boneName.toLowerCase(),
      channel: tr.channel,
      rotationGlobal,
      quaternionInterpolation: tr.quaternionInterpolation === true,
      sortedKeyframes,
      hasMolang
    }
  })
  const compiled: CompiledAnimationClip = {
    clip,
    length: resolveClipLength(clip, tracks),
    tracks
  }
  CLIP_META_CACHE.set(compiled, {
    astMap,
    hasAnyMolang,
    hasGlobalRotation,
    explicitQuatFlags,
    trackSegments
  })
  return compiled
}

export function getOrCompileClip(
  clipOrCompiled: AnimationClip | CompiledAnimationClip
): CompiledAnimationClip {
  if ('tracks' in clipOrCompiled && 'clip' in clipOrCompiled) return clipOrCompiled
  const cached = CLIP_COMPILE_CACHE.get(clipOrCompiled)
  if (cached) return cached
  const compiled = compileAnimationClip(clipOrCompiled)
  CLIP_COMPILE_CACHE.set(clipOrCompiled, compiled)
  return compiled
}

export function getCompiledClipMeta(compiled: CompiledAnimationClip): CompiledClipMeta | undefined {
  return CLIP_META_CACHE.get(compiled)
}
