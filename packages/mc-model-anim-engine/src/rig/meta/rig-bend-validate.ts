/** 单段弯折配置、战斗姿态校验与腿部 FK 几何探测辅助工具。 */
import type { BoneGroupNode, CubeNode, RigIkChain, SceneDocument, Vec3 } from '../../ir'
import type {
  SingleSegmentBendConfig,
  StanceBasePoseConfig,
  StancePoseBoneOffset
} from '../../ir/rig'
import { quatRotateVec3, vec3Add, type FkBoneTransform } from '../../math'

const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const BEND_NUM_KEYS = [
  'splitRatio',
  'coreInflateDelta',
  'outerInflateDelta',
  'torsoSplitRatio'
] as const
const BEND_BOOL_KEYS = ['includeJointHelpers', 'splitTorso', 'adaptiveSeamOverlap'] as const
const VALID_DEFORMATION_MODES = new Set(['flexible_dqs', 'rigid_approx'])
const VALID_TORSO_SPLIT_MODES = new Set(['two_seg_legacy', 'three_seg'])

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const isFin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function readVec3(v: unknown): Vec3 | null {
  if (!Array.isArray(v) || v.length !== 3) return null
  const [x, y, z] = v
  return isFin(x) && isFin(y) && isFin(z) ? [x, y, z] : null
}

function setSafeProp<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true
  })
}

/** 校验 Sidecar 中的单段弯折与躯干拆分配置。 */
export function validateBendConfig(
  raw: unknown,
  errors: string[]
): SingleSegmentBendConfig | undefined {
  if (raw === undefined) return undefined
  if (!isRecord(raw) || typeof raw['enabled'] !== 'boolean') {
    errors.push('bendConfig.enabled must be boolean')
    return undefined
  }
  const out: Record<string, unknown> = { enabled: raw['enabled'] }
  for (const key of BEND_NUM_KEYS) {
    const val = raw[key]
    if (val === undefined) continue
    if (!isFin(val)) errors.push(`bendConfig.${key} must be finite number`)
    else out[key] = val
  }
  validateBendExtraFields(raw, out, errors)
  for (const key of BEND_BOOL_KEYS) {
    const val = raw[key]
    if (val === undefined) continue
    if (typeof val !== 'boolean') errors.push(`bendConfig.${key} must be boolean`)
    else out[key] = val
  }
  return out as unknown as SingleSegmentBendConfig
}

function validateBendEnumField(
  raw: Record<string, unknown>,
  out: Record<string, unknown>,
  opts: {
    readonly key: string
    readonly valid: ReadonlySet<string>
    readonly msg: string
    readonly errors: string[]
  }
): void {
  const val = raw[opts.key]
  if (val === undefined) return
  if (typeof val !== 'string' || !opts.valid.has(val)) opts.errors.push(opts.msg)
  else out[opts.key] = val
}

function validateBendExtraFields(
  raw: Record<string, unknown>,
  out: Record<string, unknown>,
  errors: string[]
): void {
  const overlap = raw['seamOverlap']
  if (overlap !== undefined) {
    if (!isFin(overlap) || overlap < 0 || overlap > 3.0) {
      errors.push('bendConfig.seamOverlap must be in [0, 3.0]')
    } else out['seamOverlap'] = overlap
  }
  validateBendEnumField(raw, out, {
    key: 'deformationMode',
    valid: VALID_DEFORMATION_MODES,
    msg: 'bendConfig.deformationMode must be flexible_dqs or rigid_approx',
    errors
  })
  validateBendEnumField(raw, out, {
    key: 'torsoSplitMode',
    valid: VALID_TORSO_SPLIT_MODES,
    msg: 'bendConfig.torsoSplitMode must be two_seg_legacy or three_seg',
    errors
  })
  const rings = raw['dqsRingCount']
  if (rings !== undefined) {
    if (rings !== 6 && rings !== 7 && rings !== 8) {
      errors.push('bendConfig.dqsRingCount must be 6, 7, or 8')
    } else out['dqsRingCount'] = rings
  }
}

function parseSingleStanceOffset(
  boneName: string,
  raw: unknown,
  errors: string[]
): StancePoseBoneOffset | null {
  if (!isRecord(raw)) {
    errors.push(`stanceBasePose.boneOffsets[${boneName}] must be an object`)
    return null
  }
  const pos = raw['position'] !== undefined ? readVec3(raw['position']) : undefined
  if (raw['position'] !== undefined && !pos) {
    errors.push(`stanceBasePose.boneOffsets[${boneName}].position must be finite Vec3`)
    return null
  }
  const rot = raw['rotation'] !== undefined ? readVec3(raw['rotation']) : undefined
  if (raw['rotation'] !== undefined && !rot) {
    errors.push(`stanceBasePose.boneOffsets[${boneName}].rotation must be finite Vec3`)
    return null
  }
  return {
    ...(pos ? { position: pos } : {}),
    ...(rot ? { rotation: rot } : {})
  }
}

function validateStanceOffsets(
  rawOffsets: unknown,
  errors: string[]
): Record<string, StancePoseBoneOffset> {
  const boneOffsets: Record<string, StancePoseBoneOffset> = {}
  if (!isRecord(rawOffsets)) {
    errors.push('stanceBasePose.boneOffsets must be an object')
    return boneOffsets
  }
  for (const [k, v] of Object.entries(rawOffsets)) {
    if (k.length === 0 || FORBIDDEN_RECORD_KEYS.has(k)) {
      errors.push('stanceBasePose.boneOffsets contains invalid key')
      continue
    }
    const parsed = parseSingleStanceOffset(k, v, errors)
    if (parsed) setSafeProp(boneOffsets, k, parsed)
  }
  return boneOffsets
}

