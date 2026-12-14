/** 次级弹簧模拟前的骨骼链拓扑解析、姿态合成与防穿模几何方向计算辅助。 */
import { evaluateClipPose } from '../animation'
import type {
  AnimationClip,
  BoneGroupNode,
  CubeNode,
  EulerOrder,
  Mat4Tuple,
  SceneDocument,
  Vec3,
  Vec4
} from '../ir'
import type { RigSecondarySpringChain } from '../ir/rig'
import {
  eulerFromQuat,
  mat4Identity,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  quatRotateVec3,
  vec3Add,
  vec3Cross,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  type FkBonePoseInput,
  type FkBoneTransform
} from '../math'

export interface SpringBoneMeta {
  readonly node: BoneGroupNode
  readonly localAxis: Vec3
  readonly length: number
}

export interface MutableSpringState {
  tipPos: Vec3
  tipVel: Vec3
  prevDeg: Vec3 | null
}

function findBoneNode(doc: SceneDocument, name: string): BoneGroupNode | null {
  const lower = name.toLowerCase()
  for (const n of Object.values(doc.nodes)) {
    if (n.kind === 'group' && n.name.toLowerCase() === lower) return n
  }
  return null
}

function findFk(
  fkMap: ReadonlyMap<string, FkBoneTransform>,
  name: string
): FkBoneTransform | undefined {
  const lower = name.toLowerCase()
  for (const entry of fkMap.values()) {
    if (entry.boneName.toLowerCase() === lower) return entry
  }
  return undefined
}

export function findPoseLower(
  poses: ReadonlyMap<string, FkBonePoseInput>,
  name: string
): FkBonePoseInput | undefined {
  const direct = poses.get(name)
  if (direct) return direct
  const lower = name.toLowerCase()
  for (const [k, v] of poses.entries()) {
    if (k.toLowerCase() === lower) return v
  }
  return undefined
}

function inferLeafDirection(doc: SceneDocument, node: BoneGroupNode): Vec3 {
  let [sumX, sumY, sumZ, count] = [0, 0, 0, 0]
  for (const cid of node.children) {
    const child = doc.nodes[cid] as CubeNode | undefined
    if (child?.kind !== 'cube') continue
    sumX += (child.from[0] + child.to[0]) * 0.5 - node.origin[0]
    sumY += (child.from[1] + child.to[1]) * 0.5 - node.origin[1]
    sumZ += (child.from[2] + child.to[2]) * 0.5 - node.origin[2]
    count += 1
  }
  if (count === 0) return [0, -4, 0]
  const avg: Vec3 = [sumX / count, sumY / count, sumZ / count]
  return vec3Length(avg) > 0.25 ? avg : [0, -4, 0]
}

/** 解析次级弹簧链各骨骼的本地静止轴向与等效摆臂长度。 */
export function resolveChainMeta(
  doc: SceneDocument,
  chain: RigSecondarySpringChain
): SpringBoneMeta[] {
  const nodes: BoneGroupNode[] = []
  for (const name of chain.boneNames) {
    const found = findBoneNode(doc, name)
    if (found) nodes.push(found)
  }
  return nodes.map((node, i) => {
    const next = nodes[i + 1]
    const rawVec = next ? vec3Sub(next.origin, node.origin) : inferLeafDirection(doc, node)
    const length = Math.max(1, vec3Length(rawVec))
    const localAxis = vec3Length(rawVec) > 1e-4 ? vec3Normalize(rawVec) : ([0, -1, 0] as Vec3)
    return { node, localAxis, length }
  })
}

export function quatFromTwoVectors(u: Vec3, v: Vec3): Vec4 {
  const nu = vec3Normalize(u)
  const nv = vec3Normalize(v)
  const dot = vec3Dot(nu, nv)
  if (dot > 0.999999) return [0, 0, 0, 1]
  if (dot < -0.999999) {
    const ortho = Math.abs(nu[0]) < 0.9 ? ([1, 0, 0] as Vec3) : ([0, 1, 0] as Vec3)
    const ax = vec3Normalize(vec3Cross(nu, ortho))
    return [ax[0], ax[1], ax[2], 0]
  }
  const c = vec3Cross(nu, nv)
  return quatNormalize([c[0], c[1], c[2], 1 + dot])
}

