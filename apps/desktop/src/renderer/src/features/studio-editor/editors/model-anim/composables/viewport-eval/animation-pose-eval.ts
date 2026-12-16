/** 动画姿态求值薄桥接：委托引擎计算骨骼姿态，复用缓存映射并驱动 Three.js 场景图。 */
import {
  collectControllerAndClipMolangVars,
  composePoseWithStance,
  evaluateClipPose,
  stackAnimations,
  type AnimationBlendLayer,
  type AnimationClip,
  type AnimationController,
  type EvaluatedBonePose,
  type ModelFormatProfile,
  type PoseEvaluateOptions,
  type SceneDocument,
  type StanceBasePoseConfig
} from '@workbench/mc-model-anim-engine'
import * as THREE from 'three'
import { resetAndApplyGroupPose, type AssembledSceneGraph } from '../../rendering'
import { bumpGraphPoseEpoch } from './viewport-dqs-sync'

export type { EvaluatedBonePose }

interface GraphPoseScratch {
  readonly lowerMap: Map<string, EvaluatedBonePose>
  readonly quat: THREE.Quaternion
}

function isPoseEvaluateOptions(
  val: Readonly<Record<string, number>> | PoseEvaluateOptions | undefined
): val is PoseEvaluateOptions {
  if (!val) return false
  const rec = val as Record<string, unknown>
  return (
    typeof rec['variables'] === 'object' ||
    typeof rec['doc'] === 'object' ||
    typeof rec['profile'] === 'object' ||
    typeof rec['molangContext'] === 'object' ||
    typeof rec['eulerOrder'] === 'string' ||
    rec['outPoses'] instanceof Map
  )
}

/** 调用引擎求值单条动画剪辑在指定时刻的骨骼局部姿态。 */
export function evaluateClipPoses(
  clip: AnimationClip,
  timeSeconds: number,
  variablesOrOpts?: Readonly<Record<string, number>> | PoseEvaluateOptions
): Map<string, EvaluatedBonePose> {
  const evalOpts: PoseEvaluateOptions = isPoseEvaluateOptions(variablesOrOpts)
    ? variablesOrOpts
    : { variables: variablesOrOpts }
  return evaluateClipPose(clip, timeSeconds, evalOpts)
}

/** 统一求值动画剪辑或混合层，并在底层预合成启用的战斗基准姿态。 */
export function evaluateComposedAnimPoses(opts: {
  readonly clip: AnimationClip | null
  readonly timeSec: number
  readonly vars: Readonly<Record<string, number>>
  readonly doc?: SceneDocument
  readonly profile?: ModelFormatProfile
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly outPoses?: Map<string, EvaluatedBonePose>
}): Map<string, EvaluatedBonePose> {
  const outPoses = opts.outPoses ?? new Map<string, EvaluatedBonePose>()
  const evalEnv = {
    variables: opts.vars,
    doc: opts.doc,
    profile: opts.profile,
    outPoses
  }
  if (opts.layers && opts.layers.length > 0) {
    stackAnimations(opts.layers, evalEnv)
  } else if (opts.clip) {
    evaluateClipPose(opts.clip, opts.timeSec, evalEnv)
  } else {
    outPoses.clear()
  }
  if (opts.stanceBasePose?.enabled) {
    composePoseWithStance(outPoses, opts.stanceBasePose, {
      doc: opts.doc,
      eulerOrder: opts.profile?.eulerOrder
    })
  }
  return outPoses
}

/** 将求值后的骨骼增量应用至 Three.js 场景图中的对应 Group 节点（大小写不敏感匹配骨骼名）。 */
export function applyEvaluatedPosesToGraph(
  graph: AssembledSceneGraph,
  poses: ReadonlyMap<string, EvaluatedBonePose>,
  scratch?: GraphPoseScratch
): void {
  const lowerPoses = scratch?.lowerMap ?? new Map<string, EvaluatedBonePose>()
  lowerPoses.clear()
  for (const [name, pose] of poses.entries()) {
    lowerPoses.set(name.toLowerCase(), pose)
  }
  const quatScratch = scratch?.quat ?? new THREE.Quaternion()
  for (const obj of graph.nodeObjects.values()) {
    if (obj instanceof THREE.Group && obj.userData?.nodeKind === 'group') {
      resetAndApplyGroupPose(
        obj,
        poses.get(obj.name) ?? lowerPoses.get(obj.name.toLowerCase()),
        quatScratch
      )
    }
  }
  graph.dqsController?.syncPoses()
  bumpGraphPoseEpoch(graph)
}

function resetGraphGroupPoses(graph: AssembledSceneGraph): void {
  for (const obj of graph.nodeObjects.values()) {
    if (obj instanceof THREE.Group && obj.userData?.nodeKind === 'group') {
      resetAndApplyGroupPose(obj, undefined)
    }
  }
  graph.dqsController?.syncPoses()
  bumpGraphPoseEpoch(graph)
}

export interface PoseEvalCache {
  wasActive: boolean
  clipId: string | null
  timeSec: number
  clips: readonly AnimationClip[] | null
  vars: Readonly<Record<string, number>> | null
  graph: AssembledSceneGraph | null
  fpGraph: AssembledSceneGraph | null
  poseEpoch: number
  doc: SceneDocument | undefined
  profile: ModelFormatProfile | undefined
  layers: readonly AnimationBlendLayer[] | undefined
  stanceBasePose: StanceBasePoseConfig | undefined
  readonly poseScratch: Map<string, EvaluatedBonePose>
  readonly lowerScratch: Map<string, EvaluatedBonePose>
  readonly quatScratch: THREE.Quaternion
}

