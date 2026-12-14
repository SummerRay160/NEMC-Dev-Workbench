/** 骨骼变换空间切换与区间烘焙：支持 local / world / parent_override 间无损转换。 */
import { evaluateClipPose } from '../animation'
import type { AnimationClip, BoneGroupNode, EulerOrder, SceneDocument, Vec3, Vec4 } from '../ir'
import {
  eulerFromQuat,
  mat4Identity,
  mat4Invert,
  mat4TransformPoint,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  solveSceneForwardKinematics,
  vec3Sub,
  type FkBonePoseInput,
  type FkBoneTransform
} from '../math'
import { getFormatProfile } from '../profile'
import {
  runBakeBoneTransformSpaceRange,
  type BakeSpaceRangeOptions,
  type BoneTransformSpace,
  type SpaceSwitchOptions,
  type SpaceSwitchResult
} from './space-switch-range'

export type { BakeSpaceRangeOptions, BoneTransformSpace, SpaceSwitchOptions, SpaceSwitchResult }

const quatConj = (q: Vec4): Vec4 => [-q[0], -q[1], -q[2], q[3]]

function findBoneNode(doc: SceneDocument, boneName: string): BoneGroupNode | null {
  const lower = boneName.toLowerCase()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === 'group' && node.name.toLowerCase() === lower) return node
  }
  return null
}

function findFkByName(
  fkMap: ReadonlyMap<string, FkBoneTransform>,
  boneName: string
): FkBoneTransform | undefined {
  const lower = boneName.toLowerCase()
  for (const entry of fkMap.values()) {
    if (entry.boneName.toLowerCase() === lower) return entry
  }
  return undefined
}

function findPose(
  poses: ReadonlyMap<string, FkBonePoseInput>,
  boneName: string
): FkBonePoseInput | undefined {
  const direct = poses.get(boneName)
  if (direct) return direct
  const lower = boneName.toLowerCase()
  for (const [k, v] of poses.entries()) {
    if (k.toLowerCase() === lower) return v
  }
  return undefined
}

function isSelfOrDescendantBone(
  doc: SceneDocument,
  ancestor: BoneGroupNode,
  candidateName: string
): boolean {
  const candidate = findBoneNode(doc, candidateName)
  if (!candidate) return false
  if (candidate.id === ancestor.id) return true
  const visited = new Set<string>([candidate.id])
  let curId = candidate.parentId
  while (curId && !visited.has(curId)) {
    if (curId === ancestor.id) return true
    visited.add(curId)
    curId = doc.nodes[curId]?.parentId ?? null
  }
  return false
}

function sanitizeSpace(
  doc: SceneDocument,
  boneNode: BoneGroupNode,
  space: BoneTransformSpace
): BoneTransformSpace {
  if (typeof space === 'object' && isSelfOrDescendantBone(doc, boneNode, space.parentBoneName)) {
    return 'local'
  }
  return space
}

function mergePoses(opts: {
  readonly clip: AnimationClip
  readonly time: number
  readonly doc: SceneDocument
  readonly basePoses?: ReadonlyMap<string, FkBonePoseInput>
  readonly eulerOrder?: EulerOrder
}): Map<string, FkBonePoseInput> {
  const evaluated = evaluateClipPose(opts.clip, opts.time, {
    doc: opts.doc,
    eulerOrder: opts.eulerOrder
  })
  const out = new Map<string, FkBonePoseInput>()
  const lowerToKey = new Map<string, string>()
  for (const [k, v] of evaluated.entries()) {
    out.set(k, v)
    lowerToKey.set(k.toLowerCase(), k)
  }
  if (opts.basePoses) {
    for (const [k, v] of opts.basePoses.entries()) {
      const canonical = lowerToKey.get(k.toLowerCase()) ?? k
      out.set(canonical, v)
    }
  }
  return out
}

function resolveQuatFromPose(
  pose: FkBonePoseInput | undefined,
  fallback: Vec4,
  order: EulerOrder
): Vec4 {
  if (pose?.rotationQuat) return quatNormalize(pose.rotationQuat)
  if (pose?.rotationDeg) return quatFromEuler(pose.rotationDeg, order)
  return fallback
}

function resolveWorldPose(opts: {
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly poses: ReadonlyMap<string, FkBonePoseInput>
  readonly boneName: string
  readonly fromSpace: BoneTransformSpace
  readonly order: EulerOrder
}): {
  readonly worldPos: Vec3
  readonly worldQuat: Vec4
  readonly boneFk: FkBoneTransform | undefined
} {
  const boneFk = findFkByName(opts.fkMap, opts.boneName)
  const fallbackPos: Vec3 = boneFk?.worldPos ?? [0, 0, 0]
  const fallbackQuat: Vec4 = boneFk?.worldQuat ?? [0, 0, 0, 1]
  if (opts.fromSpace === 'local') {
    return { worldPos: fallbackPos, worldQuat: fallbackQuat, boneFk }
  }
  const pose = findPose(opts.poses, opts.boneName)
  if (opts.fromSpace === 'world') {
    return {
      worldPos: pose?.position ?? fallbackPos,
      worldQuat: resolveQuatFromPose(pose, fallbackQuat, opts.order),
      boneFk
    }
  }
  const overrideFk = findFkByName(opts.fkMap, opts.fromSpace.parentBoneName)
  if (!overrideFk) return { worldPos: fallbackPos, worldQuat: fallbackQuat, boneFk }
  const relPos: Vec3 = pose?.position ?? [0, 0, 0]
  const relQuat = resolveQuatFromPose(pose, [0, 0, 0, 1], opts.order)
  return {
    worldPos: mat4TransformPoint(overrideFk.worldMat, relPos),
    worldQuat: quatNormalize(quatMultiply(overrideFk.worldQuat, relQuat)),
    boneFk
  }
}