export function clampDirectionCone(
  restDir: Vec3,
  dir: Vec3,
  maxAngleRad: number
): { readonly dir: Vec3; readonly clamped: boolean } {
  const cosAng = Math.max(-1, Math.min(1, vec3Dot(restDir, dir)))
  if (Math.acos(cosAng) <= maxAngleRad) return { dir, clamped: false }
  const perp = vec3Sub(dir, vec3Scale(restDir, cosAng))
  const pLen = vec3Length(perp)
  if (pLen <= 1e-8) return { dir: restDir, clamped: true }
  const scale = Math.sin(maxAngleRad) / pLen
  return {
    dir: vec3Normalize(vec3Add(vec3Scale(restDir, Math.cos(maxAngleRad)), vec3Scale(perp, scale))),
    clamped: true
  }
}

function resolvePoseQuat(pose: FkBonePoseInput, order: EulerOrder): Vec4 | null {
  if (pose.rotationQuat) return pose.rotationQuat
  return pose.rotationDeg ? quatFromEuler(pose.rotationDeg, order) : null
}

function composeOptionalQuat(
  base: FkBonePoseInput,
  anim: FkBonePoseInput,
  order: EulerOrder
): Vec4 | undefined {
  const qBase = resolvePoseQuat(base, order)
  const qAnim = resolvePoseQuat(anim, order)
  if (qBase && qAnim) return quatNormalize(quatMultiply(qBase, qAnim))
  return qAnim ?? qBase ?? undefined
}

function composeBaseAndAnimPose(
  base: FkBonePoseInput,
  anim: FkBonePoseInput | undefined,
  order: EulerOrder
): FkBonePoseInput {
  if (!anim) return base
  const position =
    base.position && anim.position
      ? vec3Add(base.position, anim.position)
      : (anim.position ?? base.position)
  const rotationQuat = composeOptionalQuat(base, anim, order)
  const rotationDeg = rotationQuat ? eulerFromQuat(rotationQuat, order) : undefined
  const scale = anim.scale ?? base.scale
  return {
    ...(position ? { position } : {}),
    ...(rotationDeg ? { rotationDeg } : {}),
    ...(rotationQuat ? { rotationQuat } : {}),
    ...(scale ? { scale } : {})
  }
}

/** 合成基线姿态与动画片段求值姿态（不覆盖既有动画帧）。 */
export function buildCombinedPoses(opts: {
  readonly clip: AnimationClip
  readonly t: number
  readonly doc: SceneDocument
  readonly basePoses?: ReadonlyMap<string, FkBonePoseInput>
  readonly order: EulerOrder
}): Map<string, FkBonePoseInput> {
  const poses = new Map<string, FkBonePoseInput>()
  const evalPoses = evaluateClipPose(opts.clip, opts.t, { doc: opts.doc, eulerOrder: opts.order })
  const lowerToKey = new Map<string, string>()
  for (const [k, v] of evalPoses.entries()) {
    poses.set(k, v)
    lowerToKey.set(k.toLowerCase(), k)
  }
  if (opts.basePoses) {
    for (const [k, baseVal] of opts.basePoses.entries()) {
      const key = lowerToKey.get(k.toLowerCase()) ?? k
      poses.set(key, composeBaseAndAnimPose(baseVal, poses.get(key), opts.order))
    }
  }
  return poses
}

export function initSpringStates(
  metas: readonly SpringBoneMeta[],
  fkMap: ReadonlyMap<string, FkBoneTransform>
): MutableSpringState[] {
  return metas.map((m) => {
    const fk = findFk(fkMap, m.node.name)
    const origin = fk?.worldPos ?? m.node.origin
    const dir = vec3Normalize(quatRotateVec3(fk?.worldQuat ?? [0, 0, 0, 1], m.localAxis))
    return { tipPos: vec3Add(origin, vec3Scale(dir, m.length)), tipVel: [0, 0, 0], prevDeg: null }
  })
}

export function resolveRootParentFrame(
  doc: SceneDocument,
  fkMap: ReadonlyMap<string, FkBoneTransform>,
  opts: { readonly firstNode: BoneGroupNode | undefined; readonly fallbackName: string }
): { readonly mat: Mat4Tuple; readonly quat: Vec4; readonly origin: Vec3 } {
  const parentNode = opts.firstNode?.parentId ? doc.nodes[opts.firstNode.parentId] : undefined
  const parentName = parentNode?.kind === 'group' ? parentNode.name : opts.fallbackName
  const fk = findFk(fkMap, parentName)
  return {
    mat: fk?.worldMat ?? mat4Identity(),
    quat: fk?.worldQuat ?? [0, 0, 0, 1],
    origin: parentNode?.kind === 'group' ? parentNode.origin : [0, 0, 0]
  }
}
