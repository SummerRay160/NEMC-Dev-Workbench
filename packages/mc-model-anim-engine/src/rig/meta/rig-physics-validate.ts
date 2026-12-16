/** 物理碰撞器与次级弹簧链 Sidecar 元数据校验辅助函数。 */
import type { Vec3 } from '../../ir'
import type {
  ClipAudioBinding,
  RigPhysicsColliderConfig,
  RigSecondarySpringChain
} from '../../ir/rig'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const isFin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const inRange = (v: unknown, lo: number, hi: number): v is number => isFin(v) && v >= lo && v <= hi

function readVec3(v: unknown): Vec3 | null {
  if (!Array.isArray(v) || v.length !== 3) return null
  const [x, y, z] = v
  return isFin(x) && isFin(y) && isFin(z) ? [x, y, z] : null
}

const COLLIDER_BOUNDS: readonly (readonly [number, number])[] = [
  [0, 1],
  [0, 2],
  [0, 1e9],
  [0, 1e9],
  [1e-6, 1e9]
]

/** 校验可选的刚体 OBB 碰撞器 Sidecar 配置。 */
export function validatePhysicsCollider(
  raw: unknown,
  errors: string[]
): RigPhysicsColliderConfig | undefined {
  if (raw === undefined) return undefined
  if (!isRecord(raw)) {
    errors.push('physicsCollider must be an object')
    return undefined
  }
  const halfExtents = readVec3(raw['halfExtents'])
  const offset = readVec3(raw['offset'])
  const nums = [
    raw['restitution'],
    raw['friction'],
    raw['linearDamping'],
    raw['angularDamping'],
    raw['density']
  ]
  const okNums = nums.every((v, i) => {
    const b = COLLIDER_BOUNDS[i]
    return b !== undefined && inRange(v, b[0], b[1])
  })
  if (!halfExtents || !halfExtents.every((n) => n > 0) || !offset || !okNums) {
    errors.push('invalid physicsCollider fields')
    return undefined
  }
  return {
    halfExtents,
    offset,
    restitution: nums[0] as number,
    friction: nums[1] as number,
    linearDamping: nums[2] as number,
    angularDamping: nums[3] as number,
    density: nums[4] as number
  }
}

function validateChainStrings(item: Record<string, unknown>): {
  readonly id: string
  readonly rootBoneName: string
  readonly boneNames: readonly string[]
} | null {
  const id = item['id']
  const rootBoneName = item['rootBoneName']
  const rawBones = item['boneNames']
  if (typeof id !== 'string' || id.length === 0) return null
  if (typeof rootBoneName !== 'string' || rootBoneName.length === 0) return null
  if (!Array.isArray(rawBones) || rawBones.length === 0) return null
  const boneNames = rawBones.filter((b): b is string => typeof b === 'string' && b.length > 0)
  if (boneNames.length !== rawBones.length) return null
  return { id, rootBoneName, boneNames }
}

function validateChainNumbers(item: Record<string, unknown>): boolean {
  return (
    inRange(item['stiffness'], 0, 1e6) &&
    inRange(item['damping'], 0, 1) &&
    inRange(item['gravityScale'], -100, 100) &&
    inRange(item['dragFactor'], 0, 1e6) &&
    inRange(item['maxAngleDeg'], 0, 180)
  )
}

function parseSingleSecondaryChain(
  item: unknown,
  errors: string[]
): RigSecondarySpringChain | null {
  if (!isRecord(item)) {
    errors.push('invalid secondaryChain entry')
    return null
  }
  const strs = validateChainStrings(item)
  const windVec = readVec3(item['windVec'])
  if (!strs || !windVec || !validateChainNumbers(item)) {
    errors.push('invalid secondaryChain fields')
    return null
  }
  return {
    ...strs,
    stiffness: item['stiffness'] as number,
    damping: item['damping'] as number,
    gravityScale: item['gravityScale'] as number,
    windVec,
    dragFactor: item['dragFactor'] as number,
    maxAngleDeg: item['maxAngleDeg'] as number
  }
}

/** 校验可选的次级弹簧骨骼链数组配置。 */
export function validateSecondaryChains(
  raw: unknown,
  errors: string[]
): readonly RigSecondarySpringChain[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    errors.push('secondaryChains must be an array')
    return undefined
  }
  const out: RigSecondarySpringChain[] = []
  for (const item of raw) {
    const parsed = parseSingleSecondaryChain(item, errors)
    if (parsed) out.push(parsed)
  }
  return out
}

/** 校验剪辑级伴奏音频绑定条目。 */
export function parseClipAudioBinding(
  clip: string,
  v: unknown,
  errors: string[]
): ClipAudioBinding | null {
  if (!isRecord(v)) {
    errors.push(`audioTrackByClip[${clip}] must be an object`)
    return null
  }
  const [filePath, offsetSec, volume, muted] = [
    v['filePath'],
    v['offsetSec'],
    v['volume'],
    v['muted']
  ]
  const pathOk = typeof filePath === 'string' && filePath.length > 0 && filePath.length <= 1024
  if (!pathOk || !isFin(offsetSec) || !inRange(volume, 0, 2) || typeof muted !== 'boolean') {
    errors.push(`invalid audioTrackByClip[${clip}]`)
    return null
  }
  return { filePath, offsetSec, volume, muted }
}
