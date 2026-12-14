/** 世界坐标物理采样至骨骼局部增量关键帧的高效转换工具（仅求值祖先链并避免静态旋转欧拉往返漂移）。 */
import { evaluateClipPose, unwrapEulerPair } from '../animation'
import type {
  AnimationClip,
  BoneGroupNode,
  EulerOrder,
  Mat4Tuple,
  SceneDocument,
  StanceBasePoseConfig,
  Vec3,
  Vec4
} from '../ir'
import {
  eulerFromQuat,
  mat4FromQuat,
  mat4Identity,
  mat4Invert,
  mat4Multiply,
  mat4TransformPoint,
  quatFromEuler,
  quatMultiply,
  quatNormalize,
  vec3Add,
  vec3Sub,
  type FkBonePoseInput
} from '../math'
import { getFormatProfile } from '../profile'
import { composePoseWithStance, subtractStanceFromBoneDelta } from '../rig'

export interface WorldPhysicsSample {
  readonly time: number
  readonly position: Vec3
  readonly rotationQuat: Vec4
}

export interface LocalPhysicsDeltaSample {
  readonly time: number
  readonly positionDelta: Vec3
  readonly rotationDeltaDeg: Vec3
}

export interface WorldToLocalConvertOptions {
  readonly doc: SceneDocument
  readonly boneName: string
  readonly samples: readonly WorldPhysicsSample[]
  readonly baseClip?: AnimationClip
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly eulerOrder?: EulerOrder
  readonly launchTimeSec?: number
}

const quatConj = (q: Vec4): Vec4 => [-q[0], -q[1], -q[2], q[3]]
const round6 = (n: number): number => (Object.is(n, -0) ? 0 : Number(n.toFixed(6)))

function findBoneNode(doc: SceneDocument, boneName: string): BoneGroupNode | null {
  const lower = boneName.toLowerCase()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === 'group' && node.name.toLowerCase() === lower) return node
  }
  return null
}

function collectAncestorChain(doc: SceneDocument, bone: BoneGroupNode): BoneGroupNode[] {
  const chain: BoneGroupNode[] = []
  const visited = new Set<string>([bone.id])
  let curId = bone.parentId
  while (curId && !visited.has(curId)) {
    visited.add(curId)
    const node = doc.nodes[curId]
    if (!node || node.kind !== 'group') break
    chain.push(node)
    curId = node.parentId
  }
  chain.reverse()
  return chain
}

function filterClipToBones(
  clip: AnimationClip | undefined,
  namesLower: ReadonlySet<string>
): AnimationClip | null {
  if (!clip || namesLower.size === 0) return null
  const tracks = clip.tracks.filter((tr) => namesLower.has(tr.boneName.toLowerCase()))
  return tracks.length > 0 ? { ...clip, tracks } : null
}

function buildPoseByLower(
  poses: ReadonlyMap<string, FkBonePoseInput> | null
): Map<string, FkBonePoseInput> | null {
  if (!poses || poses.size === 0) return null
  const map = new Map<string, FkBonePoseInput>()
  for (const [k, v] of poses.entries()) map.set(k.toLowerCase(), v)
  return map
}

function resolveAncLocalTf(opts: {
  readonly anc: BoneGroupNode
  readonly pose: FkBonePoseInput | undefined
  readonly parentOrigin: Vec3
  readonly order: EulerOrder
}) {
  const { anc, pose, parentOrigin, order } = opts
  const delta = vec3Sub(anc.origin, parentOrigin)
  const localPos = pose?.position ? vec3Add(delta, pose.position) : delta
  const localQuat = pose?.rotationQuat
    ? quatNormalize(quatMultiply(quatFromEuler(anc.rotation, order), pose.rotationQuat))
    : quatFromEuler(
        pose?.rotationDeg ? vec3Add(anc.rotation, pose.rotationDeg) : anc.rotation,
        order
      )
  return { localQuat, localMat: mat4FromQuat(localQuat, localPos, pose?.scale ?? [1, 1, 1]) }
}

