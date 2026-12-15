/** 高精度动画关键帧求值器：预编译轨道缓存、曲线插值、Slerp 与全局空间旋转补偿。 */
import type { AnimationClip, EulerOrder, SceneDocument, Vec3, Vec4 } from '../../ir'
import { quatFromEuler } from '../../math'
import { type MolangContext, type MolangRuntimeValue } from '../../molang'
import type { ModelFormatProfile } from '../../profile'
import {
  getCompiledClipMeta,
  getOrCompileClip,
  type CompiledAnimationClip,
  type CompiledBoneTrack,
  type CompiledClipMeta
} from './clip-compile'
import {
  getDocBoneHierarchy,
  solveGlobalToLocalRotation,
  type GlobalRotationResolveContext
} from './global-rotation'
import { applyLegacySixBoneCompensation } from './legacy-hierarchy'
import {
  createTrackSampleRunner,
  evaluateSortedKeyframesInto,
  type MutableTrackSample,
  type MutableTrackSampleRunner
} from '../curves/track-interpolation'

export { compileAnimationClip } from './clip-compile'
export type { CompiledAnimationClip, CompiledBoneTrack } from './clip-compile'

export interface EvaluatedBonePose {
  readonly position?: Vec3
  readonly rotationDeg?: Vec3
  readonly rotationQuat?: Vec4
  readonly scale?: Vec3
}

export interface PoseEvaluateOptions {
  readonly variables?: Readonly<Record<string, number>>
  readonly molangContext?: MolangContext
  readonly doc?: SceneDocument
  readonly eulerOrder?: EulerOrder
  readonly profile?: ModelFormatProfile
  readonly lifeTime?: number
  readonly outPoses?: Map<string, EvaluatedBonePose>
}

type TrackSampleVisitor = (track: CompiledBoneTrack, sample: MutableTrackSample) => void

export interface ClipTracksEvalRun {
  opts?: PoseEvaluateOptions
  readonly runner: MutableTrackSampleRunner
  visitor: TrackSampleVisitor
}

const EMPTY_MOLANG_CTX: MolangContext = {}

interface EvalScratchBuffers {
  inUse: boolean
  readonly runner: MutableTrackSampleRunner
  readonly globalIndices: number[]
  readonly animRotByLower: Map<string, Vec4>
  readonly worldQuats: Map<string, Vec4>
  readonly poseByLower: Map<string, MutableBonePose>
}

const EVAL_SCRATCH: EvalScratchBuffers = {
  inUse: false,
  runner: createTrackSampleRunner(),
  globalIndices: [],
  animRotByLower: new Map(),
  worldQuats: new Map(),
  poseByLower: new Map()
}

function lookupBaseQuery(
  baseQuery: MolangContext['query'],
  name: string,
  args: readonly MolangRuntimeValue[]
): MolangRuntimeValue | undefined {
  if (typeof baseQuery === 'function') return baseQuery(name, args)
  if (!baseQuery) return undefined
  const bare = name.startsWith('q.') ? name.slice(2) : name
  const entry = baseQuery[name] ?? baseQuery[bare] ?? baseQuery[`query.${bare}`]
  return typeof entry === 'function' ? entry(...args) : entry
}

function buildMolangContext(
  opts: PoseEvaluateOptions | undefined,
  localTime: number,
  rawTime: number
): MolangContext {
  const lifeTime = opts?.lifeTime ?? rawTime
  const base = opts?.molangContext
  const variables = base?.variables ?? opts?.variables
  const baseQuery = base?.query
  return {
    variables,
    context: base?.context,
    temps: base?.temps,
    rng: base?.rng,
    query: (name, args) => {
      if (name === 'q.anim_time' || name === 'query.anim_time') return localTime
      if (name === 'q.life_time' || name === 'query.life_time') return lifeTime
      const overridden = lookupBaseQuery(baseQuery, name, args)
      if (overridden !== undefined) return overridden
      return variables?.[name] ?? 0
    }
  }
}

function resolveLocalTime(
  compiled: CompiledAnimationClip,
  timeSec: number,
  loopWrap: boolean
): number {
  const len = compiled.length
  if (compiled.clip.loop === 'loop' && loopWrap && len > 1e-6) {
    return ((timeSec % len) + len) % len
  }
  return Math.max(0, Math.min(timeSec, len))
}

function recordAnimRot(
  track: CompiledBoneTrack,
  runner: MutableTrackSampleRunner,
  animRotByLower: Map<string, Vec4>
): void {
  const s = runner.out
  animRotByLower.set(
    track.boneKeyLower,
    s.hasQuat ? [s.qx, s.qy, s.qz, s.qw] : quatFromEuler([s.x, s.y, s.z], runner.order)
  )
}

