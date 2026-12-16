/** 版本目录中的清单 patch.json：复用共享流式扫描器解析与校验 md5 表和 dirs 数组。 */
import { join } from 'node:path'
import { fail, ok, type Result } from '@workbench/shared'
import {
  DEVPACK_EXECUTABLE,
  isManifestRootDir,
  isValidMd5Hex,
  normalizeManifestDirParts,
  normalizeManifestRelParts,
  scanMd5ObjectEntries,
  scanPatchManifest
} from '../../../shared/devpacks-manifest'

export const EXECUTABLE = DEVPACK_EXECUTABLE

export interface ManifestEntry {
  /** 清单中的原始相对路径。 */
  readonly key: string
  /** 版本目录下的绝对路径；越出版本目录的条目为 null。 */
  readonly file: string | null
  readonly md5: string
}

export interface DownloadManifestData {
  readonly entries: readonly { readonly key: string; readonly md5: string }[]
  readonly dirs: readonly string[]
}

function resolveEntry(dir: string, key: string): string | null {
  const parts = normalizeManifestRelParts(key)
  return parts ? join(dir, ...parts) : null
}

/** 解析 patch.json 的文本（允许 BOM）；没有 md5 表时为 null。 */
export function parseManifest(text: string, dir: string): ManifestEntry[] | null {
  const out: ManifestEntry[] = []
  const valid = scanMd5ObjectEntries(text, (key, val) => {
    if (val !== null) out.push({ key, file: resolveEntry(dir, key), md5: val.toLowerCase() })
  })
  return valid ? out : null
}

/** 解析并校验待下载版本的 patch.json：拒绝路径穿越与非法的 MD5 条目。 */
export function parseDownloadManifest(text: string): Result<DownloadManifestData> {
  const entries: { key: string; md5: string }[] = []
  const dirs: string[] = []
  let unsafe = false
  let invalid = false
  const parsed = scanPatchManifest(text, {
    onMd5(key, val) {
      if (!normalizeManifestRelParts(key)) unsafe = true
      else if (val === null || !isValidMd5Hex(val)) invalid = true
      else entries.push({ key, md5: val.toLowerCase() })
    },
    onDir(dir) {
      if (isManifestRootDir(dir)) return
      if (!normalizeManifestDirParts(dir)) unsafe = true
      else dirs.push(dir)
    }
  })
  if (unsafe) return fail('invalid', '清单包含不安全的相对路径', { code: 'devpack_unsafe_path' })
  if (!parsed || invalid || entries.length === 0) {
    return fail('invalid', '下载的清单格式无效或缺少文件校验表', { code: 'manifest_invalid' })
  }
  return ok({ entries, dirs })
}
