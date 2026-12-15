/** 纯 TypeScript 场景前向运动学求解器，与渲染器节点变换及 Locator 规则严格一致。 */
import type {
  BoneGroupNode,
  EulerOrder,
  LocatorNode,
  Mat4Tuple,
  SceneDocument,
  SceneNodeId,
  Vec3,
  Vec4
} from '../ir'
import { getFormatProfile } from '../profile'
import { mat4FromQuat, quatFromEuler, quatMultiply, quatNormalize } from './quat-euler'
import { mat4Identity, mat4Multiply, vec3Add, vec3Sub } from './vec-mat'

export {
  compileFkHierarchy,
  createFkBufferWorkspace,
  createFkLocalPoseBuffers,
  solveSceneFkIntoBuffers,
  type FkBufferWorkspace,
  type FkCompiledHierarchy,
  type FkLocalPoseBuffers
} from './scene-fk-buffers'

export interface FkBonePoseInput {
  readonly position?: Vec3
  readonly rotationDeg?: Vec3
  readonly rotationQuat?: Vec4
  readonly scale?: Vec3
}

export interface FkBoneTransform {
  readonly nodeId: SceneNodeId
  readonly boneName: string
  readonly worldPos: Vec3
  readonly worldQuat: Vec4
  readonly worldMat: Mat4Tuple
  readonly parentWorldMat: Mat4Tuple
  readonly parentOrigin: Vec3
}

export interface SolveSceneFkOptions {
  readonly poses?: ReadonlyMap<string, FkBonePoseInput>
  readonly eulerOrder?: EulerOrder
  readonly includeLocators?: boolean
}

function resolveLocatorScale(m: Mat4Tuple, baseScale: Vec3): Vec3 {
  let sx = Math.hypot(m[0], m[1], m[2])
  const sy = Math.hypot(m[4], m[5], m[6])
  const sz = Math.hypot(m[8], m[9], m[10])
  const det =
    m[0] * (m[5] * m[10] - m[9] * m[6]) -
    m[4] * (m[1] * m[10] - m[9] * m[2]) +
    m[8] * (m[1] * m[6] - m[5] * m[2])
  if (det < 0) sx = -sx
  const inv = (v: number): number => (Math.abs(v) > 1e-5 ? 1 / v : 1)
  return [baseScale[0] * inv(sx), baseScale[1] * inv(sy), baseScale[2] * inv(sz)]
}

interface FkVisitState {
  readonly doc: SceneDocument
  readonly order: EulerOrder
  readonly includeLocators: boolean
  readonly poseByLower: Map<string, FkBonePoseInput> | null
  readonly out: Map<SceneNodeId, FkBoneTransform>
  readonly visited: Set<SceneNodeId>
}

function resolveVisitTransform(
  node: BoneGroupNode | LocatorNode,
  pose: FkBonePoseInput | undefined,
  ctx: {
    readonly parentWorldMat: Mat4Tuple
    readonly parentOrigin: Vec3
    readonly order: EulerOrder
  }
) {
  const basePos = node.kind === 'group' ? node.origin : node.position
  const delta = vec3Sub(basePos, ctx.parentOrigin)
  const localPos = pose?.position ? vec3Add(delta, pose.position) : delta
  const localQuat = pose?.rotationQuat
    ? quatNormalize(quatMultiply(quatFromEuler(node.rotation, ctx.order), pose.rotationQuat))
    : quatFromEuler(
        pose?.rotationDeg ? vec3Add(node.rotation, pose.rotationDeg) : node.rotation,
        ctx.order
      )
  const rawScale: Vec3 = pose?.scale ?? [1, 1, 1]
  const effScale =
    node.kind === 'locator' && node.ignoreInheritedScale
      ? resolveLocatorScale(ctx.parentWorldMat, rawScale)
      : rawScale
  return { localPos, localQuat, effScale }
}

function visitFkNode(
  id: SceneNodeId,
  parentState: {
    readonly parentWorldMat: Mat4Tuple
    readonly parentWorldQuat: Vec4
    readonly parentOrigin: Vec3
  },
  state: FkVisitState
): void {
  if (state.visited.has(id)) return
  const node = state.doc.nodes[id]
  if (!node || (node.kind !== 'group' && (!state.includeLocators || node.kind !== 'locator')))
    return
  state.visited.add(id)
  const pose = state.poseByLower?.get(node.name.toLowerCase())
  const { localPos, localQuat, effScale } = resolveVisitTransform(node, pose, {
    parentWorldMat: parentState.parentWorldMat,
    parentOrigin: parentState.parentOrigin,
    order: state.order
  })
  const worldMat = mat4Multiply(
    parentState.parentWorldMat,
    mat4FromQuat(localQuat, localPos, effScale)
  )
  const worldQuat = quatNormalize(quatMultiply(parentState.parentWorldQuat, localQuat))
  state.out.set(node.id, {
    nodeId: node.id,
    boneName: node.name,
    worldPos: [worldMat[12], worldMat[13], worldMat[14]],
    worldQuat,
    worldMat,
    parentWorldMat: parentState.parentWorldMat,
    parentOrigin: parentState.parentOrigin
  })
  if (node.kind !== 'group') return
  for (const cid of node.children) {
    visitFkNode(
      cid,
      { parentWorldMat: worldMat, parentWorldQuat: worldQuat, parentOrigin: node.origin },
      state
    )
  }
}

/** 求解场景树在指定姿态下的所有骨骼（及可选定位点）世界变换。 */
export function solveSceneForwardKinematics(
  doc: SceneDocument,
  options: SolveSceneFkOptions = {}
): Map<SceneNodeId, FkBoneTransform> {
  const order = options.eulerOrder ?? getFormatProfile(doc.formatId).eulerOrder
  let poseByLower: Map<string, FkBonePoseInput> | null = null
  if (options.poses && options.poses.size > 0) {
    poseByLower = new Map()
    for (const [k, v] of options.poses.entries()) poseByLower.set(k.toLowerCase(), v)
  }
  const out = new Map<SceneNodeId, FkBoneTransform>()
  const state: FkVisitState = {
    doc,
    order,
    includeLocators: options.includeLocators ?? false,
    poseByLower,
    out,
    visited: new Set<SceneNodeId>()
  }
  const identityMat = mat4Identity()
  const identityQuat: Vec4 = [0, 0, 0, 1]
  for (const rid of doc.rootNodes) {
    visitFkNode(
      rid,
      { parentWorldMat: identityMat, parentWorldQuat: identityQuat, parentOrigin: [0, 0, 0] },
      state
    )
  }
  return out
}
