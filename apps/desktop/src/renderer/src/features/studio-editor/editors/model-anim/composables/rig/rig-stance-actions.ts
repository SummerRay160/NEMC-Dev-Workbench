/** 战斗基准姿态动作句柄：支持从当前视口姿态捕获、清除与一键烘焙写入动作片段。 */
import {
  bakeStancePoseToClip,
  eulerFromQuat,
  type AnimationBlendLayer,
  type AnimationClip,
  type EulerOrder,
  type ModelFormatProfile,
  type SceneDocument,
  type StancePoseBoneOffset,
  type Vec3
} from '@workbench/mc-model-anim-engine'
import {
  evaluateComposedAnimPoses,
  type EvaluatedBonePose
} from '../viewport-eval/animation-pose-eval'
import type { UseRigPhysicsReturn } from './use-rig-physics'

interface RigStanceActionsInput {
  readonly getDoc: () => SceneDocument | null
  readonly getProfile: () => ModelFormatProfile | null
  readonly getClips: () => readonly AnimationClip[]
  readonly getClipId: () => string | null
  readonly getCurrentTime: () => number
  readonly getVars: () => Readonly<Record<string, number>>
  readonly getLayers?: () => readonly AnimationBlendLayer[] | undefined
  readonly rigPhysics?: UseRigPhysicsReturn
  readonly commitClips: (next: readonly AnimationClip[]) => Promise<void>
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const round4 = (n: number): number => (Object.is(n, -0) ? 0 : Number(n.toFixed(4)))
const roundVec3 = (v: Vec3): Vec3 => [round4(v[0]), round4(v[1]), round4(v[2])]
const isNonZeroVec3 = (v: Vec3): boolean =>
  Math.abs(v[0]) > 1e-5 || Math.abs(v[1]) > 1e-5 || Math.abs(v[2]) > 1e-5

function poseToStanceOffset(
  pose: EvaluatedBonePose,
  order: EulerOrder
): StancePoseBoneOffset | null {
  const position =
    pose.position && isNonZeroVec3(pose.position) ? roundVec3(pose.position) : undefined
  const rawRot =
    pose.rotationDeg ?? (pose.rotationQuat ? eulerFromQuat(pose.rotationQuat, order) : undefined)
  const rotation = rawRot && isNonZeroVec3(rawRot) ? roundVec3(rawRot) : undefined
  if (!position && !rotation) return null
  return {
    ...(position ? { position } : {}),
    ...(rotation ? { rotation } : {})
  }
}

function buildBoneOffsetsFromPoses(
  poses: ReadonlyMap<string, EvaluatedBonePose>,
  order: EulerOrder
): Record<string, StancePoseBoneOffset> {
  const offsets: Record<string, StancePoseBoneOffset> = {}
  for (const [boneName, pose] of poses.entries()) {
    if (!boneName || FORBIDDEN_KEYS.has(boneName)) continue
    const entry = poseToStanceOffset(pose, order)
    if (!entry) continue
    Object.defineProperty(offsets, boneName, {
      value: entry,
      enumerable: true,
      configurable: true,
      writable: true
    })
  }
  return offsets
}

/** 创建战斗基准姿态捕获、清除与烘焙至关键帧的动作回调。 */
export function createRigStanceActions(opts: RigStanceActionsInput) {
  const captureStancePose = (): void => {
    const rp = opts.rigPhysics
    const doc = opts.getDoc()
    if (!rp || !doc) return
    const profile = opts.getProfile() ?? undefined
    const clips = opts.getClips()
    const clip = clips.find((c) => c.id === opts.getClipId()) ?? clips[0] ?? null
    const poses = evaluateComposedAnimPoses({
      clip,
      timeSec: opts.getCurrentTime(),
      vars: opts.getVars(),
      doc,
      profile,
      layers: opts.getLayers?.(),
      stanceBasePose: rp.stanceBasePose.value
    })
    const order = profile?.eulerOrder ?? 'ZYX'
    rp.setStanceBasePose(
      {
        enabled: true,
        squatDepth: 0,
        armBend: 0,
        boneOffsets: buildBoneOffsetsFromPoses(poses, order)
      },
      { recomputeFromDepth: false }
    )
  }

  const clearStancePose = (): void => {
    opts.rigPhysics?.setStanceBasePose({
      enabled: false,
      squatDepth: 0,
      armBend: 0,
      boneOffsets: {}
    })
  }

  const bakeStanceToClip = async (): Promise<void> => {
    const rp = opts.rigPhysics
    if (!rp) return
    const clips = opts.getClips()
    const clipId = opts.getClipId()
    const activeClip = clips.find((c) => c.id === clipId) ?? clips[0]
    const stance = rp.stanceBasePose.value
    if (!activeClip || Object.keys(stance.boneOffsets).length === 0) return
    const bakedClip = bakeStancePoseToClip(activeClip, stance, {
      timeSec: opts.getCurrentTime(),
      eulerOrder: opts.getProfile()?.eulerOrder
    })
    const nextClips = clips.map((c) => (c.id === bakedClip.id ? bakedClip : c))
    await opts.commitClips(nextClips)
    rp.setStanceBasePose({
      enabled: false,
      squatDepth: 0,
      armBend: 0,
      boneOffsets: {}
    })
  }

  return { captureStancePose, clearStancePose, bakeStanceToClip }
}
