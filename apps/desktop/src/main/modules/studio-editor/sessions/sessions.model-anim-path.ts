/** 内置虚拟角色路径（builtin://steve|alex）判定与变体解析。 */
const BUILTIN_STEVE = 'builtin://steve'
const BUILTIN_ALEX = 'builtin://alex'

export function isVirtualBuiltinPath(filePath: string): boolean {
  const lower = filePath.trim().toLowerCase()
  return lower === BUILTIN_STEVE || lower === BUILTIN_ALEX
}

export function parseVirtualBuiltinVariant(filePath: string): 'steve' | 'alex' | null {
  const lower = filePath.trim().toLowerCase()
  if (lower === BUILTIN_STEVE) return 'steve'
  if (lower === BUILTIN_ALEX) return 'alex'
  return null
}

export function virtualBuiltinPath(variant: 'steve' | 'alex'): string {
  return variant === 'alex' ? BUILTIN_ALEX : BUILTIN_STEVE
}
