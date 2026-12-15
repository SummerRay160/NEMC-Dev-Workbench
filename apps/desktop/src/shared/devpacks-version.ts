/** 开发包版本目录名的识别与比较：数字版本按各段比较，其他名称排在最后。 */
import { compareVersions } from '@workbench/shared'

const NUMERIC = /^\d+(?:\.\d+){1,3}$/

export const isVersionName = (name: string): boolean => NUMERIC.test(name)

/** 提取四段数字版本的前两段（如 3.10），用于跨版本复用优先匹配同系列包。 */
export function majorMinorOf(version: string): string | null {
  if (!isVersionName(version)) return null
  const [major, minor] = version.split('.')
  return major !== undefined && minor !== undefined ? `${major}.${minor}` : null
}

/** 排序用：数字版本新的在前；非数字名称排在后面，按名称升序。 */
export function newestFirst(a: string, b: string): number {
  const na = isVersionName(a)
  const nb = isVersionName(b)
  if (na && nb) return compareVersions(b, a)
  if (na !== nb) return na ? -1 : 1
  return a.localeCompare(b)
}

/** a 是否比 b 新；任一方不是数字版本时无法比较，按否处理。 */
export function isNewer(a: string, b: string): boolean {
  return isVersionName(a) && isVersionName(b) && compareVersions(a, b) > 0
}
