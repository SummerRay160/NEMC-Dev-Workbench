/** RigPhysicsMeta 与 Sidecar 文档校验、以及模型重载后的骨骼归一化工具。 */
import type {
  CombatFrameKind,
  RigBoneRole,
  RigCombatFrame,
  RigIkChain,
  RigJointLimit,
  RigMassOverride,
  RigPhysicsMeta,
  RigSkeletonKind,
  SceneDocument,
  Vec3
} from '../../ir'
import type { ClipAudioBinding, RigSidecarDocument } from '../../ir/rig'
import {
  parseClipAudioBinding,
  validatePhysicsCollider,
  validateSecondaryChains
} from './rig-physics-validate'
import { inferRigPhysicsMeta } from '../auto-rig'
import { validateBendConfig, validateStanceBasePose } from './rig-bend-validate'
import { validatePoseLibraryEntries } from './rig-pose-validate'

export type RigMetaValidationResult<T> =
  | { readonly valid: true; readonly value: T }
  | { readonly valid: false; readonly errors: readonly string[] }

const VALID_KINDS = new Set<RigSkeletonKind>(['humanoid_6', 'humanoid_14', 'quadruped', 'custom'])
const VALID_ROLES = new Set<RigBoneRole>(
  'root pelvis spine chest head arm_l forearm_l hand_l arm_r forearm_r hand_r thigh_l shin_l foot_l thigh_r shin_r foot_r tail cape weapon custom'.split(
    ' '
  ) as RigBoneRole[]
)
const VALID_COMBAT_KINDS = new Set<CombatFrameKind>([
  'windup',
  'active',
  'hitstop',
  'cancel',
  'recovery'
])
const EXTERNAL_KEY_PAT = /^external:[a-f0-9]{16,64}$/i
const FORBIDDEN_PATH_KEYS = ['externalPath', 'filePath', 'absolutePath', 'fullPath', 'fsPath']
const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const isFin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const inRange = (v: unknown, lo: number, hi: number): v is number => isFin(v) && v >= lo && v <= hi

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

function validateRecordMap<T>(
  raw: unknown,
  label: string,
  opts: { readonly errors: string[]; readonly parse: (k: string, v: unknown) => T | null }
): Record<string, T> {
  if (!isRecord(raw)) {
    opts.errors.push(`${label} must be an object`)
    return {}
  }
  const out: Record<string, T> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (k.length === 0 || FORBIDDEN_RECORD_KEYS.has(k)) {
      opts.errors.push(`${label} contains invalid key`)
      continue
    }
    const parsed = opts.parse(k, v)
    if (parsed !== null) setSafeProp(out, k, parsed)
  }
  return out
}

function validateSingleIkChain(item: unknown, errors: string[]): RigIkChain | null {
  if (!isRecord(item) || typeof item['id'] !== 'string' || typeof item['effector'] !== 'string') {
    errors.push('invalid ikChain entry')
    return null
  }
  const bones = Array.isArray(item['bones'])
    ? item['bones'].filter((b): b is string => typeof b === 'string' && b.length > 0)
    : null
  if (!bones || bones.length === 0) {
    errors.push(`ikChain ${item['id']} must have bones`)
    return null
  }
  const pole = item['poleVector'] !== undefined ? readVec3(item['poleVector']) : undefined
  if (item['poleVector'] !== undefined && !pole) {
    errors.push(`ikChain ${item['id']} has invalid poleVector`)
    return null
  }
  return {
    id: item['id'],
    name: typeof item['name'] === 'string' ? item['name'] : item['id'],
    bones,
    effector: item['effector'],
    ...(pole ? { poleVector: pole } : {})
  }
}

function validateIkChains(raw: unknown, errors: string[]): RigIkChain[] {
  if (!Array.isArray(raw)) {
    errors.push('ikChains must be an array')
    return []
  }
  const out: RigIkChain[] = []
  for (const item of raw) {
    const parsed = validateSingleIkChain(item, errors)
    if (parsed) out.push(parsed)
  }
  return out
}

