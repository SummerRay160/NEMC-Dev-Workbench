/** 读取未校验 JSON 值的收窄函数：类型不符时返回默认值，未知字段一律忽略。 */
export type JsonObject = Readonly<Record<string, unknown>>

export function asObject(value: unknown): JsonObject | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : null
}

export function readObjects(value: unknown): JsonObject[] {
  if (!Array.isArray(value)) return []
  return value.map(asObject).filter((item): item is JsonObject => item !== null)
}

export function readString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

/** 数字或数字字符串；其他情况为 null。 */
export function readNumber(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

const SEMVER = /^\s*(\d+)\.(\d+)\.(\d+)/

/** 版本号：数组 [1, 0, 0] 或字符串 "1.0.0"；无法识别时为空数组。 */
export function readVersion(value: unknown): number[] {
  if (typeof value === 'string') {
    const match = SEMVER.exec(value)
    return match ? match.slice(1).map(Number) : []
  }
  if (!Array.isArray(value)) return []
  return value.filter((n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0)
}
