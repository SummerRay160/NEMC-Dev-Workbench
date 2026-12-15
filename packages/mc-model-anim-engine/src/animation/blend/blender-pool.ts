/** 动画混合骨骼草稿池分配与零分配复用状态管理。 */
import type { AnimationClip, EulerOrder, SceneDocument } from '../../ir'
import type { MolangContext } from '../../molang'
import type { ModelFormatProfile } from '../../profile'
import type { MutableBlendBone, MutableQuat } from './blender-math'
import type {
  ClipTracksEvalRun,
  CompiledAnimationClip,
  CompiledBoneTrack,
  EvaluatedBonePose
} from './evaluator'
import { createTrackSampleRunner, type MutableTrackSample } from '../curves/track-interpolation'

export interface AnimationBlendLayer {
  readonly clip: AnimationClip | CompiledAnimationClip
  readonly timeSec: number
  readonly weight?: number
  readonly override?: boolean
  readonly additive?: boolean
  readonly shortestPath?: boolean
  readonly maskBones?: ReadonlySet<string>
}

export interface StackAnimationsOptions {
  readonly variables?: Readonly<Record<string, number>>
  readonly molangContext?: MolangContext
  readonly doc?: SceneDocument
  readonly eulerOrder?: EulerOrder
  readonly profile?: ModelFormatProfile
  readonly basePose?: ReadonlyMap<string, EvaluatedBonePose>
  readonly outPoses?: Map<string, EvaluatedBonePose>
}

export interface BlendSampleCtx {
  readonly s: MutableTrackSample
  weight: number
  order: EulerOrder
  shortestPath: boolean
  readonly pool: BlendScratchPool
  basePose: ReadonlyMap<string, EvaluatedBonePose> | undefined
}

interface BlendLayerPassState {
  maskBones: ReadonlySet<string> | undefined
  hasMask: boolean
  isOverride: boolean
}

export interface BlendScratchPool {
  readonly sample: MutableTrackSample
  readonly tmpA: MutableQuat
  readonly tmpB: MutableQuat
  readonly tmpC: MutableQuat
  readonly bonePool: MutableBlendBone[]
  readonly activeList: MutableBlendBone[]
  readonly boneByName: Map<string, MutableBlendBone>
  readonly basePoseLower: Map<string, EvaluatedBonePose>
  readonly maskLower: Set<string>
  readonly additiveQueue: { layer: AnimationBlendLayer; weight: number }[]
  readonly sampleCtx: BlendSampleCtx
  readonly layerPass: BlendLayerPassState
  readonly evalRun: ClipTracksEvalRun
  visitorsReady: boolean
  nonAddVisitor: (track: CompiledBoneTrack, s: MutableTrackSample) => void
  addVisitor: (track: CompiledBoneTrack, s: MutableTrackSample) => void
}

const BLEND_POOL_CACHE = new WeakMap<Map<string, EvaluatedBonePose>, BlendScratchPool>()

function createBlendPool(): BlendScratchPool {
  const runner = createTrackSampleRunner()
  const noop = (): void => undefined
  const pool: BlendScratchPool = {
    sample: runner.out,
    tmpA: { x: 0, y: 0, z: 0, w: 1 },
    tmpB: { x: 0, y: 0, z: 0, w: 1 },
    tmpC: { x: 0, y: 0, z: 0, w: 1 },
    bonePool: [],
    activeList: [],
    boneByName: new Map(),
    basePoseLower: new Map(),
    maskLower: new Set(),
    additiveQueue: [],
    sampleCtx: undefined as unknown as BlendSampleCtx,
    layerPass: { maskBones: undefined, hasMask: false, isOverride: false },
    evalRun: { opts: undefined, runner, visitor: noop },
    visitorsReady: false,
    nonAddVisitor: noop,
    addVisitor: noop
  }
  const sampleCtx: BlendSampleCtx = {
    s: runner.out,
    weight: 1,
    order: 'ZYX',
    shortestPath: true,
    pool,
    basePose: undefined
  }
  ;(pool as { sampleCtx: BlendSampleCtx }).sampleCtx = sampleCtx
  return pool
}

export function acquireBlendPool(outPoses: Map<string, EvaluatedBonePose>): BlendScratchPool {
  let pool = BLEND_POOL_CACHE.get(outPoses)
  if (!pool) {
    pool = createBlendPool()
    BLEND_POOL_CACHE.set(outPoses, pool)
  }
  pool.activeList.length = 0
  pool.boneByName.clear()
  pool.basePoseLower.clear()
  pool.additiveQueue.length = 0
  return pool
}

function resetBoneFields(bone: MutableBlendBone, boneName: string): void {
  bone.boneName = boneName
  bone.hasBasePos = false
  bone.bpx = 0
  bone.bpy = 0
  bone.bpz = 0
  bone.hasPos = false
  bone.px = 0
  bone.py = 0
  bone.pz = 0
  bone.posWeight = 0
  bone.hasBaseRot = false
  bone.brx = 0
  bone.bry = 0
  bone.brz = 0
  bone.brw = 1
  bone.hasRot = false
  bone.rx = 0
  bone.ry = 0
  bone.rz = 0
  bone.rw = 1
  bone.rotWeight = 0
  bone.hasBaseScale = false
  bone.bsx = 1
  bone.bsy = 1
  bone.bsz = 1
  bone.hasScale = false
  bone.sx = 1
  bone.sy = 1
  bone.sz = 1
  bone.scaleWeight = 0
  bone.finalized = false
}

export function getOrAllocBone(pool: BlendScratchPool, boneName: string): MutableBlendBone {
  // 按小写键归一骨骼查找，保留首次出现的规范名称
  const keyLower = boneName.toLowerCase()
  let bone = pool.boneByName.get(keyLower)
  if (bone) return bone
  const idx = pool.activeList.length
  bone = pool.bonePool[idx]
  if (!bone) {
    bone = {
      boneName,
      hasBasePos: false,
      bpx: 0,
      bpy: 0,
      bpz: 0,
      hasPos: false,
      px: 0,
      py: 0,
      pz: 0,
      posWeight: 0,
      hasBaseRot: false,
      brx: 0,
      bry: 0,
      brz: 0,
      brw: 1,
      hasRot: false,
      rx: 0,
      ry: 0,
      rz: 0,
      rw: 1,
      rotWeight: 0,
      hasBaseScale: false,
      bsx: 1,
      bsy: 1,
      bsz: 1,
      hasScale: false,
      sx: 1,
      sy: 1,
      sz: 1,
      scaleWeight: 0,
      finalized: false
    }
    pool.bonePool.push(bone)
  } else {
    resetBoneFields(bone, boneName)
  }
  pool.activeList.push(bone)
  pool.boneByName.set(keyLower, bone)
  return bone
}
