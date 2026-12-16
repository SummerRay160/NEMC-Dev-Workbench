/** 躯干三骨（pelvis/waist/chest）与四肢两骨（肘/膝及外衣袖套）枢轴对齐 Smoothstep 权重与 DQS 蒙皮方案。 */
import type { Mat4Tuple, Vec3 } from '../ir'
import { mat4Invert } from '../math'
import type { DqsSkinPlan, DqsVertexWeightSample, SkinnedVoxelMeshData } from './dqs-skinning'
import {
  buildSubdividedSkinnedBoxData,
  type SkinnedCubeInput,
  type SkinnedVoxelBuildOptions
} from './skinned-voxel-geometry'

export type TorsoWeightCurve = 'smoothstep' | 'bernstein'

export interface TorsoSkinPlanOptions {
  readonly boneNames?: readonly string[]
  readonly bonePivotYs: readonly number[]
  readonly ringCount?: 6 | 7 | 8
  readonly isOuterLayer?: boolean
  readonly coreRangeY?: readonly [number, number]
  readonly weightCurve?: TorsoWeightCurve
  readonly rangeY?: readonly [number, number]
  readonly boneBindOrigins?: readonly Vec3[]
  readonly boneBindWorldMatrices?: readonly ArrayLike<number>[]
}

export interface LimbSkinPlanOptions {
  readonly upperBoneName: string
  readonly lowerBoneName: string
  readonly upperPivotY: number
  readonly hingePivotY: number
  readonly blendHalfWindow?: number
  readonly lockLowerBelowY?: number
  readonly ringCount?: 6 | 7 | 8
  readonly isOuterLayer?: boolean
  readonly coreRangeY?: readonly [number, number]
  readonly boneBindOrigins?: readonly [Vec3, Vec3]
  readonly boneBindWorldMatrices?: readonly [ArrayLike<number>, ArrayLike<number>]
}

export interface HandheldAttachmentPlanOptions {
  readonly ringCount?: 6 | 7 | 8
  readonly pivotY?: number
  readonly boneBindOrigin?: Vec3
  readonly boneBindWorldMatrix?: ArrayLike<number>
}

export interface HumanoidLimbDqsSpec {
  readonly upperBoneName: string
  readonly lowerBoneName: string
  readonly upperPivot: Vec3
  readonly hingePivot: Vec3
  readonly itemChildName?: string
}

const IDENTITY_F32 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const
const clamp01 = (v: number): number => (v <= 0 ? 0 : v >= 1 ? 1 : v)

/** 标准 C^1 平滑阶跃函数：3t^2 - 2t^3（端点导数为 0）。 */
export function smoothstep01(t: number): number {
  const c = clamp01(t)
  return c * c * (3 - 2 * c)
}

/** 计算三骨躯干（pelvis / waist / chest）在世界高度 y 处的枢轴对齐 Smoothstep 权重。 */
export function computeThreeBoneTorsoWeights(
  y: number,
  pivotYs: readonly [number, number, number]
): readonly [number, number, number] {
  const [yPelvis, yWaist, yChest] = pivotYs
  if (y <= yPelvis) return [1, 0, 0]
  if (y < yWaist) {
    const t = smoothstep01((y - yPelvis) / Math.max(1e-6, yWaist - yPelvis))
    return [1 - t, t, 0]
  }
  if (y < yChest) {
    const t = smoothstep01((y - yWaist) / Math.max(1e-6, yChest - yWaist))
    return [0, 1 - t, t]
  }
  return [0, 0, 1]
}

/** 计算两骨躯干（或升序两骨链）在世界高度 y 处的枢轴对齐 Smoothstep 权重。 */
export function computeTwoBoneTorsoWeights(
  y: number,
  pivotYs: readonly [number, number]
): readonly [number, number] {
  const [y0, y1] = pivotYs
  if (y <= y0) return [1, 0]
  if (y >= y1) return [0, 1]
  const t = smoothstep01((y - y0) / Math.max(1e-6, y1 - y0))
  return [1 - t, t]
}

/** 计算三骨二次 Bernstein C^∞ 权重（w = [(1-u)^2, 2u(1-u), u^2]）。 */
export function computeBernsteinTorsoWeights(
  y: number,
  rangeY: readonly [number, number]
): readonly [number, number, number] {
  const u = clamp01((y - rangeY[0]) / Math.max(1e-6, rangeY[1] - rangeY[0]))
  const oneMinusU = 1 - u
  return [oneMinusU * oneMinusU, 2 * u * oneMinusU, u * u]
}

