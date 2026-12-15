/** 编辑器资产路径安全校验：真实路径包含判定、符号链接/联接逃逸拦截与危险文件后缀守卫。 */
import { lstat, realpath } from 'node:fs/promises'
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path'

const BLOCKED_EXTERNAL_EXTS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.ps1',
  '.vbs',
  '.js',
  '.mjs',
  '.cjs',
  '.lnk',
  '.scr',
  '.msi',
  '.com',
  '.pif',
  '.hta'
])

function normalizeForCompare(target: string): string {
  const abs = resolve(target)
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

export function isInsideDir(dir: string, file: string, allowSame = false): boolean {
  const rel = relative(normalizeForCompare(dir), normalizeForCompare(file))
  if (rel === '') return allowSame
  return !rel.startsWith('..') && !isAbsolute(rel)
}

export function isRelativeContained(dir: string, target: string): boolean {
  return isInsideDir(dir, target, false)
}

export function hasUnsafePathSyntax(rawPath: string): boolean {
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed.includes('\0')) return true
  if (trimmed.startsWith('/') || trimmed.startsWith('\\')) return true
  if (isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed)) return true
  const segments = trimmed.split(/[/\\]+/)
  return segments.some((seg) => seg === '..' || seg === '.')
}

/** 解析符号链接/目录联接后校验目标路径是否仍位于根目录内。 */
export async function isRealPathInsideDir(
  dir: string,
  file: string,
  allowSame = false
): Promise<boolean> {
  try {
    const [realDir, realFile] = await Promise.all([realpath(dir), realpath(file)])
    return isInsideDir(realDir, realFile, allowSame)
  } catch {
    // 路径不存在或无法解析真实路径时默认拒绝
    return false
  }
}

async function findExistingAncestor(dirPath: string): Promise<string | null> {
  let cur = resolve(dirPath)
  while (true) {
    try {
      await lstat(cur)
      return cur
    } catch {
      const parent = dirname(cur)
      if (parent === cur) return null
      cur = parent
    }
  }
}

/** 校验目标路径及其最深已存在祖先目录是否发生符号链接/联接越界。 */
export async function hasSymlinkEscape(projDir: string, targetPath: string): Promise<boolean> {
  const existingAncestor = await findExistingAncestor(dirname(targetPath))
  if (!existingAncestor || !(await isRealPathInsideDir(projDir, existingAncestor, true))) {
    return true
  }
  try {
    const [realProj, realAncestor] = await Promise.all([
      realpath(projDir),
      realpath(existingAncestor)
    ])
    const resolvedViaReal = resolve(realAncestor, relative(existingAncestor, targetPath))
    if (!isInsideDir(realProj, resolvedViaReal)) return true
  } catch {
    return true
  }
  try {
    await lstat(targetPath)
    return !(await isRealPathInsideDir(projDir, targetPath, false))
  } catch {
    return false
  }
}

export function isBlockedExternalFile(filePath: string): boolean {
  return BLOCKED_EXTERNAL_EXTS.has(extname(resolve(filePath)).toLowerCase())
}