function validateSingleJointLimit(k: string, v: unknown, errors: string[]): RigJointLimit | null {
  const min = isRecord(v) ? readVec3(v['min']) : null
  const max = isRecord(v) ? readVec3(v['max']) : null
  if (!isRecord(v) || !min || !max || min[0] > max[0] || min[1] > max[1] || min[2] > max[2]) {
    errors.push(`invalid jointLimit for ${k}`)
    return null
  }
  const stiff = v['stiffness']
  if (stiff !== undefined && !isFin(stiff)) {
    errors.push(`invalid stiffness for ${k}`)
    return null
  }
  return { min, max, ...(typeof stiff === 'number' ? { stiffness: stiff } : {}) }
}

function validateSingleMass(k: string, v: unknown, errors: string[]): RigMassOverride | null {
  if (!isRecord(v)) {
    errors.push(`invalid massOverride for ${k}`)
    return null
  }
  const [density, mass] = [v['density'], v['mass']]
  if (
    (density !== undefined && (!isFin(density) || density < 0)) ||
    (mass !== undefined && (!isFin(mass) || mass < 0))
  ) {
    errors.push(`invalid massOverride value for ${k}`)
    return null
  }
  return {
    ...(typeof density === 'number' ? { density } : {}),
    ...(typeof mass === 'number' ? { mass } : {})
  }
}

function parseSingleCombatFrame(
  f: unknown,
  label: string,
  errors: string[]
): RigCombatFrame | null {
  const ok =
    isRecord(f) &&
    typeof f['id'] === 'string' &&
    typeof f['label'] === 'string' &&
    typeof f['kind'] === 'string' &&
    VALID_COMBAT_KINDS.has(f['kind'] as CombatFrameKind) &&
    isFin(f['startTime']) &&
    isFin(f['endTime'])
  if (!ok) {
    errors.push(`invalid combatFrame in ${label}`)
    return null
  }
  return {
    id: f['id'] as string,
    kind: f['kind'] as CombatFrameKind,
    startTime: f['startTime'] as number,
    endTime: f['endTime'] as number,
    label: f['label'] as string
  }
}

function validateCombatFramesArray(
  raw: unknown,
  label: string,
  errors: string[]
): RigCombatFrame[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    errors.push(`${label} must be an array`)
    return undefined
  }
  const out: RigCombatFrame[] = []
  for (const f of raw) {
    const parsed = parseSingleCombatFrame(f, label, errors)
    if (parsed) out.push(parsed)
  }
  return out
}

/** 校验 RigPhysicsMeta 数据结构完整性。 */
export function validateRigPhysicsMeta(raw: unknown): RigMetaValidationResult<RigPhysicsMeta> {
  const errors: string[] = []
  if (!isRecord(raw)) return { valid: false, errors: ['rigMeta must be an object'] }
  if (raw['version'] !== 1) errors.push('rigMeta.version must be 1')
  const kind = raw['skeletonKind']
  if (typeof kind !== 'string' || !VALID_KINDS.has(kind as RigSkeletonKind)) {
    errors.push('invalid rigMeta.skeletonKind')
  }
  const sens = raw['fulcrumSensitivity']
  if (!inRange(sens, 0, 1)) errors.push('rigMeta.fulcrumSensitivity must be in [0, 1]')
  const boneRoles = validateRecordMap<RigBoneRole>(raw['boneRoles'], 'boneRoles', {
    errors,
    parse: (k, v) => {
      if (typeof v === 'string' && VALID_ROLES.has(v as RigBoneRole)) return v as RigBoneRole
      errors.push(`invalid boneRole for ${k}`)
      return null
    }
  })
  const ikChains = validateIkChains(raw['ikChains'], errors)
  const jointLimits = validateRecordMap<RigJointLimit>(raw['jointLimits'], 'jointLimits', {
    errors,
    parse: (k, v) => validateSingleJointLimit(k, v, errors)
  })
  const massOverrides = validateRecordMap<RigMassOverride>(raw['massOverrides'], 'massOverrides', {
    errors,
    parse: (k, v) => validateSingleMass(k, v, errors)
  })
  const combatFrames = validateCombatFramesArray(raw['combatFrames'], 'combatFrames', errors)
  const physicsCollider = validatePhysicsCollider(raw['physicsCollider'], errors)
  const secondaryChains = validateSecondaryChains(raw['secondaryChains'], errors)
  if (errors.length > 0) return { valid: false, errors }
  return {
    valid: true,
    value: {
      version: 1,
      skeletonKind: kind as RigSkeletonKind,
      boneRoles,
      ikChains,
      jointLimits,
      massOverrides,
      fulcrumSensitivity: sens as number,
      ...(combatFrames ? { combatFrames } : {}),
      ...(physicsCollider ? { physicsCollider } : {}),
      ...(secondaryChains ? { secondaryChains } : {})
    }
  }
}