function runLocalPass(
  compiled: CompiledAnimationClip,
  meta: CompiledClipMeta | undefined,
  ctx: {
    readonly localTime: number
    readonly profileQuat: boolean
    readonly run: ClipTracksEvalRun
    readonly globalIndices: number[] | null
    readonly animRotByLower: Map<string, Vec4> | null
  }
): void {
  const { localTime, profileQuat, run, globalIndices, animRotByLower } = ctx
  const runner = run.runner
  const tracks = compiled.tracks
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i]
    if (!track) continue
    if (track.rotationGlobal && track.channel === 'rotation') {
      globalIndices?.push(i)
      continue
    }
    runner.useQuat = meta?.explicitQuatFlags[i] ?? profileQuat
    runner.channel = track.channel
    runner.compiledSegs = meta?.trackSegments[i]
    if (!evaluateSortedKeyframesInto(track.sortedKeyframes, localTime, runner)) continue
    run.visitor(track, runner.out)
    if (animRotByLower && track.channel === 'rotation') {
      recordAnimRot(track, runner, animRotByLower)
    }
  }
}

function runGlobalPass(
  compiled: CompiledAnimationClip,
  meta: CompiledClipMeta | undefined,
  ctx: {
    readonly localTime: number
    readonly profileQuat: boolean
    readonly run: ClipTracksEvalRun
    readonly globalIndices: readonly number[]
    readonly animRotByLower: Map<string, Vec4>
    readonly worldQuats: Map<string, Vec4>
  }
): void {
  const { localTime, profileQuat, run, globalIndices, animRotByLower, worldQuats } = ctx
  const runner = run.runner
  const hierarchy = run.opts?.doc ? getDocBoneHierarchy(run.opts.doc) : null
  const ordered = [...globalIndices].sort((a, b) => {
    const ta = compiled.tracks[a]
    const tb = compiled.tracks[b]
    const da = ta ? (hierarchy?.byNameLower.get(ta.boneKeyLower)?.depth ?? 0) : 0
    const db = tb ? (hierarchy?.byNameLower.get(tb.boneKeyLower)?.depth ?? 0) : 0
    return da - db
  })
  worldQuats.clear()
  const resolveCtx: GlobalRotationResolveContext = {
    hierarchy,
    order: runner.order,
    animRotByLower,
    worldQuats
  }
  for (const idx of ordered) {
    const track = compiled.tracks[idx]
    if (!track) continue
    runner.useQuat = meta?.explicitQuatFlags[idx] ?? profileQuat
    runner.channel = track.channel
    runner.compiledSegs = meta?.trackSegments[idx]
    if (!evaluateSortedKeyframesInto(track.sortedKeyframes, localTime, runner)) continue
    const s = runner.out
    const qGlobal: Vec4 = s.hasQuat
      ? [s.qx, s.qy, s.qz, s.qw]
      : quatFromEuler([s.x, s.y, s.z], runner.order)
    const solved = solveGlobalToLocalRotation(track.boneKeyLower, qGlobal, resolveCtx)
    animRotByLower.set(track.boneKeyLower, solved.rotationQuat)
    s.x = solved.rotationDeg[0]
    s.y = solved.rotationDeg[1]
    s.z = solved.rotationDeg[2]
    s.qx = solved.rotationQuat[0]
    s.qy = solved.rotationQuat[1]
    s.qz = solved.rotationQuat[2]
    s.qw = solved.rotationQuat[3]
    s.hasQuat = true
    run.visitor(track, s)
  }
}

function configureClipRunner(
  compiled: CompiledAnimationClip,
  meta: CompiledClipMeta | undefined,
  opts: { readonly timeSec: number; readonly run: ClipTracksEvalRun }
): number {
  const evalOpts = opts.run.opts
  const profile = evalOpts ? evalOpts.profile : undefined
  const order: EulerOrder = evalOpts?.eulerOrder ?? profile?.eulerOrder ?? 'ZYX'
  const loopWrap = compiled.clip.loop === 'loop' && profile?.animationLoopWrapping !== false
  const localTime = resolveLocalTime(compiled, opts.timeSec, loopWrap)
  const runner = opts.run.runner
  if (meta && meta.hasAnyMolang) {
    runner.ctx = buildMolangContext(evalOpts, localTime, opts.timeSec)
    runner.astMap = meta.astMap
  } else {
    runner.ctx = EMPTY_MOLANG_CTX
    runner.astMap = undefined
  }
  runner.loopWrap = loopWrap
  runner.order = order
  return localTime
}

