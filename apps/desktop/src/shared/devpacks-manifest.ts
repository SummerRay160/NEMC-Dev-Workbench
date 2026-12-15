/** 开发包清单流式扫描器、相对路径安全校验与 128-bit 指纹计算，零 Node/Electron 依赖。 */

const BOM = 0xfeff
const MD5_HEX = /^[0-9a-fA-F]{32}$/
const DEVPACK_CDN_PREFIXES = [
  'https://g79.gdl.netease.com/',
  'https://x19.gdl.netease.com/'
] as const

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code < 32 || code === 127) return true
  }
  return false
}

function hasControlOrWhitespace(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code <= 32 || code === 127) return true
  }
  return false
}

function isSafeCdnParsedUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    const hostOk =
      parsed.hostname === 'g79.gdl.netease.com' || parsed.hostname === 'x19.gdl.netease.com'
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port &&
      hostOk &&
      !parsed.pathname.split('/').some((seg) => seg === '.' || seg === '..')
    )
  } catch {
    return false
  }
}

/** 严格校验官方 CDN 白名单：先拒绝控制字符/空白与编码穿越，再校验 HTTPS 主机与规范化路径。 */
export function isAllowedDevpackCdnUrl(rawUrl: string): boolean {
  if (!rawUrl || hasControlOrWhitespace(rawUrl) || rawUrl.includes('\\')) return false
  if (!DEVPACK_CDN_PREFIXES.some((prefix) => rawUrl.startsWith(prefix))) return false
  const pathPart = rawUrl.split(/[?#]/, 1)[0] ?? ''
  if (/\/\.{1,2}(?:\/|$)|%(?:2e|2f|5c)/i.test(pathPart)) return false
  return isSafeCdnParsedUrl(rawUrl)
}

export const DEVPACK_MANIFEST = 'patch.json'
export const DEVPACK_INSTALLED = 'current.json'
export const DEVPACK_EXECUTABLE = 'Minecraft.Windows.exe'

export interface Md5TableFingerprint {
  readonly count: number
  readonly xor1: number
  readonly xor2: number
  readonly sum1: number
  readonly sum2: number
}

export interface PatchManifestHandlers {
  readonly onMd5: (key: string, value: string | null) => void
  readonly onDir?: (dir: string) => void
}

interface Cursor {
  readonly text: string
  pos: number
}

function skipWs(c: Cursor): void {
  const { text } = c
  while (c.pos < text.length) {
    const ch = text.charCodeAt(c.pos)
    if (ch === 32 || ch === 9 || ch === 10 || ch === 13) c.pos += 1
    else break
  }
}

function readJsonString(c: Cursor): string | null {
  skipWs(c)
  const { text } = c
  if (text.charCodeAt(c.pos) !== 34) return null
  const start = c.pos
  c.pos += 1
  let escaped = false
  while (c.pos < text.length) {
    const ch = text.charCodeAt(c.pos)
    if (ch === 92) {
      escaped = true
      c.pos += 2
      continue
    }
    if (ch === 34) return sliceJsonString(c, start, escaped)
    if (ch < 32) return null
    c.pos += 1
  }
  return null
}

function sliceJsonString(c: Cursor, start: number, escaped: boolean): string | null {
  const end = c.pos
  c.pos += 1
  if (!escaped) return c.text.slice(start + 1, end)
  try {
    return JSON.parse(c.text.slice(start, end + 1)) as string
  } catch {
    return null
  }
}

function skipPrimitive(c: Cursor): boolean {
  const { text } = c
  const start = c.pos
  while (c.pos < text.length) {
    const ch = text.charCodeAt(c.pos)
    if (ch === 44 || ch === 125 || ch === 93 || ch === 32 || ch === 9 || ch === 10 || ch === 13) {
      break
    }
    c.pos += 1
  }
  return c.pos > start
}

function skipContainer(c: Cursor, openCh: number, closeCh: number): boolean {
  const { text } = c
  let depth = 0
  while (c.pos < text.length) {
    const ch = text.charCodeAt(c.pos)
    if (ch === 34) {
      if (readJsonString(c) === null) return false
      continue
    }
    if (ch === openCh) depth += 1
    else if (ch === closeCh) {
      depth -= 1
      c.pos += 1
      if (depth === 0) return true
      continue
    }
    c.pos += 1
  }
  return false
}

function skipJsonValue(c: Cursor): boolean {
  skipWs(c)
  const ch = c.text.charCodeAt(c.pos)
  if (ch === 34) return readJsonString(c) !== null
  if (ch === 123) return skipContainer(c, 123, 125)
  if (ch === 91) return skipContainer(c, 91, 93)
  return skipPrimitive(c)
}

function readMd5Entry(c: Cursor, onEntry: (key: string, value: string | null) => void): boolean {
  const key = readJsonString(c)
  if (key === null) return false
  skipWs(c)
  if (c.text.charCodeAt(c.pos) !== 58) return false
  c.pos += 1
  skipWs(c)
  if (c.text.charCodeAt(c.pos) === 34) {
    const val = readJsonString(c)
    if (val === null) return false
    onEntry(key, val)
    return true
  }
  if (!skipJsonValue(c)) return false
  onEntry(key, null)
  return true
}

function readMd5Object(c: Cursor, onEntry: (key: string, value: string | null) => void): boolean {
  skipWs(c)
  if (c.text.charCodeAt(c.pos) !== 123) return false
  c.pos += 1
  skipWs(c)
  if (c.text.charCodeAt(c.pos) === 125) {
    c.pos += 1
    return true
  }
  while (c.pos < c.text.length) {
    if (!readMd5Entry(c, onEntry)) return false
    skipWs(c)
    const sep = c.text.charCodeAt(c.pos)
    if (sep === 44) {
      c.pos += 1
      continue
    }
    if (sep !== 125) return false
    c.pos += 1
    return true
  }
  return false
}

function readDirsArray(c: Cursor, onDir: (dir: string) => void): boolean {
  skipWs(c)
  if (c.text.charCodeAt(c.pos) !== 91) return false
  c.pos += 1
  skipWs(c)
  if (c.text.charCodeAt(c.pos) === 93) {
    c.pos += 1
    return true
  }
  while (c.pos < c.text.length) {
    const dir = readJsonString(c)
    if (dir === null) return false
    onDir(dir)
    skipWs(c)
    const sep = c.text.charCodeAt(c.pos)
    if (sep === 44) {
      c.pos += 1
      continue
    }
    if (sep !== 93) return false
    c.pos += 1
    return true
  }
  return false
}

function consumeTopField(c: Cursor, handlers: PatchManifestHandlers): 'md5' | 'other' | null {
  const key = readJsonString(c)
  if (key === null) return null
  skipWs(c)
  if (c.text.charCodeAt(c.pos) !== 58) return null
  c.pos += 1
  if (key === 'md5') return readMd5Object(c, handlers.onMd5) ? 'md5' : null
  if (key === 'dirs' && handlers.onDir) return readDirsArray(c, handlers.onDir) ? 'other' : null
  return skipJsonValue(c) ? 'other' : null
}

/** 扫描 patch.json 顶层的 md5 表与可选的 dirs 目录数组；格式异常或缺少 md5 表时返回 false。 */
export function scanPatchManifest(rawText: string, handlers: PatchManifestHandlers): boolean {
  const c: Cursor = { text: rawText, pos: rawText.charCodeAt(0) === BOM ? 1 : 0 }
  skipWs(c)
  if (c.text.charCodeAt(c.pos) !== 123) return false
  c.pos += 1
  skipWs(c)
  if (c.text.charCodeAt(c.pos) === 125) return false
  let foundMd5 = false
  while (c.pos < c.text.length) {
    const field = consumeTopField(c, handlers)
    if (!field) return false
    if (field === 'md5') foundMd5 = true
    skipWs(c)
    const sep = c.text.charCodeAt(c.pos)
    if (sep === 44) {
      c.pos += 1
      continue
    }
    if (sep !== 125) return false
    c.pos += 1
    skipWs(c)
    return foundMd5 && c.pos === c.text.length
  }
  return false
}

/** 扫描顶层 JSON 对象中的 "md5" 子对象，逐项回调 (key, stringValueOrNull)。 */
export function scanMd5ObjectEntries(
  rawText: string,
  onEntry: (key: string, value: string | null) => void
): boolean {
  return scanPatchManifest(rawText, { onMd5: onEntry })
}

/** 校验并拆分清单相对路径：拒绝 ..、.、盘符 :、空段、前导斜杠与控制字符。 */
export function normalizeManifestRelParts(key: string): string[] | null {
  if (!key || hasControlChar(key) || /^[\\/]/.test(key) || key.includes(':')) return null
  const parts = key.split(/[\\/]/)
  if (parts.length === 0 || parts.some((p) => p === '' || p === '.' || p === '..')) return null
  return parts
}

/** 清单 dirs 中的根目录占位项（官方 patch.json 末尾含 ""，表示版本目录本身）。 */
export const isManifestRootDir = (dir: string): boolean => dir === '' || dir === '.'

/** 校验并拆分清单中的空目录条目，允许末尾带单个路径分隔符。 */
export function normalizeManifestDirParts(dir: string): string[] | null {
  const trimmed = dir.replace(/[\\/]+$/, '')
  return normalizeManifestRelParts(trimmed)
}

export const isValidMd5Hex = (value: string): boolean => MD5_HEX.test(value)

export function normalizeLookupKey(rel: string, caseInsensitive = true): string {
  const slash = rel.replaceAll('\\', '/')
  return caseInsensitive ? slash.toLowerCase() : slash
}

export function createFingerprintAcc(): {
  add(key: string, val: string | null): void
  finish(): Md5TableFingerprint
} {
  let count = 0
  let xor1 = 0
  let xor2 = 0
  let sum1 = 0
  let sum2 = 0
  return {
    add(key: string, val: string | null): void {
      count += 1
      let h1 = 0x811c9dc5 | 0
      let h2 = 0x9e3779b9 | 0
      for (let i = 0; i < key.length; i += 1) {
        const c = key.charCodeAt(i)
        h1 = Math.imul(h1 ^ c, 16777619)
        h2 = Math.imul(h2 ^ c, 2246822519)
      }
      const v = val === null ? '\0' : val
      h1 = Math.imul(h1 ^ 0xff, 16777619)
      h2 = Math.imul(h2 ^ 0xff, 2246822519)
      for (let i = 0; i < v.length; i += 1) {
        const c = v.charCodeAt(i)
        h1 = Math.imul(h1 ^ c, 16777619)
        h2 = Math.imul(h2 ^ c, 2246822519)
      }
      xor1 = (xor1 ^ h1) >>> 0
      xor2 = (xor2 ^ h2) >>> 0
      sum1 = (sum1 + (h1 >>> 0)) >>> 0
      sum2 = (sum2 + (h2 >>> 0)) >>> 0
    },
    finish: (): Md5TableFingerprint => ({ count, xor1, xor2, sum1, sum2 })
  }
}

/** 流式计算清单 md5 表的 128-bit 顺序无关指纹，零大对象分配。 */
export function fingerprintManifestText(text: string): Md5TableFingerprint | null {
  const acc = createFingerprintAcc()
  const ok = scanMd5ObjectEntries(text, (key, val) => acc.add(key, val))
  return ok ? acc.finish() : null
}

export function sameFingerprint(a: Md5TableFingerprint, b: Md5TableFingerprint): boolean {
  return (
    a.count === b.count &&
    a.xor1 === b.xor1 &&
    a.xor2 === b.xor2 &&
    a.sum1 === b.sum1 &&
    a.sum2 === b.sum2
  )
}
