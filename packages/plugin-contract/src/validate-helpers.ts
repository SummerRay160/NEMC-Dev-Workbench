/** 契约校验共用的基础类型收窄、路径安全性与版本格式辅助函数。 */

export type UnknownRecord = Record<string, unknown>

export const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/
export const SHA256_HEX_RE = /^[0-9a-f]{64}$/i

export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** 校验包内相对路径：拒绝空串、绝对路径、盘符、反斜杠、空字节与上级目录穿越。 */
export function isSafeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:/.test(value)) return false
  if (value.includes('\\') || value.includes('\0')) return false
  const normalized = value.startsWith('./') ? value.slice(2) : value
  if (normalized.length === 0 || normalized === '.') return false
  return !normalized.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')
}

export interface FieldValidationTarget {
  readonly path: string
  readonly errors: string[]
}

export function hasOptionalString(
  obj: UnknownRecord,
  key: string,
  target: FieldValidationTarget
): boolean {
  const val = obj[key]
  if (val === undefined || typeof val === 'string') return true
  target.errors.push(`${target.path}.${key} 必须为字符串`)
  return false
}

export function hasOptionalBoolean(
  obj: UnknownRecord,
  key: string,
  target: FieldValidationTarget
): boolean {
  const val = obj[key]
  if (val === undefined || typeof val === 'boolean') return true
  target.errors.push(`${target.path}.${key} 必须为布尔值`)
  return false
}