/** 创建带可复用姿态缓存与草稿容器的求值缓存实例。 */
export function createPoseEvalCache(): PoseEvalCache {
  return {
    wasActive: false,
    clipId: null,
    timeSec: Number.NaN,
    clips: null,
    vars: null,
    graph: null,
    fpGraph: null,
    poseEpoch: -1,
    doc: undefined,
    profile: undefined,
    layers: undefined,
    stanceBasePose: undefined,
    poseScratch: new Map(),
    lowerScratch: new Map(),
    quatScratch: new THREE.Quaternion()
  }
}

/** 重置姿态缓存并清空复用草稿容器。 */
export function resetPoseEvalCache(cache: PoseEvalCache): void {
  cache.wasActive = false
  cache.clipId = null
  cache.timeSec = Number.NaN
  cache.clips = null
  cache.vars = null
  cache.graph = null
  cache.fpGraph = null
  cache.poseEpoch = -1
  cache.doc = undefined
  cache.profile = undefined
  cache.layers = undefined
  cache.stanceBasePose = undefined
  cache.poseScratch.clear()
  cache.lowerScratch.clear()
}

interface MemoizedPoseInput {
  readonly cache: PoseEvalCache
  readonly active: boolean
  readonly graph: AssembledSceneGraph | null
  readonly fpGraph: AssembledSceneGraph | null
  readonly poseEpoch: number
  readonly clips: readonly AnimationClip[]
  readonly clipId: string | null
  readonly timeSec: number
  readonly vars: Readonly<Record<string, number>>
  readonly doc?: SceneDocument
  readonly profile?: ModelFormatProfile
  readonly layers?: readonly AnimationBlendLayer[]
  readonly stanceBasePose?: StanceBasePoseConfig
}

function isPoseCacheHit(opts: MemoizedPoseInput): boolean {
  const c = opts.cache
  if (!c.wasActive || c.clipId !== opts.clipId || c.timeSec !== opts.timeSec) return false
  if (c.clips !== opts.clips || c.vars !== opts.vars) return false
  if (
    c.doc !== opts.doc ||
    c.profile !== opts.profile ||
    c.layers !== opts.layers ||
    c.stanceBasePose !== opts.stanceBasePose
  ) {
    return false
  }
  return c.graph === opts.graph && c.fpGraph === opts.fpGraph && c.poseEpoch === opts.poseEpoch
}

function resetBothGraphs(
  graph: AssembledSceneGraph | null,
  fpGraph: AssembledSceneGraph | null
): void {
  if (graph) resetGraphGroupPoses(graph)
  if (fpGraph) resetGraphGroupPoses(fpGraph)
}

function updateCacheFields(cache: PoseEvalCache, opts: MemoizedPoseInput): void {
  cache.wasActive = true
  cache.clipId = opts.clipId
  cache.timeSec = opts.timeSec
  cache.clips = opts.clips
  cache.vars = opts.vars
  cache.graph = opts.graph
  cache.fpGraph = opts.fpGraph
  cache.poseEpoch = opts.poseEpoch
  cache.doc = opts.doc
  cache.profile = opts.profile
  cache.layers = opts.layers
  cache.stanceBasePose = opts.stanceBasePose
}

function applyToBothGraphs(
  opts: MemoizedPoseInput,
  poses: ReadonlyMap<string, EvaluatedBonePose>,
  scratch: GraphPoseScratch
): void {
  if (opts.graph) applyEvaluatedPosesToGraph(opts.graph, poses, scratch)
  if (opts.fpGraph) applyEvaluatedPosesToGraph(opts.fpGraph, poses, scratch)
}

function resolveActivePoses(opts: MemoizedPoseInput): Map<string, EvaluatedBonePose> | null {
  const clip = opts.clips.find((c) => c.id === opts.clipId) ?? opts.clips[0] ?? null
  if ((!opts.layers || opts.layers.length === 0) && !clip && !opts.stanceBasePose?.enabled) {
    return null
  }
  return evaluateComposedAnimPoses({
    clip,
    timeSec: opts.timeSec,
    vars: opts.vars,
    doc: opts.doc,
    profile: opts.profile,
    layers: opts.layers,
    stanceBasePose: opts.stanceBasePose,
    outPoses: opts.cache.poseScratch
  })
}

/** 判断缓存是否命中并在需要时求值并应用动画姿态，未激活或无剪辑时复位骨骼姿态；返回本次是否改动了骨架。 */
export function syncMemoizedClipPose(opts: MemoizedPoseInput): boolean {
  const { cache, active, graph, fpGraph } = opts
  if (!active) {
    if (cache.wasActive) {
      resetBothGraphs(graph, fpGraph)
      resetPoseEvalCache(cache)
      return true
    }
    return false
  }
  if (isPoseCacheHit(opts) || (!graph && !fpGraph)) return false
  const poses = resolveActivePoses(opts)
  if (poses) {
    const scratch: GraphPoseScratch = { lowerMap: cache.lowerScratch, quat: cache.quatScratch }
    applyToBothGraphs(opts, poses, scratch)
  } else {
    resetBothGraphs(graph, fpGraph)
  }
  updateCacheFields(cache, opts)
  return true
}

/** 提取剪辑及可选控制器中的全部 Molang 变量名（去重排序）。 */
export function collectClipMolangVars(
  clip: AnimationClip | null,
  controllers: readonly AnimationController[] = []
): string[] {
  if (!clip && controllers.length === 0) return []
  return [...collectControllerAndClipMolangVars(clip ? [clip] : [], controllers)]
}