function validateSidecarIdentity(raw: Record<string, unknown>, errors: string[]): void {
  if (raw['version'] !== 1) errors.push('sidecar.version must be 1')
  const sourceKind = raw['sourceKind']
  if (sourceKind !== 'project' && sourceKind !== 'builtin' && sourceKind !== 'external') {
    errors.push('invalid sidecar.sourceKind')
  }
  const modelKey = raw['modelKey']
  if (typeof modelKey !== 'string' || modelKey.length === 0 || modelKey.length > 512) {
    errors.push('invalid sidecar.modelKey')
  } else if (sourceKind === 'external' && !EXTERNAL_KEY_PAT.test(modelKey)) {
    errors.push('external sidecar modelKey must be content hash only')
  }
  for (const badKey of FORBIDDEN_PATH_KEYS) {
    if (badKey in raw) errors.push(`forbidden metadata key: ${badKey}`)
  }
}

/** 校验 RigSidecarDocument 载荷，并拒绝外部模型的任何路径字段泄露。 */
export function validateRigSidecarDocument(
  raw: unknown
): RigMetaValidationResult<RigSidecarDocument> {
  const errors: string[] = []
  if (!isRecord(raw)) return { valid: false, errors: ['sidecar must be an object'] }
  validateSidecarIdentity(raw, errors)
  const metaRes = validateRigPhysicsMeta(raw['rigMeta'])
  if (!metaRes.valid) errors.push(...metaRes.errors)
  const rawClips = raw['combatFramesByClip']
  const combatFramesByClip =
    rawClips === undefined
      ? undefined
      : validateRecordMap<readonly RigCombatFrame[]>(rawClips, 'combatFramesByClip', {
          errors,
          parse: (clip, list) =>
            validateCombatFramesArray(list, `combatFramesByClip[${clip}]`, errors) ?? null
        })
  const rawAudio = raw['audioTrackByClip']
  const audioTrackByClip =
    rawAudio === undefined
      ? undefined
      : validateRecordMap<ClipAudioBinding>(rawAudio, 'audioTrackByClip', {
          errors,
          parse: (clip, val) => parseClipAudioBinding(clip, val, errors)
        })
  const bendConfig = validateBendConfig(raw['bendConfig'], errors)
  const stanceBasePose = validateStanceBasePose(raw['stanceBasePose'], errors)
  const poseLibrary = validatePoseLibraryEntries(raw['poseLibrary'], errors)
  if (errors.length > 0 || !metaRes.valid) return { valid: false, errors }
  return {
    valid: true,
    value: {
      version: 1,
      sourceKind: raw['sourceKind'] as RigSidecarDocument['sourceKind'],
      modelKey: raw['modelKey'] as string,
      rigMeta: metaRes.value,
      ...(combatFramesByClip ? { combatFramesByClip } : {}),
      ...(bendConfig ? { bendConfig } : {}),
      ...(stanceBasePose ? { stanceBasePose } : {}),
      ...(audioTrackByClip ? { audioTrackByClip } : {}),
      ...(poseLibrary ? { poseLibrary } : {})
    }
  }
}

