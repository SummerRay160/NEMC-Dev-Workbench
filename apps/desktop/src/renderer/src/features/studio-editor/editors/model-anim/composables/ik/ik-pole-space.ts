/** IK 极向量参考空间映射：将局部极向量在胸腔/骨盆参考骨骼与世界空间之间双向转换。 */
import {
  quatNormalize,
  quatRotateVec3,
  vec3Dot,
  vec3Length,
  vec3Normalize,
  vec3Scale,
  vec3Sub,
  type BoneGroupNode,
  type FkBoneTransform,
  type RigIkChain,
  type RigPhysicsMeta,
  type SceneDocument,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'

const ARM_ROLES = new Set(['arm_l', 'arm_r', 'forearm_l', 'forearm_r', 'hand_l', 'hand_r'])
const LEG_ROLES = new Set(['thigh_l', 'thigh_r', 'shin_l', 'shin_r', 'foot_l', 'foot_r'])

export function findFkByBoneName(
  fkMap: ReadonlyMap<string, FkBoneTransform>,
  boneName: string
): FkBoneTransform | undefined {
  const lower = boneName.toLowerCase()
  for (const fk of fkMap.values()) {
    if (fk.boneName.toLowerCase() === lower) return fk
  }
  return undefined
}

export function findGroupNodeByName(doc: SceneDocument, boneName: string): BoneGroupNode | null {
  const lower = boneName.toLowerCase()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === 'group' && node.name.toLowerCase() === lower) return node
  }
  return null
}

function findRoleBoneInDoc(
  doc: SceneDocument,
  rigMeta: RigPhysicsMeta,
  roles: readonly string[]
): string | null {
  for (const targetRole of roles) {
    for (const [name, role] of Object.entries(rigMeta.boneRoles)) {
      if (role !== targetRole) continue
      const node = findGroupNodeByName(doc, name)
      if (node) return node.name
    }
  }
  return null
}

function hasChainRole(
  chain: RigIkChain,
  rigMeta: RigPhysicsMeta,
  roleSet: ReadonlySet<string>
): boolean {
  if (roleSet.has(rigMeta.boneRoles[chain.effector] ?? '')) return true
  return chain.bones.some((b) => roleSet.has(rigMeta.boneRoles[b] ?? ''))
}

/** 判断 IK 链是否属于左右手臂链。 */
export function isArmIkChain(chain: RigIkChain | null, rigMeta: RigPhysicsMeta): boolean {
  if (!chain) return false
  return (
    chain.id === 'left_arm' || chain.id === 'right_arm' || hasChainRole(chain, rigMeta, ARM_ROLES)
  )
}

function isLegIkChain(chain: RigIkChain, rigMeta: RigPhysicsMeta): boolean {
  return (
    chain.id === 'left_leg' || chain.id === 'right_leg' || hasChainRole(chain, rigMeta, LEG_ROLES)
  )
}

function resolveCustomChainRefBone(doc: SceneDocument, chain: RigIkChain): string | null {
  const upper = chain.bones[0] ? findGroupNodeByName(doc, chain.bones[0]) : null
  const parent = upper?.parentId ? doc.nodes[upper.parentId] : undefined
  return parent?.kind === 'group' ? parent.name : null
}

/** 解析 IK 链极向量所属参考骨骼名（手臂取胸/脊柱，腿取骨盆，自定义链取上段父骨）。 */
export function resolveChainPoleRefBoneName(
  doc: SceneDocument | null,
  rigMeta: RigPhysicsMeta | null,
  chain: RigIkChain | null
): string | null {
  if (!doc || !rigMeta || !chain) return null
  if (isArmIkChain(chain, rigMeta)) {
    return findRoleBoneInDoc(doc, rigMeta, ['chest', 'spine', 'pelvis', 'root'])
  }
  if (isLegIkChain(chain, rigMeta)) {
    return findRoleBoneInDoc(doc, rigMeta, ['pelvis', 'root'])
  }
  return resolveCustomChainRefBone(doc, chain)
}

/** 从 FK 结果映射表读取链极向量参考骨骼的世界四元数。 */
export function resolveChainPoleRefWorldQuat(opts: {
  readonly doc: SceneDocument
  readonly rigMeta: RigPhysicsMeta
  readonly fkMap: ReadonlyMap<string, FkBoneTransform>
  readonly chain: RigIkChain | null
}): Vec4 | undefined {
  const refName = resolveChainPoleRefBoneName(opts.doc, opts.rigMeta, opts.chain)
  return refName ? findFkByBoneName(opts.fkMap, refName)?.worldQuat : undefined
}

/** 将参考骨骼局部空间的极向量旋至世界空间；无参考四元数时原样返回。 */
export function transformLocalPoleToWorld(localPole: Vec3, refWorldQuat?: Vec4): Vec3 {
  if (!refWorldQuat) return localPole
  const rotated = quatRotateVec3(quatNormalize(refWorldQuat), localPole)
  return vec3Length(rotated) > 1e-6 ? vec3Normalize(rotated) : localPole
}

/** 将世界空间的极向量逆旋转回参考骨骼局部空间；无参考四元数时原样返回。 */
export function transformWorldPoleToLocal(worldPole: Vec3, refWorldQuat?: Vec4): Vec3 {
  if (!refWorldQuat) return worldPole
  const q = quatNormalize(refWorldQuat)
  const qConj: Vec4 = [-q[0], -q[1], -q[2], q[3]]
  const rotated = quatRotateVec3(qConj, worldPole)
  return vec3Length(rotated) > 1e-6 ? vec3Normalize(rotated) : worldPole
}

/** 计算中关节相对根到目标连线的正交弯曲方向单位向量（共线时返回 undefined）。 */
export function computeOrthogonalBendDir(
  rootPos: Vec3,
  midPos: Vec3,
  targetPos: Vec3
): Vec3 | undefined {
  const u = vec3Sub(targetPos, rootPos)
  if (vec3Length(u) <= 1e-7) return undefined
  const uDir = vec3Normalize(u)
  const v1 = vec3Sub(midPos, rootPos)
  const perp = vec3Sub(v1, vec3Scale(uDir, vec3Dot(v1, uDir)))
  return vec3Length(perp) > 1e-6 ? vec3Normalize(perp) : undefined
}
