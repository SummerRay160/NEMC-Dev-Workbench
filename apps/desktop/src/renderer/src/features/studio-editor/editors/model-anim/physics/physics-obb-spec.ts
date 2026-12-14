/** 骨骼几何包围盒提取与 Rapier 刚体规格构建辅助。 */
import {
  composePoseWithStance,
  evaluateClipPose,
  solveSceneForwardKinematics,
  type AnimationClip,
  type BoneGroupNode,
  type CubeNode,
  type PhysicsCompoundBox,
  type PhysicsObbBodySpec,
  type RigPhysicsColliderConfig,
  type SceneDocument,
  type StanceBasePoseConfig,
  type Vec3
} from '@workbench/mc-model-anim-engine'

export interface BoneObbBounds {
  readonly halfExtents: Vec3
  readonly centerOffset: Vec3
  readonly compoundBoxes: readonly PhysicsCompoundBox[]
}

export function findBoneNode(doc: SceneDocument, boneName: string): BoneGroupNode | null {
  const lower = boneName.toLowerCase()
  for (const n of Object.values(doc.nodes)) {
    if (n.kind === 'group' && n.name.toLowerCase() === lower) return n
  }
  return null
}

function collectBoneCubes(doc: SceneDocument, bone: BoneGroupNode): CubeNode[] {
  const cubes: CubeNode[] = []
  for (const cid of bone.children) {
    const child = doc.nodes[cid]
    if (child?.kind === 'cube') cubes.push(child)
  }
  return cubes
}

/** 从骨骼节点直属 Cube 几何计算局域 OBB 半尺寸、质心偏移与复合盒列表（单位 px）。 */
export function computeBoneObbBounds(doc: SceneDocument, boneName: string): BoneObbBounds {
  const bone = findBoneNode(doc, boneName)
  if (!bone) return { halfExtents: [2, 2, 2], centerOffset: [0, 0, 0], compoundBoxes: [] }
  const cubes = collectBoneCubes(doc, bone)
  if (cubes.length === 0) {
    return { halfExtents: [2, 2, 2], centerOffset: [0, 0, 0], compoundBoxes: [] }
  }
  let [minX, minY, minZ] = [Infinity, Infinity, Infinity]
  let [maxX, maxY, maxZ] = [-Infinity, -Infinity, -Infinity]
  const compoundBoxes: PhysicsCompoundBox[] = []
  for (const c of cubes) {
    const lo: Vec3 = [
      Math.min(c.from[0], c.to[0]) - c.inflate,
      Math.min(c.from[1], c.to[1]) - c.inflate,
      Math.min(c.from[2], c.to[2]) - c.inflate
    ]
    const hi: Vec3 = [
      Math.max(c.from[0], c.to[0]) + c.inflate,
      Math.max(c.from[1], c.to[1]) + c.inflate,
      Math.max(c.from[2], c.to[2]) + c.inflate
    ]
    minX = Math.min(minX, lo[0])
    minY = Math.min(minY, lo[1])
    minZ = Math.min(minZ, lo[2])
    maxX = Math.max(maxX, hi[0])
    maxY = Math.max(maxY, hi[1])
    maxZ = Math.max(maxZ, hi[2])
    compoundBoxes.push({
      halfExtents: [
        Math.max(0.25, (hi[0] - lo[0]) * 0.5),
        Math.max(0.25, (hi[1] - lo[1]) * 0.5),
        Math.max(0.25, (hi[2] - lo[2]) * 0.5)
      ],
      centerOffset: [
        (lo[0] + hi[0]) * 0.5 - bone.origin[0],
        (lo[1] + hi[1]) * 0.5 - bone.origin[1],
        (lo[2] + hi[2]) * 0.5 - bone.origin[2]
      ]
    })
  }
  return {
    halfExtents: [
      Math.max(0.25, (maxX - minX) * 0.5),
      Math.max(0.25, (maxY - minY) * 0.5),
      Math.max(0.25, (maxZ - minZ) * 0.5)
    ],
    centerOffset: [
      (minX + maxX) * 0.5 - bone.origin[0],
      (minY + maxY) * 0.5 - bone.origin[1],
      (minZ + maxZ) * 0.5 - bone.origin[2]
    ],
    compoundBoxes
  }
}

const DEFAULT_COLLIDER_MAT = {
  restitution: 0.45,
  friction: 0.65,
  linearDamping: 0.05,
  angularDamping: 0.08
} as const

function resolveColliderMaterial(collider?: Partial<RigPhysicsColliderConfig>) {
  return {
    restitution: collider?.restitution ?? DEFAULT_COLLIDER_MAT.restitution,
    friction: collider?.friction ?? DEFAULT_COLLIDER_MAT.friction,
    linearDamping: collider?.linearDamping ?? DEFAULT_COLLIDER_MAT.linearDamping,
    angularDamping: collider?.angularDamping ?? DEFAULT_COLLIDER_MAT.angularDamping
  }
}

function resolveColliderDefaults(
  bounds: BoneObbBounds,
  collider?: Partial<RigPhysicsColliderConfig>,
  massOverride?: number
) {
  return {
    mass: massOverride ?? Math.max(0.1, collider?.density ?? 1.0),
    halfExtents: collider?.halfExtents ?? bounds.halfExtents,
    centerOffset: collider?.offset ?? bounds.centerOffset,
    compoundBoxes: collider?.halfExtents ? undefined : bounds.compoundBoxes,
    ...resolveColliderMaterial(collider)
  }
}

function resolveBoneFkEntry(opts: {
  readonly doc: SceneDocument
  readonly clip?: AnimationClip | null
  readonly boneName: string
  readonly timeSec?: number
  readonly stanceBasePose?: StanceBasePoseConfig | null
}) {
  const poses = opts.clip
    ? evaluateClipPose(opts.clip, opts.timeSec ?? 0, { doc: opts.doc })
    : new Map()
  if (opts.stanceBasePose?.enabled) {
    composePoseWithStance(poses, opts.stanceBasePose, { doc: opts.doc })
  }
  const fkMap = solveSceneForwardKinematics(opts.doc, {
    poses: poses.size > 0 ? poses : undefined
  })
  const lower = opts.boneName.toLowerCase()
  return [...fkMap.values()].find((entry) => entry.boneName.toLowerCase() === lower)
}

/** 结合当前动画姿态与模型几何构造刚体模拟输入规格 PhysicsObbBodySpec。 */
export function buildPhysicsObbSpecFromBone(opts: {
  readonly doc: SceneDocument
  readonly clip?: AnimationClip | null
  readonly boneName: string
  readonly timeSec?: number
  readonly collider?: Partial<RigPhysicsColliderConfig>
  readonly stanceBasePose?: StanceBasePoseConfig | null
  readonly initialLinearVel?: Vec3
  readonly initialAngularVel?: Vec3
  readonly mass?: number
}): PhysicsObbBodySpec {
  const bounds = computeBoneObbBounds(opts.doc, opts.boneName)
  const fk = resolveBoneFkEntry(opts)
  const mat = resolveColliderDefaults(bounds, opts.collider, opts.mass)
  return {
    id: fk?.boneName ?? opts.boneName,
    ...mat,
    initialPos: fk?.worldPos ?? [0, 16, 0],
    initialQuat: fk?.worldQuat ?? [0, 0, 0, 1],
    initialLinearVel: opts.initialLinearVel ?? [0, 0, 0],
    initialAngularVel: opts.initialAngularVel ?? [0, 0, 0]
  }
}