/** 计算肢体两骨（上臂/前臂或大腿/小腿）在世界高度 y 处的肘/膝枢轴 Smoothstep 权重。 */
export function computeTwoBoneLimbWeights(
  y: number,
  opts: { readonly pivotY: number; readonly halfWindow: number; readonly lockLowerBelowY?: number }
): readonly [number, number] {
  if (opts.lockLowerBelowY !== undefined && y <= opts.lockLowerBelowY) return [0, 1]
  const effHalf =
    opts.lockLowerBelowY !== undefined
      ? Math.max(0.25, Math.min(opts.halfWindow, opts.pivotY - opts.lockLowerBelowY))
      : Math.max(0.25, opts.halfWindow)
  const low = opts.pivotY - effHalf
  const high = opts.pivotY + effHalf
  if (y <= low) return [0, 1]
  if (y >= high) return [1, 0]
  const t = smoothstep01((y - low) / Math.max(1e-6, high - low))
  return [t, 1 - t]
}

function buildTranslationInvF32(origin: Vec3): Float32Array {
  return new Float32Array([
    1,
    0,
    0,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    1,
    0,
    -origin[0],
    -origin[1],
    -origin[2],
    1
  ])
}

function buildBindWorldMatricesInv(opts: {
  readonly count: number
  readonly bonePivotYs: readonly number[]
  readonly boneBindOrigins?: readonly Vec3[]
  readonly boneBindWorldMatrices?: readonly ArrayLike<number>[]
}): readonly Float32Array[] {
  const out: Float32Array[] = []
  for (let i = 0; i < opts.count; i++) {
    const mat = opts.boneBindWorldMatrices?.[i]
    if (mat) {
      const tuple = Array.from({ length: 16 }, (_, k) => mat[k] ?? 0) as unknown as Mat4Tuple
      const inv = mat4Invert(tuple)
      out.push(inv ? new Float32Array(inv) : new Float32Array(IDENTITY_F32))
      continue
    }
    const origin = opts.boneBindOrigins?.[i] ?? [0, opts.bonePivotYs[i] ?? 0, 0]
    out.push(buildTranslationInvF32(origin))
  }
  return out
}

function resolveThreeBoneTorsoSample(y: number, opts: TorsoSkinPlanOptions): DqsVertexWeightSample {
  const y0 = opts.bonePivotYs[0] ?? 12
  const y1 = opts.bonePivotYs[1] ?? 16
  const y2 = opts.bonePivotYs[2] ?? 20
  const w =
    opts.weightCurve === 'bernstein'
      ? computeBernsteinTorsoWeights(y, opts.rangeY ?? opts.coreRangeY ?? [y0, y2 + (y2 - y1)])
      : computeThreeBoneTorsoWeights(y, [y0, y1, y2])
  return { indices: [0, 1, 2, 0], weights: [w[0], w[1], w[2], 0] }
}

/** 创建 2 骨或 3 骨躯干的 DQS 蒙皮绑定方案（默认 7 环、枢轴对齐 Smoothstep）。 */
export function createTorsoSkinPlan(opts: TorsoSkinPlanOptions): DqsSkinPlan {
  const isThree = opts.bonePivotYs.length >= 3
  const boneNames = opts.boneNames ?? (isThree ? ['pelvis', 'waist', 'chest'] : ['waist', 'chest'])
  const ringCount = opts.ringCount ?? 7
  const bindWorldMatricesInv = buildBindWorldMatricesInv({
    count: boneNames.length,
    bonePivotYs: opts.bonePivotYs,
    boneBindOrigins: opts.boneBindOrigins,
    boneBindWorldMatrices: opts.boneBindWorldMatrices
  })
  const evaluateWeights = (worldPos: Vec3): DqsVertexWeightSample => {
    const y = worldPos[1]
    if (isThree) return resolveThreeBoneTorsoSample(y, opts)
    const w = computeTwoBoneTorsoWeights(y, [opts.bonePivotYs[0] ?? 12, opts.bonePivotYs[1] ?? 18])
    return { indices: [0, 1, 0, 0], weights: [w[0], w[1], 0, 0] }
  }
  return {
    spec: {
      boneNames,
      bonePivotYs: opts.bonePivotYs,
      ringCount,
      isOuterLayer: opts.isOuterLayer,
      coreRangeY: opts.coreRangeY
    },
    bindWorldMatricesInv,
    evaluateWeights
  }
}