function evaluateParentChainAtTime(opts: {
  readonly doc: SceneDocument
  readonly ancestors: readonly BoneGroupNode[]
  readonly ancestorClip: AnimationClip | null
  readonly stanceBasePose?: StanceBasePoseConfig
  readonly timeSec: number
  readonly order: EulerOrder
}): { readonly worldMat: Mat4Tuple; readonly worldQuat: Vec4; readonly origin: Vec3 } {
  if (opts.ancestors.length === 0) {
    return { worldMat: mat4Identity(), worldQuat: [0, 0, 0, 1], origin: [0, 0, 0] }
  }
  const poses = opts.ancestorClip
    ? evaluateClipPose(opts.ancestorClip, opts.timeSec, {
        doc: opts.doc,
        eulerOrder: opts.order
      })
    : new Map<string, FkBonePoseInput>()
  if (opts.stanceBasePose?.enabled) {
    composePoseWithStance(poses, opts.stanceBasePose, {
      doc: opts.doc,
      eulerOrder: opts.order
    })
  }
  const byLower = buildPoseByLower(poses)
  let worldMat = mat4Identity()
  let worldQuat: Vec4 = [0, 0, 0, 1]
  let parentOrigin: Vec3 = [0, 0, 0]
  for (const anc of opts.ancestors) {
    const tf = resolveAncLocalTf({
      anc,
      pose: byLower?.get(anc.name.toLowerCase()),
      parentOrigin,
      order: opts.order
    })
    worldMat = mat4Multiply(worldMat, tf.localMat)
    worldQuat = quatNormalize(quatMultiply(worldQuat, tf.localQuat))
    parentOrigin = anc.origin
  }
  return { worldMat, worldQuat, origin: parentOrigin }
}

/** 将世界空间物理模拟采样转换为目标骨骼的局部位置/旋转增量序列（含 launchTimeSec 对齐与祖先链评估）。 */
export function convertWorldSamplesToLocalDelta(
  opts: WorldToLocalConvertOptions
): LocalPhysicsDeltaSample[] {
  if (opts.samples.length === 0) return []
  const order = opts.eulerOrder ?? getFormatProfile(opts.doc.formatId).eulerOrder
  const launch = opts.launchTimeSec ?? 0
  const bone = findBoneNode(opts.doc, opts.boneName)
  if (!bone) {
    let prevFallback: Vec3 | null = null
    return opts.samples.map((s) => {
      const rawDeg = eulerFromQuat(quatNormalize(s.rotationQuat), order)
      const rotationDeltaDeg = prevFallback ? unwrapEulerPair(prevFallback, rawDeg, order) : rawDeg
      prevFallback = rotationDeltaDeg
      return {
        time: round6(launch + s.time),
        positionDelta: s.position,
        rotationDeltaDeg
      }
    })
  }
  const ancestors = collectAncestorChain(opts.doc, bone)
  const ancestorNames = new Set(ancestors.map((a) => a.name.toLowerCase()))
  const ancestorClip = filterClipToBones(opts.baseClip, ancestorNames)
  const staticQuatInv = quatConj(quatFromEuler(bone.rotation, order))
  let prevDeg: Vec3 | null = null

  return opts.samples.map((s) => {
    const t = round6(launch + s.time)
    const parentFrame = evaluateParentChainAtTime({
      doc: opts.doc,
      ancestors,
      ancestorClip,
      stanceBasePose: opts.stanceBasePose,
      timeSec: t,
      order
    })
    const invParent = mat4Invert(parentFrame.worldMat) ?? mat4Identity()
    const localAnchor = mat4TransformPoint(invParent, s.position)
    const rawPosDelta = vec3Sub(localAnchor, vec3Sub(bone.origin, parentFrame.origin))
    const pQuatNorm = quatNormalize(parentFrame.worldQuat)
    const localQuat = quatNormalize(
      quatMultiply(quatConj(pQuatNorm), quatNormalize(s.rotationQuat))
    )
    const deltaQuat = quatNormalize(quatMultiply(staticQuatInv, localQuat))
    const afterStance = opts.stanceBasePose?.enabled
      ? subtractStanceFromBoneDelta(
          bone.name,
          { position: rawPosDelta, rotationQuat: deltaQuat, eulerOrder: order },
          opts.stanceBasePose
        )
      : null
    const rawDeg = afterStance?.rotationDeg ?? eulerFromQuat(deltaQuat, order)
    const rotationDeltaDeg = prevDeg ? unwrapEulerPair(prevDeg, rawDeg, order) : rawDeg
    prevDeg = rotationDeltaDeg
    return {
      time: t,
      positionDelta: afterStance?.position ?? rawPosDelta,
      rotationDeltaDeg
    }
  })
}