function acquireGlobalScratch(hasGlobal: boolean): {
  readonly reuse: boolean
  readonly globalIndices: number[] | null
  readonly animRotByLower: Map<string, Vec4> | null
} {
  if (!hasGlobal) {
    const reuse = !EVAL_SCRATCH.inUse
    if (reuse) EVAL_SCRATCH.inUse = true
    return { reuse, globalIndices: null, animRotByLower: null }
  }
  const reuse = !EVAL_SCRATCH.inUse
  if (reuse) EVAL_SCRATCH.inUse = true
  const globalIndices = reuse ? EVAL_SCRATCH.globalIndices : []
  const animRotByLower = reuse ? EVAL_SCRATCH.animRotByLower : new Map<string, Vec4>()
  globalIndices.length = 0
  animRotByLower.clear()
  return { reuse, globalIndices, animRotByLower }
}

function releaseGlobalScratch(ctx: {
  readonly reuse: boolean
  readonly globalIndices: number[] | null
  readonly animRotByLower: Map<string, Vec4> | null
}): void {
  if (!ctx.reuse) return
  if (ctx.globalIndices) ctx.globalIndices.length = 0
  if (ctx.animRotByLower) ctx.animRotByLower.clear()
  EVAL_SCRATCH.inUse = false
}

/** 内部零分配求值通道：配置复用 runner 后将剪辑各轨道采样结果推送至回调。 */
export function evaluateClipTracksInto(
  clipOrCompiled: AnimationClip | CompiledAnimationClip,
  timeSec: number,
  run: ClipTracksEvalRun
): void {
  const compiled = getOrCompileClip(clipOrCompiled)
  const meta = getCompiledClipMeta(compiled)
  const localTime = configureClipRunner(compiled, meta, { timeSec, run })
  const profileQuat = run.opts?.profile?.quaternionInterpolation ?? false
  const scratch = acquireGlobalScratch(meta?.hasGlobalRotation === true)
  const { reuse, globalIndices, animRotByLower } = scratch
  try {
    runLocalPass(compiled, meta, { localTime, profileQuat, run, globalIndices, animRotByLower })
    if (globalIndices && globalIndices.length > 0 && animRotByLower) {
      const worldQuats = reuse ? EVAL_SCRATCH.worldQuats : new Map<string, Vec4>()
      runGlobalPass(compiled, meta, {
        localTime,
        profileQuat,
        run,
        globalIndices,
        animRotByLower,
        worldQuats
      })
      if (reuse) worldQuats.clear()
    }
  } finally {
    releaseGlobalScratch(scratch)
    run.runner.ctx = EMPTY_MOLANG_CTX
    run.runner.astMap = undefined
    run.runner.compiledSegs = undefined
  }
}

interface MutableBonePose {
  position?: Vec3
  rotationDeg?: Vec3
  rotationQuat?: Vec4
  scale?: Vec3
}

/** 求值剪辑在指定时刻的骨骼局部姿态映射（支持 Slerp、loopWrap、pre/post 断点与 rotationGlobal）。 */
export function evaluateClipPose(
  clipOrCompiled: AnimationClip | CompiledAnimationClip,
  timeSec: number,
  opts?: PoseEvaluateOptions
): Map<string, EvaluatedBonePose> {
  const outPoses = opts?.outPoses ?? new Map<string, EvaluatedBonePose>()
  outPoses.clear()
  const reuse = !EVAL_SCRATCH.inUse
  const runner = reuse ? EVAL_SCRATCH.runner : createTrackSampleRunner()
  const poseByLower = reuse ? EVAL_SCRATCH.poseByLower : new Map<string, MutableBonePose>()
  poseByLower.clear()
  try {
    evaluateClipTracksInto(clipOrCompiled, timeSec, {
      opts,
      runner,
      visitor: (track, s) => {
        let entry = poseByLower.get(track.boneKeyLower)
        if (!entry) {
          entry = {}
          poseByLower.set(track.boneKeyLower, entry)
          // 保留首次出现的规范骨骼名，同时合并大小写差异轨道
          outPoses.set(track.boneName, entry)
        }
        if (track.channel === 'position') {
          entry.position = [s.x, s.y, s.z]
        } else if (track.channel === 'scale') {
          entry.scale = [s.x, s.y, s.z]
        } else {
          entry.rotationDeg = [s.x, s.y, s.z]
          if (s.hasQuat) entry.rotationQuat = [s.qx, s.qy, s.qz, s.qw]
        }
      }
    })
  } finally {
    poseByLower.clear()
  }
  if (opts?.doc?.virtualTorsoMeta) {
    applyLegacySixBoneCompensation(outPoses, opts.doc, {
      clipOrLayers: clipOrCompiled,
      profile: opts.profile,
      eulerOrder: opts.eulerOrder
    })
  }
  return outPoses
}