/** 创建四肢（上臂/前臂、大腿/小腿及外衣袖套/裤腿）两骨 DQS 蒙皮绑定方案。 */
export function createLimbSkinPlan(opts: LimbSkinPlanOptions): DqsSkinPlan {
  const boneNames = [opts.upperBoneName, opts.lowerBoneName] as const
  const bonePivotYs = [opts.upperPivotY, opts.hingePivotY] as const
  const halfWindow = opts.blendHalfWindow ?? 2.0
  const bindWorldMatricesInv = buildBindWorldMatricesInv({
    count: 2,
    bonePivotYs,
    boneBindOrigins: opts.boneBindOrigins,
    boneBindWorldMatrices: opts.boneBindWorldMatrices
  })
  return {
    spec: {
      boneNames,
      bonePivotYs,
      ringCount: opts.ringCount ?? 7,
      isOuterLayer: opts.isOuterLayer,
      coreRangeY: opts.coreRangeY
    },
    bindWorldMatricesInv,
    evaluateWeights: (worldPos: Vec3): DqsVertexWeightSample => {
      const w = computeTwoBoneLimbWeights(worldPos[1], {
        pivotY: opts.hingePivotY,
        halfWindow,
        lockLowerBelowY: opts.lockLowerBelowY
      })
      return { indices: [0, 1, 0, 0], weights: [w[0], w[1], 0, 0] }
    }
  }
}

/** 创建手持挂件锚点方案（将 rightItem / leftItem 区域严格锁定至对应 forearm 骨权重 1.0）。 */
export function createHandheldAttachmentPlan(
  forearmBoneName: string,
  opts: HandheldAttachmentPlanOptions = {}
): DqsSkinPlan {
  const pivotY = opts.pivotY ?? 14
  const bindWorldMatricesInv = buildBindWorldMatricesInv({
    count: 1,
    bonePivotYs: [pivotY],
    boneBindOrigins: opts.boneBindOrigin ? [opts.boneBindOrigin] : undefined,
    boneBindWorldMatrices: opts.boneBindWorldMatrix ? [opts.boneBindWorldMatrix] : undefined
  })
  return {
    spec: { boneNames: [forearmBoneName], bonePivotYs: [pivotY], ringCount: opts.ringCount ?? 6 },
    bindWorldMatricesInv,
    evaluateWeights: (): DqsVertexWeightSample => ({ indices: [0, 0, 0, 0], weights: [1, 0, 0, 0] })
  }
}

/** 构造细分 DQS 躯干（或躯干外衣层）体素网格。 */
export function buildSubdividedTorsoMesh(
  cube: SkinnedCubeInput,
  planOpts: TorsoSkinPlanOptions,
  buildOpts: SkinnedVoxelBuildOptions
): SkinnedVoxelMeshData {
  return buildSubdividedSkinnedBoxData(cube, createTorsoSkinPlan(planOpts), buildOpts)
}

/** 构造细分 DQS 肢体（或袖套/裤腿外衣层）体素网格。 */
export function buildSubdividedLimbMesh(
  cube: SkinnedCubeInput,
  planOpts: LimbSkinPlanOptions,
  buildOpts: SkinnedVoxelBuildOptions
): SkinnedVoxelMeshData {
  return buildSubdividedSkinnedBoxData(cube, createLimbSkinPlan(planOpts), buildOpts)
}

/** 返回标准 Steve / Alex 人偶四肢的 DQS 弯折枢轴与手持物子挂点规格。 */
export function resolveHumanoidDqsLimbSpecs(
  variant: 'steve' | 'alex' = 'steve'
): readonly HumanoidLimbDqsSpec[] {
  const armPivotY = variant === 'alex' ? 21.5 : 22
  return [
    {
      upperBoneName: 'rightArm',
      lowerBoneName: 'rightForearm',
      upperPivot: [5, armPivotY, 0],
      hingePivot: [5, 18, 2],
      itemChildName: 'rightItem'
    },
    {
      upperBoneName: 'leftArm',
      lowerBoneName: 'leftForearm',
      upperPivot: [-5, armPivotY, 0],
      hingePivot: [-5, 18, 2],
      itemChildName: 'leftItem'
    },
    {
      upperBoneName: 'rightLeg',
      lowerBoneName: 'rightShin',
      upperPivot: [2, 12, 0],
      hingePivot: [2, 6, -2]
    },
    {
      upperBoneName: 'leftLeg',
      lowerBoneName: 'leftShin',
      upperPivot: [-2, 12, 0],
      hingePivot: [-2, 6, -2]
    }
  ]
}