function validateStanceUnitRange(rawVal: unknown, field: string, errors: string[]): number {
  if (!isFin(rawVal) || rawVal < 0 || rawVal > 1) {
    errors.push(`stanceBasePose.${field} must be in [0, 1]`)
    return 0
  }
  return rawVal
}

/** 校验 Sidecar 中的非破坏性战斗基准姿态配置。 */
export function validateStanceBasePose(
  raw: unknown,
  errors: string[]
): StanceBasePoseConfig | undefined {
  if (raw === undefined) return undefined
  if (!isRecord(raw)) {
    errors.push('stanceBasePose must be an object')
    return undefined
  }
  const enabled = typeof raw['enabled'] === 'boolean' ? raw['enabled'] : false
  if (typeof raw['enabled'] !== 'boolean') errors.push('stanceBasePose.enabled must be boolean')
  const squatDepth = validateStanceUnitRange(raw['squatDepth'], 'squatDepth', errors)
  const rawArm = raw['armBend']
  const armBend =
    rawArm !== undefined ? validateStanceUnitRange(rawArm, 'armBend', errors) : undefined
  const boneOffsets = validateStanceOffsets(raw['boneOffsets'], errors)
  return {
    enabled,
    squatDepth,
    ...(armBend !== undefined ? { armBend } : {}),
    boneOffsets
  }
}

export const findBoneNameByRole = (
  roles: Readonly<Record<string, string>>,
  targetRole: string
): string | undefined => Object.entries(roles).find(([, r]) => r === targetRole)?.[0]

export function findGroupNode(doc: SceneDocument, boneName: string): BoneGroupNode | null {
  const lower = boneName.toLowerCase()
  for (const n of Object.values(doc.nodes))
    if (n.kind === 'group' && n.name.toLowerCase() === lower) return n
  return null
}

function findFk(
  fk: ReadonlyMap<string, FkBoneTransform>,
  boneName: string
): FkBoneTransform | undefined {
  const lower = boneName.toLowerCase()
  for (const entry of fk.values()) if (entry.boneName.toLowerCase() === lower) return entry
  return undefined
}

function resolveDistalBounds(doc: SceneDocument, node: BoneGroupNode) {
  let minY = Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const cid of node.children) {
    const c = doc.nodes[cid] as CubeNode | undefined
    if (c?.kind !== 'cube') continue
    minY = Math.min(minY, c.from[1], c.to[1])
    minZ = Math.min(minZ, c.from[2], c.to[2])
    maxZ = Math.max(maxZ, c.from[2], c.to[2])
  }
  return {
    minLocalY: Number.isFinite(minY) && minY < node.origin[1] - 0.5 ? minY - node.origin[1] : -6,
    soleHalfZ: Number.isFinite(minZ) && maxZ > minZ ? (maxZ - minZ) * 0.5 : 0
  }
}

export function resolveLegEndPos(
  doc: SceneDocument,
  fk: ReadonlyMap<string, FkBoneTransform>,
  chain: RigIkChain
): { readonly endPos: Vec3; readonly soleHalfZ: number; readonly hasFootBone: boolean } | null {
  const effFk = findFk(fk, chain.effector)
  const lastBone = chain.bones[chain.bones.length - 1]
  const lastFk = lastBone ? findFk(fk, lastBone) : undefined
  if (!effFk || !lastFk) return null
  if (effFk.nodeId !== lastFk.nodeId) {
    const footNode = doc.nodes[effFk.nodeId]
    const soleHalfZ = footNode?.kind === 'group' ? resolveDistalBounds(doc, footNode).soleHalfZ : 0
    return { endPos: effFk.worldPos, soleHalfZ, hasFootBone: true }
  }
  const node = doc.nodes[lastFk.nodeId]
  if (node?.kind !== 'group') return { endPos: effFk.worldPos, soleHalfZ: 0, hasFootBone: false }
  const { minLocalY, soleHalfZ } = resolveDistalBounds(doc, node)
  return {
    endPos: vec3Add(lastFk.worldPos, quatRotateVec3(lastFk.worldQuat, [0, minLocalY, 0])),
    soleHalfZ,
    hasFootBone: false
  }
}

export function estimateLegHeight(
  doc: SceneDocument,
  fk: ReadonlyMap<string, FkBoneTransform>,
  chains: readonly RigIkChain[]
): number {
  for (const id of ['left_leg', 'right_leg']) {
    const ch = chains.find((c) => c.id === id)
    if (!ch?.bones[0]) continue
    const up = findFk(fk, ch.bones[0])
    const end = resolveLegEndPos(doc, fk, ch)
    if (up && end) return Math.max(2, up.worldPos[1] - end.endPos[1])
  }
  return 12
}

export function resolveLegChainNodes(
  doc: SceneDocument,
  fk: ReadonlyMap<string, FkBoneTransform>,
  chain: RigIkChain
) {
  const [upperName, lowerName] = chain.bones
  if (!upperName || !lowerName) return null
  const upperFk = findFk(fk, upperName)
  const lowerFk = findFk(fk, lowerName)
  const upperNode = findGroupNode(doc, upperName)
  const lowerNode = findGroupNode(doc, lowerName)
  const endInfo = resolveLegEndPos(doc, fk, chain)
  if (!upperFk || !lowerFk || !upperNode || !lowerNode || !endInfo) return null
  return { upperName, lowerName, upperFk, lowerFk, upperNode, lowerNode, endInfo }
}
