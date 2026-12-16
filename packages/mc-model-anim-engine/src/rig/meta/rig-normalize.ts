/** 模型重载后将缓存 RigPhysicsMeta 与当前骨骼对齐，并自动迁移旧启发式误判角色。 */
import type {
  RigBoneRole,
  RigIkChain,
  RigMassOverride,
  RigPhysicsMeta,
  SceneDocument
} from '../../ir'
import { inferRigPhysicsMeta } from '../auto-rig'

const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const VIRTUAL_BEND_BONE_NAMES = new Set<string>([
  'rightforearm',
  'leftforearm',
  'rightshin',
  'leftshin',
  'pelvis',
  'waist',
  'chest'
])

function setSafeProp<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true
  })
}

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

function migrateStaleAuxWeaponRoles(
  boneRoles: Record<string, RigBoneRole>,
  massOverrides: Record<string, RigMassOverride>,
  inferred: RigPhysicsMeta
): void {
  for (const [boneName, role] of Object.entries(boneRoles)) {
    if (role !== 'weapon' || !/elbow|knee/i.test(boneName)) continue
    const nextRole = inferred.boneRoles[boneName]
    if (!nextRole || nextRole === 'weapon') continue
    boneRoles[boneName] = nextRole
    const curMass = massOverrides[boneName]
    if (
      curMass &&
      curMass.density === 0.5 &&
      curMass.mass === undefined &&
      !inferred.massOverrides[boneName]
    ) {
      delete massOverrides[boneName]
    }
  }
}

/** 将缓存 RigPhysicsMeta 与重新加载后的场景骨骼对齐，标记增删骨骼并迁移旧启发式误判角色。 */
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
  migrateStaleAuxWeaponRoles(boneRoles, massOverrides, inferred)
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