interface TargetSpaceContext {
  readonly doc: SceneDocument
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly boneNode: BoneGroupNode
  readonly boneFk: FkBoneTransform | undefined
  readonly worldPos: Vec3
  readonly worldQuat: Vec4
  readonly toSpace: BoneTransformSpace
  readonly order: EulerOrder
}

function convertWorldToLocalSpace(ctx: TargetSpaceContext): SpaceSwitchResult {
  const parentMat = ctx.boneFk?.parentWorldMat ?? mat4Identity()
  const parentOrigin = ctx.boneFk?.parentOrigin ?? [0, 0, 0]
  const parentNode = ctx.boneNode.parentId ? ctx.doc.nodes[ctx.boneNode.parentId] : undefined
  const parentFk =
    parentNode?.kind === 'group' ? findFkByName(ctx.fkMap, parentNode.name) : undefined
  const parentQuat: Vec4 = parentFk?.worldQuat ?? [0, 0, 0, 1]
  const invParent = mat4Invert(parentMat) ?? mat4Identity()
  const localAnchor = mat4TransformPoint(invParent, ctx.worldPos)
  const position = vec3Sub(localAnchor, vec3Sub(ctx.boneNode.origin, parentOrigin))
  const localQuat = quatNormalize(quatMultiply(quatConj(parentQuat), ctx.worldQuat))
  const totalLocalEuler = eulerFromQuat(localQuat, ctx.order)
  return {
    position,
    rotationDeg: vec3Sub(totalLocalEuler, ctx.boneNode.rotation),
    worldPos: ctx.worldPos,
    worldQuat: ctx.worldQuat
  }
}

function convertWorldToParentOverride(
  ctx: TargetSpaceContext,
  parentBoneName: string
): SpaceSwitchResult {
  const overrideFk = findFkByName(ctx.fkMap, parentBoneName)
  const invOverride = (overrideFk ? mat4Invert(overrideFk.worldMat) : null) ?? mat4Identity()
  const overrideQuat: Vec4 = overrideFk?.worldQuat ?? [0, 0, 0, 1]
  const position = mat4TransformPoint(invOverride, ctx.worldPos)
  const relQuat = quatNormalize(quatMultiply(quatConj(overrideQuat), ctx.worldQuat))
  return {
    position,
    rotationDeg: eulerFromQuat(relQuat, ctx.order),
    worldPos: ctx.worldPos,
    worldQuat: ctx.worldQuat
  }
}

function convertWorldToTargetSpace(ctx: TargetSpaceContext): SpaceSwitchResult {
  if (ctx.toSpace === 'world') {
    return {
      position: ctx.worldPos,
      rotationDeg: eulerFromQuat(ctx.worldQuat, ctx.order),
      worldPos: ctx.worldPos,
      worldQuat: ctx.worldQuat
    }
  }
  if (ctx.toSpace === 'local') return convertWorldToLocalSpace(ctx)
  return convertWorldToParentOverride(ctx, ctx.toSpace.parentBoneName)
}

/** 在指定帧将骨骼位姿从源空间无损切换至目标空间（保持世界坐标与朝向不变）。 */
export function switchBoneTransformSpace(opts: SpaceSwitchOptions): SpaceSwitchResult {
  const order = opts.eulerOrder ?? getFormatProfile(opts.doc.formatId).eulerOrder
  const boneNode = findBoneNode(opts.doc, opts.boneName)
  if (!boneNode) {
    return {
      position: [0, 0, 0],
      rotationDeg: [0, 0, 0],
      worldPos: [0, 0, 0],
      worldQuat: [0, 0, 0, 1]
    }
  }
  const safeFrom = sanitizeSpace(opts.doc, boneNode, opts.fromSpace)
  const safeTo = sanitizeSpace(opts.doc, boneNode, opts.toSpace)
  const poses = mergePoses({
    clip: opts.clip,
    time: opts.time,
    doc: opts.doc,
    basePoses: opts.basePoses,
    eulerOrder: order
  })
  const fkMap = solveSceneForwardKinematics(opts.doc, { poses, eulerOrder: order })
  const resolved = resolveWorldPose({
    fkMap,
    poses,
    boneName: boneNode.name,
    fromSpace: safeFrom,
    order
  })
  return convertWorldToTargetSpace({
    doc: opts.doc,
    fkMap,
    boneNode,
    boneFk: resolved.boneFk,
    worldPos: resolved.worldPos,
    worldQuat: resolved.worldQuat,
    toSpace: safeTo,
    order
  })
}

/** 在时间区间内烘焙空间切换轨迹，保持世界空间锁定或父空间跟随并解缠欧拉角。 */
export function bakeBoneTransformSpaceRange(opts: BakeSpaceRangeOptions): AnimationClip {
  const boneNode = findBoneNode(opts.doc, opts.boneName)
  if (!boneNode) return opts.clip
  const safeOpts: BakeSpaceRangeOptions = {
    ...opts,
    fromSpace: sanitizeSpace(opts.doc, boneNode, opts.fromSpace),
    toSpace: sanitizeSpace(opts.doc, boneNode, opts.toSpace)
  }
  return runBakeBoneTransformSpaceRange(safeOpts, {
    findBoneNode,
    findFkByName,
    mergePoses,
    convertWorldToTargetSpace,
    switchBoneTransformSpace
  })
}
