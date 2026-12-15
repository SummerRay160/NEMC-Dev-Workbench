/** FBIK 内部预分配缓冲状态定义、效应器位掩码与命名草稿槽位索引（消除 Symbol 与魔法下标）。 */
import { createFkBufferWorkspace, type FkBufferWorkspace } from '../../math'

export const EFF_FLAG_UNDER_SPINE = 1
export const EFF_FLAG_TWO_BONE = 2
export const EFF_FLAG_PIN_POS = 4
export const EFF_FLAG_PIN_ROT = 8
export const EFF_FLAG_TORSO_FOLLOW = 16
export const EFF_FLAG_HAS_FLOOR = 32
export const EFF_FLAG_TIP_BONE = 64

export const SC_AIM_WEIGHT = 0
export const SC_DAMPING = 1
export const SC_GROUND_Y = 2
export const SC_HAS_GROUND_Y = 3
export const SC_SPINE_RECOVERY_ACTIVE = 4
export const SC_CHEST_PULL_ACTIVE = 5
export const SC_LOCK_PELVIS_LEGS = 6
export const SC_POSE_CTRL_MASK = 7
export const SC_EFF_SLOT = 31
export const SC_REQ_CHAIN_LEN = 41
export const SC_TOLERANCE = 42
export const SC_FILTER_MASK = 43
export const SC_AUX_SLOT = 44
export const SC_EFF_COUNT = 45
export const SC_SHOULDER_IDX = 46
export const SC_SHOULDER_REACH = 47
export const SC_FALLBACK_UPPER_IDX = 48
export const SC_FALLBACK_UPPER_REACH = 49
export const SC_MAX_RESIDUAL = 50
export const SC_MEAN_RESIDUAL = 51

export interface CompiledEffectorBuffers {
  readonly flags: Uint8Array
  readonly floats: Float64Array
  readonly poles: Float64Array
  readonly lookAt: Float64Array
  readonly poleRefIndices: Int32Array
  readonly initReach: Float64Array
  readonly baseTargetY: Float64Array
  readonly prevBendDirs: Float64Array
  readonly prevBendValid: Uint8Array
  readonly nextBendDirs: Float64Array
  readonly nextBendValid: Uint8Array
  readonly followWeights: Float64Array
}

export interface EffectorTopoCache {
  rigCtx: unknown
  count: number
  readonly names: (string | undefined)[]
  readonly indices: (number | undefined)[]
  readonly modes: (string | undefined)[]
  readonly lens: (number | undefined)[]
  readonly follows: (boolean | undefined)[]
  readonly topoFlags: Uint8Array
}

interface PoseControlBuffers {
  readonly torsoAim: Float64Array
  readonly pelvisRot: Float64Array
  readonly lookAt: Float64Array
  readonly chestPull: Float64Array
  readonly scratch: Float64Array
}

export interface FbikContextInternalState {
  readonly restFk: FkBufferWorkspace
  readonly roleTags: Uint8Array
  readonly armSides: Uint8Array
  readonly spineIndices: Int32Array
  readonly limbIndices: Int32Array
}

export interface FbikWorkspaceInternalState {
  readonly compiledEffectors: CompiledEffectorBuffers
  readonly effectorTopo: EffectorTopoCache
  readonly spineScratch: Float64Array
  readonly legCore: Float64Array
  readonly poseControls: PoseControlBuffers
}

/** 创建预分配的 FBIK 上下文内部缓冲状态。 */
export function createFbikContextInternal(boneCount: number): FbikContextInternalState {
  return {
    restFk: createFkBufferWorkspace(boneCount),
    roleTags: new Uint8Array(boneCount),
    armSides: new Uint8Array(boneCount),
    spineIndices: new Int32Array(3).fill(-1),
    limbIndices: new Int32Array(6).fill(-1)
  }
}

/** 创建预分配的 FBIK 工作区内部缓冲状态（稳态求解零堆分配）。 */
export function createFbikWorkspaceInternal(effectorCount: number): FbikWorkspaceInternalState {
  const n = effectorCount > 1 ? effectorCount : 1
  return {
    compiledEffectors: {
      flags: new Uint8Array(n),
      floats: new Float64Array(n * 4),
      poles: new Float64Array(n * 3),
      lookAt: new Float64Array(9),
      poleRefIndices: new Int32Array(n).fill(-1),
      initReach: new Float64Array(n),
      baseTargetY: new Float64Array(n),
      prevBendDirs: new Float64Array(n * 3),
      prevBendValid: new Uint8Array(n),
      nextBendDirs: new Float64Array(n * 3),
      nextBendValid: new Uint8Array(n),
      followWeights: new Float64Array(n)
    },
    effectorTopo: {
      rigCtx: null,
      count: -1,
      names: new Array<string | undefined>(n),
      indices: new Array<number | undefined>(n),
      modes: new Array<string | undefined>(n),
      lens: new Array<number | undefined>(n),
      follows: new Array<boolean | undefined>(n),
      topoFlags: new Uint8Array(n)
    },
    spineScratch: new Float64Array(56),
    legCore: new Float64Array(8),
    poseControls: {
      torsoAim: new Float64Array(12),
      pelvisRot: new Float64Array(9),
      lookAt: new Float64Array(11),
      chestPull: new Float64Array(36),
      scratch: new Float64Array(25)
    }
  }
}