const VIRTUAL_BEND_BONE_NAMES = new Set<string>([
  'rightforearm',
  'leftforearm',
  'rightshin',
  'leftshin',
  'pelvis',
  'waist',
  'chest'
])

function syncRecordByDoc<T>(
  source: Readonly<Record<string, T>>,
  byLower: ReadonlyMap<string, string>,
  opts: { readonly missingSet: Set<string>; readonly preserveVirtualBend?: boolean }
): Record<string, T> {
  const out: Record<string, T> = {}
  for (const [name, val] of Object.entries(source)) {
    const lower = name.toLowerCase()
    const actual = byLower.get(lower)
    if (!actual || FORBIDDEN_RECORD_KEYS.has(actual)) {
      if (
        opts.preserveVirtualBend &&
        VIRTUAL_BEND_BONE_NAMES.has(lower) &&
        !FORBIDDEN_RECORD_KEYS.has(name)
      ) {
        setSafeProp(out, name, val)
        continue
      }
      opts.missingSet.add(name)
      continue
    }
    setSafeProp(out, actual, val)
  }
  return out
}

function filterValidIkChains(
  chains: readonly RigIkChain[],
  byLower: ReadonlyMap<string, string>,
  missingSet: Set<string>
): RigIkChain[] {
  return chains.filter((ch) => {
    let valid = true
    for (const b of ch.bones) {
      if (!byLower.has(b.toLowerCase())) {
        missingSet.add(b)
        valid = false
      }
    }
    if (!byLower.has(ch.effector.toLowerCase())) {
      missingSet.add(ch.effector)
      valid = false
    }
    return valid
  })
}

/** 将缓存 RigPhysicsMeta 与重新加载后的场景骨骼对齐，标记增删骨骼而不崩溃。 */
export function normalizeRigMeta(
  doc: SceneDocument,
  meta: RigPhysicsMeta
): {
  readonly meta: RigPhysicsMeta
  readonly missingBones: readonly string[]
  readonly addedBones: readonly string[]
} {
  const byLower = new Map<string, string>()
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === 'group') byLower.set(node.name.toLowerCase(), node.name)
  }
  const inferred = inferRigPhysicsMeta(doc)
  const missingSet = new Set<string>()
  const addedBones: string[] = []
  const boneRoles = syncRecordByDoc(meta.boneRoles, byLower, { missingSet })
  const jointLimits = syncRecordByDoc(meta.jointLimits, byLower, {
    missingSet,
    preserveVirtualBend: true
  })
  const massOverrides = syncRecordByDoc(meta.massOverrides, byLower, { missingSet })
  for (const actual of byLower.values()) {
    if (boneRoles[actual] !== undefined) continue
    addedBones.push(actual)
    boneRoles[actual] = inferred.boneRoles[actual] ?? 'custom'
    if (inferred.jointLimits[actual]) jointLimits[actual] = inferred.jointLimits[actual]
    if (inferred.massOverrides[actual]) massOverrides[actual] = inferred.massOverrides[actual]
  }
  const ikChains = filterValidIkChains(meta.ikChains, byLower, missingSet)
  const structureChanged = addedBones.length > 0 || missingSet.size > 0
  return {
    meta: {
      ...meta,
      skeletonKind: structureChanged ? inferred.skeletonKind : meta.skeletonKind,
      boneRoles,
      ikChains: ikChains.length > 0 ? ikChains : inferred.ikChains,
      jointLimits,
      massOverrides
    },
    missingBones: [...missingSet],
    addedBones
  }
}
