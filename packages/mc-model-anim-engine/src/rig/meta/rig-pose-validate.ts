/** 模型局部姿态库（poseLibrary）Sidecar 字段校验工具。 */
import type { Vec3 } from '../../ir'
import type { PoseBoneTransform, PoseLibraryEntry } from '../../ir/rig'

const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const MAX_POSE_ENTRIES = 256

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

function readOptionalVec3Field(
  raw: Record<string, unknown>,
  field: 'position' | 'rotation' | 'scale',
  ctx: { readonly label: string; readonly errors: string[] }
): { readonly ok: boolean; readonly value?: Vec3 } {
  const rawVal = raw[field]
  if (rawVal === undefined) return { ok: true }
  const vec = readVec3(rawVal)
  if (!vec) {
    ctx.errors.push(`${ctx.label}.${field} must be finite Vec3`)
    return { ok: false }
  }
  return { ok: true, value: vec }
}

function parsePoseBoneTransform(
  raw: unknown,
  label: string,
  errors: string[]
): PoseBoneTransform | null {
  if (!isRecord(raw)) {
    errors.push(`${label} must be an object`)
    return null
  }
  const pos = readOptionalVec3Field(raw, 'position', { label, errors })
  const rot = readOptionalVec3Field(raw, 'rotation', { label, errors })
  const scl = readOptionalVec3Field(raw, 'scale', { label, errors })
  if (!pos.ok || !rot.ok || !scl.ok) return null
  return {
    ...(pos.value ? { position: pos.value } : {}),
    ...(rot.value ? { rotation: rot.value } : {}),
    ...(scl.value ? { scale: scl.value } : {})
  }
}

function parsePoseBonesMap(
  rawBones: unknown,
  entryIdx: number,
  errors: string[]
): Record<string, PoseBoneTransform> | null {
  if (!isRecord(rawBones)) {
    errors.push(`poseLibrary[${entryIdx}].bones must be an object`)
    return null
  }
  const bones: Record<string, PoseBoneTransform> = {}
  for (const [boneName, rawTf] of Object.entries(rawBones)) {
    if (boneName.length === 0 || boneName.length > 128 || FORBIDDEN_RECORD_KEYS.has(boneName)) {
      errors.push(`poseLibrary[${entryIdx}].bones contains invalid key`)
      continue
    }
    const parsed = parsePoseBoneTransform(
      rawTf,
      `poseLibrary[${entryIdx}].bones[${boneName}]`,
      errors
    )
    if (parsed) setSafeProp(bones, boneName, parsed)
  }
  return bones
}

function validatePoseCategory(
  raw: Record<string, unknown>,
  idx: number,
  errors: string[]
): string | undefined | null {
  const category = raw['category']
  if (category === undefined) return undefined
  if (typeof category !== 'string' || category.length > 64) {
    errors.push(`poseLibrary[${idx}].category must be string <= 64 chars`)
    return null
  }
  return category.length > 0 ? category : undefined
}

function validatePoseIdAndName(
  raw: Record<string, unknown>,
  idx: number,
  ctx: { readonly seenIds: Set<string>; readonly errors: string[] }
): { readonly id: string; readonly name: string; readonly category?: string } | null {
  const id = raw['id']
  const name = raw['name']
  if (typeof id !== 'string' || id.trim().length === 0 || id.length > 128) {
    ctx.errors.push(`poseLibrary[${idx}].id must be non-empty string`)
    return null
  }
  if (ctx.seenIds.has(id)) {
    ctx.errors.push(`poseLibrary contains duplicate id: ${id}`)
    return null
  }
  ctx.seenIds.add(id)
  if (typeof name !== 'string' || name.trim().length === 0 || name.length > 128) {
    ctx.errors.push(`poseLibrary[${idx}].name must be non-empty string`)
    return null
  }
  const category = validatePoseCategory(raw, idx, ctx.errors)
  return category === null ? null : { id, name, ...(category ? { category } : {}) }
}

function parseSinglePoseEntry(
  raw: unknown,
  idx: number,
  ctx: { readonly seenIds: Set<string>; readonly errors: string[] }
): PoseLibraryEntry | null {
  if (!isRecord(raw)) {
    ctx.errors.push(`poseLibrary[${idx}] must be an object`)
    return null
  }
  const header = validatePoseIdAndName(raw, idx, ctx)
  if (!header) return null
  const bones = parsePoseBonesMap(raw['bones'], idx, ctx.errors)
  return bones ? { ...header, bones } : null
}

/** 校验 Sidecar 中的局部姿态库条目列表，向后兼容缺省 undefined。 */
export function validatePoseLibraryEntries(
  raw: unknown,
  errors: string[]
): readonly PoseLibraryEntry[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    errors.push('poseLibrary must be an array')
    return undefined
  }
  if (raw.length > MAX_POSE_ENTRIES) {
    errors.push(`poseLibrary exceeds maximum ${MAX_POSE_ENTRIES} entries`)
    return undefined
  }
  const seenIds = new Set<string>()
  const entries: PoseLibraryEntry[] = []
  for (let i = 0; i < raw.length; i++) {
    const parsed = parseSinglePoseEntry(raw[i], i, { seenIds, errors })
    if (parsed) entries.push(parsed)
  }
  return entries
}
