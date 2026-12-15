/** 路径探测、安全边界判断、文件摘要与 Windows .cmd 包装脚本解析。 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

const MAX_CMD_BYTES = 64 * 1024
const CMD_COMMENT = /^(?:::|rem(?:\s|$))/i
const CMD_NODE_TARGET = /%dp0%[\\/]([^"\r\n\0]+\.(?:m?js|cjs))/i

export const pathExists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

export const isDirectory = (path: string): Promise<boolean> =>
  stat(path).then(
    (s) => s.isDirectory(),
    () => false
  )

export const isFile = (path: string): Promise<boolean> =>
  stat(path).then(
    (s) => s.isFile(),
    () => false
  )

/** 校验 target 是否落在 baseDir 内（Windows 下大小写不敏感）；默认要求为严格子路径。 */
export function isContainedPath(
  baseDir: string,
  target: string,
  options?: { readonly allowEqual?: boolean }
): boolean {
  const normBase = process.platform === 'win32' ? baseDir.toLowerCase() : baseDir
  const normTarget = process.platform === 'win32' ? target.toLowerCase() : target
  const rel = relative(normBase, normTarget)
  if (rel === '') return options?.allowEqual === true
  if (isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !rel.startsWith('../')
}

/** 流式计算本地文件的 SHA256 十六进制小写摘要。 */
export async function sha256OfFile(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk as Uint8Array)
  }
  return hash.digest('hex').toLowerCase()
}

function findCmdTargetInText(text: string): string | null {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || CMD_COMMENT.test(line)) continue
    const match = line.match(CMD_NODE_TARGET)
    if (match?.[1]) return match[1]
  }
  return null
}

/** 从 npm/全局安装的 Windows .cmd 包装脚本中解析真实的 JS 入口路径（无 shell 执行必需）。 */
export async function resolveCmdNodeTarget(cmdFile: string): Promise<string | null> {
  const info = await stat(cmdFile).catch(() => null)
  if (!info || !info.isFile() || info.size > MAX_CMD_BYTES) return null
  const text = await readFile(cmdFile, 'utf8').catch(() => '')
  if (!text) return null
  const matched = findCmdTargetInText(text)
  if (!matched) return null
  const baseDir = resolve(dirname(cmdFile))
  const target = resolve(baseDir, matched.replaceAll('\\', '/'))
  if (!isContainedPath(baseDir, target)) return null
  return (await isFile(target)) ? target : null
}
